/**
 * Unified Supabase client, Auth, Storage, RPC and CRUD engine for OLIVERPA ERP.
 * Single source of truth: Supabase PostgreSQL (no localStorage business persistence, no hardcoded keys).
 */
import { createClient } from '@supabase/supabase-js';
import {
  supabase,
  isSupabaseConfigured,
  requireSupabase,
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
} from '../services/supabase';
import { Tank, Party, Operation, TankMovement, UserProfile, AppSettings, TenantContext } from '../types/stock';
import {
  OliveReception,
  ReceptionPayment,
  ReceiptModificationHistory,
  ProductionBatch,
  GrignonSale,
  PurchaseBatch,
  PurchasePayment,
  PaymentStatus,
  ExpenseItem,
  Employee,
  SalaryAdvance,
  SalaryPayment,
  AuditLog,
  SalesVoucher,
  SalesVoucherCreateInput,
  SalesVoucherItem,
  SalesTankAllocation,
  SalesVoucherPayment,
  SalesVoucherPaymentMode,
  MalaxeurAssignment,
  MalaxeurOccupancyHistory,
  AssignMalaxeurResult,
} from '../types/production';
import {
  DEFAULT_OPERATOR_PERMISSIONS,
  DEFAULT_CASHIER_PERMISSIONS,
  ADMIN_FULL_PERMISSIONS,
  PermissionMatrix,
  normalizeTenantRole,
} from './permissions';
import { calculateGrignonTotalTnd, normalizeOptionalPlate } from './grignonPricing';
import {
  deriveEffectiveActiveMalaxeurAssignments,
  findActiveMalaxeurConflicts,
  normalizeMalaxeursList,
  parseMalaxeurNumbersFromBatch,
  resolveConfiguredMalaxeurs,
} from './triturationWorkflow';
import { getLocalTodayIsoDate, getYearFromIsoDate, normalizeIsoDate } from './dateUtils';
import {
  detectRasterImageMimeFromBytes,
  formatAuditDetailsText,
  sanitizeSafeUrl,
} from './sanitize';
import { generateEntityUuid } from './uuid';
import {
  isMissingStockDepositorColumnError,
  markPartyStockDepositorScope,
} from './partyScope';

export { supabase, isSupabaseConfigured, generateEntityUuid };

const SUPABASE_PAGE_SIZE = 1000;

async function fetchAllPages<T = any>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const to = from + SUPABASE_PAGE_SIZE - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) {
      throw new Error(error.message);
    }
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < SUPABASE_PAGE_SIZE) {
      break;
    }
    from += SUPABASE_PAGE_SIZE;
  }

  return rows;
}

export const OIL_KG_TO_LITRES_FACTOR = 1.1;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  id: 'default',
  company_name: 'OLIVERPA',
  arabic_subtitle: 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
  phone: '+216 98 000 000',
  address: 'Route Principale des Oliviers - Tunisie',
  email: '',
  website: '',
  unit: 'L',
  threshold: 85,
  oil_density: OIL_KG_TO_LITRES_FACTOR,
  default_milling_fee_per_kg: 0.200,
  default_grignon_price_per_kg: 0.180,
  logo_url: null,
  settings_json: {
    unite: 'L',
    precisionDecimales: 1,
    alertSeuilRemplissage: 85,
    email: '',
    website: '',
    default_grignon_price_per_kg: 0.180,
  },
};

// ----------------------------------------------------------------------------
// AUTHENTICATION & PROFILE RESOLUTION
// ----------------------------------------------------------------------------
export async function getCurrentAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function hasActiveAuthSession(): Promise<boolean> {
  if (!supabase) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data.session?.access_token && data.session?.user?.email);
}

export async function changeOwnPassword(params: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<void> {
  const currentPassword = params.currentPassword || '';
  const newPassword = params.newPassword || '';
  const confirmPassword = params.confirmPassword || '';

  if (!currentPassword) {
    throw new Error('Veuillez saisir votre ancien mot de passe.');
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    throw new Error('Le nouveau mot de passe doit contenir entre 8 et 128 caractères.');
  }
  if (newPassword !== confirmPassword) {
    throw new Error('La confirmation ne correspond pas au nouveau mot de passe.');
  }
  if (newPassword === currentPassword) {
    throw new Error('Le nouveau mot de passe doit être différent de l’ancien.');
  }

  const client = requireSupabase();
  const { data: sessionData } = await client.auth.getSession();
  const session = sessionData?.session;
  const accessToken = session?.access_token;
  const userEmail = session?.user?.email;
  const authUserId = session?.user?.id;

  if (!accessToken || !userEmail || !authUserId) {
    throw new Error(
      'Session authentifiée requise. Connectez-vous avec votre compte email pour modifier votre mot de passe.'
    );
  }

  let res: Response | null = null;
  let data: any = null;
  let looksLikeHtml = false;

  try {
    res = await fetch('/api/account/password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        currentPassword,
        newPassword,
        confirmPassword,
      }),
    });
    const rawText = await res.text();
    const trimmed = rawText.trim();
    looksLikeHtml =
      trimmed.startsWith('<!doctype') ||
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<html');
    if (!looksLikeHtml && trimmed) {
      try {
        data = JSON.parse(trimmed);
      } catch {
        data = null;
      }
    }
  } catch {
    res = null;
  }

  if (res && res.ok && data?.success) {
    await client.auth
      .signInWithPassword({ email: userEmail, password: newPassword })
      .catch(() => client.auth.refreshSession().catch(() => undefined));
    return;
  }

  const shouldFallbackToClientUpdate =
    !res ||
    res.status === 404 ||
    looksLikeHtml ||
    (res.status === 503 && data?.code === 'MISSING_SERVER_CONFIG');

  if (!shouldFallbackToClientUpdate) {
    throw new Error(data?.error || 'Impossible de modifier le mot de passe.');
  }

  const verifyClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: verifyData, error: verifyErr } = await verifyClient.auth.signInWithPassword({
    email: userEmail,
    password: currentPassword,
  });
  if (verifyErr || !verifyData?.user || verifyData.user.id !== authUserId) {
    throw new Error('L’ancien mot de passe est incorrect.');
  }

  const { error: updErr } = await client.auth.updateUser({ password: newPassword });
  if (updErr) {
    if (/reauth|nonce/i.test(updErr.message || '')) {
      throw new Error(
        'Configuration requise : définissez SUPABASE_SERVICE_ROLE_KEY côté serveur pour changer le mot de passe sans confirmation par email.'
      );
    }
    throw new Error(updErr.message || 'Impossible d’enregistrer le nouveau mot de passe.');
  }

  await client.auth.refreshSession().catch(() => undefined);
}

export async function signInWithEmailPassword(email: string, password: string): Promise<UserProfile> {
  const client = requireSupabase();
  const cleanEmail = email.trim().toLowerCase();
  const { data, error } = await client.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });
  if (error || !data.user) {
    throw new Error(error?.message || 'Identifiants invalides.');
  }

  let profile: UserProfile | null = null;
  try {
    profile = await fetchProfileByAuthUserId(data.user.id);
    if (!profile) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      profile = await fetchProfileByAuthUserId(data.user.id);
    }
  } catch (err: any) {
    await client.auth.signOut().catch(() => {});
    throw new Error(err?.message || 'Impossible de charger votre profil utilisateur.');
  }

  if (!profile) {
    await client.auth.signOut().catch(() => {});
    throw new Error(
      'Profil utilisateur inactif ou introuvable. Contactez un administrateur.'
    );
  }
  if (!profile.is_active) {
    await client.auth.signOut().catch(() => {});
    throw new Error('Profil utilisateur inactif ou introuvable. Votre compte est désactivé.');
  }
  return profile;
}

const LOCAL_PURCHASE_PAYMENTS_KEY = 'huilerie_erp_purchase_payments_fallback_v1';
const LOCAL_VOUCHERS_KEY = 'huilerie_erp_sales_vouchers_fallback_v1';
const LOCAL_SALES_VOUCHER_PAYMENTS_KEY = 'huilerie_erp_sales_voucher_payments_fallback_v1';

const SENSITIVE_FALLBACK_BASES = [
  LOCAL_PURCHASE_PAYMENTS_KEY,
  LOCAL_VOUCHERS_KEY,
  LOCAL_SALES_VOUCHER_PAYMENTS_KEY,
] as const;

