import React, { useState, useEffect } from 'react';
import {
  PlusCircle,
  MinusCircle,
  ArrowLeftRight,
  Users,
  Save,
  UserCircle2,
  Clock,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { UserSession, AppSettings } from '../types';
import { Language, tr, getNumberLocaleForLang } from '../lib/i18n';
import { sanitizeSafeUrl } from '../lib/sanitize';

interface HeaderProps {
  currentUser: UserSession;
  onLogout?: () => void;
  onOpenEntree: () => void;
  onOpenSortie: () => void;
  onOpenTransfert: () => void;
  onOpenPropertyTransfer?: () => void;
  onQuickBackup: () => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  settings: AppSettings;
  canCreateStock?: boolean;
  lang?: Language;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  onLogout,
  onOpenEntree,
  onOpenSortie,
  onOpenTransfert,
  onOpenPropertyTransfer,
  onQuickBackup,
  onRefresh,
  isRefreshing = false,
  settings,
  canCreateStock = true,
  lang = 'fr',
}) => {
  const [currentTime, setCurrentTime] = useState<string>('');

  useEffect(() => {
    const numLocale = getNumberLocaleForLang(lang);
    const update = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleDateString(numLocale, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }) +
          ' ' +
          now.toLocaleTimeString(numLocale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [lang]);

  return (
    <header className="no-print bg-[#1a1530]/95 backdrop-blur-xl text-white border-b border-violet-300/12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-4">
        {/* Brand Block */}
        <div className="flex items-center space-x-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500/80 via-indigo-500/80 to-emerald-500/70 p-0.5 shadow-lg flex items-center justify-center overflow-hidden">
            <div className="w-full h-full bg-[#1b1630] rounded-[14px] flex items-center justify-center overflow-hidden">
              {sanitizeSafeUrl(settings.logoUrl) ? (
                <img src={sanitizeSafeUrl(settings.logoUrl) as string} alt={settings.nomEntreprise} className="w-full h-full object-contain p-0.5 bg-white" />
              ) : (
                <img src="/assets/aistudio/profile_picture_1080_6b0d968e.png" alt="OLIVERPA" className="w-full h-full object-contain" />
              )}
            </div>
          </div>
          <div>
            <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
              <h1 className="text-xl font-extrabold tracking-tight text-white flex items-center gap-1.5">
                {settings.nomEntreprise}
              </h1>
              <span className="text-amber-300 text-xs font-bold font-serif px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25">
                {settings.sousTitreArabe}
              </span>
            </div>
            <p className="text-xs text-violet-200/70 font-medium">
              {tr(
                lang,
                'Gestion des Cuves, Stocks Clients & Bons Officiels',
                'إدارة الخزانات، مخزون الحرفاء والوصولات الرسمية'
              )}
            </p>
          </div>
        </div>

        {/* Center: Clock & Status */}
        <div className="hidden lg:flex items-center space-x-4 text-xs text-violet-200">
          <div className="flex items-center gap-2 bg-white/[0.05] px-3 py-1.5 rounded-full border border-violet-300/15">
            <Clock className="w-4 h-4 text-amber-300" />
            <span className="font-mono tabular-nums" dir="ltr">{currentTime}</span>
          </div>
        </div>

        {/* Right: Quick Action Buttons */}
        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-2">
            {canCreateStock && (
              <>
                <button
                  onClick={onOpenEntree}
                  className="inline-flex items-center gap-1.5 bg-emerald-600/90 hover:bg-emerald-500 text-white px-3.5 py-2 rounded-full text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>{tr(lang, "Entrée d'Huile", 'دخول زيت')}</span>
                </button>

                <button
                  onClick={onOpenSortie}
                  className="inline-flex items-center gap-1.5 bg-amber-500/90 hover:bg-amber-400 text-slate-950 px-3.5 py-2 rounded-full text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
                >
                  <MinusCircle className="w-4 h-4" />
                  <span>{tr(lang, "Sortie d'Huile", 'خروج زيت')}</span>
                </button>

                <button
                  onClick={onOpenTransfert}
                  className="inline-flex items-center gap-1.5 bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/30 px-3.5 py-2 rounded-full text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Transfert', 'تحويل')}</span>
                </button>

                {onOpenPropertyTransfer && (
                  <button
                    onClick={onOpenPropertyTransfer}
                    className="inline-flex items-center gap-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/30 px-3.5 py-2 rounded-full text-xs font-bold shadow-sm transition active:scale-95 cursor-pointer"
                    title={tr(lang, 'Transfert de propriété entre clients', 'تحويل ملكية بين الحرفاء')}
                  >
                    <Users className="w-3.5 h-3.5 text-amber-400" />
                    <span>{tr(lang, 'Propriété', 'الملكية')}</span>
                  </button>
                )}
              </>
            )}

            <button
              onClick={onQuickBackup}
              className="inline-flex items-center gap-1 bg-white/[0.06] hover:bg-white/[0.12] text-violet-100 px-2.5 py-2 rounded-full text-xs font-medium border border-violet-300/18 transition active:scale-95 cursor-pointer"
              title={tr(lang, 'Snapshot mémoire', 'نسخة احتياطية سريعة')}
            >
              <Save className="w-3.5 h-3.5 text-violet-200" />
            </button>

            {onRefresh && (
              <button
                onClick={onRefresh}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 erp-pill-cta text-white px-3.5 py-2 rounded-full text-xs font-extrabold shadow-sm transition active:scale-95 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-amber-300' : 'text-white'}`} />
                <span>
                  {isRefreshing
                    ? tr(lang, 'SYNCHRO...', 'جاري التحديث...')
                    : tr(lang, 'ACTUALISER', 'تحديث')}
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 bg-white/[0.05] text-violet-100 border border-violet-300/15 px-3 py-1.5 rounded-full text-xs font-semibold">
            <UserCircle2 className="w-4 h-4 text-violet-300 shrink-0" />
            <span className="hidden sm:inline font-bold truncate max-w-[120px]">{currentUser.nomAffiche}</span>
            <span
              className={`text-[9px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full border ${
                currentUser.role === 'admin'
                  ? 'bg-violet-500/20 text-violet-200 border-violet-400/30'
                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
              }`}
            >
              {currentUser.role === 'admin'
                ? tr(lang, 'Admin', 'مدير')
                : currentUser.role === 'operateur'
                ? tr(lang, 'Opérateur', 'مشغّل')
                : currentUser.role}
            </span>
          </div>

          {onLogout && (
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white/[0.06] hover:bg-rose-500/20 text-violet-200 hover:text-rose-200 border border-violet-300/15 hover:border-rose-400/30 rounded-full text-xs font-bold transition cursor-pointer"
              title={tr(lang, 'Se déconnecter', 'تسجيل الخروج')}
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
