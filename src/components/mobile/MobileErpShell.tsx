import React from 'react';
import {
  Globe,
  LayoutGrid,
  LogOut,
  RefreshCw,
  Shield,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { AppSettings, UserProfile } from '../../types/stock';
import { Language, LANGUAGE_OPTIONS, tr } from '../../lib/i18n';
import { canAccessModule, ModuleKey } from '../../lib/permissions';
import { sanitizeSafeUrl } from '../../lib/sanitize';
import { ActiveModule, getOrderedSidebarItems } from '../Sidebar';
import { PWAInstallButton } from '../PWAInstallButton';
import { OliverpaSocialLinks } from '../OliverpaSocialLinks';
import { ModalPortal } from '../Common/ModalPortal';

interface MobileErpShellProps {
  activeModule: ActiveModule;
  currentProfile: UserProfile;
  settings: AppSettings;
  lang: Language;
  isOnline: boolean;
  browserOnline: boolean;
  pendingOfflineCount: number;
  loadingData: boolean;
  queueCount: number;
  alertTanksCount: number;
  isLauncherOpen: boolean;
  onSetLauncherOpen: (open: boolean) => void;
  onSelectModule: (m: ActiveModule) => void;
  onSelectLanguage: (lang: Language) => void;
  onRefresh: () => void;
  onLogout: () => void;
}

const PRIMARY_PRIORITY: ModuleKey[] = [
  'RECEPTIONS',
  'PRODUCTION',
  'CUVES',
  'BON_VENTE',
  'FINANCES',
  'PURCHASES',
  'GRIGNONS',
  'CLIENTS',
  'CUSTOMER_HISTORY',
  'PERSONNEL',
  'SETTINGS',
];

const getShortTabLabel = (id: ModuleKey, lang: Language): string => {
  switch (id) {
    case 'RECEPTIONS':
      return tr(lang, 'Réception', 'الاستلام');
    case 'PRODUCTION':
      return tr(lang, 'Production', 'العصر');
    case 'BON_VENTE':
      return tr(lang, 'Vente', 'البيع');
    case 'GRIGNONS':
      return tr(lang, 'Grignons', 'الفيتورة');
    case 'PURCHASES':
      return tr(lang, 'Achats', 'المشتريات');
    case 'CUVES':
      return tr(lang, 'Cuves', 'المخزون');
    case 'FINANCES':
      return tr(lang, 'Finances', 'المالية');
    case 'CUSTOMER_HISTORY':
      return tr(lang, 'Historique', 'السجل');
    case 'CLIENTS':
      return tr(lang, 'Clients', 'الحرفاء');
    case 'PERSONNEL':
      return tr(lang, 'Personnel', 'العمال');
    case 'SETTINGS':
      return tr(lang, 'Réglages', 'الإعدادات');
    default:
      return id;
  }
};

export const MobileErpShell: React.FC<MobileErpShellProps> = ({
  activeModule,
  currentProfile,
  settings,
  lang,
  isOnline,
  browserOnline,
  pendingOfflineCount,
  loadingData,
  queueCount,
  alertTanksCount,
  isLauncherOpen,
  onSetLauncherOpen,
  onSelectModule,
  onSelectLanguage,
  onRefresh,
  onLogout,
}) => {
  const safeLogoUrl = sanitizeSafeUrl(settings.logo_url);
  const effectiveOnline = browserOnline && isOnline;

  const accessibleItems = getOrderedSidebarItems(lang, queueCount, alertTanksCount).filter(
    (item) =>
      canAccessModule(currentProfile, item.id) ||
      (item.id === 'SETTINGS' && currentProfile?.is_active !== false)
  );

  const primaryIds: ModuleKey[] = [];
  for (const id of PRIMARY_PRIORITY) {
    if (primaryIds.length >= 4) break;
    if (accessibleItems.some((item) => item.id === id)) {
      primaryIds.push(id);
    }
  }

  const primaryTabs = accessibleItems
    .filter((item) => primaryIds.includes(item.id))
    .sort((a, b) => primaryIds.indexOf(a.id) - primaryIds.indexOf(b.id));

  const currentModuleItem = accessibleItems.find((item) => item.id === activeModule);
  const isAuxiliaryModuleActive = !primaryIds.includes(activeModule);
  const tabColumnsCount = Math.max(2, primaryTabs.length + 1);

  return (
    <>
      {/* 1. Compact Sticky Top App Bar (< md) */}
      <header className="no-print md:hidden sticky top-0 z-30 pt-safe bg-[#171326]/92 backdrop-blur-xl border-b border-violet-300/12 text-violet-50 shadow-[0_8px_24px_-12px_rgba(4,2,12,0.85)]">
        <div className="h-[52px] px-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSetLauncherOpen(true)}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-start cursor-pointer active:opacity-80 transition"
          >
            <div className="w-8 h-8 rounded-xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center text-violet-300 overflow-hidden shrink-0">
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
            <div className="min-w-0">
              <div className="text-[11px] font-extrabold text-white tracking-tight truncate leading-tight">
                {settings.company_name}
              </div>
              <div className="text-[11px] font-bold text-violet-300 truncate leading-tight mt-0.5">
                {currentModuleItem
                  ? `${currentModuleItem.num}. ${currentModuleItem.label}`
                  : tr(lang, 'Menu ERP', 'القائمة')}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            {(!effectiveOnline || pendingOfflineCount > 0) && (
              <button
                type="button"
                onClick={onRefresh}
                className="min-h-[34px] px-2 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                title={
                  !effectiveOnline
                    ? tr(lang, 'Hors ligne', 'وضع دون إنترنت')
                    : tr(lang, '{count} en attente', '{count} في انتظار المزامنة', {
                        count: pendingOfflineCount,
                      })
                }
              >
                <WifiOff className="w-3 h-3 shrink-0" />
                {pendingOfflineCount > 0 && (
                  <span className="font-mono tabular-nums">{pendingOfflineCount}</span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onRefresh}
              disabled={loadingData}
              aria-label={tr(lang, 'Actualiser', 'تحديث البيانات')}
              className="w-11 h-11 rounded-full flex items-center justify-center text-violet-200 hover:text-white hover:bg-white/[0.06] active:scale-95 transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loadingData ? 'animate-spin text-violet-300' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => onSetLauncherOpen(true)}
              aria-label={tr(lang, 'Ouvrir les modules et le compte', 'فتح قائمة الوحدات والحساب')}
              className="w-11 h-11 rounded-full flex items-center justify-center text-violet-100 bg-white/[0.06] border border-violet-300/15 hover:bg-violet-500/20 active:scale-95 transition cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4 text-violet-300" />
            </button>
          </div>
        </div>
      </header>

      {/* 2. Fixed Bottom Thumb-Zone Tab Bar (< md) */}
      <nav
        aria-label={tr(lang, 'Navigation rapide', 'التنقل السريع')}
        className="no-print md:hidden fixed bottom-0 inset-x-0 z-30 pb-safe bg-[#171326]/95 backdrop-blur-xl border-t border-violet-300/15 shadow-[0_-10px_30px_-10px_rgba(4,2,12,0.85)]"
      >
        <div
          className="grid h-[62px] items-center px-1"
          style={{ gridTemplateColumns: `repeat(${tabColumnsCount}, minmax(0, 1fr))` }}
        >
          {primaryTabs.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.id;
            const compactBadge =
              item.id === 'PRODUCTION' && queueCount > 0 ? queueCount : null;
            const hasRedAlertDot = item.id === 'CUVES' && alertTanksCount > 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectModule(item.id);
                  onSetLauncherOpen(false);
                }}
                className={`relative flex flex-col items-center justify-center min-h-[46px] h-full px-1 py-1 transition active:scale-95 cursor-pointer select-none ${
                  isActive ? 'text-white' : 'text-violet-300/65 hover:text-violet-100'
                }`}
              >
                <div
                  className={`relative px-2.5 py-1 rounded-full transition-colors ${
                    isActive
                      ? 'erp-nav-active bg-violet-500/25 border border-violet-400/35 text-violet-100'
                      : 'border border-transparent'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px]" />
                  {hasRedAlertDot && (
                    <span
                      className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-rose-500 border border-[#171326] shadow-[0_0_8px_rgba(244,63,94,0.85)]"
                      aria-label={tr(lang, 'Alerte stock', 'تنبيه مخزون')}
                    />
                  )}
                  {compactBadge !== null && (
                    <span className="absolute -top-1 -right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-mono font-bold tabular-nums flex items-center justify-center border bg-amber-400 text-stone-950 border-[#171326]">
                      {compactBadge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-bold tracking-tight truncate max-w-full mt-0.5 leading-none">
                  {getShortTabLabel(item.id, lang)}
                </span>
              </button>
            );
          })}

          {/* 5th Tab: All Modules & Account Launcher */}
          <button
            type="button"
            onClick={() => onSetLauncherOpen(true)}
            className={`relative flex flex-col items-center justify-center min-h-[46px] h-full px-1 py-1 transition active:scale-95 cursor-pointer select-none ${
              isLauncherOpen || isAuxiliaryModuleActive
                ? 'text-white'
                : 'text-violet-300/65 hover:text-violet-100'
            }`}
          >
            <div
              className={`relative px-2.5 py-1 rounded-full transition-colors ${
                isLauncherOpen || isAuxiliaryModuleActive
                  ? 'erp-nav-active bg-violet-500/25 border border-violet-400/35 text-violet-100'
                  : 'border border-transparent'
              }`}
            >
              <LayoutGrid className="w-[18px] h-[18px]" />
              {isAuxiliaryModuleActive && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-violet-300" />
              )}
            </div>
            <span className="text-[10px] font-bold tracking-tight truncate max-w-full mt-0.5 leading-none">
              {tr(lang, 'Modules', 'القائمة')}
            </span>
          </button>
        </div>
      </nav>

      {/* 3. Animated Bottom-Sheet Module Hub & Account Drawer (< md) */}
      {isLauncherOpen && (
        <ModalPortal>
        <div className="no-print fixed inset-0 z-[60] md:hidden flex items-end justify-center">
          <div
            onClick={() => onSetLauncherOpen(false)}
            className="fixed inset-0 bg-black/75 backdrop-blur-sm erp-fade-enter"
          />

          <div
            role="dialog"
            aria-modal="true"
            aria-label={tr(lang, 'Modules ERP', 'قائمة وحدات المنظومة')}
            className="relative z-10 w-full max-h-[90dvh] rounded-t-3xl erp-glass-surface border-t border-violet-300/20 flex flex-col overflow-hidden erp-sheet-enter pb-[max(1rem,env(safe-area-inset-bottom,0px))] shadow-2xl"
          >
            {/* Subtle Grab Handle */}
            <div className="w-10 h-1 rounded-full bg-violet-200/25 mx-auto mt-2.5 mb-1 shrink-0" />

            {/* Sheet Header: User Profile & Controls */}
            <div className="px-4 py-3 border-b border-violet-300/12 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-violet-500/30 to-indigo-500/25 border border-violet-400/30 flex items-center justify-center shrink-0">
                  {currentProfile.role === 'admin' ? (
                    <Shield className="w-4 h-4 text-violet-200" />
                  ) : (
                    <UserCheck className="w-4 h-4 text-emerald-300" />
                  )}
                </div>
                <div className="min-w-0">
                  <span className="text-sm font-extrabold text-white block truncate leading-tight">
                    {currentProfile.display_name}
                  </span>
                  <span className="text-[11px] text-violet-300/80 block truncate">
                    {currentProfile.role === 'admin'
                      ? tr(lang, 'Administrateur', 'مدير النظام')
                      : tr(lang, 'Opérateur', 'مشغّل')}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <PWAInstallButton lang={lang} />
                <button
                  type="button"
                  onClick={() => onSetLauncherOpen(false)}
                  aria-label={tr(lang, 'Fermer', 'إغلاق')}
                  className="w-10 h-10 rounded-full flex items-center justify-center text-violet-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* 5-Language Quick Selector inside Mobile Sheet */}
            <div className="px-4 py-2.5 border-b border-violet-300/10 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
              <Globe className="w-3.5 h-3.5 text-violet-300 shrink-0" />
              {LANGUAGE_OPTIONS.map((opt) => {
                const selected = opt.code === lang;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => onSelectLanguage(opt.code)}
                    className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 border transition cursor-pointer ${
                      selected
                        ? 'erp-pill-cta text-white border-transparent'
                        : 'bg-white/[0.05] border-violet-300/15 text-violet-200'
                    }`}
                  >
                    <span>{opt.flag}</span>
                    <span>{opt.name}</span>
                  </button>
                );
              })}
            </div>

            {/* Sheet Scrollable Module Grid */}
            <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-violet-300/65 mb-2.5 px-0.5">
                  {tr(lang, 'Modules ERP ({count})', 'وحدات المنظومة ({count})', {
                    count: accessibleItems.length,
                  })}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {accessibleItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeModule === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectModule(item.id);
                          onSetLauncherOpen(false);
                        }}
                        className={`min-h-[58px] p-3 rounded-2xl border flex items-center gap-2.5 text-start transition active:scale-98 cursor-pointer ${
                          isActive
                            ? 'erp-pill-cta text-white border-violet-300/30 shadow-md'
                            : 'bg-white/[0.04] hover:bg-white/[0.08] border-violet-300/12 text-violet-100'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            isActive ? 'bg-white/20 text-white' : 'bg-violet-500/15 text-violet-300'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`text-[10px] font-mono font-bold ${
                                isActive ? 'text-violet-100' : 'text-violet-300/65'
                              }`}
                            >
                              {item.num}.
                            </span>
                            {item.hasAlertDot ? (
                              <span
                                className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.85)] shrink-0"
                                aria-label={tr(lang, 'Alerte stock', 'تنبيه مخزون')}
                              />
                            ) : (
                              item.badge && (
                                <span
                                  className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold whitespace-nowrap ${
                                    isActive
                                      ? 'bg-white/20 text-white'
                                      : 'bg-violet-500/20 text-violet-200 border border-violet-400/25'
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              )
                            )}
                          </div>
                          <span className="text-xs font-bold block truncate mt-0.5">
                            {item.label}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-violet-300/10 space-y-2.5">
                <OliverpaSocialLinks variant="sidebar" lang={lang} />
                <a
                  href="https://nexvision.taplink.bio/"
                  target="_blank"
                  rel="noopener noreferrer"
                  dir="ltr"
                  title="NEXVISION"
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-[#130f21]/85 border border-violet-300/12"
                >
                  <span className="text-[9px] font-bold uppercase tracking-[0.22em] text-violet-300/70">
                    POWERED BY NEXVISION
                  </span>
                  <img
                    src="/assets/aistudio/Gemini_Generated_Image_u4eitzu4eitzu4ei_bea64e2d.jfif"
                    alt="NEXVISION - Next Generation Vision"
                    className="h-7 w-auto rounded object-contain"
                  />
                </a>
              </div>
            </div>

            {/* Sheet Footer: Logout */}
            <div className="px-4 py-3 border-t border-violet-300/12 bg-[#130f21]/85 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onSetLauncherOpen(false);
                  onLogout();
                }}
                className="w-full min-h-[46px] rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 text-xs font-bold flex items-center justify-center gap-2 transition active:scale-98 cursor-pointer"
              >
                <LogOut className="w-4 h-4 text-rose-300" />
                <span>{tr(lang, 'Se déconnecter', 'تسجيل الخروج')}</span>
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </>
  );
};
