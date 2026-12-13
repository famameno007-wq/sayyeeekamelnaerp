/**
 * Multi-Tenant Isolation (tenant_id UUID), Audit Details JSONB Safety & API Regression Tests
 * Runs cleanly offline without live Supabase credentials by mocking globalThis.fetch
 * and StorageLike interfaces.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { formatAuditDetailsText } from '../src/lib/sanitize';
import {
  StorageLike,
  saveCachedProfile,
  enqueueOfflineAction,
  getOfflineQueue,
  buildTempParty,
  clearOfflineQueue,
} from '../src/lib/offlineQueue';
import adminUsersHandler from '../api/admin/users';
import movementHandler from '../api/movement';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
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
    } else if (rawVal.startsWith('is.')) {
      const target = rawVal.slice(3).toLowerCase();
      if (target === 'null') {
        result = result.filter((r) => r[key] === null || r[key] === undefined);
      } else {
        result = result.filter((r) => String(r[key]) === target);
      }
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
  const prefer = headers.get('prefer') || '';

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
    headers: {
      'Content-Type': 'application/json',
      ...(prefer.includes('count=exact')
        ? { 'Content-Range': rows.length > 0 ? `0-${rows.length - 1}/${rows.length}` : '*/0' }
        : {}),
    },
  });
}

async function testFormatAuditDetailsText() {
  assert.equal(formatAuditDetailsText({ message: 'Virement validé' }), 'Virement validé');
  assert.equal(
    formatAuditDetailsText({ action: 'PAIEMENT', amount: 150.5 }),
    JSON.stringify({ action: 'PAIEMENT', amount: 150.5 })
  );
  assert.equal(formatAuditDetailsText(['item1', 'item2']), 'item1, item2');
  assert.equal(formatAuditDetailsText('Texte direct'), 'Texte direct');
  assert.equal(formatAuditDetailsText(null), '');
  assert.equal(formatAuditDetailsText(undefined), '');
  console.log('✅ [Test MT-1] formatAuditDetailsText handles JSONB objects, arrays, strings, and null');
}

async function testOfflineQueueTenantIsolation() {
  const storage = createMemoryStorage();

  // Tenant A operator logs in and queues an offline client
  saveCachedProfile(
    {
      id: 'prof-a-1',
      username: 'op.a',
      display_name: 'Operator A',
      role: 'operateur',
      tenant_id: TENANT_A,
      tenant_role: 'OPERATOR',
      is_active: true,
    },
    storage
  );
  const tempA = buildTempParty({ name: 'Client Alpha' }, storage);
  enqueueOfflineAction(
    {
      type: 'CREATE_PARTY',
      payload: { name: 'Client Alpha' },
      tempRecord: tempA,
      summary: 'Client Alpha',
      operator: 'Operator A',
    },
    storage
  );
  assert.equal(getOfflineQueue(storage).length, 1);
  assert.equal(getOfflineQueue(storage)[0].tenantId, TENANT_A);

  // Switch to Tenant B admin -> queue must be strictly empty (zero cross-tenant leakage)
  saveCachedProfile(
    {
      id: 'prof-b-1',
      username: 'admin.b',
      display_name: 'Admin B',
      role: 'admin',
      tenant_id: TENANT_B,
      tenant_role: 'OWNER',
      is_active: true,
    },
    storage
  );
  assert.equal(getOfflineQueue(storage).length, 0);

  // Enqueue in Tenant B, then switch back to Tenant A and verify isolation
  const tempB = buildTempParty({ name: 'Client Beta' }, storage);
  enqueueOfflineAction(
    {
      type: 'CREATE_PARTY',
      payload: { name: 'Client Beta' },
      tempRecord: tempB,
      summary: 'Client Beta',
      operator: 'Admin B',
    },
    storage
  );
  assert.equal(getOfflineQueue(storage).length, 1);
  assert.equal(getOfflineQueue(storage)[0].summary, 'Client Beta');

  clearOfflineQueue(storage);
  assert.equal(getOfflineQueue(storage).length, 0);

  saveCachedProfile(
    {
      id: 'prof-a-1',
      username: 'op.a',
      display_name: 'Operator A',
      role: 'operateur',
      tenant_id: TENANT_A,
      tenant_role: 'OPERATOR',
      is_active: true,
    },
    storage
  );
  assert.equal(getOfflineQueue(storage).length, 1);
  assert.equal(getOfflineQueue(storage)[0].summary, 'Client Alpha');
  console.log('✅ [Test MT-2] offlineQueue isolates pending queues strictly per tenant_id + profile_id');
}

