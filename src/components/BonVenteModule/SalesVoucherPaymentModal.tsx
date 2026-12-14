import React, { useState } from 'react';
import {
  X,
  CheckCircle,
  DollarSign,
  AlertCircle,
  ShieldCheck,
  CreditCard,
  Banknote,
  FileText,
  Clock,
  Receipt,
} from 'lucide-react';
import {
  SalesVoucher,
  SalesVoucherPayment,
  SalesVoucherPaymentMode,
} from '../../types/production';
import {
  Language,
  tr,
  isRtlLang,
  formatDateLocalized,
  formatNumberLocalized,
  formatPaymentModeLabel,
  formatPaymentStatusLabel,
} from '../../lib/i18n';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { derivePaymentStatus, round3 } from '../../lib/statements';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

export interface SalesVoucherPaymentSubmitPayload {
  voucherId: string;
  amountTnd: number;
  paymentMode: SalesVoucherPaymentMode;
  reference?: string;
  paymentDate: string;
  notes?: string;
}

interface SalesVoucherPaymentModalProps {
  voucher: SalesVoucher;
  payments: SalesVoucherPayment[];
  legacyPayeFallback?: boolean;
  canPay?: boolean;
  currentOperator: string;
  lang: Language;
  onClose: () => void;
  onConfirmPayment: (payload: SalesVoucherPaymentSubmitPayload) => Promise<void>;
}

function formatDateSafe(val: string | null | undefined, lang: Language): string {
  if (!val) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    const [y, m, d] = val.split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = new Date(val);
  return Number.isNaN(dt.getTime()) ? val : formatDateLocalized(dt, lang);
}

