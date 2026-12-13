import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const MAX_BODY_BYTES = 256 * 1024;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type TenantRole = 'OWNER' | 'ADMIN' | 'OPERATOR' | 'CASHIER' | 'CUSTOM';

type ModuleKey =
  | 'RECEPTIONS'
  | 'PRODUCTION'
  | 'BON_VENTE'
  | 'GRIGNONS'
  | 'PURCHASES'
  | 'CUVES'
  | 'FINANCES'
  | 'CUSTOMER_HISTORY'
  | 'CLIENTS'
  | 'PERSONNEL'
  | 'SETTINGS';

const MODULE_ACTIONS: Record<ModuleKey, string[]> = {
  RECEPTIONS: ['view', 'create', 'edit', 'delete', 'pay', 'export'],
  PRODUCTION: ['view', 'create', 'edit', 'confirm', 'export'],
  BON_VENTE: ['view', 'create', 'edit', 'pay', 'export'],
  GRIGNONS: ['view', 'create', 'edit', 'pay', 'export'],
  PURCHASES: ['view', 'create', 'edit', 'pay', 'export'],
  CUVES: ['view', 'create', 'edit', 'cancel', 'export'],
  FINANCES: ['view', 'create', 'edit', 'export'],
  CUSTOMER_HISTORY: ['view', 'edit', 'export'],
  CLIENTS: ['view', 'create', 'edit', 'export'],
  PERSONNEL: ['view', 'create', 'edit', 'pay', 'export'],
  SETTINGS: ['view', 'edit', 'admin'],
};

const ADMIN_FULL_PERMISSIONS: Record<string, Record<string, boolean>> = {
  RECEPTIONS: { view: true, create: true, edit: true, delete: true, pay: true, export: true },
  PRODUCTION: { view: true, create: true, edit: true, confirm: true, export: true },
  BON_VENTE: { view: true, create: true, edit: true, pay: true, export: true },
  GRIGNONS: { view: true, create: true, edit: true, pay: true, export: true },
  PURCHASES: { view: true, create: true, edit: true, pay: true, export: true },
  CUVES: { view: true, create: true, edit: true, cancel: true, export: true },
  FINANCES: { view: true, create: true, edit: true, export: true },
  CUSTOMER_HISTORY: { view: true, edit: true, export: true },
  CLIENTS: { view: true, create: true, edit: true, export: true },
  PERSONNEL: { view: true, create: true, edit: true, pay: true, export: true },
  SETTINGS: { view: true, edit: true, admin: true },
};

const DEFAULT_OPERATOR_PERMISSIONS: Record<string, Record<string, boolean>> = {
  RECEPTIONS: { view: true, create: true, edit: false, pay: true, export: true },
  PRODUCTION: { view: true, create: true, edit: false, confirm: false, export: true },
  BON_VENTE: { view: true, create: true, edit: false, pay: true, export: true },
  GRIGNONS: { view: true, create: true, edit: false, pay: true, export: true },
  PURCHASES: { view: true, create: true, edit: false, pay: false, export: true },
  CUVES: { view: true, create: true, edit: false, cancel: false, export: true },
  FINANCES: { view: false, create: false, edit: false, export: false },
  CUSTOMER_HISTORY: { view: true, edit: true, export: true },
  CLIENTS: { view: true, create: true, edit: false, export: true },
  PERSONNEL: { view: false, create: false, edit: false, pay: false, export: false },
  SETTINGS: { view: false, edit: false, admin: false },
};

const DEFAULT_CASHIER_PERMISSIONS: Record<string, Record<string, boolean>> = {
  RECEPTIONS: { view: true, create: false, edit: false, pay: true, export: true },
  PRODUCTION: { view: true, create: false, edit: false, confirm: false, export: false },
  BON_VENTE: { view: true, create: false, edit: false, pay: true, export: true },
  GRIGNONS: { view: true, create: false, edit: false, pay: true, export: true },
  PURCHASES: { view: true, create: false, edit: false, pay: true, export: true },
  CUVES: { view: true, create: false, edit: false, cancel: false, export: false },
  FINANCES: { view: true, create: true, edit: false, export: true },
  CUSTOMER_HISTORY: { view: true, edit: false, export: true },
  CLIENTS: { view: true, create: false, edit: false, export: true },
  PERSONNEL: { view: false, create: false, edit: false, pay: false, export: false },
  SETTINGS: { view: false, edit: false, admin: false },
};

function sendJson(res: any, statusCode: number, payload: Record<string, any>) {
  if (typeof res?.setHeader === 'function') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  if (typeof res?.status === 'function' && typeof res?.json === 'function') {
    return res.status(statusCode).json(payload);
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: any): Promise<Record<string, any>> {
  const rawBody = req?.body;
  if (rawBody !== undefined && rawBody !== null) {
    if (typeof rawBody === 'string') {
      if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
        const err = new Error('PAYLOAD_TOO_LARGE');
        (err as any).statusCode = 413;
        throw err;
      }
      return rawBody.trim() ? JSON.parse(rawBody) : {};
    }
    if (rawBody instanceof Uint8Array) {
      if (rawBody.byteLength > MAX_BODY_BYTES) {
        const err = new Error('PAYLOAD_TOO_LARGE');
        (err as any).statusCode = 413;
        throw err;
      }
      const decoded = new TextDecoder().decode(rawBody);
      return decoded.trim() ? JSON.parse(decoded) : {};
    }
    if (typeof rawBody === 'object') {
      return rawBody;
    }
    return {};
  }

  if (req && typeof req[Symbol.asyncIterator] === 'function') {
    const chunks: Uint8Array[] = [];
    let totalLen = 0;
    for await (const chunk of req) {
      const buf =
        typeof chunk === 'string'
          ? new TextEncoder().encode(chunk)
          : chunk instanceof Uint8Array
            ? chunk
            : null;
      if (!buf) continue;
      totalLen += buf.byteLength;
      if (totalLen > MAX_BODY_BYTES) {
        const err = new Error('PAYLOAD_TOO_LARGE');
        (err as any).statusCode = 413;
        throw err;
      }
      chunks.push(buf);
    }
    if (totalLen === 0) return {};
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    const text = new TextDecoder().decode(merged).trim();
    return text ? JSON.parse(text) : {};
  }

  return {};
}

function normalizeTenantRole(
  rawTenantRole: any,
  legacyRole: 'admin' | 'operateur'
): TenantRole {
  const upper = String(rawTenantRole || '').trim().toUpperCase();
  if (upper === 'OWNER') return 'OWNER';
  if (upper === 'ADMIN' || upper === 'TENANT_ADMIN') return 'ADMIN';
  if (upper === 'CASHIER') return 'CASHIER';
  if (upper === 'CUSTOM') return 'CUSTOM';
  if (upper === 'OPERATOR') return 'OPERATOR';
  return legacyRole === 'admin' ? 'ADMIN' : 'OPERATOR';
}

