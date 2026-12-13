/**
 * Types for OLIVERPA ERP modules:
 * 1. Olive Reception & Modification Audit
 * 2. Production Queue & Milling (Trituration: kg only, 1 kg = 1.1 L)
 * 3. Customer Production History
 * 4. Grignons (Olive Pomace) Sales
 * 5. Purchases & Expenses
 * 6. Personnel & Payroll
 */

export type OliveQuality = 'Superieure' | 'Standard' | 'Feuilles_Tiges' | 'Piquee';
export type ReceptionStatus = 'RECU' | 'EN_FILE' | 'EN_COURS' | 'TERMINE';
export type ProductionStatus = 'EN_ATTENTE' | 'EN_COURS' | 'TERMINE' | 'CONFIRME';
export type MalaxeurSlotStatus = 'NON_ASSIGNE' | 'ACTIVE' | 'RELEASED';
export type OilDestination = 'SORTIE_CLIENT' | 'STOCKAGE_CUVE' | 'NON_DEFINI';
export type MillingPaymentMode = 'ESPECES' | 'NATURE' | 'CHEQUE' | 'A_TERME';
export type GrignonPaymentMode = 'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'A_TERME';
export type GrignonPriceUnit = 'TONNE' | 'KG';
export type PaymentStatus = 'PAYE' | 'PARTIEL' | 'IMPAYE';

export interface ReceptionPayment {
  id: string;
  reception_id: string;
  ticket_number: string;
  party_name: string;
  amount_tnd: number;
  payment_mode: 'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'NATURE';
  reference?: string;
  payment_date: string;
  operator: string;
  notes?: string;
  created_at: string;
}

export interface ReceiptModificationHistory {
  id: string;
  doc_type: 'BON-OLV' | 'BON-REC';
  record_id: string;
  doc_number: string;
  modified_by_user_id: string;
  modified_by_name: string;
  reason: string;
  before_data: Record<string, any>;
  after_data: Record<string, any>;
  created_at: string;
}

export interface OliveReception {
  id: string;
  ticket_number: string; // e.g. BON-OLV-2026-0001
  date: string;
  party_id: string;
  party_name: string;
  party_code?: string;
  phone?: string;
  vehicle_plate?: string;
  driver_name?: string;
  gross_weight_kg: number;
  tare_weight_kg: number;
  net_weight_kg: number;
  milling_fee_per_kg: number;
  total_milling_fee_tnd: number;
  paid_amount_tnd: number;
  remaining_amount_tnd: number;
  payment_status: PaymentStatus;
  payments?: ReceptionPayment[];
  status: ReceptionStatus;
  notes?: string | null;
  operator: string;
  created_at: string;
  updated_at?: string;
}

