import React, { useMemo, useRef, useState } from 'react';
import {
  Cog,
  Play,
  CheckCircle,
  Clock,
  Lock,
  Printer,
  Receipt,
  FileSpreadsheet,
  AlertCircle,
  ShieldCheck,
  RefreshCw,
  Droplets,
  ArrowRight,
  Search,
  Calendar,
  X,
} from 'lucide-react';
import {
  MalaxeurAssignment,
  OliveReception,
  ProductionBatch,
} from '../../types/production';
import { MalaxeurConfigItem } from '../../types/stock';
import {
  translations,
  Language,
  tr,
  isRtlLang,
  formatDateLocalized,
  formatDateTimeLocalized,
  formatNumberLocalized,
} from '../../lib/i18n';
import {
  checkBatchPaymentEligibility,
  filterProductionBatchesHistory,
  formatMalaxeurDisplay,
  formatMalaxeursDisplay,
  formatTriturationConfirmError,
  getClientAutocompleteSuggestions,
  isBatchConfirmed,
  normalizeMalaxeurNumbers,
  parseMalaxeurNumbersFromBatch,
} from '../../lib/triturationWorkflow';
import { getLocalTodayIsoDate, normalizeIsoDate } from '../../lib/dateUtils';

interface ProductionQueueProps {
  queueReceptions: OliveReception[];
  inProgressReceptions: OliveReception[];
  allReceptions?: OliveReception[];
  productionBatches: ProductionBatch[];
  malaxeurAssignments?: MalaxeurAssignment[];
  configuredMalaxeurs?: MalaxeurConfigItem[];
  isLoadingHistory?: boolean;
  historyError?: string | null;
  canCreate: boolean;
  canEdit?: boolean;
  canConfirm: boolean;
  canExport: boolean;
  lang: Language;
  onOpenMalaxage?: (reception: OliveReception) => void;
  onStartOilEntry?: (reception: OliveReception, existingBatch?: ProductionBatch | null) => void;
  onStartMilling?: (reception: OliveReception) => void;
  onEditBatchOil?: (batch: ProductionBatch) => void;
  onConfirmBatch: (batchId: string) => Promise<void>;
  onPrintBatch: (batch: ProductionBatch) => void;
  onPrintBatchTicket?: (batch: ProductionBatch) => void;
  onExportExcel: () => void;
}

