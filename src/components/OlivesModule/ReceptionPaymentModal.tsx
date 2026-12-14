import React, { useState } from 'react';
import { X, CheckCircle, DollarSign, AlertCircle, ShieldCheck, CreditCard, Banknote, FileText } from 'lucide-react';
import { OliveReception } from '../../types/production';
import { Language, tr, isRtlLang, formatPaymentModeLabel } from '../../lib/i18n';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

export interface ReceptionPaymentSubmitPayload {
  receptionId: string;
  amountTnd: number;
  paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'NATURE';
  reference?: string;
  paymentDate: string;
  notes?: string;
}

interface ReceptionPaymentModalProps {
  reception: OliveReception;
  currentOperator: string;
  lang: Language;
  onClose: () => void;
  onConfirmPayment: (payload: ReceptionPaymentSubmitPayload) => Promise<void>;
}

export const ReceptionPaymentModal: React.FC<ReceptionPaymentModalProps> = ({
  reception,
  lang,
  onClose,
  onConfirmPayment,
}) => {
  const isRtl = isRtlLang(lang);
  const remaining = Math.max(0, reception.remaining_amount_tnd);
  const todayStr = getLocalTodayIsoDate();

  const [paymentAmount, setPaymentAmount] = useState<number | ''>(remaining > 0 ? remaining : '');
  const [paymentMode, setPaymentMode] = useState<'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'NATURE'>('ESPECES');
  const [paymentDate, setPaymentDate] = useState<string>(todayStr);
  const [reference, setReference] = useState<string>('');
  const [notes] = useState<string>('');

  const [showConfirm, setShowConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const numAmount = typeof paymentAmount === 'number' ? paymentAmount : 0;

  const handleValidateClick = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (numAmount <= 0) {
      setErrorMessage(tr(lang, 'Le montant du règlement doit être strictement supérieur à zéro.', 'يجب أن يكون مبلغ الدفع أكبر من الصفر.'));
      return;
    }

    if (numAmount > remaining + 0.0001) {
      setErrorMessage(
        tr(
          lang,
          'Le montant saisi ({amount} TND) dépasse le reste à payer ({remaining} TND).',
          'المبلغ المدخل ({amount} د.ت) يتجاوز الباقي المطلوب ({remaining} د.ت).',
          { amount: numAmount.toFixed(3), remaining: remaining.toFixed(3) }
        )
      );
      return;
    }

    setShowConfirm(true);
  };

  const handleFinalSubmit = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await onConfirmPayment({
        receptionId: reception.id,
        amountTnd: Math.round(numAmount * 1000) / 1000,
        paymentMode,
        reference: reference.trim() || undefined,
        paymentDate: paymentDate || todayStr,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || tr(lang, 'Erreur lors de l’enregistrement du paiement.', 'خطأ أثناء تسجيل الدفع.'));
      setIsSubmitting(false);
      setShowConfirm(false);
    }
  };

  return (
    <ModalPortal>
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-lg w-full overflow-hidden flex flex-col max-h-[92dvh] erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#1c1730]/95 shrink-0">
          <span className="w-10 h-1 rounded-full bg-white/25" />
        </div>
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#1c1730]/95 text-white border-b border-violet-300/12 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center font-bold shrink-0">
              <DollarSign className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-extrabold text-sm sm:text-base leading-tight truncate">
                {tr(lang, 'Règlement Bon de Réception', 'تسجيل خلاص وصل الاستلام')}
              </h2>
              <span className="text-[11px] text-violet-300 font-mono font-bold block truncate">
                {reception.ticket_number} · {reception.party_name}
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isSubmitting}
            className="w-9 h-9 shrink-0 flex items-center justify-center hover:bg-white/10 rounded-xl text-violet-300/70 hover:text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!showConfirm ? (
          <form onSubmit={handleValidateClick} className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1 space-y-5">
            <div className="grid grid-cols-3 gap-2.5 p-3.5 bg-white/[0.04] rounded-2xl border border-violet-300/12 text-center">
              <div>
                <span className="text-[10px] text-violet-300/70 font-bold uppercase block">
                  {tr(lang, 'Total à Payer', 'المبلغ المطلوب')}
                </span>
                <span className="font-mono tabular-nums text-xs sm:text-sm font-black text-white">
                  {reception.total_milling_fee_tnd.toFixed(3)}
                </span>
                <span className="text-[9px] text-violet-300/55 block">{tr(lang, 'TND', 'د.ت')}</span>
              </div>

              <div>
                <span className="text-[10px] text-emerald-300 font-bold uppercase block">
                  {tr(lang, 'Déjà Encaissé', 'المقبوض سابقاً')}
                </span>
                <span className="font-mono tabular-nums text-xs sm:text-sm font-black text-emerald-300">
                  {reception.paid_amount_tnd.toFixed(3)}
                </span>
                <span className="text-[9px] text-violet-300/55 block">{tr(lang, 'TND', 'د.ت')}</span>
              </div>

              <div className="bg-amber-500/15 p-1.5 rounded-xl border border-amber-400/30">
                <span className="text-[10px] text-amber-200 font-extrabold uppercase block">
                  {tr(lang, 'Reste à Payer', 'الباقي للخلاص')}
                </span>
                <span className="font-mono tabular-nums text-xs sm:text-sm font-black text-amber-200">{remaining.toFixed(3)}</span>
                <span className="text-[9px] text-amber-300/80 font-bold block">{tr(lang, 'TND', 'د.ت')}</span>
              </div>
            </div>

            {errorMessage && (
              <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-rose-100 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-300" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-violet-100 flex items-center gap-1.5">
                  <Banknote className="w-4 h-4 text-emerald-300" />
                  <span>{tr(lang, 'Montant du Règlement (TND) *', 'مبلغ الدفعة (د.ت) *')}</span>
                </label>
                <button
                  type="button"
                  onClick={() => setPaymentAmount(remaining)}
                  className="text-[11px] text-emerald-300 hover:text-emerald-200 font-bold underline cursor-pointer"
                >
                  {tr(
                    lang,
                    'Régler la totalité ({amount} TND)',
                    'خلاص كامل الباقي ({amount} د.ت)',
                    { amount: remaining.toFixed(3) }
                  )}
                </button>
              </div>
              <div className="relative">
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  max={remaining}
                  required
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="0.000"
                  className="w-full px-3.5 py-2.5 bg-[#120f1e]/90 border border-violet-300/20 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/25 rounded-xl text-base font-mono font-black text-white outline-none transition"
                />
                <span className={`absolute ${isRtl ? 'left-3.5' : 'right-3.5'} top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-violet-300/60`}>
                  {tr(lang, 'TND', 'د.ت')}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-violet-100 mb-2">
                {tr(lang, 'Mode de Règlement *', 'طريقة الدفع *')}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                {[
                  { id: 'ESPECES', label: formatPaymentModeLabel('ESPECES', lang), icon: Banknote },
                  { id: 'CHEQUE', label: formatPaymentModeLabel('CHEQUE', lang), icon: CreditCard },
                  { id: 'VIREMENT', label: formatPaymentModeLabel('VIREMENT', lang), icon: FileText },
                  { id: 'NATURE', label: formatPaymentModeLabel('NATURE_HUILE', lang), icon: DollarSign },
                ].map((m) => {
                  const Icon = m.icon;
                  const isSel = paymentMode === m.id;
                  return (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => setPaymentMode(m.id as any)}
                      className={`p-2.5 rounded-xl border text-center flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                        isSel
                          ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200 font-bold shadow-xs'
                          : 'bg-white/[0.04] border-violet-300/12 text-violet-200/75 hover:bg-white/[0.08]'
                      }`}
                    >
                      <Icon className={`w-4 h-4 ${isSel ? 'text-emerald-300' : 'text-violet-300/60'}`} />
                      <span className="text-[11px] leading-tight">{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Date de Paiement *', 'تاريخ الخلاص *')}
                </label>
                <input
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-medium text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Réf. Chèque / Virement', 'مرجع الصك / التحويل')}
                </label>
                <input
                  type="text"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder={tr(lang, 'N° Chèque, banque...', 'رقم الصك، البنك...')}
                  className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40"
                />
              </div>
            </div>

            {reception.payments && reception.payments.length > 0 && (
              <div className="pt-2 border-t border-violet-300/12">
                <span className="text-[11px] font-bold text-violet-200/80 block mb-1.5 uppercase">
                  {tr(
                    lang,
                    'Historique des versements précédents ({count})',
                    'سجل الدفعات السابقة ({count})',
                    { count: reception.payments.length }
                  )}
                </span>
                <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
                  {reception.payments.map((p, idx) => (
                    <div
                      key={p.id || idx}
                      className="p-2 bg-white/[0.04] rounded-xl border border-violet-300/12 flex items-center justify-between text-[11px]"
                    >
                      <div>
                        <span className="font-mono font-bold text-emerald-300">
                          {p.amount_tnd.toFixed(3)} {tr(lang, 'TND', 'د.ت')}
                        </span>
                        <span className="text-violet-300/70 mx-2">({formatPaymentModeLabel(p.payment_mode, lang)})</span>
                      </div>
                      <span className="text-violet-300/65 font-mono text-[10px]">{p.payment_date}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-3 border-t border-violet-300/12">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 border border-violet-300/20 hover:bg-white/[0.08] text-violet-100 rounded-full text-xs font-semibold transition cursor-pointer min-h-[42px]"
              >
                {tr(lang, 'Annuler', 'إلغاء')}
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-bold flex items-center justify-center gap-1.5 shadow-md transition active:scale-95 cursor-pointer min-h-[42px]"
              >
                <CheckCircle className="w-4 h-4" />
                <span>{tr(lang, 'Valider le Règlement', 'تثبيت الخلاص')}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1 space-y-5 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 flex items-center justify-center mx-auto">
              <ShieldCheck className="w-8 h-8" />
            </div>

            <div>
              <h3 className="text-base font-extrabold text-white">
                {tr(lang, 'Confirmer l’enregistrement du paiement ?', 'هل تؤكد تسجيل هذه الدفعة؟')}
              </h3>
              <p className="text-xs text-violet-200/75 mt-1 max-w-sm mx-auto">
                {tr(
                  lang,
                  'Ce règlement sera immédiatement consigné dans la caisse de l’huilerie et imputé au bon {ticket}.',
                  'سيتم إضافة هذا المبلغ فوراً إلى الصندوق واحتسابه في الوصل {ticket}.',
                  { ticket: reception.ticket_number }
                )}
              </p>
            </div>

            <div className={`p-4 bg-emerald-500/10 rounded-2xl border border-emerald-400/25 max-w-sm mx-auto ${isRtl ? 'text-right' : 'text-left'} space-y-1.5 text-xs`}>
              <div className="flex justify-between">
                <span className="text-violet-200/75">{tr(lang, 'Montant versé :', 'المبلغ المدفوع:')}</span>
                <span className="font-mono font-black text-emerald-300">
                  {numAmount.toFixed(3)} {tr(lang, 'TND', 'د.ت')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-violet-200/75">{tr(lang, 'Mode :', 'طريقة الدفع:')}</span>
                <span className="font-semibold text-white">{formatPaymentModeLabel(paymentMode, lang)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-violet-200/75">{tr(lang, 'Date :', 'التاريخ:')}</span>
                <span className="font-mono text-white">{paymentDate}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-emerald-400/20">
                <span className="text-violet-100 font-bold">{tr(lang, 'Nouveau reste à payer :', 'الباقي بعد الدفع:')}</span>
                <span className="font-mono font-black text-amber-300">
                  {Math.max(0, remaining - numAmount).toFixed(3)} {tr(lang, 'TND', 'د.ت')}
                </span>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-center gap-2.5 sm:gap-3 pt-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowConfirm(false)}
                className="px-4 py-2.5 border border-violet-300/20 hover:bg-white/[0.08] text-violet-100 rounded-full text-xs font-semibold transition cursor-pointer min-h-[42px]"
              >
                {tr(lang, 'Modifier', 'تعديل')}
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleFinalSubmit}
                className="px-6 py-2.5 bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-full text-xs font-bold flex items-center justify-center gap-2 shadow-md transition active:scale-95 cursor-pointer min-h-[42px]"
              >
                {isSubmitting ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>{tr(lang, 'Enregistrement...', 'جاري التسجيل...')}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-4 h-4" />
                    <span>{tr(lang, 'Confirmer Définitivement', 'تأكيد نهائي')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
    </ModalPortal>
  );
};

