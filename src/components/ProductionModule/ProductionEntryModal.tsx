import React, { useState } from 'react';
import { X, CheckCircle, Cog, AlertCircle, RefreshCw } from 'lucide-react';
import { OliveReception, ProductionBatch } from '../../types/production';
import { MalaxeurConfigItem } from '../../types/stock';
import { OIL_KG_TO_LITRES_FACTOR, computeOilConversionAndYields } from '../../lib/supabase';
import { translations, Language, tr, isRtlLang, formatNumberLocalized } from '../../lib/i18n';
import {
  formatMalaxeurDisplay,
  formatMalaxeursDisplay,
  normalizeMalaxeurNumbers,
  parseMalaxeurNumbersFromBatch,
} from '../../lib/triturationWorkflow';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

export type ProductionBatchCreateInput = Omit<
  ProductionBatch,
  'id' | 'ticket_number' | 'created_at' | 'updated_at'
>;

interface ProductionEntryModalProps {
  reception?: OliveReception;
  existingBatch?: ProductionBatch;
  malaxeurNumber?: number | null;
  malaxeurNumbers?: number[];
  configuredMalaxeurs?: MalaxeurConfigItem[];
  currentOperator: string;
  lang: Language;
  onClose: () => void;
  onSubmit?: (batchInput: ProductionBatchCreateInput) => Promise<void>;
  onUpdateBatchOil?: (params: {
    batchId: string;
    olivesNetKg: number;
    oilInputUnit: 'KG' | 'L';
    oilQuantityEntered: number;
    notes?: string | null;
  }) => Promise<void>;
}

