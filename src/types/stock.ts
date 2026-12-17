/**
 * Types for the original Gestion de Stock Huilerie Jemai module
 * STRICTLY PRESERVED AND PROTECTED: Cuves, Parties, Operations, TankMovements
 */
import type { PermissionMatrix, TenantRole } from '../lib/permissions';

export type TankDirection = 'IN' | 'OUT';

export interface Tank {
  id: string;
  code: string;
  name: string;
  capacity: number;
  is_active: boolean;
  notes?: string | null;
  is_deleted?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Party {
  id: string;
  code: string;
  name: string;
  phone?: string | null;
  notes?: string | null;
  is_active?: boolean;
  is_deleted?: boolean;
  is_stock_depositor?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface TankAllocation {
  tank_id: string;
  quantity: number; // in Litres
}

export interface Operation {
  id: string;
  doc_number: string; // e.g. BON-REC-2026-0001, BON-SOR-2026-0001, BON-TRF-2026-0001, BON-TPR-2026-0001
  type: 'ENTREE' | 'SORTIE' | 'TRANSFERT' | 'TRANSFERT_PROPRIETE';
  party_id: string;
  operator: string;
  total_quantity: number;
  notes?: string | null;
  status: 'VALIDE' | 'ANNULE';
  operation_date: string;
  created_at?: string;
  updated_at?: string;
  source_tank_id?: string;
  target_tank_id?: string;
  source_party_id?: string;
  target_party_id?: string;
  allocations?: TankAllocation[];
}

export interface TankMovement {
  id: string;
  operation_id: string;
  tank_id: string;
  party_id: string;
  direction: TankDirection;
  quantity: number;
  notes?: string | null;
  created_at?: string;
}

export interface UserProfile {
  id: string;
  auth_user_id?: string | null;
  email?: string | null;
  username: string;
  display_name: string;
  role: 'admin' | 'operateur';
  tenant_role?: TenantRole;
  is_primary_owner?: boolean;
  phone?: string | null;
  tenant_id?: string;
  is_super_admin?: boolean;
  is_active: boolean;
  permissions?: PermissionMatrix;
  ui_preferences?: Record<string, unknown> | null;
  created_at?: string;
  updated_at?: string;
}

export interface TenantContext {
  profile?: Record<string, any> | null;
  membership?: {
    id: string;
    role: TenantRole | string;
    is_primary_owner: boolean;
    is_active: boolean;
  } | null;
  tenant?: {
    id: string;
    name: string;
    slug?: string | null;
    status: string;
    is_active?: boolean;
    deleted_at?: string | null;
  } | null;
  subscription?: {
    plan_code?: string;
    status: string;
    trial_ends_at?: string | null;
    current_period_end?: string | null;
    grace_period_days?: number;
  } | null;
  tenant_settings?: Record<string, any> | null;
  accessible: boolean;
}

export interface MalaxeurConfigItem {
  number: number;
  name: string;
}

export interface AppSettings {
  id: string;
  tenant_id?: string;
  company_name: string;
  arabic_subtitle: string;
  phone: string;
  address: string;
  email?: string;
  website?: string;
  unit: string;
  threshold: number; // Filling threshold alert %
  oil_density: number; // Fixed 1.1 L/kg conversion reference
  default_milling_fee_per_kg: number; // e.g. 0.200 TND/kg
  default_grignon_price_per_kg?: number; // e.g. 0.180 TND/kg
  logo_url?: string | null;
  malaxeurs?: MalaxeurConfigItem[];
  settings_json?: Record<string, unknown>;
  updated_at?: string;
}

export interface TankStockDetail {
  tank: Tank;
  current_quantity: number;
  fill_percentage: number;
  remaining_capacity: number;
  is_alert: boolean;
  clients_breakdown: {
    party_id: string;
    party_name: string;
    party_code: string;
    quantity: number;
    percentage_of_tank: number;
  }[];
}

export interface ClientStockSummary {
  party: Party;
  total_quantity: number;
  tanks_distribution: {
    tank_id: string;
    tank_name: string;
    tank_code: string;
    quantity: number;
  }[];
  total_operations: number;
  last_operation_date?: string;
}
