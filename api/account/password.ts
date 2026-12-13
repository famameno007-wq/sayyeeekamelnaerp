import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const MAX_BODY_BYTES = 64 * 1024;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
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

function getServerSupabaseConfig(): {
  url: string;
  anonKey: string;
  serviceKey: string;
  adminClient: any | null;
  missingVars: string[];
} {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/rest\/v1\/?$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ''
  ).trim();

  const missingVars: string[] = [];
  if (!url) missingVars.push('SUPABASE_URL');
  if (!serviceKey) missingVars.push('SUPABASE_SERVICE_ROLE_KEY');

  if (missingVars.length > 0) {
    return { url, anonKey, serviceKey, adminClient: null, missingVars };
  }

  return {
    url,
    anonKey,
    serviceKey,
    adminClient: createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
    missingVars: [],
  };
}

async function writePasswordChangeAuditLog(
  adminClient: any,
  params: {
    userId: string | null;
    userName: string;
    recordId: string;
    tenantId: string;
  }
): Promise<void> {
  if (!UUID_RE.test(params.tenantId)) return;
  const details = 'Changement de mot de passe effectué par l’utilisateur (Paramètres > Sécurité).';
  try {
    const { error: rpcErr } = await adminClient.rpc('log_audit_event', {
      p_action: 'CHANGEMENT_MOT_DE_PASSE',
      p_module: 'SETTINGS',
      p_record_id: params.recordId,
      p_details: details,
      p_user_name: params.userName,
      p_tenant_id: params.tenantId,
    });
    if (!rpcErr) return;

    const baseRow: Record<string, any> = {
      id: randomUUID(),
      user_name: params.userName,
      action: 'CHANGEMENT_MOT_DE_PASSE',
      module: 'SETTINGS',
      record_id: params.recordId,
      tenant_id: params.tenantId,
    };
    if (params.userId) baseRow.user_id = params.userId;

    const { error: insErr } = await adminClient
      .from('audit_logs')
      .insert([{ ...baseRow, details }]);
    if (insErr && /jsonb|json/i.test(insErr.message || '')) {
      await adminClient
        .from('audit_logs')
        .insert([{ ...baseRow, details: { message: details } }]);
    }
  } catch {
    // Non-blocking audit log
  }
}

