/**
 * Export and Print Utilities for OLIVERPA ERP
 * Generates localized XLSX workbooks across FR / EN / AR / ES / IT
 */
import * as XLSX from 'xlsx';
import { TankStockDetail, ClientStockSummary } from '../types/stock';
import {
  OliveReception,
  ProductionBatch,
  GrignonSale,
  PurchaseBatch,
  ExpenseItem,
  Employee,
  SalaryAdvance,
  SalaryPayment,
  SalesVoucher,
  SalesVoucherPayment,
} from '../types/production';
import { resolveGrignonPricePerKg } from './grignonPricing';
import {
  buildSalesCustomerStatementLine,
  type CustomerAccountStatementData,
  type SupplierAccountStatementData,
  type SalesCustomerAccountStatementData,
} from './statements';
import {
  Language,
  tr,
  formatDateLocalized,
  formatDateTimeLocalized,
  formatPaymentModeLabel,
  formatPaymentStatusLabel,
  formatReceptionStatusLabel,
} from './i18n';
import { sanitizeExcelRows } from './sanitize';
import {
  formatMalaxeursDisplay,
  parseMalaxeurNumbersFromBatch,
} from './triturationWorkflow';

function fmtDate(val: string | null | undefined, lang: Language = 'fr'): string {
  if (!val) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  return formatDateLocalized(val, lang);
}

export function exportTanksToExcel(
  tanks: TankStockDetail[],
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const rows = tanks.map((t) => ({
    [tr(lang, 'Code Cuve')]: t.tank.code,
    [tr(lang, 'Désignation')]: t.tank.name,
    [tr(lang, 'Capacité (L)')]: t.tank.capacity,
    [tr(lang, 'Stock Actuel (L)')]: t.current_quantity,
    [tr(lang, 'Remplissage (%)')]: `${t.fill_percentage}%`,
    [tr(lang, 'Disponible (L)')]: t.remaining_capacity,
    [tr(lang, 'Statut')]: t.is_alert
      ? tr(lang, 'ALERTE SEUIL DÉPASSÉ')
      : tr(lang, 'NORMAL'),
    [tr(lang, 'Nombre de Producteurs')]: t.clients_breakdown.length,
    [tr(lang, 'Détail Producteurs')]: t.clients_breakdown
      .map((c) => `${c.party_name} (${c.quantity}L)`)
      .join('; '),
  }));

  const ws = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Stock_Cuves');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Stock_Cuves_${dateStr}.xlsx`);
}

export function exportClientsToExcel(
  clients: ClientStockSummary[],
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const rows = clients.map((c) => ({
    [tr(lang, 'Code Client')]: c.party.code,
    [tr(lang, 'Nom Client')]: c.party.name,
    [tr(lang, 'Téléphone')]: c.party.phone || '-',
    [tr(lang, 'Huile en Stock (L)')]: c.total_quantity,
    [tr(lang, 'Répartition par Cuve')]: c.tanks_distribution
      .map((td) => `${td.tank_code}: ${td.quantity}L`)
      .join('; '),
    [tr(lang, 'Total Opérations')]: c.total_operations,
    [tr(lang, 'Dernier Mouvement')]: fmtDate(c.last_operation_date, lang),
  }));

  const ws = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Stock_Clients');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Stock_Clients_${dateStr}.xlsx`);
}

export function exportOliveReceptionsToExcel(
  receptions: OliveReception[],
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const rows = receptions.map((r) => ({
    [tr(lang, 'N° Ticket')]: r.ticket_number,
    [tr(lang, 'Date')]: fmtDate(r.date, lang),
    [tr(lang, 'Code Client')]: r.party_code || '-',
    [tr(lang, 'Client / Producteur')]: r.party_name,
    [tr(lang, 'Téléphone')]: r.phone || '-',
    [tr(lang, 'Matricule Véhicule')]: r.vehicle_plate || '-',
    [tr(lang, 'Chauffeur')]: r.driver_name || '-',
    [tr(lang, 'Poids Brut (KG)')]: r.gross_weight_kg,
    [tr(lang, 'Tare (KG)')]: r.tare_weight_kg,
    [tr(lang, 'Poids Net (KG)')]: r.net_weight_kg,
    [tr(lang, 'Tarif (TND/KG)')]: Number(r.milling_fee_per_kg || 0).toFixed(3),
    [tr(lang, 'Montant Total (TND)')]: Number(r.total_milling_fee_tnd || 0).toFixed(3),
    [tr(lang, 'Payé (TND)')]: Number(r.paid_amount_tnd || 0).toFixed(3),
    [tr(lang, 'Reste (TND)')]: Number(r.remaining_amount_tnd || 0).toFixed(3),
    [tr(lang, 'Statut Paiement')]: formatPaymentStatusLabel(r.payment_status, lang),
    [tr(lang, 'Statut')]: formatReceptionStatusLabel(r.status, lang),
    [tr(lang, 'Opérateur')]: r.operator,
    [tr(lang, 'Notes')]: r.notes || '',
  }));

  const ws = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Receptions_Olives');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Receptions_Olives_${dateStr}.xlsx`);
}

