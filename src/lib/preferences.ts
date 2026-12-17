/**
 * User- & Tenant-Isolated UI Preferences (Theme, Accent Color, Language)
 * Persisted locally per (tenant_id, user_id) and synced to Supabase user_metadata when online.
 * Zero database schema or RLS changes required.
 */

import type { UserProfile } from '../types/stock';
import { supabase, isSupabaseConfigured } from '../services/supabase';

export type Language = 'fr' | 'en' | 'ar' | 'es' | 'it';
export type ThemeMode = 'dark' | 'light';
export type AccentColorId = 'violet' | 'emerald' | 'amber' | 'blue' | 'rose' | 'indigo';

export interface UserUiPreferences {
  theme: ThemeMode;
  accent: AccentColorId;
  lang: Language;
  updatedAt?: string;
}

export const DEFAULT_UI_PREFERENCES: UserUiPreferences = {
  theme: 'dark',
  accent: 'violet',
  lang: 'fr',
};

export interface AccentPaletteOption {
  id: AccentColorId;
  primaryHex: string;
  secondaryHex: string;
  tertiaryHex: string;
  gradientCss: string;
  labels: Record<Language, string>;
}

export const ACCENT_PALETTES: AccentPaletteOption[] = [
  {
    id: 'violet',
    primaryHex: '#8b5cf6',
    secondaryHex: '#6366f1',
    tertiaryHex: '#38bdf8',
    gradientCss: 'linear-gradient(135deg, #8b5cf6 0%, #6366f1 55%, #38bdf8 115%)',
    labels: {
      fr: 'Violet Royal (Défaut)',
      en: 'Royal Violet (Default)',
      ar: 'بنفسجي ملكي (الافتراضي)',
      es: 'Violeta Real (Predeterminado)',
      it: 'Viola Reale (Predefinito)',
    },
  },
  {
    id: 'emerald',
    primaryHex: '#10b981',
    secondaryHex: '#059669',
    tertiaryHex: '#14b8a6',
    gradientCss: 'linear-gradient(135deg, #10b981 0%, #059669 55%, #14b8a6 115%)',
    labels: {
      fr: 'Émeraude Oléicole',
      en: 'Olive Emerald',
      ar: 'زمردي زيتوني',
      es: 'Esmeralda Olivar',
      it: 'Smeraldo Olivicolo',
    },
  },
  {
    id: 'amber',
    primaryHex: '#f59e0b',
    secondaryHex: '#d97706',
    tertiaryHex: '#fb923c',
    gradientCss: 'linear-gradient(135deg, #f59e0b 0%, #d97706 55%, #fb923c 115%)',
    labels: {
      fr: 'Or Huile d’Olive',
      en: 'Olive Gold',
      ar: 'ذهبي زيت الزيتون',
      es: 'Oro Aceite',
      it: 'Oro Extravergine',
    },
  },
  {
    id: 'blue',
    primaryHex: '#3b82f6',
    secondaryHex: '#2563eb',
    tertiaryHex: '#0ea5e9',
    gradientCss: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 55%, #0ea5e9 115%)',
    labels: {
      fr: 'Bleu Océan',
      en: 'Ocean Blue',
      ar: 'أزرق محيطي',
      es: 'Azul Océano',
      it: 'Blu Oceano',
    },
  },
  {
    id: 'rose',
    primaryHex: '#f43f5e',
    secondaryHex: '#e11d48',
    tertiaryHex: '#ec4899',
    gradientCss: 'linear-gradient(135deg, #f43f5e 0%, #e11d48 55%, #ec4899 115%)',
    labels: {
      fr: 'Rubis Moderne',
      en: 'Modern Ruby',
      ar: 'ياقوتي عصري',
      es: 'Rubí Moderno',
      it: 'Rubino Moderno',
    },
  },
  {
    id: 'indigo',
    primaryHex: '#6366f1',
    secondaryHex: '#4f46e5',
    tertiaryHex: '#8b5cf6',
    gradientCss: 'linear-gradient(135deg, #6366f1 0%, #4f46e5 55%, #8b5cf6 115%)',
    labels: {
      fr: 'Indigo Profond',
      en: 'Deep Indigo',
      ar: 'نيلي عميق',
      es: 'Índigo Profundo',
      it: 'Indaco Profondo',
    },
  },
];

const GUEST_PREFS_KEY = 'oliverpa_ui_prefs_guest_v1';
const USER_PREFS_PREFIX = 'oliverpa_ui_prefs_v1';

