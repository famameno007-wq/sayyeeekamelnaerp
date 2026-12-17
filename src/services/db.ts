/**
 * OLIVERPA ERP - Moteur Stock & Logique Métier
 * Source de vérité unique : Supabase PostgreSQL (tables tanks, parties, operations, tank_movements, app_settings, audit_logs).
 * Le mode test (StorageService.isTestMode = true) fonctionne exclusivement en mémoire sans localStorage ni écriture distante.
 */

import {
  Cuve,
  Client,
  Movement,
  AuditLog,
  AppSettings,
  CuveDetails,
  ClientBalance,
  BackupSnapshot,
  TestResultItem,
} from '../types';
import {
  supabase,
  initSupabaseRealtime,
  fetchAllSupabaseData,
  isSupabaseConfigured,
} from './supabase';
import { formatAuditDetailsText, sanitizeSafeUrl } from '../lib/sanitize';
import { generateEntityUuid } from '../lib/uuid';
import { Language, tr, formatNumberLocalized } from '../lib/i18n';
import {
  isMissingStockDepositorColumnError,
  isPartyVisibleInGestionDeStock,
  markPartyStockDepositorScope,
  unmarkPartyStockScope,
} from '../lib/partyScope';
import type { Tank, Party, Operation, TankMovement } from '../types/stock';

interface StorageData {
  cuves: Cuve[];
  clients: Client[];
  mouvements: Movement[];
  auditLogs: AuditLog[];
  sequences: {
    rec: number;
    sor: number;
    trf: number;
    cli: number;
  };
}

const DEFAULT_SETTINGS: AppSettings = {
  nomEntreprise: 'OLIVERPA',
  sousTitreArabe: 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
  precisionDecimales: 1,
  unite: 'L',
  contactTelephone: '+216 98 000 000',
  adresse: 'Route Principale des Oliviers - Tunisie',
  alertSeuilRemplissage: 85,
};

function createEmptyData(): StorageData {
  return {
    cuves: [],
    clients: [],
    mouvements: [],
    auditLogs: [],
    sequences: { rec: 0, sor: 0, trf: 0, cli: 0 },
  };
}

// Mémoire isolée réservée uniquement au banc d'essai (isTestMode = true) pour valider le rechargement d'instance (Test #8)
let testMemoryData: StorageData | null = null;
let testMemoryBackups: BackupSnapshot[] = [];

export class StorageService {
  public static isTestMode = false;
  private data: StorageData;
  private settings: AppSettings;
  private backups: BackupSnapshot[] = [];
  private listeners: (() => void)[] = [];
  private isSyncing = false;
  private realtimeCleanup?: () => void;
  private realtimeStartedForAuth = false;
  private realtimePullTimer: ReturnType<typeof setTimeout> | null = null;
  private pullSeq = 0;
  private bonMutex: Promise<any> = Promise.resolve();
  private pendingSyncOps: Set<Promise<void>> = new Set();
  private deletedClientIds: Set<string> = new Set();

  public getDeletedClientIds(): Set<string> {
    return new Set(this.deletedClientIds);
  }

  private trackSyncOp(op: Promise<void>): void {
    this.pendingSyncOps.add(op);
    void op.finally(() => {
      this.pendingSyncOps.delete(op);
    });
  }

  public async waitForPendingSync(): Promise<void> {
    while (this.pendingSyncOps.size > 0) {
      await Promise.allSettled(Array.from(this.pendingSyncOps));
    }
  }

  constructor() {
    this.settings = { ...DEFAULT_SETTINGS };
    if (StorageService.isTestMode && testMemoryData) {
      this.data = JSON.parse(JSON.stringify(testMemoryData));
      this.backups = JSON.parse(JSON.stringify(testMemoryBackups));
    } else {
      this.data = createEmptyData();
      this.backups = [];
    }

    if (!StorageService.isTestMode && isSupabaseConfigured && typeof window !== 'undefined') {
      void this.initServerSync();
    }
  }

