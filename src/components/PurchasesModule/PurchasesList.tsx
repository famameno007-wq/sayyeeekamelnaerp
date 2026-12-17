import React, { useState } from 'react';
import {
  Plus,
  FileSpreadsheet,
  Printer,
  Receipt,
  Search,
  CheckCircle2,
  Clock,
  RefreshCw,
  FileText,
  DollarSign,
  AlertTriangle,
  Trash2,
  X,
  AlertCircle,
} from 'lucide-react';
import { PurchaseBatch, PurchasePayment } from '../../types/production';
import {
  Language,
  formatDateLocalized,
  formatNumberLocalized,
  formatPaymentStatusLabel,
  isRtlLang,
  tr,
} from '../../lib/i18n';
import { buildSupplierStatementLine, normalizeSupplierKey } from '../../lib/statements';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface PurchasesListProps {
  purchases: PurchaseBatch[];
  purchasePayments?: PurchasePayment[];
  legacyPayeFallback?: boolean;
  canCreate?: boolean;
  canDelete?: boolean;
  canPay?: boolean;
  canExport?: boolean;
  lang: Language;
  onNewPurchase: () => void;
  onRecordPayment?: (purchase: PurchaseBatch) => void;
  onOpenSupplierStatement?: (supplierKey?: string) => void;
  onTogglePaymentStatus?: (purchaseId: string, nextStatus: 'PAYE' | 'IMPAYE') => Promise<void>;
  onDeletePurchase?: (purchase: PurchaseBatch) => Promise<void>;
  onPrintPurchase: (purchase: PurchaseBatch) => void;
  onPrintPurchaseRP80?: (purchase: PurchaseBatch) => void;
  onExportExcel: () => void;
}

function formatDateSafe(val: string | null | undefined, lang: Language): string {
  if (!val) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    const [y, m, d] = val.split('-');
    return `${d}/${m}/${y}`;
  }
  return formatDateLocalized(val, lang);
}

