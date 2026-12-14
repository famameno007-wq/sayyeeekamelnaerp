import React, { useState } from 'react';
import { X, Users, CheckCircle, AlertCircle, RefreshCw } from 'lucide-react';
import { Employee } from '../../types/production';

import { Language, isRtlLang, tr } from '../../lib/i18n';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

export interface EmployeeFormPayload {
  full_name: string;
  phone?: string | null;
  role_title: string;
  base_salary_tnd: number;
  hire_date: string;
  is_active: boolean;
  notes?: string | null;
}

interface EmployeeModalProps {
  employee?: Employee | null;
  lang?: Language;
  onClose: () => void;
  onSubmit: (payload: EmployeeFormPayload) => Promise<void>;
}

export const EmployeeModal: React.FC<EmployeeModalProps> = ({
  employee,
  lang = 'fr',
  onClose,
  onSubmit,
}) => {
  const isRtl = isRtlLang(lang);
  const todayStr = getLocalTodayIsoDate();

  const [fullName, setFullName] = useState(employee?.full_name || '');
  const [phone, setPhone] = useState(employee?.phone || '');
  const [roleTitle, setRoleTitle] = useState(employee?.role_title || 'Opérateur Presse');
  const [baseSalary, setBaseSalary] = useState<string>(
    employee ? String(employee.base_salary_tnd) : '1200'
  );
  const [hireDate, setHireDate] = useState(employee?.hire_date?.slice(0, 10) || todayStr);
  const [isActive, setIsActive] = useState<boolean>(employee ? employee.is_active : true);
  const [notes, setNotes] = useState(employee?.notes || '');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const parsedSalary = Number(baseSalary);
    if (!fullName.trim()) {
      setErrorMsg(
        tr(lang, "Le nom complet de l'employé est obligatoire.", 'الاسم الكامل للعامل إجباري.')
      );
      return;
    }
    if (!roleTitle.trim()) {
      setErrorMsg(tr(lang, 'Le poste / fonction est obligatoire.', 'الخطة أو الوظيفة إجبارية.'));
      return;
    }
    if (Number.isNaN(parsedSalary) || parsedSalary <= 0) {
      setErrorMsg(
        tr(
          lang,
          'Le salaire de base mensuel doit être strictement supérieur à zéro.',
          'الأجر الشهري الأساسي يجب أن يفوق الصفر.'
        )
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        full_name: fullName.trim(),
        phone: phone.trim() || null,
        role_title: roleTitle.trim(),
        base_salary_tnd: Math.round(parsedSalary * 1000) / 1000,
        hire_date: hireDate || todayStr,
        is_active: isActive,
        notes: notes.trim() || null,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          tr(lang, "Erreur lors de l'enregistrement de l'employé.", 'تعذر تسجيل بطاقة الموظف.')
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
            <Users className="w-5 h-5 text-amber-300" />
            <div>
              <h3 className="font-extrabold text-sm">
                {employee
                  ? tr(lang, 'Modifier Employé ({code})', 'تعديل الموظف ({code})', {
                      code: employee.code,
                    })
                  : tr(lang, 'Nouvel Employé', 'عامل / موظف جديد')}
              </h3>
              <span className="text-[11px] text-violet-300/70">
                {tr(
                  lang,
                  'Fiche salarié & base de paie mensuelle',
                  'بطاقة العامل وقاعدة الراتب الشهري'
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
              {tr(lang, 'Nom Complet *', 'الاسم الكامل *')}
            </label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder={tr(lang, 'Ex: Sami Ben Amor', 'مثال: سامي بن عمر')}
              className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-semibold text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Poste / Fonction *', 'الخطة / الوظيفة *')}
              </label>
              <input
                type="text"
                required
                value={roleTitle}
                onChange={(e) => setRoleTitle(e.target.value)}
                placeholder={tr(lang, 'Ex: Opérateur Presse', 'مثال: مشغّل المعصرة')}
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-medium text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
              />
            </div>
            <div>
              <label className="block font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Téléphone', 'الهاتف')}
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+216 ..."
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Salaire de Base Mensuel (TND) *', 'الأجر الشهري الأساسي (د.ت) *')}
              </label>
              <input
                type="number"
                step="0.001"
                min="1"
                required
                value={baseSalary}
                onChange={(e) => setBaseSalary(e.target.value)}
                className="w-full p-2.5 bg-amber-500/10 border border-amber-400/30 rounded-xl font-mono font-black text-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-400/30 focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block font-bold text-violet-200/80 mb-1">
                {tr(lang, "Date d'Embauche *", 'تاريخ الانتداب *')}
              </label>
              <input
                type="date"
                required
                value={hireDate}
                onChange={(e) => setHireDate(e.target.value)}
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
              />
            </div>
          </div>

          {employee && (
            <label className="flex items-center justify-between p-3 bg-[#151126]/80 rounded-xl border border-violet-300/15 cursor-pointer">
              <span className="font-bold text-violet-100">
                {tr(lang, 'Employé actif dans la paie', 'عامل مباشر ضمن كشف الرواتب')}
              </span>
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 accent-emerald-500 rounded"
              />
            </label>
          )}

          <div>
            <label className="block font-semibold text-violet-200/80 mb-1">
              {tr(lang, 'Notes', 'ملاحظات')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={tr(lang, 'Observations RH...', 'ملاحظات إدارية...')}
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
              disabled={isSubmitting}
              className="erp-pill-cta px-5 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 disabled:opacity-50 text-white rounded-full font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isSubmitting ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle className="w-3.5 h-3.5" />
              )}
              <span>
                {employee
                  ? tr(lang, 'Enregistrer', 'حفظ')
                  : tr(lang, "Créer l'Employé", 'إنشاء بطاقة الموظف')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
