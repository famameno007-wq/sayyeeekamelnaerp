/**
 * Gestion de Stock client-isolation helpers.
 * Ensures only clients created in "Clients & Déposants" (or parties that hold
 * actual tank movements in Gestion de Stock) appear in Gestion de Stock lists
 * and dropdowns, while keeping Olive Reception / Sales producers separate.
 */

export interface ScopeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const STOCK_DEPOSITOR_IDS_KEY = 'oliverpa_stock_depositor_party_ids_v1';
const RECEPTION_ONLY_IDS_KEY = 'oliverpa_reception_only_party_ids_v1';

function resolveScopeStorage(storageOverride?: ScopeStorageLike | null): ScopeStorageLike | null {
  if (storageOverride !== undefined) return storageOverride;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // SSR or blocked localStorage
  }
  return null;
}

function readIdSet(key: string, storageOverride?: ScopeStorageLike | null): Set<string> {
  const storage = resolveScopeStorage(storageOverride);
  if (!storage) return new Set();
  try {
    const raw = storage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map((v) => String(v || '').trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

function writeIdSet(key: string, ids: Set<string>, storageOverride?: ScopeStorageLike | null): void {
  const storage = resolveScopeStorage(storageOverride);
  if (!storage) return;
  try {
    if (ids.size === 0) {
      storage.removeItem(key);
      return;
    }
    const bounded = Array.from(ids).slice(-5000);
    storage.setItem(key, JSON.stringify(bounded));
  } catch {
    // Ignore quota errors
  }
}

export function markPartyStockDepositorScope(
  partyId: string,
  isStockDepositor: boolean,
  storageOverride?: ScopeStorageLike | null
): void {
  const cleanId = String(partyId || '').trim();
  if (!cleanId) return;

  const stockIds = readIdSet(STOCK_DEPOSITOR_IDS_KEY, storageOverride);
  const receptionIds = readIdSet(RECEPTION_ONLY_IDS_KEY, storageOverride);

  if (isStockDepositor) {
    stockIds.add(cleanId);
    receptionIds.delete(cleanId);
  } else {
    receptionIds.add(cleanId);
    stockIds.delete(cleanId);
  }

  writeIdSet(STOCK_DEPOSITOR_IDS_KEY, stockIds, storageOverride);
  writeIdSet(RECEPTION_ONLY_IDS_KEY, receptionIds, storageOverride);
}

export function unmarkPartyStockScope(
  partyId: string,
  storageOverride?: ScopeStorageLike | null
): void {
  const cleanId = String(partyId || '').trim();
  if (!cleanId) return;
  const stockIds = readIdSet(STOCK_DEPOSITOR_IDS_KEY, storageOverride);
  const receptionIds = readIdSet(RECEPTION_ONLY_IDS_KEY, storageOverride);
  if (stockIds.delete(cleanId)) {
    writeIdSet(STOCK_DEPOSITOR_IDS_KEY, stockIds, storageOverride);
  }
  if (receptionIds.delete(cleanId)) {
    writeIdSet(RECEPTION_ONLY_IDS_KEY, receptionIds, storageOverride);
  }
}

export interface PartyScopeTarget {
  id: string;
  code?: string | null;
  codeClient?: string | null;
  is_stock_depositor?: boolean | null;
  isStockDepositor?: boolean | null;
}

export interface PartyScopeContext {
  stockMovementPartyIds?: ReadonlySet<string>;
  receptionPartyIds?: ReadonlySet<string>;
  storage?: ScopeStorageLike | null;
}

export function isPartyVisibleInGestionDeStock(
  party: PartyScopeTarget,
  context: PartyScopeContext = {}
): boolean {
  const cleanId = String(party?.id || '').trim();
  if (!cleanId) return false;

  // Any party that genuinely holds or moved oil in tanks must stay resolvable for tank ledgers
  if (context.stockMovementPartyIds?.has(cleanId)) {
    return true;
  }

  const explicitFlag =
    typeof party.is_stock_depositor === 'boolean'
      ? party.is_stock_depositor
      : typeof party.isStockDepositor === 'boolean'
        ? party.isStockDepositor
        : undefined;

  if (explicitFlag !== undefined) {
    return explicitFlag;
  }

  // Fallback inference when the database hasn't executed migration 027 yet
  const stockIds = readIdSet(STOCK_DEPOSITOR_IDS_KEY, context.storage);
  if (stockIds.has(cleanId)) {
    return true;
  }

  const receptionIds = readIdSet(RECEPTION_ONLY_IDS_KEY, context.storage);
  if (receptionIds.has(cleanId)) {
    return false;
  }

  if (context.receptionPartyIds?.has(cleanId)) {
    return false;
  }

  const code = String(party.code ?? party.codeClient ?? '').trim().toUpperCase();
  if (code === 'HUILERIE') {
    return false;
  }

  return true;
}

export function isMissingStockDepositorColumnError(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    msg.includes('is_stock_depositor') &&
    (code === 'PGRST204' ||
      code === '42703' ||
      msg.includes('column') ||
      msg.includes('schema cache'))
  );
}