const VALID_LANGUAGES: readonly Language[] = ['fr', 'en', 'ar', 'es', 'it'];
const VALID_THEMES: readonly ThemeMode[] = ['dark', 'light'];
const VALID_ACCENTS: readonly AccentColorId[] = [
  'violet',
  'emerald',
  'amber',
  'blue',
  'rose',
  'indigo',
];

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveStorage(storageOverride?: StorageLike | null): StorageLike | null {
  if (storageOverride !== undefined) return storageOverride;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function normalizeLanguage(val: unknown): Language {
  return VALID_LANGUAGES.includes(val as Language) ? (val as Language) : 'fr';
}

export function normalizeTheme(val: unknown): ThemeMode {
  return VALID_THEMES.includes(val as ThemeMode) ? (val as ThemeMode) : 'dark';
}

export function normalizeAccent(val: unknown): AccentColorId {
  return VALID_ACCENTS.includes(val as AccentColorId) ? (val as AccentColorId) : 'violet';
}

export function normalizePreferences(
  raw: Partial<UserUiPreferences> | Record<string, unknown> | null | undefined
): UserUiPreferences {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined;
  return {
    theme: normalizeTheme(obj?.theme),
    accent: normalizeAccent(obj?.accent),
    lang: normalizeLanguage(obj?.lang),
    updatedAt: typeof obj?.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
}

function hasAnyValidPreferenceField(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    VALID_THEMES.includes(obj.theme as ThemeMode) ||
    VALID_ACCENTS.includes(obj.accent as AccentColorId) ||
    VALID_LANGUAGES.includes(obj.lang as Language)
  );
}

export function extractProfilePreferences(
  profile?: UserProfile | null
): UserUiPreferences | null {
  if (!profile?.ui_preferences || !hasAnyValidPreferenceField(profile.ui_preferences)) {
    return null;
  }
  return normalizePreferences(profile.ui_preferences);
}

export function getUserPrefsStorageKey(profile?: UserProfile | null): string {
  if (!profile) return GUEST_PREFS_KEY;
  const tenantSegment = (profile.tenant_id || 'default').trim() || 'default';
  const userSegment = (profile.id || profile.auth_user_id || 'anon').trim() || 'anon';
  return `${USER_PREFS_PREFIX}::${tenantSegment}::${userSegment}`;
}

function readLocalPreferencesEntry(
  profile?: UserProfile | null,
  storageOverride?: StorageLike | null
): UserUiPreferences | null {
  const store = resolveStorage(storageOverride);
  if (!store) return null;
  try {
    const key = getUserPrefsStorageKey(profile);
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!hasAnyValidPreferenceField(parsed)) return null;
    return normalizePreferences(parsed);
  } catch {
    return null;
  }
}

function parseTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function loadUserPreferences(
  profile?: UserProfile | null,
  storageOverride?: StorageLike | null
): UserUiPreferences {
  const localPrefs = readLocalPreferencesEntry(profile, storageOverride);
  const profilePrefs = profile ? extractProfilePreferences(profile) : null;

  if (localPrefs && profilePrefs) {
    const localTs = parseTimestampMs(localPrefs.updatedAt);
    const profileTs = parseTimestampMs(profilePrefs.updatedAt);
    return profileTs > localTs ? profilePrefs : localPrefs;
  }
  if (localPrefs) return localPrefs;
  if (profilePrefs) return profilePrefs;
  return { ...DEFAULT_UI_PREFERENCES };
}

async function persistRemoteUserPreferences(
  next: UserUiPreferences,
  profile: UserProfile
): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;

  try {
    const { error: rpcErr } = await supabase.rpc('save_my_ui_preferences', {
      p_preferences: next,
    });
    if (!rpcErr) return;

    const code = String(rpcErr.code || '');
    const msg = String(rpcErr.message || '').toLowerCase();
    const rpcMissing =
      code === '42883' ||
      code === 'PGRST202' ||
      msg.includes('save_my_ui_preferences') ||
      msg.includes('could not find the function');

    if (rpcMissing) {
      const { error: updErr } = await supabase
        .from('profiles')
        .update({ ui_preferences: next })
        .eq('id', profile.id);
      if (!updErr) return;

      const updCode = String(updErr.code || '');
      const updMsg = String(updErr.message || '').toLowerCase();
      const colMissing =
        updCode === '42703' ||
        updCode === 'PGRST204' ||
        updMsg.includes('ui_preferences');
      if (!colMissing) return;
    } else {
      return;
    }

    // Legacy fallback if migration 025 has not been applied yet
    const tenantSegment = (profile.tenant_id || 'default').trim() || 'default';
    const { data } = await supabase.auth.getUser();
    const existingMap =
      data?.user?.user_metadata &&
      typeof data.user.user_metadata.oliverpa_prefs_by_tenant === 'object' &&
      data.user.user_metadata.oliverpa_prefs_by_tenant !== null
        ? data.user.user_metadata.oliverpa_prefs_by_tenant
        : {};
    await supabase.auth.updateUser({
      data: {
        oliverpa_prefs_by_tenant: {
          ...existingMap,
          [tenantSegment]: next,
        },
      },
    });
  } catch {
    // Non-blocking remote sync
  }
}