export function getTenantScopedFallbackKey(
  baseKey: string,
  explicitTenantId?: string,
  storageOverride?: Pick<Storage, 'getItem'> | null
): string {
  let tenant = (explicitTenantId || '').trim();
  if (!tenant) {
    try {
      const store =
        storageOverride !== undefined
          ? storageOverride
          : typeof window !== 'undefined' && window.localStorage
            ? window.localStorage
            : null;
      const raw = store?.getItem('huilerie_erp_cached_profile_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.tenant_id === 'string' && parsed.tenant_id.trim()) {
          tenant = parsed.tenant_id.trim();
        } else if (parsed && parsed.id) {
          tenant = String(parsed.id).trim();
        }
      }
    } catch {
      // Ignore malformed profile cache
    }
  }
  const safeTenant = (tenant || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${baseKey}_${safeTenant}`;
}

export function clearSensitiveLocalCaches(
  storageOverride?: Pick<Storage, 'length' | 'key' | 'removeItem'> | null
): void {
  try {
    const store =
      storageOverride !== undefined
        ? storageOverride
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;
    if (!store) return;

    for (const base of SENSITIVE_FALLBACK_BASES) {
      store.removeItem(base);
    }

    if (typeof store.length === 'number' && typeof store.key === 'function') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (key && SENSITIVE_FALLBACK_BASES.some((base) => key === base || key.startsWith(`${base}_`))) {
          keysToRemove.push(key);
        }
      }
      for (const k of keysToRemove) {
        store.removeItem(k);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

export async function signOutSession(): Promise<void> {
  clearSensitiveLocalCaches();
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function fetchProfileByAuthUserId(authUserId: string): Promise<UserProfile | null> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('profiles')
    .select('*')
    .eq('auth_user_id', authUserId)
    .maybeSingle();

  if (error) {
    throw new Error(`Erreur chargement profil : ${error.message}`);
  }
  if (!data) return null;

  let membership: any = null;
  try {
    const { data: memRow } = await client
      .from('tenant_memberships')
      .select('role, is_primary_owner, is_active')
      .eq('auth_user_id', authUserId)
      .maybeSingle();
    if (memRow) membership = memRow;
  } catch {
    // Non-fatal before migration 014
  }

  const legacyRole: 'admin' | 'operateur' =
    String(data.role || '').toLowerCase() === 'admin' ? 'admin' : 'operateur';
  const tenantRole = normalizeTenantRole(membership?.role || data.tenant_role, legacyRole);
  const normalizedRole: 'admin' | 'operateur' =
    tenantRole === 'OWNER' || tenantRole === 'ADMIN' || legacyRole === 'admin'
      ? 'admin'
      : 'operateur';
  const hasExplicitPermissions =
    data.permissions &&
    typeof data.permissions === 'object' &&
    !Array.isArray(data.permissions) &&
    Object.keys(data.permissions).length > 0;
  const permissions: PermissionMatrix =
    normalizedRole === 'admin'
      ? ADMIN_FULL_PERMISSIONS
      : hasExplicitPermissions
        ? data.permissions
        : tenantRole === 'CASHIER'
          ? DEFAULT_CASHIER_PERMISSIONS
          : DEFAULT_OPERATOR_PERMISSIONS;

  return {
    id: data.id,
    auth_user_id: data.auth_user_id,
    email: data.email || null,
    username: data.username,
    display_name: data.display_name,
    role: normalizedRole,
    tenant_role: tenantRole,
    is_primary_owner: Boolean(membership?.is_primary_owner),
    phone: data.phone || null,
    tenant_id: data.tenant_id || undefined,
    is_super_admin: Boolean(data.is_super_admin),
    is_active: data.is_active !== false && (membership ? membership.is_active !== false : true),
    permissions,
    ui_preferences:
      data.ui_preferences &&
      typeof data.ui_preferences === 'object' &&
      !Array.isArray(data.ui_preferences)
        ? data.ui_preferences
        : null,
    created_at: data.created_at,
    updated_at: data.updated_at,
  };
}

export async function fetchTenantContext(): Promise<TenantContext | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc('get_tenant_context');
    if (error) {
      const code = String(error.code || '');
      const msg = String(error.message || '').toLowerCase();
      if (
        code === '42883' ||
        code === 'PGRST202' ||
        msg.includes('could not find the function') ||
        msg.includes('get_tenant_context')
      ) {
        return null;
      }
      throw new Error(error.message);
    }
    if (!data || typeof data !== 'object') return null;
    return data as TenantContext;
  } catch (err: any) {
    console.warn('fetchTenantContext warning:', err?.message || err);
    return null;
  }
}

export async function fetchCurrentUserAndProfile(): Promise<UserProfile | null> {
  if (!supabase) return null;
  const { data: sessData } = await supabase.auth.getSession();
  const user = sessData?.session?.user;
  if (!user) return null;
  try {
    const profile = await fetchProfileByAuthUserId(user.id);
    if (!profile || !profile.is_active) return null;
    return profile;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------
// STORAGE: COMPANY LOGO UPLOAD (oliverpa-assets / fallback huilerie-assets)
// ----------------------------------------------------------------------------
export async function uploadCompanyLogo(file: File, tenantId?: string): Promise<string> {
  const client = requireSupabase();
  const ext = (file.name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const allowedExts = ['png', 'jpg', 'jpeg', 'webp'];
  if (!allowedExts.includes(ext)) {
    throw new Error('Format de logo invalide. Formats acceptés : PNG, JPG, WEBP.');
  }
  const declaredType = (file.type || '').toLowerCase();
  if (declaredType && !['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(declaredType)) {
    throw new Error('Type MIME de logo invalide. Formats acceptés : PNG, JPG, WEBP.');
  }
  if (file.size <= 0 || file.size > 3 * 1024 * 1024) {
    throw new Error('Le fichier logo doit être non vide et ne pas dépasser 3 Mo.');
  }

  const headerBytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const detectedMime = detectRasterImageMimeFromBytes(headerBytes);
  if (!detectedMime) {
    throw new Error('Contenu de fichier invalide : veuillez téléverser une véritable image PNG, JPG ou WEBP.');
  }

  let effectiveTenant = (tenantId || '').trim();
  if (!effectiveTenant) {
    const activeProf = await fetchCurrentUserAndProfile().catch(() => null);
    effectiveTenant = activeProf?.tenant_id?.trim() || '';
  }
  if (!effectiveTenant) {
    const tenantCtx = await fetchTenantContext().catch(() => null);
    effectiveTenant = String(tenantCtx?.tenant?.id || '').trim();
  }
  if (!effectiveTenant) {
    throw new Error(
      "Échec upload logo : identifiant d'organisation (tenant_id) introuvable pour votre session."
    );
  }
  const safeFolder = effectiveTenant.replace(/[^a-zA-Z0-9._-]/g, '_');

  const safeExt =
    detectedMime === 'image/png' ? 'png' : detectedMime === 'image/webp' ? 'webp' : 'jpg';
  const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const filePath = `${safeFolder}/logo-${uniqueSuffix}.${safeExt}`;

  let bucketName = 'oliverpa-assets';
  let { error: upErr } = await client.storage
    .from(bucketName)
    .upload(filePath, file, { upsert: false, contentType: detectedMime });

  if (upErr && /not found|bucket/i.test(upErr.message || '')) {
    bucketName = 'huilerie-assets';
    const fallbackUpload = await client.storage
      .from(bucketName)
      .upload(filePath, file, { upsert: false, contentType: detectedMime });
    upErr = fallbackUpload.error;
  }

  if (upErr) {
    const msg = String(upErr.message || '');
    if (/row-level security|policy|permission|unauthorized/i.test(msg)) {
      throw new Error(
        `Échec upload logo : ${msg}. Vérifiez que la migration 016 (politiques Storage oliverpa-assets/huilerie-assets) est appliquée sur Supabase.`
      );
    }
    throw new Error(`Échec upload logo : ${msg}`);
  }

  const { data: pubData } = client.storage.from(bucketName).getPublicUrl(filePath);
  const publicUrl = sanitizeSafeUrl(pubData.publicUrl);
  if (!publicUrl) {
    throw new Error('URL du logo générée invalide.');
  }

  const nowIso = new Date().toISOString();
  const { data: existingRow, error: selAppErr } = await client
    .from('app_settings')
    .select('id')
    .eq('tenant_id', effectiveTenant)
    .limit(1)
    .maybeSingle();

  if (selAppErr) {
    throw new Error(`Logo téléversé mais lecture paramètres échouée : ${selAppErr.message}`);
  }

  let setErr: { message: string } | null = null;
  if (existingRow?.id) {
    const updRes = await client
      .from('app_settings')
      .update({ logo_url: publicUrl, updated_at: nowIso })
      .eq('id', existingRow.id)
      .eq('tenant_id', effectiveTenant);
    setErr = updRes.error;
  } else {
    const insPayload: Record<string, any> = {
      id: generateEntityUuid(),
      tenant_id: effectiveTenant,
      company_name: DEFAULT_APP_SETTINGS.company_name,
      arabic_subtitle: DEFAULT_APP_SETTINGS.arabic_subtitle,
      phone: DEFAULT_APP_SETTINGS.phone,
      address: DEFAULT_APP_SETTINGS.address,
      unit: DEFAULT_APP_SETTINGS.unit,
      threshold: DEFAULT_APP_SETTINGS.threshold,
      oil_density: DEFAULT_APP_SETTINGS.oil_density,
      default_milling_fee_per_kg: DEFAULT_APP_SETTINGS.default_milling_fee_per_kg,
      logo_url: publicUrl,
      settings_json: DEFAULT_APP_SETTINGS.settings_json || {},
      updated_at: nowIso,
    };
    const insRes = await client.from('app_settings').insert([insPayload]);
    setErr = insRes.error;
  }

  if (setErr) {
    throw new Error(`Logo téléversé mais erreur sauvegarde paramètres : ${setErr.message}`);
  }

  return publicUrl;
}

// ----------------------------------------------------------------------------
// ATOMIC DOCUMENT NUMBERING & CORE RPCs
// ----------------------------------------------------------------------------
export type DocumentCodeType =
  | 'OLV'
  | 'PRD'
  | 'VTE'
  | 'GRI'
  | 'ACH'
  | 'REC'
  | 'SOR'
  | 'TRF'
  | 'ADV'
  | 'PAY'
  | 'CLI';

export async function getNextBonNumber(type: DocumentCodeType, year?: number): Promise<string> {
  const client = requireSupabase();
  const targetYear = type === 'CLI' ? 0 : year ?? new Date().getFullYear();
  const { data, error } = await client.rpc('get_next_bon_number', {
    p_type: type,
    p_year: targetYear,
  });
  if (error || !data) {
    throw new Error(error?.message || `Impossible de générer le numéro ${type}.`);
  }
  return String(data);
}

// ----------------------------------------------------------------------------
// STOCK FETCHERS & MUTATIONS (TANKS, PARTIES, OPERATIONS, TANK MOVEMENTS)
// ----------------------------------------------------------------------------
export async function fetchLiveTanks(): Promise<Tank[]> {
  if (!supabase || !isSupabaseConfigured) return [];
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('tanks')
      .select('*')
      .or('is_deleted.is.null,is_deleted.eq.false')
      .order('code', { ascending: true })
      .range(from, to)
  );
  if (!data || data.length === 0) return [];
  return data.map((t: any) => ({
    ...t,
    capacity: Number(t.capacity),
    is_active: t.is_active !== false,
    is_deleted: Boolean(t.is_deleted),
  })) as Tank[];
}

export async function fetchLiveParties(): Promise<Party[]> {
  if (!supabase || !isSupabaseConfigured) return [];
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('parties')
      .select('*')
      .or('is_deleted.is.null,is_deleted.eq.false')
      .order('name', { ascending: true })
      .range(from, to)
  );
  if (!data || data.length === 0) return [];
  return data.map((p: any) => ({
    ...p,
    is_active: p.is_active !== false,
    is_deleted: Boolean(p.is_deleted),
    is_stock_depositor:
      typeof p.is_stock_depositor === 'boolean' ? p.is_stock_depositor : undefined,
  })) as Party[];
}

export async function createPartyRecord(input: {
  name: string;
  phone?: string;
  notes?: string;
  is_stock_depositor?: boolean;
}): Promise<Party> {
  const client = requireSupabase();
  const isStockDepositor = input.is_stock_depositor === true;
  let lastError: any = null;
  let includeScopeColumn = true;
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = await getNextBonNumber('CLI');
    const id = generateEntityUuid();
    const row: Record<string, any> = {
      id,
      code,
      name: input.name.trim(),
      phone: input.phone?.trim() || null,
      notes: input.notes?.trim() || null,
      is_active: true,
      is_deleted: false,
      ...(includeScopeColumn ? { is_stock_depositor: isStockDepositor } : {}),
    };
    let res = await client.from('parties').insert([row]).select().single();
    if (res.error && includeScopeColumn && isMissingStockDepositorColumnError(res.error)) {
      includeScopeColumn = false;
      const fallbackRow = { ...row };
      delete fallbackRow.is_stock_depositor;
      res = await client.from('parties').insert([fallbackRow]).select().single();
    }
    if (!res.error && res.data) {
      const resolvedFlag =
        typeof res.data.is_stock_depositor === 'boolean'
          ? res.data.is_stock_depositor
          : isStockDepositor;
      markPartyStockDepositorScope(res.data.id, resolvedFlag);
      return {
        ...res.data,
        is_active: res.data.is_active !== false,
        is_deleted: Boolean(res.data.is_deleted),
        is_stock_depositor: resolvedFlag,
      } as Party;
    }
    lastError = res.error;
    const isDuplicate =
      res.error?.code === '23505' || /duplicate key/i.test(res.error?.message || '');
    if (!isDuplicate) break;
  }
  throw new Error(lastError?.message || 'Erreur création client.');
}

export async function updatePartyRecord(
  id: string,
  updates: { name: string; phone?: string; notes?: string }
): Promise<Party> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('parties')
    .update({
      name: updates.name.trim(),
      phone: updates.phone?.trim() || null,
      notes: updates.notes?.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select()
    .single();
  if (error || !data) {
    throw new Error(error?.message || 'Erreur modification client.');
  }
  return data as Party;
}

export async function togglePartyActiveRecord(id: string, isActive: boolean): Promise<Party> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('parties')
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error || !data) {
    throw new Error(error?.message || 'Erreur changement statut client.');
  }
  return data as Party;
}

export async function fetchLiveOperations(): Promise<Operation[]> {
  if (!supabase || !isSupabaseConfigured) return [];
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('operations')
      .select('*')
      .order('operation_date', { ascending: false })
      .range(from, to)
  );
  if (!data || data.length === 0) return [];
  return data.map((op: any) => ({
    ...op,
    total_quantity: Number(op.total_quantity),
  })) as Operation[];
}

export async function fetchLiveTankMovements(): Promise<TankMovement[]> {
  if (!supabase || !isSupabaseConfigured) return [];
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('tank_movements')
      .select('*')
      .order('created_at', { ascending: true })
      .range(from, to)
  );
  if (!data || data.length === 0) return [];
  return data.map((tm: any) => ({
    ...tm,
    quantity: Number(tm.quantity),
  })) as TankMovement[];
}

export async function transferOilOwnershipRpc(params: {
  sourcePartyId: string;
  targetPartyId: string;
  sourceTankId: string;
  targetTankId?: string;
  quantity: number;
  notes?: string;
  operator?: string;
}): Promise<{
  operation: Operation;
  movements: TankMovement[];
}> {
  const cleanQty = Math.round(Number(params.quantity || 0) * 1000) / 1000;
  if (cleanQty <= 0) {
    throw new Error('La quantité à transférer doit être strictement supérieure à 0.');
  }
  const nowIso = new Date().toISOString();
  const year = new Date().getFullYear();
  let opId = generateEntityUuid();
  let bonDoc = '';
  let effectiveNowIso = nowIso;
  const targetTankId = params.targetTankId || params.sourceTankId;
  const mvtOutId = generateEntityUuid();
  const mvtInId = generateEntityUuid();

  if (supabase && isSupabaseConfigured) {
    const client = requireSupabase();
    const { data, error } = await client.rpc('transfer_oil_ownership', {
      p_source_party_id: params.sourcePartyId,
      p_target_party_id: params.targetPartyId,
      p_source_tank_id: params.sourceTankId,
      p_target_tank_id: params.targetTankId || null,
      p_quantity: cleanQty,
      p_notes: params.notes || null,
    });
    if (error && !isMissingTableOrRpcError(error)) {
      throw new Error(error.message || 'Erreur transfert de propriété.');
    }
    if (!error && data && data.success) {
      opId = String(data.operation_id || opId);
      bonDoc = String(data.doc_number || '');
      if (data.created_at) effectiveNowIso = String(data.created_at);
    } else if (isMissingTableOrRpcError(error)) {
      bonDoc = await getNextBonNumber('TRF', year).catch(() => `BON-TRF-${year}-${Date.now().toString().slice(-4)}`);
      const { error: opErr } = await client.from('operations').insert([
        {
          id: opId,
          doc_number: bonDoc,
          type: 'TRANSFERT',
          party_id: params.sourcePartyId,
          operator: params.operator || 'Opérateur',
          total_quantity: cleanQty,
          notes: params.notes || `Transfert de propriété ${cleanQty} L`,
          status: 'VALIDE',
          operation_date: effectiveNowIso,
          source_tank_id: params.sourceTankId,
          target_tank_id: targetTankId,
        },
      ]);
      if (opErr) throw new Error(opErr.message || 'Erreur création opération transfert de propriété.');

      const { error: tmErr } = await client.from('tank_movements').insert([
        {
          id: mvtOutId,
          operation_id: opId,
          tank_id: params.sourceTankId,
          party_id: params.sourcePartyId,
          direction: 'OUT',
          quantity: cleanQty,
          notes: `Cession propriété vers ${params.targetPartyId}`,
          created_at: effectiveNowIso,
        },
        {
          id: mvtInId,
          operation_id: opId,
          tank_id: targetTankId,
          party_id: params.targetPartyId,
          direction: 'IN',
          quantity: cleanQty,
          notes: `Acquisition propriété depuis ${params.sourcePartyId}`,
          created_at: effectiveNowIso,
        },
      ]);
      if (tmErr) {
        await client.from('operations').delete().eq('id', opId);
        throw new Error(tmErr.message || 'Erreur mouvements transfert de propriété.');
      }
    }
  }

  if (!bonDoc) {
    bonDoc = await getNextBonNumber('TRF', year).catch(() => `BON-TRF-${year}-${Date.now().toString().slice(-4)}`);
  }

  const operation: Operation = {
    id: opId,
    doc_number: bonDoc,
    type: 'TRANSFERT_PROPRIETE',
    party_id: params.sourcePartyId,
    operator: params.operator || 'Opérateur',
    total_quantity: cleanQty,
    notes: params.notes || `Transfert de propriété ${cleanQty} L`,
    status: 'VALIDE',
    operation_date: effectiveNowIso,
    source_tank_id: params.sourceTankId,
    target_tank_id: targetTankId,
    source_party_id: params.sourcePartyId,
    target_party_id: params.targetPartyId,
    allocations: [
      { tank_id: params.sourceTankId, quantity: cleanQty },
      { tank_id: targetTankId, quantity: cleanQty },
    ],
    created_at: effectiveNowIso,
  };

  const mvtOut: TankMovement = {
    id: mvtOutId,
    operation_id: opId,
    tank_id: params.sourceTankId,
    party_id: params.sourcePartyId,
    direction: 'OUT',
    quantity: cleanQty,
    notes: `Cession propriété vers ${params.targetPartyId}`,
    created_at: effectiveNowIso,
  };

  const mvtIn: TankMovement = {
    id: mvtInId,
    operation_id: opId,
    tank_id: targetTankId,
    party_id: params.targetPartyId,
    direction: 'IN',
    quantity: cleanQty,
    notes: `Acquisition propriété depuis ${params.sourcePartyId}`,
    created_at: effectiveNowIso,
  };

  return {
    operation,
    movements: [mvtOut, mvtIn],
  };
}

export async function fetchLiveAppSettings(tenantId?: string): Promise<AppSettings> {
  const client = requireSupabase();
  let query = client.from('app_settings').select('*');
  if (tenantId) {
    query = query.eq('tenant_id', tenantId);
  }
  const { data, error } = await query.limit(1).maybeSingle();
  if (error && tenantId && /tenant_id/i.test(error.message)) {
    const fallbackRes = await client.from('app_settings').select('*').limit(1).maybeSingle();
    if (fallbackRes.error) {
      throw new Error(fallbackRes.error.message);
    }
    if (!fallbackRes.data) {
      return DEFAULT_APP_SETTINGS;
    }
    const fbJson =
      fallbackRes.data.settings_json && typeof fallbackRes.data.settings_json === 'object'
        ? fallbackRes.data.settings_json
        : {};
    return {
      ...DEFAULT_APP_SETTINGS,
      ...fallbackRes.data,
      email: String(fallbackRes.data.email ?? fbJson.email ?? ''),
      website: String(fallbackRes.data.website ?? fbJson.website ?? ''),
      threshold: Number(fallbackRes.data.threshold ?? DEFAULT_APP_SETTINGS.threshold),
      oil_density: OIL_KG_TO_LITRES_FACTOR,
      default_milling_fee_per_kg: Number(
        fallbackRes.data.default_milling_fee_per_kg ?? DEFAULT_APP_SETTINGS.default_milling_fee_per_kg
      ),
      default_grignon_price_per_kg: Number(
        fallbackRes.data.default_grignon_price_per_kg ??
          fbJson.default_grignon_price_per_kg ??
          DEFAULT_APP_SETTINGS.default_grignon_price_per_kg
      ),
      logo_url: sanitizeSafeUrl(fallbackRes.data.logo_url),
      malaxeurs: resolveConfiguredMalaxeurs({
        settings_json: fbJson,
      }),
    };
  }
  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    const cleanTenantId = tenantId?.trim();
    return cleanTenantId
      ? {
          ...DEFAULT_APP_SETTINGS,
          tenant_id: cleanTenantId,
          malaxeurs: resolveConfiguredMalaxeurs(DEFAULT_APP_SETTINGS),
        }
      : {
          ...DEFAULT_APP_SETTINGS,
          malaxeurs: resolveConfiguredMalaxeurs(DEFAULT_APP_SETTINGS),
        };
  }
  const settingsJson =
    data.settings_json && typeof data.settings_json === 'object' ? data.settings_json : {};
  return {
    ...DEFAULT_APP_SETTINGS,
    ...data,
    email: String(data.email ?? settingsJson.email ?? ''),
    website: String(data.website ?? settingsJson.website ?? ''),
    threshold: Number(data.threshold ?? DEFAULT_APP_SETTINGS.threshold),
    oil_density: OIL_KG_TO_LITRES_FACTOR,
    default_milling_fee_per_kg: Number(
      data.default_milling_fee_per_kg ?? DEFAULT_APP_SETTINGS.default_milling_fee_per_kg
    ),
    default_grignon_price_per_kg: Number(
      data.default_grignon_price_per_kg ??
        settingsJson.default_grignon_price_per_kg ??
        DEFAULT_APP_SETTINGS.default_grignon_price_per_kg
    ),
    logo_url: sanitizeSafeUrl(data.logo_url),
    malaxeurs: resolveConfiguredMalaxeurs({
      settings_json: settingsJson,
    }),
  };
}

export async function saveLiveAppSettings(
  updates: Partial<AppSettings>,
  tenantId?: string
): Promise<AppSettings> {
  const client = requireSupabase();
  let effectiveTenant = (tenantId || updates.tenant_id || '').trim();
  if (!effectiveTenant) {
    const activeProf = await fetchCurrentUserAndProfile().catch(() => null);
    effectiveTenant = activeProf?.tenant_id?.trim() || '';
  }

  const { data: existingRow } = effectiveTenant
    ? await client
        .from('app_settings')
        .select('id, settings_json')
        .eq('tenant_id', effectiveTenant)
        .limit(1)
        .maybeSingle()
    : await client.from('app_settings').select('id, settings_json').limit(1).maybeSingle();

  const existingJson =
    existingRow?.settings_json && typeof existingRow.settings_json === 'object'
      ? (existingRow.settings_json as Record<string, unknown>)
      : {};

  const payload: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };
  if (updates.company_name !== undefined) payload.company_name = updates.company_name;
  if (updates.arabic_subtitle !== undefined) payload.arabic_subtitle = updates.arabic_subtitle;
  if (updates.phone !== undefined) payload.phone = updates.phone;
  if (updates.address !== undefined) payload.address = updates.address;
  if (updates.unit !== undefined) payload.unit = updates.unit;
  if (updates.threshold !== undefined) payload.threshold = Number(updates.threshold);
  if (updates.default_milling_fee_per_kg !== undefined) {
    payload.default_milling_fee_per_kg = Number(updates.default_milling_fee_per_kg);
  }
  if (updates.logo_url !== undefined) {
    payload.logo_url = updates.logo_url ? sanitizeSafeUrl(updates.logo_url) : null;
  }
  if (
    updates.settings_json !== undefined ||
    updates.malaxeurs !== undefined ||
    updates.email !== undefined ||
    updates.website !== undefined ||
    updates.default_grignon_price_per_kg !== undefined
  ) {
    const mergedJson: Record<string, unknown> = {
      ...existingJson,
      ...(updates.settings_json || {}),
    };
    if (updates.email !== undefined) mergedJson.email = updates.email;
    if (updates.website !== undefined) mergedJson.website = updates.website;
    if (updates.default_grignon_price_per_kg !== undefined) {
      mergedJson.default_grignon_price_per_kg = Number(updates.default_grignon_price_per_kg);
    }
    if (updates.malaxeurs !== undefined) {
      mergedJson.malaxeurs = normalizeMalaxeursList(updates.malaxeurs);
    } else if (Array.isArray((updates.settings_json as any)?.malaxeurs)) {
      mergedJson.malaxeurs = normalizeMalaxeursList((updates.settings_json as any).malaxeurs);
    }
    payload.settings_json = mergedJson;
  }

  let data: any = null;
  let error: { message: string } | null = null;

  if (existingRow?.id) {
    let updQuery = client.from('app_settings').update(payload).eq('id', existingRow.id);
    if (effectiveTenant) {
      updQuery = updQuery.eq('tenant_id', effectiveTenant);
    }
    const res = await updQuery.select().single();
    data = res.data;
    error = res.error;
  } else {
    const rawId = updates.id && updates.id.trim() && updates.id !== 'default' ? updates.id.trim() : '';
    const insertRow: Record<string, any> = {
      id: rawId || generateEntityUuid(),
      company_name: payload.company_name ?? DEFAULT_APP_SETTINGS.company_name,
      arabic_subtitle: payload.arabic_subtitle ?? DEFAULT_APP_SETTINGS.arabic_subtitle,
      phone: payload.phone ?? DEFAULT_APP_SETTINGS.phone,
      address: payload.address ?? DEFAULT_APP_SETTINGS.address,
      unit: payload.unit ?? DEFAULT_APP_SETTINGS.unit,
      threshold: payload.threshold ?? DEFAULT_APP_SETTINGS.threshold,
      oil_density: OIL_KG_TO_LITRES_FACTOR,
      default_milling_fee_per_kg:
        payload.default_milling_fee_per_kg ?? DEFAULT_APP_SETTINGS.default_milling_fee_per_kg,
      logo_url: payload.logo_url ?? null,
      settings_json: payload.settings_json ?? DEFAULT_APP_SETTINGS.settings_json ?? {},
      updated_at: payload.updated_at,
    };
    if (effectiveTenant) {
      insertRow.tenant_id = effectiveTenant;
    }
    const res = await client
      .from('app_settings')
      .upsert(insertRow, { onConflict: 'id' })
      .select()
      .single();
    data = res.data;
    error = res.error;
  }

  if (error || !data) {
    throw new Error(error?.message || 'Erreur sauvegarde paramètres.');
  }
  const savedJson =
    data.settings_json && typeof data.settings_json === 'object' ? data.settings_json : {};
  return {
    ...DEFAULT_APP_SETTINGS,
    ...data,
    email: String(data.email ?? savedJson.email ?? updates.email ?? ''),
    website: String(data.website ?? savedJson.website ?? updates.website ?? ''),
    default_grignon_price_per_kg: Number(
      data.default_grignon_price_per_kg ??
        savedJson.default_grignon_price_per_kg ??
        updates.default_grignon_price_per_kg ??
        DEFAULT_APP_SETTINGS.default_grignon_price_per_kg
    ),
    logo_url: sanitizeSafeUrl(data.logo_url),
    oil_density: OIL_KG_TO_LITRES_FACTOR,
    malaxeurs: resolveConfiguredMalaxeurs({
      settings_json: savedJson,
    }),
  };
}

export async function saveLiveOperation(
  operation: Operation,
  tankMovements: TankMovement[]
): Promise<boolean> {
  const client = requireSupabase();
  const { error: opErr } = await client.from('operations').upsert({
    id: operation.id,
    doc_number: operation.doc_number,
    type: operation.type,
    party_id: operation.party_id,
    operator: operation.operator,
    total_quantity: operation.total_quantity,
    notes: operation.notes ?? null,
    status: operation.status,
    operation_date: operation.operation_date,
    source_tank_id: operation.source_tank_id ?? null,
    target_tank_id: operation.target_tank_id ?? null,
    allocations: operation.allocations ?? null,
  });
  if (opErr) throw new Error(opErr.message);

  if (tankMovements && tankMovements.length > 0) {
    const { error: tmErr } = await client.from('tank_movements').upsert(
      tankMovements.map((tm) => ({
        id: tm.id,
        operation_id: tm.operation_id,
        tank_id: tm.tank_id,
        party_id: tm.party_id,
        direction: tm.direction,
        quantity: tm.quantity,
        notes: tm.notes ?? null,
        created_at: tm.created_at || new Date().toISOString(),
      }))
    );
    if (tmErr) throw new Error(tmErr.message);
  }
  return true;
}

export async function editStockReceptionRpc(params: {
  operationId: string;
  tankId: string;
  partyId: string;
  quantity: number;
  operationDate: string;
  notes?: string;
  reason: string;
}): Promise<any> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('edit_stock_reception', {
    p_operation_id: params.operationId,
    p_tank_id: params.tankId,
    p_party_id: params.partyId,
    p_quantity: params.quantity,
    p_operation_date: params.operationDate,
    p_notes: params.notes || null,
    p_reason: params.reason,
  });
  if (error) throw new Error(error.message);
  return data;
}

// ----------------------------------------------------------------------------
// OLIVE RECEPTIONS, PAYMENTS & MODIFICATION HISTORY
// ----------------------------------------------------------------------------
export async function fetchOliveReceptions(): Promise<OliveReception[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('olive_receptions')
      .select('*')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)
  );
  return data.map((r: any) => ({
    ...r,
    date: normalizeIsoDate(r.date || r.created_at),
    gross_weight_kg: Number(r.gross_weight_kg),
    tare_weight_kg: Number(r.tare_weight_kg),
    net_weight_kg: Number(r.net_weight_kg),
    milling_fee_per_kg: Number(r.milling_fee_per_kg),
    total_milling_fee_tnd: Number(r.total_milling_fee_tnd),
    paid_amount_tnd: Number(r.paid_amount_tnd),
    remaining_amount_tnd: Number(r.remaining_amount_tnd),
  })) as OliveReception[];
}

export async function createOliveReceptionRecord(
  input: Omit<OliveReception, 'id' | 'ticket_number' | 'created_at' | 'updated_at'>
): Promise<OliveReception> {
  const client = requireSupabase();
  const normalizedDate = normalizeIsoDate(input.date);
  const ticketNumber = await getNextBonNumber('OLV', getYearFromIsoDate(normalizedDate));
  const id = generateEntityUuid();
  const row = {
    id,
    ticket_number: ticketNumber,
    date: normalizedDate,
    party_id: input.party_id,
    party_name: input.party_name,
    party_code: input.party_code || null,
    phone: input.phone || null,
    vehicle_plate: input.vehicle_plate || null,
    driver_name: input.driver_name || null,
    gross_weight_kg: input.gross_weight_kg,
    tare_weight_kg: input.tare_weight_kg,
    net_weight_kg: input.net_weight_kg,
    milling_fee_per_kg: input.milling_fee_per_kg,
    total_milling_fee_tnd: input.total_milling_fee_tnd,
    paid_amount_tnd: input.paid_amount_tnd,
    remaining_amount_tnd: input.remaining_amount_tnd,
    payment_status: input.payment_status,
    status: input.status,
    notes: input.notes || null,
    operator: input.operator,
  };
  const { data, error } = await client.from('olive_receptions').insert([row]).select().single();
  if (error || !data) throw new Error(error?.message || 'Erreur création réception olives.');
  return {
    ...data,
    date: normalizeIsoDate(data.date, normalizedDate),
    gross_weight_kg: Number(data.gross_weight_kg),
    tare_weight_kg: Number(data.tare_weight_kg),
    net_weight_kg: Number(data.net_weight_kg),
    milling_fee_per_kg: Number(data.milling_fee_per_kg),
    total_milling_fee_tnd: Number(data.total_milling_fee_tnd),
    paid_amount_tnd: Number(data.paid_amount_tnd),
    remaining_amount_tnd: Number(data.remaining_amount_tnd),
  } as OliveReception;
}

export async function editOliveReceptionRpc(params: {
  receptionId: string;
  date: string;
  partyId: string;
  partyName: string;
  partyCode?: string;
  phone?: string;
  vehiclePlate?: string;
  driverName?: string;
  grossWeightKg: number;
  tareWeightKg: number;
  millingFeePerKg: number;
  notes?: string;
  reason: string;
}): Promise<OliveReception> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('edit_olive_reception', {
    p_reception_id: params.receptionId,
    p_date: params.date,
    p_party_id: params.partyId,
    p_party_name: params.partyName,
    p_party_code: params.partyCode || null,
    p_phone: params.phone || null,
    p_vehicle_plate: params.vehiclePlate || null,
    p_driver_name: params.driverName || null,
    p_gross_weight_kg: params.grossWeightKg,
    p_tare_weight_kg: params.tareWeightKg,
    p_milling_fee_per_kg: params.millingFeePerKg,
    p_notes: params.notes || null,
    p_reason: params.reason,
  });
  if (error) throw new Error(error.message);
  return data as OliveReception;
}

export async function deleteOliveReceptionRecord(
  receptionId: string
): Promise<{ id: string; ticket_number?: string }> {
  const client = requireSupabase();
  const cleanId = String(receptionId || '').trim();
  if (!cleanId) {
    throw new Error('Identifiant du bon de réception manquant.');
  }

  // 1. Prefer SECURITY DEFINER RPC (handles cascade cleanup + confirmed batches + audit atomically)
  const rpcRes = await client.rpc('delete_olive_reception', {
    p_reception_id: cleanId,
  });
  if (!rpcRes.error) {
    return (
      (rpcRes.data as { id: string; ticket_number?: string }) || { id: cleanId }
    );
  }

  const rpcErrMsg = String(rpcRes.error?.message || '').toLowerCase();
  const isMissingDeleteRpc =
    rpcRes.error?.code === 'PGRST202' ||
    rpcRes.error?.code === '42883' ||
    rpcErrMsg.includes('could not find the function') ||
    (rpcErrMsg.includes('delete_olive_reception') && rpcErrMsg.includes('does not exist'));

  if (!isMissingDeleteRpc) {
    throw new Error(rpcRes.error.message || 'Erreur lors de la suppression du bon de réception.');
  }

  // 2. Fallback to backend API (/api/receptions/delete) using service_role if configured
  const { data: sessionData } = await client.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (accessToken && typeof fetch === 'function') {
    try {
      const res = await fetch('/api/receptions/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ receptionId: cleanId }),
      });
      const rawText = await res.text();
      const trimmed = rawText.trim();
      const looksLikeHtml =
        trimmed.startsWith('<!doctype') ||
        trimmed.startsWith('<!DOCTYPE') ||
        trimmed.startsWith('<html');
      let parsed: any = null;
      if (!looksLikeHtml && trimmed) {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = null;
        }
      }
      if (res.ok && parsed?.success) {
        return { id: cleanId, ticket_number: parsed.ticket_number };
      }
      // If server endpoint responded cleanly with a business/auth/trigger error (not 503 missing key / 404 / HTML), surface it
      if (!looksLikeHtml && res.status !== 503 && res.status !== 404 && parsed?.error) {
        throw new Error(parsed.error);
      }
    } catch (apiErr: any) {
      // Re-throw business errors from the API; fall through only on network/missing-endpoint errors
      if (
        apiErr?.message &&
        !/failed to fetch|networkerror|load failed|unexpected token/i.test(apiErr.message)
      ) {
        throw apiErr;
      }
    }
  }

  // 3. Direct Supabase fallback (never touches document_sequences so bon numbers are never reused)
  const isMissingTableErr = (err: any) => {
    const code = String(err?.code || '');
    const msg = String(err?.message || '').toLowerCase();
    return (
      code === '42P01' ||
      code === 'PGRST205' ||
      msg.includes('does not exist') ||
      msg.includes('could not find the table')
    );
  };

  const { error: mhErr } = await client
    .from('malaxeur_occupancy_history')
    .delete()
    .eq('reception_id', cleanId);
  if (mhErr && !isMissingTableErr(mhErr)) {
    const mhCode = String(mhErr.code || '');
    if (mhCode !== '42501') {
      throw new Error(mhErr.message);
    }
  }

  const { error: maErr } = await client
    .from('malaxeur_assignments')
    .delete()
    .eq('reception_id', cleanId);
  if (maErr && !isMissingTableErr(maErr)) {
    const maCode = String(maErr.code || '');
    if (maCode === '42501') {
      // If DELETE privilege isn't granted to authenticated on malaxeur_assignments, release it first
      await client
        .from('malaxeur_assignments')
        .update({
          status: 'RELEASED',
          released_at: new Date().toISOString(),
          release_reason: 'Suppression bon de réception',
          updated_at: new Date().toISOString(),
        })
        .eq('reception_id', cleanId)
        .eq('status', 'ACTIVE');
    } else {
      throw new Error(maErr.message);
    }
  }

  const { error: pbErr } = await client
    .from('production_batches')
    .delete()
    .eq('reception_id', cleanId);
  if (pbErr) {
    if (/confirm[ée]|verrouill/i.test(pbErr.message || '')) {
      throw new Error(
        'Ce bon possède un lot de trituration déjà confirmé. Exécutez la migration SQL "023_delete_olive_reception.sql" dans Supabase SQL Editor pour autoriser la suppression complète des bons confirmés.'
      );
    }
    throw new Error(pbErr.message);
  }

  const { error: payErr } = await client
    .from('reception_payments')
    .delete()
    .eq('reception_id', cleanId);
  if (payErr && !isMissingTableErr(payErr)) {
    throw new Error(payErr.message);
  }

  const { error: recErr } = await client
    .from('olive_receptions')
    .delete()
    .eq('id', cleanId);
  if (recErr) {
    if (
      /foreign key|violates|malaxeur_assignments|42501|permission/i.test(recErr.message || '')
    ) {
      throw new Error(
        'Suppression bloquée par les règles Supabase pour ce bon lié. Exécutez la migration SQL "023_delete_olive_reception.sql" dans Supabase SQL Editor.'
      );
    }
    throw new Error(recErr.message);
  }

  return { id: cleanId };
}

export async function fetchReceptionPayments(): Promise<ReceptionPayment[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('reception_payments')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)
  );
  return data.map((p: any) => ({
    ...p,
    amount_tnd: Number(p.amount_tnd),
  })) as ReceptionPayment[];
}

export async function recordReceptionPaymentRpc(params: {
  receptionId: string;
  amountTnd: number;
  paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'NATURE';
  reference?: string;
  paymentDate?: string;
  notes?: string;
}): Promise<{ payment_id: string; reception: OliveReception }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('record_reception_payment', {
    p_reception_id: params.receptionId,
    p_amount_tnd: params.amountTnd,
    p_payment_mode: params.paymentMode,
    p_reference: params.reference || null,
    p_payment_date: params.paymentDate || getLocalTodayIsoDate(),
    p_notes: params.notes || null,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function fetchModificationHistory(
  docType?: 'BON-OLV' | 'BON-REC',
  recordId?: string
): Promise<ReceiptModificationHistory[]> {
  const client = requireSupabase();
  let query = client
    .from('receipt_modification_history')
    .select('*')
    .order('created_at', { ascending: false });
  if (docType) query = query.eq('doc_type', docType);
  if (recordId) query = query.eq('record_id', recordId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data || []) as ReceiptModificationHistory[];
}

// ----------------------------------------------------------------------------
// PRODUCTION BATCHES (TRITURATION: KG ONLY, 1 KG = 1.1 L)
// ----------------------------------------------------------------------------
export async function fetchProductionBatches(): Promise<ProductionBatch[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('production_batches')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)
  );
  return data.map((b: any) => {
    const rawNums: number[] = Array.isArray(b.malaxeur_numbers)
      ? b.malaxeur_numbers
          .map((n: any) => Math.floor(Number(n)))
          .filter((n: number) => Number.isFinite(n) && n >= 1)
      : [];
    const parsedFromPressLine =
      rawNums.length === 0 && b.press_line
        ? parseMalaxeurNumbersFromBatch({ press_line: b.press_line })
        : [];
    const primaryNum =
      b.malaxeur_number != null
        ? Number(b.malaxeur_number)
        : rawNums.length > 0
          ? rawNums[0]
          : parsedFromPressLine.length > 0
            ? parsedFromPressLine[0]
            : null;
    const malaxeurNumbers =
      rawNums.length > 0
        ? Array.from(new Set(rawNums)).sort((a, c) => a - c)
        : parsedFromPressLine.length > 0
          ? parsedFromPressLine
          : primaryNum != null
            ? [primaryNum]
            : [];
    return {
      ...b,
      malaxeur_number: primaryNum,
      malaxeur_numbers: malaxeurNumbers,
      malaxeur_assigned_at: b.malaxeur_assigned_at || null,
      malaxeur_released_at: b.malaxeur_released_at || null,
      malaxeur_status: b.malaxeur_status || 'NON_ASSIGNE',
      olives_net_kg: Number(b.olives_net_kg),
      oil_quantity_entered: Number(b.oil_quantity_entered),
      oil_density: Number(b.oil_density || OIL_KG_TO_LITRES_FACTOR),
      oil_quantity_kg: Number(b.oil_quantity_kg),
      oil_quantity_litres: Number(b.oil_quantity_litres),
      yield_percentage: Number(b.yield_percentage),
      yield_litres_per_100kg: Number(b.yield_litres_per_100kg),
      grignons_estimated_kg: Number(b.grignons_estimated_kg || 0),
      milling_fee_rate: Number(b.milling_fee_rate || 0),
      milling_fee_total_tnd: Number(b.milling_fee_total_tnd || 0),
    };
  }) as ProductionBatch[];
}

export async function updateOliveReceptionStatusRecord(
  receptionId: string,
  status: OliveReception['status']
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('olive_receptions')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', receptionId);
  if (error) throw new Error(error.message);
}

export async function releaseMalaxeursForReceptionAfterOilEntry(params: {
  receptionId?: string | null;
  batchId?: string | null;
  batchTicket?: string | null;
  operatorName?: string | null;
}): Promise<void> {
  const client = requireSupabase();
  const nowIso = new Date().toISOString();
  const reason = params.batchTicket
    ? `Sortie huile enregistrée (${params.batchTicket})`
    : 'Sortie huile enregistrée (Saisie Huile)';

  if (params.receptionId) {
    try {
      await client
        .from('malaxeur_assignments')
        .update({
          status: 'RELEASED',
          released_at: nowIso,
          ...(params.operatorName ? { released_by: params.operatorName } : {}),
          release_reason: reason,
          updated_at: nowIso,
        })
        .eq('reception_id', params.receptionId)
        .eq('status', 'ACTIVE');
    } catch {
      // Ignore if malaxeur_assignments table is not deployed or RLS limits update
    }
  }

  if (params.batchId) {
    try {
      await client
        .from('production_batches')
        .update({
          malaxeur_status: 'RELEASED',
          malaxeur_released_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', params.batchId);
    } catch {
      // Ignore if malaxeur_* columns do not exist yet
    }
  }
}

export async function createProductionBatchRecord(
  input: Omit<ProductionBatch, 'id' | 'ticket_number' | 'created_at' | 'updated_at'>
): Promise<ProductionBatch> {
  const client = requireSupabase();
  const ticketNumber = await getNextBonNumber('PRD');
  const id = generateEntityUuid();
  const unit: 'KG' | 'L' = input.oil_input_unit === 'L' ? 'L' : 'KG';
  const enteredQty = Number(
    input.oil_quantity_entered ?? (unit === 'L' ? input.oil_quantity_litres : input.oil_quantity_kg)
  );
  const hasOilEntered =
    Number(input.oil_quantity_kg || 0) > 0 || Number(input.oil_quantity_litres || 0) > 0;
  const nowIso = new Date().toISOString();
  const normalizedNums = Array.from(
    new Set(
      [
        ...(Array.isArray(input.malaxeur_numbers) ? input.malaxeur_numbers : []),
        ...(input.malaxeur_number != null ? [input.malaxeur_number] : []),
      ]
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 1)
    )
  ).sort((a, b) => a - b);
  const primaryMalaxeur = normalizedNums[0] ?? null;
  const computedPressLine =
    input.press_line ||
    (normalizedNums.length > 1
      ? `Malaxeurs ${normalizedNums.join(', ')}`
      : primaryMalaxeur
        ? `Malaxeur ${primaryMalaxeur}`
        : '');

  const resolvedMalaxeurStatus =
    primaryMalaxeur != null
      ? hasOilEntered
        ? 'RELEASED'
        : input.malaxeur_status || 'ACTIVE'
      : 'NON_ASSIGNE';

  const baseRow: Record<string, any> = {
    id,
    ticket_number: ticketNumber,
    reception_id: input.reception_id,
    reception_ticket: input.reception_ticket,
    party_id: input.party_id,
    party_name: input.party_name,
    party_code: input.party_code || null,
    olives_net_kg: input.olives_net_kg,
    press_line: computedPressLine,
    oil_input_unit: unit,
    oil_quantity_entered: enteredQty,
    oil_density: OIL_KG_TO_LITRES_FACTOR,
    oil_quantity_kg: input.oil_quantity_kg,
    oil_quantity_litres: input.oil_quantity_litres,
    yield_percentage: input.yield_percentage,
    yield_litres_per_100kg: input.yield_litres_per_100kg,
    grignons_estimated_kg: input.grignons_estimated_kg || 0,
    milling_fee_rate: input.milling_fee_rate || 0,
    milling_fee_mode: input.milling_fee_mode || 'ESPECES',
    milling_fee_total_tnd: input.milling_fee_total_tnd || 0,
    milling_fee_paid: Boolean(input.milling_fee_paid),
    operator: input.operator,
    status: input.status || 'EN_COURS',
    started_at: input.started_at || nowIso,
    completed_at: null,
    is_confirmed: false,
    confirmed_by: null,
    confirmed_at: null,
    oil_destination: 'NON_DEFINI',
    destination_tank_id: null,
    notes: input.notes || null,
  };
  if (primaryMalaxeur != null) {
    baseRow.malaxeur_number = primaryMalaxeur;
    baseRow.malaxeur_numbers = normalizedNums;
    baseRow.malaxeur_assigned_at = input.malaxeur_assigned_at || nowIso;
    baseRow.malaxeur_status = resolvedMalaxeurStatus;
    if (hasOilEntered) {
      baseRow.malaxeur_released_at = input.malaxeur_released_at || nowIso;
    }
  }
  let { data, error } = await client.from('production_batches').insert([baseRow]).select().single();
  if (error && String(error.message || '').toLowerCase().includes('malaxeur_numbers')) {
    const { malaxeur_numbers: _mnums, ...withoutNumbersArray } = baseRow;
    const retryArray = await client.from('production_batches').insert([withoutNumbersArray]).select().single();
    data = retryArray.data;
    error = retryArray.error;
  }
  if (error && String(error.message || '').toLowerCase().includes('malaxeur_')) {
    const {
      malaxeur_number: _mn,
      malaxeur_numbers: _mnums,
      malaxeur_assigned_at: _ma,
      malaxeur_released_at: _mr,
      malaxeur_status: _ms,
      ...legacyRow
    } = baseRow;
    const retry = await client.from('production_batches').insert([legacyRow]).select().single();
    data = retry.data;
    error = retry.error;
  }
  if (error || !data) throw new Error(error?.message || 'Erreur création lot trituration.');

  // Keep linked reception in EN_COURS until final Historique confirmation
  await client
    .from('olive_receptions')
    .update({ status: 'EN_COURS', updated_at: nowIso })
    .eq('id', input.reception_id);

  if (hasOilEntered) {
    await releaseMalaxeursForReceptionAfterOilEntry({
      receptionId: input.reception_id,
      batchId: data.id,
      batchTicket: data.ticket_number || ticketNumber,
      operatorName: input.operator,
    });
  }

  const returnedNums: number[] = Array.isArray(data.malaxeur_numbers)
    ? data.malaxeur_numbers.map((n: any) => Number(n)).filter((n: number) => Number.isFinite(n) && n >= 1)
    : normalizedNums;

  return {
    ...data,
    malaxeur_number: data.malaxeur_number != null ? Number(data.malaxeur_number) : primaryMalaxeur,
    malaxeur_numbers: returnedNums,
    malaxeur_assigned_at: data.malaxeur_assigned_at || input.malaxeur_assigned_at || null,
    malaxeur_released_at:
      data.malaxeur_released_at || (hasOilEntered && primaryMalaxeur != null ? nowIso : null),
    malaxeur_status:
      hasOilEntered && primaryMalaxeur != null
        ? 'RELEASED'
        : data.malaxeur_status || resolvedMalaxeurStatus,
    oil_input_unit: data.oil_input_unit === 'L' ? 'L' : 'KG',
    olives_net_kg: Number(data.olives_net_kg),
    oil_quantity_entered: Number(data.oil_quantity_entered),
    oil_density: Number(data.oil_density),
    oil_quantity_kg: Number(data.oil_quantity_kg),
    oil_quantity_litres: Number(data.oil_quantity_litres),
    yield_percentage: Number(data.yield_percentage),
    yield_litres_per_100kg: Number(data.yield_litres_per_100kg),
  } as ProductionBatch;
}

export function computeOilConversionAndYields(
  olivesNetKg: number,
  quantity: number,
  unit: 'KG' | 'L'
) {
  const safeQty = Math.max(0, Number(quantity) || 0);
  const oilKg =
    unit === 'KG'
      ? Math.round(safeQty * 100) / 100
      : Math.round((safeQty / OIL_KG_TO_LITRES_FACTOR) * 100) / 100;
  const oilLitres =
    unit === 'L'
      ? Math.round(safeQty * 100) / 100
      : Math.round(safeQty * OIL_KG_TO_LITRES_FACTOR * 100) / 100;
  const yieldPercent = olivesNetKg > 0 ? Math.round(((oilKg / olivesNetKg) * 100) * 100) / 100 : 0;
  const yieldLPer100Kg =
    olivesNetKg > 0 ? Math.round(((oilLitres / olivesNetKg) * 100) * 100) / 100 : 0;
  return {
    oil_input_unit: unit,
    oil_quantity_entered: Math.round(safeQty * 1000) / 1000,
    oil_quantity_kg: oilKg,
    oil_quantity_litres: oilLitres,
    yield_percentage: yieldPercent,
    yield_litres_per_100kg: yieldLPer100Kg,
  };
}

export async function updateProductionBatchOilRecord(params: {
  batchId: string;
  olivesNetKg: number;
  oilInputUnit: 'KG' | 'L';
  oilQuantityEntered: number;
  notes?: string | null;
}): Promise<ProductionBatch> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('update_production_batch_oil', {
    p_batch_id: params.batchId,
    p_oil_input_unit: params.oilInputUnit,
    p_oil_quantity_entered: params.oilQuantityEntered,
    p_notes: params.notes || null,
  });

  if (!error && data) {
    const nowIso = new Date().toISOString();
    await releaseMalaxeursForReceptionAfterOilEntry({
      receptionId: data.reception_id,
      batchId: data.id,
      batchTicket: data.ticket_number,
    });
    return {
      ...data,
      malaxeur_status: 'RELEASED',
      malaxeur_released_at: data.malaxeur_released_at || nowIso,
      oil_input_unit: data.oil_input_unit === 'L' ? 'L' : 'KG',
      olives_net_kg: Number(data.olives_net_kg),
      oil_quantity_entered: Number(data.oil_quantity_entered),
      oil_density: Number(data.oil_density || OIL_KG_TO_LITRES_FACTOR),
      oil_quantity_kg: Number(data.oil_quantity_kg),
      oil_quantity_litres: Number(data.oil_quantity_litres),
      yield_percentage: Number(data.yield_percentage),
      yield_litres_per_100kg: Number(data.yield_litres_per_100kg),
    } as ProductionBatch;
  }

  // Fallback for direct update on unconfirmed batches if migration 006 RPC hasn't been executed yet
  const errMsg = String(error?.message || '');
  const isMissingRpc =
    error?.code === 'PGRST202' ||
    errMsg.toLowerCase().includes('could not find the function') ||
    errMsg.toLowerCase().includes('update_production_batch_oil');

  if (!isMissingRpc) {
    throw new Error(error?.message || 'Erreur mise à jour saisie huile.');
  }

  const computed = computeOilConversionAndYields(
    params.olivesNetKg,
    params.oilQuantityEntered,
    params.oilInputUnit
  );
  const nowIso = new Date().toISOString();

  const updatePayload: Record<string, any> = {
    ...computed,
    status: 'EN_COURS',
    oil_density: OIL_KG_TO_LITRES_FACTOR,
    malaxeur_status: 'RELEASED',
    malaxeur_released_at: nowIso,
    notes: params.notes || null,
    updated_at: nowIso,
  };

  let { data: updated, error: updErr } = await client
    .from('production_batches')
    .update(updatePayload)
    .eq('id', params.batchId)
    .select()
    .single();

  if (updErr && String(updErr.message || '').toLowerCase().includes('malaxeur_')) {
    const {
      malaxeur_status: _ms,
      malaxeur_released_at: _mr,
      ...legacyUpdate
    } = updatePayload;
    const retryUpd = await client
      .from('production_batches')
      .update(legacyUpdate)
      .eq('id', params.batchId)
      .select()
      .single();
    updated = retryUpd.data;
    updErr = retryUpd.error;
  }

  if (updErr || !updated) {
    throw new Error(updErr?.message || error?.message || 'Erreur mise à jour saisie huile.');
  }

  await releaseMalaxeursForReceptionAfterOilEntry({
    receptionId: updated.reception_id,
    batchId: updated.id,
    batchTicket: updated.ticket_number,
  });

  return {
    ...updated,
    malaxeur_number: updated.malaxeur_number != null ? Number(updated.malaxeur_number) : null,
    malaxeur_assigned_at: updated.malaxeur_assigned_at || null,
    malaxeur_released_at: updated.malaxeur_released_at || nowIso,
    malaxeur_status: 'RELEASED',
    oil_input_unit: updated.oil_input_unit === 'L' ? 'L' : 'KG',
    olives_net_kg: Number(updated.olives_net_kg),
    oil_quantity_entered: Number(updated.oil_quantity_entered),
    oil_density: Number(updated.oil_density || OIL_KG_TO_LITRES_FACTOR),
    oil_quantity_kg: Number(updated.oil_quantity_kg),
    oil_quantity_litres: Number(updated.oil_quantity_litres),
    yield_percentage: Number(updated.yield_percentage),
    yield_litres_per_100kg: Number(updated.yield_litres_per_100kg),
  } as ProductionBatch;
}

export async function confirmProductionBatchRpc(batchId: string): Promise<ProductionBatch> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('confirm_production_batch', {
    p_batch_id: batchId,
  });
  if (error) throw new Error(error.message);
  const confirmed = data as ProductionBatch;
  if (confirmed?.reception_id) {
    try {
      await client
        .from('malaxeur_assignments')
        .update({
          status: 'RELEASED',
          released_at: new Date().toISOString(),
          release_reason: `Confirmation définitive lot ${confirmed.ticket_number || batchId}`,
          updated_at: new Date().toISOString(),
        })
        .eq('reception_id', confirmed.reception_id)
        .eq('status', 'ACTIVE');
    } catch {
      // Ignore if malaxeur_assignments table does not exist yet
    }
  }
  return confirmed;
}

export async function fetchActiveMalaxeurAssignments(): Promise<MalaxeurAssignment[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('malaxeur_assignments')
    .select('*')
    .eq('status', 'ACTIVE')
    .order('malaxeur_number', { ascending: true });
  if (error) {
    const code = String(error.code || '');
    const msg = String(error.message || '').toLowerCase();
    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      msg.includes('malaxeur_assignments') ||
      msg.includes('could not find the table')
    ) {
      return [];
    }
    throw new Error(error.message);
  }
  return (data || []).map((row: any) => ({
    ...row,
    malaxeur_number: Number(row.malaxeur_number),
  })) as MalaxeurAssignment[];
}

export async function fetchMalaxeurOccupancyHistory(): Promise<MalaxeurOccupancyHistory[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('malaxeur_occupancy_history')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) {
    const code = String(error.code || '');
    const msg = String(error.message || '').toLowerCase();
    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      msg.includes('malaxeur_occupancy_history') ||
      msg.includes('could not find the table')
    ) {
      return [];
    }
    throw new Error(error.message);
  }
  return (data || []).map((row: any) => ({
    ...row,
    malaxeur_number: Number(row.malaxeur_number),
  })) as MalaxeurOccupancyHistory[];
}

async function updateProductionBatchMalaxeursSafe(
  batchId: string,
  payload: Record<string, any>
): Promise<ProductionBatch> {
  const client = requireSupabase();
  let { data, error } = await client
    .from('production_batches')
    .update(payload)
    .eq('id', batchId)
    .select()
    .single();

  if (error && String(error.message || '').toLowerCase().includes('malaxeur_numbers')) {
    const { malaxeur_numbers: _mnums, ...withoutNumbersArray } = payload;
    const retryArray = await client
      .from('production_batches')
      .update(withoutNumbersArray)
      .eq('id', batchId)
      .select()
      .single();
    data = retryArray.data;
    error = retryArray.error;
  }

  if (error && String(error.message || '').toLowerCase().includes('malaxeur_')) {
    const {
      malaxeur_number: _mn,
      malaxeur_numbers: _mnums,
      malaxeur_assigned_at: _ma,
      malaxeur_released_at: _mr,
      malaxeur_status: _ms,
      ...legacyPayload
    } = payload;
    const retryLegacy = await client
      .from('production_batches')
      .update(legacyPayload)
      .eq('id', batchId)
      .select()
      .single();
    data = retryLegacy.data;
    error = retryLegacy.error;
  }

  if (error || !data) {
    throw new Error(error?.message || 'Erreur lors de la mise à jour du lot de trituration.');
  }

  const parsedNums = parseMalaxeurNumbersFromBatch({
    malaxeur_number: data.malaxeur_number,
    malaxeur_numbers: Array.isArray(data.malaxeur_numbers)
      ? data.malaxeur_numbers
      : Array.isArray(payload.malaxeur_numbers)
        ? payload.malaxeur_numbers
        : undefined,
    press_line: data.press_line ?? payload.press_line,
  });

  return {
    ...data,
    malaxeur_number: data.malaxeur_number != null ? Number(data.malaxeur_number) : parsedNums[0] ?? null,
    malaxeur_numbers: parsedNums,
    malaxeur_assigned_at: data.malaxeur_assigned_at || payload.malaxeur_assigned_at || null,
    malaxeur_released_at: data.malaxeur_released_at || null,
    malaxeur_status: data.malaxeur_status || payload.malaxeur_status || 'NON_ASSIGNE',
    olives_net_kg: Number(data.olives_net_kg),
    oil_quantity_entered: Number(data.oil_quantity_entered),
    oil_density: Number(data.oil_density || OIL_KG_TO_LITRES_FACTOR),
    oil_quantity_kg: Number(data.oil_quantity_kg),
    oil_quantity_litres: Number(data.oil_quantity_litres),
    yield_percentage: Number(data.yield_percentage),
    yield_litres_per_100kg: Number(data.yield_litres_per_100kg),
    grignons_estimated_kg: Number(data.grignons_estimated_kg || 0),
    milling_fee_rate: Number(data.milling_fee_rate || 0),
    milling_fee_total_tnd: Number(data.milling_fee_total_tnd || 0),
  } as ProductionBatch;
}

async function assignReceptionToMalaxeursDirectFallback(params: {
  receptionId: string;
  cleanNumbers: number[];
  releaseExisting?: boolean;
  notes?: string;
  operatorName?: string;
}): Promise<AssignMalaxeurResult> {
  const client = requireSupabase();
  const { cleanNumbers } = params;

  const { data: rec, error: recErr } = await client
    .from('olive_receptions')
    .select('*')
    .eq('id', params.receptionId)
    .single();
  if (recErr || !rec) {
    throw new Error(recErr?.message || `Bon de réception introuvable : ${params.receptionId}`);
  }
  if (rec.status === 'TERMINE') {
    throw new Error(`Ce bon de réception (${rec.ticket_number}) est déjà terminé.`);
  }

  let malaxeurTableAvailable = true;
  let rawActiveAssignments: MalaxeurAssignment[] = [];
  const { data: maData, error: maErr } = await client
    .from('malaxeur_assignments')
    .select('*')
    .eq('status', 'ACTIVE');

  if (maErr) {
    const maCode = String(maErr.code || '');
    const maMsg = String(maErr.message || '').toLowerCase();
    if (
      maCode === '42P01' ||
      maCode === 'PGRST205' ||
      maMsg.includes('malaxeur_assignments') ||
      maMsg.includes('could not find the table')
    ) {
      malaxeurTableAvailable = false;
    } else {
      throw new Error(maErr.message);
    }
  } else {
    rawActiveAssignments = (maData || []).map((row: any) => ({
      ...row,
      malaxeur_number: Number(row.malaxeur_number),
    })) as MalaxeurAssignment[];
  }

  const { data: unconfirmedData, error: ubErr } = await client
    .from('production_batches')
    .select('*')
    .eq('is_confirmed', false)
    .order('created_at', { ascending: false });
  if (ubErr) throw new Error(ubErr.message);

  const unconfirmedBatches = (unconfirmedData || []).map((b: any) => ({
    ...b,
    malaxeur_number: b.malaxeur_number != null ? Number(b.malaxeur_number) : null,
    malaxeur_numbers: Array.isArray(b.malaxeur_numbers)
      ? b.malaxeur_numbers
          .map((n: any) => Math.floor(Number(n)))
          .filter((n: number) => Number.isFinite(n) && n >= 1)
      : parseMalaxeurNumbersFromBatch({ press_line: b.press_line }),
  })) as ProductionBatch[];

  const effectiveActive = deriveEffectiveActiveMalaxeurAssignments(
    rawActiveAssignments,
    unconfirmedBatches,
    [rec as OliveReception]
  );

  const conflicts = findActiveMalaxeurConflicts(effectiveActive, cleanNumbers, rec.id);
  if (conflicts.length > 0 && !params.releaseExisting) {
    return {
      conflict: true,
      malaxeur_number: Number(conflicts[0].malaxeur_number),
      malaxeur_numbers: cleanNumbers,
      existing_assignment: conflicts[0],
      existing_party_name: conflicts[0].party_name,
      existing_reception_ticket: conflicts[0].reception_ticket,
      conflicts: conflicts.map((c) => ({
        malaxeur_number: Number(c.malaxeur_number),
        existing_assignment: c,
        existing_party_name: c.party_name,
        existing_reception_ticket: c.reception_ticket,
      })),
    };
  }

  const nowIso = new Date().toISOString();
  const operatorName = (params.operatorName || rec.operator || 'Opérateur').trim();
  const selectedSet = new Set(cleanNumbers);
  const cleanNote = params.notes?.trim() || null;

  const effectiveIds = new Set(effectiveActive.map((a) => a.id));
  if (malaxeurTableAvailable) {
    const staleRowIds = rawActiveAssignments
      .filter(
        (a) =>
          selectedSet.has(Number(a.malaxeur_number)) &&
          a.reception_id !== rec.id &&
          !effectiveIds.has(a.id)
      )
      .map((a) => a.id);
    if (staleRowIds.length > 0) {
      await client
        .from('malaxeur_assignments')
        .update({
          status: 'RELEASED',
          released_at: nowIso,
          released_by: operatorName,
          release_reason: `Libération automatique après saisie d'huile (${rec.ticket_number})`,
          updated_at: nowIso,
        })
        .in('id', staleRowIds);
    }
  }

  if (conflicts.length > 0 && params.releaseExisting) {
    if (malaxeurTableAvailable) {
      const conflictRowIds = rawActiveAssignments
        .filter((a) => selectedSet.has(Number(a.malaxeur_number)) && a.reception_id !== rec.id)
        .map((a) => a.id);
      if (conflictRowIds.length > 0) {
        const { error: relErr } = await client
          .from('malaxeur_assignments')
          .update({
            status: 'RELEASED',
            released_at: nowIso,
            released_by: operatorName,
            release_reason: `Sortie de la pâte pour affectation ${rec.party_name} (${rec.ticket_number})`,
            updated_at: nowIso,
          })
          .in('id', conflictRowIds);
        if (relErr) throw new Error(relErr.message);
      }
    }

    for (const oldBatch of unconfirmedBatches) {
      if (oldBatch.reception_id === rec.id) continue;
      const oldNums = parseMalaxeurNumbersFromBatch(oldBatch, rawActiveAssignments);
      if (!oldNums.some((n) => selectedSet.has(n))) continue;
      const remainingNums = oldNums.filter((n) => !selectedSet.has(n));
      const remainingPressLine =
        remainingNums.length > 1
          ? `Malaxeurs ${remainingNums.join(', ')}`
          : remainingNums.length === 1
            ? `Malaxeur ${remainingNums[0]}`
            : '';

      try {
        await updateProductionBatchMalaxeursSafe(
          oldBatch.id,
          remainingNums.length > 0
            ? {
                press_line: remainingPressLine,
                malaxeur_number: remainingNums[0],
                malaxeur_numbers: remainingNums,
                updated_at: nowIso,
              }
            : {
                press_line: '',
                malaxeur_released_at: nowIso,
                malaxeur_status: 'RELEASED',
                updated_at: nowIso,
              }
        );
      } catch {
        // Ignore if operator lacks PRODUCTION:edit permission on another client's batch
      }
    }
  }

  const pressLineLabel =
    cleanNumbers.length === 1
      ? `Malaxeur ${cleanNumbers[0]}`
      : `Malaxeurs ${cleanNumbers.join(', ')}`;

  const existingOwnBatch = unconfirmedBatches.find((b) => b.reception_id === rec.id);
  let savedBatch: ProductionBatch;

  if (existingOwnBatch) {
    savedBatch = await updateProductionBatchMalaxeursSafe(existingOwnBatch.id, {
      press_line: pressLineLabel,
      malaxeur_number: cleanNumbers[0],
      malaxeur_numbers: cleanNumbers,
      malaxeur_assigned_at: nowIso,
      malaxeur_released_at: null,
      malaxeur_status: 'ACTIVE',
      status: 'EN_COURS',
      updated_at: nowIso,
      ...(cleanNote ? { notes: cleanNote } : {}),
    });
  } else {
    savedBatch = await createProductionBatchRecord({
      reception_id: rec.id,
      reception_ticket: rec.ticket_number,
      party_id: rec.party_id,
      party_name: rec.party_name,
      party_code: rec.party_code || undefined,
      olives_net_kg: Number(rec.net_weight_kg),
      press_line: pressLineLabel,
      oil_input_unit: 'KG',
      oil_quantity_entered: 0,
      oil_density: OIL_KG_TO_LITRES_FACTOR,
      oil_quantity_kg: 0,
      oil_quantity_litres: 0,
      yield_percentage: 0,
      yield_litres_per_100kg: 0,
      grignons_estimated_kg: Math.round(Number(rec.net_weight_kg || 0) * 0.45 * 100) / 100,
      milling_fee_rate: Number(rec.milling_fee_per_kg ?? 0.2),
      milling_fee_mode: 'ESPECES',
      milling_fee_total_tnd: Number(rec.total_milling_fee_tnd || 0),
      milling_fee_paid: rec.payment_status === 'PAYE',
      operator: operatorName,
      status: 'EN_COURS',
      started_at: nowIso,
      completed_at: undefined,
      is_confirmed: false,
      confirmed_by: undefined,
      confirmed_at: undefined,
      oil_destination: 'NON_DEFINI',
      destination_tank_id: undefined,
      malaxeur_number: cleanNumbers[0],
      malaxeur_numbers: cleanNumbers,
      malaxeur_assigned_at: nowIso,
      malaxeur_status: 'ACTIVE',
      notes: cleanNote || undefined,
    });
  }

  const { data: updatedRec, error: recUpdErr } = await client
    .from('olive_receptions')
    .update({ status: 'EN_COURS', updated_at: nowIso })
    .eq('id', rec.id)
    .select()
    .single();
  if (recUpdErr) throw new Error(recUpdErr.message);

  const finalAssignments: MalaxeurAssignment[] = [];

  if (malaxeurTableAvailable) {
    const ownRemovedIds = rawActiveAssignments
      .filter((a) => a.reception_id === rec.id && !selectedSet.has(Number(a.malaxeur_number)))
      .map((a) => a.id);
    if (ownRemovedIds.length > 0) {
      await client
        .from('malaxeur_assignments')
        .update({
          status: 'RELEASED',
          released_at: nowIso,
          released_by: operatorName,
          release_reason: `Modification sélection malaxeurs pour ${rec.ticket_number}`,
          updated_at: nowIso,
        })
        .in('id', ownRemovedIds);
    }

    const scopeExtras: Record<string, any> = {};
    if ((rec as any).tenant_id) {
      scopeExtras.tenant_id = (rec as any).tenant_id;
    } else if ((rec as any).huilerie_id) {
      scopeExtras.huilerie_id = (rec as any).huilerie_id;
    }

    for (const num of cleanNumbers) {
      const existingOwnRow = rawActiveAssignments.find(
        (a) => a.reception_id === rec.id && Number(a.malaxeur_number) === num
      );

      if (existingOwnRow) {
        const { data: updRow } = await client
          .from('malaxeur_assignments')
          .update({
            batch_id: savedBatch.id,
            ...(cleanNote ? { notes: cleanNote } : {}),
            updated_at: nowIso,
          })
          .eq('id', existingOwnRow.id)
          .select()
          .single();
        finalAssignments.push(
          (updRow || { ...existingOwnRow, batch_id: savedBatch.id, malaxeur_number: num }) as MalaxeurAssignment
        );
      } else {
        const rowPayload = {
          id: generateEntityUuid(),
          ...scopeExtras,
          malaxeur_number: num,
          batch_id: savedBatch.id,
          reception_id: rec.id,
          reception_ticket: rec.ticket_number,
          party_id: rec.party_id,
          party_name: rec.party_name,
          status: 'ACTIVE',
          assigned_at: nowIso,
          assigned_by: operatorName,
          notes: cleanNote,
        };
        const { data: insRow, error: insErr } = await client
          .from('malaxeur_assignments')
          .insert([rowPayload])
          .select()
          .single();

        if (!insErr && insRow) {
          finalAssignments.push({ ...insRow, malaxeur_number: Number(insRow.malaxeur_number) } as MalaxeurAssignment);
        } else {
          // If legacy 010 index uq_malaxeur_active_reception rejects >1 active row per reception,
          // keep full multi-malaxeur state via production_batches.press_line / malaxeur_numbers without erroring.
          finalAssignments.push({
            ...rowPayload,
            released_at: null,
            released_by: null,
            release_reason: null,
            created_at: nowIso,
            updated_at: nowIso,
          } as MalaxeurAssignment);
        }
      }
    }
  } else {
    for (const num of cleanNumbers) {
      finalAssignments.push({
        id: `batch-${savedBatch.id}-m${num}`,
        malaxeur_number: num,
        batch_id: savedBatch.id,
        reception_id: rec.id,
        reception_ticket: rec.ticket_number,
        party_id: rec.party_id,
        party_name: rec.party_name,
        status: 'ACTIVE',
        assigned_at: nowIso,
        released_at: null,
        assigned_by: operatorName,
        released_by: null,
        release_reason: null,
        notes: cleanNote,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
  }

  return {
    conflict: false,
    malaxeur_number: cleanNumbers[0],
    malaxeur_numbers: cleanNumbers,
    assignment: finalAssignments[0],
    assignments: finalAssignments,
    batch: savedBatch,
    reception: (updatedRec || { ...rec, status: 'EN_COURS' }) as OliveReception,
    released_previous: conflicts[0] || null,
    released_previous_list: conflicts,
  };
}

export async function assignReceptionToMalaxeursRpc(params: {
  receptionId: string;
  malaxeurNumbers: number[];
  releaseExisting?: boolean;
  notes?: string;
  operatorName?: string;
}): Promise<AssignMalaxeurResult> {
  const client = requireSupabase();
  const cleanNumbers = Array.from(
    new Set(
      (params.malaxeurNumbers || [])
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 1)
    )
  ).sort((a, b) => a - b);

  if (cleanNumbers.length === 0) {
    throw new Error('Veuillez sélectionner au moins un malaxeur valide (numéro >= 1).');
  }

  const { data, error } = await client.rpc('assign_reception_to_malaxeurs', {
    p_reception_id: params.receptionId,
    p_malaxeur_numbers: cleanNumbers,
    p_release_existing: Boolean(params.releaseExisting),
    p_notes: params.notes?.trim() || null,
  });

  if (!error && data) {
    return data as AssignMalaxeurResult;
  }

  const errMsg = String(error?.message || '').toLowerCase();
  const isMissingMultiRpc =
    error?.code === 'PGRST202' ||
    error?.code === '42883' ||
    errMsg.includes('could not find the function') ||
    (errMsg.includes('assign_reception_to_malaxeurs') && errMsg.includes('does not exist'));

  if (isMissingMultiRpc) {
    if (cleanNumbers.length === 1) {
      const legacy = await client.rpc('assign_reception_to_malaxeur', {
        p_reception_id: params.receptionId,
        p_malaxeur_number: cleanNumbers[0],
        p_release_existing: Boolean(params.releaseExisting),
        p_notes: params.notes?.trim() || null,
      });
      if (!legacy.error && legacy.data) {
        const res = legacy.data as AssignMalaxeurResult;
        return {
          ...res,
          malaxeur_numbers: cleanNumbers,
          assignments: res.assignment ? [res.assignment] : [],
        };
      }
      const legMsg = String(legacy.error?.message || '').toLowerCase();
      const isMissingLegacyRpc =
        legacy.error?.code === 'PGRST202' ||
        legacy.error?.code === '42883' ||
        legMsg.includes('could not find the function') ||
        (legMsg.includes('assign_reception_to_malaxeur') && legMsg.includes('does not exist'));
      if (!isMissingLegacyRpc && legacy.error) {
        throw new Error(legacy.error.message);
      }
    }

    return assignReceptionToMalaxeursDirectFallback({
      receptionId: params.receptionId,
      cleanNumbers,
      releaseExisting: params.releaseExisting,
      notes: params.notes,
      operatorName: params.operatorName,
    });
  }

  throw new Error(error?.message || "Erreur lors de l'affectation des malaxeurs.");
}

export async function assignReceptionToMalaxeurRpc(params: {
  receptionId: string;
  malaxeurNumber: number;
  releaseExisting?: boolean;
  notes?: string;
  operatorName?: string;
}): Promise<AssignMalaxeurResult> {
  return assignReceptionToMalaxeursRpc({
    receptionId: params.receptionId,
    malaxeurNumbers: [params.malaxeurNumber],
    releaseExisting: params.releaseExisting,
    notes: params.notes,
    operatorName: params.operatorName,
  });
}

export async function depositProductionToTankRpc(params: {
  batchId: string;
  tankId: string;
  notes?: string;
}): Promise<{ operation_id: string; doc_number: string; tank_id: string; quantity_litres: number }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('deposit_production_to_tank', {
    p_batch_id: params.batchId,
    p_tank_id: params.tankId,
    p_notes: params.notes || null,
  });
  if (error) throw new Error(error.message);
  return data;
}