export function exportProductionToExcel(
  batches: ProductionBatch[],
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const rows = batches.map((b) => ({
    [tr(lang, 'N° Bon Trituration')]: b.ticket_number,
    [tr(lang, 'N° Réception')]: b.reception_ticket,
    [tr(lang, 'Producteur')]: b.party_name,
    [tr(lang, 'Malaxeur(s)')]: formatMalaxeursDisplay(parseMalaxeurNumbersFromBatch(b), undefined, lang),
    [tr(lang, 'Olives Net (KG)')]: b.olives_net_kg,
    [tr(lang, 'Huile Produite (KG)')]: b.oil_quantity_kg,
    [tr(lang, 'Volume Huile (L · 1kg=1.1L)')]: b.oil_quantity_litres,
    [tr(lang, 'Rendement (%)')]: `${Number(b.yield_percentage).toFixed(2)}%`,
    [tr(lang, 'Rendement (L / 100 KG)')]: Number(b.yield_litres_per_100kg).toFixed(2),
    [tr(lang, 'Grignons Estimés (KG)')]: b.grignons_estimated_kg,
    [tr(lang, 'Destination Huile')]: b.oil_destination,
    [tr(lang, 'Statut')]: b.is_confirmed
      ? tr(lang, 'CONFIRMÉ (VERROUILLÉ)')
      : tr(lang, 'EN ATTENTE'),
    [tr(lang, 'Confirmé par')]: b.confirmed_by || '-',
    [tr(lang, 'Opérateur')]: b.operator,
    [tr(lang, 'Date')]: fmtDate(b.started_at, lang),
  }));

  const ws = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Trituration_Production');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Trituration_${dateStr}.xlsx`);
}

export function exportGrignonsToExcel(
  sales: GrignonSale[],
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const rows = sales.map((s) => ({
    [tr(lang, 'N° Bon Vente')]: s.doc_number,
    [tr(lang, 'Date')]: fmtDate(s.date, lang),
    [tr(lang, 'Acheteur')]: s.buyer_name,
    [tr(lang, 'Matricule Camion')]: s.truck_plate || '-',
    [tr(lang, 'Chauffeur')]: s.driver_name || '-',
    [tr(lang, 'Poids Brut (KG)')]: s.gross_weight_kg,
    [tr(lang, 'Tare (KG)')]: s.tare_weight_kg,
    [tr(lang, 'Poids Net (KG)')]: s.net_weight_kg,
    [tr(lang, 'Prix par kg (TND / KG)')]: resolveGrignonPricePerKg(s).toFixed(3),
    [tr(lang, 'Total (TND)')]: Number(s.total_price_tnd).toFixed(3),
    [tr(lang, 'Mode Paiement')]: formatPaymentModeLabel(s.payment_mode, lang),
    [tr(lang, 'Statut')]: formatPaymentStatusLabel(s.payment_status, lang),
    [tr(lang, 'Opérateur')]: s.operator,
  }));

  const ws = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Ventes_Grignons');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Ventes_Grignons_${dateStr}.xlsx`);
}

export function exportPurchasesToExcel(
  purchases: PurchaseBatch[],
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const rows = purchases.map((p) => ({
    [tr(lang, 'N° Bon Achat')]: p.doc_number,
    [tr(lang, 'Date')]: fmtDate(p.date, lang),
    [tr(lang, 'Fournisseur')]: p.supplier_name,
    [tr(lang, 'Téléphone')]: p.supplier_phone || '-',
    [tr(lang, 'Type Produit')]:
      p.item_type === 'OLIVES' ? tr(lang, 'Olives') : tr(lang, 'Huile en vrac'),
    [tr(lang, 'Quantité')]: p.quantity,
    [tr(lang, 'Unité')]: p.item_type === 'OLIVES' ? 'KG' : 'L',
    [tr(lang, 'Prix Unitaire (TND)')]: Number(p.unit_price_tnd).toFixed(3),
    [tr(lang, 'Total (TND)')]: Number(p.total_price_tnd).toFixed(3),
    [tr(lang, 'Mode Paiement')]: formatPaymentModeLabel(p.payment_mode, lang),
    [tr(lang, 'Statut')]: formatPaymentStatusLabel(p.payment_status, lang),
    [tr(lang, 'Opérateur')]: p.operator,
    [tr(lang, 'Notes')]: p.notes || '',
  }));

  const ws = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Achats_Huilerie');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Achats_Huilerie_${dateStr}.xlsx`);
}