async function testApiHandlersMultiTenantAndJsonbAudit() {
  const origUrl = process.env.SUPABASE_URL;
  const origKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const origMoveKey = process.env.MOVEMENT_API_KEY;
  const origFetch = globalThis.fetch;

  process.env.SUPABASE_URL = 'https://mock-tenant-test.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-123456';
  process.env.MOVEMENT_API_KEY = 'mock-movement-secret-key';

  const tenantApiRawKey = 'olp_live_tenant_a_key_001';
  const tenantApiHash = createHash('sha256').update(tenantApiRawKey, 'utf8').digest('hex');

  const recordedAuditPayloads: any[] = [];
  const recordedOperationInserts: any[] = [];
  const recordedMovementInserts: any[] = [];
  const recordedProfileInserts: any[] = [];
  const recordedMembershipUpserts: any[] = [];

  const mockTenants = [
    { id: TENANT_A, slug: 'huilerie-a', name: 'Huilerie Alpha', status: 'ACTIVE', is_active: true, deleted_at: null },
    { id: TENANT_B, slug: 'huilerie-b', name: 'Huilerie Beta', status: 'ACTIVE', is_active: true, deleted_at: null },
  ];

  const mockSubscriptions = [
    { tenant_id: TENANT_A, status: 'ACTIVE', trial_ends_at: null, current_period_end: null, grace_period_days: 7 },
    { tenant_id: TENANT_B, status: 'ACTIVE', trial_ends_at: null, current_period_end: null, grace_period_days: 7 },
  ];

  const mockTenantSettings = [
    { tenant_id: TENANT_A, max_users: 3, enable_api_keys: true },
    { tenant_id: TENANT_B, max_users: 10, enable_api_keys: true },
  ];

  const mockPlatformAdmins = [
    {
      id: '99999999-9999-4999-8999-999999999999',
      auth_user_id: 'cccc3333-3333-4333-8333-333333333333',
      email: 'super@oliverpa.tn',
      display_name: 'Platform Super Admin',
      role: 'SUPER_ADMIN',
      is_active: true,
    },
  ];

  const mockMemberships: any[] = [
    {
      id: 'm1111111-1111-4111-8111-111111111111',
      tenant_id: TENANT_A,
      auth_user_id: 'aaaa1111-1111-4111-8111-111111111111',
      profile_id: '11111111-1111-4111-8111-111111111111',
      role: 'OWNER',
      is_primary_owner: true,
      is_active: true,
    },
    {
      id: 'm2222222-2222-4222-8222-222222222222',
      tenant_id: TENANT_B,
      auth_user_id: 'bbbb2222-2222-4222-8222-222222222222',
      profile_id: '22222222-2222-4222-8222-222222222222',
      role: 'OPERATOR',
      is_primary_owner: false,
      is_active: true,
    },
    {
      id: 'm3333333-3333-4333-8333-333333333333',
      tenant_id: TENANT_A,
      auth_user_id: 'eeee5555-5555-4555-8555-555555555555',
      profile_id: '44444444-4444-4444-8444-444444444444',
      role: 'OPERATOR',
      is_primary_owner: false,
      is_active: true,
    },
  ];

  const mockProfiles: any[] = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      auth_user_id: 'aaaa1111-1111-4111-8111-111111111111',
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
    {
      id: '44444444-4444-4444-8444-444444444444',
      auth_user_id: 'eeee5555-5555-4555-8555-555555555555',
      email: 'op.a1@oliverpa.tn',
      username: 'op.a1',
      display_name: 'Op A1',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_A,
      is_super_admin: false,
      is_active: true,
      permissions: {},
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      auth_user_id: 'bbbb2222-2222-4222-8222-222222222222',
      email: 'user.b@oliverpa.tn',
      username: 'user.b',
      display_name: 'User B',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_B,
      is_super_admin: false,
      is_active: true,
      permissions: {},
    },
  ];

  const mockApiKeys = [
    {
      id: 'k1111111-1111-4111-8111-111111111111',
      tenant_id: TENANT_A,
      name: 'Balance Automatique A',
      key_hash: tenantApiHash,
      scopes: ['CUVES:create'],
      is_active: true,
      expires_at: null,
      revoked_at: null,
    },
  ];

  const mockTanks = [
    {
      id: 'aaaaaaaa-0000-4000-8000-000000000001',
      code: 'C01',
      name: 'Cuve C01 Huilerie A',
      capacity: 10000,
      is_active: true,
      is_deleted: false,
      tenant_id: TENANT_A,
    },
    {
      id: 'bbbbbbbb-0000-4000-8000-000000000001',
      code: 'C01',
      name: 'Cuve C01 Huilerie B',
      capacity: 10000,
      is_active: true,
      is_deleted: false,
      tenant_id: TENANT_B,
    },
  ];

  const mockParties = [
    {
      id: 'paaaaaaa-0000-4000-8000-000000000001',
      code: 'CLI-001',
      name: 'Client Tenant A',
      is_active: true,
      is_deleted: false,
      tenant_id: TENANT_A,
    },
    {
      id: 'pbbbbbbb-0000-4000-8000-000000000001',
      code: 'CLI-001',
      name: 'Client Tenant B',
      is_active: true,
      is_deleted: false,
      tenant_id: TENANT_B,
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
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    const parsedBody = bodyText ? JSON.parse(bodyText) : null;

    if (url.pathname === '/auth/v1/user') {
      const auth = headers.get('authorization') || '';
      if (auth.includes('token-owner-a')) {
        return jsonResponse({ id: 'aaaa1111-1111-4111-8111-111111111111', email: 'owner.a@oliverpa.tn' });
      }
      if (auth.includes('token-super')) {
        return jsonResponse({ id: 'cccc3333-3333-4333-8333-333333333333', email: 'super@oliverpa.tn' });
      }
      return jsonResponse({ message: 'Invalid token' }, 401);
    }

    if (url.pathname === '/auth/v1/admin/users' && method === 'POST') {
      return jsonResponse({
        id: 'dddd4444-4444-4444-8444-444444444444',
        email: parsedBody.email,
      });
    }

    if (url.pathname.startsWith('/rest/v1/rpc/log_audit_event')) {
      return jsonResponse({ code: 'PGRST202', message: 'Could not find the function public.log_audit_event' }, 404);
    }

    if (url.pathname.startsWith('/rest/v1/rpc/get_next_bon_number')) {
      return jsonResponse('BON-REC-2026-0001');
    }

    if (url.pathname === '/rest/v1/audit_logs' && method === 'POST') {
      const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
      recordedAuditPayloads.push(...rows);
      if (typeof rows[0]?.details === 'string') {
        return jsonResponse(
          {
            code: '42804',
            message: 'column "details" is of type jsonb but expression is of type text',
          },
          400
        );
      }
      return jsonResponse(rows, 201);
    }

    if (url.pathname === '/rest/v1/tenants') {
      return postgrestResponse(applyPostgrestFilters(mockTenants, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/tenant_subscriptions') {
      return postgrestResponse(applyPostgrestFilters(mockSubscriptions, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/tenant_settings') {
      return postgrestResponse(applyPostgrestFilters(mockTenantSettings, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/platform_admins') {
      return postgrestResponse(applyPostgrestFilters(mockPlatformAdmins, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/tenant_api_keys') {
      if (method === 'PATCH') return jsonResponse([]);
      return postgrestResponse(applyPostgrestFilters(mockApiKeys, url.searchParams), headers, method);
    }
    if (url.pathname === '/rest/v1/tenant_memberships') {
      if (method === 'GET' || method === 'HEAD') {
        return postgrestResponse(applyPostgrestFilters(mockMemberships, url.searchParams), headers, method);
      }
      if (method === 'POST') {
        const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
        recordedMembershipUpserts.push(...rows);
        mockMemberships.push(...rows);
        return jsonResponse(rows, 201);
      }
    }

    if (url.pathname === '/rest/v1/profiles') {
      if (method === 'GET' || method === 'HEAD') {
        const filtered = applyPostgrestFilters(mockProfiles, url.searchParams);
        return postgrestResponse(filtered, headers, method);
      }
      if (method === 'POST') {
        const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
        recordedProfileInserts.push(...rows);
        mockProfiles.push(rows[0]);
        return jsonResponse(rows[0], 201);
      }
      if (method === 'PATCH') {
        return jsonResponse({ ...mockProfiles[0], ...parsedBody });
      }
    }

    if (url.pathname === '/rest/v1/tanks') {
      return postgrestResponse(applyPostgrestFilters(mockTanks, url.searchParams), headers, method);
    }

    if (url.pathname === '/rest/v1/tank_movements') {
      if (method === 'GET') {
        return jsonResponse([]);
      }
      if (method === 'POST') {
        const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
        recordedMovementInserts.push(...rows);
        return jsonResponse(rows, 201);
      }
    }

    if (url.pathname === '/rest/v1/parties') {
      return postgrestResponse(applyPostgrestFilters(mockParties, url.searchParams), headers, method);
    }

    if (url.pathname === '/rest/v1/operations' && method === 'POST') {
      const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
      recordedOperationInserts.push(...rows);
      return jsonResponse(rows, 201);
    }

    if (url.pathname === '/rest/v1/movements' && method === 'POST') {
      return jsonResponse(parsedBody, 201);
    }

    return jsonResponse({ error: `Unhandled mock URL: ${method} ${url.pathname}` }, 500);
  }) as any;

  try {
    // 1. Tenant A owner GET /api/admin/users receives ONLY TENANT_A users (even if querying TENANT_B)
    const getA = createMockResponse();
    await adminUsersHandler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer token-owner-a' },
        query: { tenant_id: TENANT_B },
      },
      getA.res
    );
    assert.equal(getA.getStatus(), 200);
    assert.equal(getA.getBody().users.length, 2);
    assert.ok(getA.getBody().users.every((u: any) => u.tenant_id === TENANT_A));

    // 2. Tenant A owner POST creating user inside TENANT_B -> 403 Forbidden
    const postCross = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner-a' },
        body: {
          email: 'new@oliverpa.tn',
          password: 'Password123!',
          display_name: 'New Op',
          username: 'new.op',
          role: 'operateur',
          tenant_id: TENANT_B,
        },
      },
      postCross.res
    );
    assert.equal(postCross.getStatus(), 403);

    // 3. Tenant A owner PATCH targeting TENANT_B user -> 403 Forbidden
    const patchCross = createMockResponse();
    await adminUsersHandler(
      {
        method: 'PATCH',
        headers: { authorization: 'Bearer token-owner-a' },
        body: {
          id: '22222222-2222-4222-8222-222222222222',
          display_name: 'Hacked User B',
        },
      },
      patchCross.res
    );
    assert.equal(patchCross.getStatus(), 403);

    // 4. Tenant A owner creates valid CASHIER inside TENANT_A + exercises tenant_memberships & audit_logs JSONB fallback
    const postValid = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner-a' },
        body: {
          email: 'cashier.a2@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Caissier A2',
          username: 'cashier.a2',
          role: 'operateur',
          tenant_role: 'CASHIER',
        },
      },
      postValid.res
    );
    assert.equal(postValid.getStatus(), 201);
    assert.equal(recordedProfileInserts[0].tenant_id, TENANT_A);
    assert.equal(recordedProfileInserts[0].tenant_role, 'CASHIER');
    assert.equal(recordedProfileInserts[0].is_super_admin, false);
    assert.equal(recordedMembershipUpserts[0].tenant_id, TENANT_A);
    assert.equal(recordedMembershipUpserts[0].role, 'CASHIER');
    assert.ok(
      recordedAuditPayloads.some((p) => typeof p.details === 'object' && typeof p.details.message === 'string'),
      'Expected audit_logs fallback to retry with JSONB { message } object'
    );

    // 5. Enforcing max_users=3 quota: TENANT_A now has 3 active users -> 4th active creation returns 403
    const postQuota = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner-a' },
        body: {
          email: 'fourth@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Fourth User',
          username: 'fourth.a',
          role: 'operateur',
        },
      },
      postQuota.res
    );
    assert.equal(postQuota.getStatus(), 403);

    // 6. Platform Admin (platform_admins) CAN query TENANT_B users
    const getSuperB = createMockResponse();
    await adminUsersHandler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer token-super' },
        query: { tenant_id: TENANT_B },
      },
      getSuperB.res
    );
    assert.equal(getSuperB.getStatus(), 200);
    assert.equal(getSuperB.getBody().users.length, 1);
    assert.equal(getSuperB.getBody().users[0].tenant_id, TENANT_B);

    // 7. /api/movement: global API key with ambiguous code C01 across tenants without x-tenant-id -> 400
    const movAmbig = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: { 'x-api-key': 'mock-movement-secret-key' },
        body: {
          cuve_id: 'C01',
          client_id: 'CLI-001',
          quantite: 500,
          type_mouvement: 'ENTREE',
        },
      },
      movAmbig.res
    );
    assert.equal(movAmbig.getStatus(), 400);

    // 8. /api/movement: tenant-scoped SHA-256 API key automatically binds to TENANT_A without ambiguity
    const movApiKeyTenantA = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: { 'x-api-key': tenantApiRawKey },
        body: {
          cuve_id: 'C01',
          client_id: 'CLI-001',
          quantite: 120,
          type_mouvement: 'ENTREE',
        },
      },
      movApiKeyTenantA.res
    );
    assert.equal(movApiKeyTenantA.getStatus(), 200);
    assert.equal(recordedOperationInserts[0].tenant_id, TENANT_A);
    assert.equal(recordedMovementInserts[0].tenant_id, TENANT_A);

    // 9. /api/movement: JWT caller in TENANT_A trying to inject x-tenant-id: TENANT_B -> 403
    const movSpoof = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer token-owner-a',
          'x-tenant-id': TENANT_B,
        },
        body: {
          cuve_id: 'C01',
          client_id: 'CLI-001',
          quantite: 500,
          type_mouvement: 'ENTREE',
        },
      },
      movSpoof.res
    );
    assert.equal(movSpoof.getStatus(), 403);

    // 10. /api/movement: JWT caller in TENANT_A trying to deposit into TENANT_B tank UUID -> 400 not found
    const movCrossTank = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner-a' },
        body: {
          cuve_id: 'bbbbbbbb-0000-4000-8000-000000000001',
          client_id: 'CLI-001',
          quantite: 500,
          type_mouvement: 'ENTREE',
        },
      },
      movCrossTank.res
    );
    assert.equal(movCrossTank.getStatus(), 400);

    // 11. /api/movement: Valid JWT TENANT_A movement stamps tenant_id on operations + tank_movements
    const movValid = createMockResponse();
    await movementHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner-a' },
        body: {
          cuve_id: 'C01',
          client_id: 'CLI-001',
          quantite: 250,
          type_mouvement: 'ENTREE',
        },
      },
      movValid.res
    );
    assert.equal(movValid.getStatus(), 200);
    assert.equal(recordedOperationInserts[1].tenant_id, TENANT_A);
    assert.equal(recordedMovementInserts[1].tenant_id, TENANT_A);

    console.log('✅ [Test MT-3] /api/admin/users and /api/movement enforce strict tenant_id (UUID) isolation & SaaS contracts');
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

