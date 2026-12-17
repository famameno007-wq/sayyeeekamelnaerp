/**
 * Client Supabase officiel pour OLIVERPA ERP
 * Source unique de vérité PostgreSQL — aucune clé ni URL codée en dur.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { sanitizeSafeUrl } from '../lib/sanitize';

const getEnv = (key: string): string => {
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env && (import.meta as any).env[key]) {
      return String((import.meta as any).env[key]).trim();
    }
  } catch {
    // ignore
  }
  try {
    if (typeof process !== 'undefined' && process.env && process.env[key]) {
      return String(process.env[key]).trim();
    }
  } catch {
    // ignore
  }
  return '';
};

const rawUrl = getEnv('VITE_SUPABASE_URL') || getEnv('SUPABASE_URL');
export const SUPABASE_URL = rawUrl.replace(/\/rest\/v1\/?$/, '');
export const SUPABASE_ANON_KEY = getEnv('VITE_SUPABASE_ANON_KEY') || getEnv('SUPABASE_ANON_KEY');

export const isSupabaseConfigured = Boolean(
  SUPABASE_URL &&
    SUPABASE_ANON_KEY &&
    SUPABASE_URL.startsWith('http') &&
    !SUPABASE_URL.includes('YOUR_SUPABASE')
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'Configuration Supabase manquante : définissez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY dans les variables d’environnement.'
    );
  }
  return supabase;
}

export interface SupabaseHealth {
  configured: boolean;
  connected: boolean;
  canRead: boolean;
  canWrite: boolean;
  url: string;
  lastChecked: string;
  error?: string;
  rlsWarning?: string;
}

export function ensureUuid(id: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return id;
  }
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  const hex = Math.abs(hash).toString(16).padStart(8, '0');
  const nowHex = Date.now().toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-1234-4567-89ab-${nowHex.slice(-12)}`;
}

export async function checkSupabaseConnection(): Promise<SupabaseHealth> {
  if (!supabase) {
    return {
      configured: false,
      connected: false,
      canRead: false,
      canWrite: false,
      url: '',
      lastChecked: new Date().toISOString(),
      error: 'Variables VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY non configurées.',
    };
  }

  let canRead = false;
  let readError: string | undefined;

  try {
    const { error } = await supabase.from('tanks').select('id').limit(1);
    if (!error) {
      canRead = true;
    } else {
      readError = error.message;
    }
  } catch (err: any) {
    readError = err?.message || 'Erreur réseau Supabase';
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const isAuthenticated = Boolean(sessionData?.session);

  return {
    configured: true,
    connected: canRead,
    canRead,
    canWrite: canRead && isAuthenticated,
    url: SUPABASE_URL,
    lastChecked: new Date().toISOString(),
    error: readError,
    rlsWarning: !isAuthenticated
      ? 'Connectez-vous avec votre compte Supabase Auth pour activer les écritures protégées par RLS.'
      : undefined,
  };
}

const STOCK_PAGE_SIZE = 1000;

async function fetchStockTablePages(
  queryFactory: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: { message: string } | null }>
): Promise<{ data: any[]; error?: string }> {
  const rows: any[] = [];
  let from = 0;
  while (true) {
    const to = from + STOCK_PAGE_SIZE - 1;
    const { data, error } = await queryFactory(from, to);
    if (error) {
      return { data: [], error: error.message };
    }
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < STOCK_PAGE_SIZE) break;
    from += STOCK_PAGE_SIZE;
  }
  return { data: rows };
}

/**
 * Récupère les données du module Stock (cuves, clients, opérations, mouvements, paramètres) depuis les tables officielles Supabase.
 */
