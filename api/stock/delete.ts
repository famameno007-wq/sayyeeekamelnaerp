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

  const cuvesPerms = profile.permissions?.CUVES || {};
  const canDelete =
    isAdmin ||
    Boolean(cuvesPerms.cancel) ||
    Boolean(cuvesPerms.delete) ||
    Boolean(cuvesPerms.edit);
  if (!canDelete) {
    return sendJson(res, 403, {
      success: false,
      error: 'Permission refusée : droit d’annulation ou suppression de stock requis.',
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

    const movementId = String(body.movementId || body.id || req?.query?.id || '').trim();
    let operationId = String(body.operationId || '').trim();

    if ((!movementId && !operationId) || movementId.length > 80 || operationId.length > 80) {
      return sendJson(res, 400, {
        success: false,
        error: "Le paramètre 'movementId' ou 'operationId' est obligatoire.",
      });
    }

    const applyScope = (q: any) => {
      if (tenantId) return q.eq('tenant_id', tenantId);
      if (huilerieId) return q.eq('huilerie_id', huilerieId);
      return q;
    };

    if (!operationId && movementId) {
      const { data: tmRow, error: tmErr } = await applyScope(
        supabase.from('tank_movements').select('id, operation_id').eq('id', movementId)
      ).maybeSingle();
      if (tmErr) {
        return sendJson(res, 500, { success: false, error: tmErr.message });
      }
      if (tmRow?.operation_id) {
        operationId = String(tmRow.operation_id);
      }
    }

    let docNumber: string | null = null;
    if (operationId) {
      const { data: opRow, error: opErr } = await applyScope(
        supabase.from('operations').select('*').eq('id', operationId)
      ).maybeSingle();
      if (opErr) {
        return sendJson(res, 500, { success: false, error: opErr.message });
      }
      if (!opRow) {
        return sendJson(res, 404, {
          success: false,
          error: 'Bon de mouvement introuvable dans votre organisation.',
        });
      }

      docNumber = opRow.doc_number || null;
      const upperDoc = String(opRow.doc_number || '').toUpperCase();
      if (upperDoc.startsWith('BON-VTE') || String(opRow.notes || '').startsWith('Sortie Vente ')) {
        return sendJson(res, 409, {
          success: false,
          error: `Ce prélèvement est lié au bon de vente ${opRow.doc_number || ''}. Veuillez le gérer depuis le module « Bon de vente ».`,
        });
      }

      const { error: delTmErr } = await applyScope(
        supabase.from('tank_movements').delete().eq('operation_id', operationId)
      );
      if (delTmErr) {
        return sendJson(res, 500, { success: false, error: delTmErr.message });
      }

      const { error: delOpErr } = await applyScope(
        supabase.from('operations').delete().eq('id', operationId)
      );
      if (delOpErr) {
        return sendJson(res, 500, { success: false, error: delOpErr.message });
      }
    } else {
      const { data: delRows, error: delSingleErr } = await applyScope(
        supabase.from('tank_movements').delete().eq('id', movementId).select('id')
      );
      if (delSingleErr) {
        return sendJson(res, 500, { success: false, error: delSingleErr.message });
      }
      if (!delRows || delRows.length === 0) {
        return sendJson(res, 404, {
          success: false,
          error: 'Mouvement introuvable dans votre organisation.',
        });
      }
    }

    // Best-effort audit log
    const auditDetails = `Suppression définitive du bon ${docNumber || operationId || movementId}`;
    try {
      const auditBase: Record<string, any> = {
        id: randomUUID(),
        user_id: profile.id,
        user_name: profile.display_name,
        action: 'SUPPRESSION_MOUVEMENT',
        module: 'operations',
        record_id: operationId || movementId,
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
      id: movementId || operationId,
      operation_id: operationId || null,
      doc_number: docNumber,
    });
  } catch (err: any) {
    return sendJson(res, 500, {
      success: false,
      error: err?.message || 'Erreur serveur lors de la suppression du bon de stock.',
    });
  }
}