function normalizePermissionsMatrix(
  role: 'admin' | 'operateur',
  tenantRole: TenantRole,
  rawPermissions?: Record<string, any> | null
): Record<string, Record<string, boolean>> {
  if (role === 'admin' || tenantRole === 'OWNER' || tenantRole === 'ADMIN') {
    return JSON.parse(JSON.stringify(ADMIN_FULL_PERMISSIONS));
  }

  const fallbackMatrix =
    tenantRole === 'CASHIER' ? DEFAULT_CASHIER_PERMISSIONS : DEFAULT_OPERATOR_PERMISSIONS;

  const source =
    rawPermissions && typeof rawPermissions === 'object' && !Array.isArray(rawPermissions)
      ? rawPermissions
      : fallbackMatrix;

  const normalized: Record<string, Record<string, boolean>> = {};
  (Object.keys(MODULE_ACTIONS) as ModuleKey[]).forEach((modKey) => {
    const allowedActions = MODULE_ACTIONS[modKey];
    const modInput =
      source[modKey] && typeof source[modKey] === 'object' ? source[modKey] : {};

    const entry: Record<string, boolean> = {};
    let anyNonViewEnabled = false;
    for (const act of allowedActions) {
      const val = Boolean(modInput[act]);
      entry[act] = val;
      if (act !== 'view' && val) {
        anyNonViewEnabled = true;
      }
    }
    if (anyNonViewEnabled) {
      entry.view = true;
    }
    if (!entry.view) {
      for (const act of allowedActions) {
        entry[act] = false;
      }
    }
    normalized[modKey] = entry;
  });

  return normalized;
}

function normalizeUsername(raw: string, email: string): string {
  const base = (raw || email.split('@')[0] || 'utilisateur')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '');
  return base || `user_${Date.now()}`;
}

function getServerSupabaseAdmin(): {
  client: any | null;
  missingVars: string[];
} {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/rest\/v1\/?$/, '');
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ''
  ).trim();

  const missingVars: string[] = [];
  if (!url) missingVars.push('SUPABASE_URL');
  if (!serviceKey) missingVars.push('SUPABASE_SERVICE_ROLE_KEY');

  if (missingVars.length > 0) {
    return { client: null, missingVars };
  }

  return {
    client: createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
    missingVars: [],
  };
}

async function isTenantActiveOnServer(adminClient: any, tenantId: string): Promise<boolean> {
  if (!UUID_RE.test(tenantId)) return false;

  const { data: tenant, error: tErr } = await adminClient
    .from('tenants')
    .select('id, status, is_active, deleted_at')
    .eq('id', tenantId)
    .maybeSingle();

  if (tErr || !tenant) return false;
  if (tenant.deleted_at || tenant.is_active === false) return false;
  if (!['ACTIVE', 'TRIAL'].includes(String(tenant.status || '').toUpperCase())) return false;

  const { data: sub, error: sErr } = await adminClient
    .from('tenant_subscriptions')
    .select('status, trial_ends_at, current_period_end, grace_period_days')
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (sErr || !sub) return false;
  if (!['TRIALING', 'ACTIVE', 'PAST_DUE'].includes(String(sub.status || '').toUpperCase())) {
    return false;
  }

  const graceMs = Math.max(0, Number(sub.grace_period_days || 0)) * 86400 * 1000;
  const nowMs = Date.now();
  if (String(tenant.status).toUpperCase() === 'TRIAL' && sub.trial_ends_at) {
    const trialEnd = new Date(sub.trial_ends_at).getTime();
    if (!Number.isNaN(trialEnd) && trialEnd + graceMs < nowMs) return false;
  }
  if (sub.current_period_end) {
    const periodEnd = new Date(sub.current_period_end).getTime();
    if (!Number.isNaN(periodEnd) && periodEnd + graceMs < nowMs) return false;
  }
  return true;
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function isProfileSoftDeleted(profile: any): boolean {
  return Boolean(profile?.is_deleted) || Boolean(profile?.deleted_at);
}

type AuthUserLookup =
  | { state: 'ALIVE'; user: any }
  | { state: 'DELETED'; user: any | null }
  | { state: 'UNKNOWN'; errorMessage: string };

function isNotFoundAuthError(error: any): boolean {
  if (!error) return false;
  const status = Number(error?.status || 0);
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || '').toLowerCase();
  return (
    status === 404 ||
    code === 'user_not_found' ||
    msg.includes('user not found') ||
    msg.includes('not found') ||
    msg.includes('does not exist')
  );
}

async function getAuthUserStatus(adminClient: any, authUserId: string): Promise<AuthUserLookup> {
  try {
    const { data, error } = await adminClient.auth.admin.getUserById(authUserId);
    if (error) {
      if (isNotFoundAuthError(error)) {
        return { state: 'DELETED', user: null };
      }
      return { state: 'UNKNOWN', errorMessage: String(error.message || 'Auth lookup error') };
    }
    const user = data?.user || null;
    if (!user || user.deleted_at) {
      return { state: 'DELETED', user };
    }
    return { state: 'ALIVE', user };
  } catch (err: any) {
    return { state: 'UNKNOWN', errorMessage: String(err?.message || 'Auth lookup error') };
  }
}

type AuthUsersSnapshot = {
  activeById: Map<string, any>;
  deletedById: Map<string, any>;
  activeByEmail: Map<string, any>;
  deletedByEmail: Map<string, any>;
};

async function listAllAuthUsersState(adminClient: any): Promise<AuthUsersSnapshot | null> {
  const activeById = new Map<string, any>();
  const deletedById = new Map<string, any>();
  const activeByEmail = new Map<string, any>();
  const deletedByEmail = new Map<string, any>();
  const perPage = 200;

  try {
    for (let page = 1; page <= 50; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error || !Array.isArray(data?.users)) {
        return null;
      }
      for (const u of data.users) {
        if (!u?.id) continue;
        const normEmail = String(u.email || '').trim().toLowerCase();
        if (u.deleted_at) {
          deletedById.set(String(u.id), u);
          if (normEmail) deletedByEmail.set(normEmail, u);
        } else {
          activeById.set(String(u.id), u);
          if (normEmail) activeByEmail.set(normEmail, u);
        }
      }
      if (data.users.length < perPage) {
        return { activeById, deletedById, activeByEmail, deletedByEmail };
      }
    }
    // More than 10,000 auth users: skip exhaustive orphan sweep to avoid false positives
    return null;
  } catch {
    return null;
  }
}

async function resolveAuthUserStatus(
  adminClient: any,
  authUserId: string,
  snapshotCache?: { loaded: boolean; snapshot: AuthUsersSnapshot | null }
): Promise<AuthUserLookup> {
  const direct = await getAuthUserStatus(adminClient, authUserId);
  if (direct.state !== 'UNKNOWN') {
    return direct;
  }

  let snapshot = snapshotCache?.loaded ? snapshotCache.snapshot : undefined;
  if (snapshot === undefined) {
    snapshot = await listAllAuthUsersState(adminClient);
    if (snapshotCache) {
      snapshotCache.loaded = true;
      snapshotCache.snapshot = snapshot;
    }
  }

  if (snapshot) {
    if (snapshot.activeById.has(authUserId)) {
      return { state: 'ALIVE', user: snapshot.activeById.get(authUserId) };
    }
    return { state: 'DELETED', user: snapshot.deletedById.get(authUserId) || null };
  }

  return direct;
}

async function findAuthUserByEmail(adminClient: any, email: string): Promise<any | null> {
  let page = 1;
  const perPage = 200;
  const target = email.trim().toLowerCase();

  while (page <= 50) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
    if (error || !data?.users?.length) return null;
    const match = data.users.find(
      (u: any) => String(u.email || '').trim().toLowerCase() === target
    );
    if (match) return match;
    if (data.users.length < perPage) return null;
    page += 1;
  }
  return null;
}

async function hardDeleteAuthUser(
  adminClient: any,
  authUserId: string
): Promise<{ ok: boolean; errorMessage?: string }> {
  try {
    const { error } = await adminClient.auth.admin.deleteUser(authUserId, false);
    if (!error || isNotFoundAuthError(error)) {
      return { ok: true };
    }
    return { ok: false, errorMessage: String(error.message || 'Erreur suppression compte Auth.') };
  } catch (err: any) {
    return { ok: false, errorMessage: String(err?.message || 'Erreur suppression compte Auth.') };
  }
}

