import React, { useState } from 'react';
import {
  Truck,
  Plus,
  Search,
  Printer,
  Receipt,
  FileSpreadsheet,
  DollarSign,
  CheckCircle2,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { GrignonSale } from '../../types/production';
import {
  Language,
  formatDateLocalized,
  formatNumberLocalized,
  formatPaymentModeLabel,
  formatPaymentStatusLabel,
  isRtlLang,
  tr,
} from '../../lib/i18n';
import { resolveGrignonPricePerKg } from '../../lib/grignonPricing';

interface GrignonsSalesListProps {
  sales: GrignonSale[];
  canCreate?: boolean;
  canPay?: boolean;
  canExport?: boolean;
  lang: Language;
  onNewSale: () => void;
  onTogglePaymentStatus?: (saleId: string, nextStatus: 'PAYE' | 'IMPAYE') => Promise<void>;
  onPrintSale: (sale: GrignonSale) => void;
  onPrintSaleRP80?: (sale: GrignonSale) => void;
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

export const GrignonsSalesList: React.FC<GrignonsSalesListProps> = ({
  sales,
  canCreate = false,
  canPay = false,
  canExport = false,
  lang = 'fr',
  onNewSale,
  onTogglePaymentStatus,
  onPrintSale,
  onPrintSaleRP80,
  onExportExcel,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const kgUnit = tr(lang, 'KG', 'كغ');
  const fmt3 = (v: number) =>
    formatNumberLocalized(v, lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

  const [searchTerm, setSearchTerm] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const filtered = sales.filter(
    (s) =>
      s.buyer_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (s.truck_plate || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.doc_number.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const totalNetKg = sales.reduce((sum, s) => sum + Number(s.net_weight_kg || 0), 0);
  const totalRevenueTnd = sales.reduce((sum, s) => sum + Number(s.total_price_tnd || 0), 0);
  const paidRevenueTnd = sales
    .filter((s) => s.payment_status === 'PAYE')
    .reduce((sum, s) => sum + Number(s.total_price_tnd || 0), 0);
  const unpaidRevenueTnd = Math.max(0, totalRevenueTnd - paidRevenueTnd);

  const handleTogglePay = async (s: GrignonSale) => {
    if (!onTogglePaymentStatus || !canPay) return;
    const nextStatus = s.payment_status === 'PAYE' ? 'IMPAYE' : 'PAYE';
    setUpdatingId(s.id);
    try {
      await onTogglePaymentStatus(s.id, nextStatus);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-6">
      {/* Top Banner Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="erp-glass-card p-4 rounded-2xl flex items-center justify-between">
          <div>
            <span className="text-xs text-violet-300/75 font-medium block">
              {tr(lang, 'Total Ventes Grignons', 'إجمالي مبيعات الفيتورة')}
            </span>
            <span className="font-mono text-2xl font-black text-white tabular-nums">
              {formatNumberLocalized(sales.length, lang)} {tr(lang, 'bons', 'وصل')}
            </span>
          </div>
          <div className="p-2.5 bg-violet-500/15 border border-violet-400/25 text-violet-300 rounded-xl">
            <Truck className="w-5 h-5" />
          </div>
        </div>

        <div className="erp-glass-card p-4 rounded-2xl border-amber-400/20 flex items-center justify-between">
          <div>
            <span className="text-xs text-violet-300/75 font-medium block">
              {tr(lang, 'Poids Total Évacué', 'الوزن الإجمالي المشحون')}
            </span>
            <span className="font-mono text-2xl font-black text-amber-300 tabular-nums">
              {formatNumberLocalized(totalNetKg, lang)} {kgUnit}
            </span>
          </div>
          <div className="p-2.5 bg-amber-500/15 border border-amber-400/25 text-amber-300 rounded-xl">
            <Truck className="w-5 h-5" />
          </div>
        </div>

        <div className="erp-glass-card p-4 rounded-2xl border-emerald-400/20 flex items-center justify-between">
          <div>
            <span className="text-xs text-violet-300/75 font-medium block">
              {tr(lang, "Chiffre d'Affaires Grignons", 'رقم معاملات الفيتورة')}
            </span>
            <span className="font-mono text-2xl font-black text-emerald-300 tabular-nums">
              {fmt3(totalRevenueTnd)} {cur}
            </span>
          </div>
          <div className="p-2.5 bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 rounded-xl">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>

        <div className="erp-glass-card p-4 rounded-2xl border-rose-400/20 flex items-center justify-between">
          <div>
            <span className="text-xs text-violet-300/75 font-medium block">
              {tr(lang, 'Reste à Recouvrer', 'المتبقي للاستخلاص')}
            </span>
            <span className="font-mono text-2xl font-black text-rose-300 tabular-nums">
              {fmt3(unpaidRevenueTnd)} {cur}
            </span>
          </div>
          <div className="p-2.5 bg-rose-500/15 border border-rose-400/25 text-rose-300 rounded-xl">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="erp-glass-card flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 p-4 rounded-2xl">
        <div className="relative flex-1">
          <Search
            className={`w-4 h-4 absolute ${isRtl ? 'right-3' : 'left-3'} top-1/2 -translate-y-1/2 text-violet-300/60`}
          />
          <input
            type="text"
            placeholder={tr(
              lang,
              'Rechercher par acheteur, matricule camion, n° bon...',
              'بحث بالشاري، رقم الشاحنة أو رقم الوصل...'
            )}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`w-full ${isRtl ? 'pr-9 pl-4' : 'pl-9 pr-4'} py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400`}
          />
        </div>

        <div className="flex items-center gap-2">
          {canExport && (
            <button
              type="button"
              onClick={onExportExcel}
              className="min-h-[42px] px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/20 text-violet-100 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span>{tr(lang, 'Excel', 'تصدير إكسل')}</span>
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={onNewSale}
              className="flex-1 sm:flex-initial min-h-[42px] erp-pill-cta px-4 py-2 text-white rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{tr(lang, 'Nouveau Bon de Vente', 'وصل بيع فيتورة جديد')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Smartphone Cards (< md) + Desktop Table (>= md) */}
      <div className="erp-glass-surface rounded-2xl overflow-hidden">
        <div className="md:hidden divide-y divide-violet-300/10">
          {filtered.length > 0 ? (
            filtered.map((s) => (
              <div key={s.id} className="p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-xs text-white">{s.doc_number}</span>
                      <span className="text-[11px] text-violet-300/65 font-mono">
                        · {formatDateSafe(s.date, lang)}
                      </span>
                    </div>
                    <h4 className="font-extrabold text-sm text-white truncate mt-0.5">{s.buyer_name}</h4>
                    {(s.truck_plate || s.driver_name) && (
                      <p className="text-[11px] text-violet-300/65 truncate font-mono">
                        {[s.truck_plate, s.driver_name].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                      s.payment_status === 'PAYE'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                        : 'bg-rose-500/15 text-rose-300 border-rose-400/25'
                    }`}
                  >
                    {s.payment_status === 'PAYE' ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <Clock className="w-3 h-3" />
                    )}
                    {formatPaymentStatusLabel(s.payment_status, lang)}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#130f21]/75 border border-violet-300/10 p-2.5 text-center tabular-nums">
                  <div>
                    <span className="text-[10px] text-violet-300/65 block">
                      {tr(lang, 'Poids Net', 'الصافي')}
                    </span>
                    <span className="font-mono font-black text-xs text-amber-300">
                      {formatNumberLocalized(Number(s.net_weight_kg || 0), lang)} {kgUnit}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-violet-300/65 block">
                      {tr(lang, 'P.U', 'السعر')}
                    </span>
                    <span className="font-mono font-bold text-xs text-violet-200">
                      {fmt3(resolveGrignonPricePerKg(s))}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-violet-300/65 block">
                      {tr(lang, 'Total', 'الإجمالي')}
                    </span>
                    <span className="font-mono font-black text-xs text-emerald-300">
                      {fmt3(Number(s.total_price_tnd || 0))}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {canPay && onTogglePaymentStatus && (
                    <button
                      type="button"
                      disabled={updatingId === s.id}
                      onClick={() => handleTogglePay(s)}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                        s.payment_status === 'PAYE'
                          ? 'bg-white/[0.06] text-violet-200 border-violet-300/18'
                          : 'bg-emerald-600/90 text-white border-emerald-500/50'
                      }`}
                    >
                      {s.payment_status === 'PAYE'
                        ? tr(lang, 'Impayé', 'غير خالص')
                        : tr(lang, 'Encaisser', 'استخلاص')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onPrintSale(s)}
                    className="min-h-[38px] px-3 py-1.5 bg-white/[0.06] text-violet-100 border border-violet-300/18 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>A4</span>
                  </button>
                  {onPrintSaleRP80 && (
                    <button
                      type="button"
                      onClick={() => onPrintSaleRP80(s)}
                      className="min-h-[38px] px-3 py-1.5 bg-amber-500/15 text-amber-200 border border-amber-400/25 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                    </button>
                  )}
                </div>
              </div>
            ))
          ) : (
            <div className="p-8 text-center text-xs text-violet-300/50 italic">
              {tr(lang, 'Aucune vente de grignons enregistrée.', 'لا توجد أي عملية بيع فيتورة مسجلة.')}
            </div>
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
            <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="p-3.5">{tr(lang, 'N° Bon & Date', 'رقم الوصل والتاريخ')}</th>
                <th className="p-3.5">{tr(lang, 'Acheteur / Usine', 'الشاري / المصنع')}</th>
                <th className="p-3.5">{tr(lang, 'Matricule Camion', 'رقم الشاحنة')}</th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Poids Net', 'الوزن الصافي')}
                </th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Prix Unitaire', 'سعر الكلغ')}
                </th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Montant Total', 'المبلغ الجملي')}
                </th>
                <th className="p-3.5">{tr(lang, 'Règlement', 'الخلاص')}</th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Actions', 'الإجراءات')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-300/8">
              {filtered.length > 0 ? (
                filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-violet-400/[0.06] transition-colors">
                    <td className="p-3.5">
                      <span className="font-mono font-bold text-white block">
                        {s.doc_number}
                      </span>
                      <span className="text-[10px] text-violet-300/55">
                        {formatDateSafe(s.date, lang)}
                      </span>
                    </td>

                    <td className="p-3.5">
                      <span className="font-bold text-white block">{s.buyer_name}</span>
                      {s.driver_name && (
                        <span className="text-[10px] text-violet-300/65">
                          {tr(lang, 'Chauffeur:', 'السائق:')} {s.driver_name}
                        </span>
                      )}
                    </td>

                    <td className="p-3.5 font-mono font-bold text-violet-100">
                      {s.truck_plate ? (
                        s.truck_plate
                      ) : (
                        <span className="text-violet-300/45 italic font-sans font-normal">
                          {tr(lang, 'Non renseigné', 'غير محدد')}
                        </span>
                      )}
                    </td>

                    <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                      <span className="font-mono font-black text-amber-300 text-sm tabular-nums block">
                        {formatNumberLocalized(Number(s.net_weight_kg || 0), lang)} {kgUnit}
                      </span>
                    </td>

                    <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'} font-mono text-violet-200/80 tabular-nums`}>
                      {fmt3(resolveGrignonPricePerKg(s))} {tr(lang, 'TND/kg', 'د.ت/كغ')}
                    </td>

                    <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'} font-mono font-black text-emerald-300 text-sm tabular-nums`}>
                      {fmt3(Number(s.total_price_tnd || 0))} {cur}
                    </td>

                    <td className="p-3.5">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                          s.payment_status === 'PAYE'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                            : 'bg-rose-500/15 text-rose-300 border-rose-400/25'
                        }`}
                      >
                        {s.payment_status === 'PAYE' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        {formatPaymentStatusLabel(s.payment_status, lang)} ({formatPaymentModeLabel(s.payment_mode, lang)})
                      </span>
                    </td>

                    <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {canPay && onTogglePaymentStatus && (
                          <button
                            type="button"
                            disabled={updatingId === s.id}
                            onClick={() => handleTogglePay(s)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                              s.payment_status === 'PAYE'
                                ? 'bg-white/[0.06] text-violet-200 border-violet-300/18 hover:bg-white/[0.12]'
                                : 'bg-emerald-600/90 text-white border-emerald-500/50 hover:bg-emerald-500'
                            }`}
                            title={
                              s.payment_status === 'PAYE'
                                ? tr(lang, 'Marquer comme impayé', 'إرجاع كغير خالص')
                                : tr(lang, 'Marquer comme payé', 'تأكيد الخلاص')
                            }
                          >
                            {updatingId === s.id ? (
                              <RefreshCw className="w-3 h-3 animate-spin" />
                            ) : s.payment_status === 'PAYE' ? (
                              tr(lang, 'Impayé', 'غير خالص')
                            ) : (
                              tr(lang, 'Encaisser', 'استخلاص')
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onPrintSale(s)}
                          className="px-2.5 py-1 bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 border border-violet-300/18 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          title={tr(lang, 'Imprimer le bon de vente grignons (Format A4)', 'طباعة وصل الفيتورة (A4)')}
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>A4</span>
                        </button>
                        {onPrintSaleRP80 && (
                          <button
                            type="button"
                            onClick={() => onPrintSaleRP80(s)}
                            className="px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/25 rounded-full text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            title={tr(lang, 'Imprimer Ticket', 'طباعة تذكرة')}
                          >
                            <Receipt className="w-3.5 h-3.5 text-amber-300" />
                            <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-violet-300/50 italic">
                    {tr(lang, 'Aucune vente de grignons enregistrée.', 'لا توجد أي عملية بيع فيتورة مسجلة.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
