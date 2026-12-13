/**
 * Security Hardening Verification Suite (tenant_id UUID Multi-Tenant & Zero Regression)
 * Runs cleanly offline without live Supabase credentials by mocking globalThis.fetch
 * and localStorage-compatible StorageLike interfaces.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import adminUsersHandler from '../api/admin/users';
import movementHandler from '../api/movement';
import {
  clearSensitiveLocalCaches,
  getTenantScopedFallbackKey,
} from '../src/lib/supabase';
import {
  StorageLike,
  saveCachedProfile,
  clearCachedProfile,
  enqueueOfflineAction,
  getOfflineQueue,
  buildTempParty,
} from '../src/lib/offlineQueue';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

interface FullMockStorage extends StorageLike {
  readonly length: number;
  key(index: number): string | null;
  dump(): Record<string, string>;
}

function createFullMemoryStorage(): FullMockStorage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

function createMockResponse() {
  let statusCode = 200;
  let body: any = null;
  const headers: Record<string, string> = {};
  const res: any = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
    end(raw?: string) {
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
      }
      return res;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeaders: () => headers,
  };
}

function applyPostgrestFilters(rows: any[], searchParams: URLSearchParams): any[] {
  let result = [...rows];
  for (const [key, rawVal] of searchParams.entries()) {
    if (key === 'select' || key === 'order' || key === 'limit' || key === 'on_conflict') {
      continue;
    }
    if (rawVal.startsWith('eq.')) {
      const target = rawVal.slice(3);
      result = result.filter((r) => String(r[key]) === target);
    } else if (rawVal.startsWith('neq.')) {
      const target = rawVal.slice(4);
      result = result.filter((r) => String(r[key] ?? '') !== target);
    } else if (rawVal.startsWith('ilike.')) {
      const target = rawVal.slice(6).toLowerCase();
      result = result.filter((r) => String(r[key] || '').toLowerCase() === target);
    } else if (rawVal.startsWith('in.(') && rawVal.endsWith(')')) {
      const items = rawVal
        .slice(4, -1)
        .split(',')
        .map((s) => s.replace(/^"|"$/g, ''));
      result = result.filter((r) => items.includes(String(r[key] ?? '')));
    }
  }
  const limitParam = searchParams.get('limit');
  if (limitParam && /^\d+$/.test(limitParam)) {
    result = result.slice(0, Number(limitParam));
  }
  return result;
}

function postgrestResponse(rows: any[], headers: Headers, method: string) {
  const accept = headers.get('accept') || '';
  if (method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Range': rows.length > 0 ? `0-${rows.length - 1}/${rows.length}` : '*/0',
      },
    });
  }
  if (accept.includes('vnd.pgrst.object+json')) {
    if (rows.length === 0) {
      return new Response(
        JSON.stringify({
          code: 'PGRST116',
          details: 'The result contains 0 rows',
          hint: null,
          message: 'JSON object requested, multiple (or no) rows returned',
        }),
        { status: 406, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify(rows[0]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(JSON.stringify(rows), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function testMigration014StaticSecurityInvariants() {
  const mig014Path = path.resolve(
    'supabase/migrations/014_saas_tenant_id_compatibility.sql'
  );
  const sql = fs.readFileSync(mig014Path, 'utf8');
  const executableSql = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

  // Strictly non-destructive
  assert.ok(!/\bDROP\s+TABLE\b/i.test(executableSql), 'Migration 014 must never DROP TABLE');
  assert.ok(!/\bTRUNCATE\b/i.test(executableSql), 'Migration 014 must never TRUNCATE');

  // 1. OWNER & Profile update/delete guards
  assert.ok(
    /CREATE OR REPLACE FUNCTION public\.fn_guard_tenant_membership_owner\(\)/i.test(sql),
    'Migration 014 must define fn_guard_tenant_membership_owner()'
  );
  assert.ok(
    /CREATE TRIGGER trg_guard_tenant_membership_owner\s+BEFORE INSERT OR UPDATE OR DELETE ON public\.tenant_memberships/i.test(
      sql
    ),
    'Migration 014 must attach trg_guard_tenant_membership_owner'
  );
  assert.ok(
    /CREATE OR REPLACE FUNCTION public\.trg_profiles_guard\(\)/i.test(sql),
    'Migration 014 must harden trg_profiles_guard()'
  );
  assert.ok(
    /NEW\.is_super_admin IS DISTINCT FROM OLD\.is_super_admin/i.test(sql),
    'trg_profiles_guard must block client modification of is_super_admin'
  );
  assert.ok(
    /Protection propriétaire/i.test(sql),
    'trg_profiles_guard must protect the last active OWNER account'
  );
  assert.ok(
    /CREATE TRIGGER trg_profiles_guard_sensitive\s+BEFORE UPDATE OR DELETE ON public\.profiles/i.test(
      sql
    ),
    'Migration 014 must attach trg_profiles_guard_sensitive BEFORE UPDATE OR DELETE ON public.profiles'
  );

  // 2. Payment guard triggers verify parent tenant_id & scope SUM by tenant_id
  const paymentGuards = [
    'fn_guard_reception_payment_integrity',
    'fn_guard_purchase_payment_integrity',
    'fn_guard_sales_voucher_payment_integrity',
  ];
  for (const fn of paymentGuards) {
    const fnMatch = sql.match(
      new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(\\)([\\s\\S]*?)\\$\\$;`, 'i')
    );
    assert.ok(fnMatch, `Missing ${fn} definition in migration 014`);
    const fnBody = fnMatch[1];
    assert.ok(
      /SECURITY DEFINER/i.test(fnBody) && /SET search_path = public, pg_temp/i.test(fnBody),
      `${fn} must use SECURITY DEFINER and pinned search_path`
    );
    assert.ok(
      /tenant_id\s*=\s*NEW\.tenant_id/i.test(fnBody),
      `${fn} must verify parent record belongs to NEW.tenant_id`
    );
    assert.ok(
      /SUM\(amount_tnd\)[\s\S]*?AND\s+tenant_id\s*=\s*NEW\.tenant_id/i.test(fnBody),
      `${fn} must scope SUM(amount_tnd) query by tenant_id`
    );
  }

  // 3. Cross-tenant FK guard attached to all 13 child tables
  assert.ok(
    /CREATE OR REPLACE FUNCTION public\.fn_guard_cross_tenant_fk\(\)/i.test(sql),
    'Missing fn_guard_cross_tenant_fk()'
  );
  assert.ok(
    /CREATE TRIGGER trg_guard_fk_%I BEFORE INSERT OR UPDATE ON public\.%I/i.test(sql),
    'Missing trg_guard_fk_%I trigger attachment loop'
  );
  const childTables = [
    'operations',
    'tank_movements',
    'olive_receptions',
    'reception_payments',
    'production_batches',
    'malaxeur_assignments',
    'malaxeur_occupancy_history',
    'purchases',
    'purchase_payments',
    'sales_voucher_payments',
    'sales_voucher_items',
    'salary_advances',
    'salary_payments',
  ];
  for (const tbl of childTables) {
    assert.ok(
      sql.includes(`'${tbl}'`),
      `Child table '${tbl}' must be included in cross-tenant FK guard`
    );
  }

  // 4. Append-only immutability on audit_logs & receipt_modification_history
  assert.ok(
    /CREATE OR REPLACE FUNCTION public\.fn_guard_audit_logs_immutable\(\)/i.test(sql),
    'Missing fn_guard_audit_logs_immutable()'
  );
  assert.ok(
    /CREATE TRIGGER trg_audit_logs_immutable\s+BEFORE UPDATE OR DELETE ON public\.audit_logs/i.test(sql),
    'Missing trg_audit_logs_immutable trigger'
  );
  assert.ok(
    /CREATE TRIGGER trg_mod_history_immutable\s+BEFORE UPDATE OR DELETE ON public\.receipt_modification_history/i.test(
      sql
    ),
    'Missing trg_mod_history_immutable trigger'
  );

  // 5. REVOKE/GRANT execute privileges on security & tenant helpers
  const privilegedFns = [
    'current_user_profile()',
    'current_tenant_id()',
    'get_current_tenant_id()',
    'is_platform_admin()',
    'is_super_admin()',
    'is_tenant_owner()',
    'is_admin()',
    'has_action_permission(TEXT, TEXT)',
    'get_tenant_context()',
  ];
  for (const sig of privilegedFns) {
    assert.ok(
      sql.includes(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon;`),
      `Missing REVOKE FROM PUBLIC, anon on ${sig}`
    );
    assert.ok(
      sql.includes(`GRANT EXECUTE ON FUNCTION public.${sig} TO authenticated;`),
      `Missing GRANT EXECUTE TO authenticated on ${sig}`
    );
  }
  assert.ok(
    sql.includes('REVOKE ALL ON FUNCTION public.fn_guard_tenant_membership_owner() FROM PUBLIC, anon;'),
    'Missing REVOKE FROM PUBLIC, anon on fn_guard_tenant_membership_owner()'
  );

  console.log('✅ [Test SEC-1] Migration 014 static security invariants verified (tenant_id UUID, non-destructive)');
}

async function testApiSecurityHardening() {
  const origUrl = process.env.SUPABASE_URL;
  const origKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origMoveKey = process.env.MOVEMENT_API_KEY;
  const origFetch = globalThis.fetch;

  process.env.SUPABASE_URL = 'https://mock-security-test.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-sec';
  process.env.MOVEMENT_API_KEY = 'mock-movement-secret-sec';

  const mockTenants = [
    { id: TENANT_A, slug: 'huilerie-a', status: 'ACTIVE', is_active: true, deleted_at: null },
    { id: TENANT_B, slug: 'huilerie-b', status: 'ACTIVE', is_active: true, deleted_at: null },
  ];
  const mockSubscriptions = [
    { tenant_id: TENANT_A, status: 'ACTIVE', trial_ends_at: null, current_period_end: null, grace_period_days: 7 },
    { tenant_id: TENANT_B, status: 'ACTIVE', trial_ends_at: null, current_period_end: null, grace_period_days: 7 },
  ];
  const mockPlatformAdmins = [
    {
      id: '99999999-9999-4999-8999-999999999999',
      auth_user_id: 'cccc3333-3333-4333-8333-333333333333',
      email: 'super.a@oliverpa.tn',
      display_name: 'Super Admin A',
      role: 'SUPER_ADMIN',
      is_active: true,
    },
  ];
  const mockMemberships = [
    {
      id: 'm111',
      tenant_id: TENANT_A,
      auth_user_id: 'aaaa1111-1111-4111-8111-111111111111',
      profile_id: '11111111-1111-4111-8111-111111111111',
      role: 'ADMIN',
      is_primary_owner: false,
      is_active: true,
    },
    {
      id: 'm222',
      tenant_id: TENANT_A,
      auth_user_id: 'bbbb2222-2222-4222-8222-222222222222',
      profile_id: '22222222-2222-4222-8222-222222222222',
      role: 'OPERATOR',
      is_primary_owner: false,
      is_active: true,
    },
    {
      id: 'm444',
      tenant_id: TENANT_B,
      auth_user_id: 'dddd4444-4444-4444-8444-444444444444',
      profile_id: '44444444-4444-4444-8444-444444444444',
      role: 'OPERATOR',
      is_primary_owner: false,
      is_active: true,
    },
    {
      id: 'm555',
      tenant_id: TENANT_A,
      auth_user_id: 'eeee5555-5555-4555-8555-555555555555',
      profile_id: '55555555-5555-4555-8555-555555555555',
      role: 'OWNER',
      is_primary_owner: true,
      is_active: true,
    },
  ];

  const mockProfiles: any[] = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      auth_user_id: 'aaaa1111-1111-4111-8111-111111111111',
      email: 'admin.a@oliverpa.tn',
      username: 'admin.a',
      display_name: 'Admin A',
      role: 'admin',
      tenant_role: 'ADMIN',
      tenant_id: TENANT_A,
      is_super_admin: false,
      is_active: true,
      permissions: {},
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      auth_user_id: 'bbbb2222-2222-4222-8222-222222222222',
      email: 'op.a@oliverpa.tn',
      username: 'op.a',
      display_name: 'Operateur A',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_A,
      is_super_admin: false,
      is_active: true,
      permissions: { CUVES: { view: true, create: false } },
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      auth_user_id: 'cccc3333-3333-4333-8333-333333333333',
      email: 'super.a@oliverpa.tn',
      username: 'super.a',
      display_name: 'Super Admin A',
      role: 'admin',
      tenant_role: 'OWNER',
      tenant_id: TENANT_A,
      is_super_admin: true,
      is_active: true,
      permissions: {},
    },
    {
      id: '44444444-4444-4444-8444-444444444444',
      auth_user_id: 'dddd4444-4444-4444-8444-444444444444',
      email: 'op.b@oliverpa.tn',
      username: 'op.b',
      display_name: 'Operateur B',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_B,
      is_super_admin: false,
      is_active: true,
      permissions: {},
    },
    {
      id: '55555555-5555-4555-8555-555555555555',
      auth_user_id: 'eeee5555-5555-4555-8555-555555555555',
      email: 'owner.a@oliverpa.tn',
      username: 'owner.a',
      display_name: 'Owner A',
      role: 'admin',
      tenant_role: 'OWNER',
      tenant_id: TENANT_A,
      is_super_admin: false,
      is_active: true,
      permissions: {},
    },
  ];

  const jsonResponse = (data: any, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const url = new URL(rawUrl);
    const method = (init?.method || 'GET').toUpperCase();
    const headers = new Headers(init?.headers || {});
    const auth = headers.get('authorization') || '';

    if (url.pathname === '/auth/v1/user') {
      if (auth.includes('token-admin-a')) {
        return jsonResponse({ id: 'aaaa1111-1111-4111-8111-111111111111' });
      }
      if (auth.includes('token-op-a')) {
        return jsonResponse({ id: 'bbbb2222-2222-4222-8222-222222222222' });
      }
      if (auth.includes('token-super')) {
        return jsonResponse({ id: 'cccc3333-3333-4333-8333-333333333333' });
      }
      return jsonResponse({ message: 'Invalid token' }, 401);
    }

    if (url.pathname === '/rest/v1/tenants') {
      return postgrestResponse(applyPostgrestFilters(mockTenants, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/tenant_subscriptions') {
      return postgrestResponse(applyPostgrestFilters(mockSubscriptions, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/platform_admins') {
      return postgrestResponse(applyPostgrestFilters(mockPlatformAdmins, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/tenant_memberships') {
      return postgrestResponse(applyPostgrestFilters(mockMemberships, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/tenant_api_keys') {
      return postgrestResponse([], headers, method);
    }
    if (url.pathname === '/rest/v1/profiles') {
      return postgrestResponse(applyPostgrestFilters(mockProfiles, url.searchParams), headers, method);
    }

    return jsonResponse({ error: `Unexpected mock call: ${url.pathname}` }, 500);
  }) as any;

  try {
    // --- /api/admin/users ---
    // 1. Unauthenticated -> 401
    const unauthAdmin = createMockResponse();
    await adminUsersHandler({ method: 'GET', headers: {} }, unauthAdmin.res);
    assert.equal(unauthAdmin.getStatus(), 401);

    // 2. Non-admin operateur -> 403
    const opAdmin = createMockResponse();
    await adminUsersHandler(
      { method: 'GET', headers: { authorization: 'Bearer token-op-a' } },
      opAdmin.res
    );
    assert.equal(opAdmin.getStatus(), 403);

    // 3. Super Admin malformed ?tenant_id=../bad (non-UUID) -> 400
    const superBadTenant = createMockResponse();
    await adminUsersHandler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer token-super' },
        query: { tenant_id: '../bad' },
      },
      superBadTenant.res
    );
    assert.equal(superBadTenant.getStatus(), 400);

    // 4. Super Admin valid cross-tenant GET -> 200 (zero regression)
    const superValidGet = createMockResponse();
    await adminUsersHandler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer token-super' },
        query: { tenant_id: TENANT_B },
      },
      superValidGet.res
    );
    assert.equal(superValidGet.getStatus(), 200);
    assert.equal(superValidGet.getBody().users.length, 1);
    assert.equal(superValidGet.getBody().users[0].tenant_id, TENANT_B);

    // 5. Array JSON body [] on POST and PATCH -> 400
    const postArray = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-admin-a' },
        body: [],
      },
      postArray.res
    );
    assert.equal(postArray.getStatus(), 400);

    const patchArray = createMockResponse();
    await adminUsersHandler(
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer token-admin-a' },
        body: [],
      },
      patchArray.res
    );
    assert.equal(patchArray.getStatus(), 400);

    // 6. Company Admin modifying same-tenant Platform Super Admin -> 403
    const modSuper = createMockResponse();
    await adminUsersHandler(
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer token-admin-a' },
        body: {
          id: '33333333-3333-4333-8333-333333333333',
          is_active: false,
        },
      },
      modSuper.res
    );
    assert.equal(modSuper.getStatus(), 403);

    // 6b. Non-OWNER ADMIN trying to modify same-tenant OWNER -> 403
    const modOwner = createMockResponse();
    await adminUsersHandler(
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer token-admin-a' },
        body: {
          id: '55555555-5555-4555-8555-555555555555',
          is_active: false,
        },
      },
      modOwner.res
    );
    assert.equal(modOwner.getStatus(), 403);

    // 7. Company Admin self-demotion & self-deactivation -> 400
    const selfDemote = createMockResponse();
    await adminUsersHandler(
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer token-admin-a' },
        body: {
          id: '11111111-1111-4111-8111-111111111111',
          role: 'operateur',
        },
      },
      selfDemote.res
    );
    assert.equal(selfDemote.getStatus(), 400);

    const selfDeactivate = createMockResponse();
    await adminUsersHandler(
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer token-admin-a' },
        body: {
          id: '11111111-1111-4111-8111-111111111111',
          is_active: false,
        },
      },
      selfDeactivate.res
    );
    assert.equal(selfDeactivate.getStatus(), 400);

    // 8. Invalid PATCH id (length > 64 or control character) -> 400
    const badIdLen = createMockResponse();
    await adminUsersHandler(
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer token-admin-a' },
        body: { id: 'a'.repeat(65) },
      },
      badIdLen.res
    );
    assert.equal(badIdLen.getStatus(), 400);

    const badIdCtrl = createMockResponse();
    await adminUsersHandler(
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer token-admin-a' },
        body: { id: 'bad\nid' },
      },
      badIdCtrl.res
    );
    assert.equal(badIdCtrl.getStatus(), 400);

    // --- /api/movement ---
    // 9. Unauthorized caller -> 401
    const unauthMov = createMockResponse();
    await movementHandler({ method: 'POST', headers: {}, body: {} }, unauthMov.res);
    assert.equal(unauthMov.getStatus(), 401);

    // 10. Invalid x-tenant-id (non-UUID) -> 400
    const badTenantMov = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: {
          'x-api-key': 'mock-movement-secret-sec',
          'x-tenant-id': '../bad tenant!',
        },
        body: {
          cuve_id: 'C01',
          client_id: 'CLI-001',
          quantite: 100,
        },
      },
      badTenantMov.res
    );
    assert.equal(badTenantMov.getStatus(), 400);

    // 11. Array JSON body [] -> 400
    const arrayMov = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: { 'x-api-key': 'mock-movement-secret-sec' },
        body: [],
      },
      arrayMov.res
    );
    assert.equal(arrayMov.getStatus(), 400);

    // 12. Control character in cuve_id or client_id -> 400
    const ctrlLotMov = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: { 'x-api-key': 'mock-movement-secret-sec' },
        body: {
          cuve_id: 'C01\x00bad',
          client_id: 'CLI-001',
          quantite: 100,
        },
      },
      ctrlLotMov.res
    );
    assert.equal(ctrlLotMov.getStatus(), 400);

    const ctrlClientMov = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: { 'x-api-key': 'mock-movement-secret-sec' },
        body: {
          cuve_id: 'C01',
          client_id: 'CLI\n001',
          quantite: 100,
        },
      },
      ctrlClientMov.res
    );
    assert.equal(ctrlClientMov.getStatus(), 400);

    console.log('✅ [Test SEC-2] /api/admin/users and /api/movement reject privilege escalation, malformed tenant_id, and bad payloads');
  } finally {
    globalThis.fetch = origFetch;
    if (origUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origUrl;
    if (origKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = origKey;
    if (origMoveKey === undefined) delete process.env.MOVEMENT_API_KEY;
    else process.env.MOVEMENT_API_KEY = origMoveKey;
  }
}

async function testClientFallbackIsolationAndLogoutInvariant() {
  const storage = createFullMemoryStorage();

  // Tenant A vs Tenant B scoped fallback keys
  const keyA = getTenantScopedFallbackKey('huilerie_erp_purchase_payments_fallback_v1', TENANT_A);
  const keyB = getTenantScopedFallbackKey('huilerie_erp_purchase_payments_fallback_v1', TENANT_B);
  assert.notEqual(keyA, keyB, 'Fallback storage keys must be isolated per tenant_id');

  saveCachedProfile(
    {
      id: 'prof-sec-a',
      username: 'sec.a',
      display_name: 'Sec A',
      role: 'operateur',
      tenant_id: TENANT_A,
      tenant_role: 'OPERATOR',
      is_active: true,
    },
    storage
  );
  const inferredKeyA = getTenantScopedFallbackKey(
    'huilerie_erp_sales_vouchers_fallback_v1',
    undefined,
    storage
  );
  assert.equal(inferredKeyA, `huilerie_erp_sales_vouchers_fallback_v1_${TENANT_A}`);

  // Seed legacy & scoped sensitive fallback caches + an unrelated key
  storage.setItem('huilerie_erp_purchase_payments_fallback_v1', '[{"id":"legacy"}]');
  storage.setItem(keyA, '[{"id":"a"}]');
  storage.setItem(keyB, '[{"id":"b"}]');
  storage.setItem(`huilerie_erp_sales_voucher_payments_fallback_v1_${TENANT_A}`, '[{"id":"svp"}]');
  storage.setItem('unrelated_setting', 'keep-me');

  // Queue an offline item for TENANT_A / prof-sec-a
  const tempParty = buildTempParty({ name: 'Client Offline Sec' }, storage);
  enqueueOfflineAction(
    {
      type: 'CREATE_PARTY',
      payload: { name: 'Client Offline Sec' },
      tempRecord: tempParty,
      summary: 'Client Offline Sec',
      operator: 'Sec A',
      tenantId: TENANT_A,
      profileId: 'prof-sec-a',
    },
    storage
  );

  // Logout ordering invariant: clearCachedProfile() clears active profile first,
  // yet explicit queueScope ('<TENANT_A>_prof-sec-a') STILL sees the pending offline queue!
  const explicitScope = `${TENANT_A}_prof-sec-a`;
  clearCachedProfile(storage);
  assert.equal(
    getOfflineQueue(storage).length,
    0,
    'Unscoped getOfflineQueue after clearCachedProfile returns empty'
  );
  assert.equal(
    getOfflineQueue(storage, explicitScope).length,
    1,
    'Explicit tenant_profile scope preserves pending offline detection across clearCachedProfile'
  );

  // Sign-out cache cleanup wipes both legacy and tenant-scoped fallback keys
  clearSensitiveLocalCaches(storage);
  assert.equal(storage.getItem('huilerie_erp_purchase_payments_fallback_v1'), null);
  assert.equal(storage.getItem(keyA), null);
  assert.equal(storage.getItem(keyB), null);
  assert.equal(
    storage.getItem(`huilerie_erp_sales_voucher_payments_fallback_v1_${TENANT_A}`),
    null
  );
  assert.equal(storage.getItem('unrelated_setting'), 'keep-me');
  assert.equal(
    getOfflineQueue(storage, explicitScope).length,
    1,
    'Offline queue must survive clearSensitiveLocalCaches when pending sync exists'
  );

  console.log('✅ [Test SEC-3] Client fallback key tenant_id isolation, logout cache cleanup, and offline queue preservation verified');
}

async function testAppAndServerSourceSecurityInvariants() {
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const svcSrc = fs.readFileSync(path.resolve('src/services/supabase.ts'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');

  // Pre-auth fetchLiveAppSettings() outside authenticated `if (profile)` block was removed
  const initAuthSection = appSrc.slice(
    appSrc.indexOf('const initAuth = async'),
    appSrc.indexOf('initAuth();')
  );
  const firstProfileCheck = initAuthSection.indexOf('if (profile)');
  const fetchSettingsIdx = initAuthSection.indexOf('fetchLiveAppSettings(');
  assert.ok(
    firstProfileCheck > 0 && fetchSettingsIdx > firstProfileCheck,
    'fetchLiveAppSettings must only run after profile authentication succeeds'
  );

  // handleLogout must evaluate hasPendingOffline using queueScope BEFORE clearCachedProfile()
  const logoutSection = appSrc.slice(
    appSrc.indexOf('const handleLogout = async'),
    appSrc.indexOf('// Stock Calculations')
  );
  const hasPendingIdx = logoutSection.indexOf('const hasPendingOffline');
  const clearProfIdx = logoutSection.indexOf('clearCachedProfile()');
  assert.ok(
    hasPendingIdx > 0 && clearProfIdx > hasPendingIdx && logoutSection.includes('queueScope'),
    'handleLogout must evaluate pending offline items with queueScope before clearCachedProfile()'
  );

  // fetchAllSupabaseData requires active session and scopes app_settings by tenant_id
  assert.ok(
    svcSrc.includes('auth.getSession()') && svcSrc.includes("'Authentification requise'"),
    'fetchAllSupabaseData must require an authenticated session'
  );
  assert.ok(
    svcSrc.includes(".from('app_settings').select('*').eq('tenant_id', resolvedTenant)"),
    'fetchAllSupabaseData must scope app_settings by resolvedTenant tenant_id'
  );

  // server.ts /api/supabase/status must not query Supabase with service role key
  const statusRoute = serverSrc.slice(
    serverSrc.indexOf("app.get('/api/supabase/status'"),
    serverSrc.indexOf("app.all('/api/admin/users'")
  );
  assert.ok(
    !statusRoute.includes('serviceKey') &&
      statusRoute.includes('cfg.anonKey') &&
      statusRoute.includes('Authorization: `Bearer ${bearerToken}`'),
    '/api/supabase/status must probe using anon key + caller Bearer token under RLS, never service role key'
  );

  console.log('✅ [Test SEC-4] App.tsx, src/services/supabase.ts, and server.ts security invariants verified');
}

async function main() {
  await testMigration014StaticSecurityInvariants();
  await testApiSecurityHardening();
  await testClientFallbackIsolationAndLogoutInvariant();
  await testAppAndServerSourceSecurityInvariants();
  console.log('🎉 ALL SECURITY HARDENING TESTS (tenant_id UUID) PASSED (4/4).');
}

main().catch((err) => {
  console.error('❌ Security hardening test failed:', err);
  process.exit(1);
});
