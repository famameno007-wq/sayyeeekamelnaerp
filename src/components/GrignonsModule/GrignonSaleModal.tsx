import React, { useState } from 'react';
import { X, CheckCircle, Truck, Calendar, AlertCircle, RefreshCw } from 'lucide-react';
import { GrignonSale, GrignonPaymentMode } from '../../types/production';
import {
  translations,
  Language,
  formatNumberLocalized,
  isRtlLang,
  tr,
} from '../../lib/i18n';
import { calculateGrignonTotalTnd, normalizeOptionalPlate } from '../../lib/grignonPricing';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

export type GrignonSaleCreateInput = Omit<
  GrignonSale,
  'id' | 'doc_number' | 'created_at' | 'updated_at'
>;

interface GrignonSaleModalProps {
  currentOperator: string;
  defaultGrignonPricePerKg?: number;
  lang: Language;
  onClose: () => void;
  onSubmit: (sale: GrignonSaleCreateInput) => Promise<void>;
}

export const GrignonSaleModal: React.FC<GrignonSaleModalProps> = ({
  currentOperator,
  defaultGrignonPricePerKg,
  lang,
  onClose,
  onSubmit,
}) => {
  const t = translations[lang];
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const kgUnit = tr(lang, 'KG', 'كغ');
  const fmt3 = (v: number) =>
    formatNumberLocalized(v, lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const todayStr = getLocalTodayIsoDate();

  const [saleDate, setSaleDate] = useState<string>(todayStr);
  const [buyerName, setBuyerName] = useState<string>('');
  const [truckPlate, setTruckPlate] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');

  const [grossWeight, setGrossWeight] = useState<number>(24500);
  const [tareWeight, setTareWeight] = useState<number>(9500);
  const [unitPriceKg, setUnitPriceKg] = useState<number | ''>(
    defaultGrignonPricePerKg && defaultGrignonPricePerKg > 0 ? defaultGrignonPricePerKg : 0.18
  );
  const [paymentMode, setPaymentMode] = useState<GrignonPaymentMode>('ESPECES');
  const [paymentStatus, setPaymentStatus] = useState<'PAYE' | 'IMPAYE'>('PAYE');
  const [notes, setNotes] = useState<string>('');

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  // Calculations strictly in KG & TND/KG
  const netWeightKg = Math.max(0, Number(grossWeight) - Number(tareWeight));
  const netWeightTonnes = Math.round((netWeightKg / 1000) * 1000) / 1000;
  const numericUnitPriceKg = unitPriceKg === '' ? 0 : Number(unitPriceKg);
  const totalPriceTnd = calculateGrignonTotalTnd(netWeightKg, numericUnitPriceKg);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!buyerName.trim()) {
      setErrorMsg(
        tr(
          lang,
          "Veuillez saisir le nom de l'acheteur ou de l'usine d'extraction.",
          'يرجى إدخال اسم الشاري أو مصنع الفيتورة.'
        )
      );
      return;
    }
    if (netWeightKg <= 0) {
      setErrorMsg(
        tr(
          lang,
          'Le poids net de grignons doit être strictement supérieur à zéro.',
          'يجب أن يكون الوزن الصافي للفيتورة أكبر من الصفر.'
        )
      );
      return;
    }
    if (numericUnitPriceKg <= 0) {
      setErrorMsg(
        tr(
          lang,
          'Le prix par kg doit être strictement supérieur à zéro.',
          'يجب أن يكون سعر الكيلوغرام أكبر من الصفر.'
        )
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        date: saleDate || todayStr,
        buyer_name: buyerName.trim(),
        truck_plate: normalizeOptionalPlate(truckPlate),
        driver_name: driverName.trim() || null,
        gross_weight_kg: Number(grossWeight),
        tare_weight_kg: Number(tareWeight),
        net_weight_kg: Number(netWeightKg),
        net_weight_tonnes: netWeightTonnes,
        price_unit: 'KG',
        unit_price_per_tonne_tnd: 0,
        unit_price_tnd: numericUnitPriceKg,
        total_price_tnd: Number(totalPriceTnd),
        payment_mode: paymentMode,
        payment_status: paymentStatus,
        operator: currentOperator,
        notes: notes.trim() || null,
      });
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          tr(
            lang,
            'Erreur lors de la création de la vente de grignons.',
            'خطأ أثناء تسجيل عملية بيع الفيتورة.'
          )
      );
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
            <Truck className="w-5 h-5 text-amber-300 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-bold text-sm sm:text-base text-white truncate">
                {tr(lang, 'Nouveau Bon de Vente des Grignons', 'وصل بيع فيتورة جديد')}
              </h2>
              <span className="text-[11px] text-violet-300/70 block truncate">
                {tr(
                  lang,
                  'Vente directe · Tarification par kilogramme (TND / KG)',
                  'بيع مباشر · التسعيرة بالكيلوغرام (د.ت / كغ)'
                )}
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="w-9 h-9 shrink-0 flex items-center justify-center hover:bg-white/[0.08] rounded-lg text-violet-300/70 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1 space-y-5">
          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Date de vente */}
          <div className="p-3.5 bg-amber-500/10 rounded-xl border border-amber-400/25">
            <label className="block text-xs font-bold text-amber-200 mb-1 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-amber-300" />
              <span>{tr(lang, 'Date de la Vente *', 'تاريخ البيع *')}</span>
            </label>
            <input
              type="date"
              required
              value={saleDate}
              onChange={(e) => setSaleDate(e.target.value)}
              className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
            />
          </div>

          {/* Buyer & Optional Truck Plate */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                {tr(lang, "Acheteur / Usine d'extraction *", 'الشاري / مصنع الفيتورة *')}
              </label>
              <input
                type="text"
                required
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                placeholder={tr(lang, "Ex: Usine d'Huile & Grignons...", 'مثال: معمل زيت الفيتورة...')}
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                {tr(lang, 'Matricule Camion (optionnel)', 'رقم الشاحنة (اختياري)')}
              </label>
              <input
                type="text"
                value={truckPlate}
                onChange={(e) => setTruckPlate(e.target.value)}
                placeholder={tr(lang, 'Ex: 145 TU 8900 (facultatif)', 'مثال: 145 تونس 8900 (اختياري)')}
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold uppercase text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-violet-200/80 mb-1">
              {tr(lang, 'Nom du Chauffeur (optionnel)', 'اسم السائق (اختياري)')}
            </label>
            <input
              type="text"
              value={driverName}
              onChange={(e) => setDriverName(e.target.value)}
              placeholder={tr(lang, 'Ex: Habib Mansour', 'مثال: الحبيب منصور')}
              className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
            />
          </div>

          {/* Weighing Section */}
          <div className="p-4 bg-[#151126]/80 rounded-2xl border border-violet-300/12 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-violet-200">
              {tr(lang, 'Pesée du Camion (Bascule Pont)', 'وزن الشاحنة (القبان)')}
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-violet-300/75 mb-1">
                  {tr(lang, 'Poids Brut (KG) *', 'الوزن الجملي (كغ) *')}
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={grossWeight}
                  onChange={(e) => setGrossWeight(Number(e.target.value))}
                  required
                  className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-violet-300/75 mb-1">
                  {tr(lang, 'Tare (KG) *', 'وزن الفارغ (كغ) *')}
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={tareWeight}
                  onChange={(e) => setTareWeight(Number(e.target.value))}
                  required
                  className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-amber-300 mb-1">
                  {tr(lang, 'Poids Net de Grignons', 'الوزن الصافي للفيتورة')}
                </label>
                <div className="p-2 bg-amber-500/15 border border-amber-400/30 rounded-xl text-xs font-mono font-black text-amber-200 text-center">
                  {formatNumberLocalized(netWeightKg, lang)} {kgUnit}
                </div>
              </div>
            </div>
          </div>

          {/* Pricing per KG & Payment */}
          <div className="p-4 bg-[#151126]/80 rounded-2xl border border-violet-300/12 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-violet-200">
                {tr(lang, 'Tarification & Règlement', 'التسعيرة والخلاص')}
              </label>
              <span className="text-[11px] font-mono font-semibold text-amber-300 bg-amber-500/15 border border-amber-400/25 px-2 py-0.5 rounded-full">
                {tr(lang, 'Unité : TND / KG', 'الوحدة: دينار / كغ')}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Prix par kg (TND / KG) *', 'سعر الكلغ (د.ت) *')}
                </label>
                <input
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={unitPriceKg}
                  onChange={(e) =>
                    setUnitPriceKg(e.target.value === '' ? '' : Number(e.target.value))
                  }
                  placeholder="0.180"
                  required
                  className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Mode de Paiement', 'طريقة الدفع')}
                </label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value as GrignonPaymentMode)}
                  className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white"
                >
                  <option value="ESPECES">{tr(lang, 'Espèces', 'نقداً')}</option>
                  <option value="CHEQUE">{tr(lang, 'Chèque', 'صك بنكي (شيك)')}</option>
                  <option value="VIREMENT">{tr(lang, 'Virement bancaire', 'تحويل بنكي')}</option>
                  <option value="A_TERME">{tr(lang, 'À terme / Crédit', 'مؤجل / بالدين')}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Statut Règlement', 'حالة الخلاص')}
                </label>
                <select
                  value={paymentStatus}
                  onChange={(e) => setPaymentStatus(e.target.value as 'PAYE' | 'IMPAYE')}
                  className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white"
                >
                  <option value="PAYE">{tr(lang, 'Payé', 'خالص')}</option>
                  <option value="IMPAYE">{tr(lang, 'Non Payé / Crédit', 'غير خالص / مؤجل')}</option>
                </select>
              </div>
            </div>
          </div>

          {/* Total Banner */}
          <div className="p-4 bg-amber-500/12 rounded-2xl border border-amber-400/25 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-amber-200 uppercase tracking-wide block">
                {tr(lang, 'Montant Total de la Vente :', 'المبلغ الجملي للبيع :')}
              </span>
              <span className="text-[11px] font-mono text-amber-300/80">
                {formatNumberLocalized(netWeightKg, lang)} {kgUnit} × {fmt3(numericUnitPriceKg)}{' '}
                {tr(lang, 'TND/kg', 'د.ت/كغ')}
              </span>
            </div>
            <span className="font-mono text-xl font-black text-amber-200">
              {fmt3(totalPriceTnd)} {cur}
            </span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-violet-200/80 mb-1">
              {tr(lang, 'Remarques', 'ملاحظات')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={tr(lang, 'Ex: Chargement du matin...', 'مثال: شحنة الصباح...')}
              className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40"
            />
          </div>

          {/* Submit */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-4 border-t border-violet-300/12">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2.5 bg-white/[0.05] hover:bg-white/[0.1] border border-violet-300/18 text-violet-100 rounded-full text-xs font-semibold cursor-pointer min-h-[42px]"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="erp-pill-cta px-5 py-2.5 disabled:opacity-50 text-white rounded-full text-xs font-bold flex items-center justify-center gap-2 cursor-pointer min-h-[42px]"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{tr(lang, 'Enregistrement...', 'جاري التسجيل...')}</span>
                </>
              ) : (
                <>
                  <CheckCircle className="w-4 h-4" />
                  <span>
                    {tr(lang, 'Valider & Émettre le Bon de Vente', 'تأكيد وإصدار وصل البيع')}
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
