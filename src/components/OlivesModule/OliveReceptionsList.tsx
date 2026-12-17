import React, { useState } from 'react';
import {
  Search,
  Plus,
  Printer,
  FileSpreadsheet,
  ArrowRight,
  CheckCircle2,
  Clock,
  Calendar,
  AlertCircle,
  Banknote,
  Receipt,
  Edit3,
  History,
  Trash2,
  X,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { Party } from '../../types/stock';
import { OliveReception } from '../../types/production';
import {
  translations,
  Language,
  tr,
  isRtlLang,
  formatDateLocalized,
  formatNumberLocalized,
  formatPaymentStatusLabel,
  formatReceptionStatusLabel,
} from '../../lib/i18n';
import { ReceptionPaymentModal, ReceptionPaymentSubmitPayload } from './ReceptionPaymentModal';
import { EditOliveReceptionModal } from './EditOliveReceptionModal';
import { getLocalTodayIsoDate, normalizeIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface OliveReceptionsListProps {
  receptions: OliveReception[];
  parties: Party[];
  currentOperator: string;
  lang: Language;
  canCreate: boolean;
  canEdit: boolean;
  canDelete?: boolean;
  canPay: boolean;
  canExport: boolean;
  onNewReception: () => void;
  onEditReception: (params: {
    receptionId: string;
    date: string;
    partyId: string;
    partyName: string;
    partyCode?: string;
    phone?: string;
    vehiclePlate?: string;
    driverName?: string;
    grossWeightKg: number;
    tareWeightKg: number;
    millingFeePerKg: number;
    notes?: string;
    reason: string;
  }) => Promise<void>;
  onDeleteReception?: (reception: OliveReception) => Promise<void>;
  onSendToQueue: (receptionId: string) => void;
  onPrintA4: (reception: OliveReception) => void;
  onPrintRP80: (reception: OliveReception) => void;
  onConfirmPayment: (payment: ReceptionPaymentSubmitPayload) => Promise<void>;
  onExportExcel: () => void;
}

type DateFilterMode = 'TODAY' | 'EXACT' | 'RANGE' | 'ALL';

export const OliveReceptionsList: React.FC<OliveReceptionsListProps> = ({
  receptions,
  parties,
  currentOperator,
  lang,
  canCreate,
  canEdit,
  canDelete = false,
  canPay,
  canExport,
  onNewReception,
  onEditReception,
  onDeleteReception,
  onSendToQueue,
  onPrintA4,
  onPrintRP80,
  onConfirmPayment,
  onExportExcel,
}) => {
  const t = translations[lang];
  const isRtl = isRtlLang(lang);
  const todayStr = getLocalTodayIsoDate();

  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>('TODAY');
  const [exactDate, setExactDate] = useState<string>(todayStr);
  const [startDate, setStartDate] = useState<string>(todayStr);
  const [endDate, setEndDate] = useState<string>(todayStr);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [paymentFilter, setPaymentFilter] = useState<string>('ALL');

  const [payingReception, setPayingReception] = useState<OliveReception | null>(null);
  const [editingModal, setEditingModal] = useState<{
    reception: OliveReception;
    tab: 'edit' | 'history';
  } | null>(null);
  const [deletingReception, setDeletingReception] = useState<OliveReception | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteBackdropProps = useBackdropClose(() => {
    setDeleteError(null);
    setDeletingReception(null);
  }, isDeleting);

  const handleConfirmDelete = async () => {
    if (!deletingReception || !onDeleteReception || isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteReception(deletingReception);
      setDeletingReception(null);
    } catch (err: any) {
      setDeleteError(
        err?.message ||
          tr(
            lang,
            'Impossible de supprimer ce bon de réception.',
            'تعذر حذف وصل الاستلام هذا.'
          )
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const getRecDateStr = (dateVal: string): string => normalizeIsoDate(dateVal, todayStr);

  const formatDisplayDate = (dateVal: string): string => {
    const iso = getRecDateStr(dateVal);
    return formatDateLocalized(iso, lang, { day: '2-digit', month: '2-digit', year: 'numeric' });
  };

  const filtered = receptions.filter((r) => {
    const rDate = getRecDateStr(r.date);
    let matchesDate = true;
    if (dateFilterMode === 'TODAY') matchesDate = rDate === todayStr;
    else if (dateFilterMode === 'EXACT') matchesDate = rDate === exactDate;
    else if (dateFilterMode === 'RANGE') {
      matchesDate = (!startDate || rDate >= startDate) && (!endDate || rDate <= endDate);
    }

    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (r.party_name || '').toLowerCase().includes(q) ||
      (r.ticket_number || '').toLowerCase().includes(q) ||
      (r.phone && r.phone.toLowerCase().includes(q)) ||
      (r.vehicle_plate && r.vehicle_plate.toLowerCase().includes(q));

    const matchesStatus = statusFilter === 'ALL' || r.status === statusFilter;
    const matchesPayment = paymentFilter === 'ALL' || r.payment_status === paymentFilter;

    return matchesDate && matchesSearch && matchesStatus && matchesPayment;
  });

  const totalBons = filtered.length;
  const totalOlivesKg = filtered.reduce((sum, r) => sum + r.net_weight_kg, 0);
  const totalFactureTnd = filtered.reduce((sum, r) => sum + (r.total_milling_fee_tnd || 0), 0);
  const totalEncaisseTnd = filtered.reduce((sum, r) => sum + (r.paid_amount_tnd || 0), 0);
  const totalRestantTnd = filtered.reduce((sum, r) => sum + (r.remaining_amount_tnd || 0), 0);

  const countPayes = filtered.filter((r) => r.payment_status === 'PAYE').length;
  const countPartiels = filtered.filter((r) => r.payment_status === 'PARTIEL').length;
  const countImpayes = filtered.filter((r) => r.payment_status === 'IMPAYE').length;

  const dailyBreakdown = React.useMemo(() => {
    const map = new Map<string, { count: number; netKg: number; facture: number; encaisse: number; restant: number }>();
    filtered.forEach((r) => {
      const d = getRecDateStr(r.date);
      const curr = map.get(d) || { count: 0, netKg: 0, facture: 0, encaisse: 0, restant: 0 };
      curr.count += 1;
      curr.netKg += r.net_weight_kg || 0;
      curr.facture += r.total_milling_fee_tnd || 0;
      curr.encaisse += r.paid_amount_tnd || 0;
      curr.restant += r.remaining_amount_tnd || 0;
      map.set(d, curr);
    });
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, data]) => ({ date, ...data }));
  }, [filtered]);

  return (
    <div className="space-y-6">
      {/* 1. Date Filter Navigation Bar */}
      <div className="erp-glass-card p-4 sm:p-5 rounded-2xl">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-400/25 flex items-center justify-center text-violet-300">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-violet-300">
                {tr(lang, "Période d'affichage", 'فترة العرض')}
              </span>
              <p className="text-[11px] text-violet-200/70">
                {dateFilterMode === 'TODAY' &&
                  tr(
                    lang,
                    "Affichage exclusif des réceptions d'aujourd'hui ({date})",
                    'عرض وصولات اليوم فقط ({date})',
                    { date: todayStr }
                  )}
                {dateFilterMode === 'EXACT' &&
                  tr(
                    lang,
                    'Bons de réception du {date}',
                    'وصولات الاستلام ليوم {date}',
                    { date: exactDate }
                  )}
                {dateFilterMode === 'RANGE' &&
                  tr(
                    lang,
                    'Bons de réception du {start} au {end}',
                    'وصولات الاستلام من {start} إلى {end}',
                    { start: startDate, end: endDate }
                  )}
                {dateFilterMode === 'ALL' &&
                  tr(
                    lang,
                    "Affichage de l'historique complet des réceptions",
                    'عرض السجل الكامل لجميع وصولات الاستلام'
                  )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto scrollbar-none w-full lg:w-auto pb-0.5">
            {(
              [
                { id: 'TODAY', label: tr(lang, "Aujourd'hui", 'اليوم') },
                { id: 'EXACT', label: tr(lang, 'Date précise', 'تاريخ محدد') },
                { id: 'RANGE', label: tr(lang, 'Période (Du ... Au ...)', 'فترة (من ... إلى ...)') },
                { id: 'ALL', label: tr(lang, 'Tous les bons', 'جميع الوصولات') },
              ] as { id: DateFilterMode; label: string }[]
            ).map((btn) => (
              <button
                key={btn.id}
                onClick={() => setDateFilterMode(btn.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer ${
                  dateFilterMode === btn.id
                    ? 'bg-violet-600 text-white shadow-[0_6px_16px_-6px_rgba(139,92,246,0.6)] border border-violet-400/35'
                    : 'bg-white/[0.05] text-violet-200/80 hover:bg-white/[0.1] border border-violet-300/12'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {dateFilterMode === 'EXACT' && (
          <div className="mt-3 pt-3 border-t border-violet-300/10 flex items-center gap-3">
            <label className="text-xs text-violet-200/85 font-semibold">
              {tr(lang, 'Choisir la date :', 'اختر التاريخ:')}
            </label>
            <input
              type="date"
              value={exactDate}
              onChange={(e) => setExactDate(e.target.value)}
              className="px-3 py-1.5 bg-[#130f21]/90 text-violet-50 border border-violet-300/20 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-violet-400"
            />
          </div>
        )}

        {dateFilterMode === 'RANGE' && (
          <div className="mt-3 pt-3 border-t border-violet-300/10 flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <label className="text-xs text-violet-200/85 font-semibold">{tr(lang, 'Du :', 'من:')}</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-3 py-1.5 bg-[#130f21]/90 text-violet-50 border border-violet-300/20 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-violet-400"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-violet-200/85 font-semibold">{tr(lang, 'Au :', 'إلى:')}</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-3 py-1.5 bg-[#130f21]/90 text-violet-50 border border-violet-300/20 rounded-xl text-xs font-mono font-bold focus:outline-none focus:border-violet-400"
              />
            </div>
          </div>
        )}
      </div>

      {/* 2. Synthesis Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="erp-glass-card p-3.5 rounded-2xl">
          <span className="text-[10px] text-violet-300/75 font-bold uppercase block">
            {tr(lang, 'Bons Réception', 'عدد الوصولات')}
          </span>
          <span className="font-mono tabular-nums text-xl font-black text-white block mt-0.5">{totalBons}</span>
          <span className="text-[10px] text-violet-300/55">
            {tr(lang, 'sur la sélection', 'حسب البحث المحدد')}
          </span>
        </div>

        <div className="erp-glass-card p-3.5 rounded-2xl border-amber-400/20">
          <span className="text-[10px] text-amber-300 font-bold uppercase block">
            {tr(lang, 'Poids Net Olives', 'الوزن الصافي للزيتون')}
          </span>
          <span className="font-mono tabular-nums text-xl font-black text-amber-200 block mt-0.5">
            {formatNumberLocalized(totalOlivesKg, lang)}{' '}
            <span className="text-xs font-semibold">{tr(lang, 'KG', 'كغ')}</span>
          </span>
          <span className="text-[10px] text-amber-300/70">
            {(totalOlivesKg / 1000).toFixed(2)} {tr(lang, 'tonnes', 'طن')}
          </span>
        </div>

        <div className="erp-glass-card p-3.5 rounded-2xl">
          <span className="text-[10px] text-violet-300/75 font-bold uppercase block">
            {tr(lang, 'Total Facturé', 'إجمالي أتعاب العصر')}
          </span>
          <span className="font-mono tabular-nums text-xl font-black text-white block mt-0.5">{totalFactureTnd.toFixed(3)}</span>
          <span className="text-[10px] text-violet-300/55">
            {tr(lang, 'TND (Poids × Tarif)', 'د.ت (الوزن × التسعيرة)')}
          </span>
        </div>

        <div className="erp-glass-card p-3.5 rounded-2xl border-emerald-400/25 bg-emerald-500/[0.08]">
          <span className="text-[10px] text-emerald-300 font-bold uppercase block">
            {tr(lang, 'Réellement Encaissé', 'المقبوض الفعلي')}
          </span>
          <span className="font-mono tabular-nums text-xl font-black text-emerald-200 block mt-0.5">{totalEncaisseTnd.toFixed(3)}</span>
          <span className="text-[10px] text-emerald-300/75 font-semibold">
            {tr(lang, 'TND en caisse', 'د.ت بالصندوق')}
          </span>
        </div>

        <div className="erp-glass-card p-3.5 rounded-2xl border-amber-400/25 bg-amber-500/[0.08]">
          <span className="text-[10px] text-amber-300 font-bold uppercase block">
            {tr(lang, 'Reste à Encaisser', 'الباقي للخلاص')}
          </span>
          <span className="font-mono tabular-nums text-xl font-black text-amber-200 block mt-0.5">{totalRestantTnd.toFixed(3)}</span>
          <span className="text-[10px] text-amber-300/75 font-semibold">
            {tr(lang, 'TND créances', 'د.ت مستحقات')}
          </span>
        </div>

        <div className="erp-glass-card p-3.5 rounded-2xl flex flex-col justify-between">
          <span className="text-[10px] text-violet-300/75 font-bold uppercase block">
            {tr(lang, 'Répartition Règlements', 'توزيع الخلاص')}
          </span>
          <div className="flex items-center justify-between text-xs font-mono tabular-nums font-bold mt-1">
            <span className="text-emerald-300">{countPayes} {tr(lang, 'payés', 'خالص')}</span>
            <span className="text-amber-300">{countPartiels} {tr(lang, 'part.', 'جزئي')}</span>
            <span className="text-rose-300">{countImpayes} {tr(lang, 'imp.', 'غير خالص')}</span>
          </div>
        </div>
      </div>

      {/* 3. Filter Toolbar */}
      <div className="erp-glass-card flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 rounded-2xl">
        <div className="relative flex-1">
          <Search className={`w-4 h-4 absolute ${isRtl ? 'right-3.5' : 'left-3.5'} top-1/2 -translate-y-1/2 text-violet-300/60`} />
          <input
            type="text"
            placeholder={tr(
              lang,
              'Rechercher par producteur, n° bon, téléphone, matricule...',
              'ابحث باسم الفلاح، رقم الوصل، الهاتف أو رقم الشاحنة...'
            )}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`w-full ${isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'} py-2 bg-[#130f21]/85 border border-violet-300/15 rounded-xl text-xs sm:text-sm text-violet-50 placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400`}
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
          {[
            { id: 'ALL', label: tr(lang, 'Tous Règlements', 'كل حالات الخلاص') },
            { id: 'PAYE', label: tr(lang, 'Payés', 'خالص') },
            { id: 'PARTIEL', label: tr(lang, 'Partiels', 'خلاص جزئي') },
            { id: 'IMPAYE', label: tr(lang, 'Impayés', 'غير خالص') },
          ].map((pf) => (
            <button
              key={pf.id}
              onClick={() => setPaymentFilter(pf.id)}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                paymentFilter === pf.id
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'bg-white/[0.05] text-violet-200/80 hover:bg-white/[0.1] border border-violet-300/10'
              }`}
            >
              {pf.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
          {[
            { id: 'ALL', label: tr(lang, 'Tous Statuts', 'كل الحالات') },
            { id: 'RECU', label: tr(lang, 'Reçus', 'مستلم') },
            { id: 'EN_FILE', label: tr(lang, 'En File', 'في طابور العصر') },
            { id: 'TERMINE', label: tr(lang, 'Triturés', 'تم العصر') },
          ].map((st) => (
            <button
              key={st.id}
              onClick={() => setStatusFilter(st.id)}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st.id
                  ? 'bg-indigo-500/30 text-white border border-indigo-400/40'
                  : 'bg-white/[0.05] text-violet-200/80 hover:bg-white/[0.1] border border-violet-300/10'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {canExport && (
            <button
              onClick={onExportExcel}
              className="min-h-[42px] px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-violet-100 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              title={tr(lang, 'Exporter la liste au format Excel', 'تصدير القائمة بصيغة Excel')}
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-300" />
              <span>{tr(lang, 'Excel', 'إكسل')}</span>
            </button>
          )}

          {canCreate && (
            <button
              onClick={onNewReception}
              className="flex-1 sm:flex-initial min-h-[42px] px-4 py-2 erp-pill-cta text-white rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{t.newOliveReception}</span>
            </button>
          )}
        </div>
      </div>

      {/* 4. Mobile Card List (< md) + Desktop Table (>= md) */}
      <div className="erp-glass-surface rounded-2xl overflow-hidden">
        {/* Smartphone Cards */}
        <div className="md:hidden divide-y divide-violet-300/10">
          {filtered.length > 0 ? (
            filtered.map((rec) => {
              const rem = Math.max(0, rec.remaining_amount_tnd);
              const isFullyPaid = rec.payment_status === 'PAYE';

              return (
                <div key={rec.id} className="p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-black text-xs text-white">{rec.ticket_number}</span>
                        <span className="text-[11px] text-violet-300/70 font-mono">
                          · {formatDisplayDate(rec.date)}
                        </span>
                      </div>
                      <h4 className="font-extrabold text-sm text-white truncate mt-0.5">{rec.party_name}</h4>
                      {(rec.phone || rec.vehicle_plate) && (
                        <p className="text-[11px] text-violet-300/65 truncate">
                          {[rec.phone, rec.vehicle_plate].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {rec.payment_status === 'PAYE' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-200 bg-emerald-500/15 border border-emerald-400/25 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                          {formatPaymentStatusLabel('PAYE', lang)}
                        </span>
                      )}
                      {rec.payment_status === 'PARTIEL' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-200 bg-amber-500/15 border border-amber-400/25 px-2 py-0.5 rounded-full">
                          <Clock className="w-3 h-3 text-amber-300" />
                          {formatPaymentStatusLabel('PARTIEL', lang)}
                        </span>
                      )}
                      {rec.payment_status === 'IMPAYE' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-200 bg-rose-500/15 border border-rose-400/25 px-2 py-0.5 rounded-full">
                          <AlertCircle className="w-3 h-3 text-rose-300" />
                          {formatPaymentStatusLabel('IMPAYE', lang)}
                        </span>
                      )}
                      <span className="text-[10px] font-bold text-violet-200/80 bg-white/[0.06] border border-violet-300/15 px-2 py-0.5 rounded-md">
                        {rec.status === 'TERMINE'
                          ? tr(lang, 'Trituré', 'تم العصر')
                          : rec.status === 'EN_COURS'
                          ? formatReceptionStatusLabel('EN_COURS', lang)
                          : rec.status === 'EN_FILE'
                          ? tr(lang, 'En File', 'في طابور العصر')
                          : tr(lang, 'Reçu', 'مستلم')}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#130f21]/75 border border-violet-300/10 p-2.5 text-center tabular-nums">
                    <div>
                      <span className="text-[10px] text-violet-300/65 block">
                        {tr(lang, 'Net', 'الصافي')}
                      </span>
                      <span className="font-mono font-black text-xs text-amber-200">
                        {formatNumberLocalized(rec.net_weight_kg, lang)} {tr(lang, 'KG', 'كغ')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-violet-300/65 block">
                        {tr(lang, 'Total', 'الإجمالي')}
                      </span>
                      <span className="font-mono font-bold text-xs text-white">
                        {(rec.total_milling_fee_tnd || 0).toFixed(3)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-violet-300/65 block">
                        {tr(lang, 'Reste', 'الباقي')}
                      </span>
                      <span className={`font-mono font-black text-xs ${rem > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
                        {rem.toFixed(3)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {canPay && !isFullyPaid && (
                      <button
                        type="button"
                        onClick={() => setPayingReception(rec)}
                        className="min-h-[38px] px-3 py-1.5 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <Banknote className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Payer', 'خلاص')}</span>
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => setEditingModal({ reception: rec, tab: 'edit' })}
                        className="min-h-[38px] px-3 py-1.5 bg-amber-500/15 text-amber-200 border border-amber-400/30 rounded-xl font-bold text-xs flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{t.edit}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingModal({ reception: rec, tab: 'history' })}
                      className="min-h-[38px] px-2.5 py-1.5 bg-white/[0.05] text-violet-200 border border-violet-300/15 rounded-xl cursor-pointer"
                      title={tr(lang, 'Historique', 'سجل التعديلات')}
                    >
                      <History className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onPrintA4(rec)}
                      className="min-h-[38px] px-2.5 py-1.5 bg-white/[0.05] text-violet-100 border border-violet-300/15 rounded-xl font-bold text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-violet-300" />
                      <span>A4</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPrintRP80(rec)}
                      className="min-h-[38px] px-2.5 py-1.5 bg-violet-500/15 text-violet-200 border border-violet-400/30 rounded-xl font-bold text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                    </button>
                    {rec.status === 'RECU' && canCreate && (
                      <button
                        type="button"
                        onClick={() => onSendToQueue(rec.id)}
                        className="min-h-[38px] px-2.5 py-1.5 bg-amber-500/15 text-amber-200 border border-amber-400/30 rounded-xl cursor-pointer flex items-center gap-1 text-xs font-bold"
                        title={tr(lang, 'Envoyer en file', 'إرسال إلى طابور العصر')}
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDelete && onDeleteReception && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setDeletingReception(rec);
                        }}
                        className="min-h-[38px] px-2.5 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/35 rounded-xl font-bold text-xs flex items-center gap-1 cursor-pointer"
                        title={tr(lang, 'Supprimer ce bon de réception', 'حذف وصل الاستلام')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Delete', 'حذف')}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="p-6 text-center text-xs text-violet-300/70 space-y-2">
              <p>
                {receptions.length > 0
                  ? tr(
                      lang,
                      '{count} bon(s), aucun ne correspond aux filtres.',
                      'تم العثور على {count} وصل، لا يطابق التصفية.',
                      { count: receptions.length }
                    )
                  : tr(
                      lang,
                      "Aucun bon de réception d'olives enregistré.",
                      'لم يتم تسجيل أي وصل استلام زيتون حتى الآن.'
                    )}
              </p>
              {receptions.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFilterMode('ALL');
                    setSearchTerm('');
                    setStatusFilter('ALL');
                    setPaymentFilter('ALL');
                  }}
                  className="px-4 py-2 erp-pill-cta text-white rounded-full text-xs font-bold cursor-pointer"
                >
                  {tr(lang, 'Tout afficher', 'عرض الكل')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
            <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="p-3.5">{tr(lang, 'Ticket & Date', 'رقم الوصل والتاريخ')}</th>
                <th className="p-3.5">{tr(lang, 'Producteur / Client', 'الفلاح / الحريف')}</th>
                <th className="p-3.5 text-right">{tr(lang, 'Poids Net', 'الوزن الصافي')}</th>
                <th className="p-3.5 text-right">{tr(lang, 'Tarif & Total', 'التسعيرة والإجمالي')}</th>
                <th className="p-3.5 text-right">{tr(lang, 'Règlement & Reste', 'المدفوع والباقي')}</th>
                <th className="p-3.5 text-center">{tr(lang, 'Statut Paiement', 'حالة الخلاص')}</th>
                <th className="p-3.5 text-center">{tr(lang, 'Statut Presse', 'وضعية العصر')}</th>
                <th className="p-3.5 text-right">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-300/8">
              {filtered.length > 0 ? (
                filtered.map((rec) => {
                  const rem = Math.max(0, rec.remaining_amount_tnd);
                  const isFullyPaid = rec.payment_status === 'PAYE';

                  return (
                    <tr key={rec.id} className="hover:bg-violet-400/[0.06] transition-colors">
                      <td className="p-3.5">
                        <span className="font-mono font-bold text-white block">{rec.ticket_number}</span>
                        <span className="text-[11px] text-violet-300/65 flex items-center gap-1 mt-0.5">
                          <Calendar className="w-3 h-3 text-violet-400/70" />
                          {formatDisplayDate(rec.date)}
                        </span>
                      </td>

                      <td className="p-3.5">
                        <span className="font-bold text-violet-50 block">{rec.party_name}</span>
                        <div className="flex items-center gap-2 text-[11px] text-violet-300/65 mt-0.5">
                          {rec.phone && <span>{tr(lang, 'Tél:', 'هاتف:')} {rec.phone}</span>}
                          {rec.vehicle_plate && <span>{tr(lang, 'Matr:', 'ترقيم:')} {rec.vehicle_plate}</span>}
                        </div>
                      </td>

                      <td className="p-3.5 text-right tabular-nums">
                        <span className="font-mono font-black text-amber-200 text-sm block">
                          {formatNumberLocalized(rec.net_weight_kg, lang)} {tr(lang, 'KG', 'كغ')}
                        </span>
                        <span className="text-[10px] text-violet-300/55">
                          {tr(
                            lang,
                            'Brut {gross} · Tare {tare}',
                            'جملي {gross} · فارغ {tare}',
                            { gross: rec.gross_weight_kg, tare: rec.tare_weight_kg }
                          )}
                        </span>
                      </td>

                      <td className="p-3.5 text-right tabular-nums">
                        <span className="font-mono font-bold text-white block">
                          {(rec.total_milling_fee_tnd || 0).toFixed(3)} {t.currency}
                        </span>
                        <span className="text-[11px] font-mono text-violet-300/65">
                          {(rec.milling_fee_per_kg || 0).toFixed(3)} {tr(lang, 'TND/kg', 'د.ت/كغ')}
                        </span>
                      </td>

                      <td className="p-3.5 text-right tabular-nums">
                        <span className="font-mono text-emerald-300 font-bold block">
                          {tr(lang, 'Payé :', 'مدفوع:')} {(rec.paid_amount_tnd || 0).toFixed(3)} {t.currency}
                        </span>
                        <span className={`font-mono text-[11px] font-bold block ${rem > 0 ? 'text-amber-300' : 'text-violet-300/45'}`}>
                          {tr(lang, 'Reste :', 'الباقي:')} {rem.toFixed(3)} {t.currency}
                        </span>
                      </td>

                      <td className="p-3.5 text-center">
                        {rec.payment_status === 'PAYE' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-200 bg-emerald-500/15 border border-emerald-400/25 px-2.5 py-0.5 rounded-full">
                            <CheckCircle2 className="w-3 h-3 text-emerald-300" />
                            {formatPaymentStatusLabel('PAYE', lang)}
                          </span>
                        )}
                        {rec.payment_status === 'PARTIEL' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-200 bg-amber-500/15 border border-amber-400/25 px-2.5 py-0.5 rounded-full">
                            <Clock className="w-3 h-3 text-amber-300" />
                            {formatPaymentStatusLabel('PARTIEL', lang)}
                          </span>
                        )}
                        {rec.payment_status === 'IMPAYE' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-200 bg-rose-500/15 border border-rose-400/25 px-2.5 py-0.5 rounded-full">
                            <AlertCircle className="w-3 h-3 text-rose-300" />
                            {formatPaymentStatusLabel('IMPAYE', lang)}
                          </span>
                        )}
                      </td>

                      <td className="p-3.5 text-center">
                        {rec.status === 'TERMINE' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-violet-200 bg-white/[0.06] border border-violet-300/15 px-2.5 py-0.5 rounded-md">
                            {tr(lang, 'Trituré', 'تم العصر')}
                          </span>
                        )}
                        {rec.status === 'EN_COURS' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-200 bg-sky-500/15 border border-sky-400/25 px-2.5 py-0.5 rounded-md">
                            {formatReceptionStatusLabel('EN_COURS', lang)}
                          </span>
                        )}
                        {rec.status === 'EN_FILE' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-200 bg-amber-500/15 border border-amber-400/25 px-2.5 py-0.5 rounded-md">
                            {tr(lang, 'En File', 'في طابور العصر')}
                          </span>
                        )}
                        {rec.status === 'RECU' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-200 bg-indigo-500/15 border border-indigo-400/25 px-2.5 py-0.5 rounded-md">
                            {tr(lang, 'Reçu', 'مستلم')}
                          </span>
                        )}
                      </td>

                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {canPay && !isFullyPaid && (
                            <button
                              onClick={() => setPayingReception(rec)}
                              className="px-2.5 py-1 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-lg font-bold text-[11px] flex items-center gap-1 shadow-xs transition active:scale-95 cursor-pointer"
                              title={tr(lang, 'Enregistrer un versement', 'تسجيل دفعة مالية')}
                            >
                              <Banknote className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Payer', 'خلاص')}</span>
                            </button>
                          )}

                          {canEdit && (
                            <button
                              onClick={() => setEditingModal({ reception: rec, tab: 'edit' })}
                              className="px-2 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/30 rounded-lg font-semibold text-[11px] flex items-center gap-1 transition cursor-pointer"
                              title={tr(lang, 'Modifier ce bon de réception (avec audit)', 'تعديل وصل الاستلام')}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{t.edit}</span>
                            </button>
                          )}

                          <button
                            onClick={() => setEditingModal({ reception: rec, tab: 'history' })}
                            className="p-1.5 bg-white/[0.05] hover:bg-white/[0.12] text-violet-200 border border-violet-300/15 rounded-lg cursor-pointer transition"
                            title={tr(lang, 'Historique des modifications', 'سجل التعديلات')}
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>

                          <button
                            onClick={() => onPrintA4(rec)}
                            className="px-2 py-1 bg-white/[0.05] hover:bg-white/[0.12] text-violet-100 border border-violet-300/15 rounded-lg font-semibold text-[11px] flex items-center gap-1 transition cursor-pointer"
                            title={tr(lang, 'Imprimer au Format A4 Officiel', 'طباعة بصيغة A4')}
                          >
                            <Printer className="w-3.5 h-3.5 text-violet-300" />
                            <span>A4</span>
                          </button>

                          <button
                            onClick={() => onPrintRP80(rec)}
                            className="px-2 py-1 bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-400/30 rounded-lg font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                            title={tr(lang, 'Imprimer Ticket', 'طباعة تذكرة حرارية')}
                          >
                            <Receipt className="w-3.5 h-3.5 text-violet-300" />
                            <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                          </button>

                          {rec.status === 'RECU' && canCreate && (
                            <button
                              onClick={() => onSendToQueue(rec.id)}
                              className="p-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/30 rounded-lg cursor-pointer transition"
                              title={tr(lang, 'Envoyer en file de trituration', 'إرسال إلى طابور العصر')}
                            >
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canDelete && onDeleteReception && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeletingReception(rec);
                              }}
                              className="px-2 py-1 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/35 rounded-lg font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                              title={tr(lang, 'Supprimer ce bon de réception', 'حذف وصل الاستلام')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Delete', 'حذف')}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-violet-300/70">
                    {receptions.length > 0 ? (
                      <div className="space-y-2">
                        <p className="font-semibold text-violet-100">
                          {tr(
                            lang,
                            '{count} bon(s) de réception enregistré(s), mais aucun ne correspond aux filtres actifs.',
                            'تم العثور على {count} وصل استلام، لكن لا يوجد ما يطابق خيارات التصفية الحالية.',
                            { count: receptions.length }
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setDateFilterMode('ALL');
                            setSearchTerm('');
                            setStatusFilter('ALL');
                            setPaymentFilter('ALL');
                          }}
                          className="px-4 py-1.5 erp-pill-cta text-white rounded-full text-xs font-bold transition cursor-pointer"
                        >
                          {tr(lang, 'Réinitialiser les filtres (Tout afficher)', 'إعادة ضبط التصفية (عرض الكل)')}
                        </button>
                      </div>
                    ) : (
                      <span className="italic text-violet-300/50">
                        {tr(
                          lang,
                          "Aucun bon de réception d'olives enregistré pour le moment.",
                          'لم يتم تسجيل أي وصل استلام زيتون حتى الآن.'
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily Breakdown */}
      {dailyBreakdown.length > 1 && (
        <div className="erp-glass-surface rounded-2xl overflow-hidden">
          <div className="p-4 bg-[#251f3f]/70 border-b border-violet-300/12 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-violet-100 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-violet-300" />
              <span>
                {tr(lang, 'Récapitulatif des encaissements journaliers', 'ملخص المداخيل اليومية')}
              </span>
            </h3>
            <span className="text-[11px] text-violet-300/70 font-mono">
              {tr(lang, '{count} journée(s) active(s)', '{count} يوم نشاط', {
                count: dailyBreakdown.length,
              })}
            </span>
          </div>

          {/* Mobile Daily Cards */}
          <div className="md:hidden divide-y divide-violet-300/10">
            {dailyBreakdown.map((row) => (
              <div key={row.date} className="p-3.5 space-y-2 tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-xs text-white">{row.date}</span>
                  <span className="text-[11px] font-mono text-violet-300/80">
                    {row.count} {tr(lang, 'bons', 'وصولات')} · {formatNumberLocalized(row.netKg, lang)}{' '}
                    {tr(lang, 'KG', 'كغ')}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs bg-[#130f21]/70 p-2 rounded-xl border border-violet-300/10">
                  <div>
                    <span className="text-[10px] text-violet-300/60 block">{tr(lang, 'Facturé', 'مفوتر')}</span>
                    <span className="font-mono font-bold text-violet-100">{row.facture.toFixed(3)}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-emerald-300/80 block">{tr(lang, 'Encaissé', 'مقبوض')}</span>
                    <span className="font-mono font-bold text-emerald-300">{row.encaisse.toFixed(3)}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-amber-300/80 block">{tr(lang, 'Reste', 'باقي')}</span>
                    <span className="font-mono font-bold text-amber-300">{row.restant.toFixed(3)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 uppercase text-[10px] font-bold">
                <tr>
                  <th className="p-3">{tr(lang, 'Date', 'التاريخ')}</th>
                  <th className="p-3 text-center">{tr(lang, 'Bons', 'الوصولات')}</th>
                  <th className="p-3 text-right">{tr(lang, 'Poids Net (KG)', 'الوزن الصافي (كغ)')}</th>
                  <th className="p-3 text-right">{tr(lang, 'Facturé (TND)', 'المبلغ المفوتر (د.ت)')}</th>
                  <th className="p-3 text-right text-emerald-300">{tr(lang, 'Encaissé Réel (TND)', 'المقبوض الفعلي (د.ت)')}</th>
                  <th className="p-3 text-right text-amber-300">{tr(lang, 'Reste (TND)', 'الباقي (د.ت)')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8">
                {dailyBreakdown.map((row) => (
                  <tr key={row.date} className="hover:bg-violet-400/[0.06] tabular-nums">
                    <td className="p-3 font-mono font-bold text-white">{row.date}</td>
                    <td className="p-3 text-center font-mono text-violet-200">{row.count}</td>
                    <td className="p-3 text-right font-mono font-bold text-violet-100">
                      {formatNumberLocalized(row.netKg, lang)} {tr(lang, 'KG', 'كغ')}
                    </td>
                    <td className="p-3 text-right font-mono text-violet-100">{row.facture.toFixed(3)}</td>
                    <td className="p-3 text-right font-mono font-bold text-emerald-300">{row.encaisse.toFixed(3)}</td>
                    <td className="p-3 text-right font-mono font-bold text-amber-300">{row.restant.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {payingReception && (
        <ReceptionPaymentModal
          reception={payingReception}
          currentOperator={currentOperator}
          lang={lang}
          onClose={() => setPayingReception(null)}
          onConfirmPayment={async (payment) => {
            await onConfirmPayment(payment);
            setPayingReception(null);
          }}
        />
      )}

      {editingModal && (
        <EditOliveReceptionModal
          reception={editingModal.reception}
          parties={parties}
          initialTab={editingModal.tab}
          canEdit={canEdit}
          lang={lang}
          onClose={() => setEditingModal(null)}
          onSaveEdit={onEditReception}
        />
      )}

      {deletingReception && (
        <ModalPortal>
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          {...deleteBackdropProps}
          className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
        >
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-md w-full overflow-hidden flex flex-col erp-sheet-enter border border-rose-400/30">
            <div className="px-5 py-4 bg-[#1c1730]/95 text-white border-b border-rose-400/20 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-300 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-extrabold text-sm sm:text-base truncate">
                    {tr(lang, 'Supprimer le bon de réception', 'حذف وصل الاستلام')}
                  </h3>
                  <p className="text-[11px] font-mono text-rose-200/80 truncate">
                    {deletingReception.ticket_number}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => {
                  setDeleteError(null);
                  setDeletingReception(null);
                }}
                className="w-8 h-8 flex items-center justify-center rounded-xl text-violet-300/70 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3.5 rounded-2xl bg-[#141022]/85 border border-violet-300/15 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-violet-300/70">{tr(lang, 'Producteur / Client', 'الفلاح / الحريف')}</span>
                  <span className="font-extrabold text-white truncate">{deletingReception.party_name}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-violet-300/70">{tr(lang, 'Poids Net', 'الوزن الصافي')}</span>
                  <span className="font-mono font-bold text-amber-200">
                    {formatNumberLocalized(Number(deletingReception.net_weight_kg || 0), lang)} {tr(lang, 'KG', 'كغ')}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-100 flex items-start gap-2.5 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>
                  {tr(
                    lang,
                    'Cette action supprimera définitivement ce bon ainsi que ses règlements, malaxeurs ou lots liés. Le numéro {ticket} ne sera jamais réutilisé.',
                    'سيؤدي هذا الإجراء إلى حذف هذا الوصل نهائياً مع الدفعات والمعالف المرتبطة به. لن يتم إعادة استخدام الرقم {ticket} أبداً.',
                    { ticket: deletingReception.ticket_number }
                  )}
                </span>
              </div>

              {deleteError && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-100 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                  <span>{deleteError}</span>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-violet-300/12">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => {
                    setDeleteError(null);
                    setDeletingReception(null);
                  }}
                  className="px-4 py-2.5 rounded-full border border-violet-300/20 hover:bg-white/[0.08] text-xs font-semibold text-violet-100 cursor-pointer min-h-[42px]"
                >
                  {t.cancel}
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