// ----------------------------------------------------------------------------
// GRIGNONS SALES, PURCHASES, EXPENSES
// ----------------------------------------------------------------------------
export async function fetchGrignonSales(): Promise<GrignonSale[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('grignon_sales')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)
  );
  return data.map((g: any) => ({
    ...g,
    truck_plate: normalizeOptionalPlate(g.truck_plate),
    gross_weight_kg: Number(g.gross_weight_kg),
    tare_weight_kg: Number(g.tare_weight_kg),
    net_weight_kg: Number(g.net_weight_kg),
    net_weight_tonnes: Number(g.net_weight_tonnes),
    price_unit: (g.price_unit === 'KG' ? 'KG' : 'TONNE') as 'TONNE' | 'KG',
    unit_price_per_tonne_tnd: Number(g.unit_price_per_tonne_tnd || 0),
    unit_price_tnd: Number(g.unit_price_tnd || 0),
    total_price_tnd: Number(g.total_price_tnd),
  })) as GrignonSale[];
}

export async function createGrignonSaleRecord(
  input: Omit<GrignonSale, 'id' | 'doc_number' | 'created_at' | 'updated_at'>
): Promise<GrignonSale> {
  const buyerName = (input.buyer_name || '').trim();
  const netKg = Number(input.net_weight_kg || 0);
  const unitPriceKg = Number(input.unit_price_tnd || 0);
  if (!buyerName) {
    throw new Error("Le nom de l'acheteur est obligatoire.");
  }
  if (netKg <= 0) {
    throw new Error('Le poids net de grignons doit être strictement supérieur à zéro.');
  }
  if (unitPriceKg <= 0) {
    throw new Error('Le prix par kg doit être strictement supérieur à zéro.');
  }

  const client = requireSupabase();
  const normalizedDate = normalizeIsoDate(input.date);
  const docNumber = await getNextBonNumber('GRI', getYearFromIsoDate(normalizedDate));
  const id = generateEntityUuid();
  const computedTotal = calculateGrignonTotalTnd(netKg, unitPriceKg);

  const row = {
    id,
    doc_number: docNumber,
    date: normalizedDate,
    buyer_name: buyerName,
    truck_plate: normalizeOptionalPlate(input.truck_plate),
    driver_name: input.driver_name?.trim() || null,
    gross_weight_kg: Number(input.gross_weight_kg),
    tare_weight_kg: Number(input.tare_weight_kg),
    net_weight_kg: netKg,
    net_weight_tonnes: Math.round((netKg / 1000) * 1000) / 1000,
    price_unit: 'KG' as const,
    unit_price_per_tonne_tnd: 0,
    unit_price_tnd: unitPriceKg,
    total_price_tnd: computedTotal,
    payment_mode: input.payment_mode,
    payment_status: input.payment_status,
    operator: input.operator,
    notes: input.notes?.trim() || null,
  };
  const { data, error } = await client.from('grignon_sales').insert([row]).select().single();
  if (error || !data) throw new Error(error?.message || 'Erreur création vente grignons.');
  return {
    ...data,
    truck_plate: normalizeOptionalPlate(data.truck_plate),
    gross_weight_kg: Number(data.gross_weight_kg),
    tare_weight_kg: Number(data.tare_weight_kg),
    net_weight_kg: Number(data.net_weight_kg),
    net_weight_tonnes: Number(data.net_weight_tonnes),
    price_unit: 'KG',
    unit_price_per_tonne_tnd: Number(data.unit_price_per_tonne_tnd || 0),
    unit_price_tnd: Number(data.unit_price_tnd || 0),
    total_price_tnd: Number(data.total_price_tnd),
  } as GrignonSale;
}

