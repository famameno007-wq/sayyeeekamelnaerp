import React from 'react';
import {
  Database,
  Scale,
  Cog,
  ReceiptText,
  History,
  Truck,
  ShoppingCart,
  Wallet,
  Users,
  UserCog,
  Settings as SettingsIcon,
} from 'lucide-react';
import { Language, tr, isRtlLang } from '../lib/i18n';
import { UserProfile } from '../types/stock';
import { canAccessModule, ModuleKey } from '../lib/permissions';
import { OliverpaSocialLinks } from './OliverpaSocialLinks';

export type ActiveModule = ModuleKey;

interface SidebarProps {
  activeModule: ActiveModule;
  currentProfile: UserProfile;
  lang: Language;
  queueCount: number;
  alertTanksCount: number;
  onSelectModule: (m: ActiveModule) => void;
}

export const getOrderedSidebarItems = (
  lang: Language,
  queueCount: number,
  alertTanksCount: number
) => [
  {
    id: 'RECEPTIONS' as ActiveModule,
    num: 1,
    label: tr(lang, 'Réception Olives', 'استلام الزيتون'),
    icon: Scale,
  },
  {
    id: 'PRODUCTION' as ActiveModule,
    num: 2,
    label: tr(lang, 'Trituration', 'العصر والطحن'),
    icon: Cog,
    badge: queueCount > 0 ? `${queueCount}` : undefined,
    badgeColor: 'bg-amber-500/20 text-amber-200 border border-amber-400/30 font-bold',
  },
  {
    id: 'BON_VENTE' as ActiveModule,
    num: 3,
    label: tr(lang, 'Bon de vente', 'وصل بيع'),
    icon: ReceiptText,
  },
  {
    id: 'GRIGNONS' as ActiveModule,
    num: 4,
    label: tr(lang, 'Vente Grignons', 'بيع الفيتورة'),
    icon: Truck,
  },
  {
    id: 'PURCHASES' as ActiveModule,
    num: 5,
    label: tr(lang, 'Achats et Fournisseurs', 'المشتريات والمزودين'),
    icon: ShoppingCart,
  },
  {
    id: 'CUVES' as ActiveModule,
    num: 6,
    label: tr(lang, 'Gestion de Stock', 'إدارة المخزون'),
    icon: Database,
    hasAlertDot: alertTanksCount > 0,
  },
  {
    id: 'FINANCES' as ActiveModule,
    num: 7,
    label: tr(lang, 'Caisse & Finance', 'الصندوق والمالية'),
    icon: Wallet,
  },
  {
    id: 'CUSTOMER_HISTORY' as ActiveModule,
    num: 8,
    label: tr(lang, 'Historique Clients', 'سجل الحرفاء'),
    icon: History,
  },
  {
    id: 'CLIENTS' as ActiveModule,
    num: 9,
    label: tr(lang, 'Répertoires Clients', 'دليل الحرفاء'),
    icon: Users,
  },
  {
    id: 'PERSONNEL' as ActiveModule,
    num: 10,
    label: tr(lang, 'Gestion du Personnel', 'إدارة الموظفين والأجور'),
    icon: UserCog,
  },
  {
    id: 'SETTINGS' as ActiveModule,
    num: 11,
    label: tr(lang, 'Paramètres', 'الإعدادات'),
    icon: SettingsIcon,
  },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeModule,
  currentProfile,
  lang,
  queueCount,
  alertTanksCount,
  onSelectModule,
}) => {
  const isRtl = isRtlLang(lang);
  const navItems = getOrderedSidebarItems(lang, queueCount, alertTanksCount).filter(
    (item) =>
      canAccessModule(currentProfile, item.id) ||
      (item.id === 'SETTINGS' && currentProfile?.is_active !== false)
  );

  return (
    <aside
      className={`no-print hidden md:flex w-64 erp-glass-rail ${
        isRtl ? 'border-l' : 'border-r'
      } border-violet-300/10 flex-col shrink-0 min-h-[calc(100vh-65px)]`}
    >
      <div className="p-3.5 space-y-1">
        {navItems.map((item, index) => {
          const Icon = item.icon;
          const isActive = activeModule === item.id;
          const showDividerBeforeSettings = item.id === 'SETTINGS' && index > 0;

          return (
            <React.Fragment key={item.id}>
              {showDividerBeforeSettings && (
                <div className="my-2.5 border-t border-violet-300/10 mx-2" />
              )}
              <button
                type="button"
                onClick={() => onSelectModule(item.id)}
                className={`w-full ${
                  isRtl ? 'text-right' : 'text-left'
                } px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center justify-between transition-all duration-150 cursor-pointer ${
                  isActive
                    ? 'erp-nav-active bg-[#2c2548] text-white font-bold border border-violet-400/25 shadow-[0_8px_20px_-8px_rgba(124,58,237,0.55)]'
                    : 'text-[#a39dc2] hover:text-violet-50 hover:bg-violet-400/[0.07] border border-transparent'
                }`}
              >
                <div className="flex items-center gap-3 truncate">
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      isActive ? 'erp-nav-active-icon text-violet-400' : 'text-[#8780a8]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </div>

                {item.hasAlertDot ? (
                  <span
                    className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)] shrink-0"
                    aria-label={tr(lang, 'Alerte stock', 'تنبيه مخزون')}
                  />
                ) : (
                  item.badge && (
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono ${item.badgeColor}`}>
                      {item.badge}
                    </span>
                  )
                )}
              </button>
            </React.Fragment>
          );
        })}
      </div>

      <div className="mt-auto p-4 border-t border-violet-300/10">
        <OliverpaSocialLinks variant="sidebar" lang={lang} />
        <a
          href="https://nexvision.taplink.bio/"
          target="_blank"
          rel="noopener noreferrer"
          dir="ltr"
          title="NEXVISION"
          className="group flex flex-col items-center gap-2 px-3 py-3 rounded-2xl bg-[#130f21]/85 hover:bg-[#19142b] border border-violet-300/12 hover:border-violet-400/40 transition-all shadow-sm"
        >
          <span className="block text-[9px] font-bold uppercase tracking-[0.22em] text-violet-300/70 group-hover:text-violet-200 transition-colors">
            POWERED BY
          </span>
          <img
            src="/assets/aistudio/Gemini_Generated_Image_u4eitzu4eitzu4ei_bea64e2d.jfif"
            alt="NEXVISION - Next Generation Vision"
            className="w-full max-w-[175px] h-auto rounded-lg object-contain transition-transform duration-200 group-hover:scale-[1.03]"
          />
        </a>
      </div>
    </aside>
  );
};