export default async function handler(req: any, res: any) {
  if (req?.method === 'OPTIONS') {
    if (typeof res?.setHeader === 'function') {
      res.setHeader('Allow', 'POST, OPTIONS');
    }
    res.statusCode = 204;
    return res.end();
  }

  if (req?.method !== 'POST') {
    if (typeof res?.setHeader === 'function') {
      res.setHeader('Allow', 'POST, OPTIONS');
    }
    return sendJson(res, 405, {
      success: false,
      error: `Méthode ${req?.method || 'INCONNUE'} non autorisée.`,
    });
  }

  try {
    const { url, anonKey, serviceKey, adminClient, missingVars } = getServerSupabaseConfig();
    if (!adminClient) {
      return sendJson(res, 503, {
        success: false,
        code: 'MISSING_SERVER_CONFIG',
        error: `Configuration serveur manquante (${missingVars.join(', ')}).`,
        missing_vars: missingVars,
      });
    }

    const authHeader = String(req?.headers?.authorization || req?.headers?.Authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return sendJson(res, 401, {
        success: false,
        error: 'Session authentifiée requise.',
      });
    }

    const { data: userData, error: userErr } = await adminClient.auth.getUser(token);
    if (userErr || !userData?.user) {
      return sendJson(res, 401, {
        success: false,
        error: 'Session invalide ou expirée. Veuillez vous reconnecter.',
      });
    }

    const authUser = userData.user;
    const authUid = authUser.id;
    const authEmail = String(authUser.email || '').trim().toLowerCase();
    if (!authEmail) {
      return sendJson(res, 400, {
        success: false,
        error: 'Aucune adresse email associée à ce compte utilisateur.',
      });
    }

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

    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!currentPassword || currentPassword.length > MAX_PASSWORD_LENGTH) {
      return sendJson(res, 400, {
        success: false,
        error: 'Veuillez saisir votre ancien mot de passe.',
      });
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > MAX_PASSWORD_LENGTH) {
      return sendJson(res, 400, {
        success: false,
        error: `Le nouveau mot de passe doit contenir entre ${MIN_PASSWORD_LENGTH} et ${MAX_PASSWORD_LENGTH} caractères.`,
      });
    }
    if (newPassword !== confirmPassword) {
      return sendJson(res, 400, {
        success: false,
        error: 'La confirmation ne correspond pas au nouveau mot de passe.',
      });
    }
    if (newPassword === currentPassword) {
      return sendJson(res, 400, {
        success: false,
        error: 'Le nouveau mot de passe doit être différent de l’ancien.',
      });
    }

    // Verify caller profile & active status (any active user can change their own password)
    const [{ data: paRow }, { data: profileRows, error: profErr }] = await Promise.all([
      adminClient
        .from('platform_admins')
        .select('id, display_name, is_active')
        .eq('auth_user_id', authUid)
        .eq('is_active', true)
        .maybeSingle(),
      adminClient.from('profiles').select('*').eq('auth_user_id', authUid).limit(1),
    ]);

    if (profErr) {
      console.error('Profile lookup error during password change:', profErr.message);
      return sendJson(res, 500, {
        success: false,
        error: 'Erreur lors de la vérification du profil utilisateur.',
      });
    }

    const profile = Array.isArray(profileRows) ? profileRows[0] : null;
    if (!paRow) {
      if (!profile || profile.is_active === false) {
        return sendJson(res, 403, {
          success: false,
          error: 'Compte utilisateur inactif ou introuvable.',
        });
      }
      if (profile.tenant_id && UUID_RE.test(profile.tenant_id)) {
        const { data: memRow } = await adminClient
          .from('tenant_memberships')
          .select('is_active')
          .eq('auth_user_id', authUid)
          .eq('tenant_id', profile.tenant_id)
          .maybeSingle();
        if (memRow && memRow.is_active === false) {
          return sendJson(res, 403, {
            success: false,
            error: 'Accès utilisateur désactivé pour cette organisation.',
          });
        }
      }
    }

    // Verify old password using an isolated ephemeral client (never touches caller session)
    const verifyClient = createClient(url, anonKey || serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: verifyData, error: verifyErr } = await verifyClient.auth.signInWithPassword({
      email: authEmail,
      password: currentPassword,
    });

    if (verifyErr || !verifyData?.user || verifyData.user.id !== authUid) {
      return sendJson(res, 401, {
        success: false,
        code: 'INVALID_CURRENT_PASSWORD',
        error: 'L’ancien mot de passe est incorrect.',
      });
    }

    // Directly update password via Admin API without sending any email confirmation
    const { error: updateErr } = await adminClient.auth.admin.updateUserById(authUid, {
      password: newPassword,
    });

    if (updateErr) {
      console.error('Supabase Auth password update error:', updateErr.message);
      return sendJson(res, 400, {
        success: false,
        error:
          updateErr.message ||
          'Impossible d’enregistrer le nouveau mot de passe. Vérifiez la complexité requise.',
      });
    }

    if (profile?.tenant_id) {
      await writePasswordChangeAuditLog(adminClient, {
        userId: profile?.id || null,
        userName: profile?.display_name || paRow?.display_name || authEmail,
        recordId: String(profile?.id || authUid),
        tenantId: String(profile.tenant_id),
      });
    }

    return sendJson(res, 200, {
      success: true,
      message: 'Mot de passe modifié et enregistré avec succès.',
    });
  } catch (err: any) {
    console.error('Unhandled /api/account/password error:', err?.message || err);
    return sendJson(res, 500, {
      success: false,
      error: 'Erreur serveur interne lors du changement de mot de passe.',
    });
  }
}