export const SalesVoucherPaymentModal: React.FC<SalesVoucherPaymentModalProps> = ({
  voucher,
  payments,
  legacyPayeFallback = false,
  canPay = false,
  lang,
  onClose,
  onConfirmPayment,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const todayStr = getLocalTodayIsoDate();

  const sortedPayments = [...payments].sort((a, b) => {
    const dCmp = (b.payment_date || '').localeCompare(a.payment_date || '');
    if (dCmp !== 0) return dCmp;
    return (b.created_at || '').localeCompare(a.created_at || '');
  });

  const totalAmount = Math.max(0, round3(voucher.total_price_tnd));
  let paidAmount = round3(
    sortedPayments.reduce((sum, p) => sum + Math.max(0, Number(p.amount_tnd || 0)), 0)
  );
  if (
    sortedPayments.length === 0 &&
    (legacyPayeFallback || voucher.payment_status === 'PAYE') &&
    voucher.payment_status === 'PAYE'
  ) {
    paidAmount = totalAmount;
  }
  paidAmount = Math.min(totalAmount, paidAmount);
  const remaining = Math.max(0, round3(totalAmount - paidAmount));
  const computedStatus = derivePaymentStatus(totalAmount, paidAmount);

  const [paymentAmount, setPaymentAmount] = useState<number | ''>(remaining > 0 ? remaining : '');
  const [paymentMode, setPaymentMode] = useState<SalesVoucherPaymentMode>('ESPECES');
  const [paymentDate, setPaymentDate] = useState<string>(todayStr);
  const [reference, setReference] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const [showConfirm, setShowConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const numAmount = typeof paymentAmount === 'number' ? paymentAmount : 0;
  const allowPaymentForm = canPay && remaining > 0.001;

  const handleValidateClick = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (numAmount <= 0) {
      setErrorMessage(
        tr(
          lang,
          'Le montant encaissé doit être strictement supérieur à zéro.',
          'يجب أن يكون مبلغ الدفع أكبر من الصفر.'
        )
      );
      return;
    }

    if (numAmount > remaining + 0.001) {
      setErrorMessage(
        tr(
          lang,
          'Le montant saisi ({amount} TND) dépasse le reste dû ({remaining} TND).',
          'المبلغ المدخل ({amount} د.ت) يتجاوز المبلغ المتبقي على الحريف ({remaining} د.ت).',
          {
            amount: formatNumberLocalized(numAmount, lang, 3),
            remaining: formatNumberLocalized(remaining, lang, 3),
          }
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
        voucherId: voucher.id,
        amountTnd: round3(numAmount),
        paymentMode,
        reference: reference.trim() || undefined,
        paymentDate: paymentDate || todayStr,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: any) {
      setErrorMessage(
        err?.message ||
          tr(
            lang,
            'Erreur lors de l’enregistrement du règlement client.',
            'خطأ أثناء تسجيل الدفعة المالية.'
          )
      );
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
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-xl w-full overflow-hidden flex flex-col max-h-[92dvh] erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#1c1730]/95 shrink-0">
          <span className="w-10 h-1 rounded-full bg-white/25" />
        </div>
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#1c1730]/95 text-white border-b border-violet-300/12 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/20 border border-emerald-400/25 text-emerald-300 flex items-center justify-center font-bold shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-extrabold text-sm sm:text-base leading-tight text-white truncate">
                {allowPaymentForm
                  ? tr(
                      lang,
                      'Détails & Encaissement Bon de Vente',
                      'تفاصيل وصل البيع وتسجيل خلاص الحريف'
                    )
                  : tr(
                      lang,
                      'Détails du Bon de Vente & Encaissements',
                      'تفاصيل وصل البيع وسجل الدفعات'
                    )}
              </h2>
              <span className="text-[11px] text-violet-300 font-mono font-bold block truncate">
                {voucher.doc_number} · {voucher.client_name}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-9 h-9 shrink-0 flex items-center justify-center hover:bg-white/[0.08] rounded-lg text-violet-300/70 hover:text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!showConfirm ? (
          <form onSubmit={handleValidateClick} className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-5 flex-1 overflow-y-auto">
            {/* Voucher Metadata */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 bg-[#151126]/80 rounded-xl border border-violet-300/12 text-xs">
              <div>
                <span className="text-[10px] text-violet-300/60 font-bold uppercase block">
                  {tr(lang, 'Date', 'التاريخ')}
                </span>
                <span className="font-mono font-bold text-white">
                  {formatDateSafe(voucher.date, lang)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-violet-300/60 font-bold uppercase block">
                  {tr(lang, 'Client', 'الحريف')}
                </span>
                <span className="font-bold text-white truncate block">{voucher.client_name}</span>
              </div>
              <div>
                <span className="text-[10px] text-violet-300/60 font-bold uppercase block">
                  {tr(lang, 'Téléphone', 'الهاتف')}
                </span>
                <span className="font-mono font-bold text-violet-100" dir="ltr">
                  {voucher.client_phone || '-'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-violet-300/60 font-bold uppercase block">
                  {tr(lang, 'Articles', 'عدد الأصناف')}
                </span>
                <span className="font-mono font-bold text-violet-100">
                  {(voucher.items || []).length}
                </span>
              </div>
            </div>

            {/* Items Summary */}
            {(voucher.items || []).length > 0 && (
              <>
                <div className="md:hidden space-y-2">
                  {(voucher.items || []).map((item, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-[#151126]/80 border border-violet-300/15 rounded-xl flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-white truncate">{item.designation}</div>
                        <div className="text-[11px] font-mono text-violet-300/75 mt-0.5">
                          {Number(item.quantity).toFixed(3)} × {Number(item.unit_price_tnd).toFixed(3)} {cur}
                        </div>
                      </div>
                      <span className="font-mono font-black text-emerald-300 shrink-0 tabular-nums">
                        {Number(item.total_price_tnd).toFixed(3)} {cur}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="hidden md:block border border-violet-300/15 rounded-xl overflow-hidden text-xs">
                  <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} border-collapse`}>
                    <thead className="bg-[#251f3f]/90 text-[10px] uppercase font-black text-violet-200/80 border-b border-violet-300/12">
                      <tr>
                        <th className="py-2 px-3">{tr(lang, 'Désignation', 'الصنف')}</th>
                        <th className="py-2 px-3 text-end">{tr(lang, 'Qté', 'الكمية')}</th>
                        <th className="py-2 px-3 text-end">{tr(lang, 'P.U', 'س.و')}</th>
                        <th className="py-2 px-3 text-end">{tr(lang, 'Total', 'الإجمالي')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-violet-300/8">
                      {(voucher.items || []).map((item, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 px-3 font-semibold text-white">
                            {item.designation}
                          </td>
                          <td className="py-1.5 px-3 text-end font-mono text-violet-100" dir="ltr">
                            {formatNumberLocalized(Number(item.quantity), lang, 3)}
                          </td>
                          <td className="py-1.5 px-3 text-end font-mono text-violet-300/75" dir="ltr">
                            {formatNumberLocalized(Number(item.unit_price_tnd), lang, 3)}
                          </td>
                          <td className="py-1.5 px-3 text-end font-mono font-bold text-white" dir="ltr">
                            {formatNumberLocalized(Number(item.total_price_tnd), lang, 3)} {cur}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* Balance Breakdown */}
            <div className="grid grid-cols-3 gap-2 sm:gap-2.5 p-2.5 sm:p-3.5 bg-[#151126]/80 rounded-xl border border-violet-300/12 text-center">
              <div>
                <span className="text-[10px] text-violet-300/65 font-bold uppercase block">
                  {tr(lang, 'Total Facturé', 'إجمالي الفاتورة')}
                </span>
                <span className="font-mono text-xs sm:text-sm font-black text-white" dir="ltr">
                  {formatNumberLocalized(totalAmount, lang, 3)}
                </span>
                <span className="text-[9px] text-violet-300/50 block">{cur}</span>
              </div>

              <div>
                <span className="text-[10px] text-emerald-300 font-bold uppercase block">
                  {tr(lang, 'Déjà Encaissé', 'المبلغ المستخلص')}
                </span>
                <span className="font-mono text-xs sm:text-sm font-black text-emerald-300" dir="ltr">
                  {formatNumberLocalized(paidAmount, lang, 3)}
                </span>
                <span className="text-[9px] text-violet-300/50 block">{cur}</span>
              </div>

              <div
                className={`p-1.5 rounded-lg border ${
                  remaining > 0.001
                    ? 'bg-rose-500/12 border-rose-400/25'
                    : 'bg-emerald-500/12 border-emerald-400/25'
                }`}
              >
                <span
                  className={`text-[10px] font-extrabold uppercase block ${
                    remaining > 0.001 ? 'text-rose-300' : 'text-emerald-300'
                  }`}
                >
                  {tr(lang, 'Reste à Encaisser', 'المتبقي للتحصيل')}
                </span>
                <span
                  className={`font-mono text-xs sm:text-sm font-black ${
                    remaining > 0.001 ? 'text-rose-200' : 'text-emerald-200'
                  }`}
                  dir="ltr"
                >
                  {formatNumberLocalized(remaining, lang, 3)}
                </span>
                <span className="text-[9px] font-bold block text-violet-300/70">
                  {formatPaymentStatusLabel(computedStatus, lang)}
                </span>
              </div>
            </div>

            {voucher.notes && (
              <div className="p-2.5 bg-amber-500/10 border border-amber-400/25 rounded-lg text-xs text-amber-200">
                <span className="font-bold">{tr(lang, 'Notes :', 'ملاحظات:')} </span>
                <span>{voucher.notes}</span>
              </div>
            )}

            {/* Payment History */}
            <div className="border border-violet-300/15 rounded-xl p-3.5 bg-[#151126]/70">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-extrabold text-violet-200 uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-400" />
                  <span>
                    {tr(
                      lang,
                      'Historique des Encaissements ({count})',
                      'سجل الدفعات المسجلة ({count})',
                      { count: sortedPayments.length }
                    )}
                  </span>
                </span>
              </div>

              {sortedPayments.length > 0 ? (
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                  {sortedPayments.map((p, idx) => (
                    <div
                      key={p.id || idx}
                      className="p-2 bg-[#1c1730]/90 rounded-lg border border-violet-300/12 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-black text-emerald-300" dir="ltr">
                            +{formatNumberLocalized(Number(p.amount_tnd), lang, 3)} {cur}
                          </span>
                          <span className="text-violet-200/80 font-semibold">
                            ({formatPaymentModeLabel(p.payment_mode, lang)})
                          </span>
                          {p.reference && (
                            <span className="px-1.5 py-0.5 bg-white/[0.06] border border-violet-300/15 rounded font-mono text-[10px] text-violet-200">
                              {p.reference}
                            </span>
                          )}
                        </div>
                        {p.notes && <p className="text-[10px] text-violet-300/60 mt-0.5">{p.notes}</p>}
                      </div>
                      <div className="text-end shrink-0">
                        <span className="text-violet-100 font-mono text-[10px] font-bold block">
                          {formatDateSafe(p.payment_date, lang)}
                        </span>
                        <span className="text-[9px] text-violet-300/50">{p.operator}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-violet-300/50 italic py-2">
                  {tr(
                    lang,
                    'Aucun encaissement enregistré pour ce bon de vente.',
                    'لا توجد أي دفعات مسجلة على هذا الوصل حتى الآن.'
                  )}
                </p>
              )}
            </div>

            {errorMessage && (
              <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-300" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Payment Form when remaining > 0 and authorized */}
            {allowPaymentForm && (
              <div className="pt-2 border-t border-violet-300/12 space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-violet-100 flex items-center gap-1.5">
                      <Banknote className="w-4 h-4 text-emerald-400" />
                      <span>
                        {tr(lang, 'Nouvel Encaissement (TND) *', 'مبلغ الدفعة الجديدة (د.ت) *')}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setPaymentAmount(remaining)}
                      className="text-[11px] text-emerald-300 hover:text-emerald-200 font-bold underline cursor-pointer"
                    >
                      {tr(
                        lang,
                        'Solder le reste ({remaining} TND)',
                        'خلاص كامل المتبقي ({remaining} د.ت)',
                        { remaining: formatNumberLocalized(remaining, lang, 3) }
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
                      onChange={(e) =>
                        setPaymentAmount(e.target.value === '' ? '' : Number(e.target.value))
                      }
                      placeholder="0.000"
                      className="w-full px-3.5 py-2.5 bg-[#120f1e]/90 border border-violet-300/20 focus:border-violet-400 focus:ring-2 focus:ring-violet-500/30 rounded-xl text-base font-mono font-black text-white placeholder-violet-300/40 outline-none transition"
                    />
                    <span
                      className={`absolute ${
                        isRtl ? 'left-3.5' : 'right-3.5'
                      } top-1/2 -translate-y-1/2 font-mono text-xs font-bold text-violet-300/60`}
                    >
                      {cur}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-violet-100 mb-2">
                    {tr(lang, 'Mode de Règlement *', 'طريقة الدفع *')}
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    {[
                      { id: 'ESPECES', label: tr(lang, 'Espèces', 'نقداً'), icon: Banknote },
                      { id: 'CHEQUE', label: tr(lang, 'Chèque', 'صك بنكي'), icon: CreditCard },
                      { id: 'VIREMENT', label: tr(lang, 'Virement', 'تحويل بنكي'), icon: FileText },
                      { id: 'A_TERME', label: tr(lang, 'Autre / Terme', 'دفعة أخرى'), icon: DollarSign },
                    ].map((m) => {
                      const Icon = m.icon;
                      const isSel = paymentMode === m.id;
                      return (
                        <button
                          type="button"
                          key={m.id}
                          onClick={() => setPaymentMode(m.id as SalesVoucherPaymentMode)}
                          className={`p-2.5 rounded-xl border text-center flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                            isSel
                              ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200 font-bold shadow-xs'
                              : 'bg-white/[0.04] border-violet-300/15 text-violet-200/75 hover:bg-white/[0.08]'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 ${isSel ? 'text-emerald-300' : 'text-violet-300/50'}`}
                          />
                          <span className="text-[11px] leading-tight">{m.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                      {tr(lang, 'Date d’Encaissement *', 'تاريخ الدفع *')}
                    </label>
                    <input
                      type="date"
                      required
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-medium text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                      {tr(lang, 'Référence (N° Chèque / Virement)', 'المرجع (رقم الصك / التحويل)')}
                    </label>
                    <input
                      type="text"
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                      placeholder={tr(lang, 'N° Chèque, banque...', 'رقم الصك أو التحويل...')}
                      className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Notes du paiement (optionnel)', 'ملاحظات الدفع (اختياري)')}
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={tr(lang, 'Ex: Acompte client...', 'مثال: تسبقة / دفعة أولى...')}
                    className="w-full p-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-3 border-t border-violet-300/12">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 bg-white/[0.05] hover:bg-white/[0.1] border border-violet-300/18 text-violet-100 rounded-full text-xs font-semibold transition cursor-pointer min-h-[42px]"
              >
                {allowPaymentForm ? tr(lang, 'Annuler', 'إلغاء') : tr(lang, 'Fermer', 'إغلاق')}
              </button>
              {allowPaymentForm && (
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-bold flex items-center justify-center gap-1.5 shadow-md transition active:scale-95 cursor-pointer min-h-[42px]"
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>{tr(lang, 'Enregistrer l’Encaissement', 'تسجيل الدفعة بالصندوق')}</span>
                </button>
              )}
            </div>
          </form>
        ) : (
          <div className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1 space-y-5 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center mx-auto">
              <ShieldCheck className="w-8 h-8" />
            </div>

            <div>
              <h3 className="text-base font-extrabold text-white">
                {tr(
                  lang,
                  'Confirmer cet encaissement client ?',
                  'هل تؤكد استلام هذا المبلغ وإيداعه بالصندوق؟'
                )}
              </h3>
              <p className="text-xs text-violet-200/75 mt-1 max-w-sm mx-auto">
                {tr(
                  lang,
                  'Ce règlement sera enregistré dans le journal de Caisse pour le bon {doc} et recalculera automatiquement le solde du client.',
                  'سيتم تسجيل المبلغ بالصندوق وتحديث رصيد الحريف على وصل {doc}.',
                  { doc: voucher.doc_number }
                )}
              </p>
            </div>

            <div
              className={`p-4 bg-emerald-500/10 rounded-xl border border-emerald-400/25 max-w-sm mx-auto ${
                isRtl ? 'text-right' : 'text-left'
              } space-y-1.5 text-xs`}
            >
              <div className="flex justify-between">
                <span className="text-violet-300/70">{tr(lang, 'Client :', 'الحريف:')}</span>
                <span className="font-bold text-white">{voucher.client_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-violet-300/70">{tr(lang, 'Montant encaissé :', 'المبلغ المدفوع:')}</span>
                <span className="font-mono font-black text-emerald-300" dir="ltr">
                  +{formatNumberLocalized(numAmount, lang, 3)} {cur}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-violet-300/70">{tr(lang, 'Mode :', 'طريقة الدفع:')}</span>
                <span className="font-semibold text-violet-100">
                  {formatPaymentModeLabel(paymentMode, lang)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-violet-300/70">{tr(lang, 'Date :', 'التاريخ:')}</span>
                <span className="font-mono text-violet-100">{formatDateSafe(paymentDate, lang)}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-emerald-400/20">
                <span className="text-violet-200 font-bold">
                  {tr(lang, 'Nouveau reste dû :', 'الباقي الجديد على الحريف:')}
                </span>
                <span className="font-mono font-black text-rose-300" dir="ltr">
                  {formatNumberLocalized(Math.max(0, round3(remaining - numAmount)), lang, 3)} {cur}
                </span>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-center gap-2.5 sm:gap-3 pt-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowConfirm(false)}
                className="px-4 py-2.5 bg-white/[0.05] hover:bg-white/[0.1] border border-violet-300/18 text-violet-100 rounded-full text-xs font-semibold transition cursor-pointer min-h-[42px]"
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
