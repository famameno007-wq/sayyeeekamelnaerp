import React, { useState } from 'react';
import { X, Banknote, CheckCircle, AlertCircle, RefreshCw, Calendar } from 'lucide-react';
import { Employee, SalaryAdvance, SalaryPayment } from '../../types/production';

import { Language, formatNumberLocalized, isRtlLang, tr } from '../../lib/i18n';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface AdvanceModalProps {
  employees: Employee[];
  preselectedEmployeeId?: string;
  salaryAdvances: SalaryAdvance[];
  salaryPayments: SalaryPayment[];
  lang?: Language;
  onClose: () => void;
  onSubmit: (params: {
    employeeId: string;
    amountTnd: number;
    advanceDate: string;
    paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
    notes?: string;
  }) => Promise<void>;
}

export const AdvanceModal: React.FC<AdvanceModalProps> = ({
  employees,
  preselectedEmployeeId,
  salaryAdvances,
  salaryPayments,
  lang = 'fr',
  onClose,
  onSubmit,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const fmt3 = (v: number) =>
    formatNumberLocalized(v, lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

  const activeEmployees = employees.filter((e) => e.is_active);
  const todayStr = getLocalTodayIsoDate();

  const [employeeId, setEmployeeId] = useState<string>(
    preselectedEmployeeId || activeEmployees[0]?.id || ''
  );
  const [advanceDate, setAdvanceDate] = useState<string>(todayStr);
  const [amountStr, setAmountStr] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<'ESPECES' | 'CHEQUE' | 'VIREMENT'>('ESPECES');
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const selectedEmployee = activeEmployees.find((e) => e.id === employeeId);
  const periodMonth = (advanceDate || todayStr).slice(0, 7);

  const monthSettlement = salaryPayments.find(
    (p) => p.employee_id === employeeId && p.period_month === periodMonth
  );
  const existingAdvances = salaryAdvances
    .filter((a) => a.employee_id === employeeId && a.period_month === periodMonth)
    .reduce((sum, a) => sum + Number(a.amount_tnd || 0), 0);

  const baseSalary = Number(selectedEmployee?.base_salary_tnd || 0);
  const maxRemaining = Math.max(0, Math.round((baseSalary - existingAdvances) * 1000) / 1000);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!employeeId) {
      setErrorMsg(
        tr(lang, 'Veuillez sélectionner un employé actif.', 'يرجى اختيار موظف مباشر.')
      );
      return;
    }
    if (monthSettlement) {
      setErrorMsg(
        tr(
          lang,
          'Le salaire du mois {month} est déjà soldé ({doc}).',
          'تم خلاص راتب شهر {month} مسبقاً ({doc}).',
          { month: periodMonth, doc: monthSettlement.doc_number }
        )
      );
      return;
    }

    const parsedAmount = Number(amountStr);
    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg(
        tr(
          lang,
          "Le montant de l'avance doit être strictement positif.",
          'مبلغ التسبقة يجب أن يكون موجباً.'
        )
      );
      return;
    }
    if (parsedAmount > maxRemaining + 0.001) {
      setErrorMsg(
        tr(
          lang,
          'Avance trop élevée : plafond disponible pour {month} = {max} TND.',
          'التسبقة مرتفعة جداً: السقف المتاح لشهر {month} هو {max} د.ت.',
          { month: periodMonth, max: fmt3(maxRemaining) }
        )
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        employeeId,
        amountTnd: Math.round(parsedAmount * 1000) / 1000,
        advanceDate: advanceDate || todayStr,
        paymentMode,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          tr(lang, "Erreur lors de l'enregistrement de l'avance.", 'تعذر تسجيل التسبقة.')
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
            <Banknote className="w-5 h-5 text-amber-300" />
            <div>
              <h3 className="font-extrabold text-sm">
                {tr(lang, 'Accorder une Avance sur Salaire', 'منح تسبقة على الراتب')}
              </h3>
              <span className="text-[11px] text-violet-300/70">
                {tr(
                  lang,
                  'Génère un bon horodaté BON-ADV déductible du mois',
                  'يصدر وصلاً مؤرخاً BON-ADV يُخصم من راتب الشهر'
                )}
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

          <div>
            <label className="block font-bold text-violet-200/80 mb-1">
              {tr(lang, 'Employé Bénéficiaire *', 'الموظف المستفيد *')}
            </label>
            <select
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
            >
              {activeEmployees.length === 0 ? (
                <option value="">{tr(lang, 'Aucun employé actif', 'لا يوجد موظف مباشر')}</option>
              ) : (
                activeEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name} ({emp.code}) · {tr(lang, 'Base:', 'الأساسي:')}{' '}
                    {fmt3(emp.base_salary_tnd)} {cur}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-violet-200/80 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-violet-300/70" />
                <span>{tr(lang, "Date de l'Avance *", 'تاريخ التسبقة *')}</span>
              </label>
              <input
                type="date"
                required
                value={advanceDate}
                onChange={(e) => setAdvanceDate(e.target.value)}
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
              />
            </div>

            <div>
              <label className="block font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Mode de Paiement', 'طريقة الدفع')}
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

          {selectedEmployee && (
            <div className="p-3.5 bg-amber-500/[0.08] rounded-2xl border border-amber-400/25 space-y-1.5 font-mono">
              <div className="flex justify-between">
                <span className="text-violet-200/80 font-sans">
                  {tr(lang, "Période d'imputation :", 'شهر الخصم :')}
                </span>
                <strong className="text-white">{periodMonth}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-violet-200/80 font-sans">
                  {tr(lang, 'Salaire de base :', 'الأجر الأساسي :')}
                </span>
                <span className="font-bold text-white">
                  {fmt3(baseSalary)} {cur}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-violet-200/80 font-sans">
                  {tr(lang, 'Avances déjà prises :', 'التسبقات المأخوذة مسبقاً :')}
                </span>
                <span className="font-bold text-amber-300">
                  {fmt3(existingAdvances)} {cur}
                </span>
              </div>
              <div className="flex justify-between border-t border-amber-400/25 pt-1.5">
                <span className="text-amber-200 font-sans font-bold">
                  {tr(lang, 'Plafond disponible :', 'السقف المتبقي المتاح :')}
                </span>
                <strong className="text-emerald-300">
                  {fmt3(maxRemaining)} {cur}
                </strong>
              </div>
              {monthSettlement && (
                <div className="text-rose-300 font-sans font-bold pt-1">
                  {tr(
                    lang,
                    '⚠ Paie de {month} déjà clôturée ({doc}).',
                    '⚠ راتب شهر {month} مختوم مسبقاً ({doc}).',
                    { month: periodMonth, doc: monthSettlement.doc_number }
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block font-bold text-violet-200/80 mb-1">
              {tr(lang, "Montant de l'Avance (TND) *", 'مبلغ التسبقة (د.ت) *')}
            </label>
            <input
              type="number"
              step="0.001"
              min="0.001"
              max={maxRemaining > 0 ? maxRemaining : undefined}
              required
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder={tr(lang, 'Ex: 200.000', 'مثال: 200.000')}
              className="w-full p-2.5 bg-amber-500/10 border border-amber-400/30 rounded-xl font-mono font-black text-base text-amber-200 placeholder-amber-200/40 focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:border-amber-400"
            />
          </div>

          <div>
            <label className="block font-semibold text-violet-200/80 mb-1">
              {tr(lang, 'Motif / Remarque', 'السبب / ملاحظة')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={tr(lang, 'Ex: Acompte quinzaine...', 'مثال: تسبقة نصف شهر...')}
              className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
            />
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
              disabled={isSubmitting || Boolean(monthSettlement) || activeEmployees.length === 0}
              className="px-5 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 bg-amber-500/90 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-full font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isSubmitting ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle className="w-3.5 h-3.5" />
              )}
              <span>{tr(lang, 'Valider & Émettre BON-ADV', 'تأكيد وإصدار وصل التسبقة')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
