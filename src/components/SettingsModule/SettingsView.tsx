import React, { useState, useRef, useEffect } from 'react';
import {
  Settings as SettingsIcon,
  Save,
  Shield,
  CheckCircle2,
  Upload,
  Image as ImageIcon,
  Users,
  Loader2,
  AlertTriangle,
  Palette,
  Sun,
  Moon,
  Eye,
  EyeOff,
  RotateCcw,
  Globe,
  Check,
  Sparkles,
  KeyRound,
  Lock,
  ShieldCheck,
  Cog,
  Plus,
  Trash2,
  Pencil,
} from 'lucide-react';
import { AppSettings, MalaxeurConfigItem, UserProfile } from '../../types/stock';
import { AuditLog } from '../../types/production';
import {
  Language,
  LANGUAGE_OPTIONS,
  tr,
  isRtlLang,
  formatDateTimeLocalized,
} from '../../lib/i18n';
import {
  ACCENT_PALETTES,
  AccentColorId,
  ThemeMode,
  UserUiPreferences,
  DEFAULT_UI_PREFERENCES,
} from '../../lib/preferences';
import {
  DEFAULT_APP_SETTINGS,
  OIL_KG_TO_LITRES_FACTOR,
  saveLiveAppSettings,
  uploadCompanyLogo,
  changeOwnPassword,
  hasActiveAuthSession,
} from '../../lib/supabase';
import { isSupabaseConfigured } from '../../services/supabase';
import { canPerformAction } from '../../lib/permissions';
import { formatAuditDetailsText, sanitizeSafeUrl } from '../../lib/sanitize';
import {
  DEFAULT_MALAXEURS,
  getNextMalaxeurNumber,
  normalizeMalaxeursList,
  resolveConfiguredMalaxeurs,
  validateMalaxeurNumber,
} from '../../lib/triturationWorkflow';
import { UsersPermissionsManager } from './UsersPermissionsManager';

function safeText(val: unknown, fallback: string = '-'): string {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  try {
    return JSON.stringify(val);
  } catch {
    return fallback;
  }
}

export type SettingsTab =
  | 'COMPANY'
  | 'MALAXEURS'
  | 'APPEARANCE'
  | 'LANGUAGE'
  | 'SECURITY'
  | 'USERS';