async function testMigration014Integrity() {
  const migPath = path.resolve('supabase/migrations/014_saas_tenant_id_compatibility.sql');
  const sql = fs.readFileSync(migPath, 'utf8');
  const executableSql = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

  assert.ok(!/\bDROP\s+TABLE\b/i.test(executableSql), 'Migration 014 must never DROP TABLE');
  assert.ok(!/\bTRUNCATE\b/i.test(executableSql), 'Migration 014 must never TRUNCATE');

  const platformTables = [
    'tenants',
    'tenant_settings',
    'tenant_subscriptions',
    'tenant_memberships',
    'platform_admins',
    'platform_audit_logs',
    'security_events',
    'tenant_api_keys',
    'website_leads',
  ];
  for (const tbl of platformTables) {
    assert.ok(
      new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`, 'i').test(sql),
      `Migration 014 must ensure SaaS table public.${tbl}`
    );
  }

  const requiredHelpers = [
    '_col_is_uuid',
    '_col_is_jsonb',
    '_to_safe_audit_jsonb',
    'log_audit_event',
    'is_platform_admin',
    'is_super_admin',
    'current_tenant_id',
    'get_current_tenant_id',
    'is_tenant_active',
    'is_current_tenant_accessible',
    'get_tenant_context',
    'init_tenant_erp_defaults',
    'admin_delete_tenant_cascade',
  ];
  for (const fn of requiredHelpers) {
    assert.ok(
      new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\b`, 'i').test(sql),
      `Migration 014 must define public.${fn}`
    );
  }

  assert.ok(sql.includes("'oliverpa-assets'"), 'Migration 014 must provision oliverpa-assets storage bucket');

  const requiredRpcs = [
    'assign_reception_to_malaxeur',
    'record_reception_payment',
    'edit_olive_reception',
    'update_production_batch_oil',
    'confirm_production_batch',
    'deposit_production_to_tank',
    'edit_stock_reception',
    'record_salary_advance',
    'record_salary_payment',
    'record_purchase_payment',
    'record_sales_voucher_payment',
    'mark_sales_voucher_paid',
  ];
  for (const fn of requiredRpcs) {
    assert.ok(
      new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\b`, 'i').test(sql),
      `Migration 014 must harden operational RPC ${fn} for tenant_id`
    );
  }
  console.log('✅ [Test MT-4] Migration 014 static verification passed (SaaS schema, tenant_id UUID, all 12 RPCs)');
}

async function main() {
  await testFormatAuditDetailsText();
  await testOfflineQueueTenantIsolation();
  await testApiHandlersMultiTenantAndJsonbAudit();
  await testMigration014Integrity();
  console.log('🎉 ALL MULTI-TENANT (tenant_id UUID) & SAAS COMPATIBILITY TESTS PASSED (4/4).');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