export interface ProductionBatch {
  id: string;
  ticket_number: string; // e.g. BON-PRD-2026-0001
  reception_id: string;
  reception_ticket: string;
  party_id: string;
  party_name: string;
  party_code?: string;
  olives_net_kg: number;
  press_line?: string;
  malaxeur_number?: number | null;
  malaxeur_numbers?: number[];
  malaxeur_assigned_at?: string | null;
  malaxeur_released_at?: string | null;
  malaxeur_status?: MalaxeurSlotStatus;
  oil_input_unit: 'KG' | 'L';
  oil_quantity_entered: number;
  oil_density: number; // Fixed conversion factor 1.1 L/kg
  oil_quantity_kg: number;
  oil_quantity_litres: number; // oil_quantity_kg * 1.1
  yield_percentage: number; // (oil_quantity_kg / olives_net_kg) * 100
  yield_litres_per_100kg: number; // (oil_quantity_litres / olives_net_kg) * 100
  grignons_estimated_kg: number;
  milling_fee_rate: number;
  milling_fee_mode: MillingPaymentMode;
  milling_fee_total_tnd: number;
  milling_fee_paid: boolean;
  operator: string;
  status: ProductionStatus;
  started_at: string;
  completed_at?: string;
  is_confirmed: boolean;
  confirmed_by?: string;
  confirmed_at?: string;
  oil_destination: OilDestination;
  destination_tank_id?: string;
  notes?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface MalaxeurAssignment {
  id: string;
  malaxeur_number: number;
  batch_id?: string | null;
  reception_id: string;
  reception_ticket: string;
  party_id: string;
  party_name: string;
  status: 'ACTIVE' | 'RELEASED';
  assigned_at: string;
  assigned_by: string;
  released_at?: string | null;
  released_by?: string | null;
  release_reason?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface MalaxeurOccupancyHistory {
  id: string;
  malaxeur_number: number;
  assignment_id: string;
  batch_id?: string | null;
  reception_id: string;
  reception_ticket: string;
  party_id: string;
  party_name: string;
  event_type: 'ASSIGNED' | 'RELEASED_ON_CONFLICT' | 'RELEASED_ON_CONFIRM';
  replaced_by_party_name?: string | null;
  replaced_by_reception_ticket?: string | null;
  operator: string;
  details: string;
  created_at: string;
}

export interface MalaxeurConflictDetail {
  malaxeur_number: number;
  existing_assignment?: MalaxeurAssignment | null;
  existing_party_name?: string;
  existing_reception_ticket?: string;
}

export interface AssignMalaxeurResult {
  conflict: boolean;
  already_assigned?: boolean;
  malaxeur_number?: number;
  malaxeur_numbers?: number[];
  existing_assignment?: MalaxeurAssignment | null;
  existing_party_name?: string;
  existing_reception_ticket?: string;
  conflicts?: MalaxeurConflictDetail[];
  assignment?: MalaxeurAssignment;
  assignments?: MalaxeurAssignment[];
  batch?: ProductionBatch | null;
  reception?: OliveReception;
  released_previous?: MalaxeurAssignment | null;
  released_previous_list?: MalaxeurAssignment[];
}

export interface GrignonSale {
  id: string;
  doc_number: string; // e.g. BON-GRI-2026-0001
  date: string;
  buyer_name: string;
  truck_plate?: string | null;
  driver_name?: string | null;
  gross_weight_kg: number;
  tare_weight_kg: number;
  net_weight_kg: number;
  net_weight_tonnes: number;
  price_unit: GrignonPriceUnit;
  unit_price_per_tonne_tnd: number;
  unit_price_tnd: number;
  total_price_tnd: number;
  payment_mode: GrignonPaymentMode;
  payment_status: 'PAYE' | 'IMPAYE';
  operator: string;
  notes?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface CustomerProductionSummary {
  party_id: string;
  party_name: string;
  party_code: string;
  phone?: string;
  total_receptions_count: number;
  total_olives_kg: number;
  total_oil_kg: number;
  total_oil_litres: number;
  average_yield_percent: number;
  average_yield_l_per_100kg: number;
  total_milling_fees_tnd: number;
  milling_fees_paid_tnd: number;
  milling_fees_due_tnd: number;
  oil_taken_home_litres: number;
  oil_transferred_to_tanks_litres: number;
  batches: ProductionBatch[];
}

export interface PurchasePayment {
  id: string;
  purchase_id: string;
  doc_number: string;
  supplier_name: string;
  amount_tnd: number;
  payment_mode: 'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'A_TERME';
  reference?: string;
  payment_date: string;
  operator: string;
  notes?: string;
  created_at: string;
}

export interface PurchaseBatch {
  id: string;
  doc_number: string; // e.g. BON-ACH-2026-0001
  date: string;
  supplier_name: string;
  supplier_phone?: string | null;
  item_type: 'OLIVES' | 'HUILE_VRAC';
  quantity: number; // KG for olives, L for oil
  unit_price_tnd: number;
  total_price_tnd: number;
  paid_amount_tnd?: number;
  remaining_amount_tnd?: number;
  payment_mode: 'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'A_TERME';
  payment_status: PaymentStatus;
  payments?: PurchasePayment[];
  operator: string;
  destination_tank_id?: string;
  notes?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface ExpenseItem {
  id: string;
  date: string;
  category:
    | 'ENERGIE_ELECTRICITE'
    | 'MAIN_DOEUVRE'
    | 'MAINTENANCE_PIECES'
    | 'EAU_ASSAINISSEMENT'
    | 'TRANSPORT'
    | 'DIVERS';
  label: string;
  amount_tnd: number;
  beneficiary?: string;
  payment_mode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
  operator: string;
  notes?: string;
  created_at: string;
}

export interface Employee {
  id: string;
  code: string; // EMP-001
  full_name: string;
  phone?: string | null;
  role_title: string;
  base_salary_tnd: number;
  hire_date: string;
  is_active: boolean;
  notes?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface SalaryAdvance {
  id: string;
  doc_number: string; // BON-ADV-2026-0001
  employee_id: string;
  employee_name: string;
  amount_tnd: number;
  advance_date: string;
  period_month: string; // YYYY-MM
  payment_mode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
  operator: string;
  notes?: string | null;
  is_settled: boolean;
  settlement_id?: string | null;
  created_at: string;
}

export interface SalaryPayment {
  id: string;
  doc_number: string; // BON-PAY-2026-0001
  employee_id: string;
  employee_name: string;
  period_month: string; // YYYY-MM
  base_salary_tnd: number;
  total_advances_tnd: number;
  previous_payments_tnd: number;
  net_paid_tnd: number;
  payment_date: string;
  payment_mode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
  operator: string;
  notes?: string | null;
  created_at: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  user: string;
  user_id?: string;
  action: string;
  module: string;
  record_id?: string;
  details: string;
}

export interface SalesVoucherItem {
  designation: string;
  quantity: number;
  unit_price_tnd: number;
  total_price_tnd: number;
}

export type SalesVoucherPaymentMode = 'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'A_TERME';

export interface SalesVoucherPayment {
  id: string;
  voucher_id: string;
  doc_number: string;
  client_name: string;
  client_phone?: string | null;
  amount_tnd: number;
  payment_mode: SalesVoucherPaymentMode;
  reference?: string | null;
  payment_date: string;
  operator: string;
  notes?: string | null;
  created_at: string;
}

export interface SalesTankAllocation {
  tank_id: string;
  tank_code?: string;
  tank_name?: string;
  party_id?: string;
  party_name?: string;
  party_code?: string;
  quantity: number;
}

export type SalesVoucherStatus = 'VALIDE' | 'ANNULE';

export interface SalesVoucher {
  id: string;
  doc_number: string; // e.g. BON-VTE-2026-0001
  date: string;
  client_name: string;
  client_phone?: string | null;
  client_id_number?: string | null;
  tax_id?: string | null;
  items: SalesVoucherItem[];
  tank_allocations?: SalesTankAllocation[];
  stock_operation_id?: string | null;
  status?: SalesVoucherStatus;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancel_reason?: string | null;
  total_price_tnd: number;
  paid_amount_tnd?: number;
  remaining_amount_tnd?: number;
  payment_status: PaymentStatus;
  paid_at?: string | null;
  paid_by?: string | null;
  operator: string;
  notes?: string | null;
  payments?: SalesVoucherPayment[];
  created_at: string;
  updated_at?: string;
}

export type SalesVoucherCreateInput = Omit<
  SalesVoucher,
  | 'id'
  | 'doc_number'
  | 'created_at'
  | 'updated_at'
  | 'paid_at'
  | 'paid_by'
  | 'payments'
  | 'stock_operation_id'
  | 'status'
  | 'cancelled_at'
  | 'cancelled_by'
  | 'cancel_reason'
> & {
  initial_paid_amount_tnd?: number;
  payment_mode?: SalesVoucherPaymentMode;
  payment_reference?: string;
};