export function saveUserPreferences(
  prefs: Partial<UserUiPreferences>,
  profile?: UserProfile | null,
  syncRemote: boolean = true,
  storageOverride?: StorageLike | null
): UserUiPreferences {
  const current = loadUserPreferences(profile, storageOverride);
  const resolvedUpdatedAt =
    !syncRemote && typeof prefs.updatedAt === 'string'
      ? prefs.updatedAt
      : new Date().toISOString();

  const next: UserUiPreferences = normalizePreferences({
    ...current,
    ...prefs,
    updatedAt: resolvedUpdatedAt,
  });

  const store = resolveStorage(storageOverride);
  if (store) {
    try {
      // Strictly write ONLY to this user's scoped key (or GUEST_PREFS_KEY when logged out).
      // Never copy an authenticated user's preferences into GUEST_PREFS_KEY.
      const key = getUserPrefsStorageKey(profile);
      store.setItem(key, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }

  if (
    syncRemote &&
    profile &&
    profile.id !== 'dev-preview-admin' &&
    isSupabaseConfigured &&
    supabase
  ) {
    void persistRemoteUserPreferences(next, profile);
  }

  return next;
}

export async function fetchRemoteUserPreferences(
  profile?: UserProfile | null,
  storageOverride?: StorageLike | null
): Promise<UserUiPreferences | null> {
  if (
    !profile ||
    profile.id === 'dev-preview-admin' ||
    !isSupabaseConfigured ||
    !supabase
  ) {
    return null;
  }

  const localEntry = readLocalPreferencesEntry(profile, storageOverride);
  const localTs = parseTimestampMs(localEntry?.updatedAt);

  try {
    let remote: UserUiPreferences | null = extractProfilePreferences(profile);

    // Query latest ui_preferences directly from the user's profiles row
    const { data: profRow, error: profErr } = await supabase
      .from('profiles')
      .select('ui_preferences')
      .eq('id', profile.id)
      .maybeSingle();

    if (!profErr && profRow && hasAnyValidPreferenceField((profRow as any).ui_preferences)) {
      remote = normalizePreferences((profRow as any).ui_preferences);
    } else if (!remote) {
      // Legacy fallback from auth.user_metadata if profiles.ui_preferences is not yet populated
      const { data, error } = await supabase.auth.getUser();
      if (!error && data?.user?.user_metadata) {
        const tenantSegment = (profile.tenant_id || 'default').trim() || 'default';
        const byTenant = data.user.user_metadata.oliverpa_prefs_by_tenant;
        if (byTenant && typeof byTenant === 'object' && byTenant[tenantSegment]) {
          if (hasAnyValidPreferenceField(byTenant[tenantSegment])) {
            remote = normalizePreferences(byTenant[tenantSegment]);
          }
        }
      }
    }

    if (remote) {
      const remoteTs = parseTimestampMs(remote.updatedAt);
      if (!localEntry || remoteTs > localTs) {
        saveUserPreferences(remote, profile, false, storageOverride);
        return remote;
      }
      if (localTs > remoteTs) {
        void persistRemoteUserPreferences(localEntry, profile);
      }
      return localEntry;
    }

    if (localEntry) {
      void persistRemoteUserPreferences(localEntry, profile);
      return localEntry;
    }
  } catch {
    // ignore remote errors
  }

  return localEntry;
}

export function applyUiPreferencesToDom(prefs: UserUiPreferences): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  const theme = normalizeTheme(prefs.theme);
  const accent = normalizeAccent(prefs.accent);
  const lang = normalizeLanguage(prefs.lang);
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  html.setAttribute('data-erp-theme', theme);
  html.setAttribute('data-erp-accent', accent);
  html.setAttribute('lang', lang);
  html.setAttribute('dir', dir);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'light' ? '#f4f6fb' : '#120f1d');
  }
}