async function purgeStaleProfileAndMembership(
  adminClient: any,
  profile: { id: string; auth_user_id?: string | null },
  shouldHardDeleteAuth: boolean
): Promise<{ ok: boolean; errorMessage?: string }> {
  try {
    if (profile.auth_user_id) {
      await adminClient
        .from('tenant_memberships')
        .delete()
        .eq('auth_user_id', profile.auth_user_id);
    }
    const { error: memErr } = await adminClient
      .from('tenant_memberships')
      .delete()
      .eq('profile_id', String(profile.id));
    if (memErr) {
      return { ok: false, errorMessage: String(memErr.message || 'Erreur nettoyage adhésion.') };
    }

    const { error: profErr } = await adminClient
      .from('profiles')
      .delete()
      .eq('id', String(profile.id));
    if (profErr) {
      return { ok: false, errorMessage: String(profErr.message || 'Erreur suppression profil orphelin.') };
    }

    if (shouldHardDeleteAuth && profile.auth_user_id) {
      await hardDeleteAuthUser(adminClient, profile.auth_user_id);
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, errorMessage: String(err?.message || 'Erreur nettoyage profil orphelin.') };
  }
}

async function rollbackAuthUserCreation(adminClient: any, authUserId: string): Promise<void> {
  try {
    const res = await hardDeleteAuthUser(adminClient, authUserId);
    if (!res.ok) {
      await hardDeleteAuthUser(adminClient, authUserId);
    }
  } catch (err) {
    console.error('Rollback auth user failed:', authUserId, err);
  }
}

async function writeAdminAuditLog(
  adminClient: any,
  params: {
    userId: string | null;
    userName: string;
    action: string;
    module: string;
    recordId: string;
    details: string;
    tenantId: string;
  }
): Promise<void> {
  try {
    const { error: rpcErr } = await adminClient.rpc('log_audit_event', {
      p_action: params.action,
      p_module: params.module,
      p_record_id: params.recordId,
      p_details: params.details,
      p_user_name: params.userName,
      p_tenant_id: params.tenantId,
    });
    if (!rpcErr) return;

    const baseRow: Record<string, any> = {
      id: randomUUID(),
      user_name: params.userName,
      action: params.action,
      module: params.module,
      record_id: params.recordId,
      tenant_id: params.tenantId,
    };
    if (params.userId) baseRow.user_id = params.userId;

    const { error: insErr } = await adminClient
      .from('audit_logs')
      .insert([{ ...baseRow, details: params.details }]);
    if (insErr && /jsonb|json/i.test(insErr.message || '')) {
      await adminClient
        .from('audit_logs')
        .insert([{ ...baseRow, details: { message: params.details } }]);
    }
  } catch {
    // Never fail user creation/update if audit log write is unavailable
  }
}

async function verifyAdminCaller(
  req: any,
  adminClient: any
): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  callerProfile?: any;
  callerTenantId?: string | null;
  callerTenantRole?: string;
  isPlatformAdmin?: boolean;
}> {
  const authHeader = String(req?.headers?.authorization || req?.headers?.Authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return { ok: false, status: 401, error: 'Jeton d’authentification manquant.' };
  }

  const { data: userData, error: userErr } = await adminClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    return {
      ok: false,
      status: 401,
      error: 'Session invalide ou expirée.',
    };
  }

  const authUid = userData.user.id;

  // 1. Check authoritative platform_admins table first (Super Admin Dashboard support)
  const { data: paRow } = await adminClient
    .from('platform_admins')
    .select('*')
    .eq('auth_user_id', authUid)
    .eq('is_active', true)
    .maybeSingle();

  const { data: rows, error: profErr } = await adminClient
    .from('profiles')
    .select('*')
    .eq('auth_user_id', authUid)
    .limit(1);

  if (profErr) {
    console.error('Admin caller profile lookup error:', profErr.message);
    return {
      ok: false,
      status: 500,
      error: 'Erreur lecture profil administrateur.',
    };
  }

  const profile = Array.isArray(rows) ? rows[0] : null;

  if (paRow) {
    return {
      ok: true,
      status: 200,
      callerProfile: profile || {
        id: paRow.id,
        display_name: paRow.display_name || paRow.email,
        auth_user_id: authUid,
      },
      callerTenantId: profile?.tenant_id || null,
      callerTenantRole: paRow.role || 'SUPER_ADMIN',
      isPlatformAdmin: true,
    };
  }

  if (!profile || !profile.is_active || !profile.tenant_id || !UUID_RE.test(profile.tenant_id)) {
    return { ok: false, status: 403, error: 'Profil utilisateur ou organisation inactif.' };
  }

  const { data: memRow, error: memErr } = await adminClient
    .from('tenant_memberships')
    .select('*')
    .eq('auth_user_id', authUid)
    .eq('tenant_id', profile.tenant_id)
    .maybeSingle();

  if (memErr) {
    console.error('Tenant membership lookup error:', memErr.message);
    return { ok: false, status: 500, error: 'Erreur vérification adhésion tenant.' };
  }

  const memRole = String(memRow?.role || '').toUpperCase();
  const hasAdminMembership =
    Boolean(memRow) &&
    memRow.is_active !== false &&
    ['OWNER', 'TENANT_ADMIN', 'ADMIN'].includes(memRole);

  if (String(profile.role || '').toLowerCase() !== 'admin' || !hasAdminMembership) {
    return { ok: false, status: 403, error: 'Accès réservé aux administrateurs du tenant.' };
  }

  const tenantActive = await isTenantActiveOnServer(adminClient, profile.tenant_id);
  if (!tenantActive) {
    return {
      ok: false,
      status: 403,
      error: 'Organisation suspendue, archivée ou abonnement expiré.',
    };
  }

  return {
    ok: true,
    status: 200,
    callerProfile: profile,
    callerTenantId: profile.tenant_id,
    callerTenantRole: memRole === 'TENANT_ADMIN' ? 'ADMIN' : memRole,
    isPlatformAdmin: false,
  };
}

function formatSchemaError(err: any, fallbackContext: string): string {
  const msg = String(err?.message || fallbackContext);
  console.error('Supabase admin users error:', msg);
  if (err?.code === '42703' || msg.toLowerCase().includes('does not exist')) {
    return 'Schéma base de données incomplet. Vérifiez que la migration 014 a été exécutée.';
  }
  return fallbackContext;
}

