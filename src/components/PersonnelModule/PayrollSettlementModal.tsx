import React, { useState } from 'react';
import { X, Wallet, CheckCircle, AlertCircle, RefreshCw, Calendar, Lock } from 'lucide-react';
import { Employee, SalaryAdvance, SalaryPayment } from '../../types/production';

import { Language, formatNumberLocalized, isRtlLang, tr } from '../../lib/i18n';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface PayrollSettlementModalProps {
  employee: Employee;
  periodMonth: string;
  monthAdvances: SalaryAdvance[];
  previousSettlements: SalaryPayment[];
  lang?: Language;
  onClose: () => void;
  onSubmit: (params: {
    employeeId: string;
    periodMonth: string;
    paymentDate: string;
    paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
    notes?: string;
  }) => Promise<void>;
}

export const PayrollSettlementModal: React.FC<PayrollSettlementModalProps> = ({
  employee,
  periodMonth,
  monthAdvances,
  previousSettlements,
  lang = 'fr',
  onClose,
  onSubmit,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const fmt3 = (v: number) =>
    formatNumberLocalized(v, lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

  const todayStr = getLocalTodayIsoDate();
  const [paymentDate, setPaymentDate] = useState(todayStr);
  const [paymentMode, setPaymentMode] = useState<'ESPECES' | 'CHEQUE' | 'VIREMENT'>('ESPECES');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const baseSalary = Number(employee.base_salary_tnd || 0);
  const totalAdvances = monthAdvances.reduce((sum, a) => sum + Number(a.amount_tnd || 0), 0);
  const previousPaid = previousSettlements.reduce(
    (sum, p) => sum + Number(p.net_paid_tnd || 0),
    0
  );
  const netToPay = Math.max(
    0,
    Math.round((baseSalary - totalAdvances - previousPaid) * 1000) / 1000
  );

  const alreadySettled = previousSettlements.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (alreadySettled) {
      setErrorMsg(
        tr(
          lang,
          'Ce mois ({month}) est déjà soldé pour {name}.',
          'تم خلاص شهر ({month}) للعامل {name} مسبقاً.',
          { month: periodMonth, name: employee.full_name }
        )
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        employeeId: employee.id,
        periodMonth,
        paymentDate: paymentDate || todayStr,
        paymentMode,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          tr(lang, 'Erreur lors de la clôture du salaire.', 'تعذر ختم وخلاص الراتب.')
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
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl shadow-2xl max-w-md w-full max-h-[92dvh] flex flex-col overflow-hidden erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 bg-[#1c1730]/95">
          <div className="w-10 h-1 rounded-full bg-violet-300/35" />
        </div>
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#1c1730]/95 border-b border-violet-300/12 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Wallet className="w-5 h-5 text-emerald-300" />
            <div>
              <h3 className="font-extrabold text-sm">
                {tr(lang, 'Règlement & Clôture de Paie', 'خلاص وختم الراتب الشهري')}
              </h3>
              <span className="text-[11px] text-violet-300/70">
                {employee.full_name} ({employee.code}) · {tr(lang, 'Mois', 'شهر')} {periodMonth}
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="p-2 hover:bg-white/[0.1] rounded-xl text-violet-300/70 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto flex-1 space-y-4 text-xs">
          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Live Pay Breakdown */}
          <div className="p-4 bg-[#151126]/80 rounded-2xl border border-violet-300/12 space-y-2 font-mono">
            <div className="flex justify-between">
              <span className="font-sans text-violet-200/75">
                {tr(lang, 'Salaire de Base Mensuel :', 'الأجر الشهري الأساسي :')}
              </span>
              <span className="font-bold text-white">
                {fmt3(baseSalary)} {cur}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-violet-200/75">
                {tr(
                  lang,
                  'Avances déduites ({count} bon(s)) :',
                  'التسبقات المخصومة ({count} وصل) :',
                  { count: monthAdvances.length }
                )}
              </span>
              <span className="font-bold text-amber-300">
                -{fmt3(totalAdvances)} {cur}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-violet-200/75">
                {tr(lang, 'Paiements précédents ({month}) :', 'مدفوعات سابقة ({month}) :', {
                  month: periodMonth,
                })}
              </span>
              <span className="font-bold text-violet-200/80">
                -{fmt3(previousPaid)} {cur}
              </span>
            </div>
            <div className="flex justify-between border-t border-violet-300/15 pt-2 text-sm">
              <span className="font-sans font-extrabold text-emerald-300">
                {tr(lang, 'Net à Payer :', 'الصافي للدفع :')}
              </span>
              <span className="font-black text-emerald-300 text-lg tabular-nums">
                {fmt3(netToPay)} {cur}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-violet-200/80 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-violet-300/70" />
                <span>{tr(lang, 'Date de Règlement *', 'تاريخ الخلاص *')}</span>
              </label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
              />
            </div>

            <div>
              <label className="block font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Mode de Règlement', 'طريقة الخلاص')}
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as any)}
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
              >
                <option value="ESPECES">{tr(lang, 'Espèces', 'نقداً (كاش)')}</option>
                <option value="CHEQUE">{tr(lang, 'Chèque', 'شيك')}</option>
                <option value="VIREMENT">{tr(lang, 'Virement', 'تحويل بنكي')}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-violet-200/80 mb-1">
              {tr(lang, 'Notes', 'ملاحظات')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={tr(lang, 'Solde de paie {month}', 'خلاص راتب شهر {month}', {
                month: periodMonth,
              })}
              className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
            />
          </div>

          <div className="p-3 bg-emerald-500/10 border border-emerald-400/25 rounded-xl flex items-start gap-2 text-[11px] text-emerald-200">
            <Lock className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
            <span>
              {tr(
                lang,
                "Règlement mensuel unique : cette opération génère un BON-PAY définitif, marque les avances du mois comme soldées et s'impute automatiquement en sortie de caisse.",
                'خلاص شهري وحيد: تُصدر هذه العملية وصل خلاص رسمي (BON-PAY) نهائياً، وتخصم تسبقات الشهر وتُسجّل آلياً كمصاريف خارجة من الصندوق.'
              )}
            </span>
          </div>

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-violet-300/12">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full font-semibold text-violet-100 cursor-pointer flex items-center justify-center"
            >
              {tr(lang, 'Annuler', 'إلغاء')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || alreadySettled}
              className="px-5 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-full font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isSubmitting ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle className="w-3.5 h-3.5" />
              )}
              <span>
                {tr(lang, 'Confirmer le Règlement ({amount} TND)', 'تأكيد الخلاص ({amount} د.ت)', {
                  amount: fmt3(netToPay),
                })}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
