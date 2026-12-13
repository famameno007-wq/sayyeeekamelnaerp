import { createClient } from '@supabase/supabase-js';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

const MAX_BODY_BYTES = 256 * 1024;
const MAX_QUANTITY_LITRES = 1_000_000;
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

function timingSafeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const hashA = createHash('sha256').update(a, 'utf8').digest();
  const hashB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(hashA, hashB);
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

function getMovementSupabaseClient() {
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

async function authorizeMovementCaller(
  req: any,
  supabase: any | null
): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  operatorName?: string;
  tenantId?: string;
  isApiKey?: boolean;
}> {
  if (!supabase) {
    return {
      ok: false,
      status: 503,
      error: 'Service de stockage temporairement indisponible.',
    };
  }

  const headerApiKey = String(req?.headers?.['x-api-key'] || '').trim();
  const bearerToken = extractBearerToken(req);

  // 1. Check tenant-scoped API key in public.tenant_api_keys (SHA-256 hash)
  const rawApiCandidate = headerApiKey || (bearerToken && !bearerToken.includes('.') ? bearerToken : '');
  if (rawApiCandidate) {
    const keyHash = createHash('sha256').update(rawApiCandidate, 'utf8').digest('hex');
    const { data: keyRow } = await supabase
      .from('tenant_api_keys')
      .select('id, tenant_id, name, scopes, is_active, expires_at, revoked_at')
      .eq('key_hash', keyHash)
      .eq('is_active', true)
      .is('revoked_at', null)
      .maybeSingle();

    if (keyRow) {
      if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() < Date.now()) {
        return { ok: false, status: 401, error: 'Clé API expirée.' };
      }
      const scopes = Array.isArray(keyRow.scopes) ? keyRow.scopes : [];
      if (!scopes.includes('CUVES:create') && !scopes.includes('*')) {
        return {
          ok: false,
          status: 403,
          error: 'Clé API non autorisée pour la création de mouvements (CUVES:create requis).',
        };
      }

      const { data: tSet } = await supabase
        .from('tenant_settings')
        .select('enable_api_keys')
        .eq('tenant_id', keyRow.tenant_id)
        .maybeSingle();

      if (tSet && tSet.enable_api_keys === false) {
        return {
          ok: false,
          status: 403,
          error: 'Les clés API sont désactivées pour cette organisation.',
        };
      }

      const active = await isTenantActiveOnServer(supabase, keyRow.tenant_id);
      if (!active) {
        return {
          ok: false,
          status: 403,
          error: 'Organisation inactive ou abonnement expiré.',
        };
      }

      void supabase
        .from('tenant_api_keys')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', keyRow.id);

      return {
        ok: true,
        status: 200,
        operatorName: keyRow.name ? `API (${keyRow.name})` : 'API Externe',
        tenantId: keyRow.tenant_id,
        isApiKey: true,
      };
    }

    // Fallback global MOVEMENT_API_KEY env secret (if configured for trusted integrations)
    const configuredApiKey = (process.env.MOVEMENT_API_KEY || '').trim();
    if (configuredApiKey && timingSafeEqualStrings(rawApiCandidate, configuredApiKey)) {
      return { ok: true, status: 200, isApiKey: true };
    }
  }

  // 2. Bearer Supabase User JWT
  if (!bearerToken) {
    return {
      ok: false,
      status: 401,
      error: 'Authentification requise (clé API ou jeton session valide).',
    };
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser(bearerToken);
  if (userErr || !userData?.user) {
    return {
      ok: false,
      status: 401,
      error: 'Clé API ou session utilisateur invalide.',
    };
  }

  const { data: rows, error: profErr } = await supabase
    .from('profiles')
    .select('id, display_name, role, is_active, permissions, tenant_id')
    .eq('auth_user_id', userData.user.id)
    .limit(1);

  if (profErr) {
    console.error('Movement caller profile lookup failed:', profErr.message);
    return {
      ok: false,
      status: 500,
      error: 'Erreur vérification des autorisations.',
    };
  }

  const profile = Array.isArray(rows) ? rows[0] : null;
  if (!profile || profile.is_active === false || !profile.tenant_id || !UUID_RE.test(profile.tenant_id)) {
    return { ok: false, status: 403, error: 'Profil utilisateur ou organisation inactif.' };
  }

  const { data: memRow } = await supabase
    .from('tenant_memberships')
    .select('role, is_active')
    .eq('auth_user_id', userData.user.id)
    .eq('tenant_id', profile.tenant_id)
    .maybeSingle();

  if (!memRow || memRow.is_active === false) {
    return { ok: false, status: 403, error: 'Adhésion organisation inactive.' };
  }

  const memRole = String(memRow.role || '').toUpperCase();
  const isAdmin =
    String(profile.role || '').toLowerCase() === 'admin' &&
    ['OWNER', 'TENANT_ADMIN', 'ADMIN'].includes(memRole);
  const canCreateCuves = Boolean(profile.permissions?.CUVES?.create);
  if (!isAdmin && !canCreateCuves) {
    return {
      ok: false,
      status: 403,
      error: 'Permission refusée : droit CUVES (création) requis.',
    };
  }

  const tenantActive = await isTenantActiveOnServer(supabase, profile.tenant_id);
  if (!tenantActive) {
    return {
      ok: false,
      status: 403,
      error: 'Organisation suspendue ou abonnement expiré.',
    };
  }

  return {
    ok: true,
    status: 200,
    operatorName: profile.display_name,
    tenantId: profile.tenant_id,
    isApiKey: false,
  };
}

