/**
 * Pure financial statement engines for:
 * 1. Customer Account Statements (Relevés de Compte Clients - Receptions & Payments)
 * 2. Supplier Account Statements (Relevés de Compte Fournisseurs - Purchases & Payments)
 *
 * Calculation rule:
 * - Outstanding = Total Transaction Amount - Total Recorded Payments
 * - Status (PAYE / PARTIEL / IMPAYE) is derived strictly from actual payment records,
 *   never from receipt age, date, or operational status.
 */

import { Party } from '../types/stock';
import {
  OliveReception,
  ReceptionPayment,
  PurchaseBatch,
  PurchasePayment,
  SalesVoucher,
  SalesVoucherPayment,
  PaymentStatus,
} from '../types/production';
import { normalizeIsoDate } from './dateUtils';

export function round3(val: number | string | null | undefined): number {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 1000) / 1000;
}

export function derivePaymentStatus(totalAmount: number, paidAmount: number): PaymentStatus {
  const total = Math.max(0, round3(totalAmount));
  const paid = Math.max(0, round3(paidAmount));
  const remaining = Math.max(0, round3(total - paid));

  if (total === 0) return 'PAYE';
  if (remaining <= 0.001) return 'PAYE';
  if (paid > 0.001) return 'PARTIEL';
  return 'IMPAYE';
}

export function isDateInInclusiveRange(
  isoDate: string,
  startDate?: string | null,
  endDate?: string | null
): boolean {
  const normalized = normalizeIsoDate(isoDate);
  const start = startDate ? normalizeIsoDate(startDate) : '';
  const end = endDate ? normalizeIsoDate(endDate) : '';
  if (start && normalized < start) return false;
  if (end && normalized > end) return false;
  return true;
}

// ============================================================================
// 1. CUSTOMER ACCOUNT STATEMENT (BONS DE RÉCEPTION OLIVES & PAIEMENTS)
// ============================================================================

export interface CustomerStatementReceiptLine {
  reception: OliveReception;
  isoDate: string;
  dateTimeDisplay: string;
  netWeightKg: number;
  totalAmountTnd: number;
  paidAmountTnd: number;
  remainingAmountTnd: number;
  paymentStatus: PaymentStatus;
  payments: ReceptionPayment[];
}

export interface CustomerFinancialSummary {
  receiptsCount: number;
  totalQuantityKg: number;
  totalAmountTnd: number;
  totalPaidTnd: number;
  totalOutstandingTnd: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
}

export interface CustomerAccountStatementData {
  party: Party;
  startDate: string;
  endDate: string;
  generatedAt: string;
  receipts: CustomerStatementReceiptLine[];
  previousReceipts: CustomerStatementReceiptLine[];
  allReceipts: CustomerStatementReceiptLine[];
  periodSummary: CustomerFinancialSummary;
  overallSummary: CustomerFinancialSummary;
  previousPeriodOutstandingTnd: number;
}

export interface CustomerOverviewEntry {
  party: Party;
  receiptsCount: number;
  totalQuantityKg: number;
  totalAmountTnd: number;
  totalPaidTnd: number;
  totalOutstandingTnd: number;
  lastActivityDate?: string;
}

function summarizeCustomerLines(lines: CustomerStatementReceiptLine[]): CustomerFinancialSummary {
  let totalQuantityKg = 0;
  let totalAmountTnd = 0;
  let totalPaidTnd = 0;
  let totalOutstandingTnd = 0;
  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;

  for (const line of lines) {
    totalQuantityKg += line.netWeightKg;
    totalAmountTnd += line.totalAmountTnd;
    totalPaidTnd += line.paidAmountTnd;
    totalOutstandingTnd += line.remainingAmountTnd;
    if (line.paymentStatus === 'PAYE') paidCount += 1;
    else if (line.paymentStatus === 'PARTIEL') partialCount += 1;
    else unpaidCount += 1;
  }

  return {
    receiptsCount: lines.length,
    totalQuantityKg: Math.round(totalQuantityKg * 100) / 100,
    totalAmountTnd: round3(totalAmountTnd),
    totalPaidTnd: round3(totalPaidTnd),
    totalOutstandingTnd: round3(totalOutstandingTnd),
    paidCount,
    partialCount,
    unpaidCount,
  };
}