export async function updateGrignonSalePayment(id: string, status: 'PAYE' | 'IMPAYE'): Promise<void> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('grignon_sales')
    .update({ payment_status: status, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) {
    throw new Error('Mise à jour refusée par les permissions serveur ou bon de grignons introuvable.');
  }
}

function isMissingPurchasePaymentInfraError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === 'PGRST204' ||
    msg.includes('purchase_payments') ||
    msg.includes('record_purchase_payment') ||
    msg.includes('paid_amount_tnd') ||
    msg.includes('remaining_amount_tnd') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function') ||
    msg.includes('column')
  );
}

function readLocalPurchasePaymentsFallback(): PurchasePayment[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const key = getTenantScopedFallbackKey(LOCAL_PURCHASE_PAYMENTS_KEY);
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalPurchasePaymentsFallback(payments: PurchasePayment[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const key = getTenantScopedFallbackKey(LOCAL_PURCHASE_PAYMENTS_KEY);
    window.localStorage.setItem(key, JSON.stringify(payments));
  } catch {
    // Ignore storage quota errors
  }
}

function normalizePurchaseRow(p: any): PurchaseBatch {
  const total = Math.round(Number(p.total_price_tnd || 0) * 1000) / 1000;
  const status: PaymentStatus =
    p.payment_status === 'PAYE' || p.payment_status === 'PARTIEL'
      ? p.payment_status
      : 'IMPAYE';
  const hasPaidCol = p.paid_amount_tnd !== undefined && p.paid_amount_tnd !== null;
  const paid = hasPaidCol
    ? Math.round(Number(p.paid_amount_tnd || 0) * 1000) / 1000
    : status === 'PAYE'
    ? total
    : 0;
  const rem =
    p.remaining_amount_tnd !== undefined && p.remaining_amount_tnd !== null
      ? Math.max(0, Math.round(Number(p.remaining_amount_tnd || 0) * 1000) / 1000)
      : Math.max(0, Math.round((total - paid) * 1000) / 1000);

  return {
    ...p,
    date: normalizeIsoDate(p.date || p.created_at),
    quantity: Number(p.quantity),
    unit_price_tnd: Number(p.unit_price_tnd),
    total_price_tnd: total,
    paid_amount_tnd: paid,
    remaining_amount_tnd: rem,
    payment_status: status,
  } as PurchaseBatch;
}

export async function fetchPurchases(): Promise<PurchaseBatch[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('purchases')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)
  );
  return data.map(normalizePurchaseRow);
}

