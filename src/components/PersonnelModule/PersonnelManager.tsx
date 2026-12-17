import React, { useState } from 'react';
import {
  Users,
  Plus,
  Banknote,
  Wallet,
  Printer,
  Receipt,
  FileSpreadsheet,
  Edit3,
  CheckCircle2,
  Clock,
  Calendar,
} from 'lucide-react';
import { Employee, SalaryAdvance, SalaryPayment } from '../../types/production';
import {
  Language,
  formatDateLocalized,
  formatNumberLocalized,
  isRtlLang,
  tr,
} from '../../lib/i18n';
import { EmployeeModal, EmployeeFormPayload } from './EmployeeModal';
import { AdvanceModal } from './AdvanceModal';
import { PayrollSettlementModal } from './PayrollSettlementModal';

interface PersonnelManagerProps {
  employees: Employee[];
  salaryAdvances: SalaryAdvance[];
  salaryPayments: SalaryPayment[];
  canCreate?: boolean;
  canEdit?: boolean;
  canPay?: boolean;
  canExport?: boolean;
  lang: Language;
  onCreateEmployee: (payload: EmployeeFormPayload) => Promise<void>;
  onUpdateEmployee: (id: string, payload: EmployeeFormPayload) => Promise<void>;
  onRecordAdvance: (params: {
    employeeId: string;
    amountTnd: number;
    advanceDate: string;
    paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
    notes?: string;
  }) => Promise<SalaryAdvance>;
  onRecordSettlement: (params: {
    employeeId: string;
    periodMonth: string;
    paymentDate: string;
    paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
    notes?: string;
  }) => Promise<SalaryPayment>;
  onPrintAdvance: (adv: SalaryAdvance) => void;
  onPrintAdvanceRP80?: (adv: SalaryAdvance) => void;
  onPrintSettlement: (pay: SalaryPayment) => void;
  onPrintSettlementRP80?: (pay: SalaryPayment) => void;
  onExportExcel: () => void;
}

function formatDateSafe(val: string | null | undefined, lang: Language): string {
  if (!val) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    const [y, m, d] = val.split('-');
    return `${d}/${m}/${y}`;
  }
  return formatDateLocalized(val, lang);
}