export function formatReceptionDateTime(rec: OliveReception): string {
  const isoDate = normalizeIsoDate(rec.date || rec.created_at);
  const [y, m, d] = isoDate.split('-');
  const datePart = `${d}/${m}/${y}`;
  if (!rec.created_at) return datePart;
  const dt = new Date(rec.created_at);
  if (Number.isNaN(dt.getTime())) return datePart;
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${datePart} ${hh}:${mm}`;
}

export function buildCustomerStatementLine(
  rec: OliveReception,
  allReceptionPayments: ReceptionPayment[]
): CustomerStatementReceiptLine {
  // Collect actual payment records strictly for this receipt
  const fromLedger = allReceptionPayments.filter((p) => p.reception_id === rec.id);
  const fromNested = Array.isArray(rec.payments) ? rec.payments : [];
  const mergedMap = new Map<string, ReceptionPayment>();
  for (const p of [...fromLedger, ...fromNested]) {
    if (p && p.id && !mergedMap.has(p.id)) {
      mergedMap.set(p.id, p);
    }
  }
  const payments = Array.from(mergedMap.values()).sort((a, b) => {
    const dCmp = (b.payment_date || '').localeCompare(a.payment_date || '');
    if (dCmp !== 0) return dCmp;
    return (b.created_at || '').localeCompare(a.created_at || '');
  });

  const totalAmountTnd = Math.max(0, round3(rec.total_milling_fee_tnd));
  const paidAmountTnd = round3(
    payments.reduce((sum, p) => sum + Math.max(0, Number(p.amount_tnd || 0)), 0)
  );
  const remainingAmountTnd = Math.max(0, round3(totalAmountTnd - paidAmountTnd));
  const paymentStatus = derivePaymentStatus(totalAmountTnd, paidAmountTnd);

  return {
    reception: {
      ...rec,
      paid_amount_tnd: paidAmountTnd,
      remaining_amount_tnd: remainingAmountTnd,
      payment_status: paymentStatus,
      payments,
    },
    isoDate: normalizeIsoDate(rec.date || rec.created_at),
    dateTimeDisplay: formatReceptionDateTime(rec),
    netWeightKg: Number(rec.net_weight_kg || 0),
    totalAmountTnd,
    paidAmountTnd,
    remainingAmountTnd,
    paymentStatus,
    payments,
  };
}

export function buildCustomerAccountStatement(params: {
  party: Party;
  receptions: OliveReception[];
  receptionPayments: ReceptionPayment[];
  startDate?: string;
  endDate?: string;
  generatedAt?: string;
}): CustomerAccountStatementData {
  const { party, receptions, receptionPayments } = params;
  const startDate = params.startDate ? normalizeIsoDate(params.startDate) : '';
  const endDate = params.endDate ? normalizeIsoDate(params.endDate) : '';

  const customerReceptions = receptions.filter((r) => r.party_id === party.id);

  const allReceipts = customerReceptions
    .map((r) => buildCustomerStatementLine(r, receptionPayments))
    .sort((a, b) => {
      const dateCmp = b.isoDate.localeCompare(a.isoDate);
      if (dateCmp !== 0) return dateCmp;
      return (b.reception.created_at || '').localeCompare(a.reception.created_at || '');
    });

  const receipts = allReceipts.filter((line) =>
    isDateInInclusiveRange(line.isoDate, startDate, endDate)
  );

  const previousReceipts = startDate
    ? allReceipts.filter((line) => line.isoDate < startDate)
    : [];

  const periodSummary = summarizeCustomerLines(receipts);
  const overallSummary = summarizeCustomerLines(allReceipts);
  const previousPeriodOutstandingTnd = round3(
    previousReceipts.reduce((sum, l) => sum + l.remainingAmountTnd, 0)
  );

  return {
    party,
    startDate,
    endDate,
    generatedAt: params.generatedAt || new Date().toISOString(),
    receipts,
    previousReceipts,
    allReceipts,
    periodSummary,
    overallSummary,
    previousPeriodOutstandingTnd,
  };
}

export function buildAllCustomersOverview(
  parties: Party[],
  receptions: OliveReception[],
  receptionPayments: ReceptionPayment[]
): CustomerOverviewEntry[] {
  return parties.map((party) => {
    const customerLines = receptions
      .filter((r) => r.party_id === party.id)
      .map((r) => buildCustomerStatementLine(r, receptionPayments))
      .sort((a, b) => b.isoDate.localeCompare(a.isoDate));
    const summary = summarizeCustomerLines(customerLines);
    return {
      party,
      receiptsCount: summary.receiptsCount,
      totalQuantityKg: summary.totalQuantityKg,
      totalAmountTnd: summary.totalAmountTnd,
      totalPaidTnd: summary.totalPaidTnd,
      totalOutstandingTnd: summary.totalOutstandingTnd,
      lastActivityDate: customerLines[0]?.isoDate,
    };
  });
}

// ============================================================================
// 2. SUPPLIER ACCOUNT STATEMENT (ACHATS FOURNISSEURS & PAIEMENTS)
// ============================================================================

export interface SupplierProfile {
  key: string; // normalized lowercase trimmed supplier name
  name: string;
  phone?: string | null;
  purchasesCount: number;
  totalAmountTnd: number;
  totalPaidTnd: number;
  totalOutstandingTnd: number;
  lastPurchaseDate?: string;
}

export interface SupplierStatementPurchaseLine {
  purchase: PurchaseBatch;
  isoDate: string;
  productDescriptionFr: string;
  productDescriptionAr: string;
  unitLabelFr: string;
  unitLabelAr: string;
  quantity: number;
  unitPriceTnd: number;
  totalAmountTnd: number;
  paidAmountTnd: number;
  remainingAmountTnd: number;
  paymentStatus: PaymentStatus;
  payments: PurchasePayment[];
}

export interface SupplierFinancialSummary {
  purchasesCount: number;
  totalOlivesKg: number;
  totalOilLitres: number;
  totalAmountTnd: number;
  totalPaidTnd: number;
  totalOutstandingTnd: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
}

export interface SupplierAccountStatementData {
  supplier: SupplierProfile;
  startDate: string;
  endDate: string;
  generatedAt: string;
  purchases: SupplierStatementPurchaseLine[];
  previousPurchases: SupplierStatementPurchaseLine[];
  allPurchases: SupplierStatementPurchaseLine[];
  periodSummary: SupplierFinancialSummary;
  overallSummary: SupplierFinancialSummary;
  previousPeriodOutstandingTnd: number;
}

export function normalizeSupplierKey(name?: string | null): string {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function buildSupplierStatementLine(
  purchase: PurchaseBatch,
  allPurchasePayments: PurchasePayment[],
  options: { legacyPayeFallback?: boolean } = {}
): SupplierStatementPurchaseLine {
  const fromLedger = allPurchasePayments.filter((p) => p.purchase_id === purchase.id);
  const fromNested = Array.isArray(purchase.payments) ? purchase.payments : [];
  const mergedMap = new Map<string, PurchasePayment>();
  for (const p of [...fromLedger, ...fromNested]) {
    if (p && p.id && !mergedMap.has(p.id)) {
      mergedMap.set(p.id, p);
    }
  }

  const payments = Array.from(mergedMap.values()).sort((a, b) => {
    const dCmp = (b.payment_date || '').localeCompare(a.payment_date || '');
    if (dCmp !== 0) return dCmp;
    return (b.created_at || '').localeCompare(a.created_at || '');
  });

  const totalAmountTnd = Math.max(0, round3(purchase.total_price_tnd));
  let paidAmountTnd = round3(
    payments.reduce((sum, p) => sum + Math.max(0, Number(p.amount_tnd || 0)), 0)
  );

  // Only if the DB purchase_payments table doesn't exist yet in an unmigrated instance
  // AND the legacy purchase row was created as PAYE with no payment rows
  if (
    payments.length === 0 &&
    options.legacyPayeFallback &&
    purchase.payment_status === 'PAYE'
  ) {
    paidAmountTnd = totalAmountTnd;
  }

  const remainingAmountTnd = Math.max(0, round3(totalAmountTnd - paidAmountTnd));
  const paymentStatus = derivePaymentStatus(totalAmountTnd, paidAmountTnd);

  const isOlives = purchase.item_type === 'OLIVES';
  return {
    purchase: {
      ...purchase,
      paid_amount_tnd: paidAmountTnd,
      remaining_amount_tnd: remainingAmountTnd,
      payment_status: paymentStatus,
      payments,
    },
    isoDate: normalizeIsoDate(purchase.date || purchase.created_at),
    productDescriptionFr: isOlives ? 'Olives en Vrac' : "Huile d'Olive en Vrac",
    productDescriptionAr: isOlives ? 'زيتون سائب' : 'زيت زيتون سائب',
    unitLabelFr: isOlives ? 'KG' : 'L',
    unitLabelAr: isOlives ? 'كغ' : 'ل',
    quantity: Number(purchase.quantity || 0),
    unitPriceTnd: round3(purchase.unit_price_tnd),
    totalAmountTnd,
    paidAmountTnd,
    remainingAmountTnd,
    paymentStatus,
    payments,
  };
}

function summarizeSupplierLines(lines: SupplierStatementPurchaseLine[]): SupplierFinancialSummary {
  let totalOlivesKg = 0;
  let totalOilLitres = 0;
  let totalAmountTnd = 0;
  let totalPaidTnd = 0;
  let totalOutstandingTnd = 0;
  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;

  for (const line of lines) {
    if (line.purchase.item_type === 'OLIVES') {
      totalOlivesKg += line.quantity;
    } else {
      totalOilLitres += line.quantity;
    }
    totalAmountTnd += line.totalAmountTnd;
    totalPaidTnd += line.paidAmountTnd;
    totalOutstandingTnd += line.remainingAmountTnd;
    if (line.paymentStatus === 'PAYE') paidCount += 1;
    else if (line.paymentStatus === 'PARTIEL') partialCount += 1;
    else unpaidCount += 1;
  }

  return {
    purchasesCount: lines.length,
    totalOlivesKg: Math.round(totalOlivesKg * 100) / 100,
    totalOilLitres: Math.round(totalOilLitres * 100) / 100,
    totalAmountTnd: round3(totalAmountTnd),
    totalPaidTnd: round3(totalPaidTnd),
    totalOutstandingTnd: round3(totalOutstandingTnd),
    paidCount,
    partialCount,
    unpaidCount,
  };
}

export function extractUniqueSuppliers(
  purchases: PurchaseBatch[],
  purchasePayments: PurchasePayment[],
  options: { legacyPayeFallback?: boolean } = {}
): SupplierProfile[] {
  const map = new Map<
    string,
    {
      name: string;
      phone?: string | null;
      lines: SupplierStatementPurchaseLine[];
    }
  >();

  for (const purchase of purchases) {
    const key = normalizeSupplierKey(purchase.supplier_name);
    if (!key) continue;
    const line = buildSupplierStatementLine(purchase, purchasePayments, options);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        name: purchase.supplier_name.trim(),
        phone: purchase.supplier_phone || null,
        lines: [line],
      });
    } else {
      existing.lines.push(line);
      if (!existing.phone && purchase.supplier_phone) {
        existing.phone = purchase.supplier_phone;
      }
    }
  }

  return Array.from(map.entries())
    .map(([key, entry]) => {
      const sorted = [...entry.lines].sort((a, b) => b.isoDate.localeCompare(a.isoDate));
      const summary = summarizeSupplierLines(sorted);
      return {
        key,
        name: entry.name,
        phone: entry.phone,
        purchasesCount: summary.purchasesCount,
        totalAmountTnd: summary.totalAmountTnd,
        totalPaidTnd: summary.totalPaidTnd,
        totalOutstandingTnd: summary.totalOutstandingTnd,
        lastPurchaseDate: sorted[0]?.isoDate,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

export function buildSupplierAccountStatement(params: {
  supplierKey: string;
  purchases: PurchaseBatch[];
  purchasePayments: PurchasePayment[];
  startDate?: string;
  endDate?: string;
  generatedAt?: string;
  legacyPayeFallback?: boolean;
}): SupplierAccountStatementData | null {
  const normalizedTarget = normalizeSupplierKey(params.supplierKey);
  if (!normalizedTarget) return null;

  const startDate = params.startDate ? normalizeIsoDate(params.startDate) : '';
  const endDate = params.endDate ? normalizeIsoDate(params.endDate) : '';
  const suppliers = extractUniqueSuppliers(params.purchases, params.purchasePayments, {
    legacyPayeFallback: params.legacyPayeFallback,
  });
  const supplier = suppliers.find((s) => s.key === normalizedTarget);
  if (!supplier) return null;

  const allPurchases = params.purchases
    .filter((p) => normalizeSupplierKey(p.supplier_name) === normalizedTarget)
    .map((p) =>
      buildSupplierStatementLine(p, params.purchasePayments, {
        legacyPayeFallback: params.legacyPayeFallback,
      })
    )
    .sort((a, b) => {
      const dateCmp = b.isoDate.localeCompare(a.isoDate);
      if (dateCmp !== 0) return dateCmp;
      return (b.purchase.created_at || '').localeCompare(a.purchase.created_at || '');
    });

  const purchasesInRange = allPurchases.filter((line) =>
    isDateInInclusiveRange(line.isoDate, startDate, endDate)
  );

  const previousPurchases = startDate
    ? allPurchases.filter((line) => line.isoDate < startDate)
    : [];

  const periodSummary = summarizeSupplierLines(purchasesInRange);
  const overallSummary = summarizeSupplierLines(allPurchases);
  const previousPeriodOutstandingTnd = round3(
    previousPurchases.reduce((sum, l) => sum + l.remainingAmountTnd, 0)
  );

  return {
    supplier,
    startDate,
    endDate,
    generatedAt: params.generatedAt || new Date().toISOString(),
    purchases: purchasesInRange,
    previousPurchases,
    allPurchases,
    periodSummary,
    overallSummary,
    previousPeriodOutstandingTnd,
  };
}

// ============================================================================
// 3. SALES CUSTOMER ACCOUNT STATEMENT (BONS DE VENTE & ENCAISSEMENTS)
// ============================================================================

export interface SalesCustomerProfile {
  key: string;
  name: string;
  phone?: string | null;
  clientIdNumber?: string | null;
  taxId?: string | null;
  vouchersCount: number;
  totalAmountTnd: number;
  totalPaidTnd: number;
  totalOutstandingTnd: number;
  unpaidCount: number;
  partialCount: number;
  paidCount: number;
  lastSaleDate?: string;
}

export interface SalesCustomerStatementLine {
  voucher: SalesVoucher;
  isoDate: string;
  dateTimeDisplay: string;
  totalAmountTnd: number;
  paidAmountTnd: number;
  remainingAmountTnd: number;
  paymentStatus: PaymentStatus;
  payments: SalesVoucherPayment[];
}

export interface SalesCustomerFinancialSummary {
  vouchersCount: number;
  totalAmountTnd: number;
  totalPaidTnd: number;
  totalOutstandingTnd: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
}

export interface SalesCustomerAccountStatementData {
  customer: SalesCustomerProfile;
  startDate: string;
  endDate: string;
  generatedAt: string;
  vouchers: SalesCustomerStatementLine[];
  previousVouchers: SalesCustomerStatementLine[];
  allVouchers: SalesCustomerStatementLine[];
  periodSummary: SalesCustomerFinancialSummary;
  overallSummary: SalesCustomerFinancialSummary;
  previousPeriodOutstandingTnd: number;
}

export function normalizeSalesCustomerKey(name?: string | null): string {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function formatSalesVoucherDateTime(voucher: SalesVoucher): string {
  const isoDate = normalizeIsoDate(voucher.date || voucher.created_at);
  const [y, m, d] = isoDate.split('-');
  const datePart = `${d}/${m}/${y}`;
  if (!voucher.created_at) return datePart;
  const dt = new Date(voucher.created_at);
  if (Number.isNaN(dt.getTime())) return datePart;
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${datePart} ${hh}:${mm}`;
}

