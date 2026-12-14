import React, { useState, useEffect } from 'react';
import { X, Edit3, History, AlertCircle, CheckCircle, RefreshCw, Scale } from 'lucide-react';
import { Party } from '../../types/stock';
import { OliveReception, ReceiptModificationHistory } from '../../types/production';
import { fetchModificationHistory } from '../../lib/supabase';
import { Language, tr, isRtlLang, formatDateTimeLocalized, formatNumberLocalized } from '../../lib/i18n';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';
import { SearchablePartySelect } from './SearchablePartySelect';

interface EditOliveReceptionModalProps {
  reception: OliveReception;
  parties: Party[];
  initialTab?: 'edit' | 'history';
  canEdit: boolean;
  lang?: Language;
  onClose: () => void;
  onSaveEdit: (params: {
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
}

export const EditOliveReceptionModal: React.FC<EditOliveReceptionModalProps> = ({
  reception,
  parties,
  initialTab = 'edit',
  canEdit,
  lang = 'fr',
  onClose,
  onSaveEdit,
}) => {
  const isRtl = isRtlLang(lang);
  const activeParties = parties.filter((p) => (p.is_active !== false && !p.is_deleted) || p.id === reception.party_id);
  const [activeTab, setActiveTab] = useState<'edit' | 'history'>(canEdit ? initialTab : 'history');

  const [date, setDate] = useState<string>(String(reception.date || '').slice(0, 10));
  const [partyId, setPartyId] = useState<string>(reception.party_id);
  const [vehiclePlate, setVehiclePlate] = useState<string>(reception.vehicle_plate || '');
  const [driverName, setDriverName] = useState<string>(reception.driver_name || '');
  const [grossWeight, setGrossWeight] = useState<number>(reception.gross_weight_kg);
  const [tareWeight, setTareWeight] = useState<number>(reception.tare_weight_kg);
  const [millingFeePerKg, setMillingFeePerKg] = useState<number>(reception.milling_fee_per_kg);
  const [notes, setNotes] = useState<string>(reception.notes || '');
  const [reason, setReason] = useState<string>('');

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [history, setHistory] = useState<ReceiptModificationHistory[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const backdropProps = useBackdropClose(onClose, isSaving);

  useEffect(() => {
    setLoadingHistory(true);
    fetchModificationHistory('BON-OLV', reception.id)
      .then((rows) => setHistory(rows))
      .catch(() => setHistory([]))
      .finally(() => setLoadingHistory(false));
  }, [reception.id]);

  const netWeight = Math.max(0, Number(grossWeight) - Number(tareWeight));
  const totalFee = Math.round(netWeight * Number(millingFeePerKg) * 1000) / 1000;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!canEdit) {
      setErrorMsg(tr(lang, 'Vous n’avez pas la permission de modifier ce bon.', 'ليست لديك صلاحية تعديل هذا الوصل.'));
      return;
    }
    if (netWeight <= 0) {
      setErrorMsg(tr(lang, 'Le poids net doit être strictement supérieur à zéro.', 'يجب أن يكون الوزن الصافي أكبر من الصفر.'));
      return;
    }
    if (millingFeePerKg <= 0) {
      setErrorMsg(tr(lang, 'Le prix de trituration par kg doit être supérieur à zéro.', 'يجب أن يكون سعر العصر للكغ أكبر من الصفر.'));
      return;
    }
    if (totalFee < (reception.paid_amount_tnd || 0) - 0.001) {
      setErrorMsg(
        tr(
          lang,
          'Le nouveau total ({total} TND) ne peut pas être inférieur au montant déjà encaissé ({paid} TND).',
          'المبلغ الإجمالي الجديد ({total} د.ت) لا يمكن أن يكون أقل من المبلغ المقبوض سابقاً ({paid} د.ت).',
          { total: totalFee.toFixed(3), paid: (reception.paid_amount_tnd || 0).toFixed(3) }
        )
      );
      return;
    }
    if (reason.trim().length < 3) {
      setErrorMsg(
        tr(lang, 'Le motif de modification est obligatoire (minimum 3 caractères).', 'سبب التعديل إجباري (3 أحرف على الأقل).')
      );
      return;
    }

    const selectedParty = activeParties.find((p) => p.id === partyId);
    setIsSaving(true);
    try {
      await onSaveEdit({
        receptionId: reception.id,
        date,
        partyId,
        partyName: selectedParty?.name || reception.party_name,
        partyCode: selectedParty?.code || reception.party_code,
        phone: selectedParty?.phone || reception.phone,
        vehiclePlate: vehiclePlate.trim() || undefined,
        driverName: driverName.trim() || undefined,
        grossWeightKg: Number(grossWeight),
        tareWeightKg: Number(tareWeight),
        millingFeePerKg: Number(millingFeePerKg),
        notes: notes.trim() || undefined,
        reason: reason.trim(),
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || tr(lang, 'Erreur lors de la modification du bon.', 'خطأ أثناء تعديل الوصل.'));
      setIsSaving(false);
    }
  };

  return (
    <ModalPortal>
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[92dvh] erp-sheet-enter">
        {/* Mobile sheet drag handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#1c1730]/95 shrink-0">
          <span className="w-10 h-1 rounded-full bg-white/25" />
        </div>
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#1c1730]/95 text-white border-b border-violet-300/12 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0">
              <Edit3 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-extrabold text-sm sm:text-base truncate">
                {tr(lang, 'Bon de Réception {ticket}', 'وصل الاستلام {ticket}', { ticket: reception.ticket_number })}
              </h2>
              <span className="text-[11px] text-violet-300/70 block truncate">
                {tr(lang, 'Modification auditée & historique permanent des révisions', 'تعديل موثّق مع حفظ كامل لسجل المراجعات')}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 shrink-0 flex items-center justify-center hover:bg-white/10 rounded-xl text-violet-300/70 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Subtabs */}
        <div className="flex border-b border-violet-300/12 bg-[#161227]/70 px-4 sm:px-6 pt-3 gap-4 overflow-x-auto scrollbar-none flex-nowrap shrink-0">
          {canEdit && (
            <button
              type="button"
              onClick={() => setActiveTab('edit')}
              className={`pb-2.5 text-xs font-bold flex items-center gap-1.5 border-b-2 cursor-pointer transition whitespace-nowrap ${
                activeTab === 'edit'
                  ? 'border-violet-400 text-white'
                  : 'border-transparent text-violet-300/60 hover:text-violet-100'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{tr(lang, 'Modifier le Bon', 'تعديل الوصل')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`pb-2.5 text-xs font-bold flex items-center gap-1.5 border-b-2 cursor-pointer transition whitespace-nowrap ${
              activeTab === 'history'
                ? 'border-violet-400 text-white'
                : 'border-transparent text-violet-300/60 hover:text-violet-100'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>
              {tr(lang, 'Historique des Modifications ({count})', 'سجل التعديلات ({count})', { count: history.length })}
            </span>
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1">
          {activeTab === 'edit' && canEdit ? (
            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              {errorMsg && (
                <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-rose-100 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-violet-200/85 mb-1">
                    {tr(lang, 'Date de Réception *', 'تاريخ الاستلام *')}
                  </label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white"
                  />
                </div>
                <div>
                  <label className="block font-bold text-violet-200/85 mb-1">
                    {tr(lang, 'Producteur / Déposant *', 'الفلاح / الحريف *')}
                  </label>
                  <SearchablePartySelect
                    parties={activeParties}
                    value={partyId}
                    onChange={setPartyId}
                    lang={lang}
                    disabled={isSaving}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Matricule Véhicule', 'ترقيم الشاحنة')}
                  </label>
                  <input
                    type="text"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value)}
                    className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Chauffeur', 'السائق')}
                  </label>
                  <input
                    type="text"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white"
                  />
                </div>
              </div>

              <div className="p-4 bg-white/[0.04] rounded-2xl border border-violet-300/12 space-y-3">
                <div className="flex items-center gap-1.5 font-bold text-violet-100 uppercase text-[11px]">
                  <Scale className="w-4 h-4 text-emerald-300" />
                  <span>{tr(lang, 'Pesée & Tarification', 'الوزن والتسعيرة')}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-violet-200/75 mb-1">
                      {tr(lang, 'Brut (KG)', 'الوزن الجملي (كغ)')}
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="0.5"
                      required
                      value={grossWeight}
                      onChange={(e) => setGrossWeight(Number(e.target.value))}
                      className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-violet-200/75 mb-1">
                      {tr(lang, 'Tare (KG)', 'وزن الفارغ (كغ)')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      required
                      value={tareWeight}
                      onChange={(e) => setTareWeight(Number(e.target.value))}
                      className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-violet-200/75 mb-1">
                      {tr(lang, 'Net (KG)', 'الوزن الصافي (كغ)')}
                    </label>
                    <div className="p-2 bg-amber-500/15 border border-amber-400/30 rounded-xl font-mono tabular-nums font-black text-amber-200 text-center">
                      {formatNumberLocalized(netWeight, lang)} {tr(lang, 'KG', 'كغ')}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-violet-200/75 mb-1">
                      {tr(lang, 'Tarif (TND/kg)', 'السعر (د.ت/كغ)')}
                    </label>
                    <input
                      type="number"
                      min="0.001"
                      step="0.001"
                      required
                      value={millingFeePerKg}
                      onChange={(e) => setMillingFeePerKg(Number(e.target.value))}
                      className="w-full p-2 bg-[#120f1e]/90 border border-emerald-400/35 rounded-xl font-mono font-bold text-emerald-200"
                    />
                  </div>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-violet-300/10 text-xs">
                  <span className="text-violet-200/75">
                    {tr(lang, 'Déjà encaissé :', 'المقبوض سابقاً:')}{' '}
                    <strong className="font-mono text-white">
                      {(reception.paid_amount_tnd || 0).toFixed(3)} {tr(lang, 'TND', 'د.ت')}
                    </strong>
                  </span>
                  <span className="font-bold text-emerald-300 font-mono tabular-nums">
                    {tr(lang, 'Nouveau Total :', 'الإجمالي الجديد:')} {totalFee.toFixed(3)} {tr(lang, 'TND', 'د.ت')}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Observations', 'ملاحظات')}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white"
                />
              </div>

              <div className="p-3 bg-amber-500/10 border border-amber-400/25 rounded-2xl">
                <label className="block font-bold text-amber-200 mb-1">
                  {tr(lang, "Motif de la modification (Obligatoire pour l'audit) *", 'سبب التعديل (إجباري للتدقيق) *')}
                </label>
                <textarea
                  rows={2}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    tr(
                      lang,
                      'Ex: Rectification tare camion suite deuxième pesée...',
                      'مثال: تعديل وزن الفارغ بعد إعادة الوزن...'
                    )
                  }
                  className="w-full p-2 bg-[#120f1e]/90 border border-amber-400/30 rounded-xl text-xs text-white placeholder-violet-300/40"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-3 border-t border-violet-300/12">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={onClose}
                  className="px-4 py-2.5 border border-violet-300/20 rounded-full font-semibold text-violet-100 hover:bg-white/[0.08] cursor-pointer min-h-[42px]"
                >
                  {tr(lang, 'Annuler', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 erp-pill-cta disabled:opacity-50 text-white rounded-full font-bold flex items-center justify-center gap-1.5 cursor-pointer min-h-[42px]"
                >
                  {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                  <span>{tr(lang, 'Enregistrer la Modification', 'حفظ التعديل')}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3 text-xs">
              {loadingHistory ? (
                <div className="py-8 text-center text-violet-300/70">
                  {tr(lang, "Chargement de l'historique...", 'جاري تحميل السجل...')}
                </div>
              ) : history.length === 0 ? (
                <div className="py-8 text-center text-violet-300/50 italic">
                  {tr(
                    lang,
                    'Aucune modification enregistrée sur ce bon depuis sa création.',
                    'لم يقع تسجيل أي تعديل على هذا الوصل منذ إنشائه.'
                  )}
                </div>
              ) : (
                history.map((item) => (
                  <div key={item.id} className="p-3.5 bg-white/[0.04] border border-violet-300/12 rounded-2xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">{item.modified_by_name}</span>
                      <span className="font-mono text-[11px] text-violet-300/65">
                        {formatDateTimeLocalized(item.created_at, lang)}
                      </span>
                    </div>
                    <div className="text-amber-200 bg-amber-500/15 border border-amber-400/25 px-2.5 py-1.5 rounded-xl">
                      <strong>{tr(lang, 'Motif :', 'السبب:')}</strong> {item.reason}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
                      <div className="p-2.5 bg-[#120f1e]/85 border border-violet-300/12 rounded-xl text-violet-100">
                        <span className="text-violet-300/60 font-sans font-bold uppercase block mb-1">
                          {tr(lang, 'Avant', 'قبل التعديل')}
                        </span>
                        <div>{tr(lang, 'Client :', 'الحريف:')} {item.before_data?.party_name}</div>
                        <div>{tr(lang, 'Net :', 'الصافي:')} {item.before_data?.net_weight_kg} {tr(lang, 'KG', 'كغ')}</div>
                        <div>{tr(lang, 'Total :', 'الإجمالي:')} {Number(item.before_data?.total_milling_fee_tnd || 0).toFixed(3)} {tr(lang, 'TND', 'د.ت')}</div>
                      </div>
                      <div className="p-2.5 bg-emerald-500/10 border border-emerald-400/25 rounded-xl text-emerald-100">
                        <span className="text-emerald-300 font-sans font-bold uppercase block mb-1">
                          {tr(lang, 'Après', 'بعد التعديل')}
                        </span>
                        <div>{tr(lang, 'Client :', 'الحريف:')} {item.after_data?.party_name}</div>
                        <div>{tr(lang, 'Net :', 'الصافي:')} {item.after_data?.net_weight_kg} {tr(lang, 'KG', 'كغ')}</div>
                        <div>{tr(lang, 'Total :', 'الإجمالي:')} {Number(item.after_data?.total_milling_fee_tnd || 0).toFixed(3)} {tr(lang, 'TND', 'د.ت')}</div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
    </ModalPortal>
  );
};