export function exportPersonnelToExcel(
  employees: Employee[],
  advances: SalaryAdvance[],
  payments: SalaryPayment[],
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const empRows = employees.map((e) => ({
    [tr(lang, 'Code')]: e.code,
    [tr(lang, 'Nom Complet')]: e.full_name,
    [tr(lang, 'Poste')]: e.role_title,
    [tr(lang, 'Téléphone')]: e.phone || '-',
    [tr(lang, 'Salaire Base (TND)')]: Number(e.base_salary_tnd).toFixed(3),
    [tr(lang, 'Date Embauche')]: fmtDate(e.hire_date, lang),
    [tr(lang, 'Statut')]: e.is_active ? tr(lang, 'ACTIF') : tr(lang, 'INACTIF'),
  }));

  const advRows = advances.map((a) => ({
    [tr(lang, 'N° Bon Avance')]: a.doc_number,
    [tr(lang, 'Date')]: fmtDate(a.advance_date, lang),
    [tr(lang, 'Mois')]: a.period_month,
    [tr(lang, 'Employé')]: a.employee_name,
    [tr(lang, 'Montant (TND)')]: Number(a.amount_tnd).toFixed(3),
    [tr(lang, 'Mode')]: formatPaymentModeLabel(a.payment_mode, lang),
    [tr(lang, 'Statut')]: a.is_settled
      ? tr(lang, 'Déduit / Soldé')
      : tr(lang, 'En cours'),
    [tr(lang, 'Opérateur')]: a.operator,
  }));

  const payRows = payments.map((p) => ({
    [tr(lang, 'N° Bon Paie')]: p.doc_number,
    [tr(lang, 'Mois')]: p.period_month,
    [tr(lang, 'Date')]: fmtDate(p.payment_date, lang),
    [tr(lang, 'Employé')]: p.employee_name,
    [tr(lang, 'Salaire Base (TND)')]: Number(p.base_salary_tnd).toFixed(3),
    [tr(lang, 'Avances Déduites (TND)')]: Number(p.total_advances_tnd).toFixed(3),
    [tr(lang, 'Net Payé (TND)')]: Number(p.net_paid_tnd).toFixed(3),
    [tr(lang, 'Mode')]: formatPaymentModeLabel(p.payment_mode, lang),
    [tr(lang, 'Opérateur')]: p.operator,
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sanitizeExcelRows(empRows)), 'Employes');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sanitizeExcelRows(advRows)), 'Avances_Salaires');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sanitizeExcelRows(payRows)), 'Reglements_Paie');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Personnel_Paie_${dateStr}.xlsx`);
}

export function exportSalesVouchersToExcel(
  vouchers: SalesVoucher[],
  companyName: string = 'OLIVERPA',
  voucherPayments: SalesVoucherPayment[] = [],
  legacyPayeFallback: boolean = false,
  lang: Language = 'fr'
) {
  const rows = vouchers.map((v) => {
    const line = buildSalesCustomerStatementLine(v, voucherPayments, { legacyPayeFallback });
    const allocText =
      (v.tank_allocations || [])
        .map((a) => `${a.tank_code || a.tank_name || a.tank_id}: ${Number(a.quantity).toFixed(3)} L`)
        .join('; ') || '-';
    return {
      [tr(lang, 'N° Bon de Vente')]: v.doc_number,
      [tr(lang, 'Date')]: fmtDate(v.date, lang),
      [tr(lang, 'Client')]: v.client_name,
      [tr(lang, 'Téléphone')]: v.client_phone || '-',
      [tr(lang, 'Numéro ID')]: v.client_id_number || '-',
      [tr(lang, 'Matricule Fiscal')]: v.tax_id || '-',
      [tr(lang, 'Articles')]: (v.items || [])
        .map((it) => `${it.designation} (${it.quantity} × ${Number(it.unit_price_tnd).toFixed(3)})`)
        .join('; '),
      [tr(lang, 'Piles / Cuves')]: allocText,
      [tr(lang, 'Total (TND)')]: line.totalAmountTnd.toFixed(3),
      [tr(lang, 'Payé (TND)')]: line.paidAmountTnd.toFixed(3),
      [tr(lang, 'Reste (TND)')]: line.remainingAmountTnd.toFixed(3),
      [tr(lang, 'Statut Paiement')]: formatPaymentStatusLabel(line.paymentStatus, lang),
      [tr(lang, 'État Bon')]: v.status === 'ANNULE' ? tr(lang, 'ANNULÉ') : tr(lang, 'VALIDÉ'),
      [tr(lang, 'Opérateur')]: v.operator,
    };
  });

  const ws = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Bons_De_Vente');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Bons_De_Vente_${dateStr}.xlsx`);
}

