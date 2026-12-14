import React, { useMemo, useState } from 'react';
import {
  X,
  Search,
  Printer,
  FileSpreadsheet,
  FileDown,
  Share2,
  Calendar,
  UserCheck,
  DollarSign,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  History,
  RefreshCw,
  Eye,
  Receipt,
} from 'lucide-react';
import { AppSettings } from '../../types/stock';
import { SalesVoucher, SalesVoucherPayment } from '../../types/production';
import {
  Language,
  tr,
  isRtlLang,
  formatPaymentModeLabel,
  formatPaymentStatusLabel,
  formatDateLocalized,
  formatDateTimeLocalized,
} from '../../lib/i18n';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import {
  SalesCustomerAccountStatementData,
  buildSalesCustomerAccountStatement,
  extractUniqueSalesCustomers,
  normalizeSalesCustomerKey,
} from '../../lib/statements';
import { exportSalesCustomerStatementToExcel } from '../../lib/export';
import {
  downloadReceiptPDF,
  shareNatively,
  shareViaWhatsApp,
} from '../../services/receiptShare';
import { PdfStatementHeader, PdfStatementFooter } from '../Documents/PdfStatementChrome';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface SalesCustomerAccountStatementProps {
  vouchers: SalesVoucher[];
  voucherPayments: SalesVoucherPayment[];
  legacyPayeFallback?: boolean;
  settings: AppSettings;
  initialCustomerKey?: string | null;
  canPay?: boolean;
  canExport?: boolean;
  lang: Language;
  onClose: () => void;
  onOpenPaymentModal: (voucher: SalesVoucher) => void;
  onPrintVoucherA4?: (voucher: SalesVoucher) => void;
  onPrintVoucherTicket?: (voucher: SalesVoucher) => void;
  onPrintStatement: (statement: SalesCustomerAccountStatementData) => void;
}

