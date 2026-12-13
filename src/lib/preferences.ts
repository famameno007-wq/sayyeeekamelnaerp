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

export function normalizeLanguage(val: unknown): Language {
  return VALID_LANGUAGES.includes(val as Language) ? (val as Language) : 'fr';
}

export function normalizeTheme(val: unknown): ThemeMode {
  return VALID_THEMES.includes(val as ThemeMode) ? (val as ThemeMode) : 'dark';
}

export function normalizeAccent(val: unknown): AccentColorId {
  return VALID_ACCENTS.includes(val as AccentColorId) ? (val as AccentColorId) : 'violet';
}

export function normalizePreferences(raw: Partial<UserUiPreferences> | null | undefined): UserUiPreferences {
  return {
    theme: normalizeTheme(raw?.theme),
    accent: normalizeAccent(raw?.accent),
    lang: normalizeLanguage(raw?.lang),
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

export function getUserPrefsStorageKey(profile?: UserProfile | null): string {
  if (!profile) return GUEST_PREFS_KEY;
  const tenantSegment = (profile.tenant_id || 'default').trim() || 'default';
  const userSegment = (profile.id || profile.auth_user_id || 'anon').trim() || 'anon';
  return `${USER_PREFS_PREFIX}::${tenantSegment}::${userSegment}`;
}

export function loadUserPreferences(profile?: UserProfile | null): UserUiPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_UI_PREFERENCES };
  }
  try {
    const key = getUserPrefsStorageKey(profile);
    const raw = window.localStorage.getItem(key);
    if (raw) {
      return normalizePreferences(JSON.parse(raw));
    }
  } catch {
    // ignore storage read errors
  }
  return { ...DEFAULT_UI_PREFERENCES };
}

export function saveUserPreferences(
  prefs: Partial<UserUiPreferences>,
  profile?: UserProfile | null,
  syncRemote: boolean = true
): UserUiPreferences {
  const current = loadUserPreferences(profile);
  const next: UserUiPreferences = normalizePreferences({
    ...current,
    ...prefs,
    updatedAt: new Date().toISOString(),
  });

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const key = getUserPrefsStorageKey(profile);
      window.localStorage.setItem(key, JSON.stringify(next));
      // Keep guest login screen in sync with the active user's language/theme without sharing across authenticated profiles
      window.localStorage.setItem(GUEST_PREFS_KEY, JSON.stringify(next));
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
    const tenantSegment = (profile.tenant_id || 'default').trim() || 'default';
    void supabase.auth
      .getUser()
      .then(({ data }) => {
        const existingMap =
          data?.user?.user_metadata &&
          typeof data.user.user_metadata.oliverpa_prefs_by_tenant === 'object' &&
          data.user.user_metadata.oliverpa_prefs_by_tenant !== null
            ? data.user.user_metadata.oliverpa_prefs_by_tenant
            : {};
        return supabase!.auth.updateUser({
          data: {
            oliverpa_prefs_by_tenant: {
              ...existingMap,
              [tenantSegment]: next,
            },
          },
        });
      })
      .catch(() => {
        // Non-blocking remote sync
      });
  }

  return next;
}

export async function fetchRemoteUserPreferences(
  profile?: UserProfile | null
): Promise<UserUiPreferences | null> {
  if (
    !profile ||
    profile.id === 'dev-preview-admin' ||
    !isSupabaseConfigured ||
    !supabase
  ) {
    return null;
  }
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user?.user_metadata) return null;
    const tenantSegment = (profile.tenant_id || 'default').trim() || 'default';
    const byTenant = data.user.user_metadata.oliverpa_prefs_by_tenant;
    if (byTenant && typeof byTenant === 'object' && byTenant[tenantSegment]) {
      const remote = normalizePreferences(byTenant[tenantSegment]);
      const local = loadUserPreferences(profile);
      const remoteTs = remote.updatedAt ? Date.parse(remote.updatedAt) : 0;
      const localTs = local.updatedAt ? Date.parse(local.updatedAt) : 0;
      if (!local.updatedAt || remoteTs > localTs) {
        saveUserPreferences(remote, profile, false);
        return remote;
      }
      return local;
    }
  } catch {
    // ignore remote errors
  }
  return null;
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