export async function fetchPurchasePayments(): Promise<{
  payments: PurchasePayment[];
  tableMissing: boolean;
}> {
  const client = requireSupabase();
  try {
    const data = await fetchAllPages((from, to) =>
      client
        .from('purchase_payments')
        .select('*')
        .order('created_at', { ascending: false })
        .range(from, to)
    );
    return {
      payments: data.map((p: any) => ({
        ...p,
        payment_date: normalizeIsoDate(p.payment_date || p.created_at),
        amount_tnd: Number(p.amount_tnd),
      })) as PurchasePayment[],
      tableMissing: false,
    };
  } catch (err: any) {
    if (isMissingPurchasePaymentInfraError(err)) {
      return {
        payments: readLocalPurchasePaymentsFallback().map((p) => ({
          ...p,
          amount_tnd: Number(p.amount_tnd),
        })),
        tableMissing: true,
      };
    }
    throw err;
  }
}

export async function createPurchaseRecord(
  input: Omit<PurchaseBatch, 'id' | 'doc_number' | 'created_at' | 'updated_at'> & {
    initial_paid_amount_tnd?: number;
    payment_reference?: string;
  }
): Promise<PurchaseBatch> {
  const client = requireSupabase();
  const normalizedDate = normalizeIsoDate(input.date);
  const achYear = getYearFromIsoDate(normalizedDate);
  const id = generateEntityUuid();
  const totalTnd = Math.max(0, Math.round(Number(input.total_price_tnd || 0) * 1000) / 1000);

  let initialPaid = 0;
  if (input.payment_status === 'PAYE') {
    initialPaid = totalTnd;
  } else if (input.payment_status === 'PARTIEL') {
    initialPaid = Math.min(
      totalTnd,
      Math.max(0, Math.round(Number(input.initial_paid_amount_tnd ?? input.paid_amount_tnd ?? 0) * 1000) / 1000)
    );
  }
  const remainingTnd = Math.max(0, Math.round((totalTnd - initialPaid) * 1000) / 1000);
  const resolvedStatus: PaymentStatus =
    remainingTnd <= 0.001 && totalTnd > 0
      ? 'PAYE'
      : initialPaid > 0.001
      ? 'PARTIEL'
      : 'IMPAYE';

  let docNumber = await getNextBonNumber('ACH', achYear);
  let createdData: any = null;

  for (let attempt = 0; attempt < 6; attempt++) {
    const baseRow = {
      id,
      doc_number: docNumber,
      date: normalizedDate,
      supplier_name: input.supplier_name,
      supplier_phone: input.supplier_phone || null,
      item_type: input.item_type,
      quantity: input.quantity,
      unit_price_tnd: input.unit_price_tnd,
      total_price_tnd: totalTnd,
      payment_mode: input.payment_mode,
      payment_status: resolvedStatus,
      operator: input.operator,
      destination_tank_id: input.destination_tank_id || null,
      notes: input.notes || null,
    };

    const extendedInsert = await client
      .from('purchases')
      .insert([
        {
          ...baseRow,
          paid_amount_tnd: initialPaid,
          remaining_amount_tnd: remainingTnd,
        },
      ])
      .select()
      .single();

    let insertError = extendedInsert.error;
    let insertedRow = extendedInsert.data;

    if (insertError && isMissingPurchasePaymentInfraError(insertError)) {
      const legacyStatus = resolvedStatus === 'PAYE' ? 'PAYE' : 'IMPAYE';
      const legacyInsert = await client
        .from('purchases')
        .insert([{ ...baseRow, payment_status: legacyStatus }])
        .select()
        .single();
      insertError = legacyInsert.error;
      insertedRow = legacyInsert.data;
    }

    if (!insertError && insertedRow) {
      createdData = insertedRow;
      break;
    }

    const errCode = String(insertError?.code || '');
    const errMsg = String(insertError?.message || '').toLowerCase();
    const isDuplicateDocNum =
      (errCode === '23505' || errMsg.includes('duplicate key')) &&
      (errMsg.includes('doc_number') || errMsg.includes('purchases_doc_number'));

    if (isDuplicateDocNum && attempt < 5) {
      docNumber = await getNextBonNumber('ACH', achYear);
      continue;
    }

    throw new Error(insertError?.message || 'Erreur enregistrement achat.');
  }

  if (!createdData) {
    throw new Error('Erreur enregistrement achat.');
  }

  // Record initial payment in purchase_payments if any amount was paid at creation
  if (initialPaid > 0.001) {
    const payId = generateEntityUuid();
    const paymentRow: PurchasePayment = {
      id: payId,
      purchase_id: id,
      doc_number: docNumber,
      supplier_name: input.supplier_name,
      amount_tnd: initialPaid,
      payment_mode: input.payment_mode,
      reference: input.payment_reference?.trim() || undefined,
      payment_date: normalizedDate,
      operator: input.operator,
      notes: resolvedStatus === 'PAYE' ? 'Règlement comptant à l’achat' : 'Avance à l’achat',
      created_at: new Date().toISOString(),
    };

    const { error: payErr } = await client.from('purchase_payments').insert([
      {
        id: paymentRow.id,
        purchase_id: paymentRow.purchase_id,
        doc_number: paymentRow.doc_number,
        supplier_name: paymentRow.supplier_name,
        amount_tnd: paymentRow.amount_tnd,
        payment_mode: paymentRow.payment_mode,
        reference: paymentRow.reference || null,
        payment_date: paymentRow.payment_date,
        operator: paymentRow.operator,
        notes: paymentRow.notes || null,
      },
    ]);
    if (payErr && isMissingPurchasePaymentInfraError(payErr)) {
      const existingFallback = readLocalPurchasePaymentsFallback();
      writeLocalPurchasePaymentsFallback([paymentRow, ...existingFallback]);
    }
  }

  return normalizePurchaseRow({
    ...createdData,
    paid_amount_tnd: initialPaid,
    remaining_amount_tnd: remainingTnd,
    payment_status: resolvedStatus,
  });
}

