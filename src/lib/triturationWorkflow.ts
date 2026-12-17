import { MalaxeurAssignment, OliveReception, ProductionBatch } from '../types/production';
import { AppSettings, MalaxeurConfigItem } from '../types/stock';
import { Language, tr } from './i18n';

export const UNPAID_CONFIRM_ERROR_AR =
  'لا يمكن تأكيد تسليم الزيت. يجب تسديد معلوم استقبال الزيت أولاً.';

export const UNPAID_CONFIRM_ERROR_FR =
  "Impossible de confirmer la livraison de l'huile. Veuillez d'abord régler les frais de réception des olives.";

export function formatTriturationConfirmError(
  rawMessage?: string | null,
  lang: Language = 'fr'
): string {
  const msg = String(rawMessage || '').trim();
  const isUnpaidError =
    msg.includes(UNPAID_CONFIRM_ERROR_AR) ||
    msg.includes('يجب تسديد معلوم استقبال الزيت') ||
    msg.includes('لا يمكن تأكيد تسليم الزيت') ||
    /r[ée]ception.*(impay|r[ée]gler|pay)/i.test(msg) ||
    /unpaid.*reception|frais de r[ée]ception/i.test(msg);

  if (isUnpaidError) {
    return tr(lang, UNPAID_CONFIRM_ERROR_FR, UNPAID_CONFIRM_ERROR_AR);
  }

  const isAlreadyConfirmed =
    msg.includes('confirmé et verrouillé') ||
    msg.includes('تأكيد هذه الدفعة مسبقاً') ||
    /already confirmed/i.test(msg);
  if (isAlreadyConfirmed) {
    return tr(
      lang,
      'Ce lot est déjà confirmé et verrouillé.',
      'تم تأكيد هذه الدفعة مسبقاً ولا يمكن تأكيدها مرتين.'
    );
  }

  if (msg) return msg;
  return tr(lang, 'Erreur lors de la confirmation du lot.', 'حدث خطأ أثناء تأكيد الدفعة.');
}

export function validateMalaxeurNumber(raw: string | number): number | null {
  const str = String(raw ?? '').trim();
  if (!/^\d+$/.test(str)) return null;
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 1) return null;
  return num;
}

export const DEFAULT_MALAXEURS: MalaxeurConfigItem[] = [
  { number: 1, name: 'Malaxeur 1' },
  { number: 2, name: 'Malaxeur 2' },
  { number: 3, name: 'Malaxeur 3' },
  { number: 4, name: 'Malaxeur 4' },
];

export function normalizeMalaxeursList(raw: unknown): MalaxeurConfigItem[] {
  if (!Array.isArray(raw)) return [];
  const byNum = new Map<number, MalaxeurConfigItem>();
  for (const item of raw) {
    if (item === null || item === undefined) continue;
    let numVal: number | null = null;
    let nameVal = '';
    if (typeof item === 'number' || typeof item === 'string') {
      numVal = validateMalaxeurNumber(item);
      if (numVal !== null) {
        nameVal = `Malaxeur ${numVal}`;
      }
    } else if (typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      numVal = validateMalaxeurNumber(
        (obj.number ?? obj.num ?? obj.id ?? '') as string | number
      );
      nameVal = String(obj.name ?? obj.label ?? '').trim();
    }
    if (numVal === null) continue;
    const cleanName = (nameVal || `Malaxeur ${numVal}`).slice(0, 60);
    if (!byNum.has(numVal)) {
      byNum.set(numVal, { number: numVal, name: cleanName });
    }
  }
  return Array.from(byNum.values()).sort((a, b) => a.number - b.number);
}

export function resolveConfiguredMalaxeurs(
  settings?: Partial<AppSettings> | null
): MalaxeurConfigItem[] {
  if (settings && Array.isArray(settings.malaxeurs)) {
    return normalizeMalaxeursList(settings.malaxeurs);
  }
  const jsonMalaxeurs =
    settings?.settings_json && typeof settings.settings_json === 'object'
      ? (settings.settings_json as Record<string, unknown>).malaxeurs
      : undefined;
  if (Array.isArray(jsonMalaxeurs)) {
    return normalizeMalaxeursList(jsonMalaxeurs);
  }
  return DEFAULT_MALAXEURS.map((m) => ({ ...m }));
}