export function buildSalesCustomerStatementLine(
  voucher: SalesVoucher,
  allVoucherPayments: SalesVoucherPayment[],
  options: { legacyPayeFallback?: boolean } = {}
): SalesCustomerStatementLine {
  const fromLedger = allVoucherPayments.filter((p) => p.voucher_id === voucher.id);
  const fromNested = Array.isArray(voucher.payments) ? voucher.payments : [];
  const mergedMap = new Map<string, SalesVoucherPayment>();
  for (const p of [...fromLedger, ...fromNested]) {
    if (p && p.id && !mergedMap.has(p.id)) {
      mergedMap.set(p.id, p);
    }
  }

  const payments = Array.from(mergedMap.values()).sort((a, b) => {
    const dCmp = (b.payment_date || '').localeCompare(a.payment_date || '');
    if (dCmp !== 0) return dCmp;
    return (b.created_at || '').localeCompare(a.created_at || '');
  });

  const totalAmountTnd = Math.max(0, round3(voucher.total_price_tnd));
  let paidAmountTnd = round3(
    payments.reduce((sum, p) => sum + Math.max(0, Number(p.amount_tnd || 0)), 0)
  );

  // Only when payment ledger table doesn't exist yet (or no ledger rows on a legacy PAYE voucher)
  if (
    payments.length === 0 &&
    (options.legacyPayeFallback || voucher.payment_status === 'PAYE') &&
    voucher.payment_status === 'PAYE'
  ) {
    paidAmountTnd = totalAmountTnd;
  }

  paidAmountTnd = Math.min(totalAmountTnd, paidAmountTnd);
  const remainingAmountTnd = Math.max(0, round3(totalAmountTnd - paidAmountTnd));
  const paymentStatus = derivePaymentStatus(totalAmountTnd, paidAmountTnd);

  return {
    voucher: {
      ...voucher,
      paid_amount_tnd: paidAmountTnd,
      remaining_amount_tnd: remainingAmountTnd,
      payment_status: paymentStatus,
      payments,
    },
    isoDate: normalizeIsoDate(voucher.date || voucher.created_at),
    dateTimeDisplay: formatSalesVoucherDateTime(voucher),
    totalAmountTnd,
    paidAmountTnd,
    remainingAmountTnd,
    paymentStatus,
    payments,
  };
}