export async function recordPurchasePaymentRpc(params: {
  purchaseId: string;
  amountTnd: number;
  paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'A_TERME';
  reference?: string;
  paymentDate?: string;
  notes?: string;
  operator?: string;
  purchase?: PurchaseBatch;
}): Promise<{ payment_id: string; payment: PurchasePayment; purchase: PurchaseBatch }> {
  const client = requireSupabase();
  const cleanAmount = Math.round(Number(params.amountTnd || 0) * 1000) / 1000;
  const cleanDate = normalizeIsoDate(params.paymentDate || getLocalTodayIsoDate());

  const { data, error } = await client.rpc('record_purchase_payment', {
    p_purchase_id: params.purchaseId,
    p_amount_tnd: cleanAmount,
    p_payment_mode: params.paymentMode,
    p_reference: params.reference?.trim() || null,
    p_payment_date: cleanDate,
    p_notes: params.notes?.trim() || null,
  });

  if (!error && data) {
    return {
      payment_id: data.payment_id,
      payment: {
        ...data.payment,
        amount_tnd: Number(data.payment?.amount_tnd || cleanAmount),
      } as PurchasePayment,
      purchase: normalizePurchaseRow(data.purchase),
    };
  }

  if (error && !isMissingPurchasePaymentInfraError(error)) {
    throw new Error(error.message);
  }

  // Safe fallback if migration 007 RPC is not yet deployed on remote DB
  const { data: purchaseRow, error: selErr } = await client
    .from('purchases')
    .select('*')
    .eq('id', params.purchaseId)
    .single();
  if (selErr || !purchaseRow) {
    throw new Error(selErr?.message || error?.message || "Bon d'achat introuvable.");
  }

  const normalizedPurchase = normalizePurchaseRow(purchaseRow);
  const payId = generateEntityUuid();
  const newPayment: PurchasePayment = {
    id: payId,
    purchase_id: normalizedPurchase.id,
    doc_number: normalizedPurchase.doc_number,
    supplier_name: normalizedPurchase.supplier_name,
    amount_tnd: cleanAmount,
    payment_mode: params.paymentMode,
    reference: params.reference?.trim() || undefined,
    payment_date: cleanDate,
    operator: params.operator || normalizedPurchase.operator,
    notes: params.notes?.trim() || undefined,
    created_at: new Date().toISOString(),
  };

  let allPaymentsForPurchase: PurchasePayment[] = [];
  const { data: existingRows, error: listErr } = await client
    .from('purchase_payments')
    .select('*')
    .eq('purchase_id', normalizedPurchase.id);

  if (listErr && isMissingPurchasePaymentInfraError(listErr)) {
    const local = readLocalPurchasePaymentsFallback();
    const prevForPurchase = local.filter((p) => p.purchase_id === normalizedPurchase.id);
    const alreadyPaid = prevForPurchase.reduce((s, p) => s + Number(p.amount_tnd || 0), 0);
    const remaining = Math.max(0, Math.round((normalizedPurchase.total_price_tnd - alreadyPaid) * 1000) / 1000);
    if (cleanAmount > remaining + 0.001) {
      throw new Error(`Surpaiement interdit : reste à payer = ${remaining.toFixed(3)} TND.`);
    }
    const updatedLocal = [newPayment, ...local];
    writeLocalPurchasePaymentsFallback(updatedLocal);
    allPaymentsForPurchase = [newPayment, ...prevForPurchase];
  } else {
    if (listErr) throw new Error(listErr.message);
    const prevRows = (existingRows || []) as PurchasePayment[];
    const alreadyPaid = prevRows.reduce((s, p) => s + Number(p.amount_tnd || 0), 0);
    const remaining = Math.max(0, Math.round((normalizedPurchase.total_price_tnd - alreadyPaid) * 1000) / 1000);
    if (cleanAmount > remaining + 0.001) {
      throw new Error(`Surpaiement interdit : reste à payer = ${remaining.toFixed(3)} TND.`);
    }
    const { error: insErr } = await client.from('purchase_payments').insert([
      {
        id: newPayment.id,
        purchase_id: newPayment.purchase_id,
        doc_number: newPayment.doc_number,
        supplier_name: newPayment.supplier_name,
        amount_tnd: newPayment.amount_tnd,
        payment_mode: newPayment.payment_mode,
        reference: newPayment.reference || null,
        payment_date: newPayment.payment_date,
        operator: newPayment.operator,
        notes: newPayment.notes || null,
      },
    ]);
    if (insErr) throw new Error(insErr.message);
    allPaymentsForPurchase = [newPayment, ...prevRows];
  }

  const newPaid = Math.round(
    allPaymentsForPurchase.reduce((s, p) => s + Number(p.amount_tnd || 0), 0) * 1000
  ) / 1000;
  const newRem = Math.max(0, Math.round((normalizedPurchase.total_price_tnd - newPaid) * 1000) / 1000);
  const newStatus: PaymentStatus =
    newRem <= 0.001 ? 'PAYE' : newPaid > 0.001 ? 'PARTIEL' : 'IMPAYE';

  const { data: updData, error: updErr } = await client
    .from('purchases')
    .update({
      paid_amount_tnd: newPaid,
      remaining_amount_tnd: newRem,
      payment_status: newStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', normalizedPurchase.id)
    .select()
    .single();

  if (updErr && isMissingPurchasePaymentInfraError(updErr)) {
    // Update legacy PAYE status if fully settled
    if (newStatus === 'PAYE') {
      await client
        .from('purchases')
        .update({ payment_status: 'PAYE', updated_at: new Date().toISOString() })
        .eq('id', normalizedPurchase.id);
    }
    return {
      payment_id: payId,
      payment: newPayment,
      purchase: normalizePurchaseRow({
        ...normalizedPurchase,
        paid_amount_tnd: newPaid,
        remaining_amount_tnd: newRem,
        payment_status: newStatus,
      }),
    };
  }

  if (updErr) throw new Error(updErr.message);
  return {
    payment_id: payId,
    payment: newPayment,
    purchase: normalizePurchaseRow(updData),
  };
}

export async function updatePurchasePayment(id: string, status: 'PAYE' | 'IMPAYE'): Promise<void> {
  const client = requireSupabase();

  const { data: purchaseRow, error: selErr } = await client
    .from('purchases')
    .select('id, total_price_tnd, payment_status')
    .eq('id', id)
    .single();
  if (selErr || !purchaseRow) {
    throw new Error(selErr?.message || "Bon d'achat introuvable.");
  }

  const { data: existingPayments, error: payCheckErr } = await client
    .from('purchase_payments')
    .select('id')
    .eq('purchase_id', id)
    .limit(1);

  if (!payCheckErr && Array.isArray(existingPayments) && existingPayments.length > 0 && status === 'IMPAYE') {
    throw new Error(
      'Cet achat possède déjà des règlements enregistrés dans le journal : utilisez le module Règlements partiels pour conserver la traçabilité.'
    );
  }

  const totalTnd = Math.max(0, Math.round(Number(purchaseRow.total_price_tnd || 0) * 1000) / 1000);
  const nextPaid = status === 'PAYE' ? totalTnd : 0;
  const nextRem = status === 'PAYE' ? 0 : totalTnd;

  const { data: updRows, error } = await client
    .from('purchases')
    .update({
      payment_status: status,
      paid_amount_tnd: nextPaid,
      remaining_amount_tnd: nextRem,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('id');

  if (error && isMissingPurchasePaymentInfraError(error)) {
    const { data: legacyRows, error: legacyErr } = await client
      .from('purchases')
      .update({ payment_status: status, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('id');
    if (legacyErr) throw new Error(legacyErr.message);
    if (!legacyRows || legacyRows.length === 0) {
      throw new Error("Mise à jour refusée par les permissions serveur ou bon d'achat introuvable.");
    }
    return;
  }

  if (error) throw new Error(error.message);
  if (!updRows || updRows.length === 0) {
    throw new Error("Mise à jour refusée par les permissions serveur ou bon d'achat introuvable.");
  }
}

export async function deletePurchaseRecord(
  purchaseId: string,
  meta?: {
    doc_number?: string;
    item_type?: string;
    destination_tank_id?: string | null;
    paid_amount_tnd?: number;
    total_price_tnd?: number;
    payment_status?: string;
  }
): Promise<{ id: string; doc_number?: string; refunded_amount_tnd: number }> {
  const client = requireSupabase();
  const cleanId = String(purchaseId || '').trim();
  if (!cleanId) {
    throw new Error("Identifiant du bon d'achat manquant.");
  }

  const purgeLocalFallbackPayments = () => {
    const existingLocal = readLocalPurchasePaymentsFallback();
    if (existingLocal.some((p) => p.purchase_id === cleanId)) {
      writeLocalPurchasePaymentsFallback(existingLocal.filter((p) => p.purchase_id !== cleanId));
    }
  };

  // 1. Prefer SECURITY DEFINER RPC (handles cash restitution, tank cleanup, and sequence non-reuse atomically)
  const rpcRes = await client.rpc('delete_purchase_record', {
    p_purchase_id: cleanId,
  });
  if (!rpcRes.error) {
    purgeLocalFallbackPayments();
    const resData = (rpcRes.data || {}) as {
      id?: string;
      doc_number?: string;
      refunded_amount_tnd?: number;
    };
    return {
      id: resData.id || cleanId,
      doc_number: resData.doc_number || meta?.doc_number,
      refunded_amount_tnd: Number(resData.refunded_amount_tnd || 0),
    };
  }

  const rpcErrMsg = String(rpcRes.error?.message || '').toLowerCase();
  const isMissingDeleteRpc =
    rpcRes.error?.code === 'PGRST202' ||
    rpcRes.error?.code === '42883' ||
    rpcErrMsg.includes('could not find the function') ||
    (rpcErrMsg.includes('delete_purchase_record') && rpcErrMsg.includes('does not exist'));

  if (!isMissingDeleteRpc) {
    throw new Error(rpcRes.error.message || "Erreur lors de la suppression du bon d'achat.");
  }

  // 2. Fallback to backend API (/api/purchases/delete) using service_role if configured
  const { data: sessionData } = await client.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (accessToken && typeof fetch === 'function') {
    try {
      const res = await fetch('/api/purchases/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ purchaseId: cleanId }),
      });
      const rawText = await res.text();
      const trimmed = rawText.trim();
      const looksLikeHtml =
        trimmed.startsWith('<!doctype') ||
        trimmed.startsWith('<!DOCTYPE') ||
        trimmed.startsWith('<html');
      let parsed: any = null;
      if (!looksLikeHtml && trimmed) {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = null;
        }
      }
      if (res.ok && parsed?.success) {
        purgeLocalFallbackPayments();
        return {
          id: cleanId,
          doc_number: parsed.doc_number || meta?.doc_number,
          refunded_amount_tnd: Number(parsed.refunded_amount_tnd || 0),
        };
      }
      if (!looksLikeHtml && res.status !== 503 && res.status !== 404 && parsed?.error) {
        throw new Error(parsed.error);
      }
    } catch (apiErr: any) {
      if (
        apiErr?.message &&
        !/failed to fetch|networkerror|load failed|unexpected token/i.test(apiErr.message)
      ) {
        throw apiErr;
      }
    }
  }

  // 3. Direct Supabase fallback (never modifies document_sequences so BON-ACH numbers are never reused)
  const { data: existingRow } = await client
    .from('purchases')
    .select('*')
    .eq('id', cleanId)
    .maybeSingle();

  const docNum = existingRow?.doc_number || meta?.doc_number;
  const itemType = existingRow?.item_type || meta?.item_type;
  const destTankId = existingRow?.destination_tank_id || meta?.destination_tank_id;

  let paymentsSum = 0;
  const { data: payRows, error: paySelErr } = await client
    .from('purchase_payments')
    .select('amount_tnd')
    .eq('purchase_id', cleanId);
  if (!paySelErr && Array.isArray(payRows)) {
    paymentsSum = payRows.reduce((s, r: any) => s + Number(r.amount_tnd || 0), 0);
  } else {
    const localPays = readLocalPurchasePaymentsFallback().filter((p) => p.purchase_id === cleanId);
    paymentsSum = localPays.reduce((s, p) => s + Number(p.amount_tnd || 0), 0);
  }

  const paidCol = Number(existingRow?.paid_amount_tnd ?? meta?.paid_amount_tnd ?? 0);
  const totalCol = Number(existingRow?.total_price_tnd ?? meta?.total_price_tnd ?? 0);
  const payStatus = existingRow?.payment_status ?? meta?.payment_status;
  const refundedAmountTnd =
    Math.round(
      Math.max(paymentsSum, paidCol, payStatus === 'PAYE' ? totalCol : 0) * 1000
    ) / 1000;

  if (itemType === 'HUILE_VRAC' && destTankId && docNum) {
    const { data: linkedOps } = await client
      .from('operations')
      .select('id, status')
      .eq('type', 'ENTREE')
      .ilike('notes', `%${docNum}%`);
    if (Array.isArray(linkedOps) && linkedOps.length > 0) {
      for (const op of linkedOps) {
        if ((op.status || 'VALIDE') === 'VALIDE') {
          const { data: opMovs } = await client
            .from('tank_movements')
            .select('tank_id, party_id, quantity, direction')
            .eq('operation_id', op.id)
            .eq('direction', 'IN');
          for (const tm of opMovs || []) {
            const { data: allPartyMovs } = await client
              .from('tank_movements')
              .select('direction, quantity, operations!inner(status)')
              .eq('tank_id', tm.tank_id)
              .eq('party_id', tm.party_id);
            const partyBal = (allPartyMovs || []).reduce((acc: number, row: any) => {
              const st = row?.operations?.status || 'VALIDE';
              if (st !== 'VALIDE') return acc;
              return acc + (row.direction === 'IN' ? Number(row.quantity || 0) : -Number(row.quantity || 0));
            }, 0);
            if (partyBal < Number(tm.quantity || 0) - 0.01) {
              throw new Error(
                `Impossible de supprimer ce bon d'achat : l'huile déposée en cuve (${Number(tm.quantity || 0).toFixed(2)} L) a déjà été vendue ou transférée.`
              );
            }
          }
        }
        await client.from('tank_movements').delete().eq('operation_id', op.id);
        await client.from('operations').delete().eq('id', op.id);
      }
    }
  }

  const { error: delPayErr } = await client
    .from('purchase_payments')
    .delete()
    .eq('purchase_id', cleanId);
  if (delPayErr && !isMissingPurchasePaymentInfraError(delPayErr)) {
    const code = String(delPayErr.code || '');
    if (code !== '42501') {
      throw new Error(delPayErr.message);
    }
  }

  const { error: delPurErr } = await client.from('purchases').delete().eq('id', cleanId);
  if (delPurErr) {
    if (/42501|permission|policy/i.test(delPurErr.message || delPurErr.code || '')) {
      throw new Error(
        'Suppression bloquée par les règles Supabase. Exécutez la migration SQL "026_delete_purchase_record.sql" dans Supabase SQL Editor.'
      );
    }
    throw new Error(delPurErr.message);
  }

  purgeLocalFallbackPayments();
  return {
    id: cleanId,
    doc_number: docNum,
    refunded_amount_tnd: refundedAmountTnd,
  };
}

export async function fetchExpenses(): Promise<ExpenseItem[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('expenses')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)
  );
  return data.map((e: any) => ({
    ...e,
    amount_tnd: Number(e.amount_tnd),
  })) as ExpenseItem[];
}

export async function createExpenseRecord(
  input: Omit<ExpenseItem, 'id' | 'created_at'>
): Promise<ExpenseItem> {
  const client = requireSupabase();
  const id = generateEntityUuid();
  const { data, error } = await client
    .from('expenses')
    .insert([{ ...input, id }])
    .select()
    .single();
  if (error || !data) throw new Error(error?.message || 'Erreur création dépense.');
  return { ...data, amount_tnd: Number(data.amount_tnd) } as ExpenseItem;
}

// ----------------------------------------------------------------------------
// PERSONNEL & PAYROLL
// ----------------------------------------------------------------------------
export async function fetchEmployees(): Promise<Employee[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('employees')
      .select('*')
      .order('full_name', { ascending: true })
      .range(from, to)
  );
  return data.map((e: any) => ({
    ...e,
    base_salary_tnd: Number(e.base_salary_tnd),
  })) as Employee[];
}

export async function createEmployeeRecord(
  input: Omit<Employee, 'id' | 'code' | 'created_at' | 'updated_at'>
): Promise<Employee> {
  const client = requireSupabase();
  const existing = await fetchEmployees();
  let maxSeq = 0;
  for (const e of existing) {
    const m = (e.code || '').match(/(\d+)$/);
    if (m) maxSeq = Math.max(maxSeq, parseInt(m[1], 10));
  }
  let lastError: any = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = `EMP-${String(maxSeq + 1 + attempt).padStart(3, '0')}`;
    const id = generateEntityUuid();
    const { data, error } = await client
      .from('employees')
      .insert([{ ...input, id, code }])
      .select()
      .single();
    if (!error && data) {
      return { ...data, base_salary_tnd: Number(data.base_salary_tnd) } as Employee;
    }
    lastError = error;
    const isDuplicate = error?.code === '23505' || /duplicate key/i.test(error?.message || '');
    if (!isDuplicate) break;
  }
  throw new Error(lastError?.message || 'Erreur création employé.');
}

export async function updateEmployeeRecord(
  id: string,
  updates: Partial<Omit<Employee, 'id' | 'code' | 'created_at'>>
): Promise<Employee> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('employees')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error || !data) throw new Error(error?.message || 'Erreur modification employé.');
  return { ...data, base_salary_tnd: Number(data.base_salary_tnd) } as Employee;
}

export async function fetchSalaryAdvances(): Promise<SalaryAdvance[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('salary_advances')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)
  );
  return data.map((a: any) => ({
    ...a,
    amount_tnd: Number(a.amount_tnd),
  })) as SalaryAdvance[];
}