export function getNextMalaxeurNumber(list: MalaxeurConfigItem[]): number {
  if (!list || list.length === 0) return 1;
  const maxNum = list.reduce((max, item) => Math.max(max, Number(item.number) || 0), 0);
  return maxNum + 1;
}

export function normalizeMalaxeurNumbers(
  numbers?: Array<number | string | null | undefined> | null,
  fallbackSingle?: number | null
): number[] {
  const seen = new Set<number>();
  for (const item of numbers || []) {
    if (item === null || item === undefined) continue;
    const num = validateMalaxeurNumber(item);
    if (num !== null) {
      seen.add(num);
    }
  }
  if (seen.size === 0 && fallbackSingle != null) {
    const num = validateMalaxeurNumber(fallbackSingle);
    if (num !== null) {
      seen.add(num);
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

export function parseMalaxeurNumbersFromBatch(
  batch?: Partial<ProductionBatch> | null,
  activeAssignments?: MalaxeurAssignment[]
): number[] {
  const seen = new Set<number>();

  if (batch?.reception_id && Array.isArray(activeAssignments)) {
    for (const a of activeAssignments) {
      if (a.status === 'ACTIVE' && a.reception_id === batch.reception_id) {
        const n = validateMalaxeurNumber(a.malaxeur_number);
        if (n !== null) seen.add(n);
      }
    }
  }

  if (seen.size === 0 && Array.isArray(batch?.malaxeur_numbers)) {
    for (const item of batch.malaxeur_numbers) {
      const n = validateMalaxeurNumber(item);
      if (n !== null) seen.add(n);
    }
  }

  if (seen.size === 0 && batch?.press_line) {
    const matches = String(batch.press_line).match(/\d+/g);
    if (matches) {
      for (const m of matches) {
        const n = validateMalaxeurNumber(m);
        if (n !== null) seen.add(n);
      }
    }
  }

  if (seen.size === 0 && batch?.malaxeur_number != null) {
    const n = validateMalaxeurNumber(batch.malaxeur_number);
    if (n !== null) seen.add(n);
  }

  return Array.from(seen).sort((a, b) => a - b);
}

export function formatMalaxeurDisplay(
  malaxeurNumber: number | null | undefined,
  configuredMalaxeurs?: MalaxeurConfigItem[],
  lang: Language = 'fr'
): string {
  if (malaxeurNumber == null || !Number.isFinite(Number(malaxeurNumber))) {
    return tr(lang, 'Non assigné', 'غير معيّن');
  }
  const num = Number(malaxeurNumber);
  const found = (configuredMalaxeurs || []).find((m) => Number(m.number) === num);
  const customName = found?.name?.trim();
  const isGenericDefault =
    !customName || customName.toLowerCase() === `malaxeur ${num}`.toLowerCase();
  if (isGenericDefault) {
    return tr(lang, 'Malaxeur N° {num}', 'المعلف رقم {num}', { num });
  }
  return `${tr(lang, 'N° {num}', 'رقم {num}', { num })} · ${customName}`;
}

export function formatMalaxeursDisplay(
  malaxeurNumbers: Array<number | string | null | undefined> | null | undefined,
  configuredMalaxeurs?: MalaxeurConfigItem[],
  lang: Language = 'fr',
  fallbackSingle?: number | null
): string {
  const nums = normalizeMalaxeurNumbers(malaxeurNumbers, fallbackSingle);
  if (nums.length === 0) {
    return tr(lang, 'Non assigné', 'غير معيّن');
  }
  if (nums.length === 1) {
    return formatMalaxeurDisplay(nums[0], configuredMalaxeurs, lang);
  }
  const joined = nums.join(', ');
  return tr(lang, 'Malaxeurs N° {nums}', 'المعالف رقم {nums}', { nums: joined });
}

export function findActiveMalaxeurConflict(
  assignments: MalaxeurAssignment[],
  malaxeurNumber: number,
  excludeReceptionId?: string
): MalaxeurAssignment | null {
  const active = (assignments || []).find(
    (a) =>
      a.status === 'ACTIVE' &&
      Number(a.malaxeur_number) === Number(malaxeurNumber) &&
      (!excludeReceptionId || a.reception_id !== excludeReceptionId)
  );
  return active || null;
}

export function findActiveMalaxeurConflicts(
  assignments: MalaxeurAssignment[],
  malaxeurNumbers: number[],
  excludeReceptionId?: string
): MalaxeurAssignment[] {
  const numsSet = new Set(normalizeMalaxeurNumbers(malaxeurNumbers));
  if (numsSet.size === 0) return [];
  return (assignments || [])
    .filter(
      (a) =>
        a.status === 'ACTIVE' &&
        numsSet.has(Number(a.malaxeur_number)) &&
        (!excludeReceptionId || a.reception_id !== excludeReceptionId)
    )
    .sort((a, b) => Number(a.malaxeur_number) - Number(b.malaxeur_number));
}

export function deriveEffectiveActiveMalaxeurAssignments(
  rawAssignments: MalaxeurAssignment[],
  batches: ProductionBatch[],
  receptions?: OliveReception[]
): MalaxeurAssignment[] {
  const receptionStatusById = new Map<string, string>();
  const releasedReceptionIds = new Set<string>();
  for (const r of receptions || []) {
    receptionStatusById.set(r.id, r.status);
    if (r.status === 'TERMINE') {
      releasedReceptionIds.add(r.id);
    }
  }

  for (const b of batches || []) {
    const hasOil =
      Number(b.oil_quantity_kg || 0) > 0 || Number(b.oil_quantity_litres || 0) > 0;
    if (b.is_confirmed || b.malaxeur_status === 'RELEASED' || hasOil) {
      if (b.reception_id) {
        releasedReceptionIds.add(b.reception_id);
      }
    }
  }

  const activeBySlot = new Map<number, MalaxeurAssignment>();
  const activeByRecAndSlot = new Set<string>();

  for (const a of rawAssignments || []) {
    if (a.status !== 'ACTIVE') continue;
    if (a.reception_id && releasedReceptionIds.has(a.reception_id)) continue;
    const num = validateMalaxeurNumber(a.malaxeur_number);
    if (num === null) continue;
    activeBySlot.set(num, { ...a, malaxeur_number: num });
    activeByRecAndSlot.add(`${a.reception_id}::${num}`);
  }

  const activeBatches = (batches || [])
    .filter((b) => {
      if (b.is_confirmed) return false;
      if (b.malaxeur_status === 'RELEASED') return false;
      if (Number(b.oil_quantity_kg || 0) > 0 || Number(b.oil_quantity_litres || 0) > 0) {
        return false;
      }
      const recStatus = receptionStatusById.get(b.reception_id);
      if (recStatus === 'TERMINE') return false;
      return true;
    })
    .slice()
    .sort((a, b) => {
      const ta =
        Date.parse(b.malaxeur_assigned_at || b.updated_at || b.started_at || b.created_at || '') ||
        0;
      const tb =
        Date.parse(a.malaxeur_assigned_at || a.updated_at || a.started_at || a.created_at || '') ||
        0;
      return ta - tb;
    });

  for (const b of activeBatches) {
    const nums = parseMalaxeurNumbersFromBatch(b);
    for (const num of nums) {
      const key = `${b.reception_id}::${num}`;
      if (activeByRecAndSlot.has(key)) continue;
      if (activeBySlot.has(num)) continue;

      const synthetic: MalaxeurAssignment = {
        id: `batch-${b.id}-m${num}`,
        malaxeur_number: num,
        batch_id: b.id,
        reception_id: b.reception_id,
        reception_ticket: b.reception_ticket,
        party_id: b.party_id,
        party_name: b.party_name,
        status: 'ACTIVE',
        assigned_at:
          b.malaxeur_assigned_at || b.started_at || b.created_at || new Date().toISOString(),
        released_at: null,
        assigned_by: b.operator || 'Opérateur',
        released_by: null,
        release_reason: null,
        notes: b.notes || null,
        created_at: b.created_at || new Date().toISOString(),
        updated_at: b.updated_at || b.created_at || new Date().toISOString(),
      };
      activeBySlot.set(num, synthetic);
      activeByRecAndSlot.add(key);
    }
  }

  return Array.from(activeBySlot.values()).sort(
    (a, b) => Number(a.malaxeur_number) - Number(b.malaxeur_number)
  );
}

export function getMalaxeurConflictMessage(clientName: string, lang: Language): string {
  const safeClient = (clientName || '').trim() || tr(lang, 'Client', 'حريف');
  return tr(
    lang,
    'Ce malaxeur est actuellement utilisé par le client {client}. La pâte de ce client est-elle sortie de ce malaxeur ?',
    'هذا المعلف مستعمل حالياً من طرف العميل {client}. هل خرجت العجينة الخاصة بهذا العميل من هذا المعلف؟',
    { client: safeClient }
  );
}

export function getMultiMalaxeurConflictMessage(count: number, lang: Language): string {
  if (count <= 1) {
    return tr(
      lang,
      'Ce malaxeur est actuellement occupé par un autre client. La pâte de ce client est-elle sortie ?',
      'هذا المعلف مشغول حالياً من طرف عميل آخر. هل خرجت العجينة الخاصة به؟'
    );
  }
  return tr(
    lang,
    '{count} malaxeurs sélectionnés sont actuellement occupés par d’autres clients. La pâte est-elle sortie de ces malaxeurs ?',
    '{count} معالف مختارة مشغولة حالياً من طرف عملاء آخرين. هل خرجت العجينة من هذه المعالف؟',
    { count }
  );
}

export function checkBatchPaymentEligibility(
  batch: Pick<
    ProductionBatch,
    'reception_id' | 'milling_fee_paid' | 'is_confirmed' | 'oil_quantity_kg' | 'oil_quantity_litres'
  >,
  receptions: OliveReception[],
  lang: Language = 'fr'
): { eligible: boolean; errorMessage?: string } {
  const unpaidError = tr(lang, UNPAID_CONFIRM_ERROR_FR, UNPAID_CONFIRM_ERROR_AR);

  if (batch.is_confirmed) {
    return {
      eligible: false,
      errorMessage: tr(
        lang,
        'Ce lot est déjà confirmé et verrouillé.',
        'تم تأكيد هذه الدفعة مسبقاً ولا يمكن تأكيدها مرتين.'
      ),
    };
  }

  const linkedReception = (receptions || []).find((r) => r.id === batch.reception_id);
  if (linkedReception) {
    const isPaid =
      linkedReception.payment_status === 'PAYE' &&
      Number(linkedReception.remaining_amount_tnd ?? 0) <= 0.001;
    if (!isPaid) {
      return {
        eligible: false,
        errorMessage: unpaidError,
      };
    }
  } else if (!batch.milling_fee_paid) {
    return {
      eligible: false,
      errorMessage: unpaidError,
    };
  }

  if (Number(batch.oil_quantity_kg || 0) <= 0 && Number(batch.oil_quantity_litres || 0) <= 0) {
    return {
      eligible: false,
      errorMessage: tr(
        lang,
        "Veuillez d'abord saisir la quantité d'huile produite avant de confirmer la livraison.",
        'يرجى إدخال كمية الزيت المنتجة أولاً قبل تأكيد التسليم.'
      ),
    };
  }

  return { eligible: true };
}

function normalizeSearchText(val: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function extractLocalIsoDateFromTimestamp(ts?: string | null): string {
  if (!ts) return '';
  const raw = String(ts).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getClientAutocompleteSuggestions(
  batches: ProductionBatch[],
  query: string,
  limit: number = 8
): string[] {
  const normQ = normalizeSearchText(query);
  const seen = new Map<string, string>();
  for (const b of batches || []) {
    const name = String(b.party_name || '').trim();
    if (!name) continue;
    const key = normalizeSearchText(name);
    if (!normQ || key.startsWith(normQ)) {
      if (!seen.has(key)) {
        seen.set(key, name);
      }
    }
  }
  return Array.from(seen.values())
    .sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }))
    .slice(0, Math.max(1, limit));
}

function parseTimestampMs(ts?: string | null, fallback = 0): number {
  if (!ts) return fallback;
  const ms = Date.parse(String(ts));
  return Number.isNaN(ms) ? fallback : ms;
}

export function isBatchConfirmed(batch?: Partial<ProductionBatch> | null): boolean {
  if (!batch) return false;
  if (batch.is_confirmed === true) return true;
  if (
    typeof batch.is_confirmed === 'string' &&
    String(batch.is_confirmed).toLowerCase() === 'true'
  ) {
    return true;
  }
  if (batch.status === 'CONFIRME') return true;
  return false;
}

/**
 * Trie l'historique de trituration en deux groupes distincts :
 * - En haut : lots non confirmés (!is_confirmed), du plus ancien au plus récent.
 * - En bas : lots confirmés (is_confirmed), du plus récemment confirmé au plus ancien.
 */
export function sortProductionBatchesHistory(batches: ProductionBatch[]): ProductionBatch[] {
  const unconfirmed: ProductionBatch[] = [];
  const confirmed: ProductionBatch[] = [];

  for (const b of batches || []) {
    if (isBatchConfirmed(b)) {
      confirmed.push(b);
    } else {
      unconfirmed.push(b);
    }
  }

  unconfirmed.sort((a, b) => {
    const ta = parseTimestampMs(a.started_at || a.created_at, Number.MAX_SAFE_INTEGER);
    const tb = parseTimestampMs(b.started_at || b.created_at, Number.MAX_SAFE_INTEGER);
    if (ta !== tb) return ta - tb;
    const ca = parseTimestampMs(a.created_at, Number.MAX_SAFE_INTEGER);
    const cb = parseTimestampMs(b.created_at, Number.MAX_SAFE_INTEGER);
    if (ca !== cb) return ca - cb;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  confirmed.sort((a, b) => {
    const ta = parseTimestampMs(
      a.confirmed_at || a.completed_at || a.updated_at || a.started_at || a.created_at,
      0
    );
    const tb = parseTimestampMs(
      b.confirmed_at || b.completed_at || b.updated_at || b.started_at || b.created_at,
      0
    );
    if (ta !== tb) return tb - ta;
    const ca = parseTimestampMs(a.created_at, 0);
    const cb = parseTimestampMs(b.created_at, 0);
    if (ca !== cb) return cb - ca;
    return String(b.id || '').localeCompare(String(a.id || ''));
  });

  return [...unconfirmed, ...confirmed];
}

export function filterProductionBatchesHistory(
  batches: ProductionBatch[],
  params: { clientQuery?: string; dateFilter?: string }
): ProductionBatch[] {
  const normClient = normalizeSearchText(params.clientQuery || '');
  const cleanDate = String(params.dateFilter || '').trim();

  const filtered = (batches || []).filter((b) => {
    if (normClient) {
      const partyNorm = normalizeSearchText(b.party_name || '');
      if (!partyNorm.startsWith(normClient)) {
        return false;
      }
    }
    if (cleanDate) {
      const batchDate = extractLocalIsoDateFromTimestamp(
        b.started_at || b.created_at || b.confirmed_at
      );
      if (batchDate !== cleanDate) {
        return false;
      }
    }
    return true;
  });

  return sortProductionBatchesHistory(filtered);
}
