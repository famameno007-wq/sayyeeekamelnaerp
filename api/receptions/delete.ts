import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const MAX_BODY_BYTES = 32 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function getAdminSupabaseClient() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/rest\/v1\/?$/, '');
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ''
  ).trim();
  if (!url || !key) {
    return null;
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function extractBearerToken(req: any): string {
  const rawAuth = String(req?.headers?.authorization || req?.headers?.Authorization || '').trim();
  return rawAuth.startsWith('Bearer ') ? rawAuth.slice(7).trim() : '';
}

function isMissingRelationErr(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
}

async function isTenantActiveOnServer(supabase: any, tenantId: string): Promise<boolean> {
  if (!UUID_RE.test(tenantId)) return false;

  const { data: tenant, error: tErr } = await supabase
    .from('tenants')
    .select('id, status, is_active, deleted_at')
    .eq('id', tenantId)
    .maybeSingle();

  if (tErr || !tenant) return false;
  if (tenant.deleted_at || tenant.is_active === false) return false;
  if (!['ACTIVE', 'TRIAL'].includes(String(tenant.status || '').toUpperCase())) return false;

  const { data: sub, error: sErr } = await supabase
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

export default async function handler(req: any, res: any) {
  if (req?.method !== 'POST' && req?.method !== 'DELETE') {
    return sendJson(res, 405, { success: false, error: 'Méthode POST ou DELETE requise.' });
  }

  const supabase = getAdminSupabaseClient();
  if (!supabase) {
    return sendJson(res, 503, {
      success: false,
      error: 'Service de suppression serveur non configuré (clé service absente).',
    });
  }

  const bearerToken = extractBearerToken(req);
  if (!bearerToken) {
    return sendJson(res, 401, { success: false, error: 'Authentification requise.' });
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser(bearerToken);
  if (userErr || !userData?.user) {
    return sendJson(res, 401, { success: false, error: 'Session utilisateur invalide.' });
  }

  const { data: rows, error: profErr } = await supabase
    .from('profiles')
    .select('*')
    .eq('auth_user_id', userData.user.id)
    .limit(1);

  if (profErr) {
    return sendJson(res, 500, {
      success: false,
      error: 'Erreur vérification du profil utilisateur.',
    });
  }

  const profile = Array.isArray(rows) ? rows[0] : null;
  if (!profile || profile.is_active === false) {
    return sendJson(res, 403, { success: false, error: 'Profil utilisateur inactif.' });
  }

  const tenantId = profile.tenant_id ? String(profile.tenant_id).trim() : null;
  const huilerieId = profile.huilerie_id ? String(profile.huilerie_id).trim() : null;

  let isAdmin = String(profile.role || '').toLowerCase() === 'admin';
  if (tenantId && UUID_RE.test(tenantId)) {
    const { data: memRow } = await supabase
      .from('tenant_memberships')
      .select('role, is_active')
      .eq('auth_user_id', userData.user.id)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (!memRow || memRow.is_active === false) {
      return sendJson(res, 403, { success: false, error: 'Adhésion organisation inactive.' });
    }
    const memRole = String(memRow.role || '').toUpperCase();
    if (['OWNER', 'TENANT_ADMIN', 'ADMIN'].includes(memRole)) {
      isAdmin = true;
    }

    const activeTenant = await isTenantActiveOnServer(supabase, tenantId);
    if (!activeTenant) {
      return sendJson(res, 403, {
        success: false,
        error: 'Organisation suspendue ou abonnement expiré.',
      });
    }
  }

  const recPerms = profile.permissions?.RECEPTIONS || {};
  const canDelete = isAdmin || Boolean(recPerms.delete) || Boolean(recPerms.edit);
  if (!canDelete) {
    return sendJson(res, 403, {
      success: false,
      error: 'Permission refusée : droit de suppression des bons de réception requis.',
    });
  }

  try {
    let body: Record<string, any> = {};
    try {
      body = await readJsonBody(req);
    } catch (parseErr: any) {
      if (parseErr?.statusCode === 413) {
        return sendJson(res, 413, { success: false, error: 'Requête trop volumineuse.' });
      }
      return sendJson(res, 400, { success: false, error: 'Corps JSON invalide.' });
    }

    const receptionId = String(body.receptionId || body.id || req?.query?.id || '').trim();
    if (!receptionId || receptionId.length > 80 || /[\u0000-\u001f]/.test(receptionId)) {
      return sendJson(res, 400, {
        success: false,
        error: "Le paramètre 'receptionId' est obligatoire.",
      });
    }

    let recQuery = supabase.from('olive_receptions').select('*').eq('id', receptionId);
    if (tenantId) {
      recQuery = recQuery.eq('tenant_id', tenantId);
    } else if (huilerieId) {
      recQuery = recQuery.eq('huilerie_id', huilerieId);
    }

    const { data: rec, error: recFindErr } = await recQuery.maybeSingle();
    if (recFindErr) {
      return sendJson(res, 500, { success: false, error: recFindErr.message });
    }
    if (!rec) {
      return sendJson(res, 404, {
        success: false,
        error: 'Bon de réception introuvable dans votre organisation.',
      });
    }

    const applyScope = (q: any) => {
      if (tenantId) return q.eq('tenant_id', tenantId);
      if (huilerieId) return q.eq('huilerie_id', huilerieId);
      return q;
    };

    // 1. Delete malaxeur occupancy history linked to this reception
    const { error: mhErr } = await applyScope(
      supabase.from('malaxeur_occupancy_history').delete().eq('reception_id', receptionId)
    );
    if (mhErr && !isMissingRelationErr(mhErr)) {
      return sendJson(res, 500, { success: false, error: mhErr.message });
    }

    // 2. Delete malaxeur assignments linked to this reception (frees malaxeurs immediately)
    const { error: maErr } = await applyScope(
      supabase.from('malaxeur_assignments').delete().eq('reception_id', receptionId)
    );
    if (maErr && !isMissingRelationErr(maErr)) {
      return sendJson(res, 500, { success: false, error: maErr.message });
    }

    // 3. Delete linked production batches
    const { error: pbErr } = await applyScope(
      supabase.from('production_batches').delete().eq('reception_id', receptionId)
    );
    if (pbErr) {
      if (/confirm[ée]|verrouill/i.test(pbErr.message || '')) {
        return sendJson(res, 409, {
          success: false,
          error:
            'Ce bon possède un lot de trituration déjà confirmé. Exécutez la migration SQL "023_delete_olive_reception.sql" dans Supabase SQL Editor pour autoriser la suppression des bons confirmés.',
        });
      }
      return sendJson(res, 500, { success: false, error: pbErr.message });
    }

    // 4. Delete linked reception payments
    const { error: payErr } = await applyScope(
      supabase.from('reception_payments').delete().eq('reception_id', receptionId)
    );
    if (payErr && !isMissingRelationErr(payErr)) {
      return sendJson(res, 500, { success: false, error: payErr.message });
    }

    // 5. Delete olive_receptions row (NEVER modifies document_sequences so ticket_number is never reused)
    const { error: delRecErr } = await applyScope(
      supabase.from('olive_receptions').delete().eq('id', receptionId)
    );
    if (delRecErr) {
      return sendJson(res, 500, { success: false, error: delRecErr.message });
    }

    // 6. Best-effort audit log
    const auditDetails = `Suppression définitive bon ${rec.ticket_number} (${rec.party_name}, ${rec.net_weight_kg} KG)`;
    try {
      const auditBase: Record<string, any> = {
        id: randomUUID(),
        user_id: profile.id,
        user_name: profile.display_name,
        action: 'SUPPRESSION_BON_OLV',
        module: 'RECEPTIONS',
        record_id: receptionId,
      };
      if (tenantId) auditBase.tenant_id = tenantId;
      else if (huilerieId) auditBase.huilerie_id = huilerieId;

      const { error: aErr } = await supabase
        .from('audit_logs')
        .insert([{ ...auditBase, details: auditDetails }]);
      if (aErr && /jsonb|json/i.test(aErr.message || '')) {
        await supabase
          .from('audit_logs')
          .insert([{ ...auditBase, details: { message: auditDetails } }]);
      }
    } catch {
      // Non-fatal audit logging failure
    }

    return sendJson(res, 200, {
      success: true,
      id: receptionId,
      ticket_number: rec.ticket_number,
    });
  } catch (err: any) {
    return sendJson(res, 500, {
      success: false,
      error: err?.message || 'Erreur serveur lors de la suppression du bon de réception.',
    });
  }
}