export async function recordSalaryAdvanceRpc(params: {
  employeeId: string;
  amountTnd: number;
  advanceDate: string;
  paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
  notes?: string;
}): Promise<SalaryAdvance> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('record_salary_advance', {
    p_employee_id: params.employeeId,
    p_amount_tnd: params.amountTnd,
    p_advance_date: params.advanceDate,
    p_payment_mode: params.paymentMode,
    p_notes: params.notes || null,
  });
  if (error) throw new Error(error.message);
  return data as SalaryAdvance;
}

export async function fetchSalaryPayments(): Promise<SalaryPayment[]> {
  const client = requireSupabase();
  const data = await fetchAllPages((from, to) =>
    client
      .from('salary_payments')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to)
  );
  return data.map((p: any) => ({
    ...p,
    base_salary_tnd: Number(p.base_salary_tnd),
    total_advances_tnd: Number(p.total_advances_tnd),
    previous_payments_tnd: Number(p.previous_payments_tnd),
    net_paid_tnd: Number(p.net_paid_tnd),
  })) as SalaryPayment[];
}

export async function recordSalaryPaymentRpc(params: {
  employeeId: string;
  periodMonth: string;
  paymentDate: string;
  paymentMode: 'ESPECES' | 'CHEQUE' | 'VIREMENT';
  notes?: string;
}): Promise<SalaryPayment> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('record_salary_payment', {
    p_employee_id: params.employeeId,
    p_period_month: params.periodMonth,
    p_payment_date: params.paymentDate,
    p_payment_mode: params.paymentMode,
    p_notes: params.notes || null,
  });
  if (error) throw new Error(error.message);
  return data as SalaryPayment;
}

// ----------------------------------------------------------------------------
// AUDIT LOGS
// ----------------------------------------------------------------------------
export async function fetchAuditLogs(): Promise<AuditLog[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('audit_logs')
    .select('*')
    .order('timestamp', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return (data || []).map((l: any) => ({
    id: l.id,
    timestamp: l.timestamp,
    user: l.user_name || l.user || 'Système',
    user_id: l.user_id,
    action: l.action,
    module: l.module,
    record_id: l.record_id,
    details: formatAuditDetailsText(l.details),
  }));
}

export async function appendAuditLog(params: {
  action: string;
  module: string;
  record_id?: string;
  details: string;
  userName?: string;
}): Promise<void> {
  if (!supabase) return;
  const safeDetails = formatAuditDetailsText(params.details) || '';
  try {
    const rpcRes = await supabase.rpc('log_audit_event', {
      p_action: params.action,
      p_module: params.module,
      p_record_id: params.record_id || null,
      p_details: safeDetails,
      p_user_name: params.userName || 'Utilisateur',
    });
    if (!rpcRes.error) return;
    const rpcCode = String(rpcRes.error.code || '');
    const rpcMsg = String(rpcRes.error.message || '').toLowerCase();
    const missingRpc =
      rpcCode === '42883' ||
      rpcCode === 'PGRST202' ||
      rpcMsg.includes('could not find the function');
    if (!missingRpc) {
      console.warn('Erreur enregistrement audit_logs (RPC):', rpcRes.error.message);
      return;
    }
  } catch {
    // Fall back to direct table insert if RPC is not deployed yet
  }

  const id = generateEntityUuid();
  const activeProf = await fetchCurrentUserAndProfile().catch(() => null);
  const baseRow: Record<string, any> = {
    id,
    user_name: params.userName || 'Utilisateur',
    action: params.action,
    module: params.module,
    record_id: params.record_id || null,
  };
  if (activeProf?.tenant_id) {
    baseRow.tenant_id = activeProf.tenant_id;
  }
  const { error } = await supabase.from('audit_logs').insert([
    {
      ...baseRow,
      details: safeDetails,
    },
  ]);
  if (error && /json/i.test(error.message)) {
    const retryRes = await supabase.from('audit_logs').insert([
      {
        ...baseRow,
        details: { message: safeDetails },
      },
    ]);
    if (retryRes.error) {
      console.warn('Erreur enregistrement audit_logs:', retryRes.error.message);
    }
    return;
  }
  if (error) {
    console.warn('Erreur enregistrement audit_logs:', error.message);
  }
}

// ----------------------------------------------------------------------------
// BONS DE VENTE (TOTALEMENT INDÉPENDANT DU STOCK & DES CUVES)
// ----------------------------------------------------------------------------
function isMissingTableOrRpcError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === 'PGRST204' ||
    (msg.includes('sales_vouchers') && (msg.includes('does not exist') || msg.includes('schema cache'))) ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function')
  );
}

function isMissingSalesVoucherPaymentInfraError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === 'PGRST204' ||
    msg.includes('sales_voucher_payments') ||
    msg.includes('record_sales_voucher_payment') ||
    msg.includes('paid_amount_tnd') ||
    msg.includes('remaining_amount_tnd') ||
    msg.includes('sales_vouchers_payment_status_check') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function') ||
    msg.includes('column')
  );
}

