import React, { useState } from 'react';
import {
  X,
  CheckCircle,
  Scale,
  Calendar,
  DollarSign,
  Truck,
  User,
  UserPlus,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { Party } from '../../types/stock';
import { translations, Language, tr, isRtlLang, formatNumberLocalized } from '../../lib/i18n';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';
import { SearchablePartySelect } from './SearchablePartySelect';

export interface OliveReceptionCreateInput {
  date: string;
  party_id: string;
  new_party?: { name: string; phone?: string };
  vehicle_plate?: string;
  driver_name?: string;
  gross_weight_kg: number;
  tare_weight_kg: number;
  net_weight_kg: number;
  milling_fee_per_kg: number;
  total_milling_fee_tnd: number;
  notes?: string | null;
  status: 'RECU' | 'EN_FILE';
}

interface OliveReceptionModalProps {
  parties: Party[];
  defaultMillingFeePerKg?: number;
  lang: Language;
  onClose: () => void;
  onCreateParty?: (input: { name: string; phone?: string }) => Promise<Party>;
  onSubmit: (input: OliveReceptionCreateInput) => Promise<void>;
}

export const OliveReceptionModal: React.FC<OliveReceptionModalProps> = ({
  parties,
  defaultMillingFeePerKg = 0.2,
  lang,
  onClose,
  onCreateParty,
  onSubmit,
}) => {
  const t = translations[lang];
  const activeParties = parties.filter((p) => p.is_active !== false && !p.is_deleted);
  const todayStr = getLocalTodayIsoDate();

  const [dateReception, setDateReception] = useState<string>(todayStr);
  const [selectedPartyId, setSelectedPartyId] = useState<string>(activeParties[0]?.id || '');
  const [showAddProducerForm, setShowAddProducerForm] = useState<boolean>(false);
  const [newPartyName, setNewPartyName] = useState<string>('');
  const [newPartyPhone, setNewPartyPhone] = useState<string>('');
  const [isCreatingParty, setIsCreatingParty] = useState<boolean>(false);
  const [vehiclePlate, setVehiclePlate] = useState<string>('');
  const [driverName, setDriverName] = useState<string>('');

  const [grossWeight, setGrossWeight] = useState<number>(1200);
  const [tareWeight, setTareWeight] = useState<number>(300);
  const [millingFeePerKg, setMillingFeePerKg] = useState<number>(defaultMillingFeePerKg || 0.2);

  const [notes, setNotes] = useState<string>('');
  const [sendDirectlyToQueue, setSendDirectlyToQueue] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const netWeight = Math.max(0, Number(grossWeight) - Number(tareWeight));
  const totalMillingFeeTnd = Math.round(netWeight * Number(millingFeePerKg) * 1000) / 1000;

  const isRtl = isRtlLang(lang);
  const backdropProps = useBackdropClose(onClose, isSubmitting || isCreatingParty);

  const handleCreateProducerNow = async () => {
    setErrorMsg(null);
    const trimmedName = newPartyName.trim();
    if (!trimmedName) {
      setErrorMsg(tr(lang, 'Veuillez saisir le nom complet du nouveau producteur.', 'يرجى إدخال الاسم الكامل للفلاح الجديد.'));
      return;
    }
    if (!onCreateParty) {
      setErrorMsg(tr(lang, "Action d'ajout producteur indisponible.", 'إضافة الفلاح غير متاحة حالياً.'));
      return;
    }
    setIsCreatingParty(true);
    try {
      const created = await onCreateParty({
        name: trimmedName,
        phone: newPartyPhone.trim() || undefined,
      });
      setSelectedPartyId(created.id);
      setNewPartyName('');
      setNewPartyPhone('');
      setShowAddProducerForm(false);
    } catch (err: any) {
      setErrorMsg(err?.message || tr(lang, "Erreur lors de l'ajout du producteur.", 'حدث خطأ أثناء إضافة الفلاح.'));
    } finally {
      setIsCreatingParty(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedPartyId) {
      setErrorMsg(tr(lang, 'Veuillez sélectionner un producteur ou en ajouter un nouveau.', 'يرجى اختيار الفلاح أو إضافة فلاح جديد.'));
      return;
    }
    if (netWeight <= 0) {
      setErrorMsg(
        tr(
          lang,
          'Le poids net doit être strictement supérieur à zéro (Poids Brut > Tare).',
          'يجب أن يكون الوزن الصافي أكبر من الصفر (الوزن الجملي > وزن الفارغ).'
        )
      );
      return;
    }
    if (millingFeePerKg <= 0) {
      setErrorMsg(tr(lang, 'Le prix de trituration par kg doit être supérieur à zéro.', 'يجب أن يكون معلوم العصر للكغ أكبر من الصفر.'));
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        date: dateReception || todayStr,
        party_id: selectedPartyId,
        vehicle_plate: vehiclePlate.trim() || undefined,
        driver_name: driverName.trim() || undefined,
        gross_weight_kg: Number(grossWeight),
        tare_weight_kg: Number(tareWeight),
        net_weight_kg: Number(netWeight),
        milling_fee_per_kg: Number(millingFeePerKg),
        total_milling_fee_tnd: totalMillingFeeTnd,
        notes: notes.trim() || null,
        status: sendDirectlyToQueue ? 'EN_FILE' : 'RECU',
      });
    } catch (err: any) {
      setErrorMsg(err?.message || tr(lang, 'Erreur lors de l’enregistrement dans Supabase.', 'خطأ أثناء الحفظ في قاعدة البيانات.'));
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
        {/* Mobile sheet drag handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#1c1730]/95 shrink-0">
          <span className="w-10 h-1 rounded-full bg-white/25" />
        </div>
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#1c1730]/95 text-white border-b border-violet-300/12 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-500/20 border border-violet-400/30 text-violet-300 flex items-center justify-center font-bold shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-extrabold text-sm sm:text-base truncate">
                {tr(lang, 'Nouveau Bon de Réception Olives', 'وصل وزن واستلام الزيتون (BON-OLV)')}
              </h2>
              <span className="text-[11px] text-violet-300/70 block truncate">
                {tr(
                  lang,
                  'Pesée au pont-bascule & Tarification de la trituration',
                  'الوزن بالميزان الأرضي واحتساب أتعاب العصر'
                )}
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1 space-y-5">
          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-100 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Date de réception */}
          <div className="p-3.5 bg-violet-500/10 rounded-2xl border border-violet-400/20">
            <label className="block text-xs font-bold text-violet-200 mb-1 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-violet-300" />
              <span>{tr(lang, 'Date de Réception *', 'تاريخ الاستلام *')}</span>
            </label>
            <input
              type="date"
              required
              value={dateReception}
              onChange={(e) => setDateReception(e.target.value)}
              className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
            />
          </div>

          {/* Client Selection + External "Ajouter un producteur" Button */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-violet-100 flex items-center gap-1.5">
                <User className="w-4 h-4 text-violet-300" />
                <span>{tr(lang, 'Producteur / Déposant *', 'الفلاح / الحريف *')}</span>
              </label>

              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setShowAddProducerForm((prev) => !prev);
                }}
                className="px-3.5 py-2 bg-emerald-600/85 hover:bg-emerald-500 text-white border border-emerald-400/25 rounded-full text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer min-h-[36px]"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Ajouter un producteur', 'إضافة فلاح جديد')}</span>
              </button>
            </div>

            <SearchablePartySelect
              parties={activeParties}
              value={selectedPartyId}
              onChange={(partyId) => {
                setErrorMsg(null);
                setSelectedPartyId(partyId);
              }}
              lang={lang}
              disabled={isSubmitting || isCreatingParty}
              onQuickAddProducer={
                onCreateParty
                  ? (suggestedName) => {
                      setErrorMsg(null);
                      setNewPartyName(suggestedName);
                      setShowAddProducerForm(true);
                    }
                  : undefined
              }
            />

            {showAddProducerForm && (
              <div className="p-3.5 bg-emerald-500/10 rounded-2xl border border-emerald-400/25 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-emerald-200 flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-emerald-300" />
                    <span>{tr(lang, 'Nouveau Producteur', 'فلاح جديد')}</span>
                  </span>
                  <button
                    type="button"
                    disabled={isCreatingParty}
                    onClick={() => setShowAddProducerForm(false)}
                    className="text-[11px] font-semibold text-violet-300/70 hover:text-white cursor-pointer"
                  >
                    {t.close}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-violet-200/80 mb-1">
                      {tr(lang, 'Nom Complet du Producteur *', 'الاسم الكامل للفلاح *')}
                    </label>
                    <input
                      type="text"
                      value={newPartyName}
                      onChange={(e) => setNewPartyName(e.target.value)}
                      placeholder={tr(lang, 'Ex: Ali Trabelsi', 'مثال: علي الطرابلسي')}
                      className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white placeholder-violet-300/40"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-violet-200/80 mb-1">
                      {tr(lang, 'Téléphone (optionnel)', 'رقم الهاتف (اختياري)')}
                    </label>
                    <input
                      type="tel"
                      value={newPartyPhone}
                      onChange={(e) => setNewPartyPhone(e.target.value)}
                      placeholder={tr(lang, 'Ex: 98 123 456', 'مثال: 98 123 456')}
                      className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white placeholder-violet-300/40"
                    />
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={isCreatingParty}
                    onClick={() => setShowAddProducerForm(false)}
                    className="px-3 py-2 border border-violet-300/20 bg-white/[0.05] hover:bg-white/[0.1] text-violet-100 rounded-xl text-xs font-semibold cursor-pointer min-h-[38px]"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="button"
                    disabled={isCreatingParty}
                    onClick={handleCreateProducerNow}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer min-h-[38px]"
                  >
                    {isCreatingParty ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle className="w-3.5 h-3.5" />
                    )}
                    <span>{tr(lang, 'Enregistrer le producteur', 'حفظ الفلاح')}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Transport Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-violet-200/80 mb-1 flex items-center gap-1">
                <Truck className="w-3.5 h-3.5 text-violet-300" />
                <span>{tr(lang, 'Matricule Véhicule / Remorque', 'ترقيم الشاحنة / المقطورة')}</span>
              </label>
              <input
                type="text"
                value={vehiclePlate}
                onChange={(e) => setVehiclePlate(e.target.value)}
                placeholder={tr(lang, 'Ex: 154 TN 8900', 'مثال: 154 TN 8900')}
                className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-medium text-white placeholder-violet-300/40"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-violet-200/80 mb-1">
                {tr(lang, 'Chauffeur / Livreur', 'السائق / الناقل')}
              </label>
              <input
                type="text"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder={tr(lang, 'Ex: Chauffeur agricole', 'مثال: اسم السائق')}
                className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white placeholder-violet-300/40"
              />
            </div>
          </div>

          {/* Weighing Section */}
          <div className="p-4 bg-white/[0.04] rounded-2xl border border-violet-300/12 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-violet-100 flex items-center gap-1.5">
                <Scale className="w-4 h-4 text-emerald-300" />
                <span>{tr(lang, 'Pesée à la Bascule (Kilogrammes)', 'الوزن بالميزان (كيلوغرام)')}</span>
              </span>
              <span className="text-[11px] text-violet-300/65 font-mono">
                {tr(lang, 'Unité: KG', 'الوحدة: كغ')}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-violet-200/75 mb-1">
                  {t.grossWeight} *
                </label>
                <input
                  type="number"
                  min="1"
                  step="0.5"
                  value={grossWeight}
                  onChange={(e) => setGrossWeight(Number(e.target.value))}
                  required
                  className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-violet-200/75 mb-1">
                  {tr(lang, 'Tare Camion / Caisses (KG) *', 'وزن الفارغ / الصناديق (كغ) *')}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={tareWeight}
                  onChange={(e) => setTareWeight(Number(e.target.value))}
                  required
                  className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-amber-200 mb-1">
                  {tr(lang, 'Poids Net des Olives', 'الوزن الصافي للزيتون')}
                </label>
                <div className="p-2.5 bg-amber-500/15 border border-amber-400/30 rounded-xl text-sm font-mono tabular-nums font-black text-amber-200 text-center">
                  {formatNumberLocalized(netWeight, lang)} {tr(lang, 'KG', 'كغ')}
                </div>
              </div>
            </div>
          </div>

          {/* Pricing Section */}
          <div className="p-4 bg-emerald-500/10 rounded-2xl border border-emerald-400/25 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-200 flex items-center gap-1.5">
                <DollarSign className="w-4 h-4 text-emerald-300" />
                <span>{tr(lang, 'Tarif de Trituration & Total à Payer', 'تسعيرة العصر والمبلغ المطلوب')}</span>
              </span>
              <span className="text-[11px] font-mono text-emerald-300 font-bold">
                {tr(lang, 'Devise: TND', 'العملة: د.ت')}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div>
                <label className="block text-xs font-bold text-violet-100 mb-1">
                  {tr(lang, 'Prix de Trituration (TND / KG) *', 'سعر العصر (د.ت / كغ) *')}
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    required
                    value={millingFeePerKg}
                    onChange={(e) => setMillingFeePerKg(Number(e.target.value))}
                    className="w-full p-2.5 bg-[#120f1e]/90 border border-emerald-400/35 rounded-xl text-sm font-mono font-black text-emerald-200"
                  />
                  <span className={`absolute ${isRtl ? 'left-3' : 'right-3'} top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-violet-300/60`}>
                    {tr(lang, 'TND/kg', 'د.ت/كغ')}
                  </span>
                </div>
              </div>

              <div className="p-3 bg-[#141022]/90 rounded-xl border border-emerald-400/25 text-center shadow-xs">
                <span className="text-[11px] font-extrabold text-violet-200/80 block uppercase">
                  {tr(lang, 'Total à Payer (Calcul Automatique)', 'المبلغ الجملي (احتساب تلقائي)')}
                </span>
                <span className="font-mono tabular-nums text-xl sm:text-2xl font-black text-emerald-300 block my-0.5">
                  {totalMillingFeeTnd.toFixed(3)} {t.currency}
                </span>
                <span className="text-[10px] text-violet-300/60 font-mono">
                  {netWeight} {tr(lang, 'kg', 'كغ')} × {Number(millingFeePerKg).toFixed(3)} {tr(lang, 'TND/kg', 'د.ت/كغ')}
                </span>
              </div>
            </div>
          </div>

          {/* Observations */}
          <div>
            <label className="block text-xs font-semibold text-violet-200/85 mb-1">
              {tr(lang, 'Remarques / Parcelle (optionnel)', 'ملاحظات / الصنف أو المنطقة (اختياري)')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={tr(lang, 'Ex: Récolte du matin, verger...', 'مثال: صابة الصباح، شملالي...')}
              className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white placeholder-violet-300/40"
            />
          </div>

          {/* Direct Queue Assignment */}
          <div className="p-3.5 bg-white/[0.04] rounded-xl border border-violet-300/12 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-white block">
                {tr(
                  lang,
                  "Mettre directement en file d'attente de trituration ?",
                  'إحالة الدفعة مباشرة إلى طابور العصر؟'
                )}
              </span>
              <span className="text-[11px] text-violet-300/65">
                {tr(
                  lang,
                  'Rend le lot immédiatement disponible dans le module Trituration',
                  'يجعل الدفعة جاهزة فوراً في وحدة العصر والطحن'
                )}
              </span>
            </div>
            <input
              type="checkbox"
              checked={sendDirectlyToQueue}
              onChange={(e) => setSendDirectlyToQueue(e.target.checked)}
              className="w-4 h-4 accent-violet-500 rounded cursor-pointer"
            />
          </div>

          {/* Buttons */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-4 border-t border-violet-300/12">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2.5 border border-violet-300/20 hover:bg-white/[0.08] text-violet-100 rounded-full text-xs font-semibold transition cursor-pointer min-h-[42px]"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 erp-pill-cta disabled:opacity-50 text-white rounded-full text-xs font-bold flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer min-h-[42px]"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{tr(lang, 'Enregistrement...', 'جاري الحفظ...')}</span>
                </>
              ) : (
                <>
                  <CheckCircle className="w-4 h-4" />
                  <span>{tr(lang, 'Enregistrer & Émettre le Bon', 'حفظ وإصدار وصل الاستلام')}</span>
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
