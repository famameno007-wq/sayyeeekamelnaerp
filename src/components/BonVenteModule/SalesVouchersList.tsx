import React, { useMemo, useState } from 'react';
import { SalesVoucher, SalesVoucherPayment, PaymentStatus } from '../../types/production';
import {
  Language,
  tr,
  isRtlLang,
  formatDateTimeLocalized,
  formatNumberLocalized,
  formatPaymentModeLabel,
  formatPaymentStatusLabel,
} from '../../lib/i18n';
import {
  buildSalesCustomerStatementLine,
  normalizeSalesCustomerKey,
} from '../../lib/statements';
import {
  Plus,
  Printer,
  Search,
  CheckCircle2,
  Clock,
  Eye,
  X,
  FileSpreadsheet,
  Receipt,
  Calendar,
  FileText,
  DollarSign,
  AlertTriangle,
  Edit3,
  Ban,
  Layers,
} from 'lucide-react';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface SalesVouchersListProps {
  vouchers: SalesVoucher[];
  voucherPayments?: SalesVoucherPayment[];
  legacyPayeFallback?: boolean;
  canCreate: boolean;
  canEdit?: boolean;
  canPay: boolean;
  canExport: boolean;
  lang: Language;
  onNewVoucher: () => void;
  onEditVoucher?: (voucher: SalesVoucher) => void;
  onCancelVoucher?: (voucherId: string, reason: string) => Promise<void>;
  onMarkAsPaid: (voucherId: string) => Promise<void>;
  onRecordPayment?: (voucher: SalesVoucher) => void;
  onOpenCustomerStatement?: (customerKey?: string) => void;
  onPrintA4: (voucher: SalesVoucher) => void;
  onPrintTicket: (voucher: SalesVoucher) => void;
  onExportExcel: () => void;
}