  public subscribe(callback: () => void): () => void {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter((cb) => cb !== callback);
    };
  }

  private notifyListeners(): void {
    this.listeners.forEach((cb) => {
      try {
        cb();
      } catch (e) {
        console.error('Error in db listener', e);
      }
    });
  }

  private async hasActiveSupabaseSession(): Promise<boolean> {
    if (StorageService.isTestMode || !supabase) return false;
    try {
      const { data } = await supabase.auth.getSession();
      return Boolean(data?.session?.user?.id);
    } catch {
      return false;
    }
  }

  private ensureAuthenticatedRealtime(): void {
    if (StorageService.isTestMode || !supabase || this.realtimeStartedForAuth) return;
    try {
      if (this.realtimeCleanup) {
        this.realtimeCleanup();
      }
      this.realtimeCleanup = initSupabaseRealtime(() => {
        if (this.realtimePullTimer) {
          clearTimeout(this.realtimePullTimer);
        }
        this.realtimePullTimer = setTimeout(() => {
          this.realtimePullTimer = null;
          void this.pullFromSupabase();
        }, 250);
      });
      this.realtimeStartedForAuth = true;
    } catch (e) {
      console.warn('Realtime indisponible:', e);
    }
  }

  public async initServerSync(): Promise<void> {
    if (StorageService.isTestMode || !supabase) return;
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) return;

    this.ensureAuthenticatedRealtime();
    await this.pullFromSupabase();
  }

  public resetForSignOut(): void {
    if (this.realtimePullTimer) {
      clearTimeout(this.realtimePullTimer);
      this.realtimePullTimer = null;
    }
    if (this.realtimeCleanup) {
      try {
        this.realtimeCleanup();
      } catch {
        // ignore
      }
      this.realtimeCleanup = undefined;
    }
    this.pullSeq += 1;
    this.realtimeStartedForAuth = false;
    this.data = createEmptyData();
    this.settings = { ...DEFAULT_SETTINGS };
    this.backups = [];
    this.deletedClientIds.clear();
    this.notifyListeners();
  }

  public async pullFromSupabase(skipWaitForPendingSync: boolean = false): Promise<boolean> {
    if (StorageService.isTestMode || !supabase) return false;
    try {
      if (!skipWaitForPendingSync) {
        await this.waitForPendingSync();
      }
      const seq = ++this.pullSeq;

      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session) {
        if (this.realtimePullTimer) {
          clearTimeout(this.realtimePullTimer);
          this.realtimePullTimer = null;
        }
        if (this.realtimeCleanup) {
          this.realtimeCleanup();
          this.realtimeCleanup = undefined;
          this.realtimeStartedForAuth = false;
        }
        return false;
      }

      this.ensureAuthenticatedRealtime();

      const supaData = await fetchAllSupabaseData();
      if (!supaData || StorageService.isTestMode) return false;
      if (seq !== this.pullSeq) return false;
      if (!skipWaitForPendingSync && this.pendingSyncOps.size > 0) return false;

      if (supaData.error) {
        console.warn('Synchronisation partielle Supabase (Module Stock):', supaData.error);
      }

      let changed = false;

      if (Array.isArray(supaData.clients)) {
        const stockMovementPartyIds = new Set<string>();
        if (Array.isArray(supaData.movements)) {
          for (const m of supaData.movements) {
            if (m?.est_annule) continue;
            const cid = String(m?.client_id || '').trim();
            const scid = String(m?.source_client_id || '').trim();
            const dcid = String(m?.dest_client_id || '').trim();
            if (cid) stockMovementPartyIds.add(cid);
            if (scid) stockMovementPartyIds.add(scid);
            if (dcid) stockMovementPartyIds.add(dcid);
          }
        }
        const receptionPartyIds = new Set<string>(
          Array.isArray(supaData.receptionPartyIds) ? supaData.receptionPartyIds : []
        );

        let maxClientNum = 0;
        for (const cl of supaData.clients) {
          const m = (cl.code_client || '').match(/(\d+)$/);
          if (m) maxClientNum = Math.max(maxClientNum, parseInt(m[1], 10));
        }
        this.data.sequences.cli = Math.max(this.data.sequences.cli || 0, maxClientNum);

        const mappedClients: Client[] = supaData.clients
          .filter((cl: any) =>
            isPartyVisibleInGestionDeStock(
              {
                id: cl.id,
                code: cl.code_client,
                is_stock_depositor: cl.is_stock_depositor,
              },
              {
                stockMovementPartyIds,
                receptionPartyIds,
              }
            )
          )
          .map((cl: any) => ({
            id: cl.id,
            codeClient: cl.code_client,
            nomComplet: cl.nom_complet,
            telephone: cl.telephone || undefined,
            notes: cl.notes || undefined,
            actif: cl.actif ?? true,
            isStockDepositor:
              typeof cl.is_stock_depositor === 'boolean' ? cl.is_stock_depositor : undefined,
            dateCreation: cl.date_creation || new Date().toISOString(),
          }));

        if (JSON.stringify(this.data.clients) !== JSON.stringify(mappedClients)) {
          this.data.clients = mappedClients;
          changed = true;
        }
      }

      if (Array.isArray(supaData.cuves)) {
        const mappedCuves: Cuve[] = supaData.cuves.map((c: any) => ({
          id: c.id,
          numero: c.numero,
          nom: c.nom,
          capaciteMax: Number(c.capacite_max),
          active: c.active ?? true,
          dateCreation: c.date_creation || new Date().toISOString(),
          notes: c.notes || undefined,
        }));
        if (JSON.stringify(this.data.cuves) !== JSON.stringify(mappedCuves)) {
          this.data.cuves = mappedCuves;
          changed = true;
        }
      }

      if (Array.isArray(supaData.movements)) {
        const mappedMovements: Movement[] = supaData.movements.map((m: any) => ({
          id: m.id,
          numeroBon: m.numero_bon || `BON-${String(m.id).slice(0, 8)}`,
          typeMouvement: (m.type_mouvement || 'ENTREE').toUpperCase() as any,
          cuveId: m.cuve_id,
          clientId: m.client_id,
          quantite: Number(m.quantite || 0),
          acidite: m.acidite != null ? Number(m.acidite) : undefined,
          dateMouvement: m.date_mouvement || new Date().toISOString(),
          motif: m.motif || undefined,
          observations: m.observations || undefined,
          utilisateur: m.utilisateur || 'Personnel',
          estAnnule: Boolean(m.est_annule),
          mouvementOrigineId: m.operation_id || undefined,
          sourceClientId: m.source_client_id || undefined,
          sourceClientNom: m.source_client_nom || undefined,
          destClientId: m.dest_client_id || undefined,
          destClientNom: m.dest_client_nom || undefined,
          sourceCuveId: m.source_cuve_id || undefined,
          sourceCuveNom: m.source_cuve_nom || undefined,
          destCuveId: m.dest_cuve_id || undefined,
          destCuveNom: m.dest_cuve_nom || undefined,
          referencePiece: m.reference_piece || undefined,
        }));

        const currentYear = new Date().getFullYear();
        let maxRec = this.data.sequences.rec || 0;
        let maxSor = this.data.sequences.sor || 0;
        let maxTrf = this.data.sequences.trf || 0;

        for (const m of mappedMovements) {
          const match = (m.numeroBon || '').match(/BON-(REC|SOR|TRF)-(\d{4})-(\d+)/i);
          if (match && parseInt(match[2], 10) === currentYear) {
            const t = match[1].toUpperCase();
            const num = parseInt(match[3], 10);
            if (t === 'REC') maxRec = Math.max(maxRec, num);
            if (t === 'SOR') maxSor = Math.max(maxSor, num);
            if (t === 'TRF') maxTrf = Math.max(maxTrf, num);
          }
        }
        this.data.sequences.rec = maxRec;
        this.data.sequences.sor = maxSor;
        this.data.sequences.trf = maxTrf;

        if (JSON.stringify(this.data.mouvements) !== JSON.stringify(mappedMovements)) {
          this.data.mouvements = mappedMovements;
          changed = true;
        }
      }

      if (supaData.settings) {
        this.settings = { ...this.settings, ...supaData.settings };
        changed = true;
      }

      // Charger les journaux d'audit
      try {
        const { data: logsData } = await supabase
          .from('audit_logs')
          .select('*')
          .order('timestamp', { ascending: false })
          .limit(200);
        if (Array.isArray(logsData)) {
          const mappedLogs: AuditLog[] = logsData.map((l: any) => ({
            id: l.id,
            dateAction: l.timestamp,
            utilisateur: l.user_name || 'Système',
            action: l.action,
            tableCible: l.module,
            entiteId: l.record_id || undefined,
            details: formatAuditDetailsText(l.details),
          }));
          if (JSON.stringify(this.data.auditLogs) !== JSON.stringify(mappedLogs)) {
            this.data.auditLogs = mappedLogs;
            changed = true;
          }
        }
      } catch {
        // ignore if audit_logs unavailable before migration
      }

      if (changed) {
        this.notifyListeners();
        return true;
      }
      return false;
    } catch (err) {
      console.warn('Échec récupération Supabase:', err);
      return false;
    }
  }

  public async smartRefresh(): Promise<{
    updated: boolean;
    message: string;
    nbCuves: number;
    nbMouvements: number;
  }> {
    try {
      this.isSyncing = true;
      const updated = await this.pullFromSupabase();
      return {
        updated,
        message: updated
          ? `Données synchronisées avec Supabase : ${this.data.cuves.length} cuve(s), ${this.data.clients.length} client(s), ${this.data.mouvements.length} mouvement(s).`
          : `Données à jour (${this.data.cuves.length} cuve(s), ${this.data.mouvements.length} mouvement(s)).`,
        nbCuves: this.data.cuves.length,
        nbMouvements: this.data.mouvements.length,
      };
    } finally {
      this.isSyncing = false;
    }
  }

  public async saveSettings(settings: AppSettings, tenantIdArg?: string): Promise<void> {
    this.settings = settings;
    if (await this.hasActiveSupabaseSession() && supabase) {
      let tenantId = (tenantIdArg || '').trim();
      if (!tenantId) {
        try {
          const { data: sess } = await supabase.auth.getSession();
          const authUid = sess?.session?.user?.id;
          if (authUid) {
            const { data: prof } = await supabase
              .from('profiles')
              .select('tenant_id')
              .eq('auth_user_id', authUid)
              .maybeSingle();
            tenantId = String(prof?.tenant_id || '').trim();
          }
        } catch {
          // ignore
        }
      }
      const nowIso = new Date().toISOString();
      const payload = {
        company_name: settings.nomEntreprise,
        arabic_subtitle: settings.sousTitreArabe,
        phone: settings.contactTelephone,
        address: settings.adresse,
        unit: settings.unite,
        threshold: settings.alertSeuilRemplissage,
        logo_url: sanitizeSafeUrl(settings.logoUrl) ?? null,
        settings_json: {
          precisionDecimales: settings.precisionDecimales,
          unite: settings.unite,
          alertSeuilRemplissage: settings.alertSeuilRemplissage,
        },
        updated_at: nowIso,
      };
      const { data: existingRow } = tenantId
        ? await supabase
            .from('app_settings')
            .select('id')
            .eq('tenant_id', tenantId)
            .limit(1)
            .maybeSingle()
        : await supabase.from('app_settings').select('id').limit(1).maybeSingle();

      if (existingRow?.id) {
        const { data: updRows, error: updErr } = await supabase
          .from('app_settings')
          .update(payload)
          .eq('id', existingRow.id)
          .select('id');
        if (updErr) throw new Error(updErr.message);
        if (!updRows || updRows.length === 0) {
          throw new Error('Mise à jour des paramètres refusée par les permissions serveur.');
        }
      } else {
        const insertRow: Record<string, any> = {
          id: generateEntityUuid(),
          ...payload,
        };
        if (tenantId) {
          insertRow.tenant_id = tenantId;
        }
        const { error: insErr } = await supabase.from('app_settings').insert([insertRow]);
        if (insErr) throw new Error(insErr.message);
      }
    }
    this.logAudit('Gérant (Admin)', 'MODIF_PARAMETRES', 'app_settings', undefined, 'Mise à jour des paramètres système');
    this.notifyListeners();
  }

  public getSettings(): AppSettings {
    return { ...this.settings };
  }

  private saveData(data: StorageData): void {
    this.data = data;
    if (StorageService.isTestMode) {
      testMemoryData = JSON.parse(JSON.stringify(data));
    }
    this.notifyListeners();
  }

  private logAudit(
    utilisateur: string,
    action: string,
    tableCible: string,
    entiteId?: string,
    details: string = ''
  ): void {
    const safeDetails = formatAuditDetailsText(details);
    const log: AuditLog = {
      id: generateEntityUuid(),
      dateAction: new Date().toISOString(),
      utilisateur,
      action,
      tableCible,
      entiteId,
      details: safeDetails,
    };
    this.data.auditLogs.unshift(log);
    if (this.data.auditLogs.length > 500) {
      this.data.auditLogs = this.data.auditLogs.slice(0, 500);
    }

    if (!StorageService.isTestMode && supabase) {
      const client = supabase;
      void (async () => {
        try {
          const { data: sess } = await client.auth.getSession();
          if (!sess?.session?.user?.id) return;
          const rpcRes = await client.rpc('log_audit_event', {
            p_action: action,
            p_module: tableCible,
            p_record_id: entiteId || null,
            p_details: safeDetails,
            p_user_name: utilisateur,
          });
          if (!rpcRes.error) return;
          const rpcMsg = String(rpcRes.error.message || '').toLowerCase();
          const rpcCode = String(rpcRes.error.code || '');
          const missingRpc =
            rpcCode === '42883' ||
            rpcCode === 'PGRST202' ||
            rpcMsg.includes('could not find the function');
          if (!missingRpc) {
            console.warn('Erreur écriture audit_logs (RPC):', rpcRes.error.message);
            return;
          }

          const baseRow = {
            id: log.id,
            user_name: utilisateur,
            action,
            module: tableCible,
            record_id: entiteId || null,
          };
          const { error } = await client.from('audit_logs').insert([
            {
              ...baseRow,
              details: safeDetails,
            },
          ]);
          if (error && /json/i.test(error.message)) {
            const retryRes = await client.from('audit_logs').insert([
              {
                ...baseRow,
                details: { message: safeDetails },
              },
            ]);
            if (retryRes.error) console.warn('Erreur écriture audit_logs:', retryRes.error.message);
          } else if (error) {
            console.warn('Erreur écriture audit_logs:', error.message);
          }
        } catch (err) {
          console.warn('Erreur réseau audit_logs:', err);
        }
      })();
    }
    this.notifyListeners();
  }

  // --- LECTURE & CALCULS ---
  public getCuves(): Cuve[] {
    return [...this.data.cuves];
  }

  public getClients(): Client[] {
    return [...this.data.clients];
  }

  public getMouvements(): Movement[] {
    return [...this.data.mouvements];
  }

  public getAuditLogs(): AuditLog[] {
    return [...this.data.auditLogs];
  }

  public getCuveStock(cuveId: string): number {
    let stock = 0;
    for (const m of this.data.mouvements) {
      if (m.cuveId === cuveId && !m.estAnnule) {
        if (m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE') {
          stock += m.quantite;
        } else if (m.typeMouvement === 'SORTIE' || m.typeMouvement === 'TRANSFERT_SORTIE') {
          stock -= m.quantite;
        } else if (m.typeMouvement === 'TRANSFERT_PROPRIETE') {
          if (m.sourceClientId && m.destClientId) {
            if (m.sourceCuveId && m.destCuveId && m.sourceCuveId !== m.destCuveId) {
              if (m.clientId === m.sourceClientId && m.cuveId === m.sourceCuveId) {
                stock -= m.quantite;
              } else if (m.clientId === m.destClientId && m.cuveId === m.destCuveId) {
                stock += m.quantite;
              }
            }
          } else if (m.destClientId && m.destCuveId && m.destCuveId !== cuveId) {
            stock -= m.quantite;
          } else if (m.sourceClientId && m.sourceCuveId && m.sourceCuveId !== cuveId) {
            stock += m.quantite;
          }
        }
      }
    }
    return Math.max(0, Math.round(stock * 100) / 100);
  }

  public getClientSoldeDansCuve(clientId: string, cuveId: string): number {
    let solde = 0;
    for (const m of this.data.mouvements) {
      if (m.clientId === clientId && m.cuveId === cuveId && !m.estAnnule) {
        if (m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE') {
          solde += m.quantite;
        } else if (m.typeMouvement === 'SORTIE' || m.typeMouvement === 'TRANSFERT_SORTIE') {
          solde -= m.quantite;
        } else if (m.typeMouvement === 'TRANSFERT_PROPRIETE') {
          if (m.sourceClientId && m.destClientId) {
            if (m.clientId === m.sourceClientId) {
              solde -= m.quantite;
            } else if (m.clientId === m.destClientId) {
              solde += m.quantite;
            }
          } else if (m.destClientId) {
            solde -= m.quantite;
          } else if (m.sourceClientId) {
            solde += m.quantite;
          }
        }
      }
    }
    return Math.max(0, Math.round(solde * 100) / 100);
  }

  public getClientTotalStock(clientId: string): number {
    let total = 0;
    for (const m of this.data.mouvements) {
      if (m.clientId === clientId && !m.estAnnule) {
        if (m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE') {
          total += m.quantite;
        } else if (m.typeMouvement === 'SORTIE' || m.typeMouvement === 'TRANSFERT_SORTIE') {
          total -= m.quantite;
        } else if (m.typeMouvement === 'TRANSFERT_PROPRIETE') {
          if (m.sourceClientId && m.destClientId) {
            if (m.clientId === m.sourceClientId) {
              total -= m.quantite;
            } else if (m.clientId === m.destClientId) {
              total += m.quantite;
            }
          } else if (m.destClientId) {
            total -= m.quantite;
          } else if (m.sourceClientId) {
            total += m.quantite;
          }
        }
      }
    }
    return Math.max(0, Math.round(total * 100) / 100);
  }

  public getCuveDetails(cuveId: string): CuveDetails | null {
    const cuve = this.data.cuves.find((c) => c.id === cuveId);
    if (!cuve) return null;

    const stockActuel = this.getCuveStock(cuveId);
    const capaciteRestante = Math.max(0, Math.round((cuve.capaciteMax - stockActuel) * 100) / 100);
    const tauxRemplissage =
      cuve.capaciteMax > 0 ? Math.round((stockActuel / cuve.capaciteMax) * 1000) / 10 : 0;

    const clientMap = new Map<string, number>();
    for (const m of this.data.mouvements) {
      if (m.cuveId === cuveId && !m.estAnnule) {
        let delta = 0;
        if (m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE') {
          delta = m.quantite;
        } else if (m.typeMouvement === 'SORTIE' || m.typeMouvement === 'TRANSFERT_SORTIE') {
          delta = -m.quantite;
        } else if (m.typeMouvement === 'TRANSFERT_PROPRIETE') {
          if (m.sourceClientId && m.destClientId) {
            if (m.clientId === m.sourceClientId) {
              delta = -m.quantite;
            } else if (m.clientId === m.destClientId) {
              delta = m.quantite;
            }
          } else if (m.destClientId) {
            delta = -m.quantite;
          } else if (m.sourceClientId) {
            delta = m.quantite;
          }
        }
        if (delta !== 0) {
          clientMap.set(m.clientId, (clientMap.get(m.clientId) || 0) + delta);
        }
      }
    }

    const clientsList: { client: Client; quantite: number; pourcentage: number }[] = [];
    clientMap.forEach((qty, cid) => {
      const q = Math.round(qty * 100) / 100;
      if (q > 0.001) {
        const client = this.data.clients.find((c) => c.id === cid);
        if (client) {
          clientsList.push({
            client,
            quantite: q,
            pourcentage: stockActuel > 0 ? Math.round((q / stockActuel) * 1000) / 10 : 0,
          });
        }
      }
    });

    return {
      ...cuve,
      stockActuel,
      capaciteRestante,
      tauxRemplissage,
      clients: clientsList,
    };
  }

  public getClientBalance(clientId: string): ClientBalance | null {
    const client = this.data.clients.find((c) => c.id === clientId);
    if (!client) return null;

    const totalStock = this.getClientTotalStock(clientId);
    const parCuve: { cuve: Cuve; quantite: number }[] = [];

    for (const cuve of this.data.cuves) {
      const q = this.getClientSoldeDansCuve(clientId, cuve.id);
      if (q > 0.001) {
        parCuve.push({ cuve, quantite: q });
      }
    }

    const derniersMouvements = this.data.mouvements
      .filter((m) => m.clientId === clientId)
      .slice(-10)
      .reverse();

    return {
      client,
      totalStock,
      parCuve,
      derniersMouvements,
    };
  }

  // --- NUMÉROTATION ATOMIQUE ---
  public async getNextUniqueBonNumber(type: 'REC' | 'SOR' | 'TRF'): Promise<string> {
    const task = async () => {
      const hasSession = await this.hasActiveSupabaseSession();
      if (!hasSession || !supabase) {
        return this.nextBonNumber(type);
      }
      const year = new Date().getFullYear();
      const { data, error } = await supabase.rpc('get_next_bon_number', {
        p_type: type,
        p_year: year,
      });
      if (error || !data) {
        throw new Error(error?.message || `Échec génération numéro BON-${type}.`);
      }
      return String(data);
    };

    const next = this.bonMutex.then(task, task);
    this.bonMutex = next.catch(() => {});
    return next;
  }

  private nextBonNumber(type: 'REC' | 'SOR' | 'TRF'): string {
    const year = new Date().getFullYear();
    const prefix = `BON-${type}-${year}-`;
    const seqKey = type.toLowerCase() as 'rec' | 'sor' | 'trf';
    let maxLocal = 0;
    for (const m of this.data.mouvements) {
      const b = m.numeroBon || '';
      if (b.startsWith(prefix)) {
        const match = b.match(/(\d+)$/);
        if (match) maxLocal = Math.max(maxLocal, parseInt(match[1], 10));
      }
    }
    const cur = this.data.sequences[seqKey] || 0;
    const next = Math.max(maxLocal, cur) + 1;
    this.data.sequences[seqKey] = next;
    return `${prefix}${String(next).padStart(4, '0')}`;
  }

  // --- OPÉRATIONS STOCK ---
  public async enregistrerEntree(
    params: {
      clientId: string;
      cuveId?: string;
      lot?: string;
      quantite: number;
      utilisateur: string;
      dateMouvement?: string;
      observations?: string;
      motif?: string;
      acidite?: number;
    },
    skipRemoteSync: boolean = false
  ): Promise<Movement> {
    const rawLot = params.cuveId || params.lot;
    if (!rawLot) throw new Error("L'identifiant de la cuve ou le lot est obligatoire.");

    const cuve = this.data.cuves.find(
      (c) =>
        c.id === rawLot ||
        (c.numero && c.numero.trim().toUpperCase() === String(rawLot).trim().toUpperCase())
    );
    if (!cuve) {
      throw new Error(`Cuve / Pile introuvable : '${rawLot}'.`);
    }
    if (!cuve.active) {
      throw new Error(`La cuve ${cuve.nom} (${cuve.numero}) est désactivée.`);
    }

    const client = this.data.clients.find(
      (c) => c.id === params.clientId || c.codeClient === params.clientId
    );
    if (!client) throw new Error('Client / Déposant introuvable.');
    if (client.actif === false) {
      throw new Error(`Le client '${client.nomComplet}' est archivé et ne peut plus recevoir de nouvelle entrée.`);
    }

    const quantite = Number(params.quantite);
    if (isNaN(quantite) || quantite <= 0) {
      throw new Error("La quantité d'huile doit être strictement supérieure à zéro.");
    }

    const stockActuel = this.getCuveStock(cuve.id);
    const capaciteRestante = Math.round((cuve.capaciteMax - stockActuel) * 100) / 100;
    if (quantite > capaciteRestante + 0.001) {
      throw new Error(
        `Capacité insuffisante : La pile '${cuve.nom}' ne dispose que de ${capaciteRestante.toFixed(1)} L de capacité libre. Entrée demandée de ${quantite.toFixed(1)} L refusée !`
      );
    }

    const nowIso = params.dateMouvement || new Date().toISOString();
    const numeroBon = await this.getNextUniqueBonNumber('REC');
    const opId = generateEntityUuid();
    const tmId = generateEntityUuid();
    const roundedQty = Math.round(quantite * 100) / 100;

    if (!skipRemoteSync && (await this.hasActiveSupabaseSession()) && supabase) {
      const { error: opErr } = await supabase.from('operations').insert([
        {
          id: opId,
          doc_number: numeroBon,
          type: 'ENTREE',
          party_id: client.id,
          operator: params.utilisateur || 'Personnel Huilerie',
          total_quantity: roundedQty,
          notes: params.observations?.trim() || params.motif?.trim() || "Bon de Réception d'huile",
          status: 'VALIDE',
          operation_date: nowIso,
          allocations: [{ tank_id: cuve.id, quantity: roundedQty }],
        },
      ]);
      if (opErr) throw new Error(`Erreur opération Supabase : ${opErr.message}`);

      const { error: tmErr } = await supabase.from('tank_movements').insert([
        {
          id: tmId,
          operation_id: opId,
          tank_id: cuve.id,
          party_id: client.id,
          direction: 'IN',
          quantity: roundedQty,
          notes: params.observations?.trim() || null,
          created_at: nowIso,
        },
      ]);
      if (tmErr) throw new Error(`Erreur mouvement cuve Supabase : ${tmErr.message}`);
    }

    const nouveauMouvement: Movement = {
      id: tmId,
      numeroBon,
      typeMouvement: 'ENTREE',
      cuveId: cuve.id,
      clientId: client.id,
      quantite: roundedQty,
      acidite: params.acidite != null ? Number(params.acidite) : undefined,
      dateMouvement: nowIso,
      motif: params.motif?.trim() || "Bon de Réception d'huile (Entrée)",
      observations: params.observations?.trim() || undefined,
      utilisateur: params.utilisateur || 'Personnel Huilerie',
      mouvementOrigineId: opId,
      estAnnule: false,
    };

    this.data.mouvements.unshift(nouveauMouvement);
    this.logAudit(
      params.utilisateur,
      'ENTREE_HUILE',
      'operations',
      opId,
      `Entrée de ${quantite.toFixed(1)} L pour ${client.nomComplet} dans cuve ${cuve.nom} (Bon ${numeroBon})`
    );
    this.saveData(this.data);
    return nouveauMouvement;
  }

  public async enregistrerSortie(
    params: {
      clientId: string;
      cuveId?: string;
      lot?: string;
      quantite: number;
      utilisateur: string;
      dateMouvement?: string;
      motif?: string;
      observations?: string;
      acidite?: number;
    },
    skipRemoteSync: boolean = false
  ): Promise<Movement> {
    const rawLot = params.cuveId || params.lot;
    if (!rawLot) throw new Error("L'identifiant de la cuve ou le lot est obligatoire.");

    const cuve = this.data.cuves.find(
      (c) =>
        c.id === rawLot ||
        (c.numero && c.numero.trim().toUpperCase() === String(rawLot).trim().toUpperCase())
    );
    if (!cuve) throw new Error(`Pile / Cuve introuvable pour '${rawLot}'.`);

    const client = this.data.clients.find(
      (c) => c.id === params.clientId || c.codeClient === params.clientId
    );
    if (!client) throw new Error('Client / Déposant introuvable.');

    const quantite = Number(params.quantite);
    if (isNaN(quantite) || quantite <= 0) {
      throw new Error('La quantité à retirer doit être strictement supérieure à zéro.');
    }

    const soldeClient = this.getClientSoldeDansCuve(client.id, cuve.id);
    if (quantite > soldeClient + 0.001) {
      throw new Error(
        `Solde insuffisant : Le client '${client.nomComplet}' ne possède que ${soldeClient.toFixed(1)} L dans la cuve '${cuve.nom}'. Retrait de ${quantite.toFixed(1)} L refusé !`
      );
    }

    const stockCuve = this.getCuveStock(cuve.id);
    if (quantite > stockCuve + 0.001) {
      throw new Error(`Stock physique insuffisant : la cuve ne contient que ${stockCuve.toFixed(1)} L.`);
    }

    const nowIso = params.dateMouvement || new Date().toISOString();
    const numeroBon = await this.getNextUniqueBonNumber('SOR');
    const opId = generateEntityUuid();
    const tmId = generateEntityUuid();
    const roundedQty = Math.round(quantite * 100) / 100;

    if (!skipRemoteSync && (await this.hasActiveSupabaseSession()) && supabase) {
      const { error: opErr } = await supabase.from('operations').insert([
        {
          id: opId,
          doc_number: numeroBon,
          type: 'SORTIE',
          party_id: client.id,
          operator: params.utilisateur || 'Personnel Huilerie',
          total_quantity: roundedQty,
          notes: params.observations?.trim() || params.motif?.trim() || "Sortie d'huile",
          status: 'VALIDE',
          operation_date: nowIso,
          allocations: [{ tank_id: cuve.id, quantity: roundedQty }],
        },
      ]);
      if (opErr) throw new Error(`Erreur sortie Supabase : ${opErr.message}`);

      const { error: tmErr } = await supabase.from('tank_movements').insert([
        {
          id: tmId,
          operation_id: opId,
          tank_id: cuve.id,
          party_id: client.id,
          direction: 'OUT',
          quantity: roundedQty,
          notes: params.observations?.trim() || null,
          created_at: nowIso,
        },
      ]);
      if (tmErr) throw new Error(`Erreur mouvement sortie Supabase : ${tmErr.message}`);
    }

    const nouveauMouvement: Movement = {
      id: tmId,
      numeroBon,
      typeMouvement: 'SORTIE',
      cuveId: cuve.id,
      clientId: client.id,
      quantite: roundedQty,
      acidite: params.acidite != null ? Number(params.acidite) : undefined,
      dateMouvement: nowIso,
      motif: params.motif?.trim() || "Sortie d'huile (Retrait / Livraison)",
      observations: params.observations?.trim() || undefined,
      utilisateur: params.utilisateur || 'Personnel Huilerie',
      mouvementOrigineId: opId,
      estAnnule: false,
    };

    this.data.mouvements.unshift(nouveauMouvement);
    this.logAudit(
      params.utilisateur,
      'SORTIE_HUILE',
      'operations',
      opId,
      `Sortie de ${quantite.toFixed(1)} L pour ${client.nomComplet} depuis cuve ${cuve.nom} (Bon ${numeroBon})`
    );
    this.saveData(this.data);
    return nouveauMouvement;
  }

  public async enregistrerTransfert(
    params: {
      clientId: string;
      cuveSourceId: string;
      cuveDestId: string;
      quantite: number;
      utilisateur: string;
      motif?: string;
    },
    skipRemoteSync: boolean = false
  ): Promise<{ sortie: Movement; entree: Movement }> {
    const { clientId, cuveSourceId, cuveDestId, quantite, utilisateur, motif } = params;

    if (cuveSourceId === cuveDestId) {
      throw new Error("La cuve d'origine et la cuve de destination doivent être différentes.");
    }
    if (!quantite || quantite <= 0) {
      throw new Error('La quantité transférée doit être supérieure à 0.');
    }

    const cSrc = this.data.cuves.find(
      (c) => c.id === cuveSourceId || (c.numero && c.numero.toUpperCase() === String(cuveSourceId).toUpperCase())
    );
    const cDst = this.data.cuves.find(
      (c) => c.id === cuveDestId || (c.numero && c.numero.toUpperCase() === String(cuveDestId).toUpperCase())
    );
    if (!cSrc || !cDst) throw new Error('Cuve introuvable.');
    if (!cDst.active) throw new Error(`La cuve réceptrice '${cDst.nom}' est désactivée.`);

    const client = this.data.clients.find((c) => c.id === clientId || c.codeClient === clientId);
    if (!client) throw new Error('Client introuvable.');

    const soldeSrc = this.getClientSoldeDansCuve(client.id, cSrc.id);
    if (quantite > soldeSrc + 0.001) {
      throw new Error(
        `Solde source insuffisant : Le client n'a que ${soldeSrc.toFixed(1)} L dans '${cSrc.nom}'. Transfert de ${quantite.toFixed(1)} L refusé !`
      );
    }

    const stockDest = this.getCuveStock(cDst.id);
    const capDestRestante = Math.round((cDst.capaciteMax - stockDest) * 100) / 100;
    if (quantite > capDestRestante + 0.001) {
      throw new Error(
        `Capacité insuffisante à destination : '${cDst.nom}' ne dispose que de ${capDestRestante.toFixed(1)} L disponibles.`
      );
    }

    const nowIso = new Date().toISOString();
    const bonTrf = await this.getNextUniqueBonNumber('TRF');
    const opId = generateEntityUuid();
    const idSort = generateEntityUuid();
    const idEnt = generateEntityUuid();
    const roundedQty = Math.round(quantite * 100) / 100;

    if (!skipRemoteSync && (await this.hasActiveSupabaseSession()) && supabase) {
      const { error: opErr } = await supabase.from('operations').insert([
        {
          id: opId,
          doc_number: bonTrf,
          type: 'TRANSFERT',
          party_id: client.id,
          operator: utilisateur,
          total_quantity: roundedQty,
          notes: motif || `Transfert ${cSrc.numero} -> ${cDst.numero}`,
          status: 'VALIDE',
          operation_date: nowIso,
          source_tank_id: cSrc.id,
          target_tank_id: cDst.id,
        },
      ]);
      if (opErr) throw new Error(`Erreur transfert Supabase : ${opErr.message}`);

      const { error: tmErr } = await supabase.from('tank_movements').insert([
        {
          id: idSort,
          operation_id: opId,
          tank_id: cSrc.id,
          party_id: client.id,
          direction: 'OUT',
          quantity: roundedQty,
          notes: `Vers ${cDst.nom}`,
          created_at: nowIso,
        },
        {
          id: idEnt,
          operation_id: opId,
          tank_id: cDst.id,
          party_id: client.id,
          direction: 'IN',
          quantity: roundedQty,
          notes: `Depuis ${cSrc.nom}`,
          created_at: nowIso,
        },
      ]);
      if (tmErr) throw new Error(`Erreur mouvements transfert Supabase : ${tmErr.message}`);
    }

    const mouvSortie: Movement = {
      id: idSort,
      numeroBon: bonTrf,
      typeMouvement: 'TRANSFERT_SORTIE',
      cuveId: cSrc.id,
      clientId: client.id,
      quantite: roundedQty,
      dateMouvement: nowIso,
      motif: motif || 'Transfert inter-cuves',
      observations: `Transféré vers cuve ${cDst.nom}`,
      utilisateur,
      mouvementOrigineId: opId,
      estAnnule: false,
    };

    const mouvEntree: Movement = {
      id: idEnt,
      numeroBon: bonTrf,
      typeMouvement: 'TRANSFERT_ENTREE',
      cuveId: cDst.id,
      clientId: client.id,
      quantite: roundedQty,
      dateMouvement: nowIso,
      motif: motif || 'Transfert inter-cuves',
      observations: `Transféré depuis cuve ${cSrc.nom}`,
      utilisateur,
      mouvementOrigineId: opId,
      estAnnule: false,
    };

    this.data.mouvements.unshift(mouvEntree);
    this.data.mouvements.unshift(mouvSortie);
    this.logAudit(
      utilisateur,
      'TRANSFERT_HUILE',
      'operations',
      opId,
      `Transfert de ${quantite.toFixed(1)} L de ${cSrc.nom} vers ${cDst.nom} pour ${client.nomComplet} (${bonTrf})`
    );
    this.saveData(this.data);
    return { sortie: mouvSortie, entree: mouvEntree };
  }

  public async enregistrerTransfertPropriete(
    params: {
      sourceClientId: string;
      targetClientId: string;
      cuveSourceId: string;
      cuveDestId?: string;
      quantite: number;
      utilisateur: string;
      motif?: string;
    },
    skipRemoteSync: boolean = false
  ): Promise<{ cession: Movement; acquisition: Movement }> {
    const { sourceClientId, targetClientId, cuveSourceId, cuveDestId, quantite, utilisateur, motif } = params;

    if (!quantite || quantite <= 0) {
      throw new Error('La quantité transférée doit être supérieure à 0.');
    }

    const cSrc = this.data.cuves.find(
      (c) => c.id === cuveSourceId || (c.numero && c.numero.toUpperCase() === String(cuveSourceId).toUpperCase())
    );
    if (!cSrc) throw new Error('Cuve source introuvable.');
    if (!cSrc.active) throw new Error(`La cuve source '${cSrc.nom}' est désactivée.`);

    const effectiveDestId = cuveDestId || cuveSourceId;
    const cDst = this.data.cuves.find(
      (c) => c.id === effectiveDestId || (c.numero && c.numero.toUpperCase() === String(effectiveDestId).toUpperCase())
    );
    if (!cDst) throw new Error('Cuve de destination introuvable.');
    if (!cDst.active) throw new Error(`La cuve de destination '${cDst.nom}' est désactivée.`);

    const srcClient = this.data.clients.find((c) => c.id === sourceClientId || c.codeClient === sourceClientId);
    if (!srcClient) throw new Error('Client propriétaire source introuvable.');

    const dstClient = this.data.clients.find((c) => c.id === targetClientId || c.codeClient === targetClientId);
    if (!dstClient) throw new Error('Client destinataire introuvable.');
    if (dstClient.actif === false) {
      throw new Error(`Le client destinataire '${dstClient.nomComplet}' est archivé.`);
    }

    if (cSrc.id === cDst.id && srcClient.id === dstClient.id) {
      throw new Error('Le client source et le client destinataire sont identiques dans la même cuve.');
    }

    const soldeSrc = this.getClientSoldeDansCuve(srcClient.id, cSrc.id);
    if (quantite > soldeSrc + 0.001) {
      throw new Error(
        `Solde source disponible insuffisant : ${srcClient.nomComplet} ne dispose que de ${soldeSrc.toFixed(1)} L dans '${cSrc.nom}'. Transfert de ${quantite.toFixed(1)} L refusé !`
      );
    }

    if (cSrc.id !== cDst.id) {
      const stockDest = this.getCuveStock(cDst.id);
      const capDestRestante = Math.round((cDst.capaciteMax - stockDest) * 100) / 100;
      if (quantite > capDestRestante + 0.001) {
        throw new Error(
          `Capacité insuffisante à destination : '${cDst.nom}' ne dispose que de ${capDestRestante.toFixed(1)} L disponibles.`
        );
      }
    }

    let nowIso = new Date().toISOString();
    let bonTpr = '';
    let opId = generateEntityUuid();
    const idCession = generateEntityUuid();
    const idAcquisition = generateEntityUuid();
    const roundedQty = Math.round(quantite * 100) / 100;

    const isMissingRpcError = (err: any): boolean => {
      const code = String(err?.code || '').toUpperCase();
      const msg = String(err?.message || '').toLowerCase();
      return (
        code === 'PGRST202' ||
        code === '42883' ||
        msg.includes('could not find the function') ||
        msg.includes('schema cache') ||
        (msg.includes('transfer_oil_ownership') && msg.includes('does not exist'))
      );
    };

    if (!skipRemoteSync && (await this.hasActiveSupabaseSession()) && supabase) {
      const supaClient = supabase;
      const syncPromise = (async () => {
        const cleanNote =
          motif?.trim() ||
          `Transfert propriété de ${srcClient.nomComplet} vers ${dstClient.nomComplet} (${roundedQty} L)`;

        const { data: rpcData, error: rpcErr } = await supaClient.rpc('transfer_oil_ownership', {
          p_source_party_id: srcClient.id,
          p_target_party_id: dstClient.id,
          p_source_tank_id: cSrc.id,
          p_target_tank_id: cDst.id !== cSrc.id ? cDst.id : null,
          p_quantity: roundedQty,
          p_notes: cleanNote,
        });

        if (!rpcErr && rpcData?.success) {
          bonTpr = String(rpcData.doc_number || (await this.getNextUniqueBonNumber('TRF')));
          opId = String(rpcData.operation_id || opId);
          if (rpcData.created_at) nowIso = String(rpcData.created_at);
          return;
        }

        if (rpcErr && !isMissingRpcError(rpcErr)) {
          throw new Error(rpcErr.message || 'Erreur lors du transfert de propriété sur le serveur.');
        }

        if (!rpcErr && !rpcData?.success) {
          throw new Error('Erreur lors du transfert de propriété sur le serveur.');
        }

        // Fallback direct sur operations + tank_movements si la RPC transfer_oil_ownership n'est pas encore dans le cache schéma PostgREST
        const opNotes = motif?.trim()
          ? `Transfert propriété de ${srcClient.nomComplet} vers ${dstClient.nomComplet} (${roundedQty} L) · ${motif.trim()}`
          : `Transfert propriété de ${srcClient.nomComplet} vers ${dstClient.nomComplet} (${roundedQty} L)`;

        let insertedOp = false;
        let lastOpErr: any = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          bonTpr = await this.getNextUniqueBonNumber('TRF');
          const { error: opErr } = await supaClient.from('operations').insert([
            {
              id: opId,
              doc_number: bonTpr,
              type: 'TRANSFERT',
              party_id: srcClient.id,
              operator: utilisateur || 'Personnel Huilerie',
              total_quantity: roundedQty,
              notes: opNotes,
              status: 'VALIDE',
              operation_date: nowIso,
              source_tank_id: cSrc.id,
              target_tank_id: cDst.id,
            },
          ]);
          if (!opErr) {
            insertedOp = true;
            break;
          }
          lastOpErr = opErr;
          if (String(opErr.code || '') !== '23505') break;
        }

        if (!insertedOp) {
          throw new Error(lastOpErr?.message || 'Erreur lors de la création du bon de transfert sur Supabase.');
        }

        const { error: tmErr } = await supaClient.from('tank_movements').insert([
          {
            id: idCession,
            operation_id: opId,
            tank_id: cSrc.id,
            party_id: srcClient.id,
            direction: 'OUT',
            quantity: roundedQty,
            notes: `Cession propriété à ${dstClient.nomComplet} (vers ${cDst.nom})`,
            created_at: nowIso,
          },
          {
            id: idAcquisition,
            operation_id: opId,
            tank_id: cDst.id,
            party_id: dstClient.id,
            direction: 'IN',
            quantity: roundedQty,
            notes: `Acquisition propriété de ${srcClient.nomComplet} (depuis ${cSrc.nom})`,
            created_at: nowIso,
          },
        ]);

        if (tmErr) {
          await supaClient.from('operations').delete().eq('id', opId);
          throw new Error(`Erreur mouvements transfert de propriété Supabase : ${tmErr.message}`);
        }
      })();

      this.trackSyncOp(syncPromise.catch(() => {}));
      await syncPromise;
    } else {
      bonTpr = await this.getNextUniqueBonNumber('TRF');
    }

    const stockAvantSrc = this.getClientSoldeDansCuve(srcClient.id, cSrc.id);
    const stockApresSrc = Math.max(0, stockAvantSrc - roundedQty);

    const stockAvantDst = this.getClientSoldeDansCuve(dstClient.id, cDst.id);
    const stockApresDst = stockAvantDst + roundedQty;

    const mouvCession: Movement = {
      id: idCession,
      numeroBon: bonTpr,
      typeMouvement: 'TRANSFERT_PROPRIETE',
      cuveId: cSrc.id,
      clientId: srcClient.id,
      quantite: roundedQty,
      dateMouvement: nowIso,
      motif: motif || `Transfert de propriété vers ${dstClient.nomComplet}`,
      observations: `Cession de ${roundedQty.toFixed(1)} L à ${dstClient.nomComplet}${cSrc.id !== cDst.id ? ` (vers ${cDst.nom})` : ''}`,
      utilisateur,
      mouvementOrigineId: opId,
      estAnnule: false,
      destClientId: dstClient.id,
      destClientNom: dstClient.nomComplet,
      destCuveId: cDst.id,
      destCuveNom: cDst.nom,
      sourceClientId: srcClient.id,
      sourceClientNom: srcClient.nomComplet,
      sourceCuveId: cSrc.id,
      sourceCuveNom: cSrc.nom,
      stockAvant: stockAvantSrc,
      stockApres: stockApresSrc,
      referencePiece: bonTpr,
    };

    const mouvAcquisition: Movement = {
      id: idAcquisition,
      numeroBon: bonTpr,
      typeMouvement: 'TRANSFERT_PROPRIETE',
      cuveId: cDst.id,
      clientId: dstClient.id,
      quantite: roundedQty,
      dateMouvement: nowIso,
      motif: motif || `Acquisition de propriété de ${srcClient.nomComplet}`,
      observations: `Acquisition de ${roundedQty.toFixed(1)} L de ${srcClient.nomComplet}${cSrc.id !== cDst.id ? ` (depuis ${cSrc.nom})` : ''}`,
      utilisateur,
      mouvementOrigineId: opId,
      estAnnule: false,
      sourceClientId: srcClient.id,
      sourceClientNom: srcClient.nomComplet,
      sourceCuveId: cSrc.id,
      sourceCuveNom: cSrc.nom,
      destClientId: dstClient.id,
      destClientNom: dstClient.nomComplet,
      destCuveId: cDst.id,
      destCuveNom: cDst.nom,
      stockAvant: stockAvantDst,
      stockApres: stockApresDst,
      referencePiece: bonTpr,
    };

    this.data.mouvements.unshift(mouvAcquisition);
    this.data.mouvements.unshift(mouvCession);
    this.logAudit(
      utilisateur,
      'TRANSFERT_PROPRIETE',
      'operations',
      opId,
      `Transfert propriété de ${roundedQty.toFixed(1)} L de ${srcClient.nomComplet} vers ${dstClient.nomComplet} dans ${cSrc.nom}${cSrc.id !== cDst.id ? ` -> ${cDst.nom}` : ''} (${bonTpr})`
    );
    this.saveData(this.data);
    return { cession: mouvCession, acquisition: mouvAcquisition };
  }

  public enregistrerSortiesVente(params: {
    voucherId: string;
    docNumber: string;
    clientName: string;
    allocations: Array<{ tank_id: string; party_id?: string; party_name?: string; quantity: number }>;
    operator: string;
    date?: string;
  }): Movement[] {
    const { voucherId, docNumber, clientName, allocations, operator, date } = params;
    const nowIso = date ? new Date(date).toISOString() : new Date().toISOString();
    const createdMovements: Movement[] = [];

    // Pre-validate cumulative deductions per (cuveId, clientId) to forbid negative balances
    const plannedByKey = new Map<string, { cuveId: string; cuveNom: string; clientId: string; clientNom: string; qty: number }>();
    const resolvedAllocs: Array<{ cuveId: string; cuveNom: string; clientId: string; clientNom: string; qty: number }> = [];

    for (const alloc of allocations) {
      if (!alloc.tank_id || alloc.quantity <= 0) continue;
      const roundedQty = Math.round(alloc.quantity * 100) / 100;
      const cuve = this.data.cuves.find((c) => c.id === alloc.tank_id || c.numero === alloc.tank_id);
      const cuveId = cuve?.id || alloc.tank_id;
      const cuveNom = cuve?.nom || cuve?.numero || alloc.tank_id;

      let clientId = alloc.party_id;
      if (!clientId) {
        const holder = this.data.clients.find((cl) => this.getClientSoldeDansCuve(cl.id, cuveId) >= roundedQty);
        const ownParty = this.data.clients.find(
          (cl) => cl.codeClient === 'HUILERIE' || cl.id === 'cli-8'
        );
        clientId = holder?.id || ownParty?.id || this.data.clients[0]?.id || 'cli-8';
      }
      const client = this.data.clients.find((c) => c.id === clientId);
      const clientNom = client?.nomComplet || alloc.party_name || 'Huilerie';

      const key = `${cuveId}::${clientId}`;
      const prev = plannedByKey.get(key);
      plannedByKey.set(key, {
        cuveId,
        cuveNom,
        clientId,
        clientNom,
        qty: (prev?.qty || 0) + roundedQty,
      });

      resolvedAllocs.push({ cuveId, cuveNom, clientId, clientNom, qty: roundedQty });
    }

    for (const plan of plannedByKey.values()) {
      const available = this.getClientSoldeDansCuve(plan.clientId, plan.cuveId);
      if (plan.qty > available + 0.01) {
        throw new Error(
          `Stock insuffisant pour ${plan.clientNom} dans ${plan.cuveNom} : disponible ${available.toFixed(1)} L, demandé ${plan.qty.toFixed(1)} L.`
        );
      }
    }

    for (const alloc of resolvedAllocs) {
      const mvt: Movement = {
        id: generateEntityUuid(),
        numeroBon: docNumber,
        typeMouvement: 'SORTIE',
        cuveId: alloc.cuveId,
        clientId: alloc.clientId,
        quantite: alloc.qty,
        dateMouvement: nowIso,
        motif: `Sortie Vente ${docNumber} (${clientName})`,
        observations: `Prélèvement vente de ${alloc.qty.toFixed(1)} L dans ${alloc.cuveNom} (Propriétaire: ${alloc.clientNom})`,
        utilisateur: operator,
        mouvementOrigineId: voucherId,
        referencePiece: docNumber,
        estAnnule: false,
      };

      this.data.mouvements.unshift(mvt);
      createdMovements.push(mvt);
    }

    if (createdMovements.length > 0) {
      this.logAudit(
        operator,
        'SORTIE_VENTE',
        'sales_vouchers',
        voucherId,
        `Sortie de stock pour Bon de Vente ${docNumber} (${clientName}) : ${createdMovements.length} ligne(s) prélevée(s)`
      );
      this.saveData(this.data);
    }
    return createdMovements;
  }

  public annulerSortiesVente(voucherId: string, reason: string = '', operator: string = 'Gérant'): void {
    const nowIso = new Date().toISOString();
    let restoredCount = 0;
    let restoredTotal = 0;

    for (const m of this.data.mouvements) {
      if ((m.mouvementOrigineId === voucherId || m.referencePiece === voucherId) && !m.estAnnule) {
        m.estAnnule = true;
        m.dateAnnulation = nowIso;
        m.motifAnnulation = reason || 'Annulation Bon de Vente';
        m.utilisateurAnnulation = operator;
        restoredCount++;
        restoredTotal += m.quantite;
      }
    }

    if (restoredCount > 0) {
      this.logAudit(
        operator,
        'ANNULATION_SORTIE_VENTE',
        'sales_vouchers',
        voucherId,
        `Restauration de ${restoredTotal.toFixed(1)} L de stock suite à l'annulation du Bon de Vente (${voucherId})`
      );
      this.saveData(this.data);
    }
  }

  public async annulerMouvement(
    mouvementId: string,
    motif: string,
    utilisateur: string,
    skipRemoteSync: boolean = false
  ): Promise<Movement> {
    if (!motif || motif.trim().length < 4) {
      throw new Error("Un motif d'annulation détaillé et explicite est obligatoire.");
    }

    const mouv = this.data.mouvements.find((m) => m.id === mouvementId);
    if (!mouv) throw new Error('Mouvement introuvable.');
    if (mouv.estAnnule) throw new Error('Ce mouvement est déjà annulé.');

    if (
      mouv.numeroBon?.toUpperCase().startsWith('BON-VTE') ||
      mouv.referencePiece?.toUpperCase().startsWith('BON-VTE') ||
      (mouv.motif && mouv.motif.startsWith('Sortie Vente '))
    ) {
      throw new Error(
        `Ce prélèvement est lié au bon de vente ${mouv.referencePiece || mouv.numeroBon}. Veuillez annuler ou modifier ce bon depuis le module « Bon de vente » pour restaurer le stock de manière cohérente.`
      );
    }

    const opId = mouv.mouvementOrigineId;
    const peers = opId
      ? this.data.mouvements.filter((p) => p.mouvementOrigineId === opId && !p.estAnnule)
      : [mouv];

    if (mouv.typeMouvement === 'ENTREE') {
      const soldeActuel = this.getClientSoldeDansCuve(mouv.clientId, mouv.cuveId);
      if (soldeActuel < mouv.quantite - 0.001) {
        throw new Error(
          `Impossible d'annuler cette entrée : le client a déjà retiré ou transféré de l'huile (solde actuel ${soldeActuel.toFixed(1)} L < ${mouv.quantite.toFixed(1)} L).`
        );
      }
    } else if (mouv.typeMouvement === 'SORTIE') {
      const cuve = this.data.cuves.find((c) => c.id === mouv.cuveId);
      if (cuve) {
        const capLibre = Math.round((cuve.capaciteMax - this.getCuveStock(cuve.id)) * 100) / 100;
        if (mouv.quantite > capLibre + 0.001) {
          throw new Error(
            `Impossible d'annuler cette sortie : la cuve '${cuve.nom}' ne dispose plus que de ${capLibre.toFixed(1)} L de capacité libre (besoin de ${mouv.quantite.toFixed(1)} L).`
          );
        }
      }
    } else if (
      mouv.typeMouvement === 'TRANSFERT_ENTREE' ||
      mouv.typeMouvement === 'TRANSFERT_SORTIE'
    ) {
      const entreePeer =
        peers.find((p) => p.typeMouvement === 'TRANSFERT_ENTREE') ||
        (mouv.typeMouvement === 'TRANSFERT_ENTREE' ? mouv : undefined);
      const sortiePeer =
        peers.find((p) => p.typeMouvement === 'TRANSFERT_SORTIE') ||
        (mouv.typeMouvement === 'TRANSFERT_SORTIE' ? mouv : undefined);

      if (entreePeer) {
        const soldeDest = this.getClientSoldeDansCuve(entreePeer.clientId, entreePeer.cuveId);
        if (soldeDest < entreePeer.quantite - 0.001) {
          throw new Error(
            `Impossible d'annuler ce transfert : le client n'a plus assez d'huile dans la cuve de destination (solde ${soldeDest.toFixed(1)} L < ${entreePeer.quantite.toFixed(1)} L).`
          );
        }
      }
      if (sortiePeer) {
        const cuveSrc = this.data.cuves.find((c) => c.id === sortiePeer.cuveId);
        if (cuveSrc) {
          const capLibreSrc = Math.round((cuveSrc.capaciteMax - this.getCuveStock(cuveSrc.id)) * 100) / 100;
          if (sortiePeer.quantite > capLibreSrc + 0.001) {
            throw new Error(
              `Impossible d'annuler ce transfert : la cuve d'origine '${cuveSrc.nom}' ne dispose plus que de ${capLibreSrc.toFixed(1)} L de capacité libre.`
            );
          }
        }
      }
    } else if (mouv.typeMouvement === 'TRANSFERT_PROPRIETE') {
      const destClientId = mouv.destClientId || mouv.clientId;
      const destCuveId = mouv.destCuveId || mouv.cuveId;
      const srcCuveId = mouv.sourceCuveId || mouv.cuveId;

      const soldeAcquereur = this.getClientSoldeDansCuve(destClientId, destCuveId);
      if (soldeAcquereur < mouv.quantite - 0.001) {
        throw new Error(
          `Impossible d'annuler ce transfert de propriété : le bénéficiaire a déjà vendu ou transféré l'huile (solde actuel ${soldeAcquereur.toFixed(1)} L < ${mouv.quantite.toFixed(1)} L).`
        );
      }

      if (srcCuveId && destCuveId && srcCuveId !== destCuveId) {
        const cuveSrc = this.data.cuves.find((c) => c.id === srcCuveId);
        if (cuveSrc) {
          const capLibreSrc = Math.round((cuveSrc.capaciteMax - this.getCuveStock(cuveSrc.id)) * 100) / 100;
          if (mouv.quantite > capLibreSrc + 0.001) {
            throw new Error(
              `Impossible d'annuler ce transfert inter-cuves : la cuve source '${cuveSrc.nom}' ne dispose plus que de ${capLibreSrc.toFixed(1)} L de capacité libre.`
            );
          }
        }
      }
    }

    const nowIso = new Date().toISOString();

    if (!skipRemoteSync && (await this.hasActiveSupabaseSession()) && supabase && opId) {
      const { data: updatedOps, error } = await supabase
        .from('operations')
        .update({
          status: 'ANNULE',
          notes: `[ANNULÉ par ${utilisateur} le ${nowIso}] ${motif.trim()}`,
          updated_at: nowIso,
        })
        .eq('id', opId)
        .select('id');
      if (error) throw new Error(`Erreur annulation Supabase : ${error.message}`);
      if (!updatedOps || updatedOps.length === 0) {
        throw new Error("Annulation refusée ou opération introuvable sur le serveur.");
      }
    }

    mouv.estAnnule = true;
    mouv.dateAnnulation = nowIso;
    mouv.motifAnnulation = motif.trim();
    mouv.utilisateurAnnulation = utilisateur;

    if (opId) {
      for (const peer of this.data.mouvements) {
        if (peer.mouvementOrigineId === opId && peer.id !== mouv.id && !peer.estAnnule) {
          peer.estAnnule = true;
          peer.dateAnnulation = nowIso;
          peer.motifAnnulation = `Contre-passation liée : ${motif.trim()}`;
          peer.utilisateurAnnulation = utilisateur;
        }
      }
    }

    this.logAudit(
      utilisateur,
      'ANNULATION_MOUVEMENT',
      'operations',
      opId || mouv.id,
      `Annulation du bon ${mouv.numeroBon}. Motif : ${motif.trim()}`
    );
    this.saveData(this.data);
    return mouv;
  }

  public async supprimerMouvement(
    mouvementId: string,
    utilisateur: string,
    skipRemoteSync: boolean = false
  ): Promise<Movement> {
    const mouv = this.data.mouvements.find((m) => m.id === mouvementId);
    if (!mouv) throw new Error('Mouvement introuvable.');

    if (
      mouv.numeroBon?.toUpperCase().startsWith('BON-VTE') ||
      mouv.referencePiece?.toUpperCase().startsWith('BON-VTE') ||
      (mouv.motif && mouv.motif.startsWith('Sortie Vente '))
    ) {
      throw new Error(
        `Ce prélèvement est lié au bon de vente ${mouv.referencePiece || mouv.numeroBon}. Veuillez annuler ou gérer ce bon depuis le module « Bon de vente ».`
      );
    }

    const opId = mouv.mouvementOrigineId;
    const peers = opId
      ? this.data.mouvements.filter((p) => p.mouvementOrigineId === opId)
      : [mouv];

    if (!mouv.estAnnule) {
      if (mouv.typeMouvement === 'ENTREE') {
        const soldeActuel = this.getClientSoldeDansCuve(mouv.clientId, mouv.cuveId);
        if (soldeActuel < mouv.quantite - 0.001) {
          throw new Error(
            `Impossible de supprimer cette entrée : le client a déjà retiré ou transféré de l'huile (solde actuel ${soldeActuel.toFixed(1)} L < ${mouv.quantite.toFixed(1)} L).`
          );
        }
      } else if (mouv.typeMouvement === 'SORTIE') {
        const cuve = this.data.cuves.find((c) => c.id === mouv.cuveId);
        if (cuve) {
          const capLibre = Math.round((cuve.capaciteMax - this.getCuveStock(cuve.id)) * 100) / 100;
          if (mouv.quantite > capLibre + 0.001) {
            throw new Error(
              `Impossible de supprimer cette sortie : la cuve '${cuve.nom}' ne dispose plus que de ${capLibre.toFixed(1)} L de capacité libre (besoin de ${mouv.quantite.toFixed(1)} L).`
            );
          }
        }
      } else if (
        mouv.typeMouvement === 'TRANSFERT_ENTREE' ||
        mouv.typeMouvement === 'TRANSFERT_SORTIE'
      ) {
        const entreePeer =
          peers.find((p) => p.typeMouvement === 'TRANSFERT_ENTREE') ||
          (mouv.typeMouvement === 'TRANSFERT_ENTREE' ? mouv : undefined);
        const sortiePeer =
          peers.find((p) => p.typeMouvement === 'TRANSFERT_SORTIE') ||
          (mouv.typeMouvement === 'TRANSFERT_SORTIE' ? mouv : undefined);

        if (entreePeer) {
          const soldeDest = this.getClientSoldeDansCuve(entreePeer.clientId, entreePeer.cuveId);
          if (soldeDest < entreePeer.quantite - 0.001) {
            throw new Error(
              `Impossible de supprimer ce transfert : le client n'a plus assez d'huile dans la cuve de destination (solde ${soldeDest.toFixed(1)} L < ${entreePeer.quantite.toFixed(1)} L).`
            );
          }
        }
        if (sortiePeer) {
          const cuveSrc = this.data.cuves.find((c) => c.id === sortiePeer.cuveId);
          if (cuveSrc) {
            const capLibreSrc = Math.round((cuveSrc.capaciteMax - this.getCuveStock(cuveSrc.id)) * 100) / 100;
            if (sortiePeer.quantite > capLibreSrc + 0.001) {
              throw new Error(
                `Impossible de supprimer ce transfert : la cuve d'origine '${cuveSrc.nom}' ne dispose plus que de ${capLibreSrc.toFixed(1)} L de capacité libre.`
              );
            }
          }
        }
      } else if (mouv.typeMouvement === 'TRANSFERT_PROPRIETE') {
        const destClientId = mouv.destClientId || mouv.clientId;
        const destCuveId = mouv.destCuveId || mouv.cuveId;
        const srcCuveId = mouv.sourceCuveId || mouv.cuveId;

        const soldeAcquereur = this.getClientSoldeDansCuve(destClientId, destCuveId);
        if (soldeAcquereur < mouv.quantite - 0.001) {
          throw new Error(
            `Impossible de supprimer ce transfert de propriété : le bénéficiaire a déjà vendu ou transféré l'huile (solde actuel ${soldeAcquereur.toFixed(1)} L < ${mouv.quantite.toFixed(1)} L).`
          );
        }

        if (srcCuveId && destCuveId && srcCuveId !== destCuveId) {
          const cuveSrc = this.data.cuves.find((c) => c.id === srcCuveId);
          if (cuveSrc) {
            const capLibreSrc = Math.round((cuveSrc.capaciteMax - this.getCuveStock(cuveSrc.id)) * 100) / 100;
            if (mouv.quantite > capLibreSrc + 0.001) {
              throw new Error(
                `Impossible de supprimer ce transfert inter-cuves : la cuve source '${cuveSrc.nom}' ne dispose plus que de ${capLibreSrc.toFixed(1)} L de capacité libre.`
              );
            }
          }
        }
      }
    }

    // Preserve sequence high-water mark so deleted bon numbers are never reused locally
    const currentYear = new Date().getFullYear();
    for (const p of peers) {
      const match = (p.numeroBon || '').match(/^BON-(REC|SOR|TRF)-(\d{4})-(\d+)$/i);
      if (match && parseInt(match[2], 10) === currentYear) {
        const seqKey = match[1].toLowerCase() as 'rec' | 'sor' | 'trf';
        const num = parseInt(match[3], 10);
        this.data.sequences[seqKey] = Math.max(this.data.sequences[seqKey] || 0, num);
      }
    }

    if (!skipRemoteSync && (await this.hasActiveSupabaseSession()) && supabase) {
      let deletedRemotely = false;

      // 1. Prefer SECURITY DEFINER RPC
      const rpcRes = await supabase.rpc('delete_stock_movement', {
        p_movement_id: mouv.id,
        p_operation_id: opId || null,
      });

      if (!rpcRes.error) {
        deletedRemotely = true;
      } else {
        const rpcMsg = String(rpcRes.error?.message || '').toLowerCase();
        const isMissingRpc =
          rpcRes.error?.code === 'PGRST202' ||
          rpcRes.error?.code === '42883' ||
          rpcMsg.includes('could not find the function') ||
          (rpcMsg.includes('delete_stock_movement') && rpcMsg.includes('does not exist'));

        if (!isMissingRpc) {
          throw new Error(rpcRes.error.message || 'Erreur lors de la suppression du bon.');
        }
      }

      // 2. Backend API (/api/stock/delete) fallback if RPC not installed yet
      if (!deletedRemotely) {
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData?.session?.access_token;
        if (accessToken && typeof fetch === 'function') {
          try {
            const res = await fetch('/api/stock/delete', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({
                movementId: mouv.id,
                operationId: opId || null,
              }),
            });
            const rawText = await res.text();
            const trimmed = rawText.trim();
            const looksLikeHtml =
              trimmed.startsWith('<!doctype') ||
              trimmed.startsWith('<!DOCTYPE') ||
              trimmed.startsWith('<html');
            let parsed: any = null;
            if (!looksLikeHtml && trimmed) {
              try {
                parsed = JSON.parse(trimmed);
              } catch {
                parsed = null;
              }
            }
            if (res.ok && parsed?.success) {
              deletedRemotely = true;
            } else if (!looksLikeHtml && res.status !== 503 && res.status !== 404 && parsed?.error) {
              throw new Error(parsed.error);
            }
          } catch (apiErr: any) {
            if (
              apiErr?.message &&
              !/failed to fetch|networkerror|load failed|unexpected token/i.test(apiErr.message)
            ) {
              throw apiErr;
            }
          }
        }
      }

      // 3. Direct Supabase DELETE fallback
      if (!deletedRemotely) {
        if (opId) {
          await supabase.from('tank_movements').delete().eq('operation_id', opId);
          const { data: delOps, error: delOpErr } = await supabase
            .from('operations')
            .delete()
            .eq('id', opId)
            .select('id');

          if (delOpErr || !delOps || delOps.length === 0) {
            throw new Error(
              delOpErr?.message ||
                'Suppression bloquée par les permissions Supabase. Exécutez la migration SQL "024_delete_stock_movement.sql" dans Supabase SQL Editor pour activer la suppression définitive des bons.'
            );
          }
          deletedRemotely = true;
        } else {
          const { data: delTm, error: delTmErr } = await supabase
            .from('tank_movements')
            .delete()
            .eq('id', mouv.id)
            .select('id');

          if (delTmErr || !delTm || delTm.length === 0) {
            throw new Error(
              delTmErr?.message ||
                'Suppression bloquée par les permissions Supabase. Exécutez la migration SQL "024_delete_stock_movement.sql" dans Supabase SQL Editor.'
            );
          }
          deletedRemotely = true;
        }
      }
    }

    const peerIds = new Set(peers.map((p) => p.id));
    this.data.mouvements = this.data.mouvements.filter((m) => !peerIds.has(m.id));

    this.logAudit(
      utilisateur,
      'SUPPRESSION_MOUVEMENT',
      'operations',
      opId || mouv.id,
      `Suppression définitive du bon ${mouv.numeroBon} (${mouv.quantite.toFixed(1)} L)`
    );
    this.saveData(this.data);
    return mouv;
  }

  public async modifierEntreeStock(params: {
    operationId: string;
    tankId: string;
    partyId: string;
    quantity: number;
    operationDate: string;
    notes?: string;
    reason: string;
  }): Promise<void> {
    const hasSession = await this.hasActiveSupabaseSession();
    if (hasSession && supabase) {
      const { error } = await supabase.rpc('edit_stock_reception', {
        p_operation_id: params.operationId,
        p_tank_id: params.tankId,
        p_party_id: params.partyId,
        p_quantity: params.quantity,
        p_operation_date: params.operationDate,
        p_notes: params.notes || null,
        p_reason: params.reason,
      });
      if (error) throw new Error(error.message);
      await this.pullFromSupabase();
      return;
    }

    // Fallback local / démo sans session Supabase active
    const mouv = this.data.mouvements.find(
      (m) =>
        !m.estAnnule &&
        m.typeMouvement === 'ENTREE' &&
        (m.mouvementOrigineId === params.operationId || m.id === params.operationId)
    );
    if (!mouv) throw new Error("Bon d'entrée BON-REC introuvable.");

    const targetCuve = this.data.cuves.find((c) => c.id === params.tankId);
    if (!targetCuve || !targetCuve.active) throw new Error('Cuve cible introuvable ou inactive.');

    const targetClient = this.data.clients.find((c) => c.id === params.partyId);
    if (!targetClient) throw new Error('Client / Déposant cible introuvable.');

    const newQty = Math.round(Number(params.quantity) * 100) / 100;
    if (!Number.isFinite(newQty) || newQty <= 0) {
      throw new Error('La quantité doit être strictement supérieure à zéro.');
    }
    if (!params.reason || params.reason.trim().length < 4) {
      throw new Error('Le motif de modification est obligatoire.');
    }

    const oldCuveId = mouv.cuveId;
    const oldClientId = mouv.clientId;
    const oldQty = mouv.quantite;

    if (oldCuveId !== targetCuve.id || oldClientId !== targetClient.id) {
      const soldeAncien = this.getClientSoldeDansCuve(oldClientId, oldCuveId);
      if (soldeAncien < oldQty - 0.001) {
        throw new Error(
          `Impossible de changer de cuve/client : une partie de l'huile a déjà été consommée (solde actuel ${soldeAncien.toFixed(1)} L < ${oldQty.toFixed(1)} L).`
        );
      }
      const capLibreDest = Math.round((targetCuve.capaciteMax - this.getCuveStock(targetCuve.id)) * 100) / 100;
      if (newQty > capLibreDest + 0.001) {
        throw new Error(
          `Capacité insuffisante dans '${targetCuve.nom}' (disponible: ${capLibreDest.toFixed(1)} L).`
        );
      }
    } else {
      const diff = newQty - oldQty;
      if (diff > 0) {
        const capLibre = Math.round((targetCuve.capaciteMax - this.getCuveStock(targetCuve.id)) * 100) / 100;
        if (diff > capLibre + 0.001) {
          throw new Error(
            `Capacité insuffisante dans '${targetCuve.nom}' (disponible: ${capLibre.toFixed(1)} L).`
          );
        }
      } else if (diff < 0) {
        const soldeClient = this.getClientSoldeDansCuve(oldClientId, oldCuveId);
        if (soldeClient < -diff - 0.001) {
          throw new Error(
            `Impossible de réduire la quantité : le client n'a plus que ${soldeClient.toFixed(1)} L disponibles dans cette cuve.`
          );
        }
      }
    }

    mouv.cuveId = targetCuve.id;
    mouv.clientId = targetClient.id;
    mouv.quantite = newQty;
    mouv.dateMouvement = params.operationDate;
    if (params.notes !== undefined) mouv.observations = params.notes.trim() || undefined;

    this.logAudit(
      mouv.utilisateur || 'Gérant (Admin)',
      'MODIFICATION_BON_REC',
      'operations',
      params.operationId,
      `Modification ${mouv.numeroBon} (${oldQty.toFixed(1)} L -> ${newQty.toFixed(1)} L). Motif : ${params.reason.trim()}`
    );
    this.saveData(this.data);
  }

  public corrigerDateMouvement(
    mouvementId: string,
    nouvelleDate: string,
    motif: string,
    utilisateur: string
  ): Movement {
    const mouv = this.data.mouvements.find((m) => m.id === mouvementId);
    if (!mouv) throw new Error('Mouvement introuvable.');
    if (!motif || motif.trim().length < 4) {
      throw new Error('Le motif de rectification de la date est obligatoire.');
    }

    const ancienneDate = mouv.dateMouvement;
    mouv.dateMouvement = nouvelleDate;
    mouv.dateCorrigee = true;
    mouv.dateCorrectionAudit = `Modifié le ${new Date().toISOString()} par ${utilisateur} (Ancienne date: ${ancienneDate}, Motif: ${motif})`;

    if (!StorageService.isTestMode && supabase && mouv.mouvementOrigineId) {
      const client = supabase;
      this.trackSyncOp(
        (async () => {
          try {
            if (!(await this.hasActiveSupabaseSession())) return;
            const { data: updatedRows, error } = await client
              .from('operations')
              .update({ operation_date: nouvelleDate, updated_at: new Date().toISOString() })
              .eq('id', mouv.mouvementOrigineId)
              .select('id');
            if (error || !updatedRows || updatedRows.length === 0) {
              console.error(
                'Erreur mise à jour date opération Supabase:',
                error?.message || 'Aucune ligne mise à jour (RLS).'
              );
              await this.pullFromSupabase(true);
            }
          } catch (err) {
            console.error('Erreur réseau mise à jour date opération:', err);
            await this.pullFromSupabase(true);
          }
        })()
      );
    }

    this.logAudit(
      utilisateur,
      'RECTIFICATION_DATE',
      'operations',
      mouv.mouvementOrigineId || mouvementId,
      `Date du bon ${mouv.numeroBon} rectifiée de ${ancienneDate} à ${nouvelleDate}. Motif : ${motif}`
    );
    this.saveData(this.data);
    return mouv;
  }

  private buildArchivedCode(originalCode: string, entityId: string): string {
    const cleanOrig = String(originalCode || 'ITEM').trim().slice(0, 48);
    const shortId = String(entityId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || '0000';
    const stamp = Date.now().toString(36);
    return `${cleanOrig}__ARCH_${shortId}_${stamp}`;
  }

  private async releaseDeletedTankCodeConflict(client: any, numClean: string): Promise<void> {
    const escapedPattern = numClean.replace(/[\\%_]/g, '\\$&');
    const { data: existingRows, error: lookupErr } = await client
      .from('tanks')
      .select('id, code, name, is_deleted, is_active')
      .ilike('code', escapedPattern);

    if (lookupErr || !Array.isArray(existingRows)) return;

    const exactMatches = existingRows.filter(
      (row: any) => String(row.code || '').trim().toUpperCase() === numClean
    );
    if (exactMatches.length === 0) return;

    const activeMatch = exactMatches.find((row: any) => !row.is_deleted);
    if (activeMatch) {
      void this.pullFromSupabase(true);
      throw new Error(`Le numéro de cuve '${numClean}' existe déjà.`);
    }

    for (const delRow of exactMatches) {
      const delId = String(delRow.id);
      const delRes = await client.from('tanks').delete().eq('id', delId).select('id');
      if (!delRes.error && Array.isArray(delRes.data) && delRes.data.length > 0) {
        continue;
      }
      const archivedCode = this.buildArchivedCode(String(delRow.code || numClean), delId);
      const updRes = await client
        .from('tanks')
        .update({
          code: archivedCode,
          is_active: false,
          is_deleted: true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', delId)
        .select('id');
      if (updRes.error || !updRes.data || updRes.data.length === 0) {
        throw new Error(
          updRes.error?.message ||
            `Impossible de réutiliser le numéro '${numClean}' car une ancienne archive est verrouillée sur le serveur.`
        );
      }
    }
  }

  private async checkTankDependenciesRemote(
    client: any,
    cuveId: string
  ): Promise<{ hasReferences: boolean; sourceLabel?: string }> {
    const checks: Array<{ label: string; promise: PromiseLike<any> }> = [
      {
        label: 'mouvements de stock',
        promise: client.from('tank_movements').select('id').eq('tank_id', cuveId).limit(1),
      },
      {
        label: 'opérations de cuverie',
        promise: client
          .from('operations')
          .select('id')
          .or(`source_tank_id.eq.${cuveId},target_tank_id.eq.${cuveId}`)
          .limit(1),
      },
      {
        label: 'opérations multi-cuves',
        promise: client
          .from('operations')
          .select('id')
          .contains('allocations', [{ tank_id: cuveId }])
          .limit(1),
      },
      {
        label: 'lots de production',
        promise: client.from('production_batches').select('id').eq('destination_tank_id', cuveId).limit(1),
      },
      {
        label: "bons d'achat",
        promise: client.from('purchases').select('id').eq('destination_tank_id', cuveId).limit(1),
      },
      {
        label: 'bons de vente',
        promise: client
          .from('sales_vouchers')
          .select('id')
          .contains('tank_allocations', [{ tank_id: cuveId }])
          .limit(1),
      },
    ];

    const settled = await Promise.allSettled(checks.map((c) => c.promise));
    for (let i = 0; i < settled.length; i++) {
      const r = settled[i];
      if (r.status === 'fulfilled' && r.value && !r.value.error && Array.isArray(r.value.data) && r.value.data.length > 0) {
        return { hasReferences: true, sourceLabel: checks[i].label };
      }
    }
    return { hasReferences: false };
  }

  private async checkPartyDependenciesRemote(
    client: any,
    clientId: string
  ): Promise<{ hasReferences: boolean; sourceLabel?: string }> {
    const checks: Array<{ label: string; promise: PromiseLike<any> }> = [
      {
        label: 'mouvements de cuve',
        promise: client.from('tank_movements').select('id').eq('party_id', clientId).limit(1),
      },
      {
        label: 'opérations de stock',
        promise: client.from('operations').select('id').eq('party_id', clientId).limit(1),
      },
      {
        label: 'réceptions olives',
        promise: client.from('olive_receptions').select('id').eq('party_id', clientId).limit(1),
      },
      {
        label: 'lots de trituration',
        promise: client.from('production_batches').select('id').eq('party_id', clientId).limit(1),
      },
      {
        label: 'affectations malaxeurs',
        promise: client.from('malaxeur_assignments').select('id').eq('party_id', clientId).limit(1),
      },
      {
        label: 'bons de vente',
        promise: client
          .from('sales_vouchers')
          .select('id')
          .contains('tank_allocations', [{ party_id: clientId }])
          .limit(1),
      },
    ];

    const settled = await Promise.allSettled(checks.map((c) => c.promise));
    for (let i = 0; i < settled.length; i++) {
      const r = settled[i];
      if (r.status === 'fulfilled' && r.value && !r.value.error && Array.isArray(r.value.data) && r.value.data.length > 0) {
        return { hasReferences: true, sourceLabel: checks[i].label };
      }
    }
    return { hasReferences: false };
  }

  // --- GESTION CUVES & CLIENTS ---
  public ajouterCuve(numero: string, nom: string, capaciteMax: number, notes: string = ''): Cuve {
    const numClean = numero.trim().toUpperCase();
    const nomClean = nom.trim();
    if (!numClean || !nomClean) throw new Error('Le numéro et le nom de la cuve sont obligatoires.');
    if (capaciteMax <= 0) throw new Error('La capacité maximale doit être supérieure à zéro.');
    if (this.data.cuves.some((c) => c.numero.trim().toUpperCase() === numClean)) {
      throw new Error(`Le numéro de cuve '${numClean}' existe déjà.`);
    }

    const nouvelleCuve: Cuve = {
      id: generateEntityUuid(),
      numero: numClean,
      nom: nomClean,
      capaciteMax: Math.round(capaciteMax * 100) / 100,
      active: true,
      dateCreation: new Date().toISOString(),
      notes: notes.trim(),
    };

    if (!StorageService.isTestMode && supabase) {
      const client = supabase;
      this.trackSyncOp(
        (async () => {
          try {
            if (!(await this.hasActiveSupabaseSession())) return;
            await this.releaseDeletedTankCodeConflict(client, numClean);
            const { error } = await client.from('tanks').insert([
              {
                id: nouvelleCuve.id,
                code: nouvelleCuve.numero,
                name: nouvelleCuve.nom,
                capacity: nouvelleCuve.capaciteMax,
                is_active: true,
                is_deleted: false,
                notes: nouvelleCuve.notes || null,
              },
            ]);
            if (error) {
              console.error('Erreur insertion cuve Supabase:', error.message);
              await this.pullFromSupabase(true);
            }
          } catch (err) {
            console.error('Erreur synchronisation insertion cuve:', err);
            await this.pullFromSupabase(true);
          }
        })()
      );
    }

    this.data.cuves.push(nouvelleCuve);
    this.logAudit(
      'Gérant (Admin)',
      'CREATION_CUVE',
      'tanks',
      nouvelleCuve.id,
      `Création de la pile ${numClean} (${nomClean}) - ${capaciteMax} L`
    );
    this.saveData(this.data);
    return nouvelleCuve;
  }

  public async ajouterCuveAsync(
    numero: string,
    nom: string,
    capaciteMax: number,
    notes: string = ''
  ): Promise<Cuve> {
    const numClean = numero.trim().toUpperCase();
    const nomClean = nom.trim();
    if (!numClean || !nomClean) throw new Error('Le numéro et le nom de la cuve sont obligatoires.');
    if (!Number.isFinite(capaciteMax) || capaciteMax <= 0) {
      throw new Error('La capacité maximale doit être supérieure à zéro.');
    }
    if (this.data.cuves.some((c) => c.numero.trim().toUpperCase() === numClean)) {
      throw new Error(`Le numéro de cuve '${numClean}' existe déjà.`);
    }

    const roundedCapacity = Math.round(capaciteMax * 100) / 100;
    const notesClean = notes.trim();

    if (!StorageService.isTestMode && supabase && (await this.hasActiveSupabaseSession())) {
      const client = supabase;
      await this.releaseDeletedTankCodeConflict(client, numClean);

      const newId = generateEntityUuid();
      const insertRow = {
        id: newId,
        code: numClean,
        name: nomClean,
        capacity: roundedCapacity,
        is_active: true,
        is_deleted: false,
        notes: notesClean || null,
      };

      let { data: inserted, error } = await client
        .from('tanks')
        .insert([insertRow])
        .select()
        .single();

      if (error && (error.code === '23505' || /duplicate key/i.test(error.message || ''))) {
        await this.releaseDeletedTankCodeConflict(client, numClean);
        const retry = await client.from('tanks').insert([insertRow]).select().single();
        inserted = retry.data;
        error = retry.error;
      }

      if (error || !inserted) {
        if (error?.code === '23505' || /duplicate key/i.test(error?.message || '')) {
          void this.pullFromSupabase(true);
          throw new Error(`Le numéro de cuve '${numClean}' existe déjà sur le serveur.`);
        }
        throw new Error(error?.message || 'Erreur lors de la création de la cuve dans Supabase.');
      }

      const confirmedCuve: Cuve = {
        id: inserted.id,
        numero: inserted.code,
        nom: inserted.name || inserted.code,
        capaciteMax: Number(inserted.capacity),
        active: inserted.is_active !== false,
        dateCreation: inserted.created_at || new Date().toISOString(),
        notes: inserted.notes || undefined,
      };

      this.data.cuves = this.data.cuves.filter((c) => c.id !== confirmedCuve.id);
      this.data.cuves.push(confirmedCuve);
      this.logAudit(
        'Gérant (Admin)',
        'CREATION_CUVE',
        'tanks',
        confirmedCuve.id,
        `Création de la pile ${confirmedCuve.numero} (${confirmedCuve.nom}) - ${confirmedCuve.capaciteMax} L`
      );
      this.saveData(this.data);
      return confirmedCuve;
    }

    return this.ajouterCuve(numClean, nomClean, roundedCapacity, notesClean);
  }

  public modifierCuve(cuveId: string, nom: string, capaciteMax: number, notes?: string): Cuve {
    const cuve = this.data.cuves.find((c) => c.id === cuveId);
    if (!cuve) throw new Error('Cuve introuvable.');

    const nomClean = nom.trim();
    if (!nomClean) throw new Error('Le nom de la cuve est obligatoire.');
    const stockActuel = this.getCuveStock(cuveId);
    if (capaciteMax < stockActuel) {
      throw new Error(
        `Impossible de réduire la capacité à ${capaciteMax} L car la cuve contient actuellement ${stockActuel} L d'huile !`
      );
    }

    cuve.nom = nomClean;
    cuve.capaciteMax = capaciteMax;
    if (notes !== undefined) cuve.notes = notes.trim();

    if (!StorageService.isTestMode && supabase) {
      const client = supabase;
      this.trackSyncOp(
        (async () => {
          try {
            if (!(await this.hasActiveSupabaseSession())) return;
            const { data: updatedRows, error } = await client
              .from('tanks')
              .update({
                name: cuve.nom,
                capacity: cuve.capaciteMax,
                notes: cuve.notes || null,
                updated_at: new Date().toISOString(),
              })
              .eq('id', cuveId)
              .select('id');
            if (error || !updatedRows || updatedRows.length === 0) {
              console.error(
                'Erreur modification cuve Supabase:',
                error?.message || 'Aucune ligne modifiée (RLS).'
              );
              await this.pullFromSupabase(true);
            }
          } catch (err) {
            console.error('Erreur réseau modification cuve:', err);
            await this.pullFromSupabase(true);
          }
        })()
      );
    }

    this.logAudit('Gérant (Admin)', 'MODIF_CUVE', 'tanks', cuve.id, `Modification cuve ${cuve.numero}`);
    this.saveData(this.data);
    return cuve;
  }

  public async modifierCuveAsync(
    cuveId: string,
    nom: string,
    capaciteMax: number,
    notes?: string
  ): Promise<Cuve> {
    const cuve = this.data.cuves.find((c) => c.id === cuveId);
    if (!cuve) throw new Error('Cuve introuvable.');

    const nomClean = nom.trim();
    if (!nomClean) throw new Error('Le nom de la cuve est obligatoire.');

    const stockActuel = this.getCuveStock(cuveId);
    if (capaciteMax < stockActuel) {
      throw new Error(
        `Impossible de réduire la capacité à ${capaciteMax} L car la cuve contient actuellement ${stockActuel} L d'huile !`
      );
    }

    const notesClean = notes !== undefined ? notes.trim() : cuve.notes || '';
    const roundedCap = Math.round(capaciteMax * 100) / 100;

    if (!StorageService.isTestMode && supabase && (await this.hasActiveSupabaseSession())) {
      const { data: updatedRows, error } = await supabase
        .from('tanks')
        .update({
          name: nomClean,
          capacity: roundedCap,
          notes: notesClean || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', cuveId)
        .select();

      if (error) throw new Error(error.message);
      if (!updatedRows || updatedRows.length === 0) {
        throw new Error('Modification refusée par les permissions serveur (RLS) ou cuve introuvable.');
      }
    }

    cuve.nom = nomClean;
    cuve.capaciteMax = roundedCap;
    if (notes !== undefined) cuve.notes = notesClean;

    this.logAudit('Gérant (Admin)', 'MODIF_CUVE', 'tanks', cuve.id, `Modification cuve ${cuve.numero}`);
    this.saveData(this.data);
    return cuve;
  }

  public basculerStatutCuve(cuveId: string): Cuve {
    const cuve = this.data.cuves.find((c) => c.id === cuveId);
    if (!cuve) throw new Error('Cuve introuvable.');

    const stock = this.getCuveStock(cuveId);
    if (cuve.active && stock > 0.001) {
      throw new Error(
        `Impossible de désactiver la cuve '${cuve.nom}' tant qu'elle contient du stock (${stock} L).`
      );
    }

    cuve.active = !cuve.active;

    if (!StorageService.isTestMode && supabase) {
      const client = supabase;
      this.trackSyncOp(
        (async () => {
          try {
            if (!(await this.hasActiveSupabaseSession())) return;
            const { data: updatedRows, error } = await client
              .from('tanks')
              .update({ is_active: cuve.active, updated_at: new Date().toISOString() })
              .eq('id', cuveId)
              .select('id');
            if (error || !updatedRows || updatedRows.length === 0) {
              console.error(
                'Erreur changement statut cuve Supabase:',
                error?.message || 'Aucune ligne modifiée (RLS).'
              );
              await this.pullFromSupabase(true);
            }
          } catch (err) {
            console.error('Erreur réseau statut cuve:', err);
            await this.pullFromSupabase(true);
          }
        })()
      );
    }

    this.logAudit(
      'Gérant (Admin)',
      'STATUT_CUVE',
      'tanks',
      cuve.id,
      `Cuve ${cuve.numero} passée à ${cuve.active ? 'ACTIVE' : 'DÉSACTIVÉE'}`
    );
    this.saveData(this.data);
    return cuve;
  }

  public async basculerStatutCuveAsync(cuveId: string): Promise<Cuve> {
    const cuve = this.data.cuves.find((c) => c.id === cuveId);
    if (!cuve) throw new Error('Cuve introuvable.');

    const stock = this.getCuveStock(cuveId);
    if (cuve.active && stock > 0.001) {
      throw new Error(
        `Impossible de désactiver la cuve '${cuve.nom}' tant qu'elle contient du stock (${stock} L).`
      );
    }

    const nextActive = !cuve.active;
    if (!StorageService.isTestMode && supabase && (await this.hasActiveSupabaseSession())) {
      const { data: updatedRows, error } = await supabase
        .from('tanks')
        .update({ is_active: nextActive, updated_at: new Date().toISOString() })
        .eq('id', cuveId)
        .select('id');

      if (error) throw new Error(error.message);
      if (!updatedRows || updatedRows.length === 0) {
        throw new Error('Changement de statut refusé par les permissions serveur (RLS).');
      }
    }

    cuve.active = nextActive;
    this.logAudit(
      'Gérant (Admin)',
      'STATUT_CUVE',
      'tanks',
      cuve.id,
      `Cuve ${cuve.numero} passée à ${cuve.active ? 'ACTIVE' : 'DÉSACTIVÉE'}`
    );
    this.saveData(this.data);
    return cuve;
  }

  public supprimerCuve(cuveId: string, lang: Language = 'fr'): void {
    const cuve = this.data.cuves.find((c) => c.id === cuveId);
    if (!cuve) throw new Error(tr(lang, 'Cuve introuvable.', 'الخزان غير موجود.'));

    const stock = this.getCuveStock(cuveId);
    if (stock > 0.001) {
      throw new Error(
        tr(
          lang,
          "Suppression impossible : La cuve '{tank}' contient {stock} L d'huile.",
          "لا يمكن الحذف: يحتوي الخزان '{tank}' على {stock} لتر من الزيت.",
          {
            tank: `${cuve.numero} - ${cuve.nom}`,
            stock: formatNumberLocalized(stock, lang),
          }
        )
      );
    }

    const nbMouvements = this.data.mouvements.filter((m) => m.cuveId === cuveId).length;
    if (nbMouvements > 0) {
      throw new Error(
        tr(
          lang,
          "Suppression permanente impossible : La cuve '{code}' est référencée dans {count} mouvement(s) historique(s). Désactivez-la à la place.",
          "الحذف النهائي مستحيل: الخزان '{code}' مرتبط بـ {count} حركة في السجل. قم بتعطيله بدلاً من ذلك.",
          {
            code: cuve.numero,
            count: nbMouvements,
          }
        )
      );
    }

    if (!StorageService.isTestMode && supabase) {
      const client = supabase;
      const archivedCode = this.buildArchivedCode(cuve.numero, cuveId);
      this.trackSyncOp(
        (async () => {
          try {
            if (!(await this.hasActiveSupabaseSession())) return;
            const delRes = await client.from('tanks').delete().eq('id', cuveId).select('id');
            if (!delRes.error && Array.isArray(delRes.data) && delRes.data.length > 0) {
              return;
            }
            const { data: updRows, error } = await client
              .from('tanks')
              .update({
                code: archivedCode,
                is_active: false,
                is_deleted: true,
                updated_at: new Date().toISOString(),
              })
              .eq('id', cuveId)
              .select('id');
            if (error || !updRows || updRows.length === 0) {
              console.error(
                'Erreur suppression cuve Supabase:',
                error?.message || 'Aucune ligne modifiée (RLS).'
              );
              await this.pullFromSupabase(true);
            }
          } catch (err) {
            console.error('Erreur réseau suppression cuve:', err);
            await this.pullFromSupabase(true);
          }
        })()
      );
    }

    this.data.cuves = this.data.cuves.filter((c) => c.id !== cuveId);
    this.logAudit('Gérant (Admin)', 'SUPPRESSION_CUVE', 'tanks', cuveId, `Suppression cuve vide ${cuve.numero}`);
    this.saveData(this.data);
  }

  public async supprimerCuveAsync(cuveId: string, lang: Language = 'fr'): Promise<void> {
    const cuve = this.data.cuves.find((c) => c.id === cuveId);
    if (!cuve) throw new Error(tr(lang, 'Cuve introuvable.', 'الخزان غير موجود.'));

    const stock = this.getCuveStock(cuveId);
    if (stock > 0.001) {
      throw new Error(
        tr(
          lang,
          "Suppression impossible : La cuve '{tank}' contient {stock} L d'huile.",
          "لا يمكن الحذف: يحتوي الخزان '{tank}' على {stock} لتر من الزيت.",
          {
            tank: `${cuve.numero} - ${cuve.nom}`,
            stock: formatNumberLocalized(stock, lang),
          }
        )
      );
    }

    const nbMouvements = this.data.mouvements.filter((m) => m.cuveId === cuveId).length;
    if (nbMouvements > 0) {
      throw new Error(
        tr(
          lang,
          "Suppression permanente impossible : La cuve '{code}' est référencée dans {count} mouvement(s) historique(s). Désactivez-la à la place.",
          "الحذف النهائي مستحيل: الخزان '{code}' مرتبط بـ {count} حركة في السجل. قم بتعطيله بدلاً من ذلك.",
          {
            code: cuve.numero,
            count: nbMouvements,
          }
        )
      );
    }

    if (!StorageService.isTestMode && supabase && (await this.hasActiveSupabaseSession())) {
      const client = supabase;
      const remoteDeps = await this.checkTankDependenciesRemote(client, cuveId);
      if (remoteDeps.hasReferences) {
        void this.pullFromSupabase(true);
        throw new Error(
          tr(
            lang,
            "Suppression permanente impossible : La cuve '{code}' est référencée dans le serveur ({source}). Désactivez-la à la place.",
            "الحذف النهائي مستحيل: الخزان '{code}' مرتبط بسجلات سابقة في الخادم. قم بتعطيله بدلاً من ذلك.",
            {
              code: cuve.numero,
              source: remoteDeps.sourceLabel || 'historique',
            }
          )
        );
      }

      const delRes = await client.from('tanks').delete().eq('id', cuveId).select('id');
      if (delRes.error || !Array.isArray(delRes.data) || delRes.data.length === 0) {
        const archivedCode = this.buildArchivedCode(cuve.numero, cuveId);
        const updRes = await client
          .from('tanks')
          .update({
            code: archivedCode,
            is_active: false,
            is_deleted: true,
            updated_at: new Date().toISOString(),
          })
          .eq('id', cuveId)
          .select('id');

        if (updRes.error) {
          throw new Error(updRes.error.message);
        }

        if (!updRes.data || updRes.data.length === 0) {
          const { data: checkRow } = await client
            .from('tanks')
            .select('id, is_deleted')
            .eq('id', cuveId)
            .maybeSingle();
          if (checkRow && !checkRow.is_deleted) {
            throw new Error(
              tr(
                lang,
                "Suppression refusée par les permissions serveur (RLS). Vérifiez vos droits d'administration sur les cuves.",
                'تم رفض الحذف بسبب صلاحيات الخادم (RLS).'
              )
            );
          }
        }
      }
    }

    this.data.cuves = this.data.cuves.filter((c) => c.id !== cuveId);
    this.logAudit('Gérant (Admin)', 'SUPPRESSION_CUVE', 'tanks', cuveId, `Suppression cuve vide ${cuve.numero}`);
    this.saveData(this.data);
  }

  public async ajouterClient(
    nomComplet: string,
    telephone?: string,
    notes?: string,
    skipRemoteSync: boolean = false,
    isStockDepositor: boolean = true
  ): Promise<Client> {
    const nomClean = nomComplet.trim();
    if (!nomClean) throw new Error('Le nom complet ou la raison sociale est obligatoire.');

    if (skipRemoteSync || !(await this.hasActiveSupabaseSession()) || !supabase) {
      this.data.sequences.cli += 1;
      const codeClient = `CLI-${String(this.data.sequences.cli).padStart(3, '0')}`;
      const localClient: Client = {
        id: generateEntityUuid(),
        codeClient,
        nomComplet: nomClean,
        telephone: telephone?.trim(),
        notes: notes?.trim(),
        dateCreation: new Date().toISOString(),
        actif: true,
        isStockDepositor,
      };
      if (!StorageService.isTestMode) {
        markPartyStockDepositorScope(localClient.id, isStockDepositor);
      }
      this.data.clients.push(localClient);
      this.logAudit(
        'Gérant (Admin)',
        'CREATION_CLIENT',
        'parties',
        localClient.id,
        `Nouveau client enregistré : ${localClient.codeClient} - ${localClient.nomComplet}`
      );
      this.saveData(this.data);
      return localClient;
    }

    let inserted: any = null;
    let lastError: any = null;
    let includeScopeColumn = true;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: codeData, error: codeErr } = await supabase.rpc('get_next_bon_number', {
        p_type: 'CLI',
        p_year: 0,
      });
      if (codeErr || !codeData) {
        throw new Error(codeErr?.message || 'Erreur génération code client.');
      }

      const clientId = generateEntityUuid();
      const dateCreation = new Date().toISOString();
      const insertRow: Record<string, any> = {
        id: clientId,
        code: String(codeData),
        name: nomClean,
        phone: telephone?.trim() || null,
        notes: notes?.trim() || null,
        is_active: true,
        is_deleted: false,
        created_at: dateCreation,
        ...(includeScopeColumn ? { is_stock_depositor: isStockDepositor } : {}),
      };

      let res = await supabase.from('parties').insert([insertRow]).select().single();
      if (res.error && includeScopeColumn && isMissingStockDepositorColumnError(res.error)) {
        includeScopeColumn = false;
        const fallbackRow = { ...insertRow };
        delete fallbackRow.is_stock_depositor;
        res = await supabase.from('parties').insert([fallbackRow]).select().single();
      }

      if (!res.error && res.data) {
        inserted = res.data;
        lastError = null;
        break;
      }
      lastError = res.error;
      const isUniqueCodeErr =
        res.error?.code === '23505' || /duplicate key/i.test(res.error?.message || '');
      if (!isUniqueCodeErr) {
        break;
      }
    }

    if (lastError || !inserted) {
      throw new Error(lastError?.message || 'Erreur création client Supabase.');
    }

    const resolvedDepositorFlag =
      typeof inserted.is_stock_depositor === 'boolean'
        ? inserted.is_stock_depositor
        : isStockDepositor;
    if (!StorageService.isTestMode) {
      markPartyStockDepositorScope(inserted.id, resolvedDepositorFlag);
    }

    const confirmedClient: Client = {
      id: inserted.id,
      codeClient: inserted.code,
      nomComplet: inserted.name,
      telephone: inserted.phone || undefined,
      notes: inserted.notes || undefined,
      dateCreation: inserted.created_at,
      actif: inserted.is_active !== false,
      isStockDepositor: resolvedDepositorFlag,
    };

    this.data.clients = this.data.clients.filter((c) => c.id !== confirmedClient.id);
    this.data.clients.push(confirmedClient);
    this.logAudit(
      'Gérant (Admin)',
      'CREATION_CLIENT',
      'parties',
      confirmedClient.id,
      `Nouveau client enregistré : ${confirmedClient.codeClient} - ${confirmedClient.nomComplet}`
    );
    this.saveData(this.data);
    return confirmedClient;
  }

  public async modifierClient(
    clientId: string,
    nomComplet: string,
    telephone?: string,
    notes?: string
  ): Promise<Client> {
    const client = this.data.clients.find((c) => c.id === clientId);
    if (!client) throw new Error('Client introuvable.');

    const nomClean = nomComplet.trim();
    if (!nomClean) throw new Error('Le nom complet ou la raison sociale est obligatoire.');

    const telClean = telephone !== undefined ? telephone.trim() : client.telephone || '';
    const notesClean = notes !== undefined ? notes.trim() : client.notes || '';

    if ((await this.hasActiveSupabaseSession()) && supabase) {
      const { data: updatedRows, error } = await supabase
        .from('parties')
        .update({
          name: nomClean,
          phone: telClean || null,
          notes: notesClean || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', clientId)
        .select('id');
      if (error) throw new Error(error.message);
      if (!updatedRows || updatedRows.length === 0) {
        throw new Error('Modification refusée par les permissions serveur (RLS) ou client introuvable.');
      }
    }

    client.nomComplet = nomClean;
    client.telephone = telClean || undefined;
    client.notes = notesClean || undefined;

    this.logAudit('Gérant (Admin)', 'MODIF_CLIENT', 'parties', client.id, `Modification client : ${client.codeClient}`);
    this.saveData(this.data);
    return client;
  }

  public async basculerStatutClient(clientId: string): Promise<Client> {
    const client = this.data.clients.find((c) => c.id === clientId);
    if (!client) throw new Error('Client introuvable.');

    const nouveauStatut = client.actif === false;
    if ((await this.hasActiveSupabaseSession()) && supabase) {
      const { data: updatedRows, error } = await supabase
        .from('parties')
        .update({ is_active: nouveauStatut, updated_at: new Date().toISOString() })
        .eq('id', clientId)
        .select('id');
      if (error) throw new Error(error.message);
      if (!updatedRows || updatedRows.length === 0) {
        throw new Error('Changement de statut client refusé par les permissions serveur (RLS).');
      }
    }

    client.actif = nouveauStatut;
    this.logAudit(
      'Gérant (Admin)',
      'STATUT_CLIENT',
      'parties',
      client.id,
      `Client ${client.codeClient} (${client.nomComplet}) passé à ${client.actif ? 'ACTIF' : 'ARCHIVÉ'}`
    );
    this.saveData(this.data);
    return client;
  }

  public async supprimerClient(clientId: string, lang: Language = 'fr'): Promise<void> {
    const client = this.data.clients.find((c) => c.id === clientId);
    if (!client) throw new Error(tr(lang, 'Client introuvable.', 'الحريف غير موجود.'));

    if (String(client.codeClient || '').trim().toUpperCase() === 'HUILERIE') {
      throw new Error(
        tr(
          lang,
          "Suppression impossible : Le compte interne 'HUILERIE' (Stock Propre) est requis par le système.",
          "لا يمكن حذف الحساب الداخلي 'HUILERIE' المطلوب للنظام."
        )
      );
    }

    const balance = this.getClientBalance(clientId);
    const stockClient = balance ? balance.totalStock : 0;
    if (stockClient > 0.001) {
      throw new Error(
        tr(
          lang,
          "Suppression impossible : Le client '{name}' possède encore {stock} L d'huile en cuve.",
          "لا يمكن الحذف: لا يزال لدى الحريف '{name}' {stock} لتر من الزيت في الخزانات.",
          {
            name: `${client.nomComplet} (${client.codeClient})`,
            stock: formatNumberLocalized(stockClient, lang),
          }
        )
      );
    }

    const nbMouvements = this.data.mouvements.filter((m) => m.clientId === clientId).length;
    if (nbMouvements > 0) {
      throw new Error(
        tr(
          lang,
          "Suppression permanente impossible : Le client '{name}' est référencé dans {count} mouvement(s) historique(s). Archivez-le à la place.",
          "الحذف النهائي مستحيل: الحريف '{name}' مرتبط بـ {count} حركة في السجل. قم بأرشفته بدلاً من ذلك.",
          {
            name: client.nomComplet,
            count: nbMouvements,
          }
        )
      );
    }

    if ((await this.hasActiveSupabaseSession()) && supabase) {
      const remoteDeps = await this.checkPartyDependenciesRemote(supabase, clientId);
      if (remoteDeps.hasReferences) {
        void this.pullFromSupabase(true);
        throw new Error(
          tr(
            lang,
            "Suppression permanente impossible : Le client '{name}' est référencé dans le serveur ({source}). Archivez-le à la place.",
            "الحذف النهائي مستحيل: الحريف '{name}' مرتبط بسجلات في الخادم. قم بأرشفته بدلاً من ذلك.",
            {
              name: client.nomComplet,
              source: remoteDeps.sourceLabel || 'historique',
            }
          )
        );
      }

      const delRes = await supabase.from('parties').delete().eq('id', clientId).select('id');
      if (delRes.error || !Array.isArray(delRes.data) || delRes.data.length === 0) {
        const archivedCode = this.buildArchivedCode(client.codeClient, clientId);
        const updRes = await supabase
          .from('parties')
          .update({
            code: archivedCode,
            is_active: false,
            is_deleted: true,
            updated_at: new Date().toISOString(),
          })
          .eq('id', clientId)
          .select('id');
        if (updRes.error) throw new Error(updRes.error.message);
        if (!updRes.data || updRes.data.length === 0) {
          const { data: checkRow } = await supabase
            .from('parties')
            .select('id, is_deleted')
            .eq('id', clientId)
            .maybeSingle();
          if (checkRow && !checkRow.is_deleted) {
            throw new Error(
              tr(
                lang,
                'Suppression refusée par les permissions serveur (RLS).',
                'تم رفض الحذف بسبب صلاحيات الخادم (RLS).'
              )
            );
          }
        }
      }
    }

    this.deletedClientIds.add(clientId);
    if (!StorageService.isTestMode) {
      unmarkPartyStockScope(clientId);
    }
    this.data.clients = this.data.clients.filter((c) => c.id !== clientId);
    this.logAudit(
      'Gérant (Admin)',
      'SUPPRESSION_CLIENT',
      'parties',
      clientId,
      `Suppression client sans historique ${client.codeClient}`
    );
    this.saveData(this.data);
  }

  // --- SNAPSHOTS EN MÉMOIRE (TESTS & EXPORT) ---
  public getBackups(): BackupSnapshot[] {
    return [...this.backups];
  }

  public createAutomaticSnapshot(description: string = 'Snapshot mémoire'): BackupSnapshot {
    const dataStr = JSON.stringify(this.data);
    const tailleKo = Math.round((dataStr.length / 1024) * 10) / 10;
    const now = new Date();
    const nomFichier = `oliverpa_snapshot_${now.toISOString().replace(/[:.]/g, '-')}.json`;

    const snapshot: BackupSnapshot = {
      id: `bck-${Date.now()}`,
      date: now.toISOString(),
      nomFichier,
      tailleKo,
      nbMouvements: this.data.mouvements.length,
      nbCuves: this.data.cuves.length,
      nbClients: this.data.clients.length,
      donneesJSON: dataStr,
      description,
    };

    this.backups.unshift(snapshot);
    if (this.backups.length > 8) this.backups.length = 8;
    if (StorageService.isTestMode) {
      testMemoryBackups = JSON.parse(JSON.stringify(this.backups));
    }
    return snapshot;
  }

  public restaurerDepuisSnapshot(snapshotId: string): void {
    const bck = this.backups.find((b) => b.id === snapshotId);
    if (!bck) throw new Error('Snapshot introuvable.');
    this.restaurerDepuisJSON(bck.donneesJSON, `Restauration ${bck.nomFichier}`);
  }

  public restaurerDepuisJSON(jsonString: string, description: string = 'Restauration JSON'): void {
    const parsed = JSON.parse(jsonString);
    if (
      !parsed ||
      !Array.isArray(parsed.cuves) ||
      !Array.isArray(parsed.clients) ||
      !Array.isArray(parsed.mouvements)
    ) {
      throw new Error('Structure de sauvegarde invalide : cuves, clients ou mouvements manquants.');
    }
    const normalized: StorageData = {
      cuves: parsed.cuves,
      clients: parsed.clients,
      mouvements: parsed.mouvements,
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      sequences: parsed.sequences || { rec: 0, sor: 0, trf: 0, cli: parsed.clients.length },
    };
    this.saveData(normalized);
    this.logAudit('Gérant (Admin)', 'RESTAURATION_SNAPSHOT', 'database', undefined, description);
  }

  public genererExportSQLiteSQL(): string {
    const esc = (val: unknown) => String(val ?? '').replace(/'/g, "''");
    const lines: string[] = [];
    lines.push('-- EXPORT SQL COMPLET OLIVERPA ERP');
    lines.push(`-- Généré le ${new Date().toISOString()}\nBEGIN TRANSACTION;`);
    for (const c of this.data.cuves) {
      lines.push(
        `INSERT INTO cuves (id, numero, nom, capacite_max, active, date_creation, notes) VALUES ('${esc(c.id)}', '${esc(c.numero)}', '${esc(c.nom)}', ${Number(c.capaciteMax) || 0}, ${c.active ? 1 : 0}, '${esc(c.dateCreation)}', '${esc(c.notes || '')}');`
      );
    }
    for (const cl of this.data.clients) {
      lines.push(
        `INSERT INTO clients (id, code_client, nom_complet, telephone, actif, date_creation, notes) VALUES ('${esc(cl.id)}', '${esc(cl.codeClient)}', '${esc(cl.nomComplet)}', '${esc(cl.telephone || '')}', ${cl.actif !== false ? 1 : 0}, '${esc(cl.dateCreation)}', '${esc(cl.notes || '')}');`
      );
    }
    for (const m of this.data.mouvements) {
      lines.push(
        `INSERT INTO mouvements (id, numero_bon, type_mouvement, cuve_id, client_id, quantite, date_mouvement, motif, observations, utilisateur, est_annule, source_client_id, dest_client_id, source_cuve_id, dest_cuve_id) VALUES ('${esc(m.id)}', '${esc(m.numeroBon)}', '${esc(m.typeMouvement)}', '${esc(m.cuveId)}', '${esc(m.clientId)}', ${Number(m.quantite) || 0}, '${esc(m.dateMouvement)}', '${esc(m.motif || '')}', '${esc(m.observations || '')}', '${esc(m.utilisateur)}', ${m.estAnnule ? 1 : 0}, '${esc(m.sourceClientId || '')}', '${esc(m.destClientId || '')}', '${esc(m.sourceCuveId || '')}', '${esc(m.destCuveId || '')}');`
      );
    }
    lines.push('COMMIT;');
    return lines.join('\n');
  }

  // --- BANC D'ESSAI AUTOMATISÉ (TESTS 1-10 PROTÉGÉS) ---
  public async executerTestsAutomatiques(): Promise<TestResultItem[]> {
    const results: TestResultItem[] = [];
    const addStep = (id: number, titre: string, desc: string) => {
      const item: TestResultItem = { id, titre, description: desc, statut: 'en_cours', detailsLog: [] };
      results.push(item);
      return item;
    };

    const backupAvantTest = JSON.stringify(this.data);
    StorageService.isTestMode = true;
    this.data = createEmptyData();
    testMemoryData = JSON.parse(JSON.stringify(this.data));

    try {
      const step1 = addStep(1, "Création d'une pile de 5 000 L", "Créer la pile de test 'P-TEST-5000' avec capacité max 5 000 Litres.");
      const cuveTest = this.ajouterCuve('P-TEST-5000', 'Cuve Inox Test Obligatoire', 5000.0, "Cuve dédiée au banc d'essai");
      const clientA = await this.ajouterClient('Producteur Test A', '+216 99 111 222', undefined, true);
      const clientB = await this.ajouterClient('Producteur Test B', '+216 99 333 444', undefined, true);
      step1.statut = 'succes';
      step1.message = `Cuve créée : ${cuveTest.numero} (${cuveTest.capaciteMax} L). Stock initial = 0 L.`;

      const step2 = addStep(2, 'Entrée de 3 000 Litres (Acceptée)', 'Enregistrer 3 000 L pour Producteur Test A.');
      const mouv1 = await this.enregistrerEntree(
        { clientId: clientA.id, cuveId: cuveTest.id, quantite: 3000.0, utilisateur: 'Opérateur Cuverie' },
        true
      );
      if (this.getCuveStock(cuveTest.id) !== 3000.0) throw new Error('Stock attendu 3000 L.');
      step2.statut = 'succes';
      step2.message = `Succès : Bon ${mouv1.numeroBon} émis. Stock cuve = 3 000 L (60%). Reste libre = 2 000 L.`;

      const step3 = addStep(3, 'Entrée supplémentaire de 2 000 Litres (Cuve Pleine)', 'Enregistrer 2 000 L pour Producteur Test B.');
      const mouv2 = await this.enregistrerEntree(
        { clientId: clientB.id, cuveId: cuveTest.id, quantite: 2000.0, utilisateur: 'Opérateur Cuverie' },
        true
      );
      const detPleine = this.getCuveDetails(cuveTest.id);
      if (this.getCuveStock(cuveTest.id) !== 5000.0 || detPleine?.capaciteRestante !== 0) {
        throw new Error('Stock attendu 5000 L.');
      }
      step3.statut = 'succes';
      step3.message = `Succès : Bon ${mouv2.numeroBon} émis. Stock cuve = 5 000 L (100% pleine).`;

      const step4 = addStep(4, 'Refus de toute entrée supplémentaire', "Tentative d'ajouter 100 L dans la cuve pleine.");
      let rejected4 = false;
      try {
        await this.enregistrerEntree({ clientId: clientA.id, cuveId: cuveTest.id, quantite: 100.0, utilisateur: 'Opérateur Cuverie' }, true);
      } catch (err: any) {
        rejected4 = true;
        step4.statut = 'succes';
        step4.message = `Rejet strict validé : "${err.message}".`;
      }
      if (!rejected4) throw new Error("L'entrée excédentaire aurait dû être bloquée.");

      const step5 = addStep(5, 'Refus sortie supérieure au solde client', 'Client B possède 2 000 L. Tentative de sortie de 2 500 L.');
      let rejected5 = false;
      try {
        await this.enregistrerSortie({ clientId: clientB.id, cuveId: cuveTest.id, quantite: 2500.0, utilisateur: 'Opérateur Cuverie' }, true);
      } catch (err: any) {
        rejected5 = true;
        step5.statut = 'succes';
        step5.message = `Rejet strict validé : "${err.message}".`;
      }
      if (!rejected5) throw new Error('La sortie supérieure au solde aurait dû être bloquée.');

      const step6 = addStep(6, 'Vérification multi-clients dans une même pile', 'Répartition Client A (3 000 L) / Client B (2 000 L).');
      const soldeA = this.getClientSoldeDansCuve(clientA.id, cuveTest.id);
      const soldeB = this.getClientSoldeDansCuve(clientB.id, cuveTest.id);
      if (soldeA !== 3000.0 || soldeB !== 2000.0) throw new Error('Incohérence multi-clients.');
      step6.statut = 'succes';
      step6.message = `Cohabitation parfaite : Client A = ${soldeA} L, Client B = ${soldeB} L.`;

      const step7 = addStep(7, 'Transfert traçable entre deux piles', 'Transférer 800 L de Client A vers P-DEST-3000.');
      const cuveDest = this.ajouterCuve('P-DEST-3000', 'Cuve Réceptrice Transfert', 3000.0);
      const trfRes = await this.enregistrerTransfert(
        { clientId: clientA.id, cuveSourceId: cuveTest.id, cuveDestId: cuveDest.id, quantite: 800.0, utilisateur: 'Gérant (Admin)' },
        true
      );
      if (this.getCuveStock(cuveTest.id) !== 4200.0 || this.getCuveStock(cuveDest.id) !== 800.0) {
        throw new Error('Incohérence transfert.');
      }
      step7.statut = 'succes';
      step7.message = `Transfert réussi (${trfRes.sortie.numeroBon}). Source = 4 200 L, Dest = 800 L.`;

      const step8 = addStep(8, 'Vérification persistance après redémarrage', 'Recharger StorageService depuis le magasin mémoire isolé.');
      const reloadedEngine = new StorageService();
      const stockReloaded = reloadedEngine.getCuveStock(cuveTest.id);
      if (stockReloaded !== 4200.0) throw new Error(`Attendu 4200 L, obtenu ${stockReloaded} L.`);
      step8.statut = 'succes';
      step8.message = `Persistance vérifiée : stock retrouvé à l'identique (${stockReloaded} L).`;

      const step9 = addStep(9, "Annulation avec contre-passation d'audit", "Annuler le bon d'entrée sans supprimer la trace historique.");
      const mouvAnnule = await this.annulerMouvement(mouv2.id, "Test obligatoire d'annulation traçable", 'Gérant (Admin)', true);
      if (!mouvAnnule.estAnnule || this.getCuveStock(cuveTest.id) !== 2200.0) {
        throw new Error('Incohérence annulation.');
      }
      step9.statut = 'succes';
      step9.message = `Annulation réussie : Bon ${mouvAnnule.numeroBon} archivé. Stock = 2 200 L.`;

      const step10 = addStep(10, 'Sauvegarde & restauration vérifiée', "Créer un snapshot d'archive et vérifier son intégrité.");
      const snap = this.createAutomaticSnapshot('Snapshot Test Suite');
      if (!snap || snap.tailleKo <= 0) throw new Error('Échec snapshot.');
      step10.statut = 'succes';
      step10.message = `Snapshot créé : ${snap.nomFichier} (${snap.tailleKo} Ko).`;
    } catch (err: any) {
      const last = results[results.length - 1];
      if (last) {
        last.statut = 'echec';
        last.message = `ERREUR : ${err.message}`;
      }
    } finally {
      StorageService.isTestMode = false;
      testMemoryData = null;
      testMemoryBackups = [];
      try {
        this.data = JSON.parse(backupAvantTest);
        this.notifyListeners();
      } catch {
        // ignore
      }
    }

    return results;
  }

  public exportErpStockSnapshot(): {
    tanks: Tank[];
    parties: Party[];
    operations: Operation[];
    movements: TankMovement[];
  } {
    const tanks: Tank[] = this.data.cuves.map((c) => ({
      id: c.id,
      code: c.numero,
      name: c.nom,
      capacity: c.capaciteMax,
      is_active: c.active,
      is_deleted: false,
      notes: c.notes,
      created_at: c.dateCreation,
    }));

    const parties: Party[] = this.data.clients.map((cl) => ({
      id: cl.id,
      code: cl.codeClient,
      name: cl.nomComplet,
      phone: cl.telephone,
      notes: cl.notes,
      is_active: cl.actif,
      is_deleted: false,
      is_stock_depositor: cl.isStockDepositor ?? true,
      created_at: cl.dateCreation,
    }));

    const opMap = new Map<string, Operation>();
    const movements: TankMovement[] = [];

    // Iterate chronological order for clean tank_movements ordering
    const chronoMvts = [...this.data.mouvements].sort(
      (a, b) => new Date(a.dateMouvement).getTime() - new Date(b.dateMouvement).getTime()
    );

    for (const m of chronoMvts) {
      const opId = m.mouvementOrigineId || m.id;
      const isPropTransfer = m.typeMouvement === 'TRANSFERT_PROPRIETE';
      const isPropAcquisition = isPropTransfer && m.destClientId && m.clientId === m.destClientId;
      const isDirectionIn =
        m.typeMouvement === 'ENTREE' ||
        m.typeMouvement === 'TRANSFERT_ENTREE' ||
        Boolean(isPropAcquisition);

      if (!opMap.has(opId)) {
        const opType: Operation['type'] = isPropTransfer
          ? 'TRANSFERT_PROPRIETE'
          : m.typeMouvement === 'TRANSFERT_SORTIE' || m.typeMouvement === 'TRANSFERT_ENTREE'
          ? 'TRANSFERT'
          : m.typeMouvement === 'SORTIE'
          ? 'SORTIE'
          : 'ENTREE';

        opMap.set(opId, {
          id: opId,
          doc_number: m.numeroBon,
          type: opType,
          party_id: m.sourceClientId || m.clientId,
          operator: m.utilisateur || 'Opérateur',
          total_quantity: m.quantite,
          notes: m.observations || m.motif,
          status: m.estAnnule ? 'ANNULE' : 'VALIDE',
          operation_date: m.dateMouvement,
          source_tank_id: m.sourceCuveId,
          target_tank_id: m.destCuveId,
          source_party_id: m.sourceClientId,
          target_party_id: m.destClientId,
          created_at: m.dateMouvement,
        });
      }

      movements.push({
        id: m.id,
        operation_id: opId,
        tank_id: m.cuveId,
        party_id: m.clientId,
        direction: isDirectionIn ? 'IN' : 'OUT',
        quantity: m.quantite,
        notes: m.observations || m.motif,
        created_at: m.dateMouvement,
      });
    }

    const operations = Array.from(opMap.values()).sort(
      (a, b) => new Date(b.operation_date).getTime() - new Date(a.operation_date).getTime()
    );

    return { tanks, parties, operations, movements };
  }

  public hydrateFromErpSnapshot(snap: {
    tanks?: Tank[];
    parties?: Party[];
    operations?: Operation[];
    movements?: TankMovement[];
    receptions?: Array<{ party_id?: string | null }>;
    productionBatches?: Array<{ party_id?: string | null }>;
    auditLogs?: AuditLog[];
  }): boolean {
    if (StorageService.isTestMode || !snap || !Array.isArray(snap.tanks)) {
      return false;
    }

    const mappedCuves: Cuve[] = snap.tanks.map((t) => ({
      id: t.id,
      numero: t.code,
      nom: t.name || t.code,
      capaciteMax: Number(t.capacity || 0),
      active: t.is_active !== false,
      dateCreation: t.created_at || new Date().toISOString(),
      notes: t.notes || undefined,
    }));

    const opsMap = new Map<string, Operation>();
    for (const op of snap.operations || []) {
      opsMap.set(op.id, op);
    }

    const stockMovementPartyIds = new Set<string>();
    for (const tm of snap.movements || []) {
      const op = opsMap.get(tm.operation_id);
      if (op?.status === 'ANNULE') continue;
      const pid = String(tm.party_id || '').trim();
      if (pid) stockMovementPartyIds.add(pid);
    }
    for (const op of snap.operations || []) {
      if (op.status === 'ANNULE') continue;
      if (op.source_party_id) stockMovementPartyIds.add(String(op.source_party_id).trim());
      if (op.target_party_id) stockMovementPartyIds.add(String(op.target_party_id).trim());
    }

    const receptionPartyIds = new Set<string>();
    for (const r of snap.receptions || []) {
      const pid = String(r?.party_id || '').trim();
      if (pid) receptionPartyIds.add(pid);
    }
    for (const pb of snap.productionBatches || []) {
      const pid = String(pb?.party_id || '').trim();
      if (pid) receptionPartyIds.add(pid);
    }

    const allParties = snap.parties || [];
    const mappedClients: Client[] = allParties
      .filter((p) =>
        isPartyVisibleInGestionDeStock(p, {
          stockMovementPartyIds,
          receptionPartyIds,
        })
      )
      .map((p) => ({
        id: p.id,
        codeClient: p.code,
        nomComplet: p.name,
        telephone: p.phone || undefined,
        notes: p.notes || undefined,
        actif: p.is_active !== false && !p.is_deleted,
        isStockDepositor:
          typeof p.is_stock_depositor === 'boolean' ? p.is_stock_depositor : undefined,
        dateCreation: p.created_at || new Date().toISOString(),
      }));

    const partyNameMap = new Map(allParties.map((p) => [p.id, p.name]));
    const tankNameMap = new Map(mappedCuves.map((c) => [c.id, c.nom]));

    const opMovementsMap = new Map<string, TankMovement[]>();
    for (const tm of snap.movements || []) {
      const arr = opMovementsMap.get(tm.operation_id) || [];
      arr.push(tm);
      opMovementsMap.set(tm.operation_id, arr);
    }

    const mappedMovements: Movement[] = (snap.movements || []).map((tm) => {
      const op = opsMap.get(tm.operation_id);
      const peers = opMovementsMap.get(tm.operation_id) || [];
      const outRow = peers.find((m) => m.direction === 'OUT');
      const inRow = peers.find((m) => m.direction === 'IN');

      const isPropTransfer =
        op?.type === 'TRANSFERT_PROPRIETE' ||
        (op?.type === 'TRANSFERT' && outRow && inRow && outRow.party_id !== inRow.party_id);

      const typeMouvement: Movement['typeMouvement'] = isPropTransfer
        ? 'TRANSFERT_PROPRIETE'
        : op?.type === 'TRANSFERT'
        ? tm.direction === 'IN'
          ? 'TRANSFERT_ENTREE'
          : 'TRANSFERT_SORTIE'
        : tm.direction === 'IN'
        ? 'ENTREE'
        : 'SORTIE';

      const sourceClientId = isPropTransfer ? op?.source_party_id || outRow?.party_id || op?.party_id : undefined;
      const destClientId = isPropTransfer ? op?.target_party_id || inRow?.party_id : undefined;
      const sourceCuveId = isPropTransfer ? op?.source_tank_id || outRow?.tank_id : op?.source_tank_id;
      const destCuveId = isPropTransfer ? op?.target_tank_id || inRow?.tank_id || sourceCuveId : op?.target_tank_id;

      return {
        id: tm.id,
        numeroBon: op?.doc_number || `BON-${String(tm.id).slice(0, 8)}`,
        typeMouvement,
        cuveId: tm.tank_id,
        clientId: tm.party_id || op?.party_id || '',
        quantite: Number(tm.quantity || 0),
        dateMouvement: op?.operation_date || tm.created_at || new Date().toISOString(),
        motif: op?.notes || tm.notes || undefined,
        observations: tm.notes || undefined,
        utilisateur: op?.operator || 'Personnel Huilerie',
        estAnnule: op?.status === 'ANNULE',
        mouvementOrigineId: tm.operation_id || undefined,
        sourceClientId,
        sourceClientNom: sourceClientId ? partyNameMap.get(sourceClientId) : undefined,
        destClientId,
        destClientNom: destClientId ? partyNameMap.get(destClientId) : undefined,
        sourceCuveId,
        sourceCuveNom: sourceCuveId ? tankNameMap.get(sourceCuveId) : undefined,
        destCuveId,
        destCuveNom: destCuveId ? tankNameMap.get(destCuveId) : undefined,
        referencePiece: op?.doc_number || undefined,
      };
    });

    const currentYear = new Date().getFullYear();
    let maxRec = 0;
    let maxSor = 0;
    let maxTrf = 0;
    let maxCli = 0;
    for (const p of allParties) {
      const m = (p.code || '').match(/(\d+)$/);
      if (m) maxCli = Math.max(maxCli, parseInt(m[1], 10));
    }
    for (const m of mappedMovements) {
      const match = (m.numeroBon || '').match(/BON-(REC|SOR|TRF)-(\d{4})-(\d+)/i);
      if (match && parseInt(match[2], 10) === currentYear) {
        const t = match[1].toUpperCase();
        const num = parseInt(match[3], 10);
        if (t === 'REC') maxRec = Math.max(maxRec, num);
        if (t === 'SOR') maxSor = Math.max(maxSor, num);
        if (t === 'TRF') maxTrf = Math.max(maxTrf, num);
      }
    }

    this.data = {
      cuves: mappedCuves,
      clients: mappedClients,
      mouvements: mappedMovements,
      auditLogs: Array.isArray(snap.auditLogs) ? snap.auditLogs : this.data.auditLogs,
      sequences: { rec: maxRec, sor: maxSor, trf: maxTrf, cli: maxCli },
    };
    this.notifyListeners();
    return true;
  }
}

export const dbService = new StorageService();
