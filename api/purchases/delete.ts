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

  const purchasePerms = profile.permissions?.PURCHASES || {};
  const canDelete = isAdmin || Boolean(purchasePerms.delete) || Boolean(purchasePerms.edit);
  if (!canDelete) {
    return sendJson(res, 403, {
      success: false,
      error: "Permission refusée : droit de suppression des bons d'achat requis.",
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

    const purchaseId = String(body.purchaseId || body.id || req?.query?.id || '').trim();
    if (!purchaseId || purchaseId.length > 80 || /[\u0000-\u001f]/.test(purchaseId)) {
      return sendJson(res, 400, {
        success: false,
        error: "Le paramètre 'purchaseId' est obligatoire.",
      });
    }

    const applyScope = (q: any) => {
      if (tenantId) return q.eq('tenant_id', tenantId);
      if (huilerieId) return q.eq('huilerie_id', huilerieId);
      return q;
    };

    const { data: purchase, error: findErr } = await applyScope(
      supabase.from('purchases').select('*').eq('id', purchaseId)
    ).maybeSingle();

    if (findErr) {
      return sendJson(res, 500, { success: false, error: findErr.message });
    }
    if (!purchase) {
      return sendJson(res, 404, {
        success: false,
        error: "Bon d'achat introuvable dans votre organisation.",
      });
    }

    // Compute spent money that will be restored to caisse
    let paymentsSum = 0;
    const { data: payRows, error: paySelErr } = await applyScope(
      supabase.from('purchase_payments').select('amount_tnd').eq('purchase_id', purchaseId)
    );
    if (!paySelErr && Array.isArray(payRows)) {
      paymentsSum = payRows.reduce((s: number, r: any) => s + Number(r.amount_tnd || 0), 0);
    }
    const refundedAmountTnd =
      Math.round(
        Math.max(
          paymentsSum,
          Number(purchase.paid_amount_tnd || 0),
          purchase.payment_status === 'PAYE' ? Number(purchase.total_price_tnd || 0) : 0
        ) * 1000
      ) / 1000;

    // Revert linked HUILE_VRAC tank deposit operation if present and safe
    if (purchase.item_type === 'HUILE_VRAC' && purchase.destination_tank_id && purchase.doc_number) {
      const { data: linkedOps, error: opErr } = await applyScope(
        supabase
          .from('operations')
          .select('id, status')
          .eq('type', 'ENTREE')
          .ilike('notes', `%${purchase.doc_number}%`)
      );
      if (opErr && !isMissingRelationErr(opErr)) {
        return sendJson(res, 500, { success: false, error: opErr.message });
      }
      if (Array.isArray(linkedOps) && linkedOps.length > 0) {
        for (const op of linkedOps) {
          if ((op.status || 'VALIDE') === 'VALIDE') {
            const { data: opMovs } = await applyScope(
              supabase
                .from('tank_movements')
                .select('id, tank_id, party_id, quantity, direction')
                .eq('operation_id', op.id)
                .eq('direction', 'IN')
            );
            for (const tm of opMovs || []) {
              const { data: allPartyMovs } = await applyScope(
                supabase
                  .from('tank_movements')
                  .select('direction, quantity, operations!inner(status)')
                  .eq('tank_id', tm.tank_id)
                  .eq('party_id', tm.party_id)
              );
              const partyBal = (allPartyMovs || []).reduce((acc: number, row: any) => {
                const st = row?.operations?.status || 'VALIDE';
                if (st !== 'VALIDE') return acc;
                return acc + (row.direction === 'IN' ? Number(row.quantity || 0) : -Number(row.quantity || 0));
              }, 0);
              if (partyBal < Number(tm.quantity || 0) - 0.01) {
                return sendJson(res, 409, {
                  success: false,
                  error: `Impossible de supprimer ce bon d'achat : l'huile déposée en cuve (${Number(tm.quantity || 0).toFixed(2)} L) a déjà été vendue ou transférée.`,
                });
              }
            }
          }

          const { error: delTmErr } = await applyScope(
            supabase.from('tank_movements').delete().eq('operation_id', op.id)
          );
          if (delTmErr && !isMissingRelationErr(delTmErr)) {
            return sendJson(res, 500, { success: false, error: delTmErr.message });
          }

          const { error: delOpErr } = await applyScope(
            supabase.from('operations').delete().eq('id', op.id)
          );
          if (delOpErr && !isMissingRelationErr(delOpErr)) {
            return sendJson(res, 500, { success: false, error: delOpErr.message });
          }
        }
      }
    }

    // Delete purchase_payments rows (restores spent money in Caisse/Finances)
    const { error: delPayErr } = await applyScope(
      supabase.from('purchase_payments').delete().eq('purchase_id', purchaseId)
    );
    if (delPayErr && !isMissingRelationErr(delPayErr)) {
      return sendJson(res, 500, { success: false, error: delPayErr.message });
    }

    // Delete purchases row (NEVER modifies document_sequences so doc_number is permanently retired)
    const { error: delPurErr } = await applyScope(
      supabase.from('purchases').delete().eq('id', purchaseId)
    );
    if (delPurErr) {
      return sendJson(res, 500, { success: false, error: delPurErr.message });
    }

    // Best-effort audit log
    const auditDetails = `Suppression définitive bon ${purchase.doc_number} (${purchase.supplier_name}, ${Number(purchase.total_price_tnd || 0).toFixed(3)} TND) — Montant restitué en caisse : ${refundedAmountTnd.toFixed(3)} TND`;
    try {
      const auditBase: Record<string, any> = {
        id: randomUUID(),
        user_id: profile.id,
        user_name: profile.display_name,
        action: 'SUPPRESSION_BON_ACHAT',
        module: 'PURCHASES',
        record_id: purchaseId,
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
      // Non-fatal
    }

    return sendJson(res, 200, {
      success: true,
      id: purchaseId,
      doc_number: purchase.doc_number,
      refunded_amount_tnd: refundedAmountTnd,
    });
  } catch (err: any) {
    return sendJson(res, 500, {
      success: false,
      error: err?.message || "Erreur serveur lors de la suppression du bon d'achat.",
    });
  }
}