export const SalesCustomerAccountStatement: React.FC<SalesCustomerAccountStatementProps> = ({
  vouchers,
  voucherPayments,
  legacyPayeFallback = false,
  settings,
  initialCustomerKey,
  canPay = false,
  canExport = false,
  lang,
  onClose,
  onOpenPaymentModal,
  onPrintVoucherA4,
  onPrintVoucherTicket,
  onPrintStatement,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');

  const customers = useMemo(
    () =>
      extractUniqueSalesCustomers(vouchers, voucherPayments, {
        legacyPayeFallback,
      }),
    [vouchers, voucherPayments, legacyPayeFallback]
  );

  const [selectedCustomerKey, setSelectedCustomerKey] = useState<string>(() => {
    const normalizedInit = normalizeSalesCustomerKey(initialCustomerKey);
    if (normalizedInit && customers.some((c) => c.key === normalizedInit)) {
      return normalizedInit;
    }
    return customers[0]?.key || '';
  });

  const [customerSearch, setCustomerSearch] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [expandedVoucherIds, setExpandedVoucherIds] = useState<Record<string, boolean>>({});
  const [showPreviousVouchers, setShowPreviousVouchers] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.clientIdNumber || '').toLowerCase().includes(q) ||
        (c.taxId || '').toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const activeCustomerKey = useMemo(() => {
    if (selectedCustomerKey && customers.some((c) => c.key === selectedCustomerKey)) {
      return selectedCustomerKey;
    }
    return customers[0]?.key || '';
  }, [customers, selectedCustomerKey]);

  const statement = useMemo(() => {
    if (!activeCustomerKey) return null;
    return buildSalesCustomerAccountStatement({
      customerKey: activeCustomerKey,
      vouchers,
      voucherPayments,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      legacyPayeFallback,
    });
  }, [activeCustomerKey, vouchers, voucherPayments, startDate, endDate, legacyPayeFallback]);

  const toggleExpand = (id: string) => {
    setExpandedVoucherIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const applyPreset = (preset: 'ALL' | 'THIS_MONTH' | 'LAST_30') => {
    const today = getLocalTodayIsoDate();
    if (preset === 'ALL') {
      setStartDate('');
      setEndDate('');
      return;
    }
    if (preset === 'THIS_MONTH') {
      setStartDate(`${today.slice(0, 7)}-01`);
      setEndDate(today);
      return;
    }
    const d = new Date();
    d.setDate(d.getDate() - 30);
    setStartDate(getLocalTodayIsoDate(d));
    setEndDate(today);
  };

  const buildShareText = (stmt: SalesCustomerAccountStatementData): string => {
    const periodLabel =
      stmt.startDate || stmt.endDate
        ? `${stmt.startDate ? formatDateLocalized(stmt.startDate, lang) : '...'} → ${
            stmt.endDate ? formatDateLocalized(stmt.endDate, lang) : '...'
          }`
        : tr(lang, 'Toutes les dates', 'جميع الفترات');

    return `🫒 *${settings.company_name}*
📄 *${tr(lang, 'RELEVÉ DE COMPTE CLIENT — VENTES', 'كشف حساب الحريف — المبيعات')}*
👤 *${tr(lang, 'Client :', 'الحريف:')}* ${stmt.customer.name}${stmt.customer.phone ? ` (${stmt.customer.phone})` : ''}
📅 *${tr(lang, 'Période :', 'الفترة:')}* ${periodLabel}
━━━━━━━━━━━━━━━━━━━━
🧾 ${tr(lang, 'Factures / Bons (Période) :', 'عدد الفواتير (الفترة):')} ${stmt.periodSummary.vouchersCount}
💰 ${tr(lang, 'Total Ventes :', 'إجمالي المبيعات (الفترة):')} ${stmt.periodSummary.totalAmountTnd.toFixed(3)} ${cur}
✅ ${tr(lang, 'Total Encaissé :', 'المبالغ المستخلصة (الفترة):')} ${stmt.periodSummary.totalPaidTnd.toFixed(3)} ${cur}
⚠️ ${tr(lang, 'Reste à Payer (Période) :', 'المتبقي بالذمة (الفترة):')} ${stmt.periodSummary.totalOutstandingTnd.toFixed(3)} ${cur}
📌 *${tr(lang, 'Solde Global Client :', 'الرصيد الإجمالي العام على الحريف:')}* ${stmt.overallSummary.totalOutstandingTnd.toFixed(3)} ${cur}`;
  };

  const handleExportPdf = async () => {
    if (!statement || isExportingPdf) return;
    setIsExportingPdf(true);
    setFeedbackMsg(null);
    try {
      const safeName = statement.customer.name.replace(/[^\w\u0600-\u06FF]+/g, '_');
      const filename = `Releve_Ventes_Client_${safeName}_${getLocalTodayIsoDate()}.pdf`;
      await downloadReceiptPDF('sales-customer-statement-pdf-sheet', filename);
      setFeedbackMsg(tr(lang, 'PDF généré et téléchargé avec succès.', 'تم تحميل ملف PDF بنجاح.'));
    } catch {
      setFeedbackMsg(tr(lang, 'Erreur lors de la génération du PDF.', 'تعذر إنشاء ملف PDF.'));
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleShare = async () => {
    if (!statement || isSharing) return;
    setIsSharing(true);
    setFeedbackMsg(null);
    try {
      const text = buildShareText(statement);
      const safeName = statement.customer.name.replace(/[^\w\u0600-\u06FF]+/g, '_');
      const filename = `Releve_Ventes_Client_${safeName}_${getLocalTodayIsoDate()}.pdf`;
      const shared = await shareNatively(
        text,
        `${settings.company_name} - ${statement.customer.name}`,
        null,
        filename
      );
      if (!shared) {
        shareViaWhatsApp(text, statement.customer.phone || undefined);
      }
    } finally {
      setIsSharing(false);
    }
  };

  const renderStatusBadge = (status: 'PAYE' | 'PARTIEL' | 'IMPAYE') => {
    if (status === 'PAYE') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
          <CheckCircle2 className="w-3 h-3" />
          {formatPaymentStatusLabel(status, lang)}
        </span>
      );
    }
    if (status === 'PARTIEL') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-400/25">
          <Clock className="w-3 h-3" />
          {formatPaymentStatusLabel(status, lang)}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-400/25">
        <AlertTriangle className="w-3 h-3" />
        {formatPaymentStatusLabel(status, lang)}
      </span>
    );
  };

  const periodRangeText =
    statement && (statement.startDate || statement.endDate)
      ? `${statement.startDate ? formatDateLocalized(statement.startDate, lang) : '…'} → ${
          statement.endDate ? formatDateLocalized(statement.endDate, lang) : '…'
        }`
      : tr(lang, 'Historique complet (Toutes dates)', 'كامل السجل (كل التواريخ)');

  return (
    <ModalPortal>
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      lang={lang}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-3 lg:p-4 erp-fade-enter"
    >
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl w-full max-w-7xl h-[94dvh] sm:h-auto sm:max-h-[94dvh] flex flex-col overflow-hidden erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 bg-[#1c1730]/95">
          <div className="w-10 h-1 rounded-full bg-violet-300/35" />
        </div>
        {/* Top Modal Bar */}
        <div className="bg-[#1c1730]/95 text-white px-3.5 sm:px-5 py-2.5 sm:py-3.5 border-b border-violet-300/12 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-500/20 border border-violet-400/30 text-violet-300 flex items-center justify-center font-bold shrink-0">
              <UserCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-extrabold text-sm sm:text-base leading-tight text-white truncate">
                {tr(lang, 'Relevé de Compte Client — Bons de Vente', 'كشف حساب الحريف — وصولات البيع')}
              </h2>
              <p className="text-[11px] text-violet-300/75 font-medium truncate">
                {tr(
                  lang,
                  'Suivi détaillé des ventes, encaissements partiels/totaux et créances clients',
                  'متابعة جميع فواتير المبيعات، الدفعات الجزئية والكلية والأرصدة المتبقية'
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {statement && (
              <>
                <button
                  type="button"
                  onClick={() => onPrintStatement(statement)}
                  className="px-3 sm:px-3.5 py-1.5 min-h-[36px] sm:min-h-0 bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 rounded-full text-xs font-bold flex items-center gap-1.5 border border-violet-300/20 transition cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-amber-300" />
                  <span>{tr(lang, 'Imprimer', 'طباعة')}</span>
                </button>

                {canExport && (
                  <>
                    <button
                      type="button"
                      disabled={isExportingPdf}
                      onClick={handleExportPdf}
                      className="px-3 sm:px-3.5 py-1.5 min-h-[36px] sm:min-h-0 bg-rose-500/80 hover:bg-rose-500 disabled:opacity-50 text-white rounded-full text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                    >
                      {isExportingPdf ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileDown className="w-3.5 h-3.5" />
                      )}
                      <span>PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        exportSalesCustomerStatementToExcel(statement, settings.company_name, lang)
                      }
                      className="px-3 sm:px-3.5 py-1.5 min-h-[36px] sm:min-h-0 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  disabled={isSharing}
                  onClick={handleShare}
                  className="px-3 sm:px-3.5 py-1.5 min-h-[36px] sm:min-h-0 bg-amber-500/90 hover:bg-amber-400 text-slate-950 rounded-full text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Partager', 'مشاركة')}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 flex items-center justify-center hover:bg-white/[0.08] rounded-lg text-violet-300/70 hover:text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body: Left Customer List + Right Statement */}
        <div className="flex-1 overflow-hidden flex flex-col lg:flex-row">
          {/* Mobile Compact Sales Customer Switcher */}
          <div className="lg:hidden bg-[#151126]/85 border-b border-violet-300/12 p-3 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-violet-200/80 uppercase tracking-wider">
                {tr(lang, 'Clients Ventes', 'حرفاء المبيعات')} ({customers.length})
              </span>
              <div className="relative flex-1 max-w-[200px]">
                <Search
                  className={`w-3.5 h-3.5 text-violet-300/60 absolute top-1/2 -translate-y-1/2 ${
                    isRtl ? 'right-2.5' : 'left-2.5'
                  }`}
                />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder={tr(lang, 'Filtrer...', 'تصفية...')}
                  className={`w-full py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none ${
                    isRtl ? 'pr-8 pl-2.5' : 'pl-8 pr-2.5'
                  }`}
                />
              </div>
            </div>
            <select
              value={activeCustomerKey}
              onChange={(e) => {
                setSelectedCustomerKey(e.target.value);
                setShowPreviousVouchers(false);
              }}
              className="w-full px-3 py-2.5 min-h-[42px] bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-bold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
            >
              {filteredCustomers.length === 0 ? (
                <option value="">{tr(lang, 'Aucun client trouvé', 'لا يوجد حريف مطابق')}</option>
              ) : (
                filteredCustomers.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.name} ({entry.vouchersCount}) —{' '}
                    {entry.totalOutstandingTnd > 0.001
                      ? `${entry.totalOutstandingTnd.toFixed(3)} ${cur}`
                      : tr(lang, 'Soldé', 'خالص')}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Desktop Customer Directory Sidebar */}
          <div className="hidden lg:flex w-72 xl:w-80 bg-[#151126]/75 border-e border-violet-300/12 flex-col shrink-0">
            <div className="p-3 border-b border-violet-300/12 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold text-violet-200/80 uppercase tracking-wider">
                  {tr(lang, 'Clients Ventes', 'حرفاء المبيعات')} ({customers.length})
                </span>
              </div>
              <div className="relative">
                <Search
                  className={`w-3.5 h-3.5 text-violet-300/60 absolute top-1/2 -translate-y-1/2 ${
                    isRtl ? 'right-2.5' : 'left-2.5'
                  }`}
                />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder={tr(lang, 'Rechercher par nom ou tél...', 'بحث بالاسم أو الهاتف...')}
                  className={`w-full py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 ${
                    isRtl ? 'pr-8 pl-2.5' : 'pl-8 pr-2.5'
                  }`}
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-violet-300/8">
              {filteredCustomers.length === 0 ? (
                <div className="p-4 text-center text-xs text-violet-300/50 italic">
                  {tr(lang, 'Aucun client de vente trouvé.', 'لا يوجد حريف مطابق.')}
                </div>
              ) : (
                filteredCustomers.map((entry) => {
                  const isSelected = activeCustomerKey === entry.key;
                  return (
                    <button
                      type="button"
                      key={entry.key}
                      onClick={() => {
                        setSelectedCustomerKey(entry.key);
                        setShowPreviousVouchers(false);
                      }}
                      className={`w-full p-3 text-start transition flex items-start justify-between gap-2 cursor-pointer ${
                        isSelected
                          ? 'bg-violet-500/15 border-s-4 border-violet-400'
                          : 'hover:bg-violet-400/[0.06]'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-xs text-white block truncate">
                          {entry.name}
                        </span>
                        {entry.phone && (
                          <span className="text-[10px] font-mono text-violet-300/65 block" dir="ltr">
                            {entry.phone}
                          </span>
                        )}
                        <span className="text-[10px] text-violet-300/50 block mt-0.5">
                          {entry.vouchersCount} {tr(lang, 'bon(s) de vente', 'وصل بيع')}
                        </span>
                      </div>
                      <div className="text-end shrink-0">
                        {entry.totalOutstandingTnd > 0.001 ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-400/25 font-mono text-[10px] font-black text-rose-300">
                            {entry.totalOutstandingTnd.toFixed(3)} {cur}
                          </span>
                        ) : (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/25 font-mono text-[10px] font-bold text-emerald-300">
                            {tr(lang, 'Soldé', 'خالص')}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Statement Content */}
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-4 sm:space-y-5">
            {feedbackMsg && (
              <div className="p-3 bg-emerald-500/15 border border-emerald-400/30 rounded-xl text-xs text-emerald-200 font-semibold flex items-center justify-between">
                <span>{feedbackMsg}</span>
                <button
                  type="button"
                  onClick={() => setFeedbackMsg(null)}
                  className="text-emerald-300 font-bold cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Date Filter Bar */}
            <div className="erp-glass-card p-3.5 sm:p-4 rounded-2xl flex flex-wrap items-end justify-between gap-3">
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-end gap-2.5 sm:gap-3 w-full sm:w-auto">
                <div className="min-w-0">
                  <label className="block text-[10px] font-bold text-violet-300/70 uppercase mb-1 flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    <span>{tr(lang, 'Date de début', 'من تاريخ')}</span>
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full sm:w-auto px-2.5 py-2 sm:py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-semibold text-white"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-[10px] font-bold text-violet-300/70 uppercase mb-1 flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    <span>{tr(lang, 'Date de fin', 'إلى تاريخ')}</span>
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full sm:w-auto px-2.5 py-2 sm:py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-semibold text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPreset('ALL')}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                    !startDate && !endDate
                      ? 'bg-violet-500/25 text-white border-violet-400/40'
                      : 'bg-white/[0.05] text-violet-200/80 border-violet-300/15 hover:bg-white/[0.1]'
                  }`}
                >
                  {tr(lang, 'Toutes dates', 'الكل')}
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('THIS_MONTH')}
                  className="px-3 py-1.5 rounded-full text-[11px] font-bold bg-white/[0.05] text-violet-200/80 border border-violet-300/15 hover:bg-white/[0.1] transition cursor-pointer"
                >
                  {tr(lang, 'Ce mois', 'هذا الشهر')}
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('LAST_30')}
                  className="px-3 py-1.5 rounded-full text-[11px] font-bold bg-white/[0.05] text-violet-200/80 border border-violet-300/15 hover:bg-white/[0.1] transition cursor-pointer"
                >
                  {tr(lang, '30 derniers jours', 'آخر 30 يوماً')}
                </button>
              </div>
            </div>

            {!statement ? (
              <div className="erp-glass-card p-10 rounded-2xl text-center text-sm text-violet-300/60">
                {customers.length === 0
                  ? tr(lang, 'Aucun bon de vente enregistré pour le moment.', 'لا توجد وصولات بيع مسجلة بعد.')
                  : tr(
                      lang,
                      'Veuillez sélectionner un client pour afficher son relevé de ventes.',
                      'يرجى اختيار حريف لعرض كشف حسابه.'
                    )}
              </div>
            ) : (
              <>
                {/* Company & Customer Statement Header */}
                <div className="erp-glass-card p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-violet-300">
                        {settings.company_name}
                      </span>
                      <span className="text-violet-300/40">•</span>
                      <span className="text-xs text-violet-200/70">
                        {settings.address} · {settings.phone}
                      </span>
                    </div>
                    <h3 className="text-lg font-black text-white mt-1">
                      {statement.customer.name}
                    </h3>
                    <p className="text-xs text-violet-200/75 mt-0.5 flex flex-wrap gap-x-2">
                      {statement.customer.phone && (
                        <span>
                          {tr(lang, 'Tél :', 'الهاتف :')} <span dir="ltr">{statement.customer.phone}</span> ·
                        </span>
                      )}
                      {statement.customer.clientIdNumber && (
                        <span>
                          {tr(lang, 'CIN / ID :', 'ب.ت.و :')} {statement.customer.clientIdNumber} ·
                        </span>
                      )}
                      {statement.customer.taxId && (
                        <span>
                          {tr(lang, 'Matricule Fiscal :', 'المعرّف الجبائي :')} {statement.customer.taxId} ·
                        </span>
                      )}
                      <span>
                        {tr(lang, 'Période :', 'الفترة :')} <strong className="text-white">{periodRangeText}</strong>
                      </span>
                    </p>
                  </div>
                  <div className="text-start sm:text-end text-xs text-violet-200/70">
                    <span className="block text-[10px] uppercase font-bold text-violet-300/55">
                      {tr(lang, 'Généré le :', 'تاريخ الإصدار:')}
                    </span>
                    <span className="font-mono font-bold text-white" dir="ltr">
                      {formatDateTimeLocalized(statement.generatedAt, lang)}
                    </span>
                  </div>
                </div>

                {/* 6 Financial Summary Cards + Overall Banner */}
                <div className="space-y-3">
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                    <div className="erp-glass-card p-3.5 rounded-2xl">
                      <span className="text-[10px] font-bold text-violet-300/70 uppercase block">
                        {tr(lang, 'Total Factures', 'عدد الفواتير (الفترة)')}
                      </span>
                      <span className="font-mono text-xl font-black text-white mt-1 block">
                        {statement.periodSummary.vouchersCount}
                      </span>
                    </div>

                    <div className="erp-glass-card p-3.5 rounded-2xl">
                      <span className="text-[10px] font-bold text-violet-300/70 uppercase block">
                        {tr(lang, 'Total des Ventes', 'إجمالي المبيعات')}
                      </span>
                      <span className="font-mono text-lg font-black text-white mt-1 block">
                        {statement.periodSummary.totalAmountTnd.toFixed(3)}{' '}
                        <span className="text-[11px] font-normal text-violet-300/70">{cur}</span>
                      </span>
                    </div>

                    <div className="erp-glass-card p-3.5 rounded-2xl border-emerald-400/25 bg-emerald-500/[0.08]">
                      <span className="text-[10px] font-bold text-emerald-300 uppercase block">
                        {tr(lang, 'Paiements Reçus', 'المدفوعات المستخلصة')}
                      </span>
                      <span className="font-mono text-lg font-black text-emerald-200 mt-1 block">
                        {statement.periodSummary.totalPaidTnd.toFixed(3)}{' '}
                        <span className="text-[11px] font-normal text-emerald-300/80">{cur}</span>
                      </span>
                    </div>

                    <div
                      className={`erp-glass-card p-3.5 rounded-2xl ${
                        statement.periodSummary.totalOutstandingTnd > 0.001
                          ? 'bg-rose-500/[0.08] border-rose-400/25'
                          : 'bg-emerald-500/[0.08] border-emerald-400/25'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-bold uppercase block ${
                          statement.periodSummary.totalOutstandingTnd > 0.001
                            ? 'text-rose-300'
                            : 'text-emerald-300'
                        }`}
                      >
                        {tr(lang, 'Solde Restant Dû', 'الرصيد المتبقي')}
                      </span>
                      <span
                        className={`font-mono text-lg font-black mt-1 block ${
                          statement.periodSummary.totalOutstandingTnd > 0.001
                            ? 'text-rose-200'
                            : 'text-emerald-200'
                        }`}
                      >
                        {statement.periodSummary.totalOutstandingTnd.toFixed(3)}{' '}
                        <span className="text-[11px] font-normal">{cur}</span>
                      </span>
                    </div>

                    <div className="erp-glass-card p-3.5 rounded-2xl bg-rose-500/[0.06] border-rose-400/20">
                      <span className="text-[10px] font-bold text-rose-300 uppercase block">
                        {tr(lang, 'Factures Impayées', 'فواتير غير خالصة')}
                      </span>
                      <span className="font-mono text-xl font-black text-rose-200 mt-1 block">
                        {statement.periodSummary.unpaidCount}
                      </span>
                    </div>

                    <div className="erp-glass-card p-3.5 rounded-2xl bg-amber-500/[0.08] border-amber-400/25">
                      <span className="text-[10px] font-bold text-amber-300 uppercase block">
                        {tr(lang, 'Payées Partiellement', 'مدفوعة جزئياً')}
                      </span>
                      <span className="font-mono text-xl font-black text-amber-200 mt-1 block">
                        {statement.periodSummary.partialCount}
                      </span>
                    </div>
                  </div>

                  {/* Overall Account Balance Banner */}
                  <div className="bg-[#1c1730]/95 border border-violet-400/25 text-white p-4 rounded-2xl flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-violet-300 block">
                        {tr(
                          lang,
                          'Solde Global du Client (Toutes Périodes Confondues)',
                          'الرصيد الإجمالي العام على الحريف (جميع الفترات)'
                        )}
                      </span>
                      <p className="text-xs text-violet-200/75 mt-0.5">
                        {tr(
                          lang,
                          '{count} bon(s) au total · Ventes : {total} TND · Encaissé : {paid} TND',
                          '{count} فاتورة إجمالية · إجمالي المبيعات: {total} د.ت · المدفوع: {paid} د.ت',
                          {
                            count: statement.overallSummary.vouchersCount,
                            total: statement.overallSummary.totalAmountTnd.toFixed(3),
                            paid: statement.overallSummary.totalPaidTnd.toFixed(3),
                          }
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-4">
                      {startDate && statement.previousVouchers.length > 0 && (
                        <div className="text-end border-e border-violet-300/20 pe-4">
                          <span className="text-[10px] text-violet-300/65 block">
                            {tr(lang, 'Solde Antérieur', 'رصيد ما قبل الفترة')}
                          </span>
                          <span className="font-mono text-sm font-bold text-amber-300">
                            {statement.previousPeriodOutstandingTnd.toFixed(3)} {cur}
                          </span>
                        </div>
                      )}
                      <div className="text-end">
                        <span className="text-[10px] text-violet-300/65 uppercase block">
                          {tr(lang, 'Solde Global Restant Dû', 'المتبقي الكلي للتحصيل')}
                        </span>
                        <span
                          className={`font-mono text-xl font-black ${
                            statement.overallSummary.totalOutstandingTnd > 0.001
                              ? 'text-rose-300'
                              : 'text-emerald-300'
                          }`}
                        >
                          {statement.overallSummary.totalOutstandingTnd.toFixed(3)} {cur}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Detailed Sales Invoices Table */}
                <div className="erp-glass-surface rounded-2xl overflow-hidden">
                  <div className="px-4 py-3 bg-[#1c1730]/80 border-b border-violet-300/12 flex items-center justify-between">
                    <h4 className="font-bold text-white text-xs uppercase tracking-wider flex items-center gap-2">
                      <Receipt className="w-4 h-4 text-violet-400" />
                      <span>
                        {tr(
                          lang,
                          'Historique des Ventes sur la Période ({count})',
                          'فواتير ووصولات البيع خلال الفترة ({count})',
                          { count: statement.vouchers.length }
                        )}
                      </span>
                    </h4>
                  </div>

                  {/* Mobile Sales Cards */}
                  <div className="md:hidden divide-y divide-violet-300/10">
                    {statement.vouchers.length === 0 ? (
                      <div className="p-6 text-center text-xs text-violet-300/50 italic">
                        {tr(
                          lang,
                          'Aucune vente enregistrée pour ce client sur la période sélectionnée.',
                          'لا توجد فواتير بيع لهذا الحريف في الفترة المحددة.'
                        )}
                      </div>
                    ) : (
                      statement.vouchers.map((line) => {
                        const isExpanded = !!expandedVoucherIds[line.voucher.id];
                        return (
                          <div key={line.voucher.id} className="p-3.5 space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-mono font-black text-sm text-white">
                                  {line.voucher.doc_number}
                                </div>
                                <div className="text-[11px] font-mono text-violet-300/70">
                                  {line.dateTimeDisplay}
                                </div>
                              </div>
                              <div className="shrink-0">{renderStatusBadge(line.paymentStatus)}</div>
                            </div>

                            <div className="space-y-0.5 text-[11px] bg-[#151126]/65 p-2.5 rounded-xl border border-violet-300/10">
                              {(line.voucher.items || []).map((it, idx) => (
                                <div key={idx} className="leading-snug flex justify-between gap-2">
                                  <span className="font-bold text-white truncate">
                                    {it.designation}
                                  </span>
                                  <span className="font-mono text-violet-300/75 shrink-0" dir="ltr">
                                    {Number(it.quantity).toFixed(3)} × {Number(it.unit_price_tnd).toFixed(3)} {cur}
                                  </span>
                                </div>
                              ))}
                              {line.voucher.notes && (
                                <span className="text-[10px] text-violet-300/55 block pt-1">
                                  {line.voucher.notes}
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-3 gap-2 text-[11px] bg-[#151126]/80 p-2.5 rounded-xl border border-violet-300/12">
                              <div>
                                <span className="text-violet-300/65 block text-[10px]">
                                  {tr(lang, 'Total', 'الإجمالي')}
                                </span>
                                <span className="font-mono font-bold text-white">
                                  {line.totalAmountTnd.toFixed(3)} {cur}
                                </span>
                              </div>
                              <div>
                                <span className="text-emerald-300/80 block text-[10px]">
                                  {tr(lang, 'Payé', 'المدفوع')}
                                </span>
                                <span className="font-mono font-bold text-emerald-300">
                                  {line.paidAmountTnd.toFixed(3)} {cur}
                                </span>
                              </div>
                              <div>
                                <span className="text-rose-300/80 block text-[10px]">
                                  {tr(lang, 'Reste', 'المتبقي')}
                                </span>
                                <span
                                  className={`font-mono font-black ${
                                    line.remainingAmountTnd > 0.001
                                      ? 'text-rose-300'
                                      : 'text-violet-300/45'
                                  }`}
                                >
                                  {line.remainingAmountTnd.toFixed(3)} {cur}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {line.payments.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(line.voucher.id)}
                                  className="px-3 py-1.5 min-h-[36px] bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-violet-100 rounded-full text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                  <span>({line.payments.length})</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => onOpenPaymentModal(line.voucher)}
                                className={`flex-1 px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                                  canPay && line.remainingAmountTnd > 0.001
                                    ? 'bg-emerald-600/90 hover:bg-emerald-500 text-white'
                                    : 'bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 border border-violet-300/18'
                                }`}
                              >
                                {canPay && line.remainingAmountTnd > 0.001 ? (
                                  <>
                                    <DollarSign className="w-3.5 h-3.5" />
                                    <span>{tr(lang, 'Encaisser', 'خلاص')}</span>
                                  </>
                                ) : (
                                  <>
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>{tr(lang, 'Détails', 'التفاصيل')}</span>
                                  </>
                                )}
                              </button>

                              {onPrintVoucherA4 && (
                                <button
                                  type="button"
                                  onClick={() => onPrintVoucherA4(line.voucher)}
                                  className="px-3 py-1.5 min-h-[36px] bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 rounded-full border border-violet-300/18 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  <span>A4</span>
                                </button>
                              )}

                              {onPrintVoucherTicket && (
                                <button
                                  type="button"
                                  onClick={() => onPrintVoucherTicket(line.voucher)}
                                  className="px-3 py-1.5 min-h-[36px] bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/25 text-violet-100 rounded-full text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                                </button>
                              )}
                            </div>

                            {isExpanded && line.payments.length > 0 && (
                              <div className="space-y-1 bg-[#151126]/85 p-2.5 rounded-xl border border-violet-300/15">
                                <span className="text-[10px] font-bold uppercase text-violet-300/65 block">
                                  {tr(lang, 'Détail des encaissements enregistrés :', 'تفاصيل الدفعات المستخلصة:')}
                                </span>
                                {line.payments.map((p) => (
                                  <div
                                    key={p.id}
                                    className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[#1c1730]/90 px-2.5 py-1.5 rounded-lg border border-violet-300/12"
                                  >
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-mono text-violet-300/70">
                                        {formatDateLocalized(p.payment_date, lang)}
                                      </span>
                                      <span className="font-semibold text-white">
                                        {formatPaymentModeLabel(p.payment_mode, lang)}
                                      </span>
                                      {p.reference && (
                                        <span className="font-mono text-[10px] text-violet-300/60">
                                          ({p.reference})
                                        </span>
                                      )}
                                    </div>
                                    <span className="font-mono font-bold text-emerald-300">
                                      +{Number(p.amount_tnd).toFixed(3)} {cur}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-xs text-start">
                      <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase text-[10px]">
                        <tr>
                          <th className="p-3">{tr(lang, 'N° Facture / Bon', 'رقم الفاتورة')}</th>
                          <th className="p-3">{tr(lang, 'Date & Heure', 'التاريخ والتوقيت')}</th>
                          <th className="p-3">{tr(lang, 'Produits, Qtés & P.U', 'المنتجات والكميات والأسعار')}</th>
                          <th className="p-3 text-end">{tr(lang, 'Total', 'الإجمالي')}</th>
                          <th className="p-3 text-end">{tr(lang, 'Payé', 'المدفوع')}</th>
                          <th className="p-3 text-end">{tr(lang, 'Reste', 'المتبقي')}</th>
                          <th className="p-3 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
                          <th className="p-3 text-end">{tr(lang, 'Actions', 'الإجراءات')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-violet-300/8">
                        {statement.vouchers.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="p-8 text-center text-violet-300/50 italic">
                              {tr(
                                lang,
                                'Aucune vente enregistrée pour ce client sur la période sélectionnée.',
                                'لا توجد فواتير بيع لهذا الحريف في الفترة المحددة.'
                              )}
                            </td>
                          </tr>
                        ) : (
                          statement.vouchers.map((line) => {
                            const isExpanded = !!expandedVoucherIds[line.voucher.id];
                            return (
                              <React.Fragment key={line.voucher.id}>
                                <tr className="hover:bg-violet-400/[0.06] transition-colors">
                                  <td className="p-3 font-mono font-bold text-white whitespace-nowrap">
                                    {line.voucher.doc_number}
                                  </td>
                                  <td className="p-3 font-mono text-violet-200/75 whitespace-nowrap">
                                    {line.dateTimeDisplay}
                                  </td>
                                  <td className="p-3 min-w-[210px]">
                                    <div className="space-y-0.5">
                                      {(line.voucher.items || []).map((it, idx) => (
                                        <div key={idx} className="text-[11px] leading-snug">
                                          <span className="font-bold text-white">
                                            {it.designation}
                                          </span>{' '}
                                          <span className="font-mono text-violet-300/65" dir="ltr">
                                            ({Number(it.quantity).toFixed(3)} ×{' '}
                                            {Number(it.unit_price_tnd).toFixed(3)} {cur})
                                          </span>
                                        </div>
                                      ))}
                                      {line.voucher.notes && (
                                        <span className="text-[10px] text-violet-300/55 block">
                                          {line.voucher.notes}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-3 text-end font-mono font-bold text-white whitespace-nowrap">
                                    {line.totalAmountTnd.toFixed(3)} {cur}
                                  </td>
                                  <td className="p-3 text-end font-mono font-bold text-emerald-300 whitespace-nowrap">
                                    {line.paidAmountTnd.toFixed(3)} {cur}
                                  </td>
                                  <td
                                    className={`p-3 text-end font-mono font-black whitespace-nowrap ${
                                      line.remainingAmountTnd > 0.001
                                        ? 'text-rose-300'
                                        : 'text-violet-300/45'
                                    }`}
                                  >
                                    {line.remainingAmountTnd.toFixed(3)} {cur}
                                  </td>
                                  <td className="p-3 text-center">
                                    {renderStatusBadge(line.paymentStatus)}
                                  </td>
                                  <td className="p-3 text-end">
                                    <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                                      {line.payments.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => toggleExpand(line.voucher.id)}
                                          className="px-2 py-1 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-violet-100 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          {isExpanded ? (
                                            <ChevronUp className="w-3 h-3" />
                                          ) : (
                                            <ChevronDown className="w-3 h-3" />
                                          )}
                                          <span>({line.payments.length})</span>
                                        </button>
                                      )}

                                      <button
                                        type="button"
                                        onClick={() => onOpenPaymentModal(line.voucher)}
                                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                                          canPay && line.remainingAmountTnd > 0.001
                                            ? 'bg-emerald-600/90 hover:bg-emerald-500 text-white'
                                            : 'bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 border border-violet-300/18'
                                        }`}
                                      >
                                        {canPay && line.remainingAmountTnd > 0.001 ? (
                                          <>
                                            <DollarSign className="w-3 h-3" />
                                            <span>{tr(lang, 'Encaisser', 'خلاص')}</span>
                                          </>
                                        ) : (
                                          <>
                                            <Eye className="w-3 h-3" />
                                            <span>{tr(lang, 'Détails', 'التفاصيل')}</span>
                                          </>
                                        )}
                                      </button>

                                      {onPrintVoucherA4 && (
                                        <button
                                          type="button"
                                          onClick={() => onPrintVoucherA4(line.voucher)}
                                          className="px-2 py-1 bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 rounded-full border border-violet-300/18 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                          title={tr(lang, 'Imprimer A4', 'طباعة A4')}
                                        >
                                          <Printer className="w-3 h-3" />
                                          <span>A4</span>
                                        </button>
                                      )}

                                      {onPrintVoucherTicket && (
                                        <button
                                          type="button"
                                          onClick={() => onPrintVoucherTicket(line.voucher)}
                                          className="px-2 py-1 bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/25 text-violet-100 rounded-full text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                          title={tr(lang, 'Imprimer Ticket', 'طباعة تذكرة')}
                                        >
                                          <Printer className="w-3 h-3" />
                                          <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                                {isExpanded && line.payments.length > 0 && (
                                  <tr className="bg-[#151126]/70">
                                    <td colSpan={8} className="px-6 py-2.5">
                                      <div className="space-y-1">
                                        <span className="text-[10px] font-bold uppercase text-violet-300/65 block">
                                          {tr(lang, 'Détail des encaissements enregistrés :', 'تفاصيل الدفعات المستخلصة:')}
                                        </span>
                                        {line.payments.map((p) => (
                                          <div
                                            key={p.id}
                                            className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[#1c1730]/90 px-3 py-1.5 rounded-lg border border-violet-300/12"
                                          >
                                            <div className="flex items-center gap-2">
                                              <span className="font-mono text-violet-300/70">
                                                {formatDateLocalized(p.payment_date, lang)}
                                              </span>
                                              <span className="font-semibold text-white">
                                                {formatPaymentModeLabel(p.payment_mode, lang)}
                                              </span>
                                              {p.reference && (
                                                <span className="font-mono text-[10px] text-violet-300/60">
                                                  ({p.reference})
                                                </span>
                                              )}
                                              {p.notes && (
                                                <span className="text-[10px] text-violet-300/50">
                                                  — {p.notes}
                                                </span>
                                              )}
                                            </div>
                                            <span className="font-mono font-bold text-emerald-300">
                                              +{Number(p.amount_tnd).toFixed(3)} {cur}
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Previous Transactions Section when startDate filters out earlier sales */}
                {startDate && statement.previousVouchers.length > 0 && (
                  <div className="erp-glass-card rounded-2xl border-amber-400/25 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowPreviousVouchers((v) => !v)}
                      className="w-full px-4 py-3 bg-amber-500/12 hover:bg-amber-500/20 flex items-center justify-between text-xs font-bold text-amber-200 transition cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <History className="w-4 h-4 text-amber-300" />
                        <span>
                          {tr(
                            lang,
                            'Transactions antérieures (avant le {date}) : {count} bon(s) · Solde antérieur : {solde} TND',
                            'المبيعات السابقة (قبل {date}): {count} فاتورة · المتبقي: {solde} د.ت',
                            {
                              date: formatDateLocalized(startDate, lang),
                              count: statement.previousVouchers.length,
                              solde: statement.previousPeriodOutstandingTnd.toFixed(3),
                            }
                          )}
                        </span>
                      </div>
                      {showPreviousVouchers ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>

                    {showPreviousVouchers && (
                      <div className="border-t border-amber-400/20">
                        <div className="md:hidden divide-y divide-violet-300/10">
                          {statement.previousVouchers.map((line) => (
                            <div key={line.voucher.id} className="p-3 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <span className="font-mono font-bold text-xs text-white block">
                                    {line.voucher.doc_number}
                                  </span>
                                  <span className="font-mono text-[10px] text-violet-300/65 block">
                                    {line.dateTimeDisplay}
                                  </span>
                                </div>
                                {renderStatusBadge(line.paymentStatus)}
                              </div>
                              <div className="text-[11px] text-violet-100/85">
                                {(line.voucher.items || [])
                                  .map((it) => `${it.designation} (x${it.quantity})`)
                                  .join(', ')}
                              </div>
                              <div className="flex items-center justify-between text-[11px] font-mono">
                                <span className="text-white">
                                  {line.totalAmountTnd.toFixed(3)} {cur}
                                </span>
                                <span className="text-emerald-300">
                                  {tr(lang, 'Payé:', 'مدفوع:')} {line.paidAmountTnd.toFixed(3)}
                                </span>
                                <span className="font-bold text-rose-300">
                                  {tr(lang, 'Reste:', 'متبقي:')} {line.remainingAmountTnd.toFixed(3)}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => onOpenPaymentModal(line.voucher)}
                                className="w-full py-1.5 min-h-[36px] bg-violet-500/20 hover:bg-violet-500/35 border border-violet-400/25 text-white rounded-full text-xs font-bold cursor-pointer"
                              >
                                {canPay && line.remainingAmountTnd > 0.001
                                  ? tr(lang, 'Encaisser', 'خلاص')
                                  : tr(lang, 'Détails', 'التفاصيل')}
                              </button>
                            </div>
                          ))}
                        </div>
                        <div className="hidden md:block overflow-x-auto">
                          <table className="w-full text-xs text-start">
                            <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold text-[10px] uppercase">
                              <tr>
                                <th className="p-2.5">{tr(lang, 'N° Bon', 'رقم الفاتورة')}</th>
                                <th className="p-2.5">{tr(lang, 'Date & Heure', 'التاريخ')}</th>
                                <th className="p-2.5">{tr(lang, 'Articles', 'المنتجات')}</th>
                                <th className="p-2.5 text-end">{tr(lang, 'Total', 'الإجمالي')}</th>
                                <th className="p-2.5 text-end">{tr(lang, 'Payé', 'المدفوع')}</th>
                                <th className="p-2.5 text-end">{tr(lang, 'Reste', 'المتبقي')}</th>
                                <th className="p-2.5 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
                                <th className="p-2.5 text-end">{tr(lang, 'Action', 'إجراء')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-violet-300/8">
                              {statement.previousVouchers.map((line) => (
                                <tr key={line.voucher.id} className="hover:bg-violet-400/[0.06]">
                                  <td className="p-2.5 font-mono font-bold text-white">
                                    {line.voucher.doc_number}
                                  </td>
                                  <td className="p-2.5 font-mono text-violet-300/65">
                                    {line.dateTimeDisplay}
                                  </td>
                                  <td className="p-2.5 text-[11px] text-violet-100/85">
                                    {(line.voucher.items || [])
                                      .map((it) => `${it.designation} (x${it.quantity})`)
                                      .join(', ')}
                                  </td>
                                  <td className="p-2.5 text-end font-mono text-white">
                                    {line.totalAmountTnd.toFixed(3)} {cur}
                                  </td>
                                  <td className="p-2.5 text-end font-mono text-emerald-300">
                                    {line.paidAmountTnd.toFixed(3)} {cur}
                                  </td>
                                  <td className="p-2.5 text-end font-mono font-bold text-rose-300">
                                    {line.remainingAmountTnd.toFixed(3)} {cur}
                                  </td>
                                  <td className="p-2.5 text-center">
                                    {renderStatusBadge(line.paymentStatus)}
                                  </td>
                                  <td className="p-2.5 text-end">
                                    <button
                                      type="button"
                                      onClick={() => onOpenPaymentModal(line.voucher)}
                                      className="px-2.5 py-0.5 bg-violet-500/20 hover:bg-violet-500/35 border border-violet-400/25 text-white rounded-full text-[10px] font-bold cursor-pointer"
                                    >
                                      {canPay && line.remainingAmountTnd > 0.001
                                        ? tr(lang, 'Encaisser', 'خلاص')
                                        : tr(lang, 'Détails', 'التفاصيل')}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Off-screen PDF-safe A4 Sheet */}
      {statement && (
        <div
          style={{
            position: 'fixed',
            left: '-99999px',
            top: 0,
            width: '760px',
            pointerEvents: 'none',
          }}
        >
          <div
            id="sales-customer-statement-pdf-sheet"
            dir={isRtl ? 'rtl' : 'ltr'}
            lang={lang}
            style={{
              backgroundColor: '#ffffff',
              color: '#000000',
              fontFamily: isRtl
                ? "'Noto Sans Arabic', 'Amiri', Arial, sans-serif"
                : "'Plus Jakarta Sans', Arial, sans-serif",
              padding: '24px',
              fontSize: '11px',
              lineHeight: '1.45',
            }}
          >
            <PdfStatementHeader
              settings={settings}
              category={tr(lang, 'État des Ventes', 'كشف مالي')}
              title={tr(lang, 'RELEVÉ DE COMPTE CLIENT — VENTES', 'كشف حساب الحريف — المبيعات')}
              arabicSubtitle="كشف حساب الحريف — المبيعات"
              generatedAt={statement.generatedAt}
              lang={lang}
            />

            <div
              style={{
                backgroundColor: '#fafafa',
                border: '1px solid #d4d4d8',
                padding: '10px 12px',
                marginBottom: '12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <div style={{ fontSize: '9px', fontWeight: 700, textTransform: 'uppercase', color: '#71717a' }}>
                  {tr(lang, 'Client', 'الحريف')}
                </div>
                <div style={{ fontWeight: 900, fontSize: '12px', color: '#000000' }}>
                  {statement.customer.name}
                </div>
                <div style={{ color: '#52525b', fontSize: '10px', fontFamily: 'monospace' }} dir="ltr">
                  {statement.customer.phone || '-'}
                  {statement.customer.clientIdNumber ? ` · ID: ${statement.customer.clientIdNumber}` : ''}
                  {statement.customer.taxId ? ` · MF: ${statement.customer.taxId}` : ''}
                </div>
              </div>
              <div style={{ textAlign: isRtl ? 'left' : 'right' }}>
                <div style={{ fontSize: '9px', fontWeight: 700, textTransform: 'uppercase', color: '#71717a' }}>
                  {tr(lang, 'Période sélectionnée', 'الفترة المختارة')}
                </div>
                <div style={{ fontWeight: 800, fontFamily: isRtl ? "'Noto Sans Arabic', monospace" : 'monospace', color: '#000000' }}>
                  {periodRangeText}
                </div>
              </div>
            </div>

            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                marginBottom: '12px',
                fontSize: '10px',
              }}
            >
              <tbody>
                <tr style={{ backgroundColor: '#ffffff' }}>
                  <td style={{ border: '1px solid #d4d4d8', padding: '7px' }}>
                    <div style={{ fontSize: '8.5px', color: '#71717a', fontWeight: 700, textTransform: 'uppercase' }}>
                      {tr(lang, 'Factures', 'الفواتير')}
                    </div>
                    <strong style={{ fontSize: '12px', fontFamily: 'monospace' }}>
                      {statement.periodSummary.vouchersCount}
                    </strong>
                  </td>
                  <td style={{ border: '1px solid #d4d4d8', padding: '7px' }}>
                    <div style={{ fontSize: '8.5px', color: '#71717a', fontWeight: 700, textTransform: 'uppercase' }}>
                      {tr(lang, 'Impayées', 'غير خالصة')}
                    </div>
                    <strong style={{ fontSize: '12px', fontFamily: 'monospace' }}>
                      {statement.periodSummary.unpaidCount}
                    </strong>
                  </td>
                  <td style={{ border: '1px solid #d4d4d8', padding: '7px' }}>
                    <div style={{ fontSize: '8.5px', color: '#71717a', fontWeight: 700, textTransform: 'uppercase' }}>
                      {tr(lang, 'Partielles', 'جزئية')}
                    </div>
                    <strong style={{ fontSize: '12px', fontFamily: 'monospace' }}>
                      {statement.periodSummary.partialCount}
                    </strong>
                  </td>
                  <td style={{ border: '1px solid #d4d4d8', padding: '7px' }}>
                    <div style={{ fontSize: '8.5px', color: '#71717a', fontWeight: 700, textTransform: 'uppercase' }}>
                      {tr(lang, 'Total Ventes', 'إجمالي المبيعات')}
                    </div>
                    <strong style={{ fontSize: '12px', fontFamily: 'monospace' }} dir="ltr">
                      {statement.periodSummary.totalAmountTnd.toFixed(3)} {cur}
                    </strong>
                  </td>
                  <td style={{ border: '1px solid #d4d4d8', padding: '7px' }}>
                    <div style={{ fontSize: '8.5px', color: '#71717a', fontWeight: 700, textTransform: 'uppercase' }}>
                      {tr(lang, 'Payé', 'المدفوع')}
                    </div>
                    <strong style={{ fontSize: '12px', fontFamily: 'monospace' }} dir="ltr">
                      {statement.periodSummary.totalPaidTnd.toFixed(3)} {cur}
                    </strong>
                  </td>
                  <td style={{ border: '2px solid #000000', padding: '7px', backgroundColor: '#f4f4f5' }}>
                    <div style={{ fontSize: '8.5px', color: '#000000', fontWeight: 800, textTransform: 'uppercase' }}>
                      {tr(lang, 'Reste', 'المتبقي')}
                    </div>
                    <strong style={{ fontSize: '12px', fontFamily: 'monospace', fontWeight: 900 }} dir="ltr">
                      {statement.periodSummary.totalOutstandingTnd.toFixed(3)} {cur}
                    </strong>
                  </td>
                </tr>
                <tr style={{ backgroundColor: '#f4f4f5', color: '#000000' }}>
                  <td colSpan={6} style={{ border: '2px solid #000000', padding: '8px 10px', fontWeight: 900, fontSize: '11px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>
                        {tr(
                          lang,
                          'SOLDE GLOBAL RESTANT DÛ (Toutes périodes) :',
                          'الرصيد الإجمالي العام على الحريف (كل الفترات):'
                        )}
                      </span>
                      <span style={{ fontFamily: 'monospace', fontSize: '12px' }} dir="ltr">
                        {statement.overallSummary.totalOutstandingTnd.toFixed(3)} {cur}
                      </span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>

            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9.5px', border: '1px solid #a1a1aa' }}>
              <thead>
                <tr style={{ backgroundColor: '#f4f4f5', color: '#000000', borderBottom: '2px solid #000000' }}>
                  <th style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'right' : 'left', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase' }}>
                    {tr(lang, 'N° Facture', 'رقم الفاتورة')}
                  </th>
                  <th style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'right' : 'left', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase' }}>
                    {tr(lang, 'Date & Heure', 'التاريخ والتوقيت')}
                  </th>
                  <th style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'right' : 'left', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase' }}>
                    {tr(lang, 'Produits, Qtés & P.U', 'المنتجات والكميات والأسعار')}
                  </th>
                  <th style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'left' : 'right', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase' }}>
                    {tr(lang, 'Total', 'الإجمالي')}
                  </th>
                  <th style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'left' : 'right', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase' }}>
                    {tr(lang, 'Payé', 'المدفوع')}
                  </th>
                  <th style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'left' : 'right', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase' }}>
                    {tr(lang, 'Reste', 'المتبقي')}
                  </th>
                  <th style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: 'center', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase' }}>
                    {tr(lang, 'Statut', 'الحالة')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {statement.vouchers.map((line, idx) => (
                  <React.Fragment key={line.voucher.id}>
                    <tr style={{ backgroundColor: idx % 2 === 1 ? '#fafafa' : '#ffffff' }}>
                      <td style={{ border: '1px solid #d4d4d8', padding: '5px', fontWeight: 700, fontFamily: 'monospace' }}>
                        {line.voucher.doc_number}
                      </td>
                      <td style={{ border: '1px solid #d4d4d8', padding: '5px', fontFamily: 'monospace' }} dir="ltr">
                        {line.dateTimeDisplay}
                      </td>
                      <td style={{ border: '1px solid #d4d4d8', padding: '5px' }}>
                        {(line.voucher.items || [])
                          .map(
                            (it) =>
                              `${it.designation}: ${Number(it.quantity).toFixed(3)} × ${Number(
                                it.unit_price_tnd
                              ).toFixed(3)}`
                          )
                          .join(' | ')}
                      </td>
                      <td style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'left' : 'right', fontFamily: 'monospace' }} dir="ltr">
                        {line.totalAmountTnd.toFixed(3)} {cur}
                      </td>
                      <td style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'left' : 'right', fontFamily: 'monospace' }} dir="ltr">
                        {line.paidAmountTnd.toFixed(3)} {cur}
                      </td>
                      <td style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: isRtl ? 'left' : 'right', fontWeight: 800, fontFamily: 'monospace' }} dir="ltr">
                        {line.remainingAmountTnd.toFixed(3)} {cur}
                      </td>
                      <td style={{ border: '1px solid #d4d4d8', padding: '5px', textAlign: 'center', fontWeight: 800, fontSize: '8.5px', textTransform: 'uppercase' }}>
                        {formatPaymentStatusLabel(line.paymentStatus, lang)}
                      </td>
                    </tr>
                    {line.payments.length > 0 && (
                      <tr style={{ backgroundColor: '#f4f4f5' }}>
                        <td
                          colSpan={7}
                          style={{
                            border: '1px solid #d4d4d8',
                            padding: '4px 8px',
                            fontSize: '8.5px',
                            color: '#27272a',
                          }}
                        >
                          <strong style={{ color: '#000000' }}>{tr(lang, 'Paiements :', 'الدفعات :')}</strong>{' '}
                          {line.payments
                            .map(
                              (p) =>
                                `${formatDateLocalized(p.payment_date, lang)} · ${Number(p.amount_tnd).toFixed(
                                  3
                                )} ${cur} (${formatPaymentModeLabel(p.payment_mode, lang)}${
                                  p.reference ? ` - ${p.reference}` : ''
                                })`
                            )
                            .join(' | ')}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>

            <PdfStatementFooter
              settings={settings}
              partyRoleFr="Signature du Client"
              partyRoleAr="توقيع الحريف"
              lang={lang}
            />
          </div>
        </div>
      )}
    </div>
    </ModalPortal>
  );
};
