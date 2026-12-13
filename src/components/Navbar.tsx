import React, { useState, useRef, useEffect } from 'react';
import { Globe, UserCheck, Shield, LogOut, ChevronDown, Check } from 'lucide-react';
import { AppSettings, UserProfile } from '../types/stock';
import { Language, LANGUAGE_OPTIONS, tr, isRtlLang } from '../lib/i18n';
import { sanitizeSafeUrl } from '../lib/sanitize';
import { PWAInstallButton } from './PWAInstallButton';
import { OliverpaSocialLinks } from './OliverpaSocialLinks';

interface NavbarProps {
  settings: AppSettings;
  currentProfile: UserProfile;
  lang: Language;
  isOnline: boolean;
  browserOnline?: boolean;
  pendingOfflineCount?: number;
  onSelectLanguage: (lang: Language) => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  settings,
  currentProfile,
  lang,
  onSelectLanguage,
  onLogout,
}) => {
  const safeLogoUrl = sanitizeSafeUrl(settings.logo_url);
  const isRtl = isRtlLang(lang);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const currentLangOption =
    LANGUAGE_OPTIONS.find((opt) => opt.code === lang) || LANGUAGE_OPTIONS[0];

  useEffect(() => {
    if (!langMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [langMenuOpen]);

  return (
    <header className="no-print hidden md:flex bg-[#171326]/85 backdrop-blur-xl text-violet-50 border-b border-violet-300/10 sticky top-0 z-30 px-4 sm:px-6 py-3 items-center justify-between shadow-[0_10px_30px_-14px_rgba(5,3,15,0.8)]">
      {/* Brand Identity */}
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center text-violet-300 font-black shadow-[0_0_20px_-6px_rgba(139,92,246,0.45)] overflow-hidden shrink-0">
          {safeLogoUrl ? (
            <img
              src={safeLogoUrl}
              alt={settings.company_name}
              className="w-full h-full object-contain p-0.5 bg-white rounded-lg"
            />
          ) : (
            <img
              src="/assets/aistudio/profile_picture_1080_6b0d968e.png"
              alt="OLIVERPA"
              className="w-full h-full object-contain"
            />
          )}
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-extrabold text-base tracking-tight text-white">
              {settings.company_name}
            </h1>
            <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 bg-violet-500/20 text-violet-200 border border-violet-400/30 rounded-md font-bold">
              ERP
            </span>
          </div>
          <p className="text-xs font-arabic text-violet-300 font-bold" dir="rtl">
            {settings.arabic_subtitle}
          </p>
        </div>
      </div>

      {/* Center/Right: Oliverpa Social & Contact Links + Controls */}
      <div className="flex items-center gap-2.5">
        <OliverpaSocialLinks variant="navbar" lang={lang} />

        {/* Right Controls Pill Cluster */}
        <div className="flex items-center gap-2 sm:gap-2.5 bg-[#221d38]/75 backdrop-blur-md border border-violet-300/12 rounded-full px-2 py-1.5 shadow-[0_6px_20px_-8px_rgba(0,0,0,0.65)]">
          <PWAInstallButton lang={lang} />

          {/* 5-Language Switcher Dropdown */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setLangMenuOpen((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={langMenuOpen}
              className="px-3 py-1.5 bg-white/[0.05] hover:bg-violet-500/20 border border-violet-300/15 hover:border-violet-400/35 rounded-full text-xs font-bold text-violet-200 flex items-center gap-1.5 transition-all cursor-pointer"
              title={tr(lang, 'Changer de langue', 'تغيير اللغة')}
            >
              <Globe className="w-3.5 h-3.5 text-violet-300" />
              <span>{currentLangOption.flag}</span>
              <span>{currentLangOption.name}</span>
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>

            {langMenuOpen && (
              <div
                role="listbox"
                aria-label={tr(lang, 'Langue', 'اللغة')}
                className={`absolute top-full mt-2 ${
                  isRtl ? 'left-0' : 'right-0'
                } w-48 erp-glass-surface rounded-2xl p-1.5 border border-violet-300/20 shadow-2xl z-50`}
              >
                {LANGUAGE_OPTIONS.map((opt) => {
                  const selected = opt.code === lang;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onSelectLanguage(opt.code);
                        setLangMenuOpen(false);
                      }}
                      className={`w-full px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
                        selected
                          ? 'erp-nav-active bg-[#2c2548] text-white'
                          : 'text-violet-100 hover:bg-white/[0.08]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span>{opt.flag}</span>
                        <span>{opt.nativeName}</span>
                      </span>
                      {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Authenticated User Badge */}
          <div className="flex items-center gap-2 px-3 py-1 bg-white/[0.04] border border-violet-300/10 rounded-full text-xs">
            <div className="w-6 h-6 rounded-full bg-gradient-to-br from-violet-500/35 to-indigo-500/35 border border-violet-300/25 flex items-center justify-center shrink-0">
              {currentProfile.role === 'admin' ? (
                <Shield className="w-3.5 h-3.5 text-violet-300" />
              ) : (
                <UserCheck className="w-3.5 h-3.5 text-emerald-300" />
              )}
            </div>
            <div className={`${isRtl ? 'text-right' : 'text-left'} hidden sm:block`}>
              <span className="font-bold text-violet-50 block text-[11px] leading-tight">
                {currentProfile.display_name}
              </span>
              <span className="text-[10px] text-violet-300/70">
                {currentProfile.role === 'admin'
                  ? tr(lang, 'Administrateur', 'مدير النظام')
                  : tr(lang, 'Opérateur', 'مشغّل')}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-white/[0.04] hover:bg-rose-500/20 text-violet-200/80 hover:text-rose-200 border border-violet-300/12 hover:border-rose-400/35 rounded-full text-xs font-bold transition-all cursor-pointer"
            title={tr(lang, 'Se déconnecter', 'تسجيل الخروج')}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{tr(lang, 'Déconnexion', 'خروج')}</span>
          </button>
        </div>
      </div>
    </header>
  );
};