export function exportFinancesToExcel(
  millingTotalTnd: number,
  grignonTotalTnd: number,
  purchasesTotalTnd: number,
  expenses: ExpenseItem[],
  companyName: string = 'OLIVERPA',
  salaryAdvances: SalaryAdvance[] = [],
  salaryPayments: SalaryPayment[] = [],
  bonVenteTotalTnd: number = 0,
  lang: Language = 'fr'
) {
  const expensesTotal = expenses.reduce((a, b) => a + Number(b.amount_tnd || 0), 0);
  const advancesTotal = salaryAdvances.reduce((a, b) => a + Number(b.amount_tnd || 0), 0);
  const netSalariesTotal = salaryPayments.reduce((a, b) => a + Number(b.net_paid_tnd || 0), 0);
  const payrollTotal = advancesTotal + netSalariesTotal;
  const netBalance =
    millingTotalTnd +
    grignonTotalTnd +
    bonVenteTotalTnd -
    purchasesTotalTnd -
    expensesTotal -
    payrollTotal;

  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const colPoste = tr(lang, 'Poste');
  const colAmount = tr(lang, 'Montant (TND)');

  const summaryRows = [
    { [colPoste]: tr(lang, 'Recettes Mouture Encaissées (BON-OLV)'), [colAmount]: r3(millingTotalTnd) },
    { [colPoste]: tr(lang, 'Recettes Ventes Grignons (BON-GRI)'), [colAmount]: r3(grignonTotalTnd) },
    { [colPoste]: tr(lang, 'Recettes Bons de Vente Encaissés (BON-VTE)'), [colAmount]: r3(bonVenteTotalTnd) },
    { [colPoste]: tr(lang, 'Achats Olives & Huile (BON-ACH)'), [colAmount]: r3(-purchasesTotalTnd) },
    { [colPoste]: tr(lang, 'Charges d’Exploitation Totales'), [colAmount]: r3(-expensesTotal) },
    { [colPoste]: tr(lang, 'Avances sur Salaires (BON-ADV)'), [colAmount]: r3(-advancesTotal) },
    { [colPoste]: tr(lang, 'Soldes Salaires Versés (BON-PAY)'), [colAmount]: r3(-netSalariesTotal) },
    { [colPoste]: tr(lang, 'SOLDE NET DE CAISSE'), [colAmount]: r3(netBalance) },
  ];

  const expenseRows = expenses.map((e) => ({
    [tr(lang, 'Date')]: fmtDate(e.date, lang),
    [tr(lang, 'Catégorie')]:
      e.category === 'ENERGIE_ELECTRICITE'
        ? tr(lang, 'Énergie & Électricité (STEG)', 'الكهرباء والطاقة (STEG)')
        : e.category === 'MAIN_DOEUVRE'
        ? tr(lang, 'Main d’œuvre saisonnière', 'اليد العاملة الموسمية')
        : e.category === 'MAINTENANCE_PIECES'
        ? tr(lang, 'Maintenance & Pièces', 'الصيانة وقطع الغيار')
        : e.category === 'EAU_ASSAINISSEMENT'
        ? tr(lang, 'Eau & Lavage', 'الماء والتنظيف')
        : e.category === 'TRANSPORT'
        ? tr(lang, 'Carburant & Transport', 'الوقود والنقل')
        : e.category === 'DIVERS'
        ? tr(lang, 'Frais divers', 'مصاريف متنوعة')
        : tr(lang, e.category),
    [tr(lang, 'Libellé')]: e.label,
    [tr(lang, 'Bénéficiaire')]: e.beneficiary || '-',
    [tr(lang, 'Mode Règlement')]: formatPaymentModeLabel(e.payment_mode, lang),
    [colAmount]: Number(e.amount_tnd).toFixed(3),
  }));

  const payrollRows = [
    ...salaryAdvances.map((a) => ({
      [tr(lang, 'Type')]: tr(lang, 'Avance (BON-ADV)'),
      [tr(lang, 'N° Bon')]: a.doc_number,
      [tr(lang, 'Date')]: fmtDate(a.advance_date, lang),
      [tr(lang, 'Mois')]: a.period_month,
      [tr(lang, 'Employé')]: a.employee_name,
      [tr(lang, 'Mode')]: formatPaymentModeLabel(a.payment_mode, lang),
      [tr(lang, 'Sortie Caisse (TND)')]: Number(a.amount_tnd).toFixed(3),
    })),
    ...salaryPayments.map((p) => ({
      [tr(lang, 'Type')]: tr(lang, 'Solde Paie (BON-PAY)'),
      [tr(lang, 'N° Bon')]: p.doc_number,
      [tr(lang, 'Date')]: fmtDate(p.payment_date, lang),
      [tr(lang, 'Mois')]: p.period_month,
      [tr(lang, 'Employé')]: p.employee_name,
      [tr(lang, 'Mode')]: formatPaymentModeLabel(p.payment_mode, lang),
      [tr(lang, 'Sortie Caisse (TND)')]: Number(p.net_paid_tnd).toFixed(3),
    })),
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sanitizeExcelRows(summaryRows)), 'Bilan_Financier');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sanitizeExcelRows(expenseRows)), 'Detail_Depenses');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sanitizeExcelRows(payrollRows)), 'Masse_Salariale');

  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${companyName.replace(/\s+/g, '_')}_Finances_Caisse_${dateStr}.xlsx`);
}

export function exportCustomerStatementToExcel(
  statement: CustomerAccountStatementData,
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const periodLabel =
    statement.startDate || statement.endDate
      ? `${statement.startDate || '...'} → ${statement.endDate || '...'}`
      : tr(lang, 'Toutes les dates', 'جميع الفترات');

  const colKey = tr(lang, 'Rubrique', 'البيان');
  const colVal = tr(lang, 'Valeur', 'القيمة');

  const summaryRows = [
    { [colKey]: tr(lang, 'Entreprise', 'المعصرة'), [colVal]: companyName },
    {
      [colKey]: tr(lang, 'Client / Producteur', 'الحريف'),
      [colVal]: `${statement.party.name} (${statement.party.code})`,
    },
    { [colKey]: tr(lang, 'Téléphone', 'الهاتف'), [colVal]: statement.party.phone || '-' },
    { [colKey]: tr(lang, 'Période sélectionnée', 'الفترة المختارة'), [colVal]: periodLabel },
    {
      [colKey]: tr(lang, 'Date de génération', 'تاريخ الإصدار'),
      [colVal]: formatDateTimeLocalized(statement.generatedAt, lang),
    },
    {
      [colKey]: tr(lang, 'Nombre de bons (Période)', 'عدد الوصولات (الفترة)'),
      [colVal]: statement.periodSummary.receiptsCount,
    },
    {
      [colKey]: tr(lang, 'Quantité reçue (KG - Période)', 'الكمية المستلمة (كغ - الفترة)'),
      [colVal]: statement.periodSummary.totalQuantityKg,
    },
    {
      [colKey]: tr(lang, 'Montant Total (Période - TND)', 'المبلغ الإجمالي (الفترة - د.ت)'),
      [colVal]: statement.periodSummary.totalAmountTnd.toFixed(3),
    },
    {
      [colKey]: tr(lang, 'Montant Payé (Période - TND)', 'المبلغ المدفوع (الفترة - د.ت)'),
      [colVal]: statement.periodSummary.totalPaidTnd.toFixed(3),
    },
    {
      [colKey]: tr(lang, 'Solde Restant (Période - TND)', 'الرصيد المتبقي (الفترة - د.ت)'),
      [colVal]: statement.periodSummary.totalOutstandingTnd.toFixed(3),
    },
    {
      [colKey]: tr(
        lang,
        'Solde Global du Compte (Toutes périodes - TND)',
        'الرصيد الإجمالي العام للحساب (كل الفترات - د.ت)'
      ),
      [colVal]: statement.overallSummary.totalOutstandingTnd.toFixed(3),
    },
  ];

  const receiptRows = statement.receipts.map((line) => ({
    [tr(lang, 'N° Bon', 'رقم الوصل')]: line.reception.ticket_number,
    [tr(lang, 'Date & Heure', 'التاريخ والتوقيت')]: formatDateTimeLocalized(
      line.reception.created_at || line.reception.date,
      lang
    ),
    [tr(lang, 'Quantité Net (KG)', 'الكمية الصافية (كغ)')]: line.netWeightKg,
    [tr(lang, 'Montant Total (TND)', 'المبلغ الجملي (د.ت)')]: line.totalAmountTnd.toFixed(3),
    [tr(lang, 'Montant Payé (TND)', 'المبلغ المدفوع (د.ت)')]: line.paidAmountTnd.toFixed(3),
    [tr(lang, 'Reste Impayé (TND)', 'المتبقي غير المدفوع (د.ت)')]: line.remainingAmountTnd.toFixed(3),
    [tr(lang, 'Statut Paiement', 'حالة الدفع')]: formatPaymentStatusLabel(line.paymentStatus, lang),
    [tr(lang, 'Détails Paiements', 'تفاصيل الدفعات')]:
      line.payments.length > 0
        ? line.payments
            .map(
              (p) =>
                `${fmtDate(p.payment_date, lang)}: ${Number(p.amount_tnd).toFixed(3)} TND (${formatPaymentModeLabel(
                  p.payment_mode,
                  lang
                )}${p.reference ? ` · ${p.reference}` : ''})`
            )
            .join(' | ')
        : '-',
  }));

  const paymentRows = statement.receipts.flatMap((line) =>
    line.payments.map((p) => ({
      [tr(lang, 'N° Bon', 'رقم الوصل')]: line.reception.ticket_number,
      [tr(lang, 'Date Paiement', 'تاريخ الدفع')]: fmtDate(p.payment_date, lang),
      [tr(lang, 'Montant (TND)', 'المبلغ (د.ت)')]: Number(p.amount_tnd).toFixed(3),
      [tr(lang, 'Mode', 'الطريقة')]: formatPaymentModeLabel(p.payment_mode, lang),
      [tr(lang, 'Référence', 'المرجع')]: p.reference || '-',
      [tr(lang, 'Opérateur', 'المسؤول')]: p.operator || '-',
    }))
  );

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sanitizeExcelRows(summaryRows)), 'Resume_Compte');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      sanitizeExcelRows(
        receiptRows.length > 0
          ? receiptRows
          : [{ Info: tr(lang, 'Aucun bon sur la période', 'لا توجد وصولات في هذه الفترة') }]
      )
    ),
    'Bons_Reception'
  );
  if (paymentRows.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(sanitizeExcelRows(paymentRows)),
      'Detail_Paiements'
    );
  }

  const dateStr = new Date().toISOString().split('T')[0];
  const safeName = statement.party.name.replace(/[^\w\u0600-\u06FF]+/g, '_');
  XLSX.writeFile(
    wb,
    `${companyName.replace(/\s+/g, '_')}_Releve_Client_${safeName}_${dateStr}.xlsx`
  );
}

export function exportSupplierStatementToExcel(
  statement: SupplierAccountStatementData,
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const periodLabel =
    statement.startDate || statement.endDate
      ? `${statement.startDate || '...'} → ${statement.endDate || '...'}`
      : tr(lang, 'Toutes les dates', 'جميع الفترات');

  const colKey = tr(lang, 'Rubrique', 'البيان');
  const colVal = tr(lang, 'Valeur', 'القيمة');

  const summaryRows = [
    { [colKey]: tr(lang, 'Entreprise', 'المعصرة'), [colVal]: companyName },
    { [colKey]: tr(lang, 'Fournisseur', 'المزود'), [colVal]: statement.supplier.name },
    { [colKey]: tr(lang, 'Téléphone', 'الهاتف'), [colVal]: statement.supplier.phone || '-' },
    { [colKey]: tr(lang, 'Période sélectionnée', 'الفترة المختارة'), [colVal]: periodLabel },
    {
      [colKey]: tr(lang, 'Date de génération', 'تاريخ الإصدار'),
      [colVal]: formatDateTimeLocalized(statement.generatedAt, lang),
    },
    {
      [colKey]: tr(lang, 'Nombre d’achats (Période)', 'عدد المشتريات (الفترة)'),
      [colVal]: statement.periodSummary.purchasesCount,
    },
    {
      [colKey]: tr(lang, 'Olives achetées (KG - Période)', 'الزيتون المشترى (كغ - الفترة)'),
      [colVal]: statement.periodSummary.totalOlivesKg,
    },
    {
      [colKey]: tr(lang, 'Huile achetée (L - Période)', 'الزيت المشترى (لتر - الفترة)'),
      [colVal]: statement.periodSummary.totalOilLitres,
    },
    {
      [colKey]: tr(lang, 'Total Achats (Période - TND)', 'إجمالي المشتريات (الفترة - د.ت)'),
      [colVal]: statement.periodSummary.totalAmountTnd.toFixed(3),
    },
    {
      [colKey]: tr(lang, 'Total Payé (Période - TND)', 'إجمالي المدفوع (الفترة - د.ت)'),
      [colVal]: statement.periodSummary.totalPaidTnd.toFixed(3),
    },
    {
      [colKey]: tr(lang, 'Reste Dû (Période - TND)', 'المستحق للمزود (الفترة - د.ت)'),
      [colVal]: statement.periodSummary.totalOutstandingTnd.toFixed(3),
    },
    {
      [colKey]: tr(
        lang,
        'Solde Global Dû au Fournisseur (Toutes périodes - TND)',
        'الرصيد الإجمالي العام المستحق للمزود (كل الفترات - د.ت)'
      ),
      [colVal]: statement.overallSummary.totalOutstandingTnd.toFixed(3),
    },
  ];

  const purchaseRows = statement.purchases.map((line) => ({
    [tr(lang, 'N° Document', 'رقم الوصل')]: line.purchase.doc_number,
    [tr(lang, 'Date Achat', 'تاريخ الشراء')]: fmtDate(line.isoDate, lang),
    [tr(lang, 'Description Produit', 'المنتج / الوصف')]:
      tr(lang, line.productDescriptionFr, line.productDescriptionAr) +
      (line.purchase.notes ? ` (${line.purchase.notes})` : ''),
    [tr(lang, 'Quantité', 'الكمية')]: line.quantity,
    [tr(lang, 'Unité', 'الوحدة')]: tr(lang, line.unitLabelFr, line.unitLabelAr),
    [tr(lang, 'Prix Unitaire (TND)', 'سعر الوحدة (د.ت)')]: line.unitPriceTnd.toFixed(3),
    [tr(lang, 'Montant Total (TND)', 'المبلغ الجملي (د.ت)')]: line.totalAmountTnd.toFixed(3),
    [tr(lang, 'Déjà Payé (TND)', 'المبلغ المدفوع (د.ت)')]: line.paidAmountTnd.toFixed(3),
    [tr(lang, 'Reste à Payer (TND)', 'المتبقي للدفع (د.ت)')]: line.remainingAmountTnd.toFixed(3),
    [tr(lang, 'Statut Paiement', 'حالة الدفع')]: formatPaymentStatusLabel(line.paymentStatus, lang),
  }));

  const paymentRows = statement.purchases.flatMap((line) =>
    line.payments.map((p) => ({
      [tr(lang, 'N° Document', 'رقم الوصل')]: line.purchase.doc_number,
      [tr(lang, 'Date Paiement', 'تاريخ الدفع')]: fmtDate(p.payment_date, lang),
      [tr(lang, 'Montant (TND)', 'المبلغ (د.ت)')]: Number(p.amount_tnd).toFixed(3),
      [tr(lang, 'Mode', 'الطريقة')]: formatPaymentModeLabel(p.payment_mode, lang),
      [tr(lang, 'Référence', 'المرجع')]: p.reference || '-',
      [tr(lang, 'Opérateur', 'المسؤول')]: p.operator || '-',
    }))
  );

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(sanitizeExcelRows(summaryRows)),
    'Resume_Fournisseur'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      sanitizeExcelRows(
        purchaseRows.length > 0
          ? purchaseRows
          : [{ Info: tr(lang, 'Aucun achat sur la période', 'لا توجد مشتريات في هذه الفترة') }]
      )
    ),
    'Achats_Fournisseur'
  );
  if (paymentRows.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(sanitizeExcelRows(paymentRows)),
      'Detail_Reglements'
    );
  }

  const dateStr = new Date().toISOString().split('T')[0];
  const safeName = statement.supplier.name.replace(/[^\w\u0600-\u06FF]+/g, '_');
  XLSX.writeFile(
    wb,
    `${companyName.replace(/\s+/g, '_')}_Releve_Fournisseur_${safeName}_${dateStr}.xlsx`
  );
}

export function exportSalesCustomerStatementToExcel(
  statement: SalesCustomerAccountStatementData,
  companyName: string = 'OLIVERPA',
  lang: Language = 'fr'
) {
  const periodLabel =
    statement.startDate || statement.endDate
      ? `${statement.startDate || '...'} → ${statement.endDate || '...'}`
      : tr(lang, 'Toutes les dates', 'جميع الفترات');

  const colKey = tr(lang, 'Rubrique', 'البيان');
  const colVal = tr(lang, 'Valeur', 'القيمة');

  const summaryRows = [
    { [colKey]: tr(lang, 'Entreprise', 'المعصرة'), [colVal]: companyName },
    { [colKey]: tr(lang, 'Client', 'الحريف'), [colVal]: statement.customer.name },
    { [colKey]: tr(lang, 'Téléphone', 'الهاتف'), [colVal]: statement.customer.phone || '-' },
    {
      [colKey]: tr(lang, 'ID / Matricule Fiscal', 'المعرف الجبائي / الهوية'),
      [colVal]:
        [statement.customer.clientIdNumber, statement.customer.taxId].filter(Boolean).join(' · ') ||
        '-',
    },
    { [colKey]: tr(lang, 'Période sélectionnée', 'الفترة المختارة'), [colVal]: periodLabel },
    {
      [colKey]: tr(lang, 'Date de génération', 'تاريخ الإصدار'),
      [colVal]: formatDateTimeLocalized(statement.generatedAt, lang),
    },
    {
      [colKey]: tr(lang, 'Nombre de factures / bons (Période)', 'عدد فواتير البيع (الفترة)'),
      [colVal]: statement.periodSummary.vouchersCount,
    },
    {
      [colKey]: tr(lang, 'Factures impayées (Période)', 'فواتير غير خالصة (الفترة)'),
      [colVal]: statement.periodSummary.unpaidCount,
    },
    {
      [colKey]: tr(lang, 'Factures partiellement payées (Période)', 'فواتير مدفوعة جزئياً (الفترة)'),
      [colVal]: statement.periodSummary.partialCount,
    },
    {
      [colKey]: tr(lang, 'Total des Ventes (Période - TND)', 'إجمالي المبيعات (الفترة - د.ت)'),
      [colVal]: statement.periodSummary.totalAmountTnd.toFixed(3),
    },
    {
      [colKey]: tr(
        lang,
        'Total Paiements Reçus (Période - TND)',
        'إجمالي المدفوعات المستخلصة (الفترة - د.ت)'
      ),
      [colVal]: statement.periodSummary.totalPaidTnd.toFixed(3),
    },
    {
      [colKey]: tr(lang, 'Solde Restant Dû (Période - TND)', 'الرصيد المتبقي (الفترة - د.ت)'),
      [colVal]: statement.periodSummary.totalOutstandingTnd.toFixed(3),
    },
    {
      [colKey]: tr(
        lang,
        'Solde Global Client (Toutes périodes - TND)',
        'الرصيد الإجمالي العام على الحريف (كل الفترات - د.ت)'
      ),
      [colVal]: statement.overallSummary.totalOutstandingTnd.toFixed(3),
    },
  ];

  const invoiceRows = statement.vouchers.map((line) => ({
    [tr(lang, 'N° Bon / Facture', 'رقم الفاتورة / الوصل')]: line.voucher.doc_number,
    [tr(lang, 'Date & Heure', 'التاريخ والتوقيت')]: formatDateTimeLocalized(
      line.voucher.created_at || line.voucher.date,
      lang
    ),
    [tr(lang, 'Produits, Quantités & Prix Unitaires', 'المنتجات والكميات والأسعار')]: (
      line.voucher.items || []
    )
      .map(
        (it) =>
          `${it.designation}: ${Number(it.quantity).toFixed(3)} × ${Number(
            it.unit_price_tnd
          ).toFixed(3)} = ${Number(it.total_price_tnd).toFixed(3)}`
      )
      .join(' | '),
    [tr(lang, 'Montant Total (TND)', 'المبلغ الجملي (د.ت)')]: line.totalAmountTnd.toFixed(3),
    [tr(lang, 'Montant Payé (TND)', 'المبلغ المدفوع (د.ت)')]: line.paidAmountTnd.toFixed(3),
    [tr(lang, 'Reste à Payer (TND)', 'المبلغ المتبقي (د.ت)')]: line.remainingAmountTnd.toFixed(3),
    [tr(lang, 'Statut', 'الحالة')]: formatPaymentStatusLabel(line.paymentStatus, lang),
    [tr(lang, 'Historique Paiements', 'سجل الدفعات')]:
      line.payments.length > 0
        ? line.payments
            .map(
              (p) =>
                `${fmtDate(p.payment_date, lang)}: ${Number(p.amount_tnd).toFixed(3)} TND (${formatPaymentModeLabel(
                  p.payment_mode,
                  lang
                )}${p.reference ? ` · ${p.reference}` : ''})`
            )
            .join(' | ')
        : '-',
  }));

  const paymentRows = statement.vouchers.flatMap((line) =>
    line.payments.map((p) => ({
      [tr(lang, 'N° Bon / Facture', 'رقم الفاتورة / الوصل')]: line.voucher.doc_number,
      [tr(lang, 'Date Paiement', 'تاريخ الدفع')]: fmtDate(p.payment_date, lang),
      [tr(lang, 'Montant (TND)', 'المبلغ (د.ت)')]: Number(p.amount_tnd).toFixed(3),
      [tr(lang, 'Mode', 'الطريقة')]: formatPaymentModeLabel(p.payment_mode, lang),
      [tr(lang, 'Référence', 'المرجع')]: p.reference || '-',
      [tr(lang, 'Opérateur', 'المسؤول')]: p.operator || '-',
      [tr(lang, 'Notes', 'ملاحظات')]: p.notes || '-',
    }))
  );

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(sanitizeExcelRows(summaryRows)),
    'Resume_Client_Ventes'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      sanitizeExcelRows(
        invoiceRows.length > 0
          ? invoiceRows
          : [{ Info: tr(lang, 'Aucune vente sur la période', 'لا توجد مبيعات في هذه الفترة') }]
      )
    ),
    'Bons_de_Vente'
  );
  if (paymentRows.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(sanitizeExcelRows(paymentRows)),
      'Detail_Encaissements'
    );
  }

  const dateStr = new Date().toISOString().split('T')[0];
  const safeName = statement.customer.name.replace(/[^\w\u0600-\u06FF]+/g, '_');
  XLSX.writeFile(
    wb,
    `${companyName.replace(/\s+/g, '_')}_Releve_Ventes_Client_${safeName}_${dateStr}.xlsx`
  );
}