export async function fetchAllSupabaseData(): Promise<{
  cuves: any[] | null;
  clients: any[] | null;
  movements: any[] | null;
  settings: any | null;
  receptionPartyIds?: string[];
  error?: string;
}> {
  if (!supabase) {
    return { cuves: null, clients: null, movements: null, settings: null, error: 'Supabase non configuré' };
  }
  const client = supabase;
  try {
    const { data: sessionData } = await client.auth.getSession();
    const authUid = sessionData?.session?.user?.id;
    if (!authUid) {
      return { cuves: null, clients: null, movements: null, settings: null, error: 'Authentification requise' };
    }

    let resolvedTenant = '';
    try {
      const { data: profRow } = await client
        .from('profiles')
        .select('tenant_id')
        .eq('auth_user_id', authUid)
        .limit(1)
        .maybeSingle();
      resolvedTenant = String(profRow?.tenant_id || '').trim();
    } catch {
      // Non-fatal fallback
    }

    const [tRes, pRes, oRes, tmRes, initialSetRes, recPartiesRes, batchPartiesRes] = await Promise.all([
      fetchStockTablePages((from, to) =>
        client
          .from('tanks')
          .select('*')
          .or('is_deleted.is.null,is_deleted.eq.false')
          .order('code', { ascending: true })
          .range(from, to)
      ),
      fetchStockTablePages((from, to) =>
        client
          .from('parties')
          .select('*')
          .or('is_deleted.is.null,is_deleted.eq.false')
          .order('name', { ascending: true })
          .range(from, to)
      ),
      fetchStockTablePages((from, to) =>
        client
          .from('operations')
          .select('*')
          .order('operation_date', { ascending: false })
          .range(from, to)
      ),
      fetchStockTablePages((from, to) =>
        client
          .from('tank_movements')
          .select('*')
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      resolvedTenant
        ? client.from('app_settings').select('*').eq('tenant_id', resolvedTenant).limit(1).maybeSingle()
        : client.from('app_settings').select('*').limit(1).maybeSingle(),
      fetchStockTablePages((from, to) =>
        client.from('olive_receptions').select('party_id').range(from, to)
      ).catch(() => ({ data: [], error: undefined })),
      fetchStockTablePages((from, to) =>
        client.from('production_batches').select('party_id').range(from, to)
      ).catch(() => ({ data: [], error: undefined })),
    ]);

    let setRes = initialSetRes;
    if (setRes.error && resolvedTenant && /tenant_id/i.test(setRes.error.message || '')) {
      setRes = await client.from('app_settings').select('*').limit(1).maybeSingle();
    }

    const errors: string[] = [];
    if (tRes.error) errors.push(`tanks: ${tRes.error}`);
    if (pRes.error) errors.push(`parties: ${pRes.error}`);
    if (oRes.error) errors.push(`operations: ${oRes.error}`);
    if (tmRes.error) errors.push(`tank_movements: ${tmRes.error}`);
    if (setRes.error) errors.push(`app_settings: ${setRes.error.message}`);

    const cuves = tRes.error
      ? null
      : tRes.data.map((t) => ({
          id: t.id,
          numero: t.code,
          nom: t.name || t.code,
          capacite_max: Number(t.capacity),
          active: t.is_active ?? true,
          notes: t.notes || null,
          date_creation: t.created_at,
        }));

    const receptionPartyIdSet = new Set<string>();
    for (const r of recPartiesRes.data || []) {
      const pid = String(r?.party_id || '').trim();
      if (pid) receptionPartyIdSet.add(pid);
    }
    for (const pb of batchPartiesRes.data || []) {
      const pid = String(pb?.party_id || '').trim();
      if (pid) receptionPartyIdSet.add(pid);
    }

    const clients = pRes.error
      ? null
      : pRes.data.map((p) => ({
          id: p.id,
          code_client: p.code,
          nom_complet: p.name,
          telephone: p.phone || null,
          notes: p.notes || null,
          actif: p.is_active !== false && !p.is_deleted,
          is_stock_depositor:
            typeof p.is_stock_depositor === 'boolean' ? p.is_stock_depositor : undefined,
          date_creation: p.created_at,
        }));

    let movements: any[] | null = null;
    if (!oRes.error && !tmRes.error) {
      const opsMap = new Map<string, any>();
      for (const op of oRes.data) {
        opsMap.set(op.id, op);
      }

      const partyNameMap = new Map<string, string>();
      for (const p of pRes.data || []) {
        partyNameMap.set(p.id, p.name);
      }

      const tankNameMap = new Map<string, string>();
      for (const t of tRes.data || []) {
        tankNameMap.set(t.id, t.name || t.code);
      }

      const opMovementsMap = new Map<string, any[]>();
      for (const tm of tmRes.data) {
        const list = opMovementsMap.get(tm.operation_id) || [];
        list.push(tm);
        opMovementsMap.set(tm.operation_id, list);
      }

      movements = tmRes.data.map((tm) => {
        const op = opsMap.get(tm.operation_id) || {};
        const peerMvts = opMovementsMap.get(tm.operation_id) || [];
        const outRow = peerMvts.find((m) => m.direction === 'OUT');
        const inRow = peerMvts.find((m) => m.direction === 'IN');

        const isOwnershipTransfer =
          op.type === 'TRANSFERT_PROPRIETE' ||
          (op.type === 'TRANSFERT' &&
            outRow &&
            inRow &&
            outRow.party_id &&
            inRow.party_id &&
            outRow.party_id !== inRow.party_id);

        let typeMouvement = 'ENTREE';
        if (isOwnershipTransfer) {
          typeMouvement = 'TRANSFERT_PROPRIETE';
        } else if (op.type === 'TRANSFERT') {
          typeMouvement = tm.direction === 'IN' ? 'TRANSFERT_ENTREE' : 'TRANSFERT_SORTIE';
        } else {
          typeMouvement = tm.direction === 'IN' ? 'ENTREE' : 'SORTIE';
        }

        const sourceClientId = isOwnershipTransfer ? outRow?.party_id || op.party_id : undefined;
        const destClientId = isOwnershipTransfer ? inRow?.party_id : undefined;
        const sourceCuveId = isOwnershipTransfer
          ? outRow?.tank_id || op.source_tank_id
          : op.source_tank_id || undefined;
        const destCuveId = isOwnershipTransfer
          ? inRow?.tank_id || op.target_tank_id || sourceCuveId
          : op.target_tank_id || undefined;

        return {
          id: tm.id,
          operation_id: tm.operation_id,
          numero_bon: op.doc_number || `BON-${String(tm.id).slice(0, 8)}`,
          type_mouvement: typeMouvement,
          cuve_id: tm.tank_id,
          client_id: tm.party_id || op.party_id,
          quantite: Number(tm.quantity || 0),
          acidite: null,
          date_mouvement: op.operation_date || tm.created_at,
          motif: op.notes || tm.notes || null,
          observations: tm.notes || null,
          utilisateur: op.operator || 'Personnel Huilerie',
          est_annule: op.status === 'ANNULE',
          source_client_id: sourceClientId,
          source_client_nom: sourceClientId ? partyNameMap.get(sourceClientId) : undefined,
          dest_client_id: destClientId,
          dest_client_nom: destClientId ? partyNameMap.get(destClientId) : undefined,
          source_cuve_id: sourceCuveId,
          source_cuve_nom: sourceCuveId ? tankNameMap.get(sourceCuveId) : undefined,
          dest_cuve_id: destCuveId,
          dest_cuve_nom: destCuveId ? tankNameMap.get(destCuveId) : undefined,
          reference_piece: op.doc_number || undefined,
        };
      });
    }

    let settings: any = null;
    if (!setRes.error && setRes.data) {
      const s = setRes.data;
      settings = {
        nomEntreprise: s.company_name || 'OLIVERPA',
        sousTitreArabe: s.arabic_subtitle || 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
        precisionDecimales: Number(s.settings_json?.precisionDecimales ?? 1),
        unite: s.unit || 'L',
        contactTelephone: s.phone || '+216 98 000 000',
        adresse: s.address || 'Route Principale des Oliviers - Tunisie',
        email: s.email || s.settings_json?.email || '',
        website: s.website || s.settings_json?.website || '',
        alertSeuilRemplissage: Number(s.threshold || 85),
        logoUrl: sanitizeSafeUrl(s.logo_url) || undefined,
      };
    }

    return {
      cuves,
      clients,
      movements,
      settings,
      receptionPartyIds: Array.from(receptionPartyIdSet),
      error: errors.length > 0 ? errors.join(' | ') : undefined,
    };
  } catch (err: any) {
    return { cuves: null, clients: null, movements: null, settings: null, error: err?.message || 'Erreur fetchAllSupabaseData' };
  }
}

/**
 * Canal Supabase Realtime sur les tables réelles PostgreSQL
 */
export function initSupabaseRealtime(
  onDataChange: (payload: { table: string; eventType: string; newRow: any; oldRow: any }) => void
): () => void {
  if (!supabase) return () => {};
  try {
    const channel = supabase
      .channel('huilerie_jemai_realtime_sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tanks' }, (payload) => {
        onDataChange({ table: 'tanks', eventType: payload.eventType, newRow: payload.new, oldRow: payload.old });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'parties' }, (payload) => {
        onDataChange({ table: 'parties', eventType: payload.eventType, newRow: payload.new, oldRow: payload.old });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operations' }, (payload) => {
        onDataChange({ table: 'operations', eventType: payload.eventType, newRow: payload.new, oldRow: payload.old });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tank_movements' }, (payload) => {
        onDataChange({ table: 'tank_movements', eventType: payload.eventType, newRow: payload.new, oldRow: payload.old });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, (payload) => {
        onDataChange({ table: 'app_settings', eventType: payload.eventType, newRow: payload.new, oldRow: payload.old });
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  } catch (err) {
    console.warn('Realtime indisponible:', err);
    return () => {};
  }
}
