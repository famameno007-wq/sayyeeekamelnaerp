import React, { useState } from 'react';
import {
  Wallet,
  ArrowUpRight,
  ArrowDownRight,
  TrendingUp,
  Plus,
  FileSpreadsheet,
  Receipt,
  Tag,
  AlertCircle,
  RefreshCw,
  Users,
} from 'lucide-react';
import {
  ProductionBatch,
  GrignonSale,
  PurchaseBatch,
  PurchasePayment,
  ExpenseItem,
  OliveReception,
  ReceptionPayment,
  SalaryAdvance,
  SalaryPayment,
  SalesVoucher,
  SalesVoucherPayment,
} from '../../types/production';
import {
  Language,
  formatDateLocalized,
  formatNumberLocalized,
  formatPaymentModeLabel,
  isRtlLang,
  tr,
} from '../../lib/i18n';
import {
  buildSupplierStatementLine,
  buildSalesCustomerStatementLine,
} from '../../lib/statements';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

export type ExpenseCreateInput = Omit<ExpenseItem, 'id' | 'created_at'>;

interface FinancesManagerProps {
  receptions?: OliveReception[];
  receptionPayments?: ReceptionPayment[];
  productionBatches: ProductionBatch[];
  grignonSales: GrignonSale[];
  salesVouchers?: SalesVoucher[];
  salesVoucherPayments?: SalesVoucherPayment[];
  legacySalesPayeFallback?: boolean;
  purchases: PurchaseBatch[];
  purchasePayments?: PurchasePayment[];
  legacyPayeFallback?: boolean;
  expenses: ExpenseItem[];
  salaryAdvances?: SalaryAdvance[];
  salaryPayments?: SalaryPayment[];
  canCreate?: boolean;
  canExport?: boolean;
  currentOperator: string;
  lang: Language;
  onAddExpense: (expense: ExpenseCreateInput) => Promise<void>;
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

export const FinancesManager: React.FC<FinancesManagerProps> = ({
  receptions = [],
  receptionPayments = [],
  grignonSales,
  salesVouchers = [],
  salesVoucherPayments = [],
  legacySalesPayeFallback = false,
  purchases,
  purchasePayments = [],
  legacyPayeFallback = false,
  expenses,
  salaryAdvances = [],
  salaryPayments = [],
  canCreate = false,
  canExport = false,
  currentOperator,
  lang = 'fr',
  onAddExpense,
  onExportExcel,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const fmt3 = (v: number) =>
    formatNumberLocalized(v, lang, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [expDate, setExpDate] = useState(getLocalTodayIsoDate());
  const [expCategory, setExpCategory] =
    useState<ExpenseItem['category']>('ENERGIE_ELECTRICITE');
  const [expLabel, setExpLabel] = useState('');
  const [expAmount, setExpAmount] = useState<string>('');
  const [expBeneficiary, setExpBeneficiary] = useState('');
  const [expPaymentMode, setExpPaymentMode] =
    useState<ExpenseItem['payment_mode']>('ESPECES');
  const [isSubmittingExpense, setIsSubmittingExpense] = useState(false);
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const expenseBackdropProps = useBackdropClose(() => setIsExpenseModalOpen(false), isSubmittingExpense);

  const [activeTab, setActiveTab] = useState<
    'OVERVIEW' | 'RECEPTIONS_CASH' | 'EXPENSES' | 'PAYROLL'
  >('OVERVIEW');

  // 1. Réceptions Olives
  const receptionsFactureTotal = receptions.reduce(
    (sum, r) => sum + Number(r.total_milling_fee_tnd || 0),
    0
  );
  const receptionsEncaisseReel = receptionPayments.reduce(
    (sum, p) => sum + Number(p.amount_tnd || 0),
    0
  );
  const receptionsEncaisseCash = receptionPayments
    .filter((p) => p.payment_mode === 'ESPECES')
    .reduce((sum, p) => sum + Number(p.amount_tnd || 0), 0);
  const receptionsRestantAEncaisser = receptions.reduce(
    (sum, r) => sum + Number(r.remaining_amount_tnd || 0),
    0
  );

  const receptionsPayesCount = receptions.filter((r) => r.payment_status === 'PAYE').length;
  const receptionsPartielsCount = receptions.filter((r) => r.payment_status === 'PARTIEL').length;
  const receptionsImpayesCount = receptions.filter((r) => r.payment_status === 'IMPAYE').length;

  // 2. Grignons & Bons de Vente
  const grignonRevenue = grignonSales
    .filter((s) => s.payment_status === 'PAYE')
    .reduce((acc, s) => acc + Number(s.total_price_tnd || 0), 0);

  const grignonUnpaid = grignonSales
    .filter((s) => s.payment_status === 'IMPAYE')
    .reduce((acc, s) => acc + Number(s.total_price_tnd || 0), 0);

  const activeSalesVouchers = salesVouchers.filter((v) => v.status !== 'ANNULE');
  const activeSalesVoucherIds = new Set(activeSalesVouchers.map((v) => v.id));
  const salesLines = activeSalesVouchers.map((v) =>
    buildSalesCustomerStatementLine(v, salesVoucherPayments, {
      legacyPayeFallback: legacySalesPayeFallback,
    })
  );
  const bonVentePaidRevenue = salesLines.reduce((acc, line) => acc + line.paidAmountTnd, 0);
  const bonVenteUnpaid = salesLines.reduce((acc, line) => acc + line.remainingAmountTnd, 0);
  const salesPaymentFeed = [
    ...salesVoucherPayments
      .filter((p) => !p.voucher_id || activeSalesVoucherIds.has(p.voucher_id))
      .map((p) => ({
        id: p.id,
        date: p.payment_date || p.created_at.slice(0, 10),
        doc_number: p.doc_number,
        client_name: p.client_name,
        mode: p.payment_mode,
        operator: p.operator,
        amount: Number(p.amount_tnd || 0),
      })),
    ...salesLines
      .filter((l) => l.payments.length === 0 && l.paidAmountTnd > 0.001)
      .map((l) => ({
        id: `legacy-${l.voucher.id}`,
        date: l.isoDate,
        doc_number: l.voucher.doc_number,
        client_name: l.voucher.client_name,
        mode: 'ESPECES' as const,
        operator: l.voucher.paid_by || l.voucher.operator,
        amount: l.paidAmountTnd,
      })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  // 3. Décaissements réels (Paiements achats réels + Charges + Masse salariale)
  const purchaseLines = purchases.map((p) =>
    buildSupplierStatementLine(p, purchasePayments, { legacyPayeFallback })
  );
  const purchasesOutflow = purchaseLines.reduce((acc, line) => acc + line.paidAmountTnd, 0);
  const purchasesSupplierDebt = purchaseLines.reduce(
    (acc, line) => acc + line.remainingAmountTnd,
    0
  );

  const expensesOutflow = expenses.reduce((acc, e) => acc + Number(e.amount_tnd || 0), 0);

  const advancesOutflow = salaryAdvances.reduce((acc, a) => acc + Number(a.amount_tnd || 0), 0);
  const netSalariesOutflow = salaryPayments.reduce(
    (acc, p) => acc + Number(p.net_paid_tnd || 0),
    0
  );
  const payrollOutflow = advancesOutflow + netSalariesOutflow;

  // 4. Totaux de trésorerie RÉELLE
  const totalInflows = receptionsEncaisseReel + grignonRevenue + bonVentePaidRevenue;
  const totalOutflows = purchasesOutflow + expensesOutflow + payrollOutflow;
  const netCashflow = totalInflows - totalOutflows;

  const totalCreancesGlobales =
    receptionsRestantAEncaisser + grignonUnpaid + bonVenteUnpaid;

  // Daily Cash breakdown from receptionPayments
  const dailyCashBreakdown = React.useMemo(() => {
    const map = new Map<
      string,
      { total: number; count: number; especes: number; cheques: number }
    >();
    receptionPayments.forEach((p) => {
      const d = p.payment_date || p.created_at.slice(0, 10);
      const curr = map.get(d) || { total: 0, count: 0, especes: 0, cheques: 0 };
      curr.total += Number(p.amount_tnd || 0);
      curr.count += 1;
      if (p.payment_mode === 'ESPECES') curr.especes += Number(p.amount_tnd || 0);
      else curr.cheques += Number(p.amount_tnd || 0);
      map.set(d, curr);
    });
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, data]) => ({ date, ...data }));
  }, [receptionPayments]);

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setExpenseError(null);

    const parsedAmount = Number(expAmount);
    if (!expLabel.trim()) {
      setExpenseError(
        tr(lang, 'Veuillez saisir le libellé de la dépense.', 'يرجى إدخال بيان المصروف.')
      );
      return;
    }
    if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setExpenseError(
        tr(lang, 'Veuillez saisir un montant valide (> 0).', 'يرجى إدخال مبلغ صالح (> 0).')
      );
      return;
    }

    setIsSubmittingExpense(true);
    try {
      await onAddExpense({
        date: expDate || getLocalTodayIsoDate(),
        category: expCategory,
        label: expLabel.trim(),
        amount_tnd: Math.round(parsedAmount * 1000) / 1000,
        beneficiary: expBeneficiary.trim() || undefined,
        payment_mode: expPaymentMode,
        operator: currentOperator,
      });
      setIsExpenseModalOpen(false);
      setExpLabel('');
      setExpAmount('');
      setExpBeneficiary('');
    } catch (err: any) {
      setExpenseError(
        err?.message ||
          tr(
            lang,
            "Erreur lors de l'enregistrement de la dépense.",
            'حدث خطأ أثناء تسجيل المصروف.'
          )
      );
    } finally {
      setIsSubmittingExpense(false);
    }
  };