export const PersonnelManager: React.FC<PersonnelManagerProps> = ({
  employees,
  salaryAdvances,
  salaryPayments,
  canCreate = false,
  canEdit = false,
  canPay = false,
  canExport = false,
  lang = 'fr',
  onCreateEmployee,
  onUpdateEmployee,
  onRecordAdvance,
  onRecordSettlement,
  onPrintAdvance,
  onPrintAdvanceRP80,
  onPrintSettlement,
  onPrintSettlementRP80,
  onExportExcel,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const fmt3 = (v: number) =>
    formatNumberLocalized(v, lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

  const currentMonthStr = new Date().toISOString().slice(0, 7);
  const [periodMonth, setPeriodMonth] = useState<string>(currentMonthStr);
  const [activeTab, setActiveTab] = useState<'PAYROLL' | 'EMPLOYEES' | 'HISTORY'>('PAYROLL');

  const [isEmpModalOpen, setIsEmpModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [advanceModalPreselectId, setAdvanceModalPreselectId] = useState<string | undefined>(
    undefined
  );
  const [isAdvanceModalOpen, setIsAdvanceModalOpen] = useState(false);
  const [settlingEmployee, setSettlingEmployee] = useState<Employee | null>(null);

  const activeEmployees = employees.filter((e) => e.is_active);
  const monthAdvances = salaryAdvances.filter((a) => a.period_month === periodMonth);
  const monthPayments = salaryPayments.filter((p) => p.period_month === periodMonth);

  const totalBasePayroll = activeEmployees.reduce(
    (sum, e) => sum + Number(e.base_salary_tnd || 0),
    0
  );
  const totalMonthAdvances = monthAdvances.reduce(
    (sum, a) => sum + Number(a.amount_tnd || 0),
    0
  );
  const totalMonthNetPaid = monthPayments.reduce(
    (sum, p) => sum + Number(p.net_paid_tnd || 0),
    0
  );

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] sm:text-xs text-violet-200/75 font-medium block">
              {tr(lang, 'Effectif Actif', 'الموظفون المباشرون')}
            </span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-white mt-0.5 block">
              {formatNumberLocalized(activeEmployees.length, lang)} /{' '}
              {formatNumberLocalized(employees.length, lang)}
            </span>
          </div>
          <div className="p-2 sm:p-2.5 bg-violet-500/15 border border-violet-400/25 text-violet-300 rounded-xl shrink-0">
            <Users className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] sm:text-xs text-violet-200/75 font-medium block">
              {tr(lang, 'Masse Salariale', 'إجمالي الأجور')}
            </span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-white mt-0.5 block">
              {fmt3(totalBasePayroll)}{' '}
              <span className="text-[11px] sm:text-xs font-normal text-violet-300/65">{cur}</span>
            </span>
          </div>
          <div className="p-2 sm:p-2.5 bg-violet-500/15 border border-violet-400/25 text-violet-300 rounded-xl shrink-0">
            <Wallet className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl border-amber-400/20 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] sm:text-xs text-violet-200/75 font-medium block">
              {tr(lang, 'Avances ({month})', 'التسبقات ({month})', { month: periodMonth })}
            </span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-amber-300 mt-0.5 block">
              {fmt3(totalMonthAdvances)}{' '}
              <span className="text-[11px] sm:text-xs font-normal text-amber-200/70">{cur}</span>
            </span>
          </div>
          <div className="p-2 sm:p-2.5 bg-amber-500/15 border border-amber-400/25 text-amber-300 rounded-xl shrink-0">
            <Banknote className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl border-emerald-400/20 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] sm:text-xs text-violet-200/75 font-medium block">
              {tr(lang, 'Soldes Versés', 'الرواتب الخالصة')}
            </span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-emerald-300 mt-0.5 block">
              {fmt3(totalMonthNetPaid)}{' '}
              <span className="text-[11px] sm:text-xs font-normal text-emerald-200/70">{cur}</span>
            </span>
          </div>
          <div className="p-2 sm:p-2.5 bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 rounded-xl shrink-0">
            <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="erp-glass-card p-3.5 sm:p-4 rounded-2xl flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none flex-nowrap pb-1">
          <button
            type="button"
            onClick={() => setActiveTab('PAYROLL')}
            className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold transition cursor-pointer ${
              activeTab === 'PAYROLL'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
            }`}
          >
            {tr(lang, 'Paie Mensuelle ({month})', 'الرواتب الشهرية ({month})', {
              month: periodMonth,
            })}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('EMPLOYEES')}
            className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold transition cursor-pointer ${
              activeTab === 'EMPLOYEES'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
            }`}
          >
            {tr(lang, 'Employés ({count})', 'العملة والموظفون ({count})', {
              count: employees.length,
            })}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('HISTORY')}
            className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold transition cursor-pointer ${
              activeTab === 'HISTORY'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
            }`}
          >
            {tr(lang, 'Historique ({count})', 'سجل التسبقات والخلاص ({count})', {
              count: salaryAdvances.length + salaryPayments.length,
            })}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl px-3 py-1.5 min-h-[42px]">
            <Calendar className="w-3.5 h-3.5 text-violet-300/70" />
            <input
              type="month"
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value || currentMonthStr)}
              className="text-xs font-mono font-bold text-white bg-transparent focus:outline-none"
            />
          </div>

          {canExport && (
            <button
              type="button"
              onClick={onExportExcel}
              className="min-h-[42px] px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 text-violet-100 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-300" />
              <span>{tr(lang, 'Excel', 'تصدير Excel')}</span>
            </button>
          )}

          {canCreate && (
            <>
              <button
                type="button"
                onClick={() => {
                  setAdvanceModalPreselectId(activeEmployees[0]?.id);
                  setIsAdvanceModalOpen(true);
                }}
                className="flex-1 sm:flex-none min-h-[42px] px-4 py-2 bg-amber-500/90 hover:bg-amber-400 text-slate-950 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Banknote className="w-4 h-4" />
                <span>{tr(lang, 'Nouvelle Avance', 'تسبقة جديدة')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setEditingEmployee(null);
                  setIsEmpModalOpen(true);
                }}
                className="flex-1 sm:flex-none erp-pill-cta min-h-[42px] px-4 py-2 text-white rounded-full text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{tr(lang, 'Nouvel Employé', 'عامل / موظف جديد')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* TAB 1: Monthly Payroll Table */}
      {activeTab === 'PAYROLL' && (
        <div className="erp-glass-surface rounded-2xl overflow-hidden">
          <div className="p-4 bg-[#1c1730]/90 border-b border-violet-300/12 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h3 className="font-bold text-xs uppercase tracking-wider text-white">
              {tr(
                lang,
                'Calcul & Règlement de Paie — Période {month}',
                'احتساب وخلاص الرواتب — شهر {month}',
                { month: periodMonth }
              )}
            </h3>
            <span className="text-[11px] text-violet-200/70">
              {tr(
                lang,
                'Formule : Salaire Base − Avances ({month}) − Paiements Précédents = Net à Payer',
                'الصيغة: الأجر الأساسي − التسبقات ({month}) − المدفوعات السابقة = الصافي للخلاص',
                { month: periodMonth }
              )}
            </span>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className={`w-full text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase text-[11px]">
                <tr>
                  <th className="p-3.5">{tr(lang, 'Employé', 'العامل / الموظف')}</th>
                  <th className="p-3.5">{tr(lang, 'Poste', 'الخطة / الوظيفة')}</th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Salaire Base', 'الأجر الأساسي')}
                  </th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Avances ({month})', 'التسبقات ({month})', { month: periodMonth })}
                  </th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Déjà Payé', 'المدفوع مسبقاً')}
                  </th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Net à Payer', 'الصافي للدفع')}
                  </th>
                  <th className="p-3.5 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Actions', 'الإجراءات')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8">
                {activeEmployees.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-violet-300/55 italic">
                      {tr(
                        lang,
                        'Aucun employé actif enregistré. Cliquez sur "Nouvel Employé".',
                        'لا يوجد موظفون مباشرون مسجلون. اضغط على "عامل / موظف جديد".'
                      )}
                    </td>
                  </tr>
                ) : (
                  activeEmployees.map((emp) => {
                    const empAdvances = monthAdvances.filter((a) => a.employee_id === emp.id);
                    const empSettlements = monthPayments.filter((p) => p.employee_id === emp.id);
                    const sumAdv = empAdvances.reduce(
                      (sum, a) => sum + Number(a.amount_tnd || 0),
                      0
                    );
                    const sumPrevPay = empSettlements.reduce(
                      (sum, p) => sum + Number(p.net_paid_tnd || 0),
                      0
                    );
                    const netRemaining = Math.max(
                      0,
                      Math.round((Number(emp.base_salary_tnd) - sumAdv - sumPrevPay) * 1000) / 1000
                    );
                    const settledRecord = empSettlements[0];

                    return (
                      <tr key={emp.id} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="p-3.5">
                          <span className="font-bold text-white block">{emp.full_name}</span>
                          <span className="font-mono text-[10px] text-violet-300/65">{emp.code}</span>
                        </td>
                        <td className="p-3.5 text-violet-200/80 font-medium">{emp.role_title}</td>
                        <td
                          className={`p-3.5 font-mono tabular-nums font-bold text-white ${
                            isRtl ? 'text-left' : 'text-right'
                          }`}
                        >
                          {fmt3(Number(emp.base_salary_tnd || 0))} {cur}
                        </td>
                        <td
                          className={`p-3.5 font-mono tabular-nums font-bold text-amber-300 ${
                            isRtl ? 'text-left' : 'text-right'
                          }`}
                        >
                          {sumAdv > 0 ? `-${fmt3(sumAdv)}` : fmt3(0)} {cur}
                        </td>
                        <td
                          className={`p-3.5 font-mono tabular-nums text-violet-200/75 ${
                            isRtl ? 'text-left' : 'text-right'
                          }`}
                        >
                          {fmt3(sumPrevPay)} {cur}
                        </td>
                        <td
                          className={`p-3.5 font-mono tabular-nums font-black text-emerald-300 text-sm ${
                            isRtl ? 'text-left' : 'text-right'
                          }`}
                        >
                          {settledRecord ? fmt3(0) : fmt3(netRemaining)} {cur}
                        </td>
                        <td className="p-3.5 text-center">
                          {settledRecord ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 px-2.5 py-0.5 rounded-full">
                              <CheckCircle2 className="w-3 h-3" />
                              {tr(lang, 'Réglé ({doc})', 'خالص ({doc})', {
                                doc: settledRecord.doc_number,
                              })}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-400/25 px-2.5 py-0.5 rounded-full">
                              <Clock className="w-3 h-3" />
                              {tr(lang, 'À régler', 'في انتظار الخلاص')}
                            </span>
                          )}
                        </td>
                        <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!settledRecord && canCreate && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdvanceModalPreselectId(emp.id);
                                  setIsAdvanceModalOpen(true);
                                }}
                                className="px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/25 rounded-full text-[11px] font-bold cursor-pointer transition"
                              >
                                {tr(lang, '+ Avance', '+ تسبقة')}
                              </button>
                            )}
                            {!settledRecord && canPay && (
                              <button
                                type="button"
                                onClick={() => setSettlingEmployee(emp)}
                                className="px-3 py-1 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-[11px] font-bold cursor-pointer transition"
                              >
                                {tr(lang, 'Régler Salaire', 'خلاص الراتب')}
                              </button>
                            )}
                            {settledRecord && (
                              <button
                                type="button"
                                onClick={() => onPrintSettlement(settledRecord)}
                                className="px-3 py-1 bg-white/[0.06] hover:bg-white/[0.14] text-violet-100 border border-violet-300/18 rounded-full text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
                              >
                                <Printer className="w-3 h-3" />
                                <span>{tr(lang, 'Bulletin', 'كشف الراتب')}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards: Monthly Payroll */}
          <div className="md:hidden divide-y divide-violet-300/10">
            {activeEmployees.length === 0 ? (
              <div className="p-6 text-center text-xs text-violet-300/55 italic">
                {tr(
                  lang,
                  'Aucun employé actif enregistré. Cliquez sur "Nouvel Employé".',
                  'لا يوجد موظفون مباشرون مسجلون. اضغط على "عامل / موظف جديد".'
                )}
              </div>
            ) : (
              activeEmployees.map((emp) => {
                const empAdvances = monthAdvances.filter((a) => a.employee_id === emp.id);
                const empSettlements = monthPayments.filter((p) => p.employee_id === emp.id);
                const sumAdv = empAdvances.reduce((sum, a) => sum + Number(a.amount_tnd || 0), 0);
                const sumPrevPay = empSettlements.reduce((sum, p) => sum + Number(p.net_paid_tnd || 0), 0);
                const netRemaining = Math.max(
                  0,
                  Math.round((Number(emp.base_salary_tnd) - sumAdv - sumPrevPay) * 1000) / 1000
                );
                const settledRecord = empSettlements[0];

                return (
                  <div key={emp.id} className="p-3.5 space-y-2.5 hover:bg-violet-400/[0.05]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-white truncate">{emp.full_name}</div>
                        <div className="text-xs text-violet-200/75">
                          <span className="font-mono text-[10px] text-violet-300/65">{emp.code}</span> ·{' '}
                          {emp.role_title}
                        </div>
                      </div>
                      {settledRecord ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 px-2.5 py-0.5 rounded-full shrink-0">
                          <CheckCircle2 className="w-3 h-3" />
                          {tr(lang, 'Réglé ({doc})', 'خالص ({doc})', {
                            doc: settledRecord.doc_number,
                          })}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-400/25 px-2.5 py-0.5 rounded-full shrink-0">
                          <Clock className="w-3 h-3" />
                          {tr(lang, 'À régler', 'في انتظار الخلاص')}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px] bg-[#151126]/75 p-2.5 rounded-xl border border-violet-300/10">
                      <div>
                        <span className="text-violet-300/65 block">{tr(lang, 'Base', 'الأساسي')}</span>
                        <span className="font-mono font-bold text-white">
                          {fmt3(Number(emp.base_salary_tnd || 0))}
                        </span>
                      </div>
                      <div>
                        <span className="text-violet-300/65 block">
                          {tr(lang, 'Avances', 'التسبقات')}
                        </span>
                        <span className="font-mono font-bold text-amber-300">
                          {sumAdv > 0 ? `-${fmt3(sumAdv)}` : fmt3(0)}
                        </span>
                      </div>
                      <div className={isRtl ? 'text-left' : 'text-right'}>
                        <span className="text-violet-300/65 block">
                          {tr(lang, 'Net à Payer', 'الصافي للدفع')}
                        </span>
                        <span className="font-mono font-black text-emerald-300">
                          {settledRecord ? fmt3(0) : fmt3(netRemaining)} {cur}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {!settledRecord && canCreate && (
                        <button
                          type="button"
                          onClick={() => {
                            setAdvanceModalPreselectId(emp.id);
                            setIsAdvanceModalOpen(true);
                          }}
                          className="min-h-[40px] px-3.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/25 rounded-full text-xs font-bold cursor-pointer transition"
                        >
                          {tr(lang, '+ Avance', '+ تسبقة')}
                        </button>
                      )}
                      {!settledRecord && canPay && (
                        <button
                          type="button"
                          onClick={() => setSettlingEmployee(emp)}
                          className="min-h-[40px] px-4 py-1.5 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-bold cursor-pointer transition"
                        >
                          {tr(lang, 'Régler Salaire', 'خلاص الراتب')}
                        </button>
                      )}
                      {settledRecord && (
                        <button
                          type="button"
                          onClick={() => onPrintSettlement(settledRecord)}
                          className="min-h-[40px] px-4 py-1.5 bg-white/[0.06] hover:bg-white/[0.14] text-violet-100 border border-violet-300/18 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>{tr(lang, 'Bulletin', 'كشف الراتب')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Employee Directory */}
      {activeTab === 'EMPLOYEES' && (
        <div className="erp-glass-surface rounded-2xl overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className={`w-full text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase text-[11px]">
                <tr>
                  <th className="p-3.5">{tr(lang, 'Code', 'المعرف')}</th>
                  <th className="p-3.5">{tr(lang, 'Nom Complet', 'الاسم الكامل')}</th>
                  <th className="p-3.5">{tr(lang, 'Poste', 'الوظيفة')}</th>
                  <th className="p-3.5">{tr(lang, 'Téléphone', 'الهاتف')}</th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Salaire Base', 'الأجر الأساسي')}
                  </th>
                  <th className="p-3.5">{tr(lang, 'Embauche', 'تاريخ الانتداب')}</th>
                  <th className="p-3.5">{tr(lang, 'Statut', 'الحالة')}</th>
                  <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Actions', 'الإجراءات')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8">
                {employees.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-violet-300/55 italic">
                      {tr(lang, 'Aucun employé enregistré.', 'لا يوجد أي موظف مسجل.')}
                    </td>
                  </tr>
                ) : (
                  employees.map((emp) => (
                    <tr key={emp.id} className="hover:bg-violet-400/[0.06] transition-colors">
                      <td className="p-3.5 font-mono font-bold text-violet-200">{emp.code}</td>
                      <td className="p-3.5 font-bold text-white">{emp.full_name}</td>
                      <td className="p-3.5 text-violet-200/80">{emp.role_title}</td>
                      <td className="p-3.5 font-mono text-violet-200/75">{emp.phone || '-'}</td>
                      <td
                        className={`p-3.5 font-mono tabular-nums font-bold text-white ${
                          isRtl ? 'text-left' : 'text-right'
                        }`}
                      >
                        {fmt3(Number(emp.base_salary_tnd))} {cur}
                      </td>
                      <td className="p-3.5 font-mono text-violet-200/70">
                        {formatDateSafe(emp.hire_date, lang)}
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            emp.is_active
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                              : 'bg-white/[0.06] text-violet-300/60 border-violet-300/15'
                          }`}
                        >
                          {emp.is_active
                            ? tr(lang, 'Actif', 'مباشر')
                            : tr(lang, 'Inactif', 'غير مباشر')}
                        </span>
                      </td>
                      <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEmployee(emp);
                              setIsEmpModalOpen(true);
                            }}
                            className="p-1.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-400/25 rounded-lg cursor-pointer transition"
                            title={tr(lang, 'Modifier la fiche employé', 'تعديل بطاقة الموظف')}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards: Employees */}
          <div className="md:hidden divide-y divide-violet-300/10">
            {employees.length === 0 ? (
              <div className="p-6 text-center text-xs text-violet-300/55 italic">
                {tr(lang, 'Aucun employé enregistré.', 'لا يوجد أي موظف مسجل.')}
              </div>
            ) : (
              employees.map((emp) => (
                <div key={emp.id} className="p-3.5 space-y-2 hover:bg-violet-400/[0.05]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-bold text-[11px] text-violet-200 bg-white/[0.08] px-2 py-0.5 rounded-lg">
                          {emp.code}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            emp.is_active
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                              : 'bg-white/[0.06] text-violet-300/60 border-violet-300/15'
                          }`}
                        >
                          {emp.is_active ? tr(lang, 'Actif', 'مباشر') : tr(lang, 'Inactif', 'غير مباشر')}
                        </span>
                      </div>
                      <div className="font-bold text-sm text-white truncate mt-1">{emp.full_name}</div>
                      <div className="text-xs text-violet-200/75">{emp.role_title}</div>
                    </div>
                    <div className={`${isRtl ? 'text-left' : 'text-right'} shrink-0`}>
                      <div className="font-mono tabular-nums font-black text-white text-sm">
                        {fmt3(Number(emp.base_salary_tnd))} {cur}
                      </div>
                      <div className="font-mono text-[10px] text-violet-300/65 mt-0.5">
                        {emp.phone || formatDateSafe(emp.hire_date, lang)}
                      </div>
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingEmployee(emp);
                          setIsEmpModalOpen(true);
                        }}
                        className="min-h-[40px] px-3.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-400/25 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Modifier', 'تعديل')}</span>
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Advances & Settlements History */}
      {activeTab === 'HISTORY' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Advances List */}
          <div className="erp-glass-surface rounded-2xl overflow-hidden">
            <div className="p-4 bg-[#1c1730]/90 border-b border-violet-300/12 font-bold text-xs uppercase text-white">
              {tr(
                lang,
                "Bons d'Avance Horodatés (BON-ADV · {count})",
                'وصولات التسبقة المؤرخة (BON-ADV · {count})',
                { count: salaryAdvances.length }
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className={`w-full text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
                <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold text-[10px] uppercase border-b border-violet-300/12">
                  <tr>
                    <th className="p-3">{tr(lang, 'N° Bon & Date', 'رقم الوصل والتاريخ')}</th>
                    <th className="p-3">{tr(lang, 'Employé', 'الموظف')}</th>
                    <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                      {tr(lang, 'Montant', 'المبلغ')}
                    </th>
                    <th className="p-3">{tr(lang, 'Statut', 'الحالة')}</th>
                    <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                      {tr(lang, 'Impr.', 'طباعة')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-300/8">
                  {salaryAdvances.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-violet-300/55 italic">
                        {tr(lang, 'Aucune avance accordée.', 'لم تُسجّل أي تسبقة.')}
                      </td>
                    </tr>
                  ) : (
                    salaryAdvances.map((a) => (
                      <tr key={a.id} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="p-3">
                          <span className="font-mono font-bold text-white block">
                            {a.doc_number}
                          </span>
                          <span className="text-[10px] text-violet-300/65 font-mono">
                            {formatDateSafe(a.advance_date, lang)} ({a.period_month})
                          </span>
                        </td>
                        <td className="p-3 font-bold text-violet-100">{a.employee_name}</td>
                        <td
                          className={`p-3 font-mono tabular-nums font-bold text-amber-300 ${
                            isRtl ? 'text-left' : 'text-right'
                          }`}
                        >
                          {fmt3(Number(a.amount_tnd))} {cur}
                        </td>
                        <td className="p-3">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              a.is_settled
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                                : 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                            }`}
                          >
                            {a.is_settled
                              ? tr(lang, 'Soldé', 'مخصومة')
                              : tr(lang, 'En cours', 'جارية')}
                          </span>
                        </td>
                        <td className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => onPrintAdvance(a)}
                              className="px-2.5 py-1 bg-white/[0.06] hover:bg-white/[0.14] border border-violet-300/18 rounded-full text-violet-100 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                              title={tr(
                                lang,
                                "Imprimer le reçu d'avance (Format A4)",
                                'طباعة وصل التسبقة (A4)'
                              )}
                            >
                              <Printer className="w-3 h-3" />
                              <span>A4</span>
                            </button>
                            {onPrintAdvanceRP80 && (
                              <button
                                type="button"
                                onClick={() => onPrintAdvanceRP80(a)}
                                className="px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/25 rounded-full font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                                title={tr(lang, 'Imprimer Ticket', 'طباعة تذكرة')}
                              >
                                <Receipt className="w-3 h-3 text-amber-300" />
                                <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards: Advances */}
            <div className="md:hidden divide-y divide-violet-300/10">
              {salaryAdvances.length === 0 ? (
                <div className="p-6 text-center text-xs text-violet-300/55 italic">
                  {tr(lang, 'Aucune avance accordée.', 'لم تُسجّل أي تسبقة.')}
                </div>
              ) : (
                salaryAdvances.map((a) => (
                  <div key={a.id} className="p-3.5 space-y-2 hover:bg-violet-400/[0.05]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-xs text-white">{a.doc_number}</span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              a.is_settled
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                                : 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                            }`}
                          >
                            {a.is_settled ? tr(lang, 'Soldé', 'مخصومة') : tr(lang, 'En cours', 'جارية')}
                          </span>
                        </div>
                        <div className="font-bold text-sm text-violet-100 truncate mt-1">{a.employee_name}</div>
                        <div className="text-[11px] font-mono text-violet-300/65">
                          {formatDateSafe(a.advance_date, lang)} ({a.period_month})
                        </div>
                      </div>
                      <div className="font-mono tabular-nums font-black text-amber-300 text-sm shrink-0">
                        {fmt3(Number(a.amount_tnd))} {cur}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onPrintAdvance(a)}
                        className="min-h-[40px] px-3.5 bg-white/[0.06] hover:bg-white/[0.14] border border-violet-300/18 rounded-full text-violet-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>A4</span>
                      </button>
                      {onPrintAdvanceRP80 && (
                        <button
                          type="button"
                          onClick={() => onPrintAdvanceRP80(a)}
                          className="min-h-[40px] px-3.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/25 rounded-full font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
                        >
                          <Receipt className="w-3.5 h-3.5 text-amber-300" />
                          <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Settlements List */}
          <div className="erp-glass-surface rounded-2xl overflow-hidden">
            <div className="p-4 bg-[#1c1730]/90 border-b border-violet-300/12 font-bold text-xs uppercase text-white">
              {tr(
                lang,
                'Règlements Mensuels Clôturés (BON-PAY · {count})',
                'خلاصات الرواتب الشهرية المختومة (BON-PAY · {count})',
                { count: salaryPayments.length }
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className={`w-full text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
                <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold text-[10px] uppercase border-b border-violet-300/12">
                  <tr>
                    <th className="p-3">{tr(lang, 'N° Bon & Mois', 'رقم الوصل والشهر')}</th>
                    <th className="p-3">{tr(lang, 'Employé', 'الموظف')}</th>
                    <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                      {tr(lang, 'Net Versé', 'الصافي المدفوع')}
                    </th>
                    <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                      {tr(lang, 'Impr.', 'طباعة')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-300/8">
                  {salaryPayments.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-6 text-center text-violet-300/55 italic">
                        {tr(lang, 'Aucun règlement mensuel clôturé.', 'لم يُسجل أي خلاص شهري مختوم.')}
                      </td>
                    </tr>
                  ) : (
                    salaryPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="p-3">
                          <span className="font-mono font-bold text-white block">
                            {p.doc_number}
                          </span>
                          <span className="text-[10px] text-violet-300/65 font-mono">
                            {tr(lang, 'Mois', 'شهر')} {p.period_month} ·{' '}
                            {formatDateSafe(p.payment_date, lang)}
                          </span>
                        </td>
                        <td className="p-3">
                          <span className="font-bold text-violet-100 block">{p.employee_name}</span>
                          <span className="text-[10px] text-violet-300/65 font-mono">
                            {tr(lang, 'Base', 'الأساسي')} {fmt3(Number(p.base_salary_tnd))} −{' '}
                            {tr(lang, 'Avances', 'التسبقات')}{' '}
                            {fmt3(Number(p.total_advances_tnd))}
                          </span>
                        </td>
                        <td
                          className={`p-3 font-mono tabular-nums font-black text-emerald-300 ${
                            isRtl ? 'text-left' : 'text-right'
                          }`}
                        >
                          {fmt3(Number(p.net_paid_tnd))} {cur}
                        </td>
                        <td className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                          <button
                            type="button"
                            onClick={() => onPrintSettlement(p)}
                            className="p-1.5 bg-white/[0.06] hover:bg-white/[0.14] border border-violet-300/18 rounded-lg text-violet-100 cursor-pointer transition"
                            title={tr(
                              lang,
                              'Imprimer le bulletin / reçu de salaire',
                              'طباعة كشف / وصل الراتب'
                            )}
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards: Settlements */}
            <div className="md:hidden divide-y divide-violet-300/10">
              {salaryPayments.length === 0 ? (
                <div className="p-6 text-center text-xs text-violet-300/55 italic">
                  {tr(lang, 'Aucun règlement mensuel clôturé.', 'لم يُسجل أي خلاص شهري مختوم.')}
                </div>
              ) : (
                salaryPayments.map((p) => (
                  <div key={p.id} className="p-3.5 space-y-2 hover:bg-violet-400/[0.05]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-xs text-white">{p.doc_number}</div>
                        <div className="font-bold text-sm text-violet-100 truncate mt-0.5">{p.employee_name}</div>
                        <div className="text-[11px] font-mono text-violet-300/65">
                          {tr(lang, 'Mois', 'شهر')} {p.period_month} · {formatDateSafe(p.payment_date, lang)}
                        </div>
                      </div>
                      <div className={`${isRtl ? 'text-left' : 'text-right'} shrink-0`}>
                        <div className="font-mono tabular-nums font-black text-emerald-300 text-sm">
                          {fmt3(Number(p.net_paid_tnd))} {cur}
                        </div>
                        <div className="text-[10px] font-mono text-violet-300/65">
                          {tr(lang, 'Base', 'الأساسي')} {fmt3(Number(p.base_salary_tnd))}
                        </div>
                      </div>
                    </div>
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => onPrintSettlement(p)}
                        className="min-h-[40px] px-3.5 bg-white/[0.06] hover:bg-white/[0.14] border border-violet-300/18 rounded-full text-violet-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Bulletin', 'كشف الراتب')}</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {isEmpModalOpen && (
        <EmployeeModal
          employee={editingEmployee}
          lang={lang}
          onClose={() => {
            setIsEmpModalOpen(false);
            setEditingEmployee(null);
          }}
          onSubmit={async (payload) => {
            if (editingEmployee) {
              await onUpdateEmployee(editingEmployee.id, payload);
            } else {
              await onCreateEmployee(payload);
            }
          }}
        />
      )}

      {isAdvanceModalOpen && (
        <AdvanceModal
          employees={employees}
          preselectedEmployeeId={advanceModalPreselectId}
          salaryAdvances={salaryAdvances}
          salaryPayments={salaryPayments}
          lang={lang}
          onClose={() => setIsAdvanceModalOpen(false)}
          onSubmit={async (params) => {
            const adv = await onRecordAdvance(params);
            (onPrintAdvanceRP80 ?? onPrintAdvance)(adv);
          }}
        />
      )}

      {settlingEmployee && (
        <PayrollSettlementModal
          employee={settlingEmployee}
          periodMonth={periodMonth}
          monthAdvances={monthAdvances.filter((a) => a.employee_id === settlingEmployee.id)}
          previousSettlements={monthPayments.filter(
            (p) => p.employee_id === settlingEmployee.id
          )}
          lang={lang}
          onClose={() => setSettlingEmployee(null)}
          onSubmit={async (params) => {
            const pay = await onRecordSettlement(params);
            (onPrintSettlementRP80 ?? onPrintSettlement)(pay);
          }}
        />
      )}
    </div>
  );
};