interface SettingsViewProps {
  settings: AppSettings;
  currentProfile: UserProfile;
  isOnline: boolean;
  auditLogs: AuditLog[];
  lang: Language;
  initialTab?: SettingsTab;
  savedUiPrefs: UserUiPreferences;
  previewUiPrefs: UserUiPreferences | null;
  onPreviewAppearance: (draft: UserUiPreferences | null) => void;
  onSaveAppearance: (nextTheme: ThemeMode, nextAccent: AccentColorId) => void;
  onSelectLanguage: (nextLang: Language) => void;
  onSaveSettings: (updated: AppSettings) => void;
  onSyncSupabase: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  currentProfile,
  isOnline,
  auditLogs,
  lang,
  initialTab,
  savedUiPrefs,
  previewUiPrefs,
  onPreviewAppearance,
  onSaveAppearance,
  onSelectLanguage,
  onSaveSettings,
}) => {
  const safeSettings: AppSettings = settings || DEFAULT_APP_SETTINGS;
  const safeSettingsJson =
    safeSettings.settings_json && typeof safeSettings.settings_json === 'object'
      ? safeSettings.settings_json
      : {};
  const safeAuditLogs: AuditLog[] = Array.isArray(auditLogs) ? auditLogs : [];
  const isRtl = isRtlLang(lang);

  const canViewCompanySettings = canPerformAction(currentProfile, 'SETTINGS', 'view');
  const canEditSettings = canPerformAction(currentProfile, 'SETTINGS', 'edit');
  const canAdminSettings = canPerformAction(currentProfile, 'SETTINGS', 'admin');

  const [activeTab, setActiveTab] = useState<SettingsTab>(() => {
    if (initialTab) return initialTab;
    return canPerformAction(currentProfile, 'SETTINGS', 'view') ? 'COMPANY' : 'SECURITY';
  });

  // Company form state
  const [companyName, setCompanyName] = useState(safeSettings.company_name || '');
  const [arabicSubtitle, setArabicSubtitle] = useState(safeSettings.arabic_subtitle || '');
  const [phone, setPhone] = useState(safeSettings.phone || '');
  const [address, setAddress] = useState(safeSettings.address || '');
  const [email, setEmail] = useState(
    safeSettings.email || safeText(safeSettingsJson.email, '')
  );
  const [website, setWebsite] = useState(
    safeSettings.website || safeText(safeSettingsJson.website, '')
  );
  const [threshold, setThreshold] = useState(Number(safeSettings.threshold) || 85);
  const [defaultFeeRate, setDefaultFeeRate] = useState(
    Number(safeSettings.default_milling_fee_per_kg) || 0.2
  );
  const [defaultGrignonPriceRate, setDefaultGrignonPriceRate] = useState(
    Number(
      safeSettings.default_grignon_price_per_kg ??
        safeSettingsJson.default_grignon_price_per_kg
    ) || 0.18
  );
  const [logoUrl, setLogoUrl] = useState<string | null>(safeSettings.logo_url || null);

  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Appearance & Personalization draft state (supports interactive preview before saving)
  const [draftTheme, setDraftTheme] = useState<ThemeMode>(savedUiPrefs.theme);
  const [draftAccent, setDraftAccent] = useState<AccentColorId>(savedUiPrefs.accent);
  const [isLiveFullAppPreview, setIsLiveFullAppPreview] = useState<boolean>(
    Boolean(previewUiPrefs)
  );
  const [appearanceSavedBanner, setAppearanceSavedBanner] = useState(false);
  const [langSavedBanner, setLangSavedBanner] = useState(false);

  // Malaxeurs configuration state
  const [malaxeursList, setMalaxeursList] = useState<MalaxeurConfigItem[]>(() =>
    resolveConfiguredMalaxeurs(safeSettings)
  );
  const [newMalaxeurNumber, setNewMalaxeurNumber] = useState<string>(() =>
    String(getNextMalaxeurNumber(resolveConfiguredMalaxeurs(safeSettings)))
  );
  const [newMalaxeurName, setNewMalaxeurName] = useState<string>('');
  const [editingMalaxeurNum, setEditingMalaxeurNum] = useState<number | null>(null);
  const [editMalaxeurNumInput, setEditMalaxeurNumInput] = useState<string>('');
  const [editMalaxeurNameInput, setEditMalaxeurNameInput] = useState<string>('');
  const [savingMalaxeurs, setSavingMalaxeurs] = useState<boolean>(false);
  const [malaxeursError, setMalaxeursError] = useState<string>('');
  const [malaxeursSuccess, setMalaxeursSuccess] = useState<boolean>(false);

  // Security / Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [authSessionActive, setAuthSessionActive] = useState<boolean | null>(null);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if ((activeTab === 'COMPANY' || activeTab === 'MALAXEURS') && !canViewCompanySettings) {
      setActiveTab('SECURITY');
    } else if (activeTab === 'USERS' && !canAdminSettings) {
      setActiveTab(canViewCompanySettings ? 'COMPANY' : 'SECURITY');
    }
  }, [activeTab, canViewCompanySettings, canAdminSettings]);

  useEffect(() => {
    let active = true;
    if (activeTab === 'SECURITY') {
      hasActiveAuthSession()
        .then((ok) => {
          if (active) setAuthSessionActive(ok);
        })
        .catch(() => {
          if (active) setAuthSessionActive(false);
        });
    }
    return () => {
      active = false;
    };
  }, [activeTab, currentProfile?.id]);

  // Keep draft synced when user switches profile or saves preferences
  useEffect(() => {
    setDraftTheme(savedUiPrefs.theme);
    setDraftAccent(savedUiPrefs.accent);
  }, [savedUiPrefs.theme, savedUiPrefs.accent, currentProfile?.id]);

  useEffect(() => {
    setIsLiveFullAppPreview(false);
    setAppearanceSavedBanner(false);
    setLangSavedBanner(false);
  }, [currentProfile?.id]);

  // Clear live full-app preview cleanly if navigating away without saving
  useEffect(() => {
    return () => {
      onPreviewAppearance(null);
    };
  }, [onPreviewAppearance]);

  useEffect(() => {
    if (!settings) return;
    const jsonObj =
      settings.settings_json && typeof settings.settings_json === 'object'
        ? settings.settings_json
        : {};
    setCompanyName(settings.company_name || '');
    setArabicSubtitle(settings.arabic_subtitle || '');
    setPhone(settings.phone || '');
    setAddress(settings.address || '');
    setEmail(settings.email || safeText(jsonObj.email, ''));
    setWebsite(settings.website || safeText(jsonObj.website, ''));
    setThreshold(Number(settings.threshold) || 85);
    setDefaultFeeRate(Number(settings.default_milling_fee_per_kg) || 0.2);
    setDefaultGrignonPriceRate(
      Number(settings.default_grignon_price_per_kg ?? jsonObj.default_grignon_price_per_kg) || 0.18
    );
    setLogoUrl(settings.logo_url || null);
    const resolved = resolveConfiguredMalaxeurs(settings);
    setMalaxeursList(resolved);
    setNewMalaxeurNumber(String(getNextMalaxeurNumber(resolved)));
  }, [settings]);

  const handleDraftChange = (nextTheme: ThemeMode, nextAccent: AccentColorId) => {
    setDraftTheme(nextTheme);
    setDraftAccent(nextAccent);
    if (isLiveFullAppPreview) {
      onPreviewAppearance({
        theme: nextTheme,
        accent: nextAccent,
        lang,
      });
    }
  };

  const handleToggleFullAppPreview = () => {
    if (isLiveFullAppPreview) {
      setIsLiveFullAppPreview(false);
      onPreviewAppearance(null);
    } else {
      setIsLiveFullAppPreview(true);
      onPreviewAppearance({
        theme: draftTheme,
        accent: draftAccent,
        lang,
      });
    }
  };

  const handleSaveAppearanceClick = () => {
    setIsLiveFullAppPreview(false);
    onPreviewAppearance(null);
    onSaveAppearance(draftTheme, draftAccent);
    setAppearanceSavedBanner(true);
    setTimeout(() => setAppearanceSavedBanner(false), 3500);
  };

  const handleResetDefaultAppearance = () => {
    setDraftTheme(DEFAULT_UI_PREFERENCES.theme);
    setDraftAccent(DEFAULT_UI_PREFERENCES.accent);
    if (isLiveFullAppPreview) {
      onPreviewAppearance({
        theme: DEFAULT_UI_PREFERENCES.theme,
        accent: DEFAULT_UI_PREFERENCES.accent,
        lang,
      });
    }
  };

  const handleChooseLanguage = (nextLang: Language) => {
    onSelectLanguage(nextLang);
    setLangSavedBanner(true);
    setTimeout(() => setLangSavedBanner(false), 3000);
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setUploadingLogo(true);
    try {
      const publicUrl = await uploadCompanyLogo(file, currentProfile?.tenant_id);
      setLogoUrl(publicUrl);
      onSaveSettings({ ...settings, logo_url: publicUrl });
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
    } catch (err: any) {
      setErrorMsg(
        err?.message || tr(lang, "Erreur lors de l'upload du logo.", 'تعذر تحميل الشعار.')
      );
    } finally {
      setUploadingLogo(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSettings) return;
    setErrorMsg('');
    setSaving(true);
    try {
      const saved = await saveLiveAppSettings(
        {
          id: safeSettings.id,
          tenant_id: currentProfile?.tenant_id,
          company_name: companyName.trim(),
          arabic_subtitle: arabicSubtitle.trim(),
          phone: phone.trim(),
          address: address.trim(),
          email: email.trim(),
          website: website.trim(),
          threshold: Number(threshold),
          default_milling_fee_per_kg: Number(defaultFeeRate),
          default_grignon_price_per_kg: Number(defaultGrignonPriceRate),
          logo_url: logoUrl,
          settings_json: {
            ...safeSettingsJson,
            email: email.trim(),
            website: website.trim(),
            threshold: Number(threshold),
            alertSeuilRemplissage: Number(threshold),
            default_milling_fee_per_kg: Number(defaultFeeRate),
            default_grignon_price_per_kg: Number(defaultGrignonPriceRate),
            malaxeurs: malaxeursList,
          },
        },
        currentProfile?.tenant_id
      );
      onSaveSettings(saved);
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 3000);
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          tr(lang, 'Erreur lors de la sauvegarde des paramètres.', 'تعذر حفظ الإعدادات.')
      );
    } finally {
      setSaving(false);
    }
  };

  const persistMalaxeursList = async (nextList: MalaxeurConfigItem[]) => {
    const normalized = normalizeMalaxeursList(nextList);
    setMalaxeursError('');
    setSavingMalaxeurs(true);
    try {
      let updatedSettings: AppSettings;
      if (isOnline && isSupabaseConfigured) {
        updatedSettings = await saveLiveAppSettings(
          {
            id: safeSettings.id,
            tenant_id: currentProfile?.tenant_id,
            malaxeurs: normalized,
            settings_json: {
              ...safeSettingsJson,
              malaxeurs: normalized,
            },
          },
          currentProfile?.tenant_id
        );
      } else {
        updatedSettings = {
          ...safeSettings,
          malaxeurs: normalized,
          settings_json: {
            ...safeSettingsJson,
            malaxeurs: normalized,
          },
          updated_at: new Date().toISOString(),
        };
      }
      setMalaxeursList(normalized);
      setNewMalaxeurNumber(String(getNextMalaxeurNumber(normalized)));
      onSaveSettings(updatedSettings);
      setMalaxeursSuccess(true);
      setTimeout(() => setMalaxeursSuccess(false), 3000);
    } catch (err: any) {
      setMalaxeursError(
        err?.message ||
          tr(lang, 'Erreur lors de la sauvegarde des malaxeurs.', 'تعذر حفظ قائمة المعالف.')
      );
    } finally {
      setSavingMalaxeurs(false);
    }
  };

  const handleAddMalaxeur = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSettings || savingMalaxeurs) return;
    setMalaxeursError('');

    const rawNumText = newMalaxeurNumber.trim();
    const rawNameText = newMalaxeurName.trim();
    const parsedNum =
      rawNumText === '' && rawNameText !== ''
        ? getNextMalaxeurNumber(malaxeursList)
        : validateMalaxeurNumber(rawNumText);

    if (parsedNum === null) {
      setMalaxeursError(
        tr(
          lang,
          'Veuillez saisir un numéro de malaxeur valide (entier >= 1).',
          'يرجى إدخال رقم معلف صحيح (عدد صحيح 1 فما فوق).'
        )
      );
      return;
    }

    if (malaxeursList.some((m) => Number(m.number) === parsedNum)) {
      setMalaxeursError(
        tr(
          lang,
          'Le malaxeur N° {num} existe déjà dans la liste.',
          'المعلف رقم {num} موجود بالفعل في القائمة.',
          { num: parsedNum }
        )
      );
      return;
    }

    const nextList: MalaxeurConfigItem[] = [
      ...malaxeursList,
      {
        number: parsedNum,
        name: rawNameText || `Malaxeur ${parsedNum}`,
      },
    ];
    await persistMalaxeursList(nextList);
    setNewMalaxeurName('');
  };

  const handleStartEditMalaxeur = (item: MalaxeurConfigItem) => {
    setMalaxeursError('');
    setEditingMalaxeurNum(item.number);
    setEditMalaxeurNumInput(String(item.number));
    setEditMalaxeurNameInput(item.name);
  };

  const handleSaveEditMalaxeur = async (originalNumber: number) => {
    if (!canEditSettings || savingMalaxeurs) return;
    setMalaxeursError('');

    const parsedNum = validateMalaxeurNumber(editMalaxeurNumInput);
    if (parsedNum === null) {
      setMalaxeursError(
        tr(
          lang,
          'Veuillez saisir un numéro de malaxeur valide (entier >= 1).',
          'يرجى إدخال رقم معلف صحيح (عدد صحيح 1 فما فوق).'
        )
      );
      return;
    }

    if (
      parsedNum !== originalNumber &&
      malaxeursList.some((m) => Number(m.number) === parsedNum)
    ) {
      setMalaxeursError(
        tr(
          lang,
          'Le malaxeur N° {num} est déjà attribué.',
          'رقم المعلف {num} مستعمل بالفعل.',
          { num: parsedNum }
        )
      );
      return;
    }

    const cleanName = editMalaxeurNameInput.trim() || `Malaxeur ${parsedNum}`;
    const nextList = malaxeursList.map((m) =>
      Number(m.number) === originalNumber ? { number: parsedNum, name: cleanName } : m
    );
    await persistMalaxeursList(nextList);
    setEditingMalaxeurNum(null);
  };

  const handleDeleteMalaxeur = async (targetNumber: number) => {
    if (!canEditSettings || savingMalaxeurs) return;
    if (editingMalaxeurNum === targetNumber) {
      setEditingMalaxeurNum(null);
    }
    const nextList = malaxeursList.filter((m) => Number(m.number) !== targetNumber);
    await persistMalaxeursList(nextList);
  };

  const handleResetDefaultMalaxeurs = async () => {
    if (!canEditSettings || savingMalaxeurs) return;
    setEditingMalaxeurNum(null);
    await persistMalaxeursList(DEFAULT_MALAXEURS);
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');
    setPasswordSuccess(false);

    if (!currentPassword) {
      setPasswordError(
        tr(lang, 'Veuillez saisir votre ancien mot de passe.', 'يرجى إدخال كلمة العبور القديمة.')
      );
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      setPasswordError(
        tr(
          lang,
          'Le nouveau mot de passe doit contenir entre 8 et 128 caractères.',
          'يجب أن تحتوي كلمة العبور الجديدة على 8 إلى 128 حرفاً.'
        )
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(
        tr(
          lang,
          'La confirmation ne correspond pas au nouveau mot de passe.',
          'تأكيد كلمة العبور الجديدة غير متطابق.'
        )
      );
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError(
        tr(
          lang,
          'Le nouveau mot de passe doit être différent de l’ancien.',
          'يجب أن تكون كلمة العبور الجديدة مختلفة عن القديمة.'
        )
      );
      return;
    }

    setChangingPassword(true);
    try {
      await changeOwnPassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPwd(false);
      setShowNewPwd(false);
      setShowConfirmPwd(false);
      setPasswordSuccess(true);
    } catch (err: any) {
      setPasswordError(
        err?.message ||
          tr(lang, 'Impossible de modifier le mot de passe.', 'تعذر تغيير كلمة العبور.')
      );
    } finally {
      setChangingPassword(false);
    }
  };

  const selectedPalette =
    ACCENT_PALETTES.find((p) => p.id === draftAccent) || ACCENT_PALETTES[0];
  const hasUnsavedAppearanceChanges =
    draftTheme !== savedUiPrefs.theme || draftAccent !== savedUiPrefs.accent;

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Navigation Onglets Paramètres */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none flex-nowrap border-b border-violet-300/12 pb-3 -mx-1 px-1">
        {canViewCompanySettings && (
          <button
            type="button"
            onClick={() => setActiveTab('COMPANY')}
            className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'COMPANY'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] border border-violet-300/15 text-violet-200/80 hover:text-white hover:bg-white/[0.12]'
            }`}
          >
            <SettingsIcon className="w-4 h-4" />
            <span>{tr(lang, 'Entreprise, Logo & Audit', 'المعصرة والشعار')}</span>
          </button>
        )}

        {canViewCompanySettings && (
          <button
            type="button"
            onClick={() => setActiveTab('MALAXEURS')}
            className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'MALAXEURS'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] border border-violet-300/15 text-violet-200/80 hover:text-white hover:bg-white/[0.12]'
            }`}
          >
            <Cog className="w-4 h-4 text-amber-300" />
            <span>{tr(lang, 'Malaxeurs', 'المعالف (Malaxeurs)')}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveTab('APPEARANCE')}
          className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeTab === 'APPEARANCE'
              ? 'erp-pill-cta text-white'
              : 'bg-white/[0.06] border border-violet-300/15 text-violet-200/80 hover:text-white hover:bg-white/[0.12]'
          }`}
        >
          <Palette className="w-4 h-4" />
          <span>{tr(lang, 'Apparence & Personnalisation', 'المظهر والتخصيص')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('LANGUAGE')}
          className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeTab === 'LANGUAGE'
              ? 'erp-pill-cta text-white'
              : 'bg-white/[0.06] border border-violet-300/15 text-violet-200/80 hover:text-white hover:bg-white/[0.12]'
          }`}
        >
          <Globe className="w-4 h-4" />
          <span>{tr(lang, 'Langue & Language Settings', 'إعدادات اللغة والاتجاه')}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('SECURITY');
            setPasswordError('');
          }}
          className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeTab === 'SECURITY'
              ? 'erp-pill-cta text-white'
              : 'bg-white/[0.06] border border-violet-300/15 text-violet-200/80 hover:text-white hover:bg-white/[0.12]'
          }`}
        >
          <KeyRound className="w-4 h-4 text-emerald-300" />
          <span>{tr(lang, 'Sécurité', 'الأمان')}</span>
        </button>

        {canAdminSettings && (
          <button
            type="button"
            onClick={() => setActiveTab('USERS')}
            className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'USERS'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] border border-violet-300/15 text-violet-200/80 hover:text-white hover:bg-white/[0.12]'
            }`}
          >
            <Users className="w-4 h-4 text-amber-300" />
            <span>{tr(lang, 'Utilisateurs & Permissions', 'المستخدمون والصلاحيات')}</span>
          </button>
        )}
      </div>

      {/* TAB 1: COMPANY, LOGO & AUDIT */}
      {activeTab === 'COMPANY' && canViewCompanySettings && (
        <div className="space-y-6">
          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-400/30 text-rose-200 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Logo Officiel de l'Huilerie */}
          <div className="erp-glass-card p-4 sm:p-6 rounded-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-violet-300/12 pb-3">
              <div className="flex items-center gap-2.5">
                <ImageIcon className="w-5 h-5 text-amber-300" />
                <div>
                  <h3 className="font-bold text-sm text-white">
                    {tr(lang, "Logo Officiel de l'Entreprise", 'الشعار الرسمي للمعصرة')}
                  </h3>
                  <p className="text-xs text-violet-200/70">
                    {tr(
                      lang,
                      'Affiché dans la barre supérieure et sur tous les bons imprimables (A4 & Cuverie).',
                      'يظهر في الشريط العلوي وعلى جميع الوصولات والمطبوعات (A4 والتذاكر).'
                    )}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5">
              <div className="w-24 h-24 rounded-2xl border-2 border-dashed border-violet-300/30 bg-[#171326] flex items-center justify-center overflow-hidden shrink-0">
                {sanitizeSafeUrl(logoUrl) ? (
                  <img
                    src={sanitizeSafeUrl(logoUrl) as string}
                    alt="Logo OLIVERPA"
                    className="w-full h-full object-contain p-1.5 bg-white"
                  />
                ) : (
                  <img
                    src="/assets/aistudio/profile_picture_1080_6b0d968e.png"
                    alt="Logo officiel OLIVERPA"
                    className="w-full h-full object-contain p-1"
                  />
                )}
              </div>

              <div className="space-y-2 text-xs">
                <p className="text-violet-200/80">
                  {tr(
                    lang,
                    'Formats acceptés : PNG, JPG, WEBP (max 3 Mo). Stockage cloud sécurisé.',
                    'الصيغ المقبولة: PNG, JPG, WEBP (الحد الأقصى 3 ميغابايت) محفوظة بأمان على السحابة.'
                  )}
                </p>
                {canEditSettings && (
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleLogoUpload}
                      className="hidden"
                      id="company-logo-upload"
                    />
                    <label
                      htmlFor="company-logo-upload"
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] bg-amber-500/90 hover:bg-amber-400 text-slate-950 font-bold rounded-full cursor-pointer shadow-md transition"
                    >
                      {uploadingLogo ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      <span>
                        {uploadingLogo
                          ? tr(lang, 'Téléversement...', 'جاري الرفع...')
                          : tr(lang, 'Choisir & Téléverser un Logo', 'اختيار ورفع الشعار')}
                      </span>
                    </label>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Formulaire Paramètres Entreprise */}
          <div className="erp-glass-card p-4 sm:p-6 rounded-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-violet-300/12 pb-3">
              <div className="flex items-center gap-2.5">
                <SettingsIcon className="w-5 h-5 text-violet-300" />
                <h3 className="font-bold text-sm text-white">
                  {tr(
                    lang,
                    "Identité de l'Établissement & Règles Métier",
                    'هوية المؤسسة وضوابط التشغيل'
                  )}
                </h3>
              </div>
              {savedSuccess && (
                <span className="text-xs font-bold text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" />
                  {tr(lang, 'Enregistré avec succès !', 'تم الحفظ بنجاح!')}
                </span>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Nom Officiel de la Huilerie *', 'الاسم الرسمي للمعصرة *')}
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!canEditSettings}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-bold text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Sous-titre en Arabe *', 'العنوان الفرعي بالعربية *')}
                  </label>
                  <input
                    type="text"
                    dir="rtl"
                    required
                    disabled={!canEditSettings}
                    value={arabicSubtitle}
                    onChange={(e) => setArabicSubtitle(e.target.value)}
                    className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-arabic font-bold text-amber-200 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Téléphone de Contact', 'هاتف التواصل')}
                  </label>
                  <input
                    type="text"
                    disabled={!canEditSettings}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Adresse & Localité', 'العنوان والجهة')}
                  </label>
                  <input
                    type="text"
                    disabled={!canEditSettings}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Adresse E-mail', 'البريد الإلكتروني المهني')}
                  </label>
                  <input
                    type="email"
                    disabled={!canEditSettings}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="contact@exemple.tn"
                    className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono text-white placeholder-violet-300/40 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-violet-200/80 mb-1">
                    {tr(lang, 'Site Web', 'الموقع الإلكتروني')}
                  </label>
                  <input
                    type="text"
                    disabled={!canEditSettings}
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="www.exemple.tn"
                    className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono text-white placeholder-violet-300/40 disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                  />
                </div>
              </div>

              <div className="p-4 bg-[#151126]/80 rounded-2xl border border-violet-300/12 space-y-3">
                <h4 className="font-bold text-violet-200 uppercase tracking-wider text-[11px]">
                  {tr(lang, 'Paramètres Techniques & Tarifs', 'الإعدادات الفنية والتسعيرات')}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block font-semibold text-violet-300/75 mb-1">
                      {tr(lang, "Seuil d'Alerte Cuve (%)", 'عتبة تنبيه الخزان (%)')}
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min="50"
                        max="98"
                        disabled={!canEditSettings}
                        value={threshold}
                        onChange={(e) => setThreshold(Number(e.target.value))}
                        className="w-full p-2.5 pr-7 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-violet-300/60 font-bold">
                        %
                      </span>
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-violet-300/75 mb-1">
                      {tr(lang, 'Conversion Fixe Trituration', 'معامل التحويل القياسي للزيت')}
                    </label>
                    <div className="w-full p-2.5 bg-amber-500/10 border border-amber-400/25 rounded-xl font-mono font-bold text-amber-200">
                      {tr(lang, '1 KG = {factor} L (Fixe)', '1 كغ = {factor} ل', {
                        factor: OIL_KG_TO_LITRES_FACTOR,
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-violet-300/75 mb-1">
                      {tr(
                        lang,
                        'Tarif Trituration Défaut / KG (TND)',
                        'تعريفة العصر الافتراضية / كغ (د.ت)'
                      )}
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      min="0.001"
                      disabled={!canEditSettings}
                      value={defaultFeeRate}
                      onChange={(e) => setDefaultFeeRate(Number(e.target.value))}
                      className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-violet-300/75 mb-1">
                      {tr(
                        lang,
                        'Prix Grignons Défaut / KG (TND)',
                        'سعر الفيتورة الافتراضي / كغ (د.ت)'
                      )}
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      min="0.001"
                      disabled={!canEditSettings}
                      value={defaultGrignonPriceRate}
                      onChange={(e) => setDefaultGrignonPriceRate(Number(e.target.value))}
                      className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                    />
                  </div>
                </div>
              </div>

              {canEditSettings && (
                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full sm:w-auto justify-center erp-pill-cta px-6 py-2.5 min-h-[44px] disabled:opacity-50 text-white rounded-full font-bold flex items-center gap-2 cursor-pointer"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span>{tr(lang, 'Enregistrer les Paramètres', 'حفظ الإعدادات')}</span>
                  </button>
                </div>
              )}
            </form>
          </div>

          {/* Journal d'Audit */}
          <div className="erp-glass-surface p-4 sm:p-6 rounded-2xl space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-amber-300" />
              <h3 className="font-bold text-sm text-white">
                {tr(lang, "Journal d'Audit & Traçabilité", 'سجل التدقيق والمتابعة')}
              </h3>
            </div>

            <div className="hidden md:block border border-violet-300/12 rounded-2xl overflow-hidden max-h-60 overflow-y-auto">
              <table className={`w-full text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
                <thead className="bg-[#251f3f]/95 text-violet-200/80 border-b border-violet-300/12 sticky top-0">
                  <tr>
                    <th className="p-2.5">{tr(lang, 'Date & Heure', 'التاريخ والساعة')}</th>
                    <th className="p-2.5">{tr(lang, 'Utilisateur', 'المستخدم')}</th>
                    <th className="p-2.5">{tr(lang, 'Module', 'الوحدة')}</th>
                    <th className="p-2.5">{tr(lang, 'Action & Détails', 'العملية والتفاصيل')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-300/8">
                  {safeAuditLogs.length > 0 ? (
                    safeAuditLogs.map((log, idx) => (
                      <tr key={log?.id || `audit-${idx}`} className="hover:bg-violet-400/[0.06] transition-colors">
                        <td className="p-2.5 font-mono text-violet-300/70 text-[11px]">
                          {formatDateTimeLocalized(log?.timestamp, lang)}
                        </td>
                        <td className="p-2.5 font-semibold text-white">
                          {safeText(log?.user, tr(lang, 'Système', 'النظام'))}
                        </td>
                        <td className="p-2.5 text-violet-200/75">{safeText(log?.module)}</td>
                        <td className="p-2.5 text-violet-100">
                          <strong className="text-amber-300">{safeText(log?.action)}</strong>:{' '}
                          {formatAuditDetailsText(log?.details)}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="p-4 text-center text-violet-300/55 italic">
                        {tr(
                          lang,
                          "Aucune action d'audit consignée pour le moment.",
                          'لم تُسجّل أي عملية تدقيق حتى الآن.'
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Audit Cards */}
            <div className="md:hidden border border-violet-300/12 rounded-2xl overflow-hidden max-h-72 overflow-y-auto divide-y divide-violet-300/10 bg-[#151126]/60">
              {safeAuditLogs.length > 0 ? (
                safeAuditLogs.map((log, idx) => (
                  <div key={log?.id || `audit-m-${idx}`} className="p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-amber-300">{safeText(log?.action)}</span>
                      <span className="font-mono text-[10px] text-violet-300/65" dir="ltr">
                        {formatDateTimeLocalized(log?.timestamp, lang)}
                      </span>
                    </div>
                    <div className="text-violet-100 text-[11px] leading-relaxed">
                      {formatAuditDetailsText(log?.details)}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-violet-300/70 pt-0.5">
                      <span className="font-semibold text-white">
                        {safeText(log?.user, tr(lang, 'Système', 'النظام'))}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-violet-300/12">
                        {safeText(log?.module)}
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-4 text-center text-xs text-violet-300/55 italic">
                  {tr(
                    lang,
                    "Aucune action d'audit consignée pour le moment.",
                    'لم تُسجّل أي عملية تدقيق حتى الآن.'
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 1B: MALAXEURS CONFIGURATION */}
      {activeTab === 'MALAXEURS' && canViewCompanySettings && (
        <div className="space-y-6">
          {malaxeursError && (
            <div className="p-3 bg-rose-500/15 border border-rose-400/30 text-rose-200 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{malaxeursError}</span>
            </div>
          )}

          <div className="erp-glass-card p-4 sm:p-6 rounded-2xl space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-violet-300/12 pb-4">
              <div className="flex items-start gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0">
                  <Cog className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base text-white">
                    {tr(lang, 'Configuration des Malaxeurs', 'إعداد قائمة المعالف (Malaxeurs)')}
                  </h3>
                  <p className="text-xs text-violet-200/75 mt-0.5">
                    {tr(
                      lang,
                      'Ajoutez les numéros et noms de vos malaxeurs. Ils s’afficheront sous forme de boîtes cliquables dans le module Trituration.',
                      'أضف أرقام وأسماء المعالف الخاصة بالمعصرة. ستظهر مباشرة كخانات جاهزة للاختيار بالنقر في وحدة العصر.'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {malaxeursSuccess && (
                  <span className="text-xs font-bold text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" />
                    {tr(lang, 'Enregistré !', 'تم الحفظ!')}
                  </span>
                )}
                {canEditSettings && (
                  <button
                    type="button"
                    disabled={savingMalaxeurs}
                    onClick={handleResetDefaultMalaxeurs}
                    className="px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-xs font-bold text-violet-200 flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'Par défaut (1 à 4)', 'افتراضي (1 إلى 4)')}</span>
                  </button>
                )}
              </div>
            </div>

            {canEditSettings && (
              <form
                onSubmit={handleAddMalaxeur}
                className="p-4 rounded-2xl bg-[#151126]/85 border border-violet-300/15 space-y-3"
              >
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-200">
                  {tr(lang, 'Ajouter un Malaxeur', 'إضافة معلف جديد')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
                  <div className="sm:col-span-3">
                    <label className="block font-semibold text-violet-200/80 mb-1">
                      {tr(lang, 'Numéro *', 'الرقم *')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      disabled={savingMalaxeurs}
                      value={newMalaxeurNumber}
                      onChange={(e) => {
                        setNewMalaxeurNumber(e.target.value);
                        if (malaxeursError) setMalaxeursError('');
                      }}
                      placeholder="1"
                      className="w-full p-2.5 bg-[#120f1e]/90 border border-amber-400/35 rounded-xl font-mono font-black text-amber-200 tabular-nums focus:outline-none focus:ring-2 focus:ring-violet-500/35"
                    />
                  </div>

                  <div className="sm:col-span-6">
                    <label className="block font-semibold text-violet-200/80 mb-1">
                      {tr(lang, 'Nom ou libellé (optionnel)', 'الاسم أو التسمية (اختياري)')}
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      disabled={savingMalaxeurs}
                      value={newMalaxeurName}
                      onChange={(e) => setNewMalaxeurName(e.target.value)}
                      placeholder={tr(
                        lang,
                        'Ex: Malaxeur 1, Ligne Nord...',
                        'مثال: معلف 1، خط الإنتاج الشمالي...'
                      )}
                      className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-semibold text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/35"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <button
                      type="submit"
                      disabled={savingMalaxeurs}
                      className="w-full min-h-[42px] px-4 py-2.5 erp-pill-cta text-white rounded-full font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {savingMalaxeurs ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Plus className="w-4 h-4" />
                      )}
                      <span>{tr(lang, 'Ajouter', 'إضافة')}</span>
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Configured Malaxeurs Grid */}
            {malaxeursList.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                {malaxeursList.map((item) => {
                  const isEditingThis = editingMalaxeurNum === item.number;
                  return (
                    <div
                      key={item.number}
                      className="p-3.5 rounded-2xl bg-[#141022]/85 border border-violet-300/18 flex flex-col justify-between gap-3"
                    >
                      {isEditingThis ? (
                        <div className="space-y-2.5 text-xs">
                          <div>
                            <label className="block text-[10px] font-bold text-violet-300/75 mb-1">
                              {tr(lang, 'Numéro', 'الرقم')}
                            </label>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={editMalaxeurNumInput}
                              onChange={(e) => setEditMalaxeurNumInput(e.target.value)}
                              className="w-full p-2 bg-[#120f1e] border border-amber-400/40 rounded-lg font-mono font-black text-amber-200 tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-violet-300/75 mb-1">
                              {tr(lang, 'Nom', 'الاسم')}
                            </label>
                            <input
                              type="text"
                              maxLength={60}
                              value={editMalaxeurNameInput}
                              onChange={(e) => setEditMalaxeurNameInput(e.target.value)}
                              className="w-full p-2 bg-[#120f1e] border border-violet-300/25 rounded-lg text-white font-semibold"
                            />
                          </div>
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              disabled={savingMalaxeurs}
                              onClick={() => handleSaveEditMalaxeur(item.number)}
                              className="flex-1 min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              {tr(lang, 'Valider', 'حفظ')}
                            </button>
                            <button
                              type="button"
                              disabled={savingMalaxeurs}
                              onClick={() => setEditingMalaxeurNum(null)}
                              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-violet-200 font-semibold cursor-pointer"
                            >
                              {tr(lang, 'Annuler', 'إلغاء')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-violet-300/70 block">
                                {tr(lang, 'Malaxeur', 'معلف')}
                              </span>
                              <div className="font-mono tabular-nums text-2xl font-black text-amber-200 leading-tight mt-0.5">
                                N° {item.number}
                              </div>
                            </div>
                            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-400/25 text-amber-300 flex items-center justify-center shrink-0">
                              <Cog className="w-4 h-4" />
                            </div>
                          </div>

                          <div className="text-xs font-bold text-white truncate">
                            {item.name}
                          </div>

                          {canEditSettings && (
                            <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-violet-300/10">
                              <button
                                type="button"
                                disabled={savingMalaxeurs}
                                onClick={() => handleStartEditMalaxeur(item)}
                                title={tr(lang, 'Modifier', 'تعديل')}
                                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-violet-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>{tr(lang, 'Modifier', 'تعديل')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={savingMalaxeurs}
                                onClick={() => handleDeleteMalaxeur(item.number)}
                                title={tr(lang, 'Supprimer', 'حذف')}
                                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-rose-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-8 rounded-2xl border border-dashed border-violet-300/25 text-center space-y-3">
                <p className="text-xs text-violet-200/75">
                  {tr(
                    lang,
                    'Aucun malaxeur configuré pour le moment. Ajoutez un numéro ou un nom ci-dessus.',
                    'لم يتم إعداد أي معلف بعد. أضف رقماً أو اسماً في الخانة أعلاه.'
                  )}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: APPARENCE & PERSONNALISATION */}
      {activeTab === 'APPEARANCE' && (
        <div className="space-y-6">
          {appearanceSavedBanner && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>
                {tr(
                  lang,
                  "Préférences d'apparence enregistrées pour votre compte.",
                  'تم حفظ إعدادات المظهر لحسابك بنجاح.'
                )}
              </span>
            </div>
          )}

          {/* Header Card */}
          <div className="erp-glass-card p-5 sm:p-6 rounded-2xl space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-violet-300/12 pb-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center shrink-0">
                  <Palette className="w-5 h-5 text-violet-300" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    {tr(lang, 'Apparence & Personnalisation', 'المظهر والتخصيص')}
                  </h3>
                  <p className="text-xs text-violet-200/75 mt-0.5">
                    {tr(
                      lang,
                      "Personnalisez le thème visuel et la couleur d'accentuation pour votre espace utilisateur.",
                      'خصّص المظهر البصري ولون التمييز لحسابك الشخصي.'
                    )}
                  </p>
                  <p className="text-[11px] text-violet-300/65 mt-1">
                    {tr(
                      lang,
                      'Ces préférences sont enregistrées uniquement pour votre compte et votre organisation, sans affecter les autres utilisateurs.',
                      'تُحفظ هذه التفضيلات لحسابك ومؤسستك فقط، دون التأثير على بقية المستخدمين.'
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetDefaultAppearance}
                className="px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/15 text-xs font-bold text-violet-200 flex items-center gap-1.5 cursor-pointer transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Réinitialiser par défaut', 'استعادة الافتراضي')}</span>
              </button>
            </div>

            {/* 1. Theme Cards: Original Dark Violet vs White Theme (Light Mode) */}
            <div className="space-y-3">
              <label className="block text-xs font-bold uppercase tracking-wider text-violet-200/80">
                {tr(lang, 'Sélection du Thème', 'اختيار المظهر')}
              </label>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Original Dark Violet Theme */}
                <button
                  type="button"
                  onClick={() => handleDraftChange('dark', draftAccent)}
                  className={`text-start p-4 rounded-2xl border-2 transition-all cursor-pointer flex flex-col gap-3 ${
                    draftTheme === 'dark'
                      ? 'border-violet-400 bg-violet-500/12 shadow-lg'
                      : 'border-violet-300/15 bg-white/[0.03] hover:bg-white/[0.06]'
                  }`}
                >
                  {/* Visual Mini Mockup (Dark) */}
                  <div
                    className="w-full h-24 rounded-xl p-2.5 flex gap-2 border border-violet-300/15 overflow-hidden"
                    style={{ background: '#120f1d' }}
                  >
                    <div
                      className="w-14 h-full rounded-lg p-1.5 flex flex-col gap-1.5"
                      style={{ background: '#171326' }}
                    >
                      <div
                        className="h-2.5 rounded"
                        style={{ background: selectedPalette.gradientCss }}
                      />
                      <div className="h-2 rounded bg-white/15" />
                      <div className="h-2 rounded bg-white/10" />
                    </div>
                    <div className="flex-1 flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <div className="h-2.5 w-20 rounded bg-white/80" />
                        <div
                          className="h-4 w-12 rounded-full"
                          style={{ background: selectedPalette.gradientCss }}
                        />
                      </div>
                      <div
                        className="flex-1 rounded-lg p-2 flex items-center gap-2 border border-white/10"
                        style={{ background: '#1c1730' }}
                      >
                        <div className="w-6 h-6 rounded-md bg-emerald-500/20 border border-emerald-400/40" />
                        <div className="space-y-1 flex-1">
                          <div className="h-2 w-24 rounded bg-white/70" />
                          <div className="h-1.5 w-16 rounded bg-white/30" />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 font-extrabold text-sm text-white">
                        <Moon className="w-4 h-4 text-violet-300 shrink-0" />
                        <span>
                          {tr(
                            lang,
                            'Thème Original (Sombre Violet)',
                            'المظهر الأصلي (الداكن البنفسجي)'
                          )}
                        </span>
                      </div>
                      <p className="text-xs text-violet-200/75 mt-1">
                        {tr(
                          lang,
                          "Interface sombre signature OLIVERPA préservée à l'identique.",
                          'الواجهة الداكنة الأصلية لمنظومة OLIVERPA كما هي تماماً.'
                        )}
                      </p>
                    </div>
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${
                        draftTheme === 'dark'
                          ? 'erp-pill-cta border-transparent text-white'
                          : 'border-violet-300/30 text-transparent'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </div>
                  </div>
                </button>

                {/* New White Theme (Light Mode) */}
                <button
                  type="button"
                  onClick={() => handleDraftChange('light', draftAccent)}
                  className={`text-start p-4 rounded-2xl border-2 transition-all cursor-pointer flex flex-col gap-3 ${
                    draftTheme === 'light'
                      ? 'border-violet-400 bg-violet-500/12 shadow-lg'
                      : 'border-violet-300/15 bg-white/[0.03] hover:bg-white/[0.06]'
                  }`}
                >
                  {/* Visual Mini Mockup (White Light Mode) */}
                  <div
                    className="w-full h-24 rounded-xl p-2.5 flex gap-2 border overflow-hidden"
                    style={{ background: '#f4f6fb', borderColor: '#cbd5e1' }}
                  >
                    <div
                      className="w-14 h-full rounded-lg p-1.5 flex flex-col gap-1.5 border"
                      style={{ background: '#ffffff', borderColor: '#e2e8f0' }}
                    >
                      <div
                        className="h-2.5 rounded"
                        style={{ background: selectedPalette.gradientCss }}
                      />
                      <div className="h-2 rounded" style={{ background: '#cbd5e1' }} />
                      <div className="h-2 rounded" style={{ background: '#e2e8f0' }} />
                    </div>
                    <div className="flex-1 flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <div className="h-2.5 w-20 rounded" style={{ background: '#0f172a' }} />
                        <div
                          className="h-4 w-12 rounded-full"
                          style={{ background: selectedPalette.gradientCss }}
                        />
                      </div>
                      <div
                        className="flex-1 rounded-lg p-2 flex items-center gap-2 border"
                        style={{ background: '#ffffff', borderColor: '#e2e8f0' }}
                      >
                        <div
                          className="w-6 h-6 rounded-md border"
                          style={{ background: '#ecfdf5', borderColor: '#34d399' }}
                        />
                        <div className="space-y-1 flex-1">
                          <div className="h-2 w-24 rounded" style={{ background: '#1e293b' }} />
                          <div className="h-1.5 w-16 rounded" style={{ background: '#94a3b8' }} />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 font-extrabold text-sm text-white">
                        <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          {tr(
                            lang,
                            'Thème Blanc (Mode Clair)',
                            'المظهر الأبيض (الوضع النهاري)'
                          )}
                        </span>
                      </div>
                      <p className="text-xs text-violet-200/75 mt-1">
                        {tr(
                          lang,
                          'Interface claire moderne et épurée, idéale en environnement lumineux.',
                          'واجهة نهارية بيضاء عصرية ومريحة للعين في الإضاءة العالية.'
                        )}
                      </p>
                    </div>
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${
                        draftTheme === 'light'
                          ? 'erp-pill-cta border-transparent text-white'
                          : 'border-violet-300/30 text-transparent'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </div>
                  </div>
                </button>
              </div>
            </div>

            {/* 2. Accent Color Palette */}
            <div className="space-y-3 pt-2 border-t border-violet-300/10">
              <label className="block text-xs font-bold uppercase tracking-wider text-violet-200/80">
                {tr(lang, "Palette de Couleur d'Accentuation", 'لوحة ألوان التمييز')}
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {ACCENT_PALETTES.map((palette) => {
                  const selected = draftAccent === palette.id;
                  return (
                    <button
                      key={palette.id}
                      type="button"
                      onClick={() => handleDraftChange(draftTheme, palette.id)}
                      className={`p-3 rounded-2xl border-2 transition-all cursor-pointer flex flex-col items-center gap-2 text-center ${
                        selected
                          ? 'border-violet-400 bg-violet-500/12 shadow-md'
                          : 'border-violet-300/15 bg-white/[0.03] hover:bg-white/[0.07]'
                      }`}
                    >
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center shadow-md border-2 border-white/30"
                        style={{ background: palette.gradientCss }}
                      >
                        {selected && <Check className="w-4 h-4 text-white" />}
                      </div>
                      <span className="text-[11px] font-bold text-white leading-tight">
                        {palette.labels[lang]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Live Interactive Component Preview Card (Scoped to Draft Theme + Accent) */}
            <div className="space-y-3 pt-2 border-t border-violet-300/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span className="text-xs font-bold uppercase tracking-wider text-violet-200/80">
                    {tr(lang, 'Aperçu en Temps Réel', 'معاينة فورية قبل الحفظ')}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleToggleFullAppPreview}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 border transition cursor-pointer ${
                    isLiveFullAppPreview
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-white/[0.06] hover:bg-white/[0.12] border-violet-300/20 text-violet-100'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>
                    {isLiveFullAppPreview
                      ? tr(lang, "Annuler l'aperçu", 'إلغاء المعاينة')
                      : tr(lang, "Aperçu dans toute l'application", 'معاينة على كامل المنظومة')}
                  </span>
                </button>
              </div>

              {/* Self-contained Preview Stage reflecting draftTheme & draftAccent accurately */}
              <div
                className="rounded-2xl p-4 sm:p-5 border transition-all"
                style={{
                  background: draftTheme === 'light' ? '#f4f6fb' : '#120f1d',
                  borderColor:
                    draftTheme === 'light' ? 'rgba(15,23,42,0.12)' : 'rgba(167,139,250,0.2)',
                  color: draftTheme === 'light' ? '#0f172a' : '#f5f3ff',
                }}
              >
                <p
                  className="text-[11px] font-semibold mb-3"
                  style={{ color: draftTheme === 'light' ? '#475569' : '#c4b5fd' }}
                >
                  {tr(
                    lang,
                    'Exemple de carte ERP, bouton principal et badge de statut :',
                    'نموذج لبطاقة منظومة، زر رئيسي وشارة حالة:'
                  )}
                </p>

                <div
                  className="rounded-xl p-4 border flex flex-wrap items-center justify-between gap-4"
                  style={{
                    background: draftTheme === 'light' ? '#ffffff' : '#1c1730',
                    borderColor:
                      draftTheme === 'light' ? 'rgba(15,23,42,0.09)' : 'rgba(167,139,250,0.16)',
                    boxShadow:
                      draftTheme === 'light'
                        ? '0 8px 20px -10px rgba(15,23,42,0.12)'
                        : '0 10px 26px -12px rgba(0,0,0,0.75)',
                  }}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-black">
                        {safeSettings.company_name || 'OLIVERPA'}
                      </span>
                      <span
                        className="text-[10px] font-bold px-2 py-0.5 rounded-full border"
                        style={{
                          background:
                            draftTheme === 'light'
                              ? 'rgba(16,185,129,0.12)'
                              : 'rgba(16,185,129,0.18)',
                          borderColor:
                            draftTheme === 'light'
                              ? 'rgba(5,150,105,0.35)'
                              : 'rgba(52,211,153,0.35)',
                          color: draftTheme === 'light' ? '#047857' : '#6ee7b7',
                        }}
                      >
                        {draftTheme === 'light'
                          ? tr(lang, 'Mode Clair', 'الوضع النهاري')
                          : tr(lang, 'Mode Sombre', 'الوضع الداكن')}
                      </span>
                    </div>
                    <p
                      className="text-xs"
                      style={{ color: draftTheme === 'light' ? '#64748b' : '#a39dc2' }}
                    >
                      {selectedPalette.labels[lang]}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className="px-4 py-2 rounded-full text-xs font-bold border"
                      style={{
                        background:
                          draftTheme === 'light'
                            ? 'rgba(15,23,42,0.04)'
                            : 'rgba(255,255,255,0.06)',
                        borderColor:
                          draftTheme === 'light'
                            ? 'rgba(15,23,42,0.14)'
                            : 'rgba(196,181,253,0.2)',
                        color: draftTheme === 'light' ? '#1e293b' : '#ede9fe',
                      }}
                    >
                      {tr(lang, 'Bouton Secondaire', 'زر ثانوي')}
                    </span>
                    <span
                      className="px-4 py-2 rounded-full text-xs font-bold text-white shadow-md"
                      style={{ background: selectedPalette.gradientCss, color: '#ffffff' }}
                    >
                      {tr(lang, 'Bouton Principal', 'زر رئيسي')}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Footer Save Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-violet-300/12">
              <div className="text-xs">
                {hasUnsavedAppearanceChanges || isLiveFullAppPreview ? (
                  <span className="text-amber-300 font-bold flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5" />
                    {tr(
                      lang,
                      'Modifications non enregistrées en cours de prévisualisation',
                      'تغييرات غير محفوظة قيد المعاينة حالياً'
                    )}
                  </span>
                ) : (
                  <span className="text-emerald-300 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {tr(lang, 'Actif actuellement', 'مفعّل حالياً')}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleSaveAppearanceClick}
                className="erp-pill-cta px-6 py-2.5 min-h-[44px] rounded-full text-xs font-extrabold text-white flex items-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{tr(lang, "Enregistrer l'Apparence", 'حفظ المظهر')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LANGUE & LANGUAGE SETTINGS */}
      {activeTab === 'LANGUAGE' && (
        <div className="space-y-6">
          {langSavedBanner && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>
                {tr(
                  lang,
                  'Langue appliquée et enregistrée pour votre profil.',
                  'تم تطبيق وحفظ اللغة لحسابك بنجاح.'
                )}
              </span>
            </div>
          )}

          <div className="erp-glass-card p-5 sm:p-6 rounded-2xl space-y-5">
            <div className="flex items-start gap-3 border-b border-violet-300/12 pb-4">
              <div className="w-10 h-10 rounded-2xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center shrink-0">
                <Globe className="w-5 h-5 text-violet-300" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-white">
                  {tr(lang, 'Langue & Language Settings', 'إعدادات اللغة والاتجاه')}
                </h3>
                <p className="text-xs font-bold text-violet-200/85 mt-0.5">
                  {tr(
                    lang,
                    "Langue de l'Interface & des Documents (PDF / Impression)",
                    'لغة الواجهة والوثائق (PDF والطباعة)'
                  )}
                </p>
                <p className="text-xs text-violet-200/70 mt-1 leading-relaxed">
                  {tr(
                    lang,
                    "Le choix de la langue s'applique instantanément à tous les modules, tableaux, factures, bons et exports PDF.",
                    'يُطبّق اختيار اللغة فوراً على جميع الوحدات، الجداول، الفواتير، الوصولات وتصدير ملفات PDF.'
                  )}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {LANGUAGE_OPTIONS.map((opt) => {
                const selected = lang === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => handleChooseLanguage(opt.code)}
                    className={`p-4 rounded-2xl border-2 text-start transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      selected
                        ? 'erp-nav-active border-violet-400 bg-violet-500/15 shadow-lg'
                        : 'border-violet-300/15 bg-white/[0.03] hover:bg-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-2xl leading-none shrink-0">{opt.flag}</span>
                      <div className="min-w-0">
                        <div className="font-extrabold text-sm text-white truncate">
                          {opt.nativeName}
                        </div>
                        <div className="text-[11px] text-violet-300/75 font-mono uppercase mt-0.5">
                          {opt.code.toUpperCase()} · {opt.dir.toUpperCase()}
                        </div>
                      </div>
                    </div>

                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border ${
                        selected
                          ? 'erp-pill-cta border-transparent text-white'
                          : 'border-violet-300/30 text-transparent'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="p-4 rounded-2xl bg-white/[0.04] border border-violet-300/12 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-bold text-violet-100">
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>
                  {isRtl
                    ? tr(
                        lang,
                        'Direction du texte : Droite à Gauche (RTL)',
                        'اتجاه النص: من اليمين إلى اليسار (RTL)'
                      )
                    : tr(
                        lang,
                        'Direction du texte : Gauche à Droite (LTR)',
                        'اتجاه النص: من اليسار إلى اليمين (LTR)'
                      )}
                </span>
              </div>
              <span className="text-[11px] text-violet-300/75">
                {tr(
                  lang,
                  'Ces préférences sont enregistrées uniquement pour votre compte et votre organisation, sans affecter les autres utilisateurs.',
                  'تُحفظ هذه التفضيلات لحسابك ومؤسستك فقط، دون التأثير على بقية المستخدمين.'
                )}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SÉCURITÉ (CHANGEMENT MOT DE PASSE SANS CONFIRMATION EMAIL) */}
      {activeTab === 'SECURITY' && (
        <div className="space-y-6">
          {passwordSuccess && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>
                {tr(
                  lang,
                  'Mot de passe modifié et enregistré avec succès. Vous pouvez désormais utiliser votre nouveau mot de passe immédiatement.',
                  'تم تغيير كلمة العبور وحفظها بنجاح. يمكنك الآن استعمال كلمة العبور الجديدة فوراً.'
                )}
              </span>
            </div>
          )}

          {passwordError && (
            <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{passwordError}</span>
            </div>
          )}

          {authSessionActive === false && (
            <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-400/35 text-amber-100 text-xs font-semibold flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>
                {tr(
                  lang,
                  'Session utilisateur connectée requise : connectez-vous avec votre adresse email et mot de passe pour modifier votre mot de passe.',
                  'يتطلب تغيير كلمة العبور تسجيلاً فعلياً بالدخول عبر البريد الإلكتروني وكلمة العبور.'
                )}
              </span>
            </div>
          )}

          <div className="erp-glass-card p-5 sm:p-6 rounded-2xl space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-violet-300/12 pb-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-emerald-300" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    {tr(lang, 'Sécurité du Compte', 'أمان الحساب')}
                  </h3>
                  <p className="text-xs text-violet-200/75 mt-1 leading-relaxed">
                    {tr(
                      lang,
                      'Modifiez votre mot de passe directement en saisissant votre ancien mot de passe puis le nouveau, sans confirmation par email.',
                      'غيّر كلمة العبور مباشرة بإدخال كلمة العبور القديمة ثم الجديدة، دون الحاجة لتأكيد عبر البريد الإلكتروني.'
                    )}
                  </p>
                </div>
              </div>

              <div className="px-3.5 py-2 rounded-2xl bg-white/[0.04] border border-violet-300/15 text-xs">
                <div className="font-bold text-white">{currentProfile.display_name}</div>
                <div className="text-[11px] font-mono text-violet-300/80">
                  @{currentProfile.username}
                  {currentProfile.email ? ` • ${currentProfile.email}` : ''}
                </div>
              </div>
            </div>

            <form onSubmit={handlePasswordSubmit} className="space-y-4 max-w-xl">
              <div>
                <label className="block text-xs font-bold text-violet-200/85 mb-1.5">
                  {tr(lang, 'Ancien mot de passe', 'كلمة العبور القديمة')} *
                </label>
                <div className="relative">
                  <Lock
                    className={`w-4 h-4 text-violet-300/60 absolute ${
                      isRtl ? 'right-3.5' : 'left-3.5'
                    } top-1/2 -translate-y-1/2`}
                  />
                  <input
                    type={showCurrentPwd ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(e) => {
                      setCurrentPassword(e.target.value);
                      if (passwordError) setPasswordError('');
                      if (passwordSuccess) setPasswordSuccess(false);
                    }}
                    placeholder="••••••••"
                    className={`w-full min-h-[44px] ${
                      isRtl ? 'pr-10 pl-11' : 'pl-10 pr-11'
                    } py-2.5 bg-[#120f1e]/90 border border-violet-300/20 focus:border-violet-400 focus:ring-2 focus:ring-violet-500/25 rounded-xl text-sm text-white placeholder-violet-300/35 outline-none transition`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPwd((v) => !v)}
                    aria-label={tr(lang, 'Afficher / masquer', 'إظهار / إخفاء')}
                    className={`absolute ${
                      isRtl ? 'left-3' : 'right-3'
                    } top-1/2 -translate-y-1/2 text-violet-300/70 hover:text-white p-1 cursor-pointer`}
                  >
                    {showCurrentPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/85 mb-1.5">
                  {tr(lang, 'Nouveau mot de passe', 'كلمة العبور الجديدة')} *
                </label>
                <div className="relative">
                  <KeyRound
                    className={`w-4 h-4 text-violet-300/60 absolute ${
                      isRtl ? 'right-3.5' : 'left-3.5'
                    } top-1/2 -translate-y-1/2`}
                  />
                  <input
                    type={showNewPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    maxLength={128}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (passwordError) setPasswordError('');
                      if (passwordSuccess) setPasswordSuccess(false);
                    }}
                    placeholder={tr(lang, 'Minimum 8 caractères', '8 أحرف على الأقل')}
                    className={`w-full min-h-[44px] ${
                      isRtl ? 'pr-10 pl-11' : 'pl-10 pr-11'
                    } py-2.5 bg-[#120f1e]/90 border border-violet-300/20 focus:border-violet-400 focus:ring-2 focus:ring-violet-500/25 rounded-xl text-sm text-white placeholder-violet-300/35 outline-none transition`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd((v) => !v)}
                    aria-label={tr(lang, 'Afficher / masquer', 'إظهار / إخفاء')}
                    className={`absolute ${
                      isRtl ? 'left-3' : 'right-3'
                    } top-1/2 -translate-y-1/2 text-violet-300/70 hover:text-white p-1 cursor-pointer`}
                  >
                    {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/85 mb-1.5">
                  {tr(lang, 'Confirmer le nouveau mot de passe', 'تأكيد كلمة العبور الجديدة')} *
                </label>
                <div className="relative">
                  <ShieldCheck
                    className={`w-4 h-4 text-violet-300/60 absolute ${
                      isRtl ? 'right-3.5' : 'left-3.5'
                    } top-1/2 -translate-y-1/2`}
                  />
                  <input
                    type={showConfirmPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    maxLength={128}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (passwordError) setPasswordError('');
                      if (passwordSuccess) setPasswordSuccess(false);
                    }}
                    placeholder={tr(
                      lang,
                      'Saisir à nouveau le nouveau mot de passe',
                      'أعد إدخال كلمة العبور الجديدة'
                    )}
                    className={`w-full min-h-[44px] ${
                      isRtl ? 'pr-10 pl-11' : 'pl-10 pr-11'
                    } py-2.5 bg-[#120f1e]/90 border border-violet-300/20 focus:border-violet-400 focus:ring-2 focus:ring-violet-500/25 rounded-xl text-sm text-white placeholder-violet-300/35 outline-none transition`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPwd((v) => !v)}
                    aria-label={tr(lang, 'Afficher / masquer', 'إظهار / إخفاء')}
                    className={`absolute ${
                      isRtl ? 'left-3' : 'right-3'
                    } top-1/2 -translate-y-1/2 text-violet-300/70 hover:text-white p-1 cursor-pointer`}
                  >
                    {showConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Validation checklist */}
              <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-violet-300/12 space-y-1.5 text-[11px]">
                <div
                  className={`flex items-center gap-2 font-semibold ${
                    newPassword.length >= 8 ? 'text-emerald-300' : 'text-violet-200/70'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{tr(lang, 'Au moins 8 caractères', '8 أحرف على الأقل')}</span>
                </div>
                <div
                  className={`flex items-center gap-2 font-semibold ${
                    newPassword.length > 0 && confirmPassword === newPassword
                      ? 'text-emerald-300'
                      : confirmPassword.length > 0 && confirmPassword !== newPassword
                        ? 'text-rose-300'
                        : 'text-violet-200/70'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {tr(
                      lang,
                      'Les deux nouveaux mots de passe sont identiques',
                      'تطابق كلمتي العبور الجديدتين'
                    )}
                  </span>
                </div>
                <div
                  className={`flex items-center gap-2 font-semibold ${
                    currentPassword.length > 0 &&
                    newPassword.length > 0 &&
                    currentPassword !== newPassword
                      ? 'text-emerald-300'
                      : currentPassword.length > 0 &&
                          newPassword.length > 0 &&
                          currentPassword === newPassword
                        ? 'text-rose-300'
                        : 'text-violet-200/70'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {tr(
                      lang,
                      'Différent de l’ancien mot de passe',
                      'مختلف عن كلمة العبور القديمة'
                    )}
                  </span>
                </div>
              </div>

              <div className="pt-1 flex items-center gap-3">
                <button
                  type="submit"
                  disabled={changingPassword || authSessionActive === false}
                  className="erp-pill-cta px-6 py-2.5 min-h-[44px] rounded-full text-xs font-extrabold text-white flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {changingPassword ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{tr(lang, 'Enregistrement...', 'جاري الحفظ...')}</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>
                        {tr(lang, 'Enregistrer le nouveau mot de passe', 'حفظ كلمة العبور الجديدة')}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 5: USERS & PERMISSIONS */}
      {activeTab === 'USERS' && canAdminSettings && (
        <div className="space-y-4">
          <UsersPermissionsManager currentProfile={currentProfile} lang={lang} />
        </div>
      )}
    </div>
  );
};