export const SalesVouchersList: React.FC<SalesVouchersListProps> = ({
  vouchers,
  voucherPayments = [],
  legacyPayeFallback = false,
  canCreate,
  canEdit = false,
  canPay,
  canExport,
  lang,
  onNewVoucher,
  onEditVoucher,
  onCancelVoucher,
  onMarkAsPaid,
  onRecordPayment,
  onOpenCustomerStatement,
  onPrintA4,
  onPrintTicket,
  onExportExcel,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');

  const [searchTerm, setSearchTerm] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PaymentStatus>('ALL');
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<SalesVoucher | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const detailBackdropProps = useBackdropClose(() => setSelectedVoucherId(null));
  const cancelBackdropProps = useBackdropClose(() => setCancelTarget(null), Boolean(cancellingId));

  const enrichedLines = useMemo(
    () =>
      vouchers.map((v) =>
        buildSalesCustomerStatementLine(v, voucherPayments, { legacyPayeFallback })
      ),
    [vouchers, voucherPayments, legacyPayeFallback]
  );

  const selectedLine = useMemo(
    () =>
      selectedVoucherId
        ? enrichedLines.find((l) => l.voucher.id === selectedVoucherId) || null
        : null,
    [enrichedLines, selectedVoucherId]
  );

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return enrichedLines.filter((line) => {
      const v = line.voucher;
      if (statusFilter !== 'ALL' && line.paymentStatus !== statusFilter) return false;
      if (dateFilter && line.isoDate !== dateFilter) return false;
      if (!q) return true;
      const matchesMeta =
        (v.doc_number || '').toLowerCase().includes(q) ||
        (v.client_name || '').toLowerCase().includes(q) ||
        (v.client_phone || '').toLowerCase().includes(q) ||
        (v.client_id_number || '').toLowerCase().includes(q) ||
        (v.tax_id || '').toLowerCase().includes(q) ||
        (v.date || '').toLowerCase().includes(q);
      const matchesItems = (v.items || []).some((it) =>
        (it.designation || '').toLowerCase().includes(q)
      );
      return matchesMeta || matchesItems;
    });
  }, [enrichedLines, searchTerm, dateFilter, statusFilter]);

  const stats = useMemo(() => {
    const activeLines = enrichedLines.filter((l) => l.voucher.status !== 'ANNULE');
    const totalCount = activeLines.length;
    const totalAmount = activeLines.reduce((s, l) => s + l.totalAmountTnd, 0);
    const paidAmount = activeLines.reduce((s, l) => s + l.paidAmountTnd, 0);
    const unpaidAmount = activeLines.reduce((s, l) => s + l.remainingAmountTnd, 0);
    return { totalCount, totalAmount, paidAmount, unpaidAmount };
  }, [enrichedLines]);

  const handlePayClick = async (voucher: SalesVoucher) => {
    if (voucher.status === 'ANNULE' || voucher.payment_status === 'PAYE' || payingId === voucher.id) return;
    setActionError(null);
    setPayingId(voucher.id);
    try {
      await onMarkAsPaid(voucher.id);
    } catch (err: any) {
      setActionError(
        err?.message || tr(lang, 'Erreur lors de la validation du paiement.', 'خطأ أثناء تأكيد الدفع.')
      );
    } finally {
      setPayingId(null);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || !onCancelVoucher || cancellingId) return;
    setActionError(null);
    setCancellingId(cancelTarget.id);
    try {
      await onCancelVoucher(cancelTarget.id, cancelReason);
      setCancelTarget(null);
      setCancelReason('');
      if (selectedVoucherId === cancelTarget.id) {
        setSelectedVoucherId(null);
      }
    } catch (err: any) {
      setActionError(
        err?.message ||
          tr(lang, "Erreur lors de l'annulation du bon de vente.", 'تعذر إلغاء وصل البيع.')
      );
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Action Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 md:gap-4">
        <div className="hidden md:block">
          <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-2.5">
            <Receipt className="w-6 h-6 text-violet-400" />
            <span>{tr(lang, 'Bons de Vente', 'وصولات البيع')}</span>
          </h2>
          <p className="text-sm text-violet-200/70 mt-0.5">
            {tr(
              lang,
              'Gestion des bons de vente liés au stock cuves — encaissements en Caisse et relevés clients',
              'إدارة وصولات البيع المرتبطة بمخزون الخزانات — متابعة الدفعات وكشوفات الحرفاء'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenCustomerStatement && (
            <button
              type="button"
              onClick={() => onOpenCustomerStatement()}
              className="min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] text-amber-300 border border-violet-300/20 rounded-full font-black text-xs shadow-sm transition-colors cursor-pointer"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>{tr(lang, 'Relevé Client', 'كشف حساب الحريف')}</span>
            </button>
          )}
          {canExport && (
            <button
              type="button"
              onClick={onExportExcel}
              className="min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 border border-violet-300/20 rounded-full font-bold text-xs shadow-sm transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{tr(lang, 'Excel', 'إكسل')}</span>
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={onNewVoucher}
              className="flex-1 sm:flex-initial min-h-[42px] erp-pill-cta flex items-center justify-center gap-1.5 px-4 py-2 text-white rounded-full font-black text-xs sm:text-sm transition-all cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{tr(lang, 'Nouveau Bon de Vente', 'وصل بيع جديد')}</span>
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs font-bold text-rose-200">
          {actionError}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="erp-glass-card p-4 rounded-2xl">
          <div className="text-[11px] font-black uppercase text-violet-300/75">
            {tr(lang, 'Nombre de Bons', 'عدد الوصولات')}
          </div>
          <div className="text-2xl font-black text-white mt-1 font-mono tabular-nums">
            {stats.totalCount}
          </div>
          <div className="text-[11px] text-violet-300/50 mt-0.5">
            {tr(lang, 'Historique complet', 'السجل الكامل')}
          </div>
        </div>
        <div className="erp-glass-card p-4 rounded-2xl">
          <div className="text-[11px] font-black uppercase text-violet-300/75">
            {tr(lang, 'Montant Global', 'المبلغ الجملي')}
          </div>
          <div className="text-2xl font-black text-white mt-1 font-mono tabular-nums" dir="ltr">
            {formatNumberLocalized(stats.totalAmount, lang, 3)}{' '}
            <span className="text-xs font-bold text-violet-300/70">{cur}</span>
          </div>
          <div className="text-[11px] text-violet-300/50 mt-0.5">
            {tr(lang, 'Total émis', 'مجموع الوصولات الصادرة')}
          </div>
        </div>
        <div className="erp-glass-card p-4 rounded-2xl border-emerald-400/25 bg-emerald-500/[0.08]">
          <div className="text-[11px] font-black uppercase text-emerald-300">
            {tr(lang, 'Encaissé (Reçu)', 'المبلغ المستخلص (خالص)')}
          </div>
          <div className="text-2xl font-black text-emerald-200 mt-1 font-mono tabular-nums" dir="ltr">
            {formatNumberLocalized(stats.paidAmount, lang, 3)}{' '}
            <span className="text-xs font-bold text-emerald-300/80">{cur}</span>
          </div>
          <div className="text-[11px] text-emerald-300/70 mt-0.5">
            {tr(lang, 'Crédité dans la Caisse', 'مضاف إلى الصندوق')}
          </div>
        </div>
        <div className="erp-glass-card p-4 rounded-2xl border-amber-400/25 bg-amber-500/[0.08]">
          <div className="text-[11px] font-black uppercase text-amber-300">
            {tr(lang, 'Reste à Encaisser', 'قيد الانتظار (غير خالص)')}
          </div>
          <div className="text-2xl font-black text-amber-200 mt-1 font-mono tabular-nums" dir="ltr">
            {formatNumberLocalized(stats.unpaidAmount, lang, 3)}{' '}
            <span className="text-xs font-bold text-amber-300/80">{cur}</span>
          </div>
          <div className="text-[11px] text-amber-300/70 mt-0.5">
            {tr(lang, 'Créances ventes en attente', 'المتبقي للتحصيل')}
          </div>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="erp-glass-card p-4 rounded-2xl flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="relative flex-1">
          <Search
            className={`w-4 h-4 text-violet-300/60 ${
              isRtl ? 'right-3.5' : 'left-3.5'
            } absolute top-1/2 -translate-y-1/2`}
          />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={tr(
              lang,
              'Rechercher par N° bon (BON-VTE...), nom du client, téléphone, ID ou article...',
              'بحث برقم الوصل، اسم الحريف، الهاتف، بطاقة التعريف أو الصنف...'
            )}
            className={`w-full ${
              isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'
            } py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm font-medium text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400`}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl px-3 py-1.5">
            <Calendar className="w-4 h-4 text-violet-300/70" />
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="bg-transparent text-xs font-bold text-white focus:outline-none"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="text-violet-300/60 hover:text-white cursor-pointer"
                title={tr(lang, 'Effacer la date', 'مسح التاريخ')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center bg-[#120f1e]/90 border border-violet-300/15 p-1 rounded-xl">
            {(['ALL', 'IMPAYE', 'PARTIEL', 'PAYE'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#2c2548] text-white border border-violet-400/25 shadow-sm'
                    : 'text-violet-200/70 hover:text-white'
                }`}
              >
                {st === 'ALL'
                  ? tr(lang, 'Tous', 'الكل')
                  : st === 'IMPAYE'
                  ? tr(lang, 'Non payés', 'غير خالصة')
                  : st === 'PARTIEL'
                  ? tr(lang, 'Partiels', 'جزئية')
                  : tr(lang, 'Payés', 'خالصة')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Smartphone Cards (< md) + Desktop Table (>= md) */}
      <div className="erp-glass-surface rounded-2xl overflow-hidden">
        <div className="md:hidden divide-y divide-violet-300/10">
          {filtered.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-violet-300/55">
              {tr(lang, 'Aucun bon de vente trouvé.', 'لم يتم العثور على أي وصل بيع.')}
            </div>
          ) : (
            filtered.map((line) => {
              const v = line.voucher;
              const isCancelled = v.status === 'ANNULE';
              const isPaid = line.paymentStatus === 'PAYE';
              const isPartial = line.paymentStatus === 'PARTIEL';
              const itemsSummary = (v.items || [])
                .map((it) => `${it.designation} (x${it.quantity})`)
                .join(', ');
              const allocs = v.tank_allocations || [];
              return (
                <div
                  key={v.id}
                  className={`p-3.5 space-y-2.5 ${isCancelled ? 'opacity-65 bg-rose-950/15' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-black text-xs text-white">{v.doc_number}</span>
                        <span className="text-[11px] text-violet-300/65 font-mono">· {v.date}</span>
                        {isCancelled && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-400/35">
                            {tr(lang, 'ANNULÉ', 'ملغى')}
                          </span>
                        )}
                      </div>
                      {onOpenCustomerStatement ? (
                        <button
                          type="button"
                          onClick={() => onOpenCustomerStatement(normalizeSalesCustomerKey(v.client_name))}
                          className="font-extrabold text-sm text-white hover:text-violet-300 underline-offset-2 hover:underline text-start mt-0.5 block truncate max-w-full cursor-pointer"
                        >
                          {v.client_name}
                        </button>
                      ) : (
                        <h4 className="font-extrabold text-sm text-white truncate mt-0.5">{v.client_name}</h4>
                      )}
                      <p className="text-[11px] text-violet-200/75 truncate">
                        {itemsSummary || '-'}
                      </p>
                      {allocs.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {allocs.map((a, idx) => (
                            <span
                              key={`${a.tank_id}-${idx}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/25 text-[10px] font-mono font-bold text-emerald-200"
                            >
                              <Layers className="w-2.5 h-2.5" />
                              {a.tank_code || a.tank_name || tr(lang, 'Cuve', 'خزان')}: {formatNumberLocalized(Number(a.quantity), lang, 3)} L
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0">
                      {isPaid ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{formatPaymentStatusLabel('PAYE', lang)}</span>
                        </span>
                      ) : isPartial ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 text-amber-300 border border-amber-400/25">
                          <Clock className="w-3 h-3" />
                          <span>{formatPaymentStatusLabel('PARTIEL', lang)}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-300 border border-rose-400/25">
                          <AlertTriangle className="w-3 h-3" />
                          <span>{formatPaymentStatusLabel('IMPAYE', lang)}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#130f21]/75 border border-violet-300/10 p-2.5 text-center tabular-nums">
                    <div>
                      <span className="text-[10px] text-violet-300/65 block">{tr(lang, 'Total', 'الإجمالي')}</span>
                      <span className="font-mono font-black text-xs text-white" dir="ltr">
                        {formatNumberLocalized(line.totalAmountTnd, lang, 3)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-emerald-300/80 block">{tr(lang, 'Payé', 'المدفوع')}</span>
                      <span className="font-mono font-bold text-xs text-emerald-300" dir="ltr">
                        {formatNumberLocalized(line.paidAmountTnd, lang, 3)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-rose-300/80 block">{tr(lang, 'Reste', 'الباقي')}</span>
                      <span className={`font-mono font-black text-xs ${line.remainingAmountTnd > 0.001 ? 'text-rose-300' : 'text-violet-300/60'}`} dir="ltr">
                        {formatNumberLocalized(line.remainingAmountTnd, lang, 3)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedVoucherId(v.id)}
                      className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 bg-white/[0.06] border border-violet-300/15 text-violet-100 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'Détails', 'التفاصيل')}</span>
                    </button>
                    {!isCancelled && canEdit && onEditVoucher && (
                      <button
                        type="button"
                        onClick={() => onEditVoucher(v)}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 bg-violet-500/20 border border-violet-400/25 text-violet-100 rounded-xl text-xs font-bold cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Modifier', 'تعديل')}</span>
                      </button>
                    )}
                    {!isCancelled && !isPaid && canPay && onRecordPayment && (
                      <button
                        type="button"
                        onClick={() => onRecordPayment(v)}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 bg-amber-500/90 text-slate-950 rounded-xl text-xs font-black cursor-pointer"
                      >
                        <DollarSign className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Régler', 'دفعة')}</span>
                      </button>
                    )}
                    {!isCancelled && !isPaid && canPay && (
                      <button
                        type="button"
                        disabled={payingId === v.id}
                        onClick={() => handlePayClick(v)}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600/90 text-white rounded-xl text-xs font-black disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Payée', 'خالص')}</span>
                      </button>
                    )}
                    {!isCancelled && canEdit && onCancelVoucher && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelTarget(v);
                          setCancelReason('');
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-500/15 border border-rose-400/30 text-rose-200 rounded-xl text-xs font-bold cursor-pointer"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Annuler', 'إلغاء')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onPrintA4(v)}
                      className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 bg-white/[0.06] text-violet-100 border border-violet-300/18 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>A4</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPrintTicket(v)}
                      className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 bg-violet-500/20 border border-violet-400/25 text-violet-100 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} border-collapse`}>
            <thead>
              <tr className="bg-[#251f3f]/90 border-b border-violet-300/12 text-[11px] font-black uppercase tracking-wider text-violet-200/80">
                <th className="py-3.5 px-4">{tr(lang, 'N° Bon & Date', 'رقم الوصل والتاريخ')}</th>
                <th className="py-3.5 px-4">{tr(lang, 'Client', 'الحريف')}</th>
                <th className="py-3.5 px-4">{tr(lang, 'Articles', 'المواد / الأصناف')}</th>
                <th className={`py-3.5 px-4 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Montant & Solde', 'المبلغ الجملي')}
                </th>
                <th className="py-3.5 px-4 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
                <th className={`py-3.5 px-4 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Actions', 'الإجراءات')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-300/8 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-violet-300/50 font-medium">
                    {tr(lang, 'Aucun bon de vente trouvé.', 'لم يتم العثور على أي وصل بيع.')}
                  </td>
                </tr>
              ) : (
                filtered.map((line) => {
                  const v = line.voucher;
                  const isCancelled = v.status === 'ANNULE';
                  const isPaid = line.paymentStatus === 'PAYE';
                  const isPartial = line.paymentStatus === 'PARTIEL';
                  const itemsSummary = (v.items || [])
                    .map((it) => `${it.designation} (x${it.quantity})`)
                    .join(', ');
                  const allocs = v.tank_allocations || [];
                  return (
                    <tr
                      key={v.id}
                      className={`hover:bg-violet-400/[0.06] transition-colors ${
                        isCancelled ? 'opacity-65 bg-rose-950/15' : ''
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-black text-white text-xs">
                            {v.doc_number}
                          </span>
                          {isCancelled && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-400/35">
                              {tr(lang, 'ANNULÉ', 'ملغى')}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-violet-300/60 font-semibold mt-0.5">{v.date}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          {onOpenCustomerStatement ? (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenCustomerStatement(normalizeSalesCustomerKey(v.client_name))
                              }
                              className="font-bold text-white hover:text-violet-300 hover:underline text-start cursor-pointer"
                              title={tr(lang, 'Ouvrir le relevé de ce client', 'فتح كشف حساب هذا الحريف')}
                            >
                              {v.client_name}
                            </button>
                          ) : (
                            <span className="font-bold text-white">{v.client_name}</span>
                          )}
                        </div>
                        <div className="text-xs text-violet-300/60 flex flex-wrap gap-x-2">
                          {v.client_phone && (
                            <span>
                              {tr(lang, 'Tél:', 'الهاتف:')} {v.client_phone}
                            </span>
                          )}
                          {v.client_id_number && (
                            <span>
                              {tr(lang, 'ID:', 'ب.ت.و:')} {v.client_id_number}
                            </span>
                          )}
                          {v.tax_id && (
                            <span>
                              {tr(lang, 'MF:', 'المعرّف الجبائي:')} {v.tax_id}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 max-w-xs">
                        <div
                          className="text-xs font-medium text-violet-100/85 truncate"
                          title={itemsSummary}
                        >
                          {itemsSummary || '-'}
                        </div>
                        <div className="text-[11px] text-violet-300/50">
                          {tr(lang, '{count} article(s)', '{count} صنف', {
                            count: (v.items || []).length,
                          })}
                        </div>
                        {allocs.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {allocs.map((a, idx) => (
                              <span
                                key={`${a.tank_id}-${idx}`}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/25 text-[10px] font-mono font-bold text-emerald-200"
                              >
                                <Layers className="w-2.5 h-2.5" />
                                {a.tank_code || a.tank_name || tr(lang, 'Cuve', 'خزان')}: {formatNumberLocalized(Number(a.quantity), lang, 3)} L
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td
                        className={`py-3.5 px-4 ${
                          isRtl ? 'text-left' : 'text-right'
                        } font-black text-white font-mono tabular-nums`}
                      >
                        <div dir="ltr">
                          {formatNumberLocalized(line.totalAmountTnd, lang, 3)}{' '}
                          <span className="text-xs font-bold text-violet-300/70">{cur}</span>
                        </div>
                        {(isPartial || (!isPaid && line.paidAmountTnd > 0.001)) && (
                          <div className="text-[10px] font-mono mt-0.5 space-x-1.5">
                            <span className="text-emerald-300">
                              {tr(lang, 'Payé:', 'مدفوع:')} {formatNumberLocalized(line.paidAmountTnd, lang, 3)}
                            </span>
                            <span className="text-rose-300">
                              · {tr(lang, 'Reste:', 'متبقي:')} {formatNumberLocalized(line.remainingAmountTnd, lang, 3)}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {isCancelled ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black bg-rose-500/20 text-rose-200 border border-rose-400/35">
                            <Ban className="w-3.5 h-3.5" />
                            <span>{tr(lang, 'Annulé', 'ملغى (مسترجع)')}</span>
                          </span>
                        ) : isPaid ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{formatPaymentStatusLabel('PAYE', lang)}</span>
                          </span>
                        ) : isPartial ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black bg-amber-500/15 text-amber-300 border border-amber-400/25">
                            <Clock className="w-3.5 h-3.5" />
                            <span>{formatPaymentStatusLabel('PARTIEL', lang)}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-black bg-rose-500/15 text-rose-300 border border-rose-400/25">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>{formatPaymentStatusLabel('IMPAYE', lang)}</span>
                          </span>
                        )}
                      </td>
                      <td className={`py-3.5 px-4 ${isRtl ? 'text-left' : 'text-right'}`}>
                        <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setSelectedVoucherId(v.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-violet-100 rounded-full text-xs font-bold transition-colors cursor-pointer"
                            title={tr(lang, 'Consulter les détails', 'معاينة التفاصيل')}
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{tr(lang, 'Détails', 'التفاصيل')}</span>
                          </button>

                          {!isCancelled && canEdit && onEditVoucher && (
                            <button
                              type="button"
                              onClick={() => onEditVoucher(v)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/25 text-violet-100 rounded-full text-xs font-bold transition-colors cursor-pointer"
                              title={tr(lang, 'Modifier ce bon de vente', 'تعديل الوصل والمخزون')}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Modifier', 'تعديل')}</span>
                            </button>
                          )}

                          {!isCancelled && !isPaid && canPay && onRecordPayment && (
                            <button
                              type="button"
                              onClick={() => onRecordPayment(v)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-500/90 hover:bg-amber-400 text-slate-950 rounded-full text-xs font-black shadow-xs transition-colors cursor-pointer"
                              title={tr(
                                lang,
                                'Enregistrer un paiement partiel ou total',
                                'تسجيل دفعة جزئية أو كلية'
                              )}
                            >
                              <DollarSign className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Régler', 'دفعة')}</span>
                            </button>
                          )}

                          {!isCancelled && !isPaid && canPay && (
                            <button
                              type="button"
                              disabled={payingId === v.id}
                              onClick={() => handlePayClick(v)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-black shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                              title={tr(
                                lang,
                                'Solder immédiatement et créditer la Caisse',
                                'تأكيد خلاص الباقي وإضافة المبلغ للصندوق'
                              )}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                {payingId === v.id
                                  ? tr(lang, 'Validation...', 'جاري التأكيد...')
                                  : tr(lang, 'Payée', 'خالص')}
                              </span>
                            </button>
                          )}

                          {!isCancelled && canEdit && onCancelVoucher && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelTarget(v);
                                setCancelReason('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 rounded-full text-xs font-bold transition-colors cursor-pointer"
                              title={tr(
                                lang,
                                'Annuler le bon et rétablir le stock',
                                'إلغاء الوصل وإرجاع الكمية للخزان'
                              )}
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Annuler', 'إلغاء')}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onPrintA4(v)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 border border-violet-300/18 rounded-full text-xs font-bold transition-colors cursor-pointer"
                            title={tr(lang, 'Imprimer format A4', 'طباعة A4')}
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>A4</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onPrintTicket(v)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/25 text-violet-100 rounded-full text-xs font-bold transition-colors cursor-pointer"
                            title={tr(lang, 'Imprimer Ticket', 'طباعة تذكرة')}
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Voucher Details Bottom Sheet / Modal */}
      {selectedLine && (
        <ModalPortal>
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          {...detailBackdropProps}
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto erp-fade-enter"
        >
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl w-full max-w-2xl max-h-[92dvh] sm:max-h-[90vh] overflow-hidden flex flex-col erp-sheet-enter pb-safe sm:pb-0">
            <div className="sm:hidden w-10 h-1 rounded-full bg-violet-200/25 mx-auto mt-2.5 mb-0.5 shrink-0" />
            <div className="bg-[#1c1730]/95 text-white px-5 sm:px-6 py-3.5 sm:py-4 border-b border-violet-300/12 flex items-center justify-between shrink-0">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-violet-300 font-bold">
                  {tr(lang, 'Détails du Bon de Vente', 'تفاصيل وصل البيع')}
                </div>
                <h3 className="text-base sm:text-lg font-black font-mono text-white">
                  {selectedLine.voucher.doc_number}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedVoucherId(null)}
                className="w-10 h-10 flex items-center justify-center text-violet-300/70 hover:text-white hover:bg-white/[0.08] rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-[#151126]/80 p-4 rounded-2xl border border-violet-300/12 text-xs">
                <div>
                  <span className="text-violet-300/60 uppercase font-bold block">
                    {tr(lang, 'Client', 'الحريف')}
                  </span>
                  <span className="font-black text-white text-sm">
                    {selectedLine.voucher.client_name}
                  </span>
                </div>
                <div>
                  <span className="text-violet-300/60 uppercase font-bold block">
                    {tr(lang, 'Téléphone', 'الهاتف')}
                  </span>
                  <span className="font-bold text-violet-100" dir="ltr">
                    {selectedLine.voucher.client_phone || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-violet-300/60 uppercase font-bold block">
                    {tr(lang, 'Date du bon', 'تاريخ الوصل')}
                  </span>
                  <span className="font-bold text-violet-100">{selectedLine.dateTimeDisplay}</span>
                </div>
                <div>
                  <span className="text-violet-300/60 uppercase font-bold block">
                    {tr(lang, 'Numéro ID', 'رقم التعريف')}
                  </span>
                  <span className="font-bold text-violet-100">
                    {selectedLine.voucher.client_id_number || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-violet-300/60 uppercase font-bold block">
                    {tr(lang, 'Matricule Fiscal', 'المعرّف الجبائي')}
                  </span>
                  <span className="font-bold text-violet-100">
                    {selectedLine.voucher.tax_id || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-violet-300/60 uppercase font-bold block">
                    {tr(lang, 'Statut Paiement', 'وضعية الخلاص')}
                  </span>
                  <span
                    className={`font-black ${
                      selectedLine.paymentStatus === 'PAYE'
                        ? 'text-emerald-300'
                        : selectedLine.paymentStatus === 'PARTIEL'
                        ? 'text-amber-300'
                        : 'text-rose-300'
                    }`}
                  >
                    {formatPaymentStatusLabel(selectedLine.paymentStatus, lang)}
                  </span>
                </div>
              </div>

              {/* Financial Breakdown */}
              <div className="grid grid-cols-3 gap-3 text-center text-xs bg-[#151126]/80 p-3 rounded-xl border border-violet-300/12">
                <div>
                  <span className="text-[10px] font-bold uppercase text-violet-300/60 block">
                    {tr(lang, 'Total', 'إجمالي الوصل')}
                  </span>
                  <span className="font-mono font-black text-sm text-white" dir="ltr">
                    {formatNumberLocalized(selectedLine.totalAmountTnd, lang, 3)} {cur}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-emerald-300 block">
                    {tr(lang, 'Déjà Encaissé', 'المدفوع')}
                  </span>
                  <span className="font-mono font-black text-sm text-emerald-300" dir="ltr">
                    {formatNumberLocalized(selectedLine.paidAmountTnd, lang, 3)} {cur}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-rose-300 block">
                    {tr(lang, 'Reste à Payer', 'المتبقي')}
                  </span>
                  <span className="font-mono font-black text-sm text-rose-300" dir="ltr">
                    {formatNumberLocalized(selectedLine.remainingAmountTnd, lang, 3)} {cur}
                  </span>
                </div>
              </div>

              <div className="border border-violet-300/15 rounded-2xl overflow-hidden">
                <table
                  className={`w-full ${
                    isRtl ? 'text-right' : 'text-left'
                  } border-collapse text-xs`}
                >
                  <thead>
                    <tr className="bg-[#251f3f]/90 border-b border-violet-300/12 text-violet-200/80 uppercase font-black">
                      <th className="py-2.5 px-3">{tr(lang, 'Désignation', 'البيان / الصنف')}</th>
                      <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                        {tr(lang, 'Quantité', 'الكمية')}
                      </th>
                      <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                        {tr(lang, 'Prix Unit.', 'سعر الوحدة')}
                      </th>
                      <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                        {tr(lang, 'Prix Total', 'المبلغ الجملي')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-violet-300/8">
                    {(selectedLine.voucher.items || []).map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-3 font-bold text-white">
                          {item.designation}
                        </td>
                        <td
                          className={`py-2.5 px-3 ${
                            isRtl ? 'text-left' : 'text-right'
                          } font-semibold text-violet-100 font-mono tabular-nums`}
                          dir="ltr"
                        >
                          {formatNumberLocalized(Number(item.quantity), lang, 3)}
                        </td>
                        <td
                          className={`py-2.5 px-3 ${
                            isRtl ? 'text-left' : 'text-right'
                          } font-semibold text-violet-200/80 font-mono tabular-nums`}
                          dir="ltr"
                        >
                          {formatNumberLocalized(Number(item.unit_price_tnd), lang, 3)} {cur}
                        </td>
                        <td
                          className={`py-2.5 px-3 ${
                            isRtl ? 'text-left' : 'text-right'
                          } font-black text-white font-mono tabular-nums`}
                          dir="ltr"
                        >
                          {formatNumberLocalized(Number(item.total_price_tnd), lang, 3)} {cur}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#1c1730] border-t border-violet-300/15 text-white">
                      <td
                        colSpan={3}
                        className={`py-3 px-3 ${
                          isRtl ? 'text-left' : 'text-right'
                        } font-black uppercase`}
                      >
                        {tr(lang, 'Total du Bon', 'المجموع الجملي للوصل')}
                      </td>
                      <td
                        className={`py-3 px-3 ${
                          isRtl ? 'text-left' : 'text-right'
                        } font-black text-emerald-300 text-sm font-mono tabular-nums`}
                        dir="ltr"
                      >
                        {formatNumberLocalized(selectedLine.totalAmountTnd, lang, 3)} {cur}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Payment History inside Details Modal */}
              {selectedLine.payments.length > 0 && (
                <div className="border border-violet-300/15 rounded-xl p-3 space-y-1.5 bg-[#151126]/80">
                  <span className="text-[10px] font-black uppercase text-violet-300/70 block">
                    {tr(
                      lang,
                      'Historique des Encaissements ({count})',
                      'سجل الدفعات ({count})',
                      { count: selectedLine.payments.length }
                    )}
                  </span>
                  {selectedLine.payments.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between text-xs bg-[#1c1730]/90 px-3 py-1.5 rounded-lg border border-violet-300/12"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-violet-300/70">{p.payment_date}</span>
                        <span className="font-bold text-white">
                          {formatPaymentModeLabel(p.payment_mode, lang)}
                        </span>
                        {p.reference && (
                          <span className="font-mono text-[10px] text-violet-300/60">
                            ({p.reference})
                          </span>
                        )}
                      </div>
                      <span className="font-mono font-black text-emerald-300" dir="ltr">
                        +{formatNumberLocalized(Number(p.amount_tnd), lang, 3)} {cur}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {(selectedLine.voucher.tank_allocations || []).length > 0 && (
                <div className="border border-emerald-400/20 rounded-xl p-3 space-y-1.5 bg-emerald-500/[0.06]">
                  <span className="text-[10px] font-black uppercase text-emerald-300 block">
                    {tr(
                      lang,
                      'Piles / Cuves prélevées (Gestion de Stock)',
                      'الخزانات / الأكوام المسحوب منها'
                    )}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {(selectedLine.voucher.tank_allocations || []).map((a, idx) => (
                      <span
                        key={`${a.tank_id}-${idx}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#151126] border border-emerald-400/25 text-xs font-mono font-bold text-emerald-200"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>{a.tank_code || a.tank_name || a.tank_id}</span>
                        <span dir="ltr">: {formatNumberLocalized(Number(a.quantity), lang, 3)} L</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {selectedLine.voucher.status === 'ANNULE' && (
                <div className="text-xs bg-rose-500/15 p-3 rounded-xl border border-rose-400/30 text-rose-200 font-semibold">
                  {tr(lang, 'Bon annulé', 'وصل ملغى')}
                  {selectedLine.voucher.cancelled_by
                    ? ` ${tr(lang, 'par {user}', 'بواسطة {user}', { user: selectedLine.voucher.cancelled_by })}`
                    : ''}
                  {selectedLine.voucher.cancel_reason
                    ? ` — ${tr(lang, 'Motif :', 'السبب:')} ${selectedLine.voucher.cancel_reason}`
                    : ''}
                  {`. ${tr(lang, 'Stock rétabli dans les cuves.', 'تم إرجاع المخزون.')}`}
                </div>
              )}

              {selectedLine.voucher.notes && (
                <div className="text-xs bg-[#151126]/80 p-3 rounded-xl border border-violet-300/12 text-violet-100">
                  <span className="font-bold">{tr(lang, 'Notes : ', 'ملاحظات : ')}</span>
                  {selectedLine.voucher.notes}
                </div>
              )}

              {selectedLine.paymentStatus === 'PAYE' && selectedLine.voucher.paid_at && (
                <div className="text-xs bg-emerald-500/10 p-3 rounded-xl border border-emerald-400/25 text-emerald-200 font-semibold">
                  {tr(lang, 'Encaissé en Caisse le {date}', 'تم تحصيل المبلغ بالصندوق يوم {date}', {
                    date: formatDateTimeLocalized(selectedLine.voucher.paid_at, lang),
                  })}
                  {selectedLine.voucher.paid_by
                    ? ` ${tr(lang, 'par {user}', 'بواسطة {user}', { user: selectedLine.voucher.paid_by })}`
                    : ''}
                  .
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-violet-300/12">
                {selectedLine.voucher.status !== 'ANNULE' && canEdit && onEditVoucher && (
                  <button
                    type="button"
                    onClick={() => {
                      const v = selectedLine.voucher;
                      setSelectedVoucherId(null);
                      onEditVoucher(v);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-violet-500/25 hover:bg-violet-500/35 border border-violet-400/30 text-violet-100 rounded-full text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                    <span>{tr(lang, 'Modifier', 'تعديل')}</span>
                  </button>
                )}
                {selectedLine.voucher.status !== 'ANNULE' &&
                  selectedLine.paymentStatus !== 'PAYE' &&
                  canPay &&
                  onRecordPayment && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedVoucherId(null);
                        onRecordPayment(selectedLine.voucher);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500/90 hover:bg-amber-400 text-slate-950 rounded-full text-xs font-black transition-colors cursor-pointer"
                    >
                      <DollarSign className="w-4 h-4" />
                      <span>{tr(lang, 'Régler / Acompte', 'تسجيل دفعة / تسبقة')}</span>
                    </button>
                  )}
                {selectedLine.voucher.status !== 'ANNULE' &&
                  selectedLine.paymentStatus !== 'PAYE' &&
                  canPay && (
                    <button
                      type="button"
                      disabled={payingId === selectedLine.voucher.id}
                      onClick={() => handlePayClick(selectedLine.voucher)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-black transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {payingId === selectedLine.voucher.id
                          ? tr(lang, 'Validation...', 'جاري التأكيد...')
                          : tr(lang, 'Payée', 'خالص')}
                      </span>
                    </button>
                  )}
                {selectedLine.voucher.status !== 'ANNULE' && canEdit && onCancelVoucher && (
                  <button
                    type="button"
                    onClick={() => {
                      setCancelTarget(selectedLine.voucher);
                      setCancelReason('');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-rose-200 rounded-full text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Ban className="w-4 h-4" />
                    <span>{tr(lang, 'Annuler le bon', 'إلغاء الوصل')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onPrintA4(selectedLine.voucher)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 border border-violet-300/18 rounded-full text-xs font-bold transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>{tr(lang, 'Imprimer A4', 'طباعة A4')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPrintTicket(selectedLine.voucher)}
                  className="erp-pill-cta inline-flex items-center gap-1.5 px-4 py-2 text-white rounded-full text-xs font-bold transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>{tr(lang, 'Imprimer Ticket', 'طباعة تذكرة')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* Cancel Voucher Confirmation Modal (Replaces window.confirm) */}
      {cancelTarget && (
        <ModalPortal>
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          {...cancelBackdropProps}
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
        >
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl w-full max-w-md overflow-hidden border border-rose-400/30 p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-rose-300">
                <Ban className="w-5 h-5 shrink-0" />
                <h3 className="text-base font-black text-white">
                  {tr(lang, 'Annuler le bon {num}', 'إلغاء وصل البيع {num}', { num: cancelTarget.doc_number })}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="text-violet-300/70 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-violet-200/80 leading-relaxed">
              {tr(
                lang,
                'Ce bon sera marqué comme annulé (historique conservé) et les quantités prélevées seront automatiquement rétablies dans leurs cuves d’origine.',
                'سيتم تعليم هذا الوصل كملغى مع الاحتفاظ به في السجل وإرجاع الكميات المسحوبة تلقائياً إلى الخزانات الأصلية.'
              )}
            </p>
            <div>
              <label className="block text-xs font-bold uppercase text-violet-200/75 mb-1">
                {tr(lang, "Motif d'annulation (optionnel)", 'سبب الإلغاء (اختياري)')}
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder={tr(
                  lang,
                  'Ex: Erreur de quantité ou annulation client...',
                  'مثال: خطأ في الكمية أو تراجع الحريف...'
                )}
                className="w-full px-3.5 py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-rose-500/30"
              />
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/20 text-violet-100 rounded-full text-xs font-bold cursor-pointer"
              >
                {tr(lang, 'Fermer', 'تراجع')}
              </button>
              <button
                type="button"
                disabled={Boolean(cancellingId)}
                onClick={handleConfirmCancel}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-full text-xs font-black disabled:opacity-50 cursor-pointer"
              >
                {cancellingId
                  ? tr(lang, 'Annulation...', 'جاري الإلغاء...')
                  : tr(lang, "Confirmer l'annulation", 'تأكيد الإلغاء وإرجاع المخزون')}
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