export const ProductionEntryModal: React.FC<ProductionEntryModalProps> = ({
  reception,
  existingBatch,
  malaxeurNumber,
  malaxeurNumbers,
  configuredMalaxeurs,
  currentOperator,
  lang,
  onClose,
  onSubmit,
  onUpdateBatchOil,
}) => {
  const t = translations[lang];
  const isRtl = isRtlLang(lang);
  const isEditMode = Boolean(existingBatch);

  const parsedExistingNums = parseMalaxeurNumbersFromBatch(existingBatch);
  const resolvedMalaxeurNumbers =
    parsedExistingNums.length > 0
      ? parsedExistingNums
      : normalizeMalaxeurNumbers(malaxeurNumbers, malaxeurNumber);
  const resolvedMalaxeurNumber = resolvedMalaxeurNumbers[0] ?? null;
  const initialUnit: 'KG' | 'L' = existingBatch?.oil_input_unit === 'L' ? 'L' : 'KG';
  const initialQty = existingBatch
    ? String(
        existingBatch.oil_quantity_entered && existingBatch.oil_quantity_entered > 0
          ? existingBatch.oil_quantity_entered
          : (initialUnit === 'L'
              ? existingBatch.oil_quantity_litres
              : existingBatch.oil_quantity_kg) > 0
            ? initialUnit === 'L'
              ? existingBatch.oil_quantity_litres
              : existingBatch.oil_quantity_kg
            : ''
      )
    : '';

  const [oilUnit, setOilUnit] = useState<'KG' | 'L'>(initialUnit);
  const [oilQtyInput, setOilQtyInput] = useState<string>(initialQty);
  const [notes, setNotes] = useState<string>(existingBatch?.notes || '');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const olivesNetKg = Number(existingBatch?.olives_net_kg ?? reception?.net_weight_kg ?? 0);
  const partyName = existingBatch?.party_name ?? reception?.party_name ?? '';
  const refTicket = existingBatch?.reception_ticket ?? existingBatch?.ticket_number ?? reception?.ticket_number ?? '';

  const qtyEntered = Math.max(0, Number(oilQtyInput) || 0);
  const computed = computeOilConversionAndYields(olivesNetKg, qtyEntered, oilUnit);

  const yieldPercent = olivesNetKg > 0 ? (computed.oil_quantity_kg / olivesNetKg) * 100 : 0;
  const yieldLPer100Kg = olivesNetKg > 0 ? (computed.oil_quantity_litres / olivesNetKg) * 100 : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg(null);

    if (qtyEntered <= 0) {
      setErrorMsg(
        tr(
          lang,
          "Veuillez saisir une quantité d'huile obtenue valide (> 0 {unit}).",
          'يرجى إدخال كمية زيت صحيحة (> 0 {unit}).',
          { unit: oilUnit === 'KG' ? tr(lang, 'KG', 'كغ') : tr(lang, 'L', 'لتر') }
        )
      );
      return;
    }

    if (olivesNetKg <= 0) {
      setErrorMsg(
        tr(lang, "Le poids net d'olives de la réception est invalide.", 'الوزن الصافي للزيتون غير صالح.')
      );
      return;
    }

    setIsSubmitting(true);
    try {
      if (isEditMode && existingBatch && onUpdateBatchOil) {
        await onUpdateBatchOil({
          batchId: existingBatch.id,
          olivesNetKg,
          oilInputUnit: oilUnit,
          oilQuantityEntered: qtyEntered,
          notes: notes.trim() || null,
        });
        onClose();
        return;
      }

      if (!reception || !onSubmit) {
        throw new Error(tr(lang, 'Réception introuvable pour la saisie.', 'لم يتم العثور على وصل الاستلام للإدخال.'));
      }

      const hasMalaxeurs = resolvedMalaxeurNumbers.length > 0;
      const nowIso = new Date().toISOString();
      const estimatedGrignonsKg = Math.round(olivesNetKg * 0.45);
      const payload: ProductionBatchCreateInput = {
        reception_id: reception.id,
        reception_ticket: reception.ticket_number,
        party_id: reception.party_id,
        party_name: reception.party_name,
        party_code: reception.party_code,
        olives_net_kg: olivesNetKg,
        press_line:
          resolvedMalaxeurNumbers.length > 1
            ? `Malaxeurs ${resolvedMalaxeurNumbers.join(', ')}`
            : resolvedMalaxeurNumber
              ? `Malaxeur ${resolvedMalaxeurNumber}`
              : '',
        malaxeur_number: resolvedMalaxeurNumber,
        malaxeur_numbers: resolvedMalaxeurNumbers,
        malaxeur_status: hasMalaxeurs ? 'RELEASED' : 'NON_ASSIGNE',
        malaxeur_released_at: hasMalaxeurs ? nowIso : null,
        oil_input_unit: oilUnit,
        oil_quantity_entered: computed.oil_quantity_entered,
        oil_density: OIL_KG_TO_LITRES_FACTOR,
        oil_quantity_kg: computed.oil_quantity_kg,
        oil_quantity_litres: computed.oil_quantity_litres,
        yield_percentage: Math.round(yieldPercent * 100) / 100,
        yield_litres_per_100kg: Math.round(yieldLPer100Kg * 100) / 100,
        grignons_estimated_kg: estimatedGrignonsKg,
        milling_fee_rate: Number(reception.milling_fee_per_kg || 0),
        milling_fee_mode: 'ESPECES',
        milling_fee_total_tnd: Number(reception.total_milling_fee_tnd || 0),
        milling_fee_paid: reception.payment_status === 'PAYE',
        operator: currentOperator,
        status: 'EN_COURS',
        started_at: nowIso,
        is_confirmed: false,
        oil_destination: 'NON_DEFINI',
        notes: notes.trim() || null,
      };
      await onSubmit(payload);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || tr(lang, "Erreur lors de l'enregistrement de la trituration.", 'خطأ أثناء تسجيل عملية العصر.'));
      setIsSubmitting(false);
    }
  };

  return (
    <ModalPortal>
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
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
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-extrabold text-sm sm:text-base">
                  {tr(lang, 'Saisie Huile & Rendement', 'إدخال كمية الزيت والمردود')}
                </h2>
                {resolvedMalaxeurNumbers.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-200 border border-amber-400/30 font-mono">
                    {resolvedMalaxeurNumbers.length === 1
                      ? formatMalaxeurDisplay(resolvedMalaxeurNumbers[0], configuredMalaxeurs, lang)
                      : formatMalaxeursDisplay(resolvedMalaxeurNumbers, configuredMalaxeurs, lang)}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-violet-300/70 block truncate">
                {refTicket} · {partyName} ({formatNumberLocalized(olivesNetKg, lang)} {tr(lang, "KG d'olives", 'كغ زيتون')})
              </span>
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
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1 space-y-5">
          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-100 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Saisie Quantité d'Huile avec Choix Libre KG / L */}
          <div className="p-4 bg-amber-500/10 rounded-2xl border border-amber-400/25 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-extrabold uppercase tracking-wider text-amber-200">
                {tr(
                  lang,
                  "Quantité d'Huile Obtenue ({unit}) *",
                  'كمية الزيت المستخرجة ({unit}) *',
                  { unit: oilUnit === 'KG' ? tr(lang, 'KG', 'كغ') : tr(lang, 'L', 'لتر') }
                )}
              </label>

              {/* Sélecteur Unité Libre KG ou L */}
              <div className="inline-flex bg-[#120f1e]/90 p-1 rounded-full border border-violet-300/20">
                <button
                  type="button"
                  onClick={() => setOilUnit('KG')}
                  className={`px-3 py-1.5 rounded-full text-xs font-extrabold transition cursor-pointer min-h-[36px] ${
                    oilUnit === 'KG'
                      ? 'bg-violet-600 text-white shadow-sm'
                      : 'text-violet-200/75 hover:text-white'
                  }`}
                >
                  {tr(lang, 'Kilogrammes (KG)', 'كيلوغرام (KG)')}
                </button>
                <button
                  type="button"
                  onClick={() => setOilUnit('L')}
                  className={`px-3 py-1.5 rounded-full text-xs font-extrabold transition cursor-pointer min-h-[36px] ${
                    oilUnit === 'L'
                      ? 'bg-violet-600 text-white shadow-sm'
                      : 'text-violet-200/75 hover:text-white'
                  }`}
                >
                  {tr(lang, 'Litres (L)', 'لتر (L)')}
                </button>
              </div>
            </div>

            <div className="relative">
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                autoFocus
                value={oilQtyInput}
                onChange={(e) => setOilQtyInput(e.target.value)}
                placeholder={oilUnit === 'KG' ? tr(lang, 'Ex: 200', 'مثال: 200') : tr(lang, 'Ex: 220', 'مثال: 220')}
                className={`w-full p-3 ${isRtl ? 'pl-14' : 'pr-14'} bg-[#120f1e]/90 border border-amber-400/35 rounded-xl text-lg font-mono font-black text-amber-200 focus:outline-none focus:ring-2 focus:ring-violet-500/35`}
              />
              <span className={`absolute ${isRtl ? 'left-4' : 'right-4'} top-1/2 -translate-y-1/2 text-sm font-black text-amber-300`}>
                {oilUnit === 'KG' ? tr(lang, 'KG', 'كغ') : tr(lang, 'L', 'ل')}
              </span>
            </div>

            {/* Real-time Yield Display (Preserved strictly) */}
            <div className="grid grid-cols-2 gap-3 pt-1 text-center">
              <div className="p-3 bg-[#141022]/85 rounded-xl border border-violet-300/15">
                <span className="text-[11px] text-violet-300/75 block font-bold">
                  {tr(lang, 'Rendement (%)', 'نسبة الاستخراج (%)')}
                </span>
                <span className="font-mono tabular-nums text-lg font-black text-emerald-300">
                  {yieldPercent.toFixed(2)} %
                </span>
              </div>
              <div className="p-3 bg-[#141022]/85 rounded-xl border border-violet-300/15">
                <span className="text-[11px] text-violet-300/75 block font-bold">
                  {tr(lang, 'Rendement (L / 100 KG)', 'المردود (لتر / 100 كغ)')}
                </span>
                <span className="font-mono tabular-nums text-lg font-black text-amber-200">
                  {yieldLPer100Kg.toFixed(2)} {tr(lang, 'L/100 KG', 'ل/100كغ')}
                </span>
              </div>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-semibold text-violet-200/80 mb-1">
              {tr(lang, 'Observations de trituration (optionnel)', 'ملاحظات حول العصر (اختياري)')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={tr(lang, 'Ex: Température pâte normale, lot homogène...', 'مثال: جودة الزيت، دفعة متجانسة...')}
              className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white placeholder-violet-300/40"
            />
          </div>

          {/* Submit */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-4 border-t border-violet-300/12">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2.5 border border-violet-300/20 hover:bg-white/[0.08] text-violet-100 rounded-full text-xs font-semibold cursor-pointer min-h-[42px]"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 erp-pill-cta disabled:opacity-50 text-white rounded-full text-xs font-bold flex items-center justify-center gap-2 cursor-pointer min-h-[42px]"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{tr(lang, 'Enregistrement...', 'جاري الحفظ...')}</span>
                </>
              ) : (
                <>
                  <CheckCircle className="w-4 h-4" />
                  <span>
                    {isEditMode
                      ? tr(lang, "Enregistrer l'huile", 'حفظ كمية الزيت')
                      : tr(lang, 'Enregistrer la Trituration', 'حفظ عملية العصر')}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