export default async function handler(req: any, res: any) {
  if (req?.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Méthode POST requise.' });
  }

  const supabase = getMovementSupabaseClient();
  const authResult = await authorizeMovementCaller(req, supabase);
  if (!authResult.ok) {
    return sendJson(res, authResult.status, { success: false, error: authResult.error });
  }

  if (!supabase) {
    return sendJson(res, 503, {
      success: false,
      error: 'Service de stockage temporairement indisponible.',
    });
  }

  try {
    let body: Record<string, any>;
    try {
      body = await readJsonBody(req);
    } catch (parseErr: any) {
      if (parseErr?.statusCode === 413) {
        return sendJson(res, 413, { success: false, error: 'Requête trop volumineuse.' });
      }
      return sendJson(res, 400, { success: false, error: 'Corps JSON invalide.' });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendJson(res, 400, { success: false, error: 'Corps JSON invalide.' });
    }

    const rawMouv =
      body.mouvement && typeof body.mouvement === 'object' && !Array.isArray(body.mouvement)
        ? body.mouvement
        : body;

    const rawLot = String(rawMouv.cuve_id || rawMouv.cuveId || rawMouv.lot || '').trim();
    if (!rawLot || rawLot.length > 64 || /[\u0000-\u001f]/.test(rawLot)) {
      return sendJson(res, 400, {
        success: false,
        error: "Le paramètre 'cuve_id' ou 'lot' est obligatoire.",
      });
    }

    const rawQty = rawMouv.quantite !== undefined ? rawMouv.quantite : rawMouv.quantity;
    const numQty = Number(rawQty);
    if (!Number.isFinite(numQty) || numQty <= 0 || numQty > MAX_QUANTITY_LITRES) {
      return sendJson(res, 400, {
        success: false,
        error: "La quantité ('quantite') doit être comprise entre 0.01 et 1 000 000.",
      });
    }

    const rawClientId = String(rawMouv.client_id || rawMouv.clientId || '').trim();
    if (!rawClientId || rawClientId.length > 64 || /[\u0000-\u001f]/.test(rawClientId)) {
      return sendJson(res, 400, {
        success: false,
        error: "Le paramètre 'client_id' est obligatoire.",
      });
    }

    const headerTenant = String(
      req?.headers?.['x-tenant-id'] ||
        rawMouv.tenant_id ||
        rawMouv.tenantId ||
        body.tenant_id ||
        ''
    ).trim();

    if (headerTenant && !UUID_RE.test(headerTenant)) {
      return sendJson(res, 400, {
        success: false,
        error: 'Identifiant organisation (tenant_id UUID) invalide.',
      });
    }

    if (authResult.tenantId && headerTenant && headerTenant !== authResult.tenantId) {
      return sendJson(res, 403, {
        success: false,
        error: 'Accès multi-tenant refusé : organisation non autorisée.',
      });
    }

    const explicitTenant =
      authResult.tenantId ||
      headerTenant ||
      (process.env.DEFAULT_MOVEMENT_TENANT_ID || '').trim();

    if (explicitTenant && !UUID_RE.test(explicitTenant)) {
      return sendJson(res, 400, {
        success: false,
        error: 'Identifiant organisation (tenant_id UUID) invalide.',
      });
    }

    if (explicitTenant && !authResult.tenantId) {
      const tenantActive = await isTenantActiveOnServer(supabase, explicitTenant);
      if (!tenantActive) {
        return sendJson(res, 403, {
          success: false,
          error: 'Organisation inactive ou abonnement expiré.',
        });
      }
    }

    let tanksQuery = supabase.from('tanks').select('*').eq('is_deleted', false);
    if (explicitTenant) {
      tanksQuery = tanksQuery.eq('tenant_id', explicitTenant);
    }

    const { data: tanks, error: tErr } = await tanksQuery;
    if (tErr) {
      console.error('Movement tanks fetch error:', tErr.message);
      return sendJson(res, 500, { success: false, error: 'Erreur lecture des cuves.' });
    }

    const matchingCuves = (tanks || []).filter(
      (c: any) =>
        c.id === rawLot ||
        (c.code && String(c.code).trim().toUpperCase() === rawLot.toUpperCase())
    );
    if (matchingCuves.length === 0) {
      return sendJson(res, 400, {
        success: false,
        error: 'Cuve introuvable : identifiant ou code de cuve invalide.',
      });
    }
    if (matchingCuves.length > 1 && !explicitTenant) {
      return sendJson(res, 400, {
        success: false,
        error:
          "Ambiguïté multi-tenant sur ce code de cuve : précisez l'en-tête x-tenant-id (UUID) ou utilisez une clé API par tenant.",
      });
    }

    const targetCuve = matchingCuves[0];
    const tenantId = explicitTenant || String(targetCuve.tenant_id || '').trim();
    if (!tenantId || !UUID_RE.test(tenantId)) {
      return sendJson(res, 400, {
        success: false,
        error: 'tenant_id UUID introuvable pour cette cuve.',
      });
    }

    if (String(targetCuve.tenant_id || '').trim() !== tenantId) {
      return sendJson(res, 403, {
        success: false,
        error: 'Accès multi-tenant refusé sur cette cuve.',
      });
    }

    if (!targetCuve.is_active) {
      return sendJson(res, 400, {
        success: false,
        error: `La cuve '${targetCuve.name}' est désactivée. Aucun mouvement n'est autorisé.`,
      });
    }

    const rawType = String(
      rawMouv.type_mouvement || rawMouv.typeMouvement || rawMouv.type || 'ENTREE'
    ).toUpperCase();
    const isOut = rawType.includes('SORT') || rawType === 'OUT' || rawType.includes('LIVR');
    const opType = isOut ? 'SORTIE' : 'ENTREE';
    const direction = isOut ? 'OUT' : 'IN';

    const { data: tankMoves, error: tmFetchErr } = await supabase
      .from('tank_movements')
      .select('direction, quantity, party_id, operations!inner(status)')
      .eq('tank_id', targetCuve.id)
      .eq('tenant_id', tenantId)
      .eq('operations.status', 'VALIDE');

    if (tmFetchErr) {
      console.error('Movement stock check error:', tmFetchErr.message);
      return sendJson(res, 500, { success: false, error: 'Erreur lecture du stock de cuve.' });
    }

    let currentStock = 0;
    for (const tm of tankMoves || []) {
      currentStock += tm.direction === 'IN' ? Number(tm.quantity) : -Number(tm.quantity);
    }

    if (direction === 'IN') {
      const remainingCap = Math.max(0, Number(targetCuve.capacity) - currentStock);
      if (numQty > remainingCap + 0.001) {
        return sendJson(res, 400, {
          success: false,
          error: `Capacité dépassée : la cuve '${targetCuve.name}' n'a que ${remainingCap.toFixed(1)} L de libre.`,
        });
      }
    } else if (numQty > currentStock + 0.001) {
      return sendJson(res, 400, {
        success: false,
        error: `Stock insuffisant dans '${targetCuve.name}' (${currentStock.toFixed(1)} L disponibles).`,
      });
    }

    const { data: parties, error: pErr } = await supabase
      .from('parties')
      .select('id, code, name, is_active, tenant_id')
      .eq('tenant_id', tenantId)
      .eq('is_deleted', false);
    if (pErr) {
      console.error('Movement parties fetch error:', pErr.message);
      return sendJson(res, 500, { success: false, error: 'Erreur vérification du client.' });
    }

    const matchedParty = (parties || []).find(
      (p: any) =>
        p.is_active !== false &&
        (p.id === rawClientId ||
          (p.code && String(p.code).trim().toUpperCase() === rawClientId.toUpperCase()))
    );
    const partyId = matchedParty?.id;
    if (!partyId) {
      return sendJson(res, 400, {
        success: false,
        error: 'Client introuvable ou inactif pour cet identifiant dans cette organisation.',
      });
    }

    if (direction === 'OUT') {
      let partyStock = 0;
      for (const tm of tankMoves || []) {
        if (tm.party_id === partyId) {
          partyStock += tm.direction === 'IN' ? Number(tm.quantity) : -Number(tm.quantity);
        }
      }
      if (numQty > partyStock + 0.001) {
        return sendJson(res, 400, {
          success: false,
          error: `Solde client insuffisant dans '${targetCuve.name}' (${partyStock.toFixed(1)} L).`,
        });
      }
    }

    const docType = direction === 'IN' ? 'REC' : 'SOR';
    const rawDate =
      rawMouv.date_mouvement || rawMouv.dateMouvement || rawMouv.created_at || new Date().toISOString();
    const parsedDate = new Date(rawDate);
    if (Number.isNaN(parsedDate.getTime())) {
      return sendJson(res, 400, {
        success: false,
        error: 'Format de date mouvement invalide.',
      });
    }
    const dateMouvement = parsedDate.toISOString();
    const year = parsedDate.getFullYear();

    let numeroBon = String(rawMouv.numero_bon || rawMouv.numeroBon || '').trim();
    if (numeroBon) {
      if (!/^[A-Z0-9-]{4,32}$/i.test(numeroBon)) {
        return sendJson(res, 400, {
          success: false,
          error: 'Format de numéro de bon invalide.',
        });
      }
    } else {
      const seqRes = await supabase.rpc('get_next_bon_number', {
        p_type: docType,
        p_year: year,
        p_tenant_id: tenantId,
      });
      if (seqRes.error || !seqRes.data) {
        console.error('Movement bon sequence error:', seqRes.error?.message);
        return sendJson(res, 500, {
          success: false,
          error: 'Erreur lors de la génération du numéro de bon.',
        });
      }
      numeroBon = String(seqRes.data);
    }

    const roundedQty = Math.round(numQty * 100) / 100;
    const opId = randomUUID();
    const tmId = randomUUID();
    const utilisateur = String(
      authResult.operatorName || rawMouv.utilisateur || rawMouv.user || 'API Externe'
    )
      .trim()
      .slice(0, 100);
    const motif = String(
      rawMouv.motif ||
        rawMouv.reason ||
        (direction === 'IN' ? "Bon de Réception d'huile" : "Sortie d'huile")
    )
      .trim()
      .slice(0, 200);
    const observations =
      rawMouv.observations || rawMouv.note
        ? String(rawMouv.observations || rawMouv.note)
            .trim()
            .slice(0, 500)
        : null;

    const { error: opErr } = await supabase.from('operations').insert([
      {
        id: opId,
        tenant_id: tenantId,
        doc_number: numeroBon,
        type: opType,
        party_id: partyId,
        operator: utilisateur,
        total_quantity: roundedQty,
        notes: observations || motif,
        status: 'VALIDE',
        operation_date: dateMouvement,
        allocations: [{ tank_id: targetCuve.id, quantity: roundedQty }],
      },
    ]);
    if (opErr) {
      console.error('Movement operation insert error:', opErr.message);
      return sendJson(res, 500, { success: false, error: 'Erreur enregistrement opération.' });
    }

    const { error: tmErr } = await supabase.from('tank_movements').insert([
      {
        id: tmId,
        tenant_id: tenantId,
        operation_id: opId,
        tank_id: targetCuve.id,
        party_id: partyId,
        direction,
        quantity: roundedQty,
        notes: observations,
        created_at: dateMouvement,
      },
    ]);
    if (tmErr) {
      console.error('Movement tank_movement insert error:', tmErr.message);
      await supabase.from('operations').delete().eq('id', opId).eq('tenant_id', tenantId);
      return sendJson(res, 500, { success: false, error: 'Erreur enregistrement mouvement cuve.' });
    }

    try {
      const { error: legErr } = await supabase.from('movements').insert([
        {
          id: opId,
          tenant_id: tenantId,
          numero_bon: numeroBon,
          type_mouvement: opType,
          cuve_id: targetCuve.id,
          client_id: partyId,
          quantite: roundedQty,
          date_mouvement: dateMouvement,
          motif,
          observations,
          utilisateur,
          est_annule: false,
        },
      ]);
      if (legErr) console.warn('Legacy movements insert warning:', legErr.message);
    } catch {
      // Non-fatal legacy table sync
    }

    const auditDetailsText = `${opType} API de ${roundedQty} L dans ${targetCuve.name} (${numeroBon})`;
    const auditAction = direction === 'IN' ? 'ENTREE_HUILE_API' : 'SORTIE_HUILE_API';
    try {
      const { error: rpcAuditErr } = await supabase.rpc('log_audit_event', {
        p_action: auditAction,
        p_module: 'CUVES',
        p_record_id: opId,
        p_details: auditDetailsText,
        p_user_name: utilisateur,
        p_tenant_id: tenantId,
      });
      if (rpcAuditErr) {
        const auditRow = {
          id: randomUUID(),
          tenant_id: tenantId,
          user_name: utilisateur,
          action: auditAction,
          module: 'CUVES',
          record_id: opId,
        };
        const { error: logErr } = await supabase
          .from('audit_logs')
          .insert([{ ...auditRow, details: auditDetailsText }]);
        if (logErr && /jsonb|json/i.test(logErr.message || '')) {
          await supabase
            .from('audit_logs')
            .insert([{ ...auditRow, details: { message: auditDetailsText } }]);
        } else if (logErr) {
          console.warn('Movement audit log warning:', logErr.message);
        }
      }
    } catch {
      // Non-fatal audit logging failure
    }

    const nouveauStock =
      direction === 'IN' ? currentStock + roundedQty : Math.max(0, currentStock - roundedQty);
    return sendJson(res, 200, {
      success: true,
      mouvement: {
        id: opId,
        numeroBon,
        typeMouvement: opType,
        cuveId: targetCuve.id,
        clientId: partyId,
        quantite: roundedQty,
        dateMouvement,
        motif,
        observations,
        utilisateur,
        estAnnule: false,
      },
      stockActuel: nouveauStock,
      cuve: {
        id: targetCuve.id,
        numero: targetCuve.code,
        nom: targetCuve.name,
        stockActuel: nouveauStock,
      },
    });
  } catch (err: any) {
    console.error('Unhandled /api/movement error:', err);
    return sendJson(res, 500, {
      success: false,
      error: 'Erreur serveur lors du traitement du mouvement.',
    });
  }
}