  const formatExpenseCategory = (cat: ExpenseItem['category']): string => {
    switch (cat) {
      case 'ENERGIE_ELECTRICITE':
        return tr(lang, 'Énergie & Électricité (STEG)', 'الكهرباء والطاقة (STEG)');
      case 'MAIN_DOEUVRE':
        return tr(lang, 'Main d’œuvre saisonnière', 'اليد العاملة الموسمية');
      case 'MAINTENANCE_PIECES':
        return tr(lang, 'Maintenance & Pièces', 'الصيانة وقطع الغيار');
      case 'EAU_ASSAINISSEMENT':
        return tr(lang, 'Eau & Lavage', 'الماء والتنظيف');
      case 'TRANSPORT':
        return tr(lang, 'Carburant & Transport', 'الوقود والنقل');
      default:
        return tr(lang, 'Frais divers', 'مصاريف متنوعة');
    }
  };

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="space-y-6">
      {/* 1. Top KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Recettes Réelles Encaissées */}
        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl border-emerald-400/20">
          <div className="flex items-center justify-between mb-1.5 sm:mb-2 gap-1.5">
            <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-violet-200/75 leading-tight">
              {tr(lang, 'Recettes Encaissées', 'المقابيض الفعلية')}
            </span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center shrink-0">
              <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-300" />
            </div>
          </div>
          <div className="text-lg sm:text-2xl font-black text-emerald-300 font-mono tabular-nums">
            {fmt3(totalInflows)}{' '}
            <span className="text-[11px] sm:text-xs font-normal text-emerald-200/70">{cur}</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-violet-200/70 mt-1.5 flex items-center gap-1.5 sm:gap-2 flex-wrap">
            <span>
              {tr(lang, 'Réceptions :', 'الاستلامات:')} {fmt3(receptionsEncaisseReel)}
            </span>{' '}
            &bull;{' '}
            <span>
              {tr(lang, 'Grignons :', 'الفيتورة:')} {fmt3(grignonRevenue)}
            </span>{' '}
            &bull;{' '}
            <span>
              {tr(lang, 'Bons de vente :', 'وصولات البيع:')} {fmt3(bonVentePaidRevenue)}
            </span>
          </div>
        </div>