function summarizeSalesCustomerLines(
  lines: SalesCustomerStatementLine[]
): SalesCustomerFinancialSummary {
  let totalAmountTnd = 0;
  let totalPaidTnd = 0;
  let totalOutstandingTnd = 0;
  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;

  for (const line of lines) {
    totalAmountTnd += line.totalAmountTnd;
    totalPaidTnd += line.paidAmountTnd;
    totalOutstandingTnd += line.remainingAmountTnd;
    if (line.paymentStatus === 'PAYE') paidCount += 1;
    else if (line.paymentStatus === 'PARTIEL') partialCount += 1;
    else unpaidCount += 1;
  }

  return {
    vouchersCount: lines.length,
    totalAmountTnd: round3(totalAmountTnd),
    totalPaidTnd: round3(totalPaidTnd),
    totalOutstandingTnd: round3(totalOutstandingTnd),
    paidCount,
    partialCount,
    unpaidCount,
  };
}

export function extractUniqueSalesCustomers(
  vouchers: SalesVoucher[],
  voucherPayments: SalesVoucherPayment[],
  options: { legacyPayeFallback?: boolean } = {}
): SalesCustomerProfile[] {
  const map = new Map<
    string,
    {
      name: string;
      phone?: string | null;
      clientIdNumber?: string | null;
      taxId?: string | null;
      lines: SalesCustomerStatementLine[];
    }
  >();

  for (const voucher of vouchers) {
    if (voucher.status === 'ANNULE') continue;
    const key = normalizeSalesCustomerKey(voucher.client_name);
    if (!key) continue;
    const line = buildSalesCustomerStatementLine(voucher, voucherPayments, options);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        name: voucher.client_name.trim(),
        phone: voucher.client_phone || null,
        clientIdNumber: voucher.client_id_number || null,
        taxId: voucher.tax_id || null,
        lines: [line],
      });
    } else {
      existing.lines.push(line);
      if (!existing.phone && voucher.client_phone) {
        existing.phone = voucher.client_phone;
      }
      if (!existing.clientIdNumber && voucher.client_id_number) {
        existing.clientIdNumber = voucher.client_id_number;
      }
      if (!existing.taxId && voucher.tax_id) {
        existing.taxId = voucher.tax_id;
      }
    }
  }

  return Array.from(map.entries())
    .map(([key, entry]) => {
      const sorted = [...entry.lines].sort((a, b) => b.isoDate.localeCompare(a.isoDate));
      const summary = summarizeSalesCustomerLines(sorted);
      return {
        key,
        name: entry.name,
        phone: entry.phone,
        clientIdNumber: entry.clientIdNumber,
        taxId: entry.taxId,
        vouchersCount: summary.vouchersCount,
        totalAmountTnd: summary.totalAmountTnd,
        totalPaidTnd: summary.totalPaidTnd,
        totalOutstandingTnd: summary.totalOutstandingTnd,
        unpaidCount: summary.unpaidCount,
        partialCount: summary.partialCount,
        paidCount: summary.paidCount,
        lastSaleDate: sorted[0]?.isoDate,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

export function buildSalesCustomerAccountStatement(params: {
  customerKey: string;
  vouchers: SalesVoucher[];
  voucherPayments: SalesVoucherPayment[];
  startDate?: string;
  endDate?: string;
  generatedAt?: string;
  legacyPayeFallback?: boolean;
}): SalesCustomerAccountStatementData | null {
  const normalizedTarget = normalizeSalesCustomerKey(params.customerKey);
  if (!normalizedTarget) return null;

  const startDate = params.startDate ? normalizeIsoDate(params.startDate) : '';
  const endDate = params.endDate ? normalizeIsoDate(params.endDate) : '';
  const customers = extractUniqueSalesCustomers(params.vouchers, params.voucherPayments, {
    legacyPayeFallback: params.legacyPayeFallback,
  });
  const customer = customers.find((c) => c.key === normalizedTarget);
  if (!customer) return null;

  const allVouchers = params.vouchers
    .filter(
      (v) => v.status !== 'ANNULE' && normalizeSalesCustomerKey(v.client_name) === normalizedTarget
    )
    .map((v) =>
      buildSalesCustomerStatementLine(v, params.voucherPayments, {
        legacyPayeFallback: params.legacyPayeFallback,
      })
    )
    .sort((a, b) => {
      const dateCmp = b.isoDate.localeCompare(a.isoDate);
      if (dateCmp !== 0) return dateCmp;
      return (b.voucher.created_at || '').localeCompare(a.voucher.created_at || '');
    });

  const vouchersInRange = allVouchers.filter((line) =>
    isDateInInclusiveRange(line.isoDate, startDate, endDate)
  );

  const previousVouchers = startDate
    ? allVouchers.filter((line) => line.isoDate < startDate)
    : [];

  const periodSummary = summarizeSalesCustomerLines(vouchersInRange);
  const overallSummary = summarizeSalesCustomerLines(allVouchers);
  const previousPeriodOutstandingTnd = round3(
    previousVouchers.reduce((sum, l) => sum + l.remainingAmountTnd, 0)
  );

  return {
    customer,
    startDate,
    endDate,
    generatedAt: params.generatedAt || new Date().toISOString(),
    vouchers: vouchersInRange,
    previousVouchers,
    allVouchers,
    periodSummary,
    overallSummary,
    previousPeriodOutstandingTnd,
  };
}