function readLocalVouchersFallback(): SalesVoucher[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const key = getTenantScopedFallbackKey(LOCAL_VOUCHERS_KEY);
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalVouchersFallback(vouchers: SalesVoucher[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const key = getTenantScopedFallbackKey(LOCAL_VOUCHERS_KEY);
    window.localStorage.setItem(key, JSON.stringify(vouchers));
  } catch {
    // Ignore
  }
}

function readLocalSalesVoucherPaymentsFallback(): SalesVoucherPayment[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const key = getTenantScopedFallbackKey(LOCAL_SALES_VOUCHER_PAYMENTS_KEY);
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalSalesVoucherPaymentsFallback(payments: SalesVoucherPayment[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const key = getTenantScopedFallbackKey(LOCAL_SALES_VOUCHER_PAYMENTS_KEY);
    window.localStorage.setItem(key, JSON.stringify(payments));
  } catch {
    // Ignore
  }
}

function normalizeSalesVoucher(row: any): SalesVoucher {
  const rawItems: any[] = Array.isArray(row.items) ? row.items : [];
  const items: SalesVoucherItem[] = rawItems.map((it) => {
    const qty = Number(it.quantity || 0);
    const unitPrice = Number(it.unit_price_tnd || 0);
    const total = Number(
      it.total_price_tnd !== undefined ? it.total_price_tnd : Math.round(qty * unitPrice * 1000) / 1000
    );
    return {
      designation: String(it.designation || '').trim(),
      quantity: qty,
      unit_price_tnd: unitPrice,
      total_price_tnd: total,
    };
  });
  const computedTotal =
    row.total_price_tnd !== undefined
      ? Math.round(Number(row.total_price_tnd) * 1000) / 1000
      : Math.round(items.reduce((s, i) => s + i.total_price_tnd, 0) * 1000) / 1000;

  const status: PaymentStatus =
    row.payment_status === 'PAYE' || row.payment_status === 'PARTIEL'
      ? row.payment_status
      : 'IMPAYE';

  const hasPaidCol = row.paid_amount_tnd !== undefined && row.paid_amount_tnd !== null;
  const paid = hasPaidCol
    ? Math.min(computedTotal, Math.max(0, Math.round(Number(row.paid_amount_tnd || 0) * 1000) / 1000))
    : status === 'PAYE'
    ? computedTotal
    : 0;
  const rem =
    row.remaining_amount_tnd !== undefined && row.remaining_amount_tnd !== null
      ? Math.max(0, Math.round(Number(row.remaining_amount_tnd || 0) * 1000) / 1000)
      : Math.max(0, Math.round((computedTotal - paid) * 1000) / 1000);

  const rawAllocs: any[] = Array.isArray(row.tank_allocations) ? row.tank_allocations : [];
  const tankAllocations: SalesTankAllocation[] = rawAllocs
    .map((a) => ({
      tank_id: String(a?.tank_id || '').trim(),
      tank_code: a?.tank_code ? String(a.tank_code) : undefined,
      tank_name: a?.tank_name ? String(a.tank_name) : undefined,
      party_id: a?.party_id ? String(a.party_id).trim() : undefined,
      party_name: a?.party_name ? String(a.party_name).trim() : undefined,
      party_code: a?.party_code ? String(a.party_code).trim() : undefined,
      quantity: Math.round(Number(a?.quantity ?? a?.quantity_litres ?? 0) * 1000) / 1000,
    }))
    .filter((a) => a.tank_id.length > 0 && a.quantity > 0);

  return {
    id: String(row.id),
    doc_number: String(row.doc_number),
    date: normalizeIsoDate(row.date || row.created_at),
    client_name: String(row.client_name || ''),
    client_phone: row.client_phone || null,
    client_id_number: row.client_id_number || null,
    tax_id: row.tax_id || null,
    items,
    tank_allocations: tankAllocations,
    stock_operation_id: row.stock_operation_id || null,
    status: row.status === 'ANNULE' ? 'ANNULE' : 'VALIDE',
    cancelled_at: row.cancelled_at || null,
    cancelled_by: row.cancelled_by || null,
    cancel_reason: row.cancel_reason || null,
    total_price_tnd: computedTotal,
    paid_amount_tnd: paid,
    remaining_amount_tnd: rem,
    payment_status: status,
    paid_at: row.paid_at || null,
    paid_by: row.paid_by || null,
    operator: String(row.operator || 'OLIVERPA'),
    notes: row.notes || null,
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: row.updated_at || undefined,
  };
}

async function hasActiveSupabaseSession(): Promise<boolean> {
  if (!supabase || !isSupabaseConfigured) return false;
  try {
    const { data } = await supabase.auth.getSession();
    return Boolean(data?.session);
  } catch {
    return false;
  }
}

export async function fetchSalesVouchers(): Promise<SalesVoucher[]> {
  if (!(await hasActiveSupabaseSession())) {
    return readLocalVouchersFallback().map(normalizeSalesVoucher);
  }
  const client = requireSupabase();
  try {
    const data = await fetchAllPages((from, to) =>
      client
        .from('sales_vouchers')
        .select('*')
        .order('created_at', { ascending: false })
        .range(from, to)
    );
    return data.map(normalizeSalesVoucher);
  } catch (err: any) {
    if (isMissingTableOrRpcError(err)) {
      return readLocalVouchersFallback().map(normalizeSalesVoucher);
    }
    throw err;
  }
}

export async function fetchSalesVoucherPayments(): Promise<{
  payments: SalesVoucherPayment[];
  tableMissing: boolean;
}> {
  const client = requireSupabase();
  try {
    const data = await fetchAllPages((from, to) =>
      client
        .from('sales_voucher_payments')
        .select('*')
        .order('created_at', { ascending: false })
        .range(from, to)
    );
    return {
      payments: data.map((p: any) => ({
        ...p,
        payment_date: normalizeIsoDate(p.payment_date || p.created_at),
        amount_tnd: Number(p.amount_tnd),
      })) as SalesVoucherPayment[],
      tableMissing: false,
    };
  } catch (err: any) {
    if (isMissingSalesVoucherPaymentInfraError(err)) {
      return {
        payments: readLocalSalesVoucherPaymentsFallback().map((p) => ({
          ...p,
          payment_date: normalizeIsoDate(p.payment_date || p.created_at),
          amount_tnd: Number(p.amount_tnd),
        })),
        tableMissing: true,
      };
    }
    throw err;
  }
}

export async function createSalesVoucherRecord(
  input: SalesVoucherCreateInput
): Promise<SalesVoucher> {
  const clientName = (input.client_name || '').trim();
  if (!clientName) {
    throw new Error('Le nom du client est obligatoire.');
  }
  const cleanItems = (input.items || [])
    .map((it) => {
      const qty = Number(it.quantity || 0);
      const unitPrice = Number(it.unit_price_tnd || 0);
      return {
        designation: String(it.designation || '').trim(),
        quantity: qty,
        unit_price_tnd: unitPrice,
        total_price_tnd: Math.round(qty * unitPrice * 1000) / 1000,
      };
    })
    .filter((it) => it.designation.length > 0 && it.quantity > 0 && it.unit_price_tnd >= 0);

  if (cleanItems.length === 0) {
    throw new Error('Ajoutez au moins une ligne de vente avec désignation et quantité > 0.');
  }

  const cleanAllocations: SalesTankAllocation[] = (input.tank_allocations || [])
    .map((a) => ({
      tank_id: String(a.tank_id || '').trim(),
      tank_code: a.tank_code ? String(a.tank_code) : undefined,
      tank_name: a.tank_name ? String(a.tank_name) : undefined,
      party_id: a.party_id ? String(a.party_id).trim() : undefined,
      party_name: a.party_name ? String(a.party_name).trim() : undefined,
      party_code: a.party_code ? String(a.party_code).trim() : undefined,
      quantity: Math.round(Number(a.quantity || 0) * 1000) / 1000,
    }))
    .filter((a) => a.tank_id.length > 0 && a.quantity > 0);

  const totalVoucherQty =
    Math.round(cleanItems.reduce((sum, item) => sum + item.quantity, 0) * 1000) / 1000;
  const totalAllocatedQty =
    Math.round(cleanAllocations.reduce((sum, alloc) => sum + alloc.quantity, 0) * 1000) / 1000;
  if (cleanAllocations.length > 0 && Math.abs(totalAllocatedQty - totalVoucherQty) > 0.001) {
    throw new Error(
      `La quantité totale allouée aux cuves (${totalAllocatedQty.toFixed(3)} L) doit être égale à la quantité du bon (${totalVoucherQty.toFixed(3)} L).`
    );
  }

  const totalTnd =
    Math.round(cleanItems.reduce((sum, item) => sum + item.total_price_tnd, 0) * 1000) / 1000;
  const normalizedDate = normalizeIsoDate(input.date);
  const year = getYearFromIsoDate(normalizedDate);

  let initialPaid = 0;
  if (input.payment_status === 'PAYE') {
    initialPaid = totalTnd;
  } else if (input.payment_status === 'PARTIEL') {
    initialPaid = Math.min(
      totalTnd,
      Math.max(0, Math.round(Number(input.initial_paid_amount_tnd ?? input.paid_amount_tnd ?? 0) * 1000) / 1000)
    );
  }
  const remainingTnd = Math.max(0, Math.round((totalTnd - initialPaid) * 1000) / 1000);
  const resolvedStatus: PaymentStatus =
    remainingTnd <= 0.001 && totalTnd > 0
      ? 'PAYE'
      : initialPaid > 0.001
      ? 'PARTIEL'
      : 'IMPAYE';

  if (!(await hasActiveSupabaseSession())) {
    const prev = readLocalVouchersFallback();
    const seq = prev.length + 1;
    const docNumber = `BON-VTE-${year}-${String(seq).padStart(4, '0')}`;
    const id = generateEntityUuid();
    const createdFallback: SalesVoucher = {
      id,
      doc_number: docNumber,
      date: normalizedDate,
      client_name: clientName,
      client_phone: input.client_phone?.trim() || null,
      client_id_number: input.client_id_number?.trim() || null,
      tax_id: input.tax_id?.trim() || null,
      items: cleanItems,
      tank_allocations: cleanAllocations,
      total_price_tnd: totalTnd,
      paid_amount_tnd: initialPaid,
      remaining_amount_tnd: remainingTnd,
      payment_status: resolvedStatus,
      paid_at: resolvedStatus === 'PAYE' ? new Date().toISOString() : null,
      paid_by: resolvedStatus === 'PAYE' ? input.operator : null,
      operator: input.operator,
      notes: input.notes?.trim() || null,
      created_at: new Date().toISOString(),
    };
    writeLocalVouchersFallback([createdFallback, ...prev]);
    return createdFallback;
  }

  const client = requireSupabase();

  // Preferred atomic path (Migration 016 & 017): validates stock with FOR UPDATE, creates SORTIE operation + movements + voucher
  const { data: rpcData, error: rpcErr } = await client.rpc('create_sales_voucher_with_stock', {
    p_date: normalizedDate,
    p_client_name: clientName,
    p_client_phone: input.client_phone?.trim() || null,
    p_client_id_number: input.client_id_number?.trim() || null,
    p_tax_id: input.tax_id?.trim() || null,
    p_items: cleanItems,
    p_tank_allocations: cleanAllocations.map((a) => ({
      tank_id: a.tank_id,
      party_id: a.party_id || null,
      party_name: a.party_name || null,
      quantity: a.quantity,
    })),
    p_notes: input.notes?.trim() || null,
    p_payment_status: resolvedStatus,
    p_initial_paid_amount_tnd: initialPaid,
    p_payment_mode: input.payment_mode || 'ESPECES',
    p_payment_reference: input.payment_reference?.trim() || null,
  });

  if (!rpcErr && rpcData?.voucher) {
    return normalizeSalesVoucher(rpcData.voucher);
  }

  if (rpcErr) {
    if (!isMissingTableOrRpcError(rpcErr)) {
      throw new Error(rpcErr.message || 'Erreur lors de la création du bon de vente.');
    }
  }

  let docNumber = '';
  try {
    docNumber = await getNextBonNumber('VTE', year);
  } catch (err: any) {
    if (isMissingTableOrRpcError(err) || String(err?.message || '').toLowerCase().includes('invalide')) {
      const existing = readLocalVouchersFallback();
      const seq = existing.length + 1;
      docNumber = `BON-VTE-${year}-${String(seq).padStart(4, '0')}`;
    } else {
      throw err;
    }
  }

  const id = generateEntityUuid();
  const baseRow = {
    id,
    doc_number: docNumber,
    date: normalizedDate,
    client_name: clientName,
    client_phone: input.client_phone?.trim() || null,
    client_id_number: input.client_id_number?.trim() || null,
    tax_id: input.tax_id?.trim() || null,
    items: cleanItems,
    total_price_tnd: totalTnd,
    payment_status: resolvedStatus,
    paid_at: resolvedStatus === 'PAYE' ? new Date().toISOString() : null,
    paid_by: resolvedStatus === 'PAYE' ? input.operator : null,
    operator: input.operator,
    notes: input.notes?.trim() || null,
  };

  let createdData: any = null;
  const extendedInsert = await client
    .from('sales_vouchers')
    .insert([
      {
        ...baseRow,
        paid_amount_tnd: initialPaid,
        remaining_amount_tnd: remainingTnd,
      },
    ])
    .select()
    .single();

  if (extendedInsert.error) {
    if (isMissingSalesVoucherPaymentInfraError(extendedInsert.error)) {
      const legacyStatus = resolvedStatus === 'PAYE' ? 'PAYE' : 'IMPAYE';
      const legacyInsert = await client
        .from('sales_vouchers')
        .insert([{ ...baseRow, payment_status: legacyStatus }])
        .select()
        .single();
      if (legacyInsert.error) {
        if (isMissingTableOrRpcError(legacyInsert.error)) {
          const createdFallback = normalizeSalesVoucher({
            ...baseRow,
            paid_amount_tnd: initialPaid,
            remaining_amount_tnd: remainingTnd,
            created_at: new Date().toISOString(),
          });
          const prev = readLocalVouchersFallback();
          writeLocalVouchersFallback([createdFallback, ...prev]);
          return createdFallback;
        }
        throw new Error(legacyInsert.error.message || 'Erreur création bon de vente.');
      }
      createdData = legacyInsert.data;
    } else {
      throw new Error(extendedInsert.error.message || 'Erreur création bon de vente.');
    }
  } else {
    createdData = extendedInsert.data;
  }

  if (initialPaid > 0.001) {
    const payId = generateEntityUuid();
    const paymentRow: SalesVoucherPayment = {
      id: payId,
      voucher_id: id,
      doc_number: docNumber,
      client_name: clientName,
      client_phone: input.client_phone?.trim() || null,
      amount_tnd: initialPaid,
      payment_mode: input.payment_mode || 'ESPECES',
      reference: input.payment_reference?.trim() || null,
      payment_date: normalizedDate,
      operator: input.operator,
      notes: resolvedStatus === 'PAYE' ? 'Règlement comptant à la vente' : 'Avance à la vente',
      created_at: new Date().toISOString(),
    };

    const { error: payErr } = await client.from('sales_voucher_payments').insert([
      {
        id: paymentRow.id,
        voucher_id: paymentRow.voucher_id,
        doc_number: paymentRow.doc_number,
        client_name: paymentRow.client_name,
        client_phone: paymentRow.client_phone || null,
        amount_tnd: paymentRow.amount_tnd,
        payment_mode: paymentRow.payment_mode,
        reference: paymentRow.reference || null,
        payment_date: paymentRow.payment_date,
        operator: paymentRow.operator,
        notes: paymentRow.notes || null,
      },
    ]);
    if (payErr && isMissingSalesVoucherPaymentInfraError(payErr)) {
      const prevPayments = readLocalSalesVoucherPaymentsFallback();
      writeLocalSalesVoucherPaymentsFallback([paymentRow, ...prevPayments]);
    }
  }

  return normalizeSalesVoucher({
    ...createdData,
    paid_amount_tnd: initialPaid,
    remaining_amount_tnd: remainingTnd,
    payment_status: resolvedStatus,
  });
}

export async function updateSalesVoucherRecord(
  voucherId: string,
  input: SalesVoucherCreateInput
): Promise<SalesVoucher> {
  const clientName = (input.client_name || '').trim();
  if (!clientName) {
    throw new Error('Le nom du client est obligatoire.');
  }
  const cleanItems = (input.items || [])
    .map((it) => {
      const qty = Number(it.quantity || 0);
      const unitPrice = Number(it.unit_price_tnd || 0);
      return {
        designation: String(it.designation || '').trim(),
        quantity: qty,
        unit_price_tnd: unitPrice,
        total_price_tnd: Math.round(qty * unitPrice * 1000) / 1000,
      };
    })
    .filter((it) => it.designation.length > 0 && it.quantity > 0 && it.unit_price_tnd >= 0);

  if (cleanItems.length === 0) {
    throw new Error('Ajoutez au moins une ligne de vente avec désignation et quantité > 0.');
  }

  const cleanAllocations: SalesTankAllocation[] = (input.tank_allocations || [])
    .map((a) => ({
      tank_id: String(a.tank_id || '').trim(),
      tank_code: a.tank_code ? String(a.tank_code) : undefined,
      tank_name: a.tank_name ? String(a.tank_name) : undefined,
      party_id: a.party_id ? String(a.party_id).trim() : undefined,
      party_name: a.party_name ? String(a.party_name).trim() : undefined,
      party_code: a.party_code ? String(a.party_code).trim() : undefined,
      quantity: Math.round(Number(a.quantity || 0) * 1000) / 1000,
    }))
    .filter((a) => a.tank_id.length > 0 && a.quantity > 0);

  const totalVoucherQty =
    Math.round(cleanItems.reduce((sum, item) => sum + item.quantity, 0) * 1000) / 1000;
  const totalAllocatedQty =
    Math.round(cleanAllocations.reduce((sum, alloc) => sum + alloc.quantity, 0) * 1000) / 1000;
  if (cleanAllocations.length > 0 && Math.abs(totalAllocatedQty - totalVoucherQty) > 0.001) {
    throw new Error(
      `La quantité totale allouée aux cuves (${totalAllocatedQty.toFixed(3)} L) doit être égale à la quantité du bon (${totalVoucherQty.toFixed(3)} L).`
    );
  }

  const normalizedDate = normalizeIsoDate(input.date);

  if (!(await hasActiveSupabaseSession())) {
    const existing = readLocalVouchersFallback();
    const found = existing.find((v) => v.id === voucherId);
    const totalTnd =
      Math.round(cleanItems.reduce((sum, item) => sum + item.total_price_tnd, 0) * 1000) / 1000;
    const paidTnd = found ? Number(found.paid_amount_tnd || 0) : 0;
    const remainingTnd = Math.max(0, Math.round((totalTnd - paidTnd) * 1000) / 1000);
    const updatedFallback: SalesVoucher = {
      ...(found || {
        id: voucherId,
        doc_number: `BON-VTE-${getYearFromIsoDate(normalizedDate)}-0001`,
        payment_status: 'IMPAYE',
        operator: input.operator,
        created_at: new Date().toISOString(),
      }),
      date: normalizedDate,
      client_name: clientName,
      client_phone: input.client_phone?.trim() || null,
      client_id_number: input.client_id_number?.trim() || null,
      tax_id: input.tax_id?.trim() || null,
      items: cleanItems,
      tank_allocations: cleanAllocations,
      total_price_tnd: totalTnd,
      remaining_amount_tnd: remainingTnd,
      notes: input.notes?.trim() || null,
    };
    writeLocalVouchersFallback(existing.map((v) => (v.id === voucherId ? updatedFallback : v)));
    return updatedFallback;
  }

  const client = requireSupabase();

  const { data, error } = await client.rpc('update_sales_voucher_with_stock', {
    p_voucher_id: voucherId,
    p_date: normalizedDate,
    p_client_name: clientName,
    p_client_phone: input.client_phone?.trim() || null,
    p_client_id_number: input.client_id_number?.trim() || null,
    p_tax_id: input.tax_id?.trim() || null,
    p_items: cleanItems,
    p_tank_allocations: cleanAllocations.map((a) => ({
      tank_id: a.tank_id,
      party_id: a.party_id || null,
      party_name: a.party_name || null,
      quantity: a.quantity,
    })),
    p_notes: input.notes?.trim() || null,
  });

  if (error) {
    if (isMissingTableOrRpcError(error)) {
      throw new Error(
        'La fonction serveur update_sales_voucher_with_stock est requise : veuillez exécuter la migration 016 dans Supabase SQL Editor.'
      );
    }
    throw new Error(error.message || 'Erreur lors de la modification du bon de vente.');
  }
  if (!data?.voucher) {
    throw new Error('Réponse serveur invalide lors de la modification du bon de vente.');
  }
  return normalizeSalesVoucher(data.voucher);
}

export async function cancelSalesVoucherRecord(
  voucherId: string,
  reason?: string
): Promise<SalesVoucher> {
  if (!(await hasActiveSupabaseSession())) {
    const existing = readLocalVouchersFallback();
    const found = existing.find((v) => v.id === voucherId);
    const updated: SalesVoucher = found
      ? {
          ...found,
          status: 'ANNULE',
          cancelled_at: new Date().toISOString(),
          cancel_reason: reason || null,
        }
      : {
          id: voucherId,
          doc_number: `BON-VTE-${voucherId.slice(0, 6)}`,
          date: new Date().toISOString().slice(0, 10),
          client_name: 'Client',
          items: [],
          total_price_tnd: 0,
          payment_status: 'IMPAYE',
          status: 'ANNULE',
          cancelled_at: new Date().toISOString(),
          cancel_reason: reason || null,
          operator: 'Gérant',
          created_at: new Date().toISOString(),
        };
    writeLocalVouchersFallback(existing.map((v) => (v.id === voucherId ? updated : v)));
    return updated;
  }

  const client = requireSupabase();
  const { data, error } = await client.rpc('cancel_sales_voucher_with_stock', {
    p_voucher_id: voucherId,
    p_reason: reason?.trim() || null,
  });

  if (error) {
    if (isMissingTableOrRpcError(error)) {
      const existing = readLocalVouchersFallback();
      const found = existing.find((v) => v.id === voucherId);
      if (found) {
        const updated: SalesVoucher = {
          ...found,
          status: 'ANNULE',
          cancelled_at: new Date().toISOString(),
          cancel_reason: reason || null,
        };
        writeLocalVouchersFallback(existing.map((v) => (v.id === voucherId ? updated : v)));
        return updated;
      }
    }
    throw new Error(error.message || "Erreur lors de l'annulation du bon de vente.");
  }
  return normalizeSalesVoucher(data);
}

export async function recordSalesVoucherPaymentRpc(params: {
  voucherId: string;
  amountTnd: number;
  paymentMode: SalesVoucherPaymentMode;
  reference?: string;
  paymentDate?: string;
  notes?: string;
  operator?: string;
  voucher?: SalesVoucher;
}): Promise<{ payment_id: string; payment: SalesVoucherPayment; voucher: SalesVoucher }> {
  const client = requireSupabase();
  const cleanAmount = Math.round(Number(params.amountTnd || 0) * 1000) / 1000;
  if (cleanAmount <= 0) {
    throw new Error('Le montant du règlement doit être strictement positif.');
  }
  const cleanDate = normalizeIsoDate(params.paymentDate || getLocalTodayIsoDate());

  const { data, error } = await client.rpc('record_sales_voucher_payment', {
    p_voucher_id: params.voucherId,
    p_amount_tnd: cleanAmount,
    p_payment_mode: params.paymentMode,
    p_reference: params.reference?.trim() || null,
    p_payment_date: cleanDate,
    p_notes: params.notes?.trim() || null,
  });

  if (!error && data) {
    return {
      payment_id: data.payment_id,
      payment: {
        ...data.payment,
        payment_date: normalizeIsoDate(data.payment?.payment_date || cleanDate),
        amount_tnd: Number(data.payment?.amount_tnd || cleanAmount),
      } as SalesVoucherPayment,
      voucher: normalizeSalesVoucher(data.voucher),
    };
  }

  if (error && !isMissingSalesVoucherPaymentInfraError(error)) {
    throw new Error(error.message);
  }

  // Safe fallback if migration 009 RPC/table is not yet deployed on remote DB
  let voucherRow: any = null;
  const { data: dbVoucher, error: selErr } = await client
    .from('sales_vouchers')
    .select('*')
    .eq('id', params.voucherId)
    .maybeSingle();

  if (selErr && !isMissingTableOrRpcError(selErr)) {
    throw new Error(selErr.message);
  }

  if (dbVoucher) {
    voucherRow = dbVoucher;
  } else {
    const localVouchers = readLocalVouchersFallback();
    voucherRow = localVouchers.find((v) => v.id === params.voucherId) || params.voucher;
  }

  if (!voucherRow) {
    throw new Error(error?.message || 'Bon de vente introuvable.');
  }

  const normalizedVoucher = normalizeSalesVoucher(voucherRow);
  const payId = generateEntityUuid();
  const newPayment: SalesVoucherPayment = {
    id: payId,
    voucher_id: normalizedVoucher.id,
    doc_number: normalizedVoucher.doc_number,
    client_name: normalizedVoucher.client_name,
    client_phone: normalizedVoucher.client_phone || null,
    amount_tnd: cleanAmount,
    payment_mode: params.paymentMode,
    reference: params.reference?.trim() || null,
    payment_date: cleanDate,
    operator: params.operator || normalizedVoucher.operator,
    notes: params.notes?.trim() || null,
    created_at: new Date().toISOString(),
  };

  let allPaymentsForVoucher: SalesVoucherPayment[] = [];
  const { data: existingRows, error: listErr } = await client
    .from('sales_voucher_payments')
    .select('*')
    .eq('voucher_id', normalizedVoucher.id);

  if (listErr && isMissingSalesVoucherPaymentInfraError(listErr)) {
    const local = readLocalSalesVoucherPaymentsFallback();
    const prevForVoucher = local.filter((p) => p.voucher_id === normalizedVoucher.id);
    const alreadyPaid =
      prevForVoucher.length > 0
        ? prevForVoucher.reduce((s, p) => s + Number(p.amount_tnd || 0), 0)
        : normalizedVoucher.payment_status === 'PAYE'
        ? normalizedVoucher.total_price_tnd
        : 0;
    const remaining = Math.max(
      0,
      Math.round((normalizedVoucher.total_price_tnd - alreadyPaid) * 1000) / 1000
    );
    if (cleanAmount > remaining + 0.001) {
      throw new Error(`Surpaiement interdit : reste à encaisser = ${remaining.toFixed(3)} TND.`);
    }
    writeLocalSalesVoucherPaymentsFallback([newPayment, ...local]);
    allPaymentsForVoucher = [newPayment, ...prevForVoucher];
  } else {
    if (listErr) throw new Error(listErr.message);
    const prevRows = (existingRows || []) as SalesVoucherPayment[];
    const alreadyPaid = prevRows.reduce((s, p) => s + Number(p.amount_tnd || 0), 0);
    const remaining = Math.max(
      0,
      Math.round((normalizedVoucher.total_price_tnd - alreadyPaid) * 1000) / 1000
    );
    if (cleanAmount > remaining + 0.001) {
      throw new Error(`Surpaiement interdit : reste à encaisser = ${remaining.toFixed(3)} TND.`);
    }
    const { error: insErr } = await client.from('sales_voucher_payments').insert([
      {
        id: newPayment.id,
        voucher_id: newPayment.voucher_id,
        doc_number: newPayment.doc_number,
        client_name: newPayment.client_name,
        client_phone: newPayment.client_phone || null,
        amount_tnd: newPayment.amount_tnd,
        payment_mode: newPayment.payment_mode,
        reference: newPayment.reference || null,
        payment_date: newPayment.payment_date,
        operator: newPayment.operator,
        notes: newPayment.notes || null,
      },
    ]);
    if (insErr) throw new Error(insErr.message);
    allPaymentsForVoucher = [newPayment, ...prevRows];
  }

  const newPaid =
    Math.round(
      allPaymentsForVoucher.reduce((s, p) => s + Number(p.amount_tnd || 0), 0) * 1000
    ) / 1000;
  const newRem = Math.max(
    0,
    Math.round((normalizedVoucher.total_price_tnd - newPaid) * 1000) / 1000
  );
  const newStatus: PaymentStatus =
    newRem <= 0.001 ? 'PAYE' : newPaid > 0.001 ? 'PARTIEL' : 'IMPAYE';

  if (dbVoucher) {
    const { data: updData, error: updErr } = await client
      .from('sales_vouchers')
      .update({
        paid_amount_tnd: newPaid,
        remaining_amount_tnd: newRem,
        payment_status: newStatus,
        paid_at: newStatus === 'PAYE' ? new Date().toISOString() : dbVoucher.paid_at || null,
        paid_by: newStatus === 'PAYE' ? params.operator || dbVoucher.paid_by || null : dbVoucher.paid_by || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', normalizedVoucher.id)
      .select()
      .single();

    if (updErr && isMissingSalesVoucherPaymentInfraError(updErr)) {
      if (newStatus === 'PAYE') {
        await client
          .from('sales_vouchers')
          .update({
            payment_status: 'PAYE',
            paid_at: new Date().toISOString(),
            paid_by: params.operator || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', normalizedVoucher.id);
      }
      return {
        payment_id: payId,
        payment: newPayment,
        voucher: normalizeSalesVoucher({
          ...normalizedVoucher,
          paid_amount_tnd: newPaid,
          remaining_amount_tnd: newRem,
          payment_status: newStatus,
          paid_at: newStatus === 'PAYE' ? new Date().toISOString() : normalizedVoucher.paid_at,
          paid_by: newStatus === 'PAYE' ? params.operator || normalizedVoucher.paid_by : normalizedVoucher.paid_by,
        }),
      };
    }

    if (updErr || !updData) {
      throw new Error(updErr?.message || 'Erreur mise à jour bon de vente.');
    }
    return {
      payment_id: payId,
      payment: newPayment,
      voucher: normalizeSalesVoucher(updData),
    };
  }

  // Local fallback voucher list update
  const updatedLocalVoucher = normalizeSalesVoucher({
    ...normalizedVoucher,
    paid_amount_tnd: newPaid,
    remaining_amount_tnd: newRem,
    payment_status: newStatus,
    paid_at: newStatus === 'PAYE' ? new Date().toISOString() : normalizedVoucher.paid_at,
    paid_by: newStatus === 'PAYE' ? params.operator || normalizedVoucher.paid_by : normalizedVoucher.paid_by,
    updated_at: new Date().toISOString(),
  });
  const localVouchers = readLocalVouchersFallback();
  if (localVouchers.some((v) => v.id === normalizedVoucher.id)) {
    writeLocalVouchersFallback(
      localVouchers.map((v) => (v.id === normalizedVoucher.id ? updatedLocalVoucher : v))
    );
  }
  return {
    payment_id: payId,
    payment: newPayment,
    voucher: updatedLocalVoucher,
  };
}

export async function markSalesVoucherPaidRpc(
  voucherId: string,
  paidByOperator: string
): Promise<SalesVoucher> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('mark_sales_voucher_paid', {
    p_voucher_id: voucherId,
  });

  if (!error && data) {
    return normalizeSalesVoucher(data);
  }

  if (isMissingTableOrRpcError(error) || isMissingSalesVoucherPaymentInfraError(error)) {
    const { data: existingRow, error: selErr } = await client
      .from('sales_vouchers')
      .select('*')
      .eq('id', voucherId)
      .maybeSingle();

    if (selErr && isMissingTableOrRpcError(selErr)) {
      const local = readLocalVouchersFallback();
      const target = local.find((v) => v.id === voucherId);
      if (!target) throw new Error('Bon de vente introuvable.');
      if (target.payment_status === 'PAYE') {
        throw new Error(`Ce bon de vente (${target.doc_number}) est déjà marqué comme payé.`);
      }
      const res = await recordSalesVoucherPaymentRpc({
        voucherId,
        amountTnd: Number(target.remaining_amount_tnd ?? target.total_price_tnd ?? 0),
        paymentMode: 'ESPECES',
        operator: paidByOperator,
        notes: 'Solde intégral du bon',
        voucher: target,
      });
      return res.voucher;
    }

    if (existingRow) {
      if (existingRow.payment_status === 'PAYE') {
        throw new Error(`Ce bon de vente (${existingRow.doc_number}) est déjà marqué comme payé.`);
      }
      const norm = normalizeSalesVoucher(existingRow);
      const rem = Math.max(0, Number(norm.remaining_amount_tnd ?? norm.total_price_tnd ?? 0));
      if (rem > 0.001) {
        const res = await recordSalesVoucherPaymentRpc({
          voucherId,
          amountTnd: rem,
          paymentMode: 'ESPECES',
          operator: paidByOperator,
          notes: 'Solde intégral du bon',
          voucher: norm,
        });
        return res.voucher;
      }
      const { data: updData, error: updErr } = await client
        .from('sales_vouchers')
        .update({
          payment_status: 'PAYE',
          paid_at: new Date().toISOString(),
          paid_by: paidByOperator,
          updated_at: new Date().toISOString(),
        })
        .eq('id', voucherId)
        .neq('payment_status', 'PAYE')
        .select()
        .single();
      if (updErr || !updData) {
        throw new Error(updErr?.message || 'Ce bon de vente est déjà payé.');
      }
      return normalizeSalesVoucher(updData);
    }
  }

  throw new Error(error?.message || 'Erreur lors du marquage du bon de vente comme payé.');
}