export const PurchasesList: React.FC<PurchasesListProps> = ({
  purchases,
  purchasePayments = [],
  legacyPayeFallback = false,
  canCreate = false,
  canDelete = false,
  canPay = false,
  canExport = false,
  lang,
  onNewPurchase,
  onRecordPayment,
  onOpenSupplierStatement,
  onTogglePaymentStatus,
  onDeletePurchase,
  onPrintPurchase,
  onPrintPurchaseRP80,
  onExportExcel,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const kgUnit = tr(lang, 'KG', 'كغ');
  const lUnit = tr(lang, 'L', 'ل');
  const fmt3 = (v: number) =>
    formatNumberLocalized(v, lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<string>('ALL');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deletingLine, setDeletingLine] = useState<ReturnType<
    typeof buildSupplierStatementLine
  > | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteBackdropProps = useBackdropClose(() => {
    setDeleteError(null);
    setDeletingLine(null);
  }, isDeleting);

  const handleConfirmDelete = async () => {
    if (!deletingLine || !onDeletePurchase || isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await onDeletePurchase(deletingLine.purchase);
      setDeletingLine(null);
    } catch (err: any) {
      setDeleteError(
        err?.message ||
          tr(
            lang,
            "Impossible de supprimer ce bon d'achat.",
            'تعذر حذف وصل الشراء هذا.'
          )
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const enrichedPurchases = purchases.map((p) =>
    buildSupplierStatementLine(p, purchasePayments, { legacyPayeFallback })
  );

  const filteredPurchases = enrichedPurchases.filter((line) => {
    const p = line.purchase;
    const matchesSearch =
      p.doc_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.supplier_name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesType = filterType === 'ALL' || p.item_type === filterType;
    return matchesSearch && matchesType;
  });

  const totalOlivesKg = purchases
    .filter((p) => p.item_type === 'OLIVES')
    .reduce((acc, p) => acc + Number(p.quantity || 0), 0);

  const totalOilLitres = purchases
    .filter((p) => p.item_type === 'HUILE_VRAC')
    .reduce((acc, p) => acc + Number(p.quantity || 0), 0);

  const totalAmountTnd = purchases.reduce((acc, p) => acc + Number(p.total_price_tnd || 0), 0);
  const totalUnpaidTnd = enrichedPurchases.reduce(
    (acc, line) => acc + line.remainingAmountTnd,
    0
  );

  const handleTogglePay = async (p: PurchaseBatch) => {
    if (!onTogglePaymentStatus || !canPay) return;
    const nextStatus = p.payment_status === 'PAYE' ? 'IMPAYE' : 'PAYE';
    setUpdatingId(p.id);
    try {
      await onTogglePaymentStatus(p.id, nextStatus);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="erp-glass-card p-4 rounded-2xl">
          <span className="text-[11px] font-bold text-violet-300/75 uppercase tracking-wider block">
            {tr(lang, 'Olives Achetées', 'إجمالي شراء الزيتون')}
          </span>
          <span className="text-xl sm:text-2xl font-black text-white font-mono tabular-nums mt-1 block">
            {formatNumberLocalized(totalOlivesKg, lang)}{' '}
            <span className="text-xs font-normal text-violet-300/70">{kgUnit}</span>
          </span>
        </div>

        <div className="erp-glass-card p-4 rounded-2xl border-amber-400/20">
          <span className="text-[11px] font-bold text-violet-300/75 uppercase tracking-wider block">
            {tr(lang, 'Huile Achetée en Vrac', 'إجمالي شراء الزيت الصافي')}
          </span>
          <span className="text-xl sm:text-2xl font-black text-amber-300 font-mono tabular-nums mt-1 block">
            {formatNumberLocalized(totalOilLitres, lang)}{' '}
            <span className="text-xs font-normal text-violet-300/70">{lUnit}</span>
          </span>
        </div>

        <div className="erp-glass-card p-4 rounded-2xl border-rose-400/20">
          <span className="text-[11px] font-bold text-violet-300/75 uppercase tracking-wider block">
            {tr(lang, 'Dépenses Totales d’Achat', 'إجمالي المبالغ المصروفة')}
          </span>
          <span className="text-xl sm:text-2xl font-black text-rose-300 font-mono tabular-nums mt-1 block">
            {fmt3(totalAmountTnd)}{' '}
            <span className="text-xs font-normal text-violet-300/70">{cur}</span>
          </span>
        </div>

        <div className="erp-glass-card p-4 rounded-2xl border-amber-400/25 bg-amber-500/[0.08]">
          <span className="text-[11px] font-bold text-amber-300 uppercase tracking-wider block">
            {tr(lang, 'En Attente de Règlement', 'المستحقات غير الخالصة')}
          </span>
          <span className="text-xl sm:text-2xl font-black text-amber-200 font-mono tabular-nums mt-1 block">
            {fmt3(totalUnpaidTnd)}{' '}
            <span className="text-xs font-normal text-amber-300/80">{cur}</span>
          </span>
        </div>
      </div>

      {/* Action Bar */}
      <div className="erp-glass-card p-4 rounded-2xl flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1">
            <Search
              className={`w-4 h-4 text-violet-300/60 ${isRtl ? 'right-3' : 'left-3'} absolute top-1/2 -translate-y-1/2`}
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={tr(
                lang,
                'Rechercher par n° de bon ou fournisseur...',
                'بحث برقم الوصل أو اسم المزود...'
              )}
              className={`w-full min-h-[42px] ${isRtl ? 'pr-9 pl-3' : 'pl-9 pr-3'} py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30`}
            />
          </div>

          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="min-h-[42px] px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-bold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
          >
            <option value="ALL">{tr(lang, 'Tous les produits', 'جميع المشتريات')}</option>
            <option value="OLIVES">{tr(lang, 'Olives seules', 'الزيتون فقط')}</option>
            <option value="HUILE_VRAC">{tr(lang, 'Huile seule', 'الزيت السائب فقط')}</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenSupplierStatement && (
            <button
              type="button"
              onClick={() => onOpenSupplierStatement()}
              className="min-h-[42px] px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/20 text-amber-300 rounded-full text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>{tr(lang, 'Relevé Fournisseur', 'كشف حساب المزود')}</span>
            </button>
          )}

          {canExport && (
            <button
              type="button"
              onClick={onExportExcel}
              className="min-h-[42px] px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/20 rounded-full text-xs font-bold text-violet-100 flex items-center gap-1.5 transition cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span>{tr(lang, 'Excel', 'إكسل')}</span>
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={onNewPurchase}
              className="flex-1 sm:flex-initial min-h-[42px] erp-pill-cta px-4 py-2 text-white rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{tr(lang, 'Nouvel Achat (BON-ACH)', 'تسجيل شراء جديد')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Smartphone Cards (< md) + Desktop Table (>= md) */}
      <div className="erp-glass-surface rounded-2xl overflow-hidden">
        <div className="md:hidden divide-y divide-violet-300/10">
          {filteredPurchases.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-violet-300/50">
              {tr(
                lang,
                "Aucun bon d'achat enregistré pour le moment.",
                'لا توجد أي عملية شراء مسجلة حالياً.'
              )}
            </div>
          ) : (
            filteredPurchases.map((line) => {
              const p = line.purchase;
              const status = line.paymentStatus;
              return (
                <div key={p.id} className="p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-black text-xs text-white">{p.doc_number}</span>
                        <span className="text-[11px] text-violet-300/65 font-mono">
                          · {formatDateSafe(p.date, lang)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <h4 className="font-extrabold text-sm text-white truncate">{p.supplier_name}</h4>
                        {onOpenSupplierStatement && (
                          <button
                            type="button"
                            onClick={() => onOpenSupplierStatement(normalizeSupplierKey(p.supplier_name))}
                            className="p-1 text-amber-300 hover:bg-amber-500/15 rounded cursor-pointer shrink-0"
                            title={tr(lang, 'Relevé fournisseur', 'كشف حساب المزود')}
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {p.supplier_phone && (
                        <span className="text-[11px] text-violet-300/60 block">{p.supplier_phone}</span>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          status === 'PAYE'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                            : status === 'PARTIEL'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                            : 'bg-rose-500/15 text-rose-300 border-rose-400/25'
                        }`}
                      >
                        {formatPaymentStatusLabel(status, lang)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          p.item_type === 'OLIVES'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                            : 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                        }`}
                      >
                        {p.item_type === 'OLIVES'
                          ? tr(lang, 'Olives', 'زيتون')
                          : tr(lang, 'Huile Vrac', 'زيت سائب')}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#130f21]/75 border border-violet-300/10 p-2.5 text-center tabular-nums">
                    <div>
                      <span className="text-[10px] text-violet-300/65 block">
                        {tr(lang, 'Qté', 'الكمية')}
                      </span>
                      <span className="font-mono font-bold text-xs text-white">
                        {formatNumberLocalized(Number(p.quantity || 0), lang)}{' '}
                        {p.item_type === 'OLIVES' ? kgUnit : lUnit}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-violet-300/65 block">
                        {tr(lang, 'Total', 'المجموع')}
                      </span>
                      <span className="font-mono font-black text-xs text-white">
                        {fmt3(line.totalAmountTnd)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-rose-300/80 block">
                        {tr(lang, 'Reste', 'الباقي')}
                      </span>
                      <span
                        className={`font-mono font-black text-xs ${
                          line.remainingAmountTnd > 0.001 ? 'text-rose-300' : 'text-emerald-300'
                        }`}
                      >
                        {fmt3(line.remainingAmountTnd)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {onRecordPayment ? (
                      <button
                        type="button"
                        onClick={() => onRecordPayment(p)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1 cursor-pointer ${
                          canPay && line.remainingAmountTnd > 0.001
                            ? 'bg-emerald-600/90 text-white border-emerald-500/50'
                            : 'bg-white/[0.06] text-violet-100 border-violet-300/18'
                        }`}
                      >
                        <DollarSign className="w-3.5 h-3.5" />
                        <span>
                          {canPay && line.remainingAmountTnd > 0.001
                            ? tr(lang, 'Régler', 'دفع')
                            : tr(lang, 'Détails', 'التفاصيل')}
                        </span>
                      </button>
                    ) : (
                      canPay &&
                      onTogglePaymentStatus && (
                        <button
                          type="button"
                          disabled={updatingId === p.id}
                          onClick={() => handleTogglePay(p)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                            p.payment_status === 'PAYE'
                              ? 'bg-white/[0.06] text-violet-200 border-violet-300/18'
                              : 'bg-emerald-600/90 text-white border-emerald-500/50'
                          }`}
                        >
                          {p.payment_status === 'PAYE'
                            ? tr(lang, 'Impayé', 'غير خالص')
                            : tr(lang, 'Régler', 'خلاص')}
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      onClick={() => onPrintPurchase(p)}
                      className="min-h-[38px] px-3 py-1.5 bg-white/[0.06] rounded-xl text-violet-100 font-bold inline-flex items-center gap-1 text-xs cursor-pointer border border-violet-300/18"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>A4</span>
                    </button>
                    {onPrintPurchaseRP80 && (
                      <button
                        type="button"
                        onClick={() => onPrintPurchaseRP80(p)}
                        className="min-h-[38px] px-3 py-1.5 bg-amber-500/15 text-amber-200 border border-amber-400/25 rounded-xl font-bold inline-flex items-center gap-1 text-xs cursor-pointer"
                      >
                        <Receipt className="w-3.5 h-3.5 text-amber-300" />
                        <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                      </button>
                    )}
                    {canDelete && onDeletePurchase && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setDeletingLine(line);
                        }}
                        className="min-h-[38px] px-3 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/35 rounded-xl font-bold inline-flex items-center gap-1 text-xs cursor-pointer"
                        title={tr(lang, "Supprimer ce bon d'achat", 'حذف وصل الشراء')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Supprimer', 'حذف')}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs text-violet-200/80`}>
            <thead className="bg-[#251f3f]/90 border-b border-violet-300/12 text-violet-200/80 font-bold uppercase tracking-wider text-[10px]">
              <tr>
                <th className="px-4 py-3">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                <th className="px-4 py-3">{tr(lang, 'Date', 'التاريخ')}</th>
                <th className="px-4 py-3">{tr(lang, 'Fournisseur', 'المزود / الفلاح')}</th>
                <th className="px-4 py-3">{tr(lang, 'Produit', 'المادة')}</th>
                <th className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Quantité', 'الكمية')}
                </th>
                <th className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Prix Unitaire', 'سعر الوحدة')}
                </th>
                <th className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Total (TND)', 'المجموع (د.ت)')}
                </th>
                <th className="px-4 py-3 text-center">{tr(lang, 'Règlement', 'الخلاص')}</th>
                <th className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Actions', 'الإجراءات')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-300/8 font-medium">
              {filteredPurchases.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-violet-300/50">
                    {tr(
                      lang,
                      "Aucun bon d'achat enregistré pour le moment.",
                      'لا توجد أي عملية شراء مسجلة حالياً.'
                    )}
                  </td>
                </tr>
              ) : (
                filteredPurchases.map((line) => {
                  const p = line.purchase;
                  const status = line.paymentStatus;
                  return (
                    <tr key={p.id} className="hover:bg-violet-400/[0.06] transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-white">
                        {p.doc_number}
                      </td>
                      <td className="px-4 py-3 text-violet-300/65 whitespace-nowrap">
                        {formatDateSafe(p.date, lang)}
                      </td>
                      <td className="px-4 py-3 font-bold text-white">
                        <div className="flex items-center gap-1.5">
                          <span>{p.supplier_name}</span>
                          {onOpenSupplierStatement && (
                            <button
                              type="button"
                              onClick={() => onOpenSupplierStatement(normalizeSupplierKey(p.supplier_name))}
                              className="p-1 text-amber-300 hover:bg-amber-500/15 rounded cursor-pointer"
                              title={tr(lang, 'Voir le relevé fournisseur', 'كشف حساب المزود')}
                            >
                              <FileText className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                        {p.supplier_phone && (
                          <span className="block text-[10px] text-violet-300/55 font-normal">
                            {p.supplier_phone}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            p.item_type === 'OLIVES'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                              : 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                          }`}
                        >
                          {p.item_type === 'OLIVES'
                            ? tr(lang, 'Olives', 'زيتون')
                            : tr(lang, 'Huile Vrac', 'زيت سائب')}
                        </span>
                      </td>
                      <td
                        className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'} font-mono font-bold text-white tabular-nums`}
                      >
                        {formatNumberLocalized(Number(p.quantity || 0), lang)}{' '}
                        <span className="text-[10px] text-violet-300/60 font-normal">
                          {p.item_type === 'OLIVES' ? kgUnit : lUnit}
                        </span>
                      </td>
                      <td
                        className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'} font-mono text-violet-200/75 tabular-nums`}
                      >
                        {fmt3(Number(p.unit_price_tnd || 0))}
                      </td>
                      <td
                        className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'} font-mono font-bold text-white tabular-nums`}
                      >
                        <span className="block">{fmt3(line.totalAmountTnd)}</span>
                        {line.remainingAmountTnd > 0.001 && (
                          <span className="block text-[10px] text-rose-300 font-semibold">
                            {tr(lang, 'Reste:', 'باقي:')} {fmt3(line.remainingAmountTnd)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            status === 'PAYE'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                              : status === 'PARTIEL'
                              ? 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                              : 'bg-rose-500/15 text-rose-300 border-rose-400/25'
                          }`}
                        >
                          {status === 'PAYE' ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                          ) : status === 'PARTIEL' ? (
                            <Clock className="w-3 h-3 text-amber-300" />
                          ) : (
                            <AlertTriangle className="w-3 h-3 text-rose-300" />
                          )}
                          <span>{formatPaymentStatusLabel(status, lang)}</span>
                        </span>
                      </td>
                      <td className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {onRecordPayment ? (
                            <button
                              type="button"
                              onClick={() => onRecordPayment(p)}
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold border inline-flex items-center gap-1 cursor-pointer ${
                                canPay && line.remainingAmountTnd > 0.001
                                  ? 'bg-emerald-600/90 text-white border-emerald-500/50 hover:bg-emerald-500'
                                  : 'bg-white/[0.06] text-violet-100 border-violet-300/18 hover:bg-white/[0.12]'
                              }`}
                            >
                              {canPay && line.remainingAmountTnd > 0.001 ? (
                                <>
                                  <DollarSign className="w-3 h-3" />
                                  <span>{tr(lang, 'Régler', 'دفع')}</span>
                                </>
                              ) : (
                                <span>{tr(lang, 'Détails', 'التفاصيل')}</span>
                              )}
                            </button>
                          ) : (
                            canPay &&
                            onTogglePaymentStatus && (
                              <button
                                type="button"
                                disabled={updatingId === p.id}
                                onClick={() => handleTogglePay(p)}
                                className={`px-2.5 py-1 rounded-full text-[10px] font-bold border cursor-pointer ${
                                  p.payment_status === 'PAYE'
                                    ? 'bg-white/[0.06] text-violet-200 border-violet-300/18 hover:bg-white/[0.12]'
                                    : 'bg-emerald-600/90 text-white border-emerald-500/50 hover:bg-emerald-500'
                                }`}
                              >
                                {updatingId === p.id ? (
                                  <RefreshCw className="w-3 h-3 animate-spin" />
                                ) : p.payment_status === 'PAYE' ? (
                                  tr(lang, 'Impayé', 'غير خالص')
                                ) : (
                                  tr(lang, 'Régler', 'خلاص')
                                )}
                              </button>
                            )
                          )}
                          <button
                            type="button"
                            onClick={() => onPrintPurchase(p)}
                            className="px-2.5 py-1 bg-white/[0.06] hover:bg-white/[0.12] rounded-full text-violet-100 font-semibold inline-flex items-center gap-1 text-[11px] transition cursor-pointer border border-violet-300/18"
                            title={tr(lang, "Imprimer le bon d'achat (Format A4)", 'طباعة وصل الشراء (A4)')}
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>A4</span>
                          </button>
                          {onPrintPurchaseRP80 && (
                            <button
                              type="button"
                              onClick={() => onPrintPurchaseRP80(p)}
                              className="px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/25 rounded-full font-bold inline-flex items-center gap-1 text-[11px] transition cursor-pointer"
                              title={tr(lang, 'Imprimer Ticket', 'طباعة تذكرة')}
                            >
                              <Receipt className="w-3.5 h-3.5 text-amber-300" />
                              <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                            </button>
                          )}
                          {canDelete && onDeletePurchase && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeletingLine(line);
                              }}
                              className="px-2.5 py-1 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/35 rounded-full font-bold inline-flex items-center gap-1 text-[11px] transition cursor-pointer"
                              title={tr(lang, "Supprimer ce bon d'achat", 'حذف وصل الشراء')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Supprimer', 'حذف')}</span>
                            </button>
                          )}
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

      {/* Confirmation Modal — Suppression Bon d'Achat */}
      {deletingLine && (
        <ModalPortal>
          <div
            dir={isRtl ? 'rtl' : 'ltr'}
            {...deleteBackdropProps}
            className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
          >
            <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-rose-400/25 erp-sheet-enter">
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
                <div className="w-10 h-1 rounded-full bg-violet-300/35" />
              </div>

              <div className="px-5 py-4 bg-rose-500/12 border-b border-rose-400/20 flex items-center justify-between gap-3 text-white">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-300 flex items-center justify-center shrink-0">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-extrabold text-sm sm:text-base truncate">
                      {tr(lang, "Supprimer le bon d'achat", 'حذف وصل الشراء')}
                    </h3>
                    <p className="text-[11px] font-mono text-rose-200/85 truncate" dir="ltr">
                      {deletingLine.purchase.doc_number}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => {
                    setDeleteError(null);
                    setDeletingLine(null);
                  }}
                  className="w-8 h-8 flex items-center justify-center rounded-xl text-violet-300/70 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="p-3.5 rounded-2xl bg-[#141022]/85 border border-violet-300/15 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-violet-300/70">{tr(lang, 'Fournisseur', 'المزود')}</span>
                    <span className="font-extrabold text-white truncate">
                      {deletingLine.purchase.supplier_name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-violet-300/70">{tr(lang, 'Quantité & Total', 'الكمية والمجموع')}</span>
                    <span className="font-mono font-bold text-white" dir="ltr">
                      {formatNumberLocalized(Number(deletingLine.purchase.quantity || 0), lang)}{' '}
                      {deletingLine.purchase.item_type === 'OLIVES' ? kgUnit : lUnit} ·{' '}
                      {fmt3(deletingLine.totalAmountTnd)} {cur}
                    </span>
                  </div>
                  {deletingLine.paidAmountTnd > 0.001 && (
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-violet-300/12">
                      <span className="text-emerald-300 font-bold">
                        {tr(lang, 'Montant restitué en caisse', 'المبلغ المرجع للصندوق')}
                      </span>
                      <span className="font-mono font-black text-emerald-300" dir="ltr">
                        + {fmt3(deletingLine.paidAmountTnd)} {cur}
                      </span>
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-100 flex items-start gap-2.5 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span>
                    {tr(
                      lang,
                      "Cette action supprimera définitivement ce bon d'achat et annulera les sommes dépensées pour les restituer en caisse. Le numéro {doc} ne sera jamais réutilisé : le prochain achat recevra un nouveau numéro.",
                      'سيتم حذف وصل الشراء هذا نهائياً وإرجاع المبالغ المصروفة إلى الصندوق. لن يتم إعادة استخدام الرقم {doc} أبداً، وسيحصل الوصل القادم على رقم جديد.',
                      { doc: deletingLine.purchase.doc_number }
                    )}
                  </span>
                </div>

                {deleteError && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-100 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                    <span>{deleteError}</span>
                  </div>
                )}

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-violet-300/12 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0">
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => {
                      setDeleteError(null);
                      setDeletingLine(null);
                    }}
                    className="px-4 py-2.5 rounded-full border border-violet-300/20 hover:bg-white/[0.08] text-xs font-semibold text-violet-100 cursor-pointer min-h-[42px]"
                  >
                    {tr(lang, 'Annuler', 'إلغاء')}
                  </button>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={handleConfirmDelete}
                    className="px-5 py-2.5 rounded-full bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer min-h-[42px]"
                  >
                    {isDeleting ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>{tr(lang, 'Suppression...', 'جاري الحذف...')}</span>
                      </>
                    ) : (
                      <>
                        <Trash2 className="w-4 h-4" />
                        <span>{tr(lang, 'Confirmer la suppression', 'تأكيد الحذف')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