        {/* Total Décaissements (Achats + Charges + Salaires) */}
        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl border-rose-400/20">
          <div className="flex items-center justify-between mb-1.5 sm:mb-2 gap-1.5">
            <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-violet-200/75 leading-tight">
              {tr(lang, 'Décaissements', 'المصاريف والأجور')}
            </span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-rose-500/15 border border-rose-400/25 flex items-center justify-center shrink-0">
              <ArrowDownRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-rose-300" />
            </div>
          </div>
          <div className="text-lg sm:text-2xl font-black text-rose-300 font-mono tabular-nums">
            {fmt3(totalOutflows)}{' '}
            <span className="text-[11px] sm:text-xs font-normal text-rose-200/70">{cur}</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-violet-200/70 mt-1.5 flex items-center gap-1.5 flex-wrap">
            <span>
              {tr(lang, 'Achats :', 'المشتريات:')} {fmt3(purchasesOutflow)}
            </span>{' '}
            &bull;{' '}
            <span>
              {tr(lang, 'Charges :', 'المصاريف:')} {fmt3(expensesOutflow)}
            </span>{' '}
            &bull;{' '}
            <span>
              {tr(lang, 'Paie :', 'الأجور:')} {fmt3(payrollOutflow)}
            </span>
            {purchasesSupplierDebt > 0.001 && (
              <span className="text-rose-300 font-semibold">
                &bull; {tr(lang, 'Dettes fourn. :', 'ديون المزودين:')}{' '}
                {fmt3(purchasesSupplierDebt)}
              </span>
            )}
          </div>
        </div>

