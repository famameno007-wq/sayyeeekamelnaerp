import assert from 'node:assert/strict';
import adminUsersHandler from '../api/admin/users';

function createMockResponse() {
  let statusCode = 200;
  let body: any = null;
  const headers: Record<string, string> = {};
  const res = {
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
    end(payload?: string) {
      if (payload) {
        try {
          body = JSON.parse(payload);
        } catch {
          body = payload;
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

function applyPostgrestFilters(rows: any[], searchParams: URLSearchParams) {
  let out = [...rows];
  for (const [k, raw] of searchParams.entries()) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) continue;
    if (raw.startsWith('eq.')) {
      const target = raw.slice(3);
      out = out.filter((r) => String(r[k] ?? '') === target);
    } else if (raw.startsWith('neq.')) {
      const target = raw.slice(4);
      out = out.filter((r) => String(r[k] ?? '') !== target);
    } else if (raw.startsWith('ilike.')) {
      const target = raw.slice(6).toLowerCase();
      out = out.filter((r) => String(r[k] ?? '').toLowerCase() === target);
    } else if (raw.startsWith('in.(') && raw.endsWith(')')) {
      const set = new Set(raw.slice(4, -1).split(',').map((s) => s.trim()));
      out = out.filter((r) => set.has(String(r[k] ?? '')));
    }
  }
  const limitVal = Number(searchParams.get('limit'));
  if (Number.isFinite(limitVal) && limitVal > 0) {
    out = out.slice(0, limitVal);
  }
  return out;
}

function jsonResponse(payload: any, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function runTests() {
  const TENANT_A = '11111111-1111-4111-8111-111111111111';
  const OWNER_AUTH_ID = 'aaaa1111-1111-4111-8111-111111111111';
  const ACTIVE_OP_AUTH_ID = 'bbbb2222-2222-4222-8222-222222222222';
  const ORPHAN_DELETED_AUTH_ID = 'cccc3333-3333-4333-8333-333333333333';
  const SOFT_DELETED_AUTH_ID = 'dddd4444-4444-4444-8444-444444444444';

  const authUsers: Array<{ id: string; email: string; deleted_at?: string | null }> = [
    { id: OWNER_AUTH_ID, email: 'owner@oliverpa.tn', deleted_at: null },
    { id: ACTIVE_OP_AUTH_ID, email: 'actif@oliverpa.tn', deleted_at: null },
    // ORPHAN_DELETED_AUTH_ID intentionally absent from authUsers (deleted directly in Supabase Auth)
    // SOFT_DELETED_AUTH_ID is soft-deleted in auth.users without profile
    { id: SOFT_DELETED_AUTH_ID, email: 'softdel@oliverpa.tn', deleted_at: '2026-12-13T00:00:00Z' },
  ];

  const profiles: any[] = [
    {
      id: 'prof-owner',
      auth_user_id: OWNER_AUTH_ID,
      email: 'owner@oliverpa.tn',
      username: 'owner',
      display_name: 'Owner',
      role: 'admin',
      tenant_role: 'OWNER',
      tenant_id: TENANT_A,
      is_active: true,
      is_super_admin: false,
      permissions: {},
    },
    {
      id: 'prof-active',
      auth_user_id: ACTIVE_OP_AUTH_ID,
      email: 'actif@oliverpa.tn',
      username: 'actif',
      display_name: 'Opérateur Actif',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_A,
      is_active: true,
      is_super_admin: false,
      permissions: {},
    },
    {
      id: 'prof-orphan',
      auth_user_id: ORPHAN_DELETED_AUTH_ID,
      email: 'deleted.in.auth@oliverpa.tn',
      username: 'deleted.in.auth',
      display_name: 'Supprimé dans Auth',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_A,
      is_active: true,
      is_super_admin: false,
      permissions: {},
    },
  ];

  const memberships: any[] = [
    { id: 'mem-1', tenant_id: TENANT_A, auth_user_id: OWNER_AUTH_ID, profile_id: 'prof-owner', role: 'OWNER', is_primary_owner: true, is_active: true },
    { id: 'mem-2', tenant_id: TENANT_A, auth_user_id: ACTIVE_OP_AUTH_ID, profile_id: 'prof-active', role: 'OPERATOR', is_primary_owner: false, is_active: true },
    { id: 'mem-3', tenant_id: TENANT_A, auth_user_id: ORPHAN_DELETED_AUTH_ID, profile_id: 'prof-orphan', role: 'OPERATOR', is_primary_owner: false, is_active: true },
  ];

  let nextAuthCounter = 1;
  const origFetch = globalThis.fetch;
  const origUrl = process.env.SUPABASE_URL;
  const origKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://mock-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const url = new URL(rawUrl);
    const method = (init?.method || 'GET').toUpperCase();
    const headers = new Headers(init?.headers || {});
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    const parsedBody = bodyText ? JSON.parse(bodyText) : null;

    if (url.pathname === '/auth/v1/user') {
      return jsonResponse({ id: OWNER_AUTH_ID, email: 'owner@oliverpa.tn' });
    }

    if (url.pathname === '/auth/v1/admin/users' && method === 'GET') {
      return jsonResponse({ users: authUsers });
    }

    if (url.pathname.startsWith('/auth/v1/admin/users/') && method === 'GET') {
      const uid = url.pathname.split('/').pop() || '';
      if (uid === 'eeee9999-9999-4999-8999-999999999999') {
        return jsonResponse({ message: 'Transient non-404 auth lookup failure', code: 'unexpected_failure' }, 500);
      }
      const found = authUsers.find((u) => u.id === uid);
      if (!found) {
        return jsonResponse({ message: 'User not found', code: 'user_not_found' }, 404);
      }
      return jsonResponse(found);
    }

    if (url.pathname === '/auth/v1/admin/users' && method === 'POST') {
      const targetEmail = String(parsedBody.email || '').trim().toLowerCase();
      const exists = authUsers.find((u) => u.email.toLowerCase() === targetEmail);
      if (exists) {
        return jsonResponse(
          { message: 'A user with this email address has already been registered', code: 'email_exists' },
          422
        );
      }
      const id = `eeee0000-0000-4000-8000-00000000000${nextAuthCounter++}`;
      const created = { id, email: targetEmail, deleted_at: null };
      authUsers.push(created);
      return jsonResponse(created);
    }

    if (url.pathname.startsWith('/auth/v1/admin/users/') && method === 'DELETE') {
      const uid = url.pathname.split('/').pop() || '';
      const idx = authUsers.findIndex((u) => u.id === uid);
      if (idx === -1) {
        return jsonResponse({ message: 'User not found', code: 'user_not_found' }, 404);
      }
      const [removed] = authUsers.splice(idx, 1);
      return jsonResponse(removed);
    }

    if (url.pathname === '/rest/v1/tenants') {
      return jsonResponse([{ id: TENANT_A, status: 'ACTIVE', is_active: true, deleted_at: null }]);
    }
    if (url.pathname === '/rest/v1/tenant_subscriptions') {
      return jsonResponse([{ tenant_id: TENANT_A, status: 'ACTIVE', grace_period_days: 7 }]);
    }
    if (url.pathname === '/rest/v1/tenant_settings') {
      return jsonResponse([{ tenant_id: TENANT_A, max_users: 10 }]);
    }
    if (url.pathname === '/rest/v1/platform_admins') {
      return jsonResponse([]);
    }
    if (url.pathname === '/rest/v1/rpc/log_audit_event') {
      return jsonResponse('ok');
    }
    if (url.pathname === '/rest/v1/tenant_memberships') {
      if (method === 'GET' || method === 'HEAD') {
        const filtered = applyPostgrestFilters(memberships, url.searchParams);
        if (headers.get('prefer')?.includes('count=exact')) {
          return new Response(method === 'HEAD' ? null : JSON.stringify(filtered), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Range': `0-${filtered.length}/${filtered.length}`,
            },
          });
        }
        return jsonResponse(filtered);
      }
      if (method === 'POST') {
        const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
        for (const r of rows) {
          const existingIdx = memberships.findIndex((m) => m.auth_user_id === r.auth_user_id);
          if (existingIdx >= 0) memberships[existingIdx] = { ...memberships[existingIdx], ...r };
          else memberships.push({ id: `mem-${memberships.length + 1}`, ...r });
        }
        return jsonResponse(rows, 201);
      }
      if (method === 'DELETE') {
        const toDel = new Set(applyPostgrestFilters(memberships, url.searchParams).map((m) => m.id));
        for (let i = memberships.length - 1; i >= 0; i -= 1) {
          if (toDel.has(memberships[i].id)) memberships.splice(i, 1);
        }
        return jsonResponse([]);
      }
    }

    if (url.pathname === '/rest/v1/profiles') {
      if (method === 'GET' || method === 'HEAD') {
        const filtered = applyPostgrestFilters(profiles, url.searchParams);
        if (headers.get('prefer')?.includes('count=exact')) {
          return new Response(method === 'HEAD' ? null : JSON.stringify(filtered), {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Range': `0-${filtered.length}/${filtered.length}`,
            },
          });
        }
        if (headers.get('accept')?.includes('vnd.pgrst.object+json')) {
          return jsonResponse(filtered[0] || null);
        }
        return jsonResponse(filtered);
      }
      if (method === 'POST') {
        const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
        profiles.push(rows[0]);
        return jsonResponse(rows[0], 201);
      }
      if (method === 'PATCH') {
        const filtered = applyPostgrestFilters(profiles, url.searchParams);
        for (const p of filtered) {
          Object.assign(p, parsedBody);
        }
        return jsonResponse(filtered[0] || null);
      }
      if (method === 'DELETE') {
        const toDel = new Set(applyPostgrestFilters(profiles, url.searchParams).map((p) => p.id));
        for (let i = profiles.length - 1; i >= 0; i -= 1) {
          if (toDel.has(profiles[i].id)) profiles.splice(i, 1);
        }
        return jsonResponse([]);
      }
    }

    return jsonResponse({ error: `Unhandled mock: ${method} ${url.pathname}` }, 500);
  }) as any;

  try {
    // 1. Active user email CANNOT be reused (must reject with 409)
    const dupActive = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner' },
        body: {
          email: 'actif@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Doublon Actif',
          username: 'autre',
          role: 'operateur',
        },
      },
      dupActive.res
    );
    assert.equal(dupActive.getStatus(), 409);

    // 2. User deleted from Auth (orphan left in profiles) -> POST with SAME email & username succeeds!
    const recreateFromAuthOrphan = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner' },
        body: {
          email: 'deleted.in.auth@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Recréé Après Auth Delete',
          username: 'deleted.in.auth',
          role: 'operateur',
        },
      },
      recreateFromAuthOrphan.res
    );
    assert.equal(recreateFromAuthOrphan.getStatus(), 201);
    assert.equal(profiles.filter((p) => p.email === 'deleted.in.auth@oliverpa.tn').length, 1);

    // 3. Soft-deleted Auth user (auth.users.deleted_at != null, no profile) -> hard-deleted & recreated cleanly
    const recreateFromSoftDel = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner' },
        body: {
          email: 'softdel@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Recréé Soft Delete',
          username: 'softdel',
          role: 'operateur',
        },
      },
      recreateFromSoftDel.res
    );
    assert.equal(recreateFromSoftDel.getStatus(), 201);
    const softRecreatedAuth = authUsers.find((u) => u.email === 'softdel@oliverpa.tn');
    assert.ok(softRecreatedAuth && !softRecreatedAuth.deleted_at);

    // 4. DELETE /api/admin/users cannot delete self or last active OWNER
    const delSelf = createMockResponse();
    await adminUsersHandler(
      {
        method: 'DELETE',
        headers: { authorization: 'Bearer token-owner' },
        body: { id: 'prof-owner' },
      },
      delSelf.res
    );
    assert.equal(delSelf.getStatus(), 400);

    // 5. DELETE /api/admin/users deletes active operator from profiles + memberships + auth.users
    const delActive = createMockResponse();
    await adminUsersHandler(
      {
        method: 'DELETE',
        headers: { authorization: 'Bearer token-owner' },
        body: { id: 'prof-active' },
      },
      delActive.res
    );
    assert.equal(delActive.getStatus(), 200);
    assert.equal(profiles.some((p) => p.id === 'prof-active'), false);
    assert.equal(authUsers.some((u) => u.id === ACTIVE_OP_AUTH_ID), false);
    assert.equal(memberships.some((m) => m.auth_user_id === ACTIVE_OP_AUTH_ID), false);

    // 6. Recreating deleted operator immediately with the SAME email succeeds cleanly!
    const recreateAfterDelete = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner' },
        body: {
          email: 'actif@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Récréé Après Suppression App',
          username: 'actif',
          role: 'operateur',
        },
      },
      recreateAfterDelete.res
    );
    assert.equal(recreateAfterDelete.getStatus(), 201);

    // 7. GET /api/admin/users auto-syncs & cleans up any profile whose auth_user_id vanished from Auth
    authUsers.splice(
      authUsers.findIndex((u) => u.email === 'softdel@oliverpa.tn'),
      1
    );
    const listAfterExternalDelete = createMockResponse();
    await adminUsersHandler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer token-owner' },
      },
      listAfterExternalDelete.res
    );
    assert.equal(listAfterExternalDelete.getStatus(), 200);
    assert.equal(
      listAfterExternalDelete.getBody().users.some((u: any) => u.email === 'softdel@oliverpa.tn'),
      false
    );
    assert.equal(profiles.some((p) => p.email === 'softdel@oliverpa.tn'), false);

    // 8. Disabled (non-deleted) user email STILL cannot be reused (must reject with 409)
    profiles.push({
      id: 'prof-disabled',
      auth_user_id: 'ffff5555-5555-4555-8555-555555555555',
      email: 'disabled@oliverpa.tn',
      username: 'disabled.user',
      display_name: 'Désactivé',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_A,
      is_active: false,
      is_super_admin: false,
      permissions: {},
    });
    authUsers.push({
      id: 'ffff5555-5555-4555-8555-555555555555',
      email: 'disabled@oliverpa.tn',
      deleted_at: null,
    });
    const dupDisabled = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner' },
        body: {
          email: 'disabled@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Doublon Désactivé',
          username: 'disabled2',
          role: 'operateur',
        },
      },
      dupDisabled.res
    );
    assert.equal(dupDisabled.getStatus(), 409);

    // 9. Deleted user whose getUserById throws non-404 error falls back to listUsers -> detected as DELETED and allows recreation
    profiles.push({
      id: 'prof-fallback-del',
      auth_user_id: 'eeee9999-9999-4999-8999-999999999999',
      email: 'fallback.del@oliverpa.tn',
      username: 'fallback.del',
      display_name: 'Fallback Deleted',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_A,
      is_active: true,
      is_super_admin: false,
      permissions: {},
    });
    const recreateViaFallback = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner' },
        body: {
          email: 'fallback.del@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Fallback Recréé',
          username: 'fallback.del',
          role: 'operateur',
        },
      },
      recreateViaFallback.res
    );
    assert.equal(recreateViaFallback.getStatus(), 201);

    // 10. Unlinked profile (auth_user_id = null) + unlinked orphan Auth user with same email -> both cleaned up and recreated
    profiles.push({
      id: 'prof-unlinked',
      auth_user_id: null,
      email: 'unlinked@oliverpa.tn',
      username: 'unlinked',
      display_name: 'Unlinked Profile',
      role: 'operateur',
      tenant_role: 'OPERATOR',
      tenant_id: TENANT_A,
      is_active: true,
      is_super_admin: false,
      permissions: {},
    });
    authUsers.push({
      id: '9999aaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      email: 'unlinked@oliverpa.tn',
      deleted_at: null,
    });
    const recreateUnlinked = createMockResponse();
    await adminUsersHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token-owner' },
        body: {
          email: 'unlinked@oliverpa.tn',
          password: 'Password123!',
          display_name: 'Unlinked Recréé',
          username: 'unlinked',
          role: 'operateur',
        },
      },
      recreateUnlinked.res
    );
    assert.equal(recreateUnlinked.getStatus(), 201);

    console.log('✅ Tous les tests suppression & recréation utilisateur (sync Auth + Profiles + Email unique actif) sont VALIDÉS.');
  } finally {
    globalThis.fetch = origFetch;
    if (origUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origUrl;
    if (origKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = origKey;
  }
}

runTests().catch((err) => {
  console.error('❌ Test user delete/recreate failed:', err);
  process.exit(1);
});