export default async function handler(req: any, res: any) {
  if (req?.method === 'OPTIONS') {
    if (typeof res?.setHeader === 'function') {
      res.setHeader('Allow', 'GET, POST, PATCH, DELETE, OPTIONS');
    }
    res.statusCode = 204;
    return res.end();
  }

  try {
    const { client: adminClient, missingVars } = getServerSupabaseAdmin();
    if (!adminClient) {
      console.error('Missing admin Supabase configuration:', missingVars.join(', '));
      return sendJson(res, 503, {
        success: false,
        error: `Configuration serveur administrateur manquante (${missingVars.join(', ')}).`,
        missing_vars: missingVars,
      });
    }

    const authCheck = await verifyAdminCaller(req, adminClient);
    if (!authCheck.ok) {
      return sendJson(res, authCheck.status, { success: false, error: authCheck.error });
    }

    const callerTenantId = authCheck.callerTenantId || null;
    const isPlatformAdmin = Boolean(authCheck.isPlatformAdmin);
    const callerIsOwner =
      isPlatformAdmin || String(authCheck.callerTenantRole || '').toUpperCase() === 'OWNER';

    if (req.method === 'GET') {
      let query = adminClient.from('profiles').select('*').order('created_at', { ascending: true });
      const requestedTenant =
        typeof req?.query?.tenant_id === 'string' ? req.query.tenant_id.trim() : '';

      if (!isPlatformAdmin) {
        if (!callerTenantId) {
          return sendJson(res, 403, { success: false, error: 'Tenant appelant introuvable.' });
        }
        query = query.eq('tenant_id', callerTenantId);
      } else if (requestedTenant) {
        if (!UUID_RE.test(requestedTenant)) {
          return sendJson(res, 400, {
            success: false,
            error: 'Identifiant organisation (tenant_id UUID) invalide.',
          });
        }
        query = query.eq('tenant_id', requestedTenant);
      }

      const { data, error } = await query;

      if (error) {
        return sendJson(res, 500, {
          success: false,
          error: formatSchemaError(error, 'Erreur lecture table profiles.'),
        });
      }

      let profileRows: any[] = data || [];

      // Synchronize public.profiles with live auth.users so users deleted from Supabase Auth disappear cleanly
      const authState = await listAllAuthUsersState(adminClient);
      if (authState) {
        const aliveRows: any[] = [];
        for (const p of profileRows) {
          const uid = typeof p?.auth_user_id === 'string' ? p.auth_user_id.trim() : '';
          const pEmail = String(p?.email || '').trim().toLowerCase();

          if (!p?.is_super_admin && isProfileSoftDeleted(p)) {
            const purgeRes = await purgeStaleProfileAndMembership(adminClient, p, Boolean(uid));
            if (purgeRes.ok) continue;
          } else if (uid && !p?.is_super_admin && !authState.activeById.has(uid)) {
            const purgeRes = await purgeStaleProfileAndMembership(
              adminClient,
              p,
              authState.deletedById.has(uid)
            );
            if (purgeRes.ok) {
              continue;
            }
          } else if (!uid && !p?.is_super_admin && (!pEmail || !authState.activeByEmail.has(pEmail))) {
            const purgeRes = await purgeStaleProfileAndMembership(
              adminClient,
              p,
              false
            );
            if (purgeRes.ok) {
              continue;
            }
          } else if (uid && authState.activeById.has(uid)) {
            const liveAuthUser = authState.activeById.get(uid);
            const liveEmail = String(liveAuthUser?.email || '').trim().toLowerCase();
            if (liveEmail && liveEmail !== pEmail) {
              await adminClient
                .from('profiles')
                .update({ email: liveEmail, updated_at: new Date().toISOString() })
                .eq('id', String(p.id));
              p.email = liveEmail;
            }
          }
          aliveRows.push(p);
        }
        profileRows = aliveRows;
      }

      const authIds = profileRows
        .map((u: any) => u.auth_user_id)
        .filter((uid: any) => typeof uid === 'string' && UUID_RE.test(uid));

      const membershipsByAuthId = new Map<string, any>();
      if (authIds.length > 0) {
        const { data: memRows } = await adminClient
          .from('tenant_memberships')
          .select('auth_user_id, tenant_id, role, is_primary_owner, is_active')
          .in('auth_user_id', authIds);
        for (const m of memRows || []) {
          membershipsByAuthId.set(m.auth_user_id, m);
        }
      }

      const normalizedUsers = profileRows.map((u: any) => {
        const mem = u.auth_user_id ? membershipsByAuthId.get(u.auth_user_id) : null;
        const legacyRole: 'admin' | 'operateur' =
          String(u.role || '').toLowerCase() === 'admin' ? 'admin' : 'operateur';
        const resolvedTenantRole = normalizeTenantRole(
          mem?.role || u.tenant_role,
          legacyRole
        );

        return {
          id: u.id,
          auth_user_id: u.auth_user_id ?? null,
          email: u.email ?? null,
          username: u.username,
          display_name: u.display_name,
          role: legacyRole,
          tenant_role: resolvedTenantRole,
          is_primary_owner: Boolean(mem?.is_primary_owner),
          phone: u.phone ?? null,
          tenant_id: u.tenant_id || callerTenantId,
          is_active: u.is_active !== false,
          permissions: u.permissions ?? {},
          created_at: u.created_at,
          updated_at: u.updated_at,
        };
      });

      return sendJson(res, 200, { success: true, users: normalizedUsers });
    }

    if (req.method === 'POST') {
      let body: Record<string, any>;
      try {
        body = await readJsonBody(req);
      } catch (parseErr: any) {
        if (parseErr?.statusCode === 413) {
          return sendJson(res, 413, { success: false, error: 'Requête trop volumineuse.' });
        }
        return sendJson(res, 400, { success: false, error: 'Corps de requête JSON invalide.' });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendJson(res, 400, { success: false, error: 'Corps de requête JSON invalide.' });
      }

      const requestedBodyTenant =
        body.tenant_id !== undefined && body.tenant_id !== null
          ? String(body.tenant_id).trim()
          : '';

      if (requestedBodyTenant && !UUID_RE.test(requestedBodyTenant)) {
        return sendJson(res, 400, {
          success: false,
          error: 'Identifiant organisation (tenant_id UUID) invalide.',
        });
      }
      if (requestedBodyTenant && !isPlatformAdmin && requestedBodyTenant !== callerTenantId) {
        return sendJson(res, 403, {
          success: false,
          error: 'Accès multi-tenant refusé : création hors de votre organisation interdite.',
        });
      }

      const targetTenantId =
        isPlatformAdmin && requestedBodyTenant ? requestedBodyTenant : callerTenantId;
      if (!targetTenantId || !UUID_RE.test(targetTenantId)) {
        return sendJson(res, 400, {
          success: false,
          error: 'Identifiant organisation (tenant_id) requis.',
        });
      }

      const targetTenantActive = await isTenantActiveOnServer(adminClient, targetTenantId);
      if (!targetTenantActive && !isPlatformAdmin) {
        return sendJson(res, 403, {
          success: false,
          error: 'Organisation inactive ou abonnement expiré.',
        });
      }

      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const displayName = String(body.display_name || '').trim();
      const username = normalizeUsername(String(body.username || ''), email);
      const requestedRoleInput: 'admin' | 'operateur' =
        String(body.role || 'operateur').toLowerCase() === 'admin' ? 'admin' : 'operateur';
      const targetTenantRole = normalizeTenantRole(body.tenant_role, requestedRoleInput);
      const role: 'admin' | 'operateur' =
        targetTenantRole === 'OWNER' || targetTenantRole === 'ADMIN' ? 'admin' : 'operateur';
      const phone = body.phone ? String(body.phone).trim().slice(0, 40) : null;
      const isActive = body.is_active !== false;
      const permissions = normalizePermissionsMatrix(role, targetTenantRole, body.permissions);

      if (!callerIsOwner && (targetTenantRole === 'OWNER' || targetTenantRole === 'ADMIN')) {
        return sendJson(res, 403, {
          success: false,
          error: 'Seul le propriétaire (OWNER) peut créer un compte OWNER ou ADMIN.',
        });
      }

      if (!email || email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { success: false, error: 'Adresse email valide requise.' });
      }
      if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        return sendJson(res, 400, {
          success: false,
          error: `Le mot de passe doit contenir entre ${MIN_PASSWORD_LENGTH} et ${MAX_PASSWORD_LENGTH} caractères.`,
        });
      }
      if (!displayName || displayName.length < 2 || displayName.length > 120) {
        return sendJson(res, 400, {
          success: false,
          error: 'Le nom affiché est obligatoire (2 à 120 caractères).',
        });
      }
      if (!username || username.length > 64) {
        return sendJson(res, 400, {
          success: false,
          error: 'L’identifiant (username) est obligatoire.',
        });
      }

      // Pre-check existing profiles BEFORE touching Supabase Auth, and auto-purge stale orphans whose Auth account was deleted
      const { data: rawEmailMatches, error: emailCheckErr } = await adminClient
        .from('profiles')
        .select('*')
        .ilike('email', escapeIlikePattern(email))
        .limit(25);

      if (emailCheckErr) {
        return sendJson(res, 500, {
          success: false,
          error: formatSchemaError(emailCheckErr, 'Erreur vérification email dans public.profiles.'),
        });
      }

      const emailMatches = (rawEmailMatches || []).filter(
        (m: any) => String(m?.email || '').trim().toLowerCase() === email
      );
      const authSnapshotCache: { loaded: boolean; snapshot: AuthUsersSnapshot | null } = {
        loaded: false,
        snapshot: null,
      };

      for (const existingMatch of emailMatches) {
        if (isProfileSoftDeleted(existingMatch)) {
          const purgeRes = await purgeStaleProfileAndMembership(
            adminClient,
            existingMatch,
            Boolean(existingMatch.auth_user_id)
          );
          if (!purgeRes.ok) {
            return sendJson(res, 409, {
              success: false,
              error: purgeRes.errorMessage || 'Un profil supprimé bloque cette adresse email.',
            });
          }
          continue;
        }

        if (existingMatch.auth_user_id) {
          const authStatus = await resolveAuthUserStatus(
            adminClient,
            existingMatch.auth_user_id,
            authSnapshotCache
          );
          if (authStatus.state === 'UNKNOWN') {
            return sendJson(res, 503, {
              success: false,
              error:
                authStatus.errorMessage ||
                'Impossible de vérifier le compte existant dans Supabase Auth.',
            });
          }
          if (authStatus.state === 'ALIVE') {
            const liveAuthEmail = String(authStatus.user?.email || '').trim().toLowerCase();
            if (liveAuthEmail && liveAuthEmail !== email) {
              await adminClient
                .from('profiles')
                .update({ email: liveAuthEmail, updated_at: new Date().toISOString() })
                .eq('id', String(existingMatch.id));
              continue;
            }
            return sendJson(res, 409, {
              success: false,
              error: 'Cette adresse email est déjà utilisée par un compte utilisateur actif.',
            });
          }
          const purgeRes = await purgeStaleProfileAndMembership(
            adminClient,
            existingMatch,
            Boolean(authStatus.user?.deleted_at)
          );
          if (!purgeRes.ok) {
            return sendJson(res, 409, {
              success: false,
              error: purgeRes.errorMessage || 'Un profil orphelin bloque cette adresse email.',
            });
          }
        } else {
          const existingAuthByEmail = await findAuthUserByEmail(adminClient, email);
          if (existingAuthByEmail && !existingAuthByEmail.deleted_at) {
            const { data: linkedProfileRows } = await adminClient
              .from('profiles')
              .select('id, is_deleted, deleted_at')
              .eq('auth_user_id', existingAuthByEmail.id)
              .limit(1);
            const linkedProfile = Array.isArray(linkedProfileRows) ? linkedProfileRows[0] : null;
            if (linkedProfile && !isProfileSoftDeleted(linkedProfile)) {
              return sendJson(res, 409, {
                success: false,
                error: 'Cette adresse email est déjà utilisée par un compte utilisateur actif.',
              });
            }
            await adminClient
              .from('tenant_memberships')
              .delete()
              .eq('auth_user_id', existingAuthByEmail.id);
            await hardDeleteAuthUser(adminClient, existingAuthByEmail.id);
          }
          const purgeRes = await purgeStaleProfileAndMembership(adminClient, existingMatch, false);
          if (!purgeRes.ok) {
            return sendJson(res, 409, {
              success: false,
              error: purgeRes.errorMessage || 'Un profil orphelin bloque cette adresse email.',
            });
          }
          if (existingAuthByEmail?.id && existingAuthByEmail.deleted_at) {
            await hardDeleteAuthUser(adminClient, existingAuthByEmail.id);
          }
        }
      }

      const { data: rawUsernameMatches, error: usernameCheckErr } = await adminClient
        .from('profiles')
        .select('*')
        .eq('tenant_id', targetTenantId)
        .ilike('username', escapeIlikePattern(username))
        .limit(25);

      if (usernameCheckErr) {
        return sendJson(res, 500, {
          success: false,
          error: formatSchemaError(
            usernameCheckErr,
            'Erreur vérification username dans public.profiles.'
          ),
        });
      }

      const usernameMatches = (rawUsernameMatches || []).filter(
        (m: any) => String(m?.username || '').trim().toLowerCase() === username
      );

      for (const existingUserMatch of usernameMatches) {
        if (isProfileSoftDeleted(existingUserMatch)) {
          const purgeRes = await purgeStaleProfileAndMembership(
            adminClient,
            existingUserMatch,
            Boolean(existingUserMatch.auth_user_id)
          );
          if (purgeRes.ok) continue;
        } else if (existingUserMatch.auth_user_id) {
          const authStatus = await resolveAuthUserStatus(
            adminClient,
            existingUserMatch.auth_user_id,
            authSnapshotCache
          );
          if (authStatus.state === 'DELETED') {
            const purgeRes = await purgeStaleProfileAndMembership(
              adminClient,
              existingUserMatch,
              Boolean(authStatus.user?.deleted_at)
            );
            if (purgeRes.ok) continue;
          }
        } else {
          const matchEmail = String(existingUserMatch.email || '').trim().toLowerCase();
          const authForMatch = matchEmail
            ? await findAuthUserByEmail(adminClient, matchEmail)
            : null;
          if (!authForMatch || authForMatch.deleted_at) {
            const purgeRes = await purgeStaleProfileAndMembership(
              adminClient,
              existingUserMatch,
              false
            );
            if (purgeRes.ok) continue;
          }
        }
        return sendJson(res, 409, {
          success: false,
          error: `L’identifiant '@${username}' est déjà utilisé dans cette organisation.`,
        });
      }

      // Enforce max_users quota from tenant_settings (after purging any stale deleted orphans)
      if (isActive) {
        const { data: tSettings } = await adminClient
          .from('tenant_settings')
          .select('max_users')
          .eq('tenant_id', targetTenantId)
          .maybeSingle();

        const maxUsers = Number(tSettings?.max_users || 0);
        if (maxUsers > 0) {
          const { count: activeCount } = await adminClient
            .from('profiles')
            .select('id', { count: 'exact', head: true })
            .eq('tenant_id', targetTenantId)
            .eq('is_active', true);

          if ((activeCount || 0) >= maxUsers) {
            return sendJson(res, 403, {
              success: false,
              error: `Quota utilisateurs atteint : maximum ${maxUsers} utilisateurs actifs autorisés par votre forfait.`,
            });
          }
        }
      }

      let authUserId: string | null = null;
      let createdFreshAuthUser = false;

      const authMetadata = {
        display_name: displayName,
        username,
        role,
        tenant_id: targetTenantId,
        tenant_role: targetTenantRole,
      };

      const { data: authCreated, error: authErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: authMetadata,
      });

      if (authErr || !authCreated?.user) {
        const msg = String(authErr?.message || '').toLowerCase();
        const code = String(authErr?.code || '').toLowerCase();
        const alreadyRegistered =
          msg.includes('already') ||
          msg.includes('registered') ||
          msg.includes('exists') ||
          code === 'email_exists';

        if (alreadyRegistered) {
          const orphanAuthUser = await findAuthUserByEmail(adminClient, email);
          if (orphanAuthUser?.id) {
            const { data: profileByUidRows, error: uidCheckErr } = await adminClient
              .from('profiles')
              .select('*')
              .eq('auth_user_id', orphanAuthUser.id)
              .limit(1);

            if (uidCheckErr) {
              return sendJson(res, 500, {
                success: false,
                error: formatSchemaError(uidCheckErr, 'Erreur vérification auth_user_id.'),
              });
            }

            if (Array.isArray(profileByUidRows) && profileByUidRows.length > 0) {
              const linkedProf = profileByUidRows[0];
              if (!orphanAuthUser.deleted_at && !isProfileSoftDeleted(linkedProf)) {
                return sendJson(res, 409, {
                  success: false,
                  error: 'Cette adresse email est déjà utilisée par un compte utilisateur actif.',
                });
              }
              await purgeStaleProfileAndMembership(adminClient, linkedProf, false);
            }

            // Clean any dangling tenant_memberships and hard-delete orphaned/soft-deleted Auth user so recreation gets a fresh account
            await adminClient
              .from('tenant_memberships')
              .delete()
              .eq('auth_user_id', orphanAuthUser.id);

            const delOrphan = await hardDeleteAuthUser(adminClient, orphanAuthUser.id);
            if (delOrphan.ok) {
              const { data: recreatedAuth, error: recreateErr } =
                await adminClient.auth.admin.createUser({
                  email,
                  password,
                  email_confirm: true,
                  user_metadata: authMetadata,
                });
              if (!recreateErr && recreatedAuth?.user?.id) {
                authUserId = recreatedAuth.user.id;
                createdFreshAuthUser = true;
              }
            }

            if (!authUserId && !orphanAuthUser.deleted_at) {
              const { error: repairErr } = await adminClient.auth.admin.updateUserById(
                orphanAuthUser.id,
                {
                  password,
                  email_confirm: true,
                  ban_duration: isActive ? 'none' : '876000h',
                  user_metadata: authMetadata,
                }
              );
              if (repairErr) {
                return sendJson(res, 400, { success: false, error: repairErr.message });
              }
              authUserId = orphanAuthUser.id;
              createdFreshAuthUser = false;
            }
          }
        }

        if (!authUserId) {
          return sendJson(res, 400, {
            success: false,
            error: authErr?.message || 'Erreur création compte Supabase Auth.',
          });
        }
      } else {
        authUserId = authCreated.user.id;
        createdFreshAuthUser = true;
      }

      let insertedProfile: any = null;
      let profileWriteErr: any = null;

      try {
        const { data: triggerRows } = await adminClient
          .from('profiles')
          .select('id')
          .eq('auth_user_id', authUserId)
          .limit(1);

        const triggerProfile = Array.isArray(triggerRows) ? triggerRows[0] : null;
        const profilePayload = {
          id: triggerProfile?.id || randomUUID(),
          auth_user_id: authUserId,
          email,
          username,
          display_name: displayName,
          role,
          tenant_role: targetTenantRole,
          phone,
          tenant_id: targetTenantId,
          is_super_admin: false,
          is_active: isActive,
          permissions,
          updated_at: new Date().toISOString(),
        };

        const writeProfileRow = async (payload: Record<string, any>) => {
          if (triggerProfile?.id) {
            return adminClient
              .from('profiles')
              .update(payload)
              .eq('id', triggerProfile.id)
              .select()
              .single();
          }
          return adminClient
            .from('profiles')
            .insert([payload])
            .select()
            .single();
        };

        let writeRes = await writeProfileRow(profilePayload);
        if (
          writeRes.error &&
          (writeRes.error.code === '42703' ||
            String(writeRes.error.message || '').toLowerCase().includes('is_super_admin'))
        ) {
          const { is_super_admin: _ignored, ...compatPayload } = profilePayload;
          writeRes = await writeProfileRow(compatPayload);
        }

        insertedProfile = writeRes.data;
        profileWriteErr = writeRes.error;

        if (!profileWriteErr && insertedProfile) {
          const { error: memUpsertErr } = await adminClient
            .from('tenant_memberships')
            .upsert(
              [
                {
                  tenant_id: targetTenantId,
                  auth_user_id: authUserId,
                  profile_id: String(insertedProfile.id),
                  role: targetTenantRole,
                  is_primary_owner: false,
                  is_active: isActive,
                  updated_at: new Date().toISOString(),
                },
              ],
              { onConflict: 'auth_user_id' }
            );
          if (memUpsertErr) {
            profileWriteErr = memUpsertErr;
            await adminClient.from('profiles').delete().eq('id', insertedProfile.id);
            insertedProfile = null;
          }
        }
      } catch (err: any) {
        profileWriteErr = err;
      }

      if (
        profileWriteErr ||
        !insertedProfile ||
        insertedProfile.auth_user_id !== authUserId
      ) {
        if (createdFreshAuthUser && authUserId) {
          await rollbackAuthUserCreation(adminClient, authUserId);
        }
        return sendJson(res, 400, {
          success: false,
          error: profileWriteErr
            ? formatSchemaError(
                profileWriteErr,
                'Échec création du profil ERP lié : compte Auth annulé pour éviter tout orphelin.'
              )
            : 'Échec création du profil ERP lié : compte Auth annulé pour éviter tout orphelin.',
        });
      }

      await writeAdminAuditLog(adminClient, {
        userId: authCheck.callerProfile?.id || null,
        userName: authCheck.callerProfile?.display_name || 'Administrateur',
        action: 'CREATION_UTILISATEUR',
        module: 'SETTINGS',
        recordId: String(insertedProfile.id),
        details: `Création compte ${email} (@${username}, ${targetTenantRole}, actif=${insertedProfile.is_active})`,
        tenantId: targetTenantId,
      });

      return sendJson(res, 201, {
        success: true,
        user: {
          ...insertedProfile,
          tenant_role: targetTenantRole,
          is_primary_owner: false,
        },
      });
    }

    if (req.method === 'PATCH') {
      let body: Record<string, any>;
      try {
        body = await readJsonBody(req);
      } catch (parseErr: any) {
        if (parseErr?.statusCode === 413) {
          return sendJson(res, 413, { success: false, error: 'Requête trop volumineuse.' });
        }
        return sendJson(res, 400, { success: false, error: 'Corps de requête JSON invalide.' });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendJson(res, 400, { success: false, error: 'Corps de requête JSON invalide.' });
      }

      const id = String(body.id || '').trim();
      if (!id || id.length > 64 || /[\u0000-\u001f]/.test(id)) {
        return sendJson(res, 400, { success: false, error: 'ID utilisateur manquant ou invalide.' });
      }

      const nextPassword =
        body.password !== undefined && body.password !== null ? String(body.password) : '';
      if (
        nextPassword !== '' &&
        (nextPassword.length < MIN_PASSWORD_LENGTH || nextPassword.length > MAX_PASSWORD_LENGTH)
      ) {
        return sendJson(res, 400, {
          success: false,
          error: `Le mot de passe doit contenir entre ${MIN_PASSWORD_LENGTH} et ${MAX_PASSWORD_LENGTH} caractères.`,
        });
      }

      if (body.display_name !== undefined) {
        const cleanDisplay = String(body.display_name).trim();
        if (cleanDisplay.length < 2 || cleanDisplay.length > 120) {
          return sendJson(res, 400, {
            success: false,
            error: 'Le nom affiché doit contenir entre 2 et 120 caractères.',
          });
        }
      }

      const { data: existingRows, error: fetchErr } = await adminClient
        .from('profiles')
        .select('*')
        .eq('id', id)
        .limit(1);

      if (fetchErr) {
        return sendJson(res, 500, {
          success: false,
          error: formatSchemaError(fetchErr, 'Erreur lecture profil utilisateur.'),
        });
      }

      const existing = Array.isArray(existingRows) ? existingRows[0] : null;
      if (!existing) {
        return sendJson(res, 404, { success: false, error: 'Profil utilisateur introuvable.' });
      }

      const existingTenantId = String(existing.tenant_id || '').trim();
      if (!isPlatformAdmin && existingTenantId !== callerTenantId) {
        return sendJson(res, 403, {
          success: false,
          error: 'Accès multi-tenant refusé : impossible de modifier un utilisateur d’une autre organisation.',
        });
      }

      // Protect platform_admins accounts from tenant admins
      let targetIsPlatformAdmin = existing.is_super_admin === true;
      if (!targetIsPlatformAdmin && existing.auth_user_id) {
        const { data: targetPa } = await adminClient
          .from('platform_admins')
          .select('id')
          .eq('auth_user_id', existing.auth_user_id)
          .eq('is_active', true)
          .maybeSingle();
        if (targetPa) targetIsPlatformAdmin = true;
      }

      if (targetIsPlatformAdmin && !isPlatformAdmin) {
        return sendJson(res, 403, {
          success: false,
          error: 'Modification d’un compte Super Admin plateforme interdite.',
        });
      }

      // Resolve target current membership
      let existingMem: any = null;
      if (existing.auth_user_id) {
        const { data: memData } = await adminClient
          .from('tenant_memberships')
          .select('*')
          .eq('auth_user_id', existing.auth_user_id)
          .maybeSingle();
        existingMem = memData || null;
      }

      const currentErpRole: 'admin' | 'operateur' =
        String(existing.role || '').toLowerCase() === 'admin' ? 'admin' : 'operateur';
      const currentTenantRole = normalizeTenantRole(
        existingMem?.role || existing.tenant_role,
        currentErpRole
      );

      if (!callerIsOwner && (currentTenantRole === 'OWNER' || currentTenantRole === 'ADMIN')) {
        if (existing.id !== authCheck.callerProfile?.id) {
          return sendJson(res, 403, {
            success: false,
            error: 'Seul le propriétaire (OWNER) peut modifier un compte OWNER ou ADMIN.',
          });
        }
      }

      const requestedErpRole: 'admin' | 'operateur' =
        body.role !== undefined
          ? String(body.role).toLowerCase() === 'admin'
            ? 'admin'
            : 'operateur'
          : currentErpRole;

      const nextTenantRole: TenantRole =
        body.tenant_role !== undefined
          ? normalizeTenantRole(body.tenant_role, requestedErpRole)
          : body.role !== undefined
            ? requestedErpRole === 'admin'
              ? currentTenantRole === 'OWNER'
                ? 'OWNER'
                : 'ADMIN'
              : 'OPERATOR'
            : currentTenantRole;

      const nextRole: 'admin' | 'operateur' =
        nextTenantRole === 'OWNER' || nextTenantRole === 'ADMIN' ? 'admin' : 'operateur';
      const nextActive = body.is_active !== undefined ? Boolean(body.is_active) : existing.is_active;

      if (!callerIsOwner && nextTenantRole !== currentTenantRole && (nextTenantRole === 'OWNER' || nextTenantRole === 'ADMIN')) {
        return sendJson(res, 403, {
          success: false,
          error: 'Seul le propriétaire (OWNER) peut attribuer le rôle ADMIN ou OWNER.',
        });
      }

      if (existing.id === authCheck.callerProfile?.id && (!nextActive || nextRole !== 'admin')) {
        return sendJson(res, 400, {
          success: false,
          error: 'Vous ne pouvez pas désactiver ou rétrograder votre propre compte administrateur.',
        });
      }

      // Last-active-OWNER guard
      if (
        currentTenantRole === 'OWNER' &&
        existing.is_active !== false &&
        (!nextActive || nextTenantRole !== 'OWNER')
      ) {
        const { count: otherOwners } = await adminClient
          .from('tenant_memberships')
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', existingTenantId)
          .eq('role', 'OWNER')
          .eq('is_active', true)
          .neq('auth_user_id', existing.auth_user_id || '');

        if ((otherOwners || 0) === 0) {
          return sendJson(res, 400, {
            success: false,
            error: 'Protection propriétaire : impossible de désactiver ou rétrograder le dernier OWNER actif.',
          });
        }
      }

      const updates: Record<string, any> = {
        role: nextRole,
        tenant_role: nextTenantRole,
        is_active: nextActive,
        updated_at: new Date().toISOString(),
      };
      if (isPlatformAdmin && body.tenant_id !== undefined && body.tenant_id !== null) {
        const nextTenant = String(body.tenant_id).trim();
        if (!UUID_RE.test(nextTenant)) {
          return sendJson(res, 400, {
            success: false,
            error: 'Identifiant organisation (tenant_id UUID) invalide.',
          });
        }
        updates.tenant_id = nextTenant;
      }
      if (body.display_name !== undefined) {
        updates.display_name = String(body.display_name).trim().slice(0, 120);
      }
      if (body.phone !== undefined) {
        updates.phone = body.phone ? String(body.phone).trim().slice(0, 40) : null;
      }
      if (body.permissions !== undefined || nextRole === 'admin' || body.tenant_role !== undefined) {
        updates.permissions = normalizePermissionsMatrix(
          nextRole,
          nextTenantRole,
          body.permissions !== undefined ? body.permissions : existing.permissions
        );
      }

      const { data: updatedProfile, error: updErr } = await adminClient
        .from('profiles')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (updErr) {
        return sendJson(res, 400, {
          success: false,
          error: formatSchemaError(updErr, 'Erreur mise à jour profil.'),
        });
      }

      if (existing.auth_user_id) {
        const finalTenantId = updates.tenant_id || existingTenantId;
        const { error: memUpdErr } = await adminClient
          .from('tenant_memberships')
          .upsert(
            [
              {
                tenant_id: finalTenantId,
                auth_user_id: existing.auth_user_id,
                profile_id: String(id),
                role: nextTenantRole,
                is_primary_owner:
                  nextTenantRole === 'OWNER' ? Boolean(existingMem?.is_primary_owner) : false,
                is_active: nextActive,
                updated_at: new Date().toISOString(),
              },
            ],
            { onConflict: 'auth_user_id' }
          );

        if (memUpdErr) {
          console.error('Membership sync error:', memUpdErr.message);
        }

        const authUpdates: Record<string, any> = {
          ban_duration: nextActive ? 'none' : '876000h',
        };
        if (nextPassword.length >= MIN_PASSWORD_LENGTH) {
          authUpdates.password = nextPassword;
        }
        const { error: authUpdErr } = await adminClient.auth.admin.updateUserById(
          existing.auth_user_id,
          authUpdates
        );
        if (authUpdErr) {
          console.error('Supabase Auth updateUserById error:', authUpdErr.message);
          return sendJson(res, 400, {
            success: false,
            error: 'Profil mis à jour mais échec mise à jour authentification.',
          });
        }
      }

      await writeAdminAuditLog(adminClient, {
        userId: authCheck.callerProfile?.id || null,
        userName: authCheck.callerProfile?.display_name || 'Administrateur',
        action: 'MODIFICATION_UTILISATEUR',
        module: 'SETTINGS',
        recordId: id,
        details: `Mise à jour droits/profil pour ${existing.username} (${nextTenantRole}, actif=${nextActive})`,
        tenantId: updates.tenant_id || existingTenantId,
      });

      return sendJson(res, 200, {
        success: true,
        user: {
          ...updatedProfile,
          tenant_role: nextTenantRole,
          is_primary_owner: Boolean(
            nextTenantRole === 'OWNER' ? existingMem?.is_primary_owner : false
          ),
        },
      });
    }

    if (req.method === 'DELETE') {
      let body: Record<string, any> = {};
      try {
        body = await readJsonBody(req);
      } catch (parseErr: any) {
        if (parseErr?.statusCode === 413) {
          return sendJson(res, 413, { success: false, error: 'Requête trop volumineuse.' });
        }
        return sendJson(res, 400, { success: false, error: 'Corps de requête JSON invalide.' });
      }

      const rawId =
        body?.id !== undefined && body?.id !== null
          ? body.id
          : typeof req?.query?.id === 'string'
            ? req.query.id
            : '';
      const id = String(rawId || '').trim();
      if (!id || id.length > 64 || /[\u0000-\u001f]/.test(id)) {
        return sendJson(res, 400, { success: false, error: 'ID utilisateur manquant ou invalide.' });
      }

      const { data: existingRows, error: fetchErr } = await adminClient
        .from('profiles')
        .select('*')
        .eq('id', id)
        .limit(1);

      if (fetchErr) {
        return sendJson(res, 500, {
          success: false,
          error: formatSchemaError(fetchErr, 'Erreur lecture profil utilisateur.'),
        });
      }

      const existing = Array.isArray(existingRows) ? existingRows[0] : null;
      if (!existing) {
        return sendJson(res, 404, { success: false, error: 'Profil utilisateur introuvable.' });
      }

      const existingTenantId = String(existing.tenant_id || '').trim();
      if (!isPlatformAdmin && existingTenantId !== callerTenantId) {
        return sendJson(res, 403, {
          success: false,
          error: 'Accès multi-tenant refusé : impossible de supprimer un utilisateur d’une autre organisation.',
        });
      }

      let targetIsPlatformAdmin = existing.is_super_admin === true;
      if (!targetIsPlatformAdmin && existing.auth_user_id) {
        const { data: targetPa } = await adminClient
          .from('platform_admins')
          .select('id')
          .eq('auth_user_id', existing.auth_user_id)
          .eq('is_active', true)
          .maybeSingle();
        if (targetPa) targetIsPlatformAdmin = true;
      }

      if (targetIsPlatformAdmin) {
        return sendJson(res, 403, {
          success: false,
          error: 'Suppression d’un compte Super Admin plateforme interdite.',
        });
      }

      if (existing.id === authCheck.callerProfile?.id) {
        return sendJson(res, 400, {
          success: false,
          error: 'Vous ne pouvez pas supprimer votre propre compte administrateur.',
        });
      }

      let existingMem: any = null;
      if (existing.auth_user_id) {
        const { data: memData } = await adminClient
          .from('tenant_memberships')
          .select('*')
          .eq('auth_user_id', existing.auth_user_id)
          .maybeSingle();
        existingMem = memData || null;
      }

      const currentErpRole: 'admin' | 'operateur' =
        String(existing.role || '').toLowerCase() === 'admin' ? 'admin' : 'operateur';
      const currentTenantRole = normalizeTenantRole(
        existingMem?.role || existing.tenant_role,
        currentErpRole
      );

      if (!callerIsOwner && (currentTenantRole === 'OWNER' || currentTenantRole === 'ADMIN')) {
        return sendJson(res, 403, {
          success: false,
          error: 'Seul le propriétaire (OWNER) peut supprimer un compte OWNER ou ADMIN.',
        });
      }

      if (currentTenantRole === 'OWNER' && existing.is_active !== false) {
        const { count: otherOwners } = await adminClient
          .from('tenant_memberships')
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', existingTenantId)
          .eq('role', 'OWNER')
          .eq('is_active', true)
          .neq('auth_user_id', existing.auth_user_id || '');

        if ((otherOwners || 0) === 0) {
          return sendJson(res, 400, {
            success: false,
            error: 'Protection propriétaire : impossible de supprimer le dernier OWNER actif.',
          });
        }
      }

      // Delete from Supabase Auth FIRST so a failure never leaves an orphaned Auth account blocking future email reuse
      if (existing.auth_user_id) {
        const authDel = await hardDeleteAuthUser(adminClient, existing.auth_user_id);
        if (!authDel.ok) {
          return sendJson(res, 500, {
            success: false,
            error: `Échec suppression compte Auth : ${authDel.errorMessage}`,
          });
        }
      }

      const normalizedExistingEmail = String(existing.email || '').trim().toLowerCase();
      if (normalizedExistingEmail) {
        const extraAuthByEmail = await findAuthUserByEmail(adminClient, normalizedExistingEmail);
        if (extraAuthByEmail?.id && extraAuthByEmail.id !== existing.auth_user_id) {
          const { data: otherLinked } = await adminClient
            .from('profiles')
            .select('id')
            .eq('auth_user_id', extraAuthByEmail.id)
            .neq('id', id)
            .limit(1);
          if (!Array.isArray(otherLinked) || otherLinked.length === 0) {
            await adminClient
              .from('tenant_memberships')
              .delete()
              .eq('auth_user_id', extraAuthByEmail.id);
            await hardDeleteAuthUser(adminClient, extraAuthByEmail.id);
          }
        }
      }

      const purgeRes = await purgeStaleProfileAndMembership(adminClient, existing, false);
      if (!purgeRes.ok) {
        return sendJson(res, 400, {
          success: false,
          error: purgeRes.errorMessage || 'Erreur suppression profil utilisateur.',
        });
      }

      // Sweep any duplicate/stale profiles in the same tenant sharing the deleted email without an active Auth user
      if (normalizedExistingEmail) {
        const { data: dupEmailRows } = await adminClient
          .from('profiles')
          .select('id, auth_user_id, email')
          .eq('tenant_id', existingTenantId)
          .ilike('email', escapeIlikePattern(normalizedExistingEmail))
          .limit(10);
        for (const dup of dupEmailRows || []) {
          if (String(dup.email || '').trim().toLowerCase() !== normalizedExistingEmail) continue;
          if (!dup.auth_user_id) {
            await purgeStaleProfileAndMembership(adminClient, dup, false);
          } else {
            const st = await resolveAuthUserStatus(adminClient, dup.auth_user_id);
            if (st.state === 'DELETED') {
              await purgeStaleProfileAndMembership(adminClient, dup, Boolean(st.user?.deleted_at));
            }
          }
        }
      }

      await writeAdminAuditLog(adminClient, {
        userId: authCheck.callerProfile?.id || null,
        userName: authCheck.callerProfile?.display_name || 'Administrateur',
        action: 'SUPPRESSION_UTILISATEUR',
        module: 'SETTINGS',
        recordId: id,
        details: `Suppression définitive du compte ${existing.email || existing.username} (@${existing.username})`,
        tenantId: existingTenantId || callerTenantId || '',
      });

      return sendJson(res, 200, {
        success: true,
        deleted_id: id,
      });
    }

    return sendJson(res, 405, { success: false, error: `Méthode ${req.method} non autorisée.` });
  } catch (err: any) {
    console.error('Unhandled /api/admin/users error:', err);
    return sendJson(res, 500, {
      success: false,
      error: 'Erreur serveur interne.',
    });
  }
}