        {/* Solde Net de Caisse */}
        <div
          className={`p-3.5 sm:p-5 rounded-2xl border backdrop-blur-xl shadow-lg ${
            netCashflow >= 0
              ? 'bg-gradient-to-br from-[#211b3b]/95 via-[#1c1733]/95 to-emerald-950/75 text-white border-emerald-400/25'
              : 'bg-gradient-to-br from-[#211b3b]/95 via-[#1c1733]/95 to-rose-950/75 text-white border-rose-400/25'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5 sm:mb-2 gap-1.5">
            <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-violet-200/80 leading-tight">
              {tr(lang, 'Solde Net Caisse', 'السيولة الصافية')}
            </span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-white/[0.08] border border-violet-300/20 flex items-center justify-center shrink-0">
              <Wallet className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-300" />
            </div>
          </div>
          <div className="text-lg sm:text-2xl font-black font-mono tabular-nums text-white">
            {fmt3(netCashflow)}{' '}
            <span className="text-[11px] sm:text-xs font-normal text-violet-200/75">{cur}</span>
          </div>
          <div
            className={`text-[10px] sm:text-[11px] mt-1.5 font-semibold ${
              netCashflow >= 0 ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            {netCashflow >= 0
              ? tr(lang, '✓ Trésorerie positive', '✓ رصيد إيجابي بالصندوق')
              : tr(lang, '⚠ Trésorerie négative', '⚠ عجز في السيولة')}
          </div>
        </div>

        {/* Créances à Recouvrer */}
        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl border-amber-400/20">
          <div className="flex items-center justify-between mb-1.5 sm:mb-2 gap-1.5">
            <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-violet-200/75 leading-tight">
              {tr(lang, 'Créances Clients', 'مستحقات بالذمة')}
            </span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
              <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-300" />
            </div>
          </div>
          <div className="text-lg sm:text-2xl font-black text-amber-300 font-mono tabular-nums">
            {fmt3(totalCreancesGlobales)}{' '}
            <span className="text-[11px] sm:text-xs font-normal text-amber-200/70">{cur}</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-violet-200/70 mt-1.5">
            {tr(
              lang,
              'Réceptions : {receptions} · Grignons : {grignons} · Bons de vente : {sales}',
              'الاستلامات: {receptions} · الفيتورة: {grignons} · وصولات البيع: {sales}',
              {
                receptions: fmt3(receptionsRestantAEncaisser),
                grignons: fmt3(grignonUnpaid),
                sales: fmt3(bonVenteUnpaid),
              }
            )}
          </div>
        </div>
      </div>

      {/* 2. Synthèse Détaillée Réceptions Olives */}
      <div className="erp-glass-card p-5 rounded-2xl">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-violet-300/12">
          <div>
            <h3 className="font-extrabold text-sm text-white flex items-center gap-2">
              <Receipt className="w-4 h-4 text-amber-300" />
              <span>
                {tr(
                  lang,
                  "Synthèse Financière des Réceptions d'Olives",
                  'الملخص المالي لوصولات استلام الزيتون'
                )}
              </span>
            </h3>
            <p className="text-xs text-violet-200/70 mt-0.5">
              {tr(
                lang,
                'Rapprochement entre facturation de trituration et encaissements effectifs',
                'مطابقة معاليم العصر المفوترة مع المبالغ المستخلصة فعلياً'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <span className="px-2.5 py-1 bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 font-bold rounded-full">
              {formatNumberLocalized(receptionsPayesCount, lang)} {tr(lang, 'Soldés', 'خالصة')}
            </span>
            <span className="px-2.5 py-1 bg-amber-500/15 text-amber-300 border border-amber-400/25 font-bold rounded-full">
              {formatNumberLocalized(receptionsPartielsCount, lang)} {tr(lang, 'Partiels', 'جزئية')}
            </span>
            <span className="px-2.5 py-1 bg-rose-500/15 text-rose-300 border border-rose-400/25 font-bold rounded-full">
              {formatNumberLocalized(receptionsImpayesCount, lang)} {tr(lang, 'Impayés', 'غير خالصة')}
            </span>
            {canExport && (
              <button
                type="button"
                onClick={onExportExcel}
                className="px-3.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-sans font-bold text-violet-100 flex items-center gap-1.5 transition cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300" />
                <span>{tr(lang, 'Exporter Bilan', 'تصدير الميزانية')}</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-center">
          <div className="p-4 bg-[#151126]/80 rounded-2xl border border-violet-300/12">
            <span className="text-xs text-violet-300/70 font-bold uppercase block">
              {tr(lang, '1. Total Facturé (Théorique)', '1. إجمالي معاليم العصر')}
            </span>
            <span className="font-mono tabular-nums text-2xl font-black text-white block mt-1">
              {fmt3(receptionsFactureTotal)}{' '}
              <span className="text-xs font-normal text-violet-300/65">{cur}</span>
            </span>
          </div>

          <div className="p-4 bg-emerald-500/[0.08] rounded-2xl border border-emerald-400/25">
            <span className="text-xs text-emerald-300 font-bold uppercase block">
              {tr(lang, '2. Total Réellement Encaissé', '2. المستخلص الفعلي بالصندوق')}
            </span>
            <span className="font-mono tabular-nums text-2xl font-black text-emerald-300 block mt-1">
              {fmt3(receptionsEncaisseReel)}{' '}
              <span className="text-xs font-normal text-emerald-200/75">{cur}</span>
            </span>
            <span className="text-[11px] text-emerald-200/80 mt-0.5 block">
              {tr(
                lang,
                'Dont {amount} {cur} en espèces',
                'منها {amount} {cur} نقداً',
                { amount: fmt3(receptionsEncaisseCash), cur }
              )}
            </span>
          </div>

          <div className="p-4 bg-amber-500/[0.08] rounded-2xl border border-amber-400/25">
            <span className="text-xs text-amber-300 font-bold uppercase block">
              {tr(lang, '3. Reste à Encaisser (Créances)', '3. المتبقي بالذمة للتحصيل')}
            </span>
            <span className="font-mono tabular-nums text-2xl font-black text-amber-300 block mt-1">
              {fmt3(receptionsRestantAEncaisser)}{' '}
              <span className="text-xs font-normal text-amber-200/75">{cur}</span>
            </span>
          </div>
        </div>
      </div>

      {/* 3. Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none flex-nowrap border-b border-violet-300/12 pb-3 -mx-1 px-1">
        <button
          type="button"
          onClick={() => setActiveTab('OVERVIEW')}
          className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold transition cursor-pointer ${
            activeTab === 'OVERVIEW'
              ? 'erp-pill-cta text-white'
              : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
          }`}
        >
          {tr(lang, 'Journal Encaissements ({count})', 'سجل المقابيض ({count})', {
            count: receptionPayments.length,
          })}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('RECEPTIONS_CASH')}
          className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold transition cursor-pointer ${
            activeTab === 'RECEPTIONS_CASH'
              ? 'erp-pill-cta text-white'
              : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
          }`}
        >
          {tr(lang, 'Récapitulatif Journalier', 'الملخص اليومي')}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('EXPENSES')}
          className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold transition cursor-pointer ${
            activeTab === 'EXPENSES'
              ? 'erp-pill-cta text-white'
              : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
          }`}
        >
          {tr(lang, 'Charges & Dépenses ({count})', 'المصاريف والتكاليف ({count})', {
            count: expenses.length,
          })}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('PAYROLL')}
          className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'PAYROLL'
              ? 'erp-pill-cta text-white'
              : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>
            {tr(lang, 'Salaires & Avances ({count})', 'الأجور والتسبقات ({count})', {
              count: salaryAdvances.length + salaryPayments.length,
            })}
          </span>
        </button>
      </div>

      {/* TAB 1: Journal des Versements Réceptions & Bons de Vente Encaissés */}
      {activeTab === 'OVERVIEW' && (
        <div className="space-y-4">
          <div className="erp-glass-surface rounded-2xl overflow-hidden">
            <div className="p-4 bg-[#1c1730]/90 border-b border-violet-300/12 flex items-center justify-between">
              <h3 className="font-bold text-xs uppercase tracking-wider text-white">
                {tr(
                  lang,
                  'Historique des Versements Reçus (Bons de Réception)',
                  'سجل الدفعات المستخلصة (وصولات الاستلام)'
                )}
              </h3>
              <span className="font-mono tabular-nums text-xs text-violet-200/75">
                {tr(lang, 'Total perçu :', 'مجموع المقابيض:')} {fmt3(receptionsEncaisseReel)} {cur}
              </span>
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
                <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase text-[10px] border-b border-violet-300/12">
                  <tr>
                    <th className="p-3">{tr(lang, 'Date', 'التاريخ')}</th>
                    <th className="p-3">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                    <th className="p-3">{tr(lang, 'Client / Producteur', 'الحريف / الفلاح')}</th>
                    <th className="p-3">{tr(lang, 'Mode', 'طريقة الدفع')}</th>
                    <th className="p-3">{tr(lang, 'Référence', 'المرجع')}</th>
                    <th className="p-3">{tr(lang, 'Opérateur', 'المسؤول')}</th>
                    <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                      {tr(lang, 'Montant Encaissé', 'المبلغ المستخلص')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-300/8 font-medium">
                  {receptionPayments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-violet-300/55 italic">
                        {tr(
                          lang,
                          "Aucun versement enregistré pour l'instant.",
                          'لا توجد أي دفعات مسجلة حالياً.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    receptionPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="p-3 font-mono text-violet-200/75">
                          {formatDateSafe(p.payment_date || p.created_at.slice(0, 10), lang)}
                        </td>
                        <td className="p-3 font-mono font-bold text-white">
                          {p.ticket_number}
                        </td>
                        <td className="p-3 font-bold text-violet-100">{p.party_name}</td>
                        <td className="p-3">
                          <span className="font-mono text-[10px] bg-white/[0.07] border border-violet-300/15 text-violet-100 px-2.5 py-0.5 rounded-full font-bold">
                            {formatPaymentModeLabel(p.payment_mode, lang)}
                          </span>
                        </td>
                        <td className="p-3 text-violet-300/70 font-mono text-[11px]">
                          {p.reference || '—'}
                        </td>
                        <td className="p-3 text-violet-200/75">{p.operator}</td>
                        <td className={`p-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums font-black text-emerald-300 text-sm`}>
                          +{fmt3(Number(p.amount_tnd))} {cur}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards: Reception Payments */}
            <div className="md:hidden divide-y divide-violet-300/10">
              {receptionPayments.length === 0 ? (
                <div className="p-6 text-center text-xs text-violet-300/55 italic">
                  {tr(
                    lang,
                    "Aucun versement enregistré pour l'instant.",
                    'لا توجد أي دفعات مسجلة حالياً.'
                  )}
                </div>
              ) : (
                receptionPayments.map((p) => (
                  <div key={p.id} className="p-3.5 space-y-2 hover:bg-violet-400/[0.05]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-xs text-white">{p.ticket_number}</span>
                          <span className="font-mono text-[10px] bg-white/[0.07] border border-violet-300/15 text-violet-100 px-2 py-0.5 rounded-full font-bold">
                            {formatPaymentModeLabel(p.payment_mode, lang)}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-violet-100 truncate mt-1">{p.party_name}</div>
                      </div>
                      <div className={`${isRtl ? 'text-left' : 'text-right'} shrink-0`}>
                        <div className="font-mono tabular-nums font-black text-emerald-300 text-sm">
                          +{fmt3(Number(p.amount_tnd))} {cur}
                        </div>
                        <div className="font-mono text-[10px] text-violet-300/65 mt-0.5">
                          {formatDateSafe(p.payment_date || p.created_at.slice(0, 10), lang)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-violet-300/65">
                      <span>{p.reference ? `${tr(lang, 'Réf :', 'المرجع:')} ${p.reference}` : ''}</span>
                      <span>{p.operator}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="erp-glass-surface rounded-2xl overflow-hidden">
            <div className="p-4 bg-emerald-500/[0.08] border-b border-emerald-400/20 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-xs uppercase tracking-wider text-emerald-200">
                {tr(lang, 'Encaissements Bons de Vente (BON-VTE)', 'مقابيض وصولات البيع')}
              </h3>
              <span className="font-mono tabular-nums text-xs font-bold text-emerald-300">
                {formatNumberLocalized(salesPaymentFeed.length, lang)} {tr(lang, 'règlement(s)', 'دفعة')} · +{fmt3(bonVentePaidRevenue)} {cur}
              </span>
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
                <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase text-[10px] border-b border-violet-300/12">
                  <tr>
                    <th className="p-3">{tr(lang, 'Date', 'التاريخ')}</th>
                    <th className="p-3">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                    <th className="p-3">{tr(lang, 'Client', 'الحريف')}</th>
                    <th className="p-3">{tr(lang, 'Mode', 'الطريقة')}</th>
                    <th className="p-3">{tr(lang, 'Validé par', 'المسؤول')}</th>
                    <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                      {tr(lang, 'Montant Encaissé', 'المبلغ المستخلص')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-300/8 font-medium">
                  {salesPaymentFeed.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-violet-300/55 italic">
                        {tr(
                          lang,
                          "Aucun encaissement sur bon de vente enregistré pour l'instant.",
                          'لا توجد دفعات مستخلصة على وصولات البيع حالياً.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    salesPaymentFeed.map((item) => (
                      <tr key={item.id} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="p-3 font-mono text-violet-200/75">
                          {formatDateSafe(item.date, lang)}
                        </td>
                        <td className="p-3 font-mono font-bold text-white">
                          {item.doc_number}
                        </td>
                        <td className="p-3 font-bold text-violet-100">{item.client_name}</td>
                        <td className="p-3">
                          <span className="font-mono text-[10px] bg-white/[0.07] border border-violet-300/15 text-violet-100 px-2.5 py-0.5 rounded-full font-bold">
                            {formatPaymentModeLabel(item.mode, lang)}
                          </span>
                        </td>
                        <td className="p-3 text-violet-200/75">{item.operator}</td>
                        <td className={`p-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums font-black text-emerald-300 text-sm`}>
                          +{fmt3(Number(item.amount))} {cur}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards: Sales Voucher Payments */}
            <div className="md:hidden divide-y divide-violet-300/10">
              {salesPaymentFeed.length === 0 ? (
                <div className="p-6 text-center text-xs text-violet-300/55 italic">
                  {tr(
                    lang,
                    "Aucun encaissement sur bon de vente enregistré pour l'instant.",
                    'لا توجد دفعات مستخلصة على وصولات البيع حالياً.'
                  )}
                </div>
              ) : (
                salesPaymentFeed.map((item) => (
                  <div key={item.id} className="p-3.5 space-y-1.5 hover:bg-violet-400/[0.05]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-xs text-white">{item.doc_number}</span>
                          <span className="font-mono text-[10px] bg-white/[0.07] border border-violet-300/15 text-violet-100 px-2 py-0.5 rounded-full font-bold">
                            {formatPaymentModeLabel(item.mode, lang)}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-violet-100 truncate mt-1">{item.client_name}</div>
                      </div>
                      <div className={`${isRtl ? 'text-left' : 'text-right'} shrink-0`}>
                        <div className="font-mono tabular-nums font-black text-emerald-300 text-sm">
                          +{fmt3(Number(item.amount))} {cur}
                        </div>
                        <div className="font-mono text-[10px] text-violet-300/65 mt-0.5">
                          {formatDateSafe(item.date, lang)} · {item.operator}
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Récapitulatif Journalier des Encaissements */}
      {activeTab === 'RECEPTIONS_CASH' && (
        <div className="erp-glass-surface rounded-2xl overflow-hidden">
          <div className="p-4 bg-[#1c1730]/90 border-b border-violet-300/12 flex items-center justify-between">
            <h3 className="font-bold text-xs uppercase tracking-wider text-white">
              {tr(lang, 'Encaissements Groupés par Journée', 'المقابيض المجمعة حسب اليوم')}
            </h3>
            <span className="font-mono tabular-nums text-xs text-violet-200/75">
              {formatNumberLocalized(dailyCashBreakdown.length, lang)} {tr(lang, 'journée(s)', 'يوم')}
            </span>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase text-[10px] border-b border-violet-300/12">
                <tr>
                  <th className="p-3">{tr(lang, 'Date', 'التاريخ')}</th>
                  <th className="p-3 text-center">{tr(lang, 'Nombre Versements', 'عدد الدفعات')}</th>
                  <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Espèces (TND)', 'نقداً (د.ت)')}
                  </th>
                  <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Chèques / Autres (TND)', 'صكوك / أخرى (د.ت)')}
                  </th>
                  <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'} text-emerald-300 font-bold`}>
                    {tr(lang, 'Total Encaissé (TND)', 'إجمالي المقابيض (د.ت)')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8 font-medium">
                {dailyCashBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-violet-300/55 italic">
                      {tr(
                        lang,
                        'Aucun encaissement journalier à afficher.',
                        'لا توجد مقابيض يومية للعرض.'
                      )}
                    </td>
                  </tr>
                ) : (
                  dailyCashBreakdown.map((row) => (
                    <tr key={row.date} className="hover:bg-violet-400/[0.06] transition-colors">
                      <td className="p-3 font-mono font-bold text-white">
                        {formatDateSafe(row.date, lang)}
                      </td>
                      <td className="p-3 text-center font-mono tabular-nums text-violet-200">
                        {formatNumberLocalized(row.count, lang)}
                      </td>
                      <td className={`p-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums text-violet-100`}>
                        {fmt3(row.especes)}
                      </td>
                      <td className={`p-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums text-violet-200/75`}>
                        {fmt3(row.cheques)}
                      </td>
                      <td className={`p-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums font-black text-emerald-300 text-sm`}>
                        +{fmt3(row.total)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards: Daily Cash Breakdown */}
          <div className="md:hidden divide-y divide-violet-300/10">
            {dailyCashBreakdown.length === 0 ? (
              <div className="p-6 text-center text-xs text-violet-300/55 italic">
                {tr(
                  lang,
                  'Aucun encaissement journalier à afficher.',
                  'لا توجد مقابيض يومية للعرض.'
                )}
              </div>
            ) : (
              dailyCashBreakdown.map((row) => (
                <div key={row.date} className="p-3.5 space-y-2.5 hover:bg-violet-400/[0.05]">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-mono font-bold text-sm text-white">{formatDateSafe(row.date, lang)}</div>
                      <div className="text-[11px] text-violet-300/70">
                        {formatNumberLocalized(row.count, lang)} {tr(lang, 'versement(s)', 'دفعة')}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums font-black text-emerald-300 text-base">
                      +{fmt3(row.total)} {cur}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#151126]/75 p-2.5 rounded-xl border border-violet-300/10">
                    <div>
                      <span className="text-violet-300/65 block">{tr(lang, 'Espèces', 'نقداً:')}</span>
                      <span className="font-mono font-bold text-violet-100">{fmt3(row.especes)}</span>
                    </div>
                    <div className={isRtl ? 'text-left' : 'text-right'}>
                      <span className="text-violet-300/65 block">{tr(lang, 'Chèques / Autres', 'صكوك / أخرى:')}</span>
                      <span className="font-mono font-bold text-violet-200">{fmt3(row.cheques)}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Charges & Dépenses d'Exploitation */}
      {activeTab === 'EXPENSES' && (
        <div className="space-y-4">
          <div className="erp-glass-card p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-extrabold text-sm text-white">
                {tr(
                  lang,
                  'Journal des Charges d’Exploitation de l’Huilerie',
                  'سجل مصاريف وتكاليف استغلال المعصرة'
                )}
              </h3>
              <p className="text-xs text-violet-200/70">
                {tr(
                  lang,
                  'Suivi des dépenses courantes (électricité STEG, maintenance, transport, divers)',
                  'متابعة المصاريف الجارية (الكهرباء، الصيانة، النقل، مصاريف متنوعة)'
                )}
              </p>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              {canExport && (
                <button
                  type="button"
                  onClick={onExportExcel}
                  className="min-h-[42px] px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-bold text-violet-100 flex items-center gap-1.5 transition cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-300" />
                  <span className="hidden sm:inline">
                    {tr(lang, 'Exporter Synthèse', 'تصدير الملخص')}
                  </span>
                </button>
              )}

              {canCreate && (
                <button
                  type="button"
                  onClick={() => {
                    setExpenseError(null);
                    setIsExpenseModalOpen(true);
                  }}
                  className="flex-1 sm:flex-none min-h-[42px] px-4 py-2 bg-rose-600/90 hover:bg-rose-500 text-white rounded-full text-xs font-bold shadow-md flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{tr(lang, 'Enregistrer une Charge', 'تسجيل مصروف جديد')}</span>
                </button>
              )}
            </div>
          </div>

          <div className="erp-glass-surface rounded-2xl overflow-hidden">
            <div className="hidden md:block overflow-x-auto">
              <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs text-violet-200/80`}>
                <thead className="bg-[#251f3f]/90 border-b border-violet-300/12 text-violet-200/80 font-bold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3">{tr(lang, 'Date', 'التاريخ')}</th>
                    <th className="px-4 py-3">{tr(lang, 'Catégorie', 'الصنف')}</th>
                    <th className="px-4 py-3">{tr(lang, 'Libellé de la Dépense', 'بيان المصروف')}</th>
                    <th className="px-4 py-3">{tr(lang, 'Bénéficiaire', 'المستفيد')}</th>
                    <th className="px-4 py-3">{tr(lang, 'Mode', 'الطريقة')}</th>
                    <th className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                      {tr(lang, 'Montant (TND)', 'المبلغ (د.ت)')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-300/8 font-medium">
                  {expenses.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-violet-300/55">
                        {tr(
                          lang,
                          "Aucune dépense d'exploitation enregistrée pour l'instant.",
                          'لا توجد مصاريف مسجلة حالياً.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    expenses.map((e) => (
                      <tr key={e.id} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="px-4 py-3 text-violet-200/75 whitespace-nowrap font-mono">
                          {formatDateSafe(e.date, lang)}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/[0.07] border border-violet-300/15 text-violet-100 font-bold text-[10px]">
                            <Tag className="w-3 h-3 text-violet-300" />
                            {formatExpenseCategory(e.category)}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-bold text-white">{e.label}</td>
                        <td className="px-4 py-3 text-violet-200/75">{e.beneficiary || '—'}</td>
                        <td className="px-4 py-3">
                          <span className="font-mono text-[10px] bg-white/[0.07] border border-violet-300/15 text-violet-100 px-2 py-0.5 rounded-full font-bold">
                            {formatPaymentModeLabel(e.payment_mode, lang)}
                          </span>
                        </td>
                        <td className={`px-4 py-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums font-black text-rose-300 text-sm`}>
                          -{fmt3(Number(e.amount_tnd))}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards: Expenses */}
            <div className="md:hidden divide-y divide-violet-300/10">
              {expenses.length === 0 ? (
                <div className="p-6 text-center text-xs text-violet-300/55">
                  {tr(
                    lang,
                    "Aucune dépense d'exploitation enregistrée pour l'instant.",
                    'لا توجد مصاريف مسجلة حالياً.'
                  )}
                </div>
              ) : (
                expenses.map((e) => (
                  <div key={e.id} className="p-3.5 space-y-2 hover:bg-violet-400/[0.05]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.07] border border-violet-300/15 text-violet-100 font-bold text-[10px]">
                          <Tag className="w-3 h-3 text-violet-300" />
                          {formatExpenseCategory(e.category)}
                        </span>
                        <div className="text-sm font-bold text-white mt-1">{e.label}</div>
                        {e.beneficiary && (
                          <div className="text-xs text-violet-200/70">{e.beneficiary}</div>
                        )}
                      </div>
                      <div className={`${isRtl ? 'text-left' : 'text-right'} shrink-0`}>
                        <div className="font-mono tabular-nums font-black text-rose-300 text-sm">
                          -{fmt3(Number(e.amount_tnd))} {cur}
                        </div>
                        <div className="font-mono text-[10px] text-violet-300/65 mt-0.5">
                          {formatDateSafe(e.date, lang)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-end">
                      <span className="font-mono text-[10px] bg-white/[0.07] border border-violet-300/15 text-violet-100 px-2 py-0.5 rounded-full font-bold">
                        {formatPaymentModeLabel(e.payment_mode, lang)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Personnel Payroll Outflows */}
      {activeTab === 'PAYROLL' && (
        <div className="erp-glass-surface rounded-2xl overflow-hidden">
          <div className="p-4 bg-[#1c1730]/90 border-b border-violet-300/12 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-xs uppercase tracking-wider text-white">
                {tr(
                  lang,
                  'Sorties de Caisse — Personnel & Salaires ({total} {cur})',
                  'صرف الأجور والتسبقات للموظفين ({total} {cur})',
                  { total: fmt3(payrollOutflow), cur }
                )}
              </h3>
              <p className="text-[11px] text-violet-200/70">
                {tr(
                  lang,
                  'Avances (BON-ADV : {advances} {cur}) + Soldes Nets de Paie (BON-PAY : {salaries} {cur})',
                  'التسبقات ({advances} {cur}) + صافي الأجور المدفوعة ({salaries} {cur})',
                  {
                    advances: fmt3(advancesOutflow),
                    salaries: fmt3(netSalariesOutflow),
                    cur,
                  }
                )}
              </p>
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase text-[10px] border-b border-violet-300/12">
                <tr>
                  <th className="p-3">{tr(lang, 'Type & N° Bon', 'النوع ورقم الوصل')}</th>
                  <th className="p-3">{tr(lang, 'Date', 'التاريخ')}</th>
                  <th className="p-3">{tr(lang, 'Employé', 'العامل / الموظف')}</th>
                  <th className="p-3">{tr(lang, 'Période', 'الفترة')}</th>
                  <th className="p-3">{tr(lang, 'Mode', 'طريقة الدفع')}</th>
                  <th className={`p-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                    {tr(lang, 'Sortie Caisse (TND)', 'المبلغ المصروف (د.ت)')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8">
                {salaryAdvances.length === 0 && salaryPayments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-violet-300/55 italic">
                      {tr(
                        lang,
                        'Aucun versement salarial ou avance enregistré.',
                        'لا توجد أي دفعات أجور أو تسبقات مسجلة.'
                      )}
                    </td>
                  </tr>
                ) : (
                  [
                    ...salaryAdvances.map((a) => ({
                      id: a.id,
                      kind: tr(lang, 'Avance (BON-ADV)', 'تسبقة (سلفة)'),
                      doc: a.doc_number,
                      date: a.advance_date,
                      emp: a.employee_name,
                      period: a.period_month,
                      mode: a.payment_mode,
                      amount: Number(a.amount_tnd || 0),
                    })),
                    ...salaryPayments.map((p) => ({
                      id: p.id,
                      kind: tr(lang, 'Solde Paie (BON-PAY)', 'خلاص راتب'),
                      doc: p.doc_number,
                      date: p.payment_date,
                      emp: p.employee_name,
                      period: p.period_month,
                      mode: p.payment_mode,
                      amount: Number(p.net_paid_tnd || 0),
                    })),
                  ]
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((row) => (
                      <tr key={row.id} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="p-3">
                          <span className="font-mono font-bold text-white block">
                            {row.doc}
                          </span>
                          <span className="text-[10px] text-violet-300/70">{row.kind}</span>
                        </td>
                        <td className="p-3 font-mono text-violet-200/75">{formatDateSafe(row.date, lang)}</td>
                        <td className="p-3 font-bold text-violet-100">{row.emp}</td>
                        <td className="p-3 font-mono text-violet-200/75">{row.period}</td>
                        <td className="p-3">
                          <span className="font-mono text-[10px] bg-white/[0.07] border border-violet-300/15 text-violet-100 px-2.5 py-0.5 rounded-full font-bold">
                            {formatPaymentModeLabel(row.mode, lang)}
                          </span>
                        </td>
                        <td className={`p-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums font-black text-rose-300`}>
                          -{fmt3(row.amount)} {cur}
                        </td>
                      </tr>
                    ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards: Payroll Outflows */}
          <div className="md:hidden divide-y divide-violet-300/10">
            {salaryAdvances.length === 0 && salaryPayments.length === 0 ? (
              <div className="p-6 text-center text-xs text-violet-300/55 italic">
                {tr(
                  lang,
                  'Aucun versement salarial ou avance enregistré.',
                  'لا توجد أي دفعات أجور أو تسبقات مسجلة.'
                )}
              </div>
            ) : (
              [
                ...salaryAdvances.map((a) => ({
                  id: a.id,
                  kind: tr(lang, 'Avance (BON-ADV)', 'تسبقة (سلفة)'),
                  doc: a.doc_number,
                  date: a.advance_date,
                  emp: a.employee_name,
                  period: a.period_month,
                  mode: a.payment_mode,
                  amount: Number(a.amount_tnd || 0),
                })),
                ...salaryPayments.map((p) => ({
                  id: p.id,
                  kind: tr(lang, 'Solde Paie (BON-PAY)', 'خلاص راتب'),
                  doc: p.doc_number,
                  date: p.payment_date,
                  emp: p.employee_name,
                  period: p.period_month,
                  mode: p.payment_mode,
                  amount: Number(p.net_paid_tnd || 0),
                })),
              ]
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((row) => (
                  <div key={row.id} className="p-3.5 space-y-1.5 hover:bg-violet-400/[0.05]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-xs text-white">{row.doc}</span>
                          <span className="text-[10px] text-violet-300/75 bg-white/[0.06] px-2 py-0.5 rounded-full">
                            {row.kind}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-violet-100 truncate mt-1">{row.emp}</div>
                      </div>
                      <div className={`${isRtl ? 'text-left' : 'text-right'} shrink-0`}>
                        <div className="font-mono tabular-nums font-black text-rose-300 text-sm">
                          -{fmt3(row.amount)} {cur}
                        </div>
                        <div className="font-mono text-[10px] text-violet-300/65 mt-0.5">
                          {formatDateSafe(row.date, lang)} · {row.period}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-end">
                      <span className="font-mono text-[10px] bg-white/[0.07] border border-violet-300/15 text-violet-100 px-2 py-0.5 rounded-full font-bold">
                        {formatPaymentModeLabel(row.mode, lang)}
                      </span>
                    </div>
                  </div>
                ))
            )}
          </div>
        </div>
      )}

      {/* Modal Add Expense */}
      {isExpenseModalOpen && (
        <ModalPortal>
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          {...expenseBackdropProps}
          className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
        >
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden erp-sheet-enter pb-safe sm:pb-0">
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#1c1730]/95 shrink-0">
              <div className="w-10 h-1 rounded-full bg-violet-300/35" />
            </div>
            <div className="bg-[#1c1730]/95 border-b border-violet-300/12 px-5 sm:px-6 py-3.5 sm:py-4 text-white flex items-center justify-between shrink-0">
              <h3 className="font-extrabold text-sm">
                {tr(lang, 'Nouvelle Dépense d’Exploitation', 'تسجيل مصروف جديد للمعصرة')}
              </h3>
              <button
                type="button"
                disabled={isSubmittingExpense}
                onClick={() => setIsExpenseModalOpen(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-violet-300/70 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateExpense} className="p-5 sm:p-6 space-y-3.5 overflow-y-auto">
              {expenseError && (
                <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
                  <span>{expenseError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-violet-200/80 mb-1">
                    {tr(lang, 'Date *', 'التاريخ *')}
                  </label>
                  <input
                    type="date"
                    required
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-violet-200/80 mb-1">
                    {tr(lang, 'Catégorie *', 'الصنف *')}
                  </label>
                  <select
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value as any)}
                    className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  >
                    <option value="ENERGIE_ELECTRICITE">
                      {tr(lang, 'Énergie & Électricité (STEG)', 'الكهرباء والطاقة (STEG)')}
                    </option>
                    <option value="MAIN_DOEUVRE">
                      {tr(lang, 'Main d’œuvre saisonnière', 'اليد العاملة الموسمية')}
                    </option>
                    <option value="MAINTENANCE_PIECES">
                      {tr(lang, 'Maintenance & Pièces', 'الصيانة وقطع الغيار')}
                    </option>
                    <option value="EAU_ASSAINISSEMENT">
                      {tr(lang, 'Eau & Lavage', 'الماء والتنظيف')}
                    </option>
                    <option value="TRANSPORT">
                      {tr(lang, 'Carburant & Transport', 'الوقود والنقل')}
                    </option>
                    <option value="DIVERS">
                      {tr(lang, 'Frais divers', 'مصاريف متنوعة')}
                    </option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Libellé de la Dépense *', 'بيان المصروف *')}
                </label>
                <input
                  type="text"
                  required
                  value={expLabel}
                  onChange={(e) => setExpLabel(e.target.value)}
                  placeholder={tr(lang, 'Ex: Facture STEG', 'مثال: فاتورة الكهرباء')}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-violet-200/80 mb-1">
                    {tr(lang, 'Montant (TND) *', 'المبلغ (د.ت) *')}
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    required
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder="850.000"
                    className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-rose-300 placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-violet-200/80 mb-1">
                    {tr(lang, 'Mode de Paiement', 'طريقة الدفع')}
                  </label>
                  <select
                    value={expPaymentMode}
                    onChange={(e) => setExpPaymentMode(e.target.value as any)}
                    className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  >
                    <option value="ESPECES">{tr(lang, 'Espèces', 'نقداً')}</option>
                    <option value="CHEQUE">{tr(lang, 'Chèque', 'صك بنكي (شيك)')}</option>
                    <option value="VIREMENT">{tr(lang, 'Virement', 'تحويل بنكي')}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Bénéficiaire / Fournisseur', 'المستفيد / المزود')}
                </label>
                <input
                  type="text"
                  value={expBeneficiary}
                  onChange={(e) => setExpBeneficiary(e.target.value)}
                  placeholder={tr(lang, 'Ex: STEG', 'مثال: الشركة التونسية للكهرباء')}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-violet-300/12">
                <button
                  type="button"
                  disabled={isSubmittingExpense}
                  onClick={() => setIsExpenseModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-bold text-violet-100 cursor-pointer"
                >
                  {tr(lang, 'Annuler', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingExpense}
                  className="min-h-[42px] px-5 py-2 bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white rounded-full text-xs font-bold shadow-md flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmittingExpense && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>{tr(lang, 'Enregistrer la Dépense', 'حفظ المصروف')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