function formatDateSafe(val: string | null | undefined, lang: Language): string {
  if (!val) return '-';
  return formatDateLocalized(val, lang, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatDateTimeSafe(val: string | null | undefined, lang: Language): string {
  if (!val) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    return formatDateLocalized(val, lang, { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  return formatDateTimeLocalized(val, lang, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ProductionQueue: React.FC<ProductionQueueProps> = ({
  queueReceptions,
  inProgressReceptions,
  allReceptions,
  productionBatches,
  malaxeurAssignments = [],
  configuredMalaxeurs,
  isLoadingHistory = false,
  historyError = null,
  canCreate,
  canEdit = false,
  canConfirm,
  canExport,
  lang,
  onOpenMalaxage,
  onStartOilEntry,
  onStartMilling,
  onEditBatchOil,
  onConfirmBatch,
  onPrintBatch,
  onPrintBatchTicket,
  onExportExcel,
}) => {
  const t = translations[lang];
  const isRtl = isRtlLang(lang);
  const todayStr = getLocalTodayIsoDate();
  const [activeTab, setActiveTab] = useState<'QUEUE' | 'IN_PROGRESS' | 'COMPLETED'>('QUEUE');
  const [queueDateFilterMode, setQueueDateFilterMode] = useState<'ALL' | 'TODAY' | 'EXACT'>('ALL');
  const [queueExactDate, setQueueExactDate] = useState<string>(todayStr);
  const [confirmPromptBatchId, setConfirmPromptBatchId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const confirmLockRef = useRef<boolean>(false);

  // Part 3: Historique Client Prefix Autocomplete + Date Filter
  const [clientSearch, setClientSearch] = useState<string>('');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [autocompleteOpen, setAutocompleteOpen] = useState<boolean>(false);

  const receptionsLookup = allReceptions && allReceptions.length > 0
    ? allReceptions
    : [...queueReceptions, ...inProgressReceptions];

  const filteredQueueReceptions = useMemo(() => {
    if (queueDateFilterMode === 'ALL') return queueReceptions;
    const targetDate = queueDateFilterMode === 'TODAY' ? todayStr : queueExactDate;
    if (!targetDate) return queueReceptions;
    return queueReceptions.filter(
      (r) => normalizeIsoDate(r.date, todayStr) === targetDate
    );
  }, [queueReceptions, queueDateFilterMode, queueExactDate, todayStr]);

  const totalOlivesInQueue = queueReceptions.reduce(
    (sum, r) => sum + Number(r.net_weight_kg || 0),
    0
  );
  const confirmedBatches = productionBatches.filter((b) => isBatchConfirmed(b));
  const totalConfirmedOil = confirmedBatches.reduce(
    (sum, b) => sum + Number(b.oil_quantity_litres || 0),
    0
  );

  const suggestions = useMemo(
    () => getClientAutocompleteSuggestions(productionBatches, clientSearch, 8),
    [productionBatches, clientSearch]
  );

  const filteredHistoryBatches = useMemo(
    () =>
      filterProductionBatchesHistory(productionBatches, {
        clientQuery: clientSearch,
        dateFilter,
      }),
    [productionBatches, clientSearch, dateFilter]
  );

  const unconfirmedHistoryCount = useMemo(
    () => filteredHistoryBatches.filter((b) => !isBatchConfirmed(b)).length,
    [filteredHistoryBatches]
  );
  const confirmedHistoryCount = filteredHistoryBatches.length - unconfirmedHistoryCount;

  const handleRequestConfirmPrompt = (batch: ProductionBatch) => {
    setConfirmError(null);
    const check = checkBatchPaymentEligibility(batch, receptionsLookup, lang);
    if (!check.eligible) {
      setConfirmPromptBatchId(null);
      setConfirmError(
        check.errorMessage ||
          tr(
            lang,
            'La confirmation de la trituration nécessite que les frais de trituration de cette réception soient entièrement payés.',
            'يتطلب تأكيد عملية العصر أن تكون مصاريف العصر لهذا الاستلام خالصة بالكامل.'
          )
      );
      return;
    }
    setConfirmPromptBatchId(batch.id);
  };

  const handleConfirmClick = async (batch: ProductionBatch) => {
    if (confirmLockRef.current) return;
    setConfirmError(null);

    const check = checkBatchPaymentEligibility(batch, receptionsLookup, lang);
    if (!check.eligible) {
      setConfirmPromptBatchId(null);
      setConfirmError(
        check.errorMessage ||
          tr(
            lang,
            'La confirmation de la trituration nécessite que les frais de trituration de cette réception soient entièrement payés.',
            'يتطلب تأكيد عملية العصر أن تكون مصاريف العصر لهذا الاستلام خالصة بالكامل.'
          )
      );
      return;
    }

    confirmLockRef.current = true;
    setConfirmingId(batch.id);
    try {
      await onConfirmBatch(batch.id);
      setConfirmPromptBatchId(null);
    } catch (err: any) {
      setConfirmError(formatTriturationConfirmError(err?.message, lang));
    } finally {
      setConfirmingId(null);
      confirmLockRef.current = false;
    }
  };

  const handleTriggerMalaxage = (rec: OliveReception) => {
    if (onOpenMalaxage) {
      onOpenMalaxage(rec);
    } else if (onStartMilling) {
      onStartMilling(rec);
    }
  };

  const handleTriggerOilEntry = (
    rec: OliveReception,
    existingBatch?: ProductionBatch | null
  ) => {
    if (onStartOilEntry) {
      onStartOilEntry(rec, existingBatch);
    } else if (existingBatch && onEditBatchOil) {
      onEditBatchOil(existingBatch);
    } else if (onStartMilling) {
      onStartMilling(rec);
    }
  };

  const hasActiveHistoryFilters = Boolean(clientSearch.trim() || dateFilter.trim());

  return (
    <div className="space-y-6">
      {/* Metrics Header */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="erp-glass-card p-3.5 sm:p-4 rounded-2xl flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs text-violet-300/75 font-medium block truncate">{t.queueWaiting}</span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-amber-200 block">
              {queueReceptions.length} {tr(lang, 'lots', 'دفعة')}
            </span>
            <span className="text-[11px] font-mono text-amber-200/75">
              {formatNumberLocalized(totalOlivesInQueue, lang)} {tr(lang, 'KG', 'كغ')}
            </span>
          </div>
          <div className="p-2 bg-amber-500/15 border border-amber-400/25 text-amber-300 rounded-xl shrink-0">
            <Clock className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="erp-glass-card p-3.5 sm:p-4 rounded-2xl flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs text-violet-300/75 font-medium block truncate">
              {tr(lang, 'Huile Extraite', 'الزيت المستخرج')}
            </span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-emerald-300 block">
              {formatNumberLocalized(totalConfirmedOil, lang, { maximumFractionDigits: 2 })}{' '}
              {tr(lang, 'L', 'ل')}
            </span>
            <span className="text-[11px] text-violet-300/60 block truncate">
              {tr(lang, '{count} en cours', '{count} قيد العصر', {
                count: inProgressReceptions.length,
              })}
            </span>
          </div>
          <div className="p-2 bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 rounded-xl shrink-0">
            <Cog className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="col-span-2 sm:col-span-1 erp-glass-card p-3.5 sm:p-4 rounded-2xl flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] sm:text-xs text-violet-300/75 font-medium block">
              {tr(lang, 'Lots Confirmés & Verrouillés', 'الدفعات المؤكدة والمقفلة')}
            </span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-white">
              {confirmedBatches.length} {tr(lang, 'fiches', 'بطاقة')}
            </span>
          </div>
          <div className="p-2 bg-violet-500/15 border border-violet-400/25 text-violet-300 rounded-xl shrink-0">
            <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>
      </div>

      {/* Tabs & Actions */}
      <div className="erp-glass-card flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-4 p-3.5 sm:p-4 rounded-2xl">
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-0.5">
          <button
            type="button"
            onClick={() => setActiveTab('QUEUE')}
            className={`min-h-[40px] px-3.5 py-2 text-xs font-bold rounded-full transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'QUEUE'
                ? 'bg-amber-500/25 text-amber-100 border border-amber-400/35 shadow-sm'
                : 'bg-white/[0.05] text-violet-200/80 hover:bg-white/[0.1] border border-violet-300/10'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>
              {tr(lang, "File d'Attente ({count})", 'طابور العصر ({count})', {
                count: queueReceptions.length,
              })}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('IN_PROGRESS')}
            className={`min-h-[40px] px-3.5 py-2 text-xs font-bold rounded-full transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'IN_PROGRESS'
                ? 'bg-sky-500/25 text-sky-100 border border-sky-400/35 shadow-sm'
                : 'bg-white/[0.05] text-violet-200/80 hover:bg-white/[0.1] border border-violet-300/10'
            }`}
          >
            <Cog className="w-4 h-4 shrink-0" />
            <span>
              {tr(lang, 'En cours ({count})', 'قيد العصر ({count})', {
                count: inProgressReceptions.length,
              })}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('COMPLETED')}
            className={`min-h-[40px] px-3.5 py-2 text-xs font-bold rounded-full transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'COMPLETED'
                ? 'bg-violet-600 text-white border border-violet-400/35 shadow-sm'
                : 'bg-white/[0.05] text-violet-200/80 hover:bg-white/[0.1] border border-violet-300/10'
            }`}
          >
            <CheckCircle className="w-4 h-4 shrink-0" />
            <span>
              {tr(lang, 'Historique ({count})', 'سجل عمليات العصر ({count})', {
                count: productionBatches.length,
              })}
            </span>
          </button>
        </div>

        {canExport && (
          <button
            type="button"
            onClick={onExportExcel}
            className="min-h-[40px] px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-violet-100 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-300" />
            <span>{tr(lang, 'Exporter Production Excel', 'تصدير سجل العصر (إكسل)')}</span>
          </button>
        )}
      </div>

      {confirmError && (
        <div
          role="alert"
          className="p-3.5 bg-rose-500/15 border border-rose-400/35 rounded-2xl text-xs font-bold text-rose-100 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
            <span>{confirmError}</span>
          </div>
          <button
            type="button"
            onClick={() => setConfirmError(null)}
            className="text-rose-200/75 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: FILE D'ATTENTE — MALAXAGE BUTTON */}
      {activeTab === 'QUEUE' && (
        <div className="erp-glass-surface rounded-2xl overflow-hidden">
          <div className="p-4 bg-[#251f3f]/70 border-b border-violet-300/12 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-white text-sm">
                  {tr(lang, "Lots d'olives pesés en file d'attente", 'دفعات الزيتون الموزونة في انتظار المعجن')}
                </h3>
                <p className="text-xs text-violet-300/70">
                  {tr(
                    lang,
                    'Cliquez sur « Malaxage » pour attribuer un malaxeur disponible à la pâte d’olives.',
                    'اضغط على «المعجن / العجن» لتعيين رقم المعلف لبدء العصر.'
                  )}
                </p>
              </div>
              <span className="font-mono text-xs font-bold px-2.5 py-1 bg-amber-500/15 text-amber-200 border border-amber-400/25 rounded-full self-start sm:self-auto shrink-0">
                {tr(lang, '{count} lot(s) prêt(s)', '{count} دفعة جاهزة', {
                  count: filteredQueueReceptions.length,
                })}
              </span>
            </div>

            {/* File d'Attente Date Filter (Default: Tous les bons) */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-violet-300/10">
              <button
                type="button"
                onClick={() => setQueueDateFilterMode('ALL')}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                  queueDateFilterMode === 'ALL'
                    ? 'bg-violet-600 text-white shadow-[0_6px_16px_-6px_rgba(139,92,246,0.6)] border border-violet-400/35'
                    : 'bg-white/[0.05] text-violet-200/80 hover:bg-white/[0.1] border border-violet-300/12'
                }`}
              >
                {tr(lang, 'Tous les bons', 'جميع الوصولات')}
              </button>

              <button
                type="button"
                onClick={() => setQueueDateFilterMode('TODAY')}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                  queueDateFilterMode === 'TODAY'
                    ? 'bg-violet-600 text-white shadow-[0_6px_16px_-6px_rgba(139,92,246,0.6)] border border-violet-400/35'
                    : 'bg-white/[0.05] text-violet-200/80 hover:bg-white/[0.1] border border-violet-300/12'
                }`}
              >
                {tr(lang, "Aujourd'hui", 'اليوم')}
              </button>

              <div className="relative flex items-center gap-1.5">
                <div className="relative">
                  <Calendar
                    className={`w-3.5 h-3.5 text-violet-300/70 absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                      isRtl ? 'right-3' : 'left-3'
                    }`}
                  />
                  <input
                    type="date"
                    value={queueDateFilterMode === 'EXACT' ? queueExactDate : ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) {
                        setQueueExactDate(val);
                        setQueueDateFilterMode('EXACT');
                      } else {
                        setQueueDateFilterMode('ALL');
                      }
                    }}
                    aria-label={tr(lang, 'Choisir une date', 'اختر التاريخ')}
                    className={`min-h-[36px] py-1.5 rounded-full text-xs font-mono font-bold transition focus:outline-none ${
                      isRtl ? 'pr-8 pl-3' : 'pl-8 pr-3'
                    } ${
                      queueDateFilterMode === 'EXACT'
                        ? 'bg-violet-600/30 text-white border border-violet-400/60 ring-1 ring-violet-400/40'
                        : 'bg-[#130f21]/90 text-violet-100 border border-violet-300/20 hover:border-violet-400/40'
                    }`}
                  />
                </div>

                {queueDateFilterMode !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setQueueDateFilterMode('ALL')}
                    className="min-h-[36px] px-2.5 py-1 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-violet-200 rounded-full text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    title={tr(lang, 'Afficher tous les bons', 'عرض جميع الوصولات')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Smartphone Queue Cards (< md) */}
          <div className="md:hidden divide-y divide-violet-300/10">
            {filteredQueueReceptions.length > 0 ? (
              filteredQueueReceptions.map((rec) => (
                <div key={rec.id} className="p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-xs text-white">{rec.ticket_number}</span>
                        <span className="text-[11px] font-mono text-violet-300/65">· {formatDateSafe(rec.date, lang)}</span>
                      </div>
                      <h4 className="font-extrabold text-sm text-white truncate mt-0.5">{rec.party_name}</h4>
                      <span className="text-[11px] font-mono text-violet-300/65">
                        {[rec.party_code || 'CLI', rec.vehicle_plate].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <span className="font-mono font-black text-sm text-amber-200 bg-amber-500/12 border border-amber-400/25 px-2.5 py-1 rounded-xl shrink-0 tabular-nums">
                      {formatNumberLocalized(Number(rec.net_weight_kg), lang)} {tr(lang, 'KG', 'كغ')}
                    </span>
                  </div>
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => handleTriggerMalaxage(rec)}
                      className="w-full min-h-[42px] px-4 py-2 erp-pill-cta text-white rounded-full font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{tr(lang, 'Malaxage', 'المعجن / العجن')}</span>
                    </button>
                  )}
                </div>
              ))
            ) : (
              <div className="p-8 text-center text-xs text-violet-300/60 italic space-y-2">
                <p>
                  {queueReceptions.length > 0
                    ? tr(
                        lang,
                        "Aucun lot en file d'attente pour cette date.",
                        'لا توجد دفعات في طابور العصر لهذا التاريخ.'
                      )
                    : tr(lang, "La file d'attente de trituration est vide.", 'طابور العصر فارغ حالياً.')}
                </p>
                {queueReceptions.length > 0 && queueDateFilterMode !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setQueueDateFilterMode('ALL')}
                    className="px-4 py-1.5 erp-pill-cta text-white rounded-full text-xs font-bold not-italic cursor-pointer"
                  >
                    {tr(lang, 'Tous les bons', 'جميع الوصولات')}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="p-3.5">{tr(lang, 'N° Ticket Réception', 'رقم وصل الاستلام')}</th>
                  <th className="p-3.5">{tr(lang, 'Producteur / Client', 'الفلاح / الحريف')}</th>
                  <th className="p-3.5">{tr(lang, 'Date Réception', 'تاريخ الاستلام')}</th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, "Poids Net d'Olives", 'الوزن الصافي للزيتون')}</th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Action Opérateur', 'إجراء المشغّل')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8">
                {filteredQueueReceptions.length > 0 ? (
                  filteredQueueReceptions.map((rec) => (
                    <tr key={rec.id} className="hover:bg-violet-400/[0.06] transition-colors">
                      <td className="p-3.5">
                        <span className="font-mono font-bold text-white block">
                          {rec.ticket_number}
                        </span>
                        {rec.vehicle_plate && (
                          <span className="text-[10px] text-violet-300/60 font-mono">
                            {rec.vehicle_plate}
                          </span>
                        )}
                      </td>

                      <td className="p-3.5">
                        <span className="font-bold text-violet-50 block">{rec.party_name}</span>
                        <span className="text-[11px] text-violet-300/65 font-mono">
                          {rec.party_code || 'CLI'}
                        </span>
                      </td>

                      <td className="p-3.5 text-violet-200/80 font-mono text-[11px]">
                        {formatDateSafe(rec.date, lang)}
                      </td>

                      <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'} tabular-nums`}>
                        <span className="font-mono font-black text-amber-200 text-base">
                          {formatNumberLocalized(Number(rec.net_weight_kg), lang)} {tr(lang, 'KG', 'كغ')}
                        </span>
                      </td>

                      <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                        {canCreate ? (
                          <button
                            type="button"
                            onClick={() => handleTriggerMalaxage(rec)}
                            className="px-3.5 py-1.5 erp-pill-cta text-white rounded-full font-bold text-xs inline-flex items-center gap-1.5 transition cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>{tr(lang, 'Malaxage', 'المعجن / العجن')}</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-violet-300/50 italic">
                            {tr(lang, 'Lecture seule', 'قراءة فقط')}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="p-12 text-center text-violet-300/55 italic space-y-2">
                      <div>
                        {queueReceptions.length > 0
                          ? tr(
                              lang,
                              "Aucun lot en file d'attente pour cette date.",
                              'لا توجد دفعات في طابور العصر لهذا التاريخ.'
                            )
                          : tr(
                              lang,
                              "La file d'attente de trituration est vide. Enregistrez de nouvelles réceptions d'olives pour alimenter la presse.",
                              'طابور العصر فارغ حالياً. قم بتسجيل وصولات استلام زيتون جديدة لتزويد خط العصر.'
                            )}
                      </div>
                      {queueReceptions.length > 0 && queueDateFilterMode !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => setQueueDateFilterMode('ALL')}
                          className="mt-2 px-4 py-1.5 erp-pill-cta text-white rounded-full text-xs font-bold not-italic cursor-pointer"
                        >
                          {tr(lang, 'Tous les bons', 'جميع الوصولات')}
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: EN COURS — MALAXEUR ASSIGNED -> SAISIE HUILE */}
      {activeTab === 'IN_PROGRESS' && (
        <div className="erp-glass-surface rounded-2xl overflow-hidden">
          <div className="p-4 bg-sky-500/10 border-b border-sky-400/20 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sky-200 text-sm">
                {tr(lang, 'Réception olive en cours', 'استلام زيتون قيد العصر')}
              </h3>
              <p className="text-xs text-sky-200/75">
                {tr(
                  lang,
                  'Lots affectés aux malaxeurs en cours de trituration. Cliquez sur « Saisie Huile » pour enregistrer la quantité d’huile obtenue.',
                  'الدفعات الموزعة على المعالف قيد العصر. اضغط على «إدخال الزيت» لتسجيل كمية الزيت المستخرجة.'
                )}
              </p>
            </div>
            <span className="font-mono text-xs font-bold px-2.5 py-1 bg-sky-500/20 text-sky-200 border border-sky-400/30 rounded-full">
              {tr(
                lang,
                '{count} lot(s) en cours',
                '{count} دفعة قيد العصر',
                { count: inProgressReceptions.length }
              )}
            </span>
          </div>

          {/* Smartphone In-Progress Cards (< md) */}
          <div className="md:hidden divide-y divide-violet-300/10">
            {inProgressReceptions.length > 0 ? (
              inProgressReceptions.map((rec) => {
                const activeAssigns = malaxeurAssignments.filter(
                  (a) => a.status === 'ACTIVE' && a.reception_id === rec.id
                );
                const linkedBatch = productionBatches.find(
                  (b) => b.reception_id === rec.id && !b.is_confirmed
                );
                const activeNums = normalizeMalaxeurNumbers(
                  activeAssigns.map((a) => a.malaxeur_number)
                );
                const malaxeurNums =
                  activeNums.length > 0
                    ? activeNums
                    : parseMalaxeurNumbersFromBatch(linkedBatch);
                const assignedAt =
                  activeAssigns[0]?.assigned_at ||
                  linkedBatch?.malaxeur_assigned_at ||
                  linkedBatch?.started_at ||
                  rec.updated_at ||
                  rec.date;
                const oilAlreadyEntered =
                  linkedBatch && Number(linkedBatch.oil_quantity_litres || 0) > 0;

                return (
                  <div key={rec.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-black text-xs text-white">{rec.ticket_number}</span>
                          {malaxeurNums.map((num) => (
                            <span
                              key={num}
                              className={`text-[10px] font-black px-2 py-0.5 rounded-full font-mono border ${
                                oilAlreadyEntered
                                  ? 'text-emerald-200 bg-emerald-500/15 border-emerald-400/35'
                                  : 'text-amber-200 bg-amber-500/15 border-amber-400/30'
                              }`}
                            >
                              {formatMalaxeurDisplay(num, configuredMalaxeurs, lang)}
                            </span>
                          ))}
                        </div>
                        <h4 className="font-extrabold text-sm text-white truncate mt-0.5">{rec.party_name}</h4>
                        <span className="text-[11px] font-mono text-violet-300/65 block">
                          {formatDateTimeSafe(assignedAt, lang)}
                        </span>
                      </div>
                      <div className="text-end shrink-0 tabular-nums">
                        <span className="font-mono font-black text-sm text-amber-200 block">
                          {formatNumberLocalized(Number(rec.net_weight_kg), lang)} {tr(lang, 'KG', 'كغ')}
                        </span>
                        {oilAlreadyEntered && linkedBatch && (
                          <span className="text-[11px] font-mono text-emerald-300 font-bold">
                            {Number(linkedBatch.oil_quantity_litres).toFixed(1)} {tr(lang, 'L', 'ل')}
                          </span>
                        )}
                      </div>
                    </div>

                    {(canCreate || canEdit) && (
                      <div className="flex items-center gap-2">
                        {onOpenMalaxage && (
                          <button
                            type="button"
                            onClick={() => handleTriggerMalaxage(rec)}
                            className="min-h-[42px] px-3 py-2 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 rounded-full font-bold text-xs flex items-center justify-center gap-1 cursor-pointer shrink-0"
                            title={tr(lang, 'Modifier les malaxeurs', 'تعديل المعالف')}
                          >
                            <Cog className="w-3.5 h-3.5" />
                            <span>{tr(lang, 'Malaxeurs', 'المعالف')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleTriggerOilEntry(rec, linkedBatch || null)}
                          className="flex-1 min-h-[42px] px-4 py-2 bg-sky-600/90 hover:bg-sky-500 text-white rounded-full font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Droplets className="w-3.5 h-3.5" />
                          <span>{tr(lang, 'Saisie Huile', 'إدخال الزيت')}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="p-8 text-center text-xs text-violet-300/60 italic">
                {tr(lang, 'Aucune réception en cours.', 'لا توجد دفعات قيد العصر حالياً.')}
              </div>
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="p-3.5">{tr(lang, 'N° Réception / Bon', 'رقم الوصل / البون')}</th>
                  <th className="p-3.5">{tr(lang, 'Client / Producteur', 'العميل / الفلاح')}</th>
                  <th className="p-3.5">{tr(lang, 'Malaxeur N°', 'رقم المعلف')}</th>
                  <th className="p-3.5">{tr(lang, 'Date / Heure début', 'تاريخ ووقت البدء')}</th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Olives Net', 'صافي الزيتون')}</th>
                  <th className="p-3.5 text-center">{t.status}</th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Action', 'الإجراء')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8">
                {inProgressReceptions.length > 0 ? (
                  inProgressReceptions.map((rec) => {
                    const activeAssigns = malaxeurAssignments.filter(
                      (a) => a.status === 'ACTIVE' && a.reception_id === rec.id
                    );
                    const linkedBatch = productionBatches.find(
                      (b) => b.reception_id === rec.id && !b.is_confirmed
                    );
                    const activeNums = normalizeMalaxeurNumbers(
                      activeAssigns.map((a) => a.malaxeur_number)
                    );
                    const malaxeurNums =
                      activeNums.length > 0
                        ? activeNums
                        : parseMalaxeurNumbersFromBatch(linkedBatch);
                    const assignedAt =
                      activeAssigns[0]?.assigned_at ||
                      linkedBatch?.malaxeur_assigned_at ||
                      linkedBatch?.started_at ||
                      rec.updated_at ||
                      rec.date;
                    const oilAlreadyEntered =
                      linkedBatch && Number(linkedBatch.oil_quantity_litres || 0) > 0;

                    return (
                      <tr key={rec.id} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="p-3.5">
                          <span className="font-mono font-bold text-white block">
                            {rec.ticket_number}
                          </span>
                          {linkedBatch && (
                            <span className="text-[10px] text-violet-300/65 font-mono">
                              {linkedBatch.ticket_number}
                            </span>
                          )}
                        </td>

                        <td className="p-3.5">
                          <span className="font-bold text-violet-50 block">{rec.party_name}</span>
                          <span className="text-[11px] text-violet-300/65 font-mono">
                            {rec.party_code || 'CLI'}
                          </span>
                        </td>

                        <td className="p-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {malaxeurNums.length > 0 ? (
                              malaxeurNums.map((num) => (
                                <span
                                  key={num}
                                  className={`inline-flex items-center gap-1 text-xs font-black px-2.5 py-1 rounded-full border font-mono ${
                                    oilAlreadyEntered
                                      ? 'text-emerald-200 bg-emerald-500/15 border-emerald-400/35'
                                      : 'text-amber-200 bg-amber-500/15 border-amber-400/30'
                                  }`}
                                >
                                  {formatMalaxeurDisplay(num, configuredMalaxeurs, lang)}
                                </span>
                              ))
                            ) : (
                              <span className="text-[11px] text-violet-300/50 italic">
                                {tr(lang, 'Non assigné', 'غير معيّن')}
                              </span>
                            )}
                            {(canCreate || canEdit) && onOpenMalaxage && (
                              <button
                                type="button"
                                onClick={() => handleTriggerMalaxage(rec)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white/[0.06] hover:bg-amber-500/20 border border-violet-300/20 hover:border-amber-400/35 text-[10px] font-bold text-violet-200 hover:text-amber-200 transition cursor-pointer"
                                title={tr(lang, 'Ajouter ou modifier les malaxeurs', 'إضافة أو تعديل المعالف')}
                              >
                                <Cog className="w-3 h-3" />
                                <span>{tr(lang, 'Modifier', 'تعديل')}</span>
                              </button>
                            )}
                          </div>
                        </td>

                        <td className="p-3.5 font-mono text-violet-200/80 text-[11px]">
                          {formatDateTimeSafe(assignedAt, lang)}
                        </td>

                        <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums`}>
                          <span className="font-black text-amber-200 text-base block">
                            {formatNumberLocalized(Number(rec.net_weight_kg), lang)} {tr(lang, 'KG', 'كغ')}
                          </span>
                          {oilAlreadyEntered && linkedBatch && (
                            <span className="text-[11px] text-emerald-300 font-bold">
                              {Number(linkedBatch.oil_quantity_kg).toFixed(1)} {tr(lang, 'KG', 'كغ')} ·{' '}
                              {Number(linkedBatch.oil_quantity_litres).toFixed(1)} {tr(lang, 'L', 'ل')}
                            </span>
                          )}
                        </td>

                        <td className="p-3.5 text-center">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-200 bg-sky-500/15 px-2.5 py-0.5 rounded-full border border-sky-400/25">
                            <Cog className="w-3 h-3" />
                            {tr(lang, 'En cours', 'قيد العصر')}
                          </span>
                        </td>

                        <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                          {canCreate || canEdit ? (
                            <button
                              type="button"
                              onClick={() => handleTriggerOilEntry(rec, linkedBatch || null)}
                              className="px-3.5 py-1.5 bg-sky-600/90 hover:bg-sky-500 text-white rounded-full font-bold text-xs inline-flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                            >
                              <Droplets className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Saisie Huile', 'إدخال الزيت')}</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="text-[11px] text-violet-300/50 italic">
                              {tr(lang, 'Lecture seule', 'قراءة فقط')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={7} className="p-12 text-center text-violet-300/55 italic">
                      {tr(
                        lang,
                        "Aucune réception d'olive en cours pour le moment. Cliquez sur « Malaxage » dans la file d'attente pour démarrer.",
                        'لا توجد دفعات زيتون قيد العصر حالياً. اضغط على «المعجن / العجن» من طابور العصر للبدء.'
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: HISTORIQUE DES TRITURATIONS — PREFIX SEARCH + CONFIRMATION */}
      {activeTab === 'COMPLETED' && (
        <div className="erp-glass-surface rounded-2xl overflow-hidden">
          {/* Part 3: Client Name Prefix Autocomplete + Optional Date Filter */}
          <div className="p-4 bg-[#251f3f]/70 border-b border-violet-300/12 space-y-3">
            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
              {/* Client Autocomplete Input */}
              <div className="relative flex-1">
                <Search
                  className={`w-4 h-4 text-violet-300/60 absolute top-1/2 -translate-y-1/2 ${
                    isRtl ? 'right-3.5' : 'left-3.5'
                  }`}
                />
                <input
                  type="text"
                  value={clientSearch}
                  onFocus={() => setAutocompleteOpen(true)}
                  onBlur={() => setTimeout(() => setAutocompleteOpen(false), 150)}
                  onChange={(e) => {
                    setClientSearch(e.target.value);
                    setAutocompleteOpen(true);
                  }}
                  placeholder={tr(
                    lang,
                    'Rechercher par nom client (préfixe, ex: Moh)...',
                    'ابحث باسم العميل (أحرف البداية، مثال: Moh)...'
                  )}
                  className={`w-full py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/45 focus:outline-none focus:ring-2 focus:ring-violet-500/40 ${
                    isRtl ? 'pr-10 pl-8' : 'pl-10 pr-8'
                  }`}
                />
                {clientSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setClientSearch('');
                      setAutocompleteOpen(false);
                    }}
                    className={`absolute top-1/2 -translate-y-1/2 text-violet-300/60 hover:text-white cursor-pointer ${
                      isRtl ? 'left-3' : 'right-3'
                    }`}
                    title={tr(lang, 'Effacer la recherche', 'مسح البحث')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {autocompleteOpen && suggestions.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-[#1a152d] border border-violet-300/25 rounded-xl shadow-2xl max-h-56 overflow-y-auto py-1">
                    {suggestions.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setClientSearch(name);
                          setAutocompleteOpen(false);
                        }}
                        className={`w-full px-3.5 py-2 text-xs text-violet-100 hover:bg-violet-500/25 flex items-center justify-between cursor-pointer ${
                          isRtl ? 'text-right' : 'text-left'
                        }`}
                      >
                        <span className="font-semibold">{name}</span>
                        <span className="text-[10px] text-violet-300/60">
                          {tr(lang, 'Sélectionner', 'تحديد')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Date Filter */}
              <div className="relative flex items-center gap-2">
                <div className="relative">
                  <Calendar
                    className={`w-4 h-4 text-violet-300/60 absolute top-1/2 -translate-y-1/2 pointer-events-none ${
                      isRtl ? 'right-3' : 'left-3'
                    }`}
                  />
                  <input
                    type="date"
                    value={dateFilter}
                    onChange={(e) => setDateFilter(e.target.value)}
                    aria-label={tr(lang, 'Filtrer par date', 'تصفية حسب التاريخ')}
                    className={`py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-violet-500/40 ${
                      isRtl ? 'pr-9 pl-3' : 'pl-9 pr-3'
                    }`}
                  />
                </div>

                {hasActiveHistoryFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setClientSearch('');
                      setDateFilter('');
                      setAutocompleteOpen(false);
                    }}
                    className="px-3 py-2 bg-white/[0.08] hover:bg-white/[0.15] border border-violet-300/20 text-violet-100 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'Effacer filtres', 'مسح التصفية')}</span>
                  </button>
                )}
              </div>
            </div>

            {historyError && (
              <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-100 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
                <span>{historyError}</span>
              </div>
            )}
          </div>

          {isLoadingHistory ? (
            <div className="p-12 flex flex-col items-center justify-center gap-2 text-violet-300/75 text-xs">
              <RefreshCw className="w-5 h-5 animate-spin text-violet-300" />
              <span>{tr(lang, 'Chargement de l’historique...', 'جاري تحميل سجل العصر...')}</span>
            </div>
          ) : (
            <>
              {/* Smartphone Completed Batches Cards (< md) */}
              <div className="md:hidden divide-y divide-violet-300/10">
                {filteredHistoryBatches.length > 0 ? (
                  filteredHistoryBatches.map((b, idx) => {
                    const batchConfirmed = isBatchConfirmed(b);
                    const prevConfirmed = idx > 0 ? isBatchConfirmed(filteredHistoryBatches[idx - 1]) : false;
                    const showUnconfirmedHeader = idx === 0 && !batchConfirmed;
                    const showConfirmedHeader = batchConfirmed && (idx === 0 || !prevConfirmed);

                    const isAwaitingPrompt = confirmPromptBatchId === b.id;
                    const isCurrentlyConfirming = confirmingId === b.id;
                    const canEnterOil =
                      (canCreate || canEdit) &&
                      !batchConfirmed &&
                      b.oil_destination !== 'STOCKAGE_CUVE';
                    const linkedRec = receptionsLookup.find((r) => r.id === b.reception_id);
                    const isReceptionPaid = linkedRec
                      ? linkedRec.payment_status === 'PAYE' &&
                        Number(linkedRec.remaining_amount_tnd ?? 0) <= 0.001
                      : Boolean(b.milling_fee_paid);

                    return (
                      <React.Fragment key={b.id}>
                        {showUnconfirmedHeader && (
                          <div className="px-3.5 py-2 bg-sky-500/10 border-b border-sky-400/20 flex items-center justify-between text-[11px] font-bold text-sky-200">
                            <span className="inline-flex items-center gap-1.5">
                              <Cog className="w-3.5 h-3.5" />
                              {tr(lang, 'Non confirmés (En haut)', 'غير مؤكدة (في الأعلى)')}
                            </span>
                            <span className="font-mono">{unconfirmedHistoryCount}</span>
                          </div>
                        )}
                        {showConfirmedHeader && (
                          <div className="px-3.5 py-2 bg-emerald-500/10 border-b border-emerald-400/20 flex items-center justify-between text-[11px] font-bold text-emerald-200">
                            <span className="inline-flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5" />
                              {tr(lang, 'Confirmés (En bas)', 'مؤكدة (في الأسفل)')}
                            </span>
                            <span className="font-mono">{confirmedHistoryCount}</span>
                          </div>
                        )}
                        <div className="p-3.5 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-black text-xs text-white">{b.ticket_number}</span>
                              <span className="text-[11px] font-mono text-violet-300/65">
                                · {formatDateSafe(b.started_at, lang)}
                              </span>
                            </div>
                            <h4 className="font-extrabold text-sm text-white truncate mt-0.5">{b.party_name}</h4>
                            <span className="text-[11px] text-violet-300/65 font-mono block">
                              {b.reception_ticket}
                              {(() => {
                                const nums = parseMalaxeurNumbersFromBatch(b);
                                return nums.length > 0 ? ` · M°${nums.join(', ')}` : '';
                              })()}
                            </span>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            {batchConfirmed ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-200 bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-400/25">
                                <Lock className="w-3 h-3" />
                                {tr(lang, 'Confirmé', 'مؤكد')}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-200 bg-sky-500/15 px-2 py-0.5 rounded-full border border-sky-400/25">
                                <Cog className="w-3 h-3" />
                                {tr(lang, 'En cours', 'قيد العصر')}
                              </span>
                            )}
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                isReceptionPaid
                                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-400/25'
                                  : 'bg-rose-500/15 text-rose-200 border-rose-400/30'
                              }`}
                            >
                              {isReceptionPaid ? tr(lang, 'Payée', 'خالص') : tr(lang, 'Impayée', 'غير خالص')}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#130f21]/75 border border-violet-300/10 p-2.5 text-center tabular-nums">
                          <div>
                            <span className="text-[10px] text-violet-300/65 block">{tr(lang, 'Olives', 'الزيتون')}</span>
                            <span className="font-mono font-bold text-xs text-violet-100">
                              {formatNumberLocalized(Number(b.olives_net_kg), lang)} {tr(lang, 'kg', 'كغ')}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] text-violet-300/65 block">{tr(lang, 'Huile', 'الزيت')}</span>
                            <span className="font-mono font-black text-xs text-amber-200">
                              {Number(b.oil_quantity_litres).toFixed(1)} {tr(lang, 'L', 'ل')}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] text-violet-300/65 block">{tr(lang, 'Rend.', 'المردود')}</span>
                            <span className="font-mono font-black text-xs text-emerald-300">
                              {Number(b.yield_percentage).toFixed(1)}%
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {canEnterOil && onEditBatchOil && (
                            <button
                              type="button"
                              onClick={() => onEditBatchOil(b)}
                              className="min-h-[38px] px-3 py-1.5 bg-amber-500/20 text-amber-200 border border-amber-400/30 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Droplets className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Saisie Huile', 'إدخال الزيت')}</span>
                            </button>
                          )}
                          {!batchConfirmed && canConfirm && !isAwaitingPrompt && (
                            <button
                              type="button"
                              disabled={isCurrentlyConfirming}
                              onClick={() => handleRequestConfirmPrompt(b)}
                              className="min-h-[38px] px-3 py-1.5 bg-emerald-600/90 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>{t.confirm}</span>
                            </button>
                          )}
                          {!batchConfirmed && canConfirm && isAwaitingPrompt && (
                            <div className="inline-flex items-center gap-1 bg-amber-500/15 border border-amber-400/30 rounded-xl p-1">
                              <button
                                type="button"
                                disabled={isCurrentlyConfirming}
                                onClick={() => handleConfirmClick(b)}
                                className="min-h-[34px] px-3 bg-emerald-600 text-white rounded-lg text-xs font-bold cursor-pointer"
                              >
                                {tr(lang, 'Valider', 'تثبيت')}
                              </button>
                              <button
                                type="button"
                                disabled={isCurrentlyConfirming}
                                onClick={() => setConfirmPromptBatchId(null)}
                                className="min-h-[34px] px-2 text-violet-200 text-xs font-semibold cursor-pointer"
                              >
                                {t.cancel}
                              </button>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => onPrintBatch(b)}
                            className="min-h-[38px] px-3 py-1.5 bg-white/[0.05] text-violet-100 border border-violet-300/15 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5 text-violet-300" />
                            <span>A4</span>
                          </button>
                          {onPrintBatchTicket && (
                            <button
                              type="button"
                              onClick={() => onPrintBatchTicket(b)}
                              className="min-h-[38px] px-3 py-1.5 bg-violet-500/15 text-violet-200 border border-violet-400/30 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                      </React.Fragment>
                    );
                  })
                ) : (
                  <div className="p-8 text-center text-xs text-violet-300/60 italic space-y-2">
                    <p>
                      {hasActiveHistoryFilters
                        ? tr(lang, 'Aucun lot trouvé.', 'لا توجد نتائج مطابقة للبحث.')
                        : tr(lang, 'Aucune trituration enregistrée.', 'لم يتم تسجيل أي عملية عصر بعد.')}
                    </p>
                  </div>
                )}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
                <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="p-3.5">{tr(lang, 'Bon Trituration', 'وصل العصر')}</th>
                    <th className="p-3.5">{tr(lang, 'Producteur / Client', 'الفلاح / العميل')}</th>
                    <th className="p-3.5">{tr(lang, 'Malaxeur N°', 'المعلف')}</th>
                    <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Olives Net', 'صافي الزيتون')}</th>
                    <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Quantité Saisie', 'الكمية المدخلة')}</th>
                    <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Huile (KG / L)', 'الزيت (كغ / لتر)')}</th>
                    <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Rendement', 'الاستخراج')}</th>
                    <th className="p-3.5">{t.status}</th>
                    <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>{t.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-300/8">
                  {filteredHistoryBatches.length > 0 ? (
                    filteredHistoryBatches.map((b, idx) => {
                      const batchConfirmed = isBatchConfirmed(b);
                      const prevConfirmed = idx > 0 ? isBatchConfirmed(filteredHistoryBatches[idx - 1]) : false;
                      const showUnconfirmedHeader = idx === 0 && !batchConfirmed;
                      const showConfirmedHeader = batchConfirmed && (idx === 0 || !prevConfirmed);

                      const isAwaitingPrompt = confirmPromptBatchId === b.id;
                      const isCurrentlyConfirming = confirmingId === b.id;
                      const enteredQty =
                        b.oil_quantity_entered ||
                        (b.oil_input_unit === 'L' ? b.oil_quantity_litres : b.oil_quantity_kg);
                      const enteredUnit =
                        b.oil_input_unit === 'L' ? tr(lang, 'L', 'ل') : tr(lang, 'KG', 'كغ');
                      const canEnterOil =
                        (canCreate || canEdit) &&
                        !batchConfirmed &&
                        b.oil_destination !== 'STOCKAGE_CUVE';
                      const linkedRec = receptionsLookup.find((r) => r.id === b.reception_id);
                      const isReceptionPaid = linkedRec
                        ? linkedRec.payment_status === 'PAYE' &&
                          Number(linkedRec.remaining_amount_tnd ?? 0) <= 0.001
                        : Boolean(b.milling_fee_paid);

                      return (
                        <React.Fragment key={b.id}>
                          {showUnconfirmedHeader && (
                            <tr className="bg-sky-500/10 border-y border-sky-400/20">
                              <td colSpan={9} className="px-3.5 py-2 text-[11px] font-bold text-sky-200">
                                <span className="inline-flex items-center gap-1.5">
                                  <Cog className="w-3.5 h-3.5" />
                                  {tr(
                                    lang,
                                    'Non confirmés — En haut ({count})',
                                    'غير مؤكدة — في الأعلى ({count})',
                                    { count: unconfirmedHistoryCount }
                                  )}
                                </span>
                              </td>
                            </tr>
                          )}
                          {showConfirmedHeader && (
                            <tr className="bg-emerald-500/10 border-y border-emerald-400/20">
                              <td colSpan={9} className="px-3.5 py-2 text-[11px] font-bold text-emerald-200">
                                <span className="inline-flex items-center gap-1.5">
                                  <Lock className="w-3.5 h-3.5" />
                                  {tr(
                                    lang,
                                    'Confirmés & Verrouillés — En bas ({count})',
                                    'مؤكدة ومقفلة — في الأسفل ({count})',
                                    { count: confirmedHistoryCount }
                                  )}
                                </span>
                              </td>
                            </tr>
                          )}
                        <tr className="hover:bg-violet-400/[0.06] transition-colors">
                          <td className="p-3.5">
                            <span className="font-mono font-bold text-white block">
                              {b.ticket_number}
                            </span>
                            <span className="text-[10px] text-violet-300/60">
                              {formatDateSafe(b.started_at, lang)}
                            </span>
                          </td>

                          <td className="p-3.5">
                            <span className="font-bold text-violet-50 block">{b.party_name}</span>
                            <span className="text-[10px] text-violet-300/65">
                              {tr(lang, 'Réf:', 'مرجع:')} {b.reception_ticket}
                            </span>
                          </td>

                          <td className="p-3.5">
                            {(() => {
                              const nums = parseMalaxeurNumbersFromBatch(b);
                              if (nums.length === 0) {
                                return <span className="text-violet-300/50 text-[11px]">-</span>;
                              }
                              return (
                                <div className="flex flex-wrap gap-1">
                                  {nums.length === 1 ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/25 text-amber-200 font-mono font-bold text-[11px]">
                                      {formatMalaxeurDisplay(nums[0], configuredMalaxeurs, lang)}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/25 text-amber-200 font-mono font-bold text-[11px]">
                                      {formatMalaxeursDisplay(nums, configuredMalaxeurs, lang)}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums text-violet-100`}>
                            {formatNumberLocalized(Number(b.olives_net_kg), lang)} {tr(lang, 'KG', 'كغ')}
                          </td>

                          <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'} tabular-nums`}>
                            {Number(enteredQty) > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/25 text-amber-200 font-mono font-black text-xs">
                                {formatNumberLocalized(Number(enteredQty), lang, {
                                  maximumFractionDigits: 2,
                                })}{' '}
                                {enteredUnit}
                              </span>
                            ) : (
                              <span className="text-[11px] text-violet-300/50 italic">-</span>
                            )}
                          </td>

                          <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums`}>
                            <span className="font-bold text-white block">
                              {formatNumberLocalized(Number(b.oil_quantity_kg), lang, {
                                maximumFractionDigits: 2,
                              })}{' '}
                              {tr(lang, 'KG', 'كغ')}
                            </span>
                            <span className="text-[11px] font-black text-amber-200">
                              {formatNumberLocalized(Number(b.oil_quantity_litres), lang, {
                                maximumFractionDigits: 2,
                              })}{' '}
                              {tr(lang, 'L', 'ل')}
                            </span>
                          </td>

                          <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums`}>
                            <span className="font-black text-emerald-300 text-sm block">
                              {Number(b.yield_percentage).toFixed(2)} %
                            </span>
                            <span className="text-[10px] text-violet-200/80">
                              {Number(b.yield_litres_per_100kg).toFixed(2)} {tr(lang, 'L/100kg', 'ل/100كغ')}
                            </span>
                          </td>

                          <td className="p-3.5 space-y-1">
                            {batchConfirmed ? (
                              <div>
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-200 bg-emerald-500/15 px-2 py-0.5 rounded-md border border-emerald-400/25">
                                  <Lock className="w-3 h-3 text-emerald-300" />
                                  {tr(lang, 'Confirmé', 'مؤكد ومقفل')}
                                </span>
                                {b.confirmed_by && (
                                  <span className="block text-[10px] text-violet-300/60 mt-0.5">
                                    {tr(lang, 'Par {name}', 'من طرف {name}', {
                                      name: b.confirmed_by,
                                    })}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-200 bg-sky-500/15 px-2 py-0.5 rounded-md border border-sky-400/25">
                                <Cog className="w-3 h-3" />
                                {tr(lang, 'En cours', 'قيد العصر')}
                              </span>
                            )}
                            <div>
                              <span
                                className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                  isReceptionPaid
                                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-400/25'
                                    : 'bg-rose-500/15 text-rose-200 border-rose-400/30'
                                }`}
                              >
                                {isReceptionPaid
                                  ? tr(lang, 'Réception Payée', 'الاستلام خالص')
                                  : tr(lang, 'Réception Impayée', 'الاستلام غير خالص')}
                              </span>
                            </div>
                          </td>

                          <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                            <div className={`inline-flex items-center ${isRtl ? 'justify-start' : 'justify-end'} gap-1.5 flex-wrap`}>
                              {canEnterOil && onEditBatchOil && (
                                <button
                                  type="button"
                                  onClick={() => onEditBatchOil(b)}
                                  className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/30 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Droplets className="w-3.5 h-3.5" />
                                  <span>{tr(lang, 'Saisie Huile', 'إدخال الزيت')}</span>
                                </button>
                              )}

                              {!batchConfirmed && canConfirm && !isAwaitingPrompt && (
                                <button
                                  type="button"
                                  disabled={isCurrentlyConfirming}
                                  onClick={() => handleRequestConfirmPrompt(b)}
                                  className="px-2.5 py-1 bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>{t.confirm}</span>
                                </button>
                              )}

                              {!batchConfirmed && canConfirm && isAwaitingPrompt && (
                                <div className="inline-flex items-center gap-1 bg-amber-500/15 border border-amber-400/30 rounded-lg px-2 py-1">
                                  <button
                                    type="button"
                                    disabled={isCurrentlyConfirming}
                                    onClick={() => handleConfirmClick(b)}
                                    className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {isCurrentlyConfirming ? (
                                      <RefreshCw className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <CheckCircle className="w-3 h-3" />
                                    )}
                                    <span>{tr(lang, 'Valider', 'تثبيت')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isCurrentlyConfirming}
                                    onClick={() => setConfirmPromptBatchId(null)}
                                    className="px-1.5 py-0.5 text-violet-200/75 hover:text-white text-[10px] font-semibold cursor-pointer"
                                  >
                                    {t.cancel}
                                  </button>
                                </div>
                              )}

                              <button
                                type="button"
                                onClick={() => onPrintBatch(b)}
                                className="px-2 py-1 bg-white/[0.05] hover:bg-white/[0.12] text-violet-100 border border-violet-300/15 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                title={tr(lang, 'Imprimer le bon de trituration (A4)', 'طباعة وصل العصر (A4)')}
                              >
                                <Printer className="w-3.5 h-3.5 text-violet-300" />
                                <span>A4</span>
                              </button>

                              {onPrintBatchTicket && (
                                <button
                                  type="button"
                                  onClick={() => onPrintBatchTicket(b)}
                                  className="px-2 py-1 bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-400/30 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title={tr(lang, 'Imprimer Ticket', 'طباعة تذكرة')}
                                >
                                  <Receipt className="w-3.5 h-3.5 text-violet-300" />
                                  <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        </React.Fragment>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={9} className="p-10 text-center text-violet-300/60 italic space-y-2">
                        <div>
                          {hasActiveHistoryFilters
                            ? tr(
                                lang,
                                'Aucun lot trouvé pour les critères de recherche sélectionnés.',
                                'لا توجد نتائج مطابقة لبحث الحريف أو التاريخ المحدد.'
                              )
                            : tr(
                                lang,
                                'Aucune trituration enregistrée pour le moment.',
                                'لم يتم تسجيل أي عملية عصر بعد.'
                              )}
                        </div>
                        {hasActiveHistoryFilters && (
                          <button
                            type="button"
                            onClick={() => {
                              setClientSearch('');
                              setDateFilter('');
                            }}
                            className="mt-2 px-3 py-1 bg-white/[0.08] hover:bg-white/[0.15] text-violet-100 rounded-full text-[11px] font-bold cursor-pointer"
                          >
                            {tr(lang, 'Réinitialiser la recherche', 'إعادة ضبط البحث')}
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
