import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Cog,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  AlertCircle,
  Settings as SettingsIcon,
  Check,
} from 'lucide-react';
import {
  AssignMalaxeurResult,
  MalaxeurAssignment,
  MalaxeurConflictDetail,
  OliveReception,
} from '../../types/production';
import { MalaxeurConfigItem } from '../../types/stock';
import { Language, tr, isRtlLang, formatNumberLocalized } from '../../lib/i18n';
import {
  DEFAULT_MALAXEURS,
  findActiveMalaxeurConflicts,
  getMalaxeurConflictMessage,
  getMultiMalaxeurConflictMessage,
  normalizeMalaxeurNumbers,
} from '../../lib/triturationWorkflow';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface MalaxageModalProps {
  reception: OliveReception;
  activeAssignments: MalaxeurAssignment[];
  configuredMalaxeurs?: MalaxeurConfigItem[];
  lang: Language;
  onClose: () => void;
  onOpenSettingsMalaxeurs?: () => void;
  onAssignMalaxeur: (params: {
    receptionId: string;
    malaxeurNumber?: number;
    malaxeurNumbers: number[];
    releaseExisting: boolean;
    notes?: string;
  }) => Promise<AssignMalaxeurResult>;
  onAssignedSuccess?: () => void;
}

export const MalaxageModal: React.FC<MalaxageModalProps> = ({
  reception,
  activeAssignments,
  configuredMalaxeurs,
  lang,
  onClose,
  onOpenSettingsMalaxeurs,
  onAssignMalaxeur,
  onAssignedSuccess,
}) => {
  const isRtl = isRtlLang(lang);
  const [notes, setNotes] = useState<string>('');
  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [conflictPrompt, setConflictPrompt] = useState<{
    selectedNumbers: number[];
    conflicts: MalaxeurConflictDetail[];
  } | null>(null);
  const submitLockRef = useRef<boolean>(false);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const malaxeurs = useMemo(
    () =>
      (Array.isArray(configuredMalaxeurs) ? configuredMalaxeurs : DEFAULT_MALAXEURS)
        .slice()
        .sort((a, b) => a.number - b.number),
    [configuredMalaxeurs]
  );

  // Pre-select any malaxeurs already actively assigned to this reception
  useEffect(() => {
    const initialActive = normalizeMalaxeurNumbers(
      (activeAssignments || [])
        .filter((a) => a.status === 'ACTIVE' && a.reception_id === reception.id)
        .map((a) => a.malaxeur_number)
    );
    setSelectedNumbers(initialActive);
    setNotes('');
    setErrorMsg(null);
    setConflictPrompt(null);
    submitLockRef.current = false;
  }, [reception.id]);

  const activeByNumber = new Map<number, MalaxeurAssignment>();
  for (const a of activeAssignments || []) {
    if (a.status === 'ACTIVE') {
      activeByNumber.set(Number(a.malaxeur_number), a);
    }
  }

  const configuredNumbersSet = new Set(malaxeurs.map((m) => Number(m.number)));
  const extraOccupied = [...(activeAssignments || [])]
    .filter((a) => a.status === 'ACTIVE' && !configuredNumbersSet.has(Number(a.malaxeur_number)))
    .sort((a, b) => a.malaxeur_number - b.malaxeur_number);

  const getCustomName = (num: number): string | undefined => {
    const item = malaxeurs.find((m) => Number(m.number) === Number(num));
    if (!item) return undefined;
    const trimmed = item.name.trim();
    if (!trimmed || trimmed.toLowerCase() === `malaxeur ${num}`.toLowerCase()) {
      return undefined;
    }
    return trimmed;
  };

  const selectedSet = new Set(selectedNumbers);

  const handleSelectMalaxeurBox = (malaxeurNumber: number) => {
    if (submitLockRef.current || isSubmitting) return;
    setErrorMsg(null);
    setSelectedNumbers((prev) => {
      if (prev.includes(malaxeurNumber)) {
        return prev.filter((n) => n !== malaxeurNumber);
      }
      return [...prev, malaxeurNumber].sort((a, b) => a - b);
    });
  };

  const executeAssignment = async (numsToAssign: number[], releaseExisting: boolean) => {
    if (submitLockRef.current) return;
    const cleanNumbers = normalizeMalaxeurNumbers(numsToAssign);
    if (cleanNumbers.length === 0) {
      setErrorMsg(
        tr(
          lang,
          'Veuillez sélectionner au moins un malaxeur avant de confirmer.',
          'يرجى اختيار معلف واحد على الأقل قبل التأكيد.'
        )
      );
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const result = await onAssignMalaxeur({
        receptionId: reception.id,
        malaxeurNumber: cleanNumbers[0],
        malaxeurNumbers: cleanNumbers,
        releaseExisting,
        notes: notes.trim() || undefined,
      });

      if (result.conflict) {
        const rpcConflicts: MalaxeurConflictDetail[] =
          Array.isArray(result.conflicts) && result.conflicts.length > 0
            ? result.conflicts
            : result.malaxeur_number != null
              ? [
                  {
                    malaxeur_number: result.malaxeur_number,
                    existing_assignment: result.existing_assignment,
                    existing_party_name:
                      result.existing_party_name ||
                      result.existing_assignment?.party_name ||
                      tr(lang, 'Client', 'حريف'),
                    existing_reception_ticket:
                      result.existing_reception_ticket ||
                      result.existing_assignment?.reception_ticket ||
                      '',
                  },
                ]
              : [];

        setConflictPrompt({
          selectedNumbers: cleanNumbers,
          conflicts: rpcConflicts,
        });
        return;
      }

      onAssignedSuccess?.();
      onClose();
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          tr(
            lang,
            "Erreur lors de l'affectation des malaxeurs.",
            'تعذّر تعيين المعالف، يرجى المحاولة مجدداً.'
          )
      );
      setConflictPrompt(null);
    } finally {
      setIsSubmitting(false);
      submitLockRef.current = false;
    }
  };

  const handleConfirmSelection = async () => {
    if (submitLockRef.current || isSubmitting) return;
    setErrorMsg(null);

    const cleanNumbers = normalizeMalaxeurNumbers(selectedNumbers);
    if (cleanNumbers.length === 0) {
      setErrorMsg(
        tr(
          lang,
          'Veuillez sélectionner au moins un malaxeur avant de confirmer.',
          'يرجى اختيار معلف واحد على الأقل قبل التأكيد.'
        )
      );
      return;
    }

    const localConflicts = findActiveMalaxeurConflicts(
      activeAssignments,
      cleanNumbers,
      reception.id
    );
    if (localConflicts.length > 0) {
      setConflictPrompt({
        selectedNumbers: cleanNumbers,
        conflicts: localConflicts.map((c) => ({
          malaxeur_number: Number(c.malaxeur_number),
          existing_assignment: c,
          existing_party_name: c.party_name,
          existing_reception_ticket: c.reception_ticket,
        })),
      });
      return;
    }

    await executeAssignment(cleanNumbers, false);
  };

  const handleDeclineConflict = () => {
    setConflictPrompt(null);
    setErrorMsg(
      tr(
        lang,
        'Un ou plusieurs malaxeurs restent occupés par un autre client. Décochez-les ou choisissez d’autres malaxeurs disponibles.',
        'معلف أو أكثر لا يزال مستعملاً من طرف عميل آخر. قم بإلغاء تحديده أو اختر معالف أخرى متاحة.'
      )
    );
  };

  const selectedOccupiedConflicts = findActiveMalaxeurConflicts(
    activeAssignments,
    selectedNumbers,
    reception.id
  );

  return (
    <ModalPortal>
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-xl w-full overflow-hidden flex flex-col max-h-[92dvh] erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#1c1730]/95 shrink-0">
          <span className="w-10 h-1 rounded-full bg-white/25" />
        </div>
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#1c1730]/95 text-white border-b border-violet-300/12 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0">
              <Cog className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-extrabold text-sm sm:text-base truncate">
                {tr(
                  lang,
                  'Malaxage — Sélectionner les Malaxeurs',
                  'توجيه العجينة — اختيار المعالف'
                )}
              </h2>
              <p className="text-[11px] text-violet-300/75 font-mono truncate">
                {reception.ticket_number} ·{' '}
                {formatNumberLocalized(Number(reception.net_weight_kg), lang)}{' '}
                {tr(lang, 'KG', 'كغ')}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="w-9 h-9 shrink-0 flex items-center justify-center hover:bg-white/10 rounded-xl text-violet-300/70 hover:text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1 space-y-4">
          {/* Client + Reception Card */}
          <div className="grid grid-cols-2 gap-3 p-3.5 rounded-2xl bg-[#141022]/80 border border-violet-300/15 text-xs">
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-violet-300/65 font-bold">
                {tr(lang, 'Client / Producteur', 'العميل / الفلاح')}
              </span>
              <span className="font-extrabold text-white text-sm block mt-0.5 truncate">
                {reception.party_name}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-violet-300/65 font-bold">
                {tr(lang, 'N° Réception / Bon', 'رقم الوصل / البون')}
              </span>
              <span className="font-mono font-bold text-amber-200 text-sm block mt-0.5">
                {reception.ticket_number}
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-100 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Conflict Confirmation View */}
          {conflictPrompt ? (
            <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-400/35 space-y-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="text-xs font-extrabold text-amber-200 uppercase tracking-wider">
                    {conflictPrompt.conflicts.length === 1
                      ? tr(
                          lang,
                          'Malaxeur N° {num} actuellement occupé',
                          'المعلف رقم {num} مشغول حالياً',
                          { num: conflictPrompt.conflicts[0].malaxeur_number }
                        )
                      : tr(
                          lang,
                          '{count} malaxeurs actuellement occupés',
                          '{count} معالف مشغولة حالياً',
                          { count: conflictPrompt.conflicts.length }
                        )}
                  </div>
                  <p className="text-sm font-bold text-white leading-relaxed">
                    {conflictPrompt.conflicts.length === 1
                      ? getMalaxeurConflictMessage(
                          conflictPrompt.conflicts[0].existing_party_name || '',
                          lang
                        )
                      : getMultiMalaxeurConflictMessage(conflictPrompt.conflicts.length, lang)}
                  </p>

                  <div className="space-y-1.5 pt-1">
                    {conflictPrompt.conflicts.map((c) => {
                      const custom = getCustomName(c.malaxeur_number);
                      return (
                        <div
                          key={c.malaxeur_number}
                          className="px-3 py-2 rounded-xl bg-[#141022]/75 border border-amber-400/25 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-mono font-black text-amber-200">
                            {tr(lang, 'Malaxeur N° {num}', 'المعلف رقم {num}', {
                              num: c.malaxeur_number,
                            })}
                            {custom ? ` · ${custom}` : ''}
                          </span>
                          <span className="text-white font-semibold truncate">
                            {c.existing_party_name || tr(lang, 'Client', 'حريف')}
                            {c.existing_reception_ticket
                              ? ` (${c.existing_reception_ticket})`
                              : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-2 border-t border-amber-400/20">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleDeclineConflict}
                  className="px-4 py-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-violet-300/25 text-xs font-bold text-white cursor-pointer disabled:opacity-50 min-h-[42px]"
                >
                  {tr(lang, 'Non (Modifier la sélection)', 'لا (تعديل الاختيار)')}
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => executeAssignment(conflictPrompt.selectedNumbers, true)}
                  className="px-4 py-2.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 min-h-[42px]"
                >
                  {isSubmitting ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>{tr(lang, 'Oui (La pâte est sortie) · Confirmer', 'نعم (خرجت العجينة) · تأكيد')}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-violet-100">
                  {tr(
                    lang,
                    'Sélectionnez un ou plusieurs malaxeurs puis cliquez sur Confirmer *',
                    'اختر معلفاً أو أكثر ثم اضغط على تأكيد *'
                  )}
                </label>
                {onOpenSettingsMalaxeurs && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      onClose();
                      onOpenSettingsMalaxeurs();
                    }}
                    className="text-[11px] font-semibold text-amber-200 hover:text-amber-100 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <SettingsIcon className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'Gérer', 'إدارة')}</span>
                  </button>
                )}
              </div>

              {malaxeurs.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {malaxeurs.map((item) => {
                    const num = Number(item.number);
                    const activeAssign = activeByNumber.get(num);
                    const isOccupiedByOther =
                      Boolean(activeAssign) && activeAssign?.reception_id !== reception.id;
                    const isAssignedToCurrent =
                      Boolean(activeAssign) && activeAssign?.reception_id === reception.id;
                    const isSelected = selectedSet.has(num);

                    return (
                      <button
                        key={num}
                        type="button"
                        aria-pressed={isSelected}
                        disabled={isSubmitting}
                        onClick={() => handleSelectMalaxeurBox(num)}
                        className={`group relative min-h-[104px] p-3.5 rounded-2xl border text-start flex flex-col justify-between gap-2 transition-all cursor-pointer disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                          isSelected
                            ? isOccupiedByOther
                              ? 'bg-amber-500/25 border-amber-300 ring-2 ring-amber-400/50 shadow-lg shadow-amber-950/30'
                              : 'bg-emerald-500/30 border-emerald-300 ring-2 ring-emerald-400/60 shadow-lg shadow-emerald-950/35'
                            : isOccupiedByOther
                              ? 'bg-amber-500/12 hover:bg-amber-500/20 border-amber-400/40'
                              : isAssignedToCurrent
                                ? 'bg-emerald-500/18 hover:bg-emerald-500/26 border-emerald-400/55'
                                : 'bg-emerald-500/12 hover:bg-emerald-500/22 border-emerald-400/45 hover:border-emerald-300/75 shadow-sm shadow-emerald-950/20'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5 w-full">
                          <span
                            className={`font-mono tabular-nums text-2xl font-black leading-none ${
                              isOccupiedByOther ? 'text-amber-100' : 'text-emerald-50'
                            }`}
                          >
                            {num}
                          </span>

                          <div className="flex flex-col items-end gap-1">
                            {isSelected ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                  isOccupiedByOther
                                    ? 'bg-amber-400 text-black'
                                    : 'bg-emerald-400 text-black'
                                }`}
                              >
                                <Check className="w-3 h-3 stroke-[3]" />
                                <span>{tr(lang, 'Choisi', 'مختار')}</span>
                              </span>
                            ) : isOccupiedByOther ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/35 text-[10px] font-bold text-amber-200">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>{tr(lang, 'Occupé', 'مشغول')}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-[10px] font-bold text-emerald-200">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
                                <span>
                                  {isAssignedToCurrent
                                    ? tr(lang, 'Actuel', 'الحالي')
                                    : tr(lang, 'Libre', 'متاح')}
                                </span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="space-y-0.5 w-full min-w-0">
                          <div
                            className={`text-xs font-extrabold truncate ${
                              isOccupiedByOther ? 'text-amber-200' : 'text-emerald-200'
                            }`}
                          >
                            {item.name}
                          </div>
                          {isOccupiedByOther && activeAssign && (
                            <div className="text-[11px] font-semibold text-white/85 truncate">
                              {activeAssign.party_name}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-6 rounded-2xl bg-[#141022]/85 border border-dashed border-violet-300/25 text-center space-y-3">
                  <p className="text-xs text-violet-200/80">
                    {tr(
                      lang,
                      'Aucun malaxeur configuré. Veuillez ajouter vos malaxeurs dans Paramètres > Malaxeurs.',
                      'لا توجد معالف مهيأة. يرجى إضافة المعالف في الإعدادات > المعالف.'
                    )}
                  </p>
                  {onOpenSettingsMalaxeurs && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSettingsMalaxeurs();
                      }}
                      className="px-4 py-2 erp-pill-cta text-white rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <SettingsIcon className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'Configurer dans Paramètres', 'إعداد المعالف')}</span>
                    </button>
                  )}
                </div>
              )}

              {extraOccupied.length > 0 && (
                <div className="p-3 rounded-xl bg-white/[0.04] border border-violet-300/12 space-y-1.5">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-violet-300/70">
                    {tr(lang, 'Autres malaxeurs actuellement occupés :', 'معالف أخرى مستعملة حالياً:')}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {extraOccupied.map((a) => {
                      const num = Number(a.malaxeur_number);
                      const isSelected = selectedSet.has(num);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => handleSelectMalaxeurBox(num)}
                          className={`text-[11px] px-2.5 py-1 rounded-lg border font-semibold cursor-pointer inline-flex items-center gap-1 ${
                            isSelected
                              ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                              : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/25 text-amber-200'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3" />}
                          <span>
                            N° {num} · {a.party_name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Selected Malaxeurs Summary Bar */}
              <div className="p-3 rounded-2xl bg-[#141022]/85 border border-violet-300/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-violet-200">
                    {tr(
                      lang,
                      'Malaxeurs sélectionnés ({count})',
                      'المعالف المختارة ({count})',
                      { count: selectedNumbers.length }
                    )}
                  </span>
                  {selectedNumbers.length > 1 && (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => setSelectedNumbers([])}
                      className="text-[11px] font-semibold text-violet-300/75 hover:text-white cursor-pointer"
                    >
                      {tr(lang, 'Tout effacer', 'مسح الكل')}
                    </button>
                  )}
                </div>

                {selectedNumbers.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedNumbers.map((num) => (
                      <button
                        key={num}
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => handleSelectMalaxeurBox(num)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-mono font-bold hover:bg-rose-500/20 hover:border-rose-400/40 hover:text-rose-200 transition cursor-pointer"
                        title={tr(lang, 'Cliquer pour retirer', 'انقر للإزالة')}
                      >
                        <span>{tr(lang, 'N° {num}', 'رقم {num}', { num })}</span>
                        <X className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-violet-300/60 italic">
                    {tr(
                      lang,
                      'Aucun malaxeur sélectionné. Cliquez sur un ou plusieurs malaxeurs ci-dessus.',
                      'لم يتم اختيار أي معلف بعد. انقر على معلف أو أكثر أعلاه.'
                    )}
                  </p>
                )}

                {selectedOccupiedConflicts.length > 0 && (
                  <p className="text-[11px] text-amber-200 flex items-center gap-1.5 pt-0.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                    <span>
                      {tr(
                        lang,
                        '{count} malaxeur(s) occupé(s) dans la sélection : une confirmation de sortie de pâte sera demandée.',
                        'يوجد {count} معلف مشغول ضمن الاختيار: سيتم طلب تأكيد خروج العجينة.',
                        { count: selectedOccupiedConflicts.length }
                      )}
                    </span>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Observations (optionnel)', 'ملاحظات (اختياري)')}
                </label>
                <input
                  type="text"
                  disabled={isSubmitting}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={tr(lang, 'Ex: Début du malaxage...', 'مثال: بداية العجن...')}
                  className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-3 border-t border-violet-300/12">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={onClose}
                  className="px-5 py-2.5 border border-violet-300/20 hover:bg-white/[0.08] text-violet-100 rounded-full text-xs font-semibold cursor-pointer min-h-[42px]"
                >
                  {tr(lang, 'Annuler', 'إلغاء')}
                </button>

                <button
                  type="button"
                  disabled={isSubmitting || selectedNumbers.length === 0}
                  onClick={handleConfirmSelection}
                  className="px-6 py-2.5 erp-pill-cta disabled:opacity-45 disabled:cursor-not-allowed text-white rounded-full text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer min-h-[42px]"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>{tr(lang, 'Enregistrement...', 'جاري الحفظ...')}</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {selectedNumbers.length > 0
                          ? tr(lang, 'Confirmer ({count})', 'تأكيد ({count})', {
                              count: selectedNumbers.length,
                            })
                          : tr(lang, 'Confirmer', 'تأكيد')}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
    </ModalPortal>
  );
};
