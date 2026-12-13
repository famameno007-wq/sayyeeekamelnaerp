import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Language, tr, isRtlLang } from '../lib/i18n';

interface PWAInstallButtonProps {
  lang?: Language;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ lang = 'fr' }) => {
  const { canInstall, isIOS, promptInstall } = usePWAInstall();
  const [showIOSTip, setShowIOSTip] = useState(false);
  const isRtl = isRtlLang(lang);

  if (!canInstall && !isIOS) return null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          if (canInstall) {
            void promptInstall();
          } else {
            setShowIOSTip((v) => !v);
          }
        }}
        className="px-3 py-1.5 erp-pill-cta text-white rounded-full text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer"
        title={tr(lang, "Installer l'application hors-ligne (PWA)", 'تثبيت التطبيق للعمل دون إنترنت')}
      >
        {canInstall ? (
          <Download className="w-3.5 h-3.5" />
        ) : (
          <Smartphone className="w-3.5 h-3.5" />
        )}
        <span className="hidden sm:inline">{tr(lang, 'Installer App', 'تثبيت التطبيق')}</span>
      </button>

      {showIOSTip && isIOS && (
        <div
          className={`absolute ${isRtl ? 'left-0 text-right' : 'right-0 text-left'} mt-2 w-64 erp-glass-surface text-violet-50 rounded-2xl p-3.5 text-[11px] z-50`}
        >
          <div className="flex items-start justify-between gap-2 mb-1">
            <span className="font-bold text-violet-300">
              {tr(lang, 'Installation iOS / Safari', 'التثبيت على iOS / Safari')}
            </span>
            <button
              type="button"
              onClick={() => setShowIOSTip(false)}
              className="text-violet-300/70 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-violet-100/80 leading-relaxed">
            {tr(
              lang,
              "Appuyez sur le bouton Partager puis choisissez « Sur l'écran d'accueil » pour utiliser OLIVERPA hors-ligne.",
              'اضغط على زر مشاركة ثم اختر «إضافة إلى الشاشة الرئيسية» لاستخدام النظام دون إنترنت.'
            )}
          </p>
        </div>
      )}
    </div>
  );
};
