import React, { useEffect, useState } from 'react';
import { Lock, Mail, AlertCircle, Loader2, ShieldCheck, Globe } from 'lucide-react';
import { signInWithEmailPassword, isSupabaseConfigured } from '../../lib/supabase';
import { sanitizeSafeUrl } from '../../lib/sanitize';
import { UserProfile } from '../../types/stock';
import { Language, LANGUAGE_OPTIONS, tr, isRtlLang } from '../../lib/i18n';
import { OliverpaSocialLinks } from '../OliverpaSocialLinks';

interface AppLoginScreenProps {
  companyName?: string;
  arabicSubtitle?: string;
  logoUrl?: string | null;
  lang?: Language;
  onSelectLanguage?: (lang: Language) => void;
  onAuthenticated: (profile: UserProfile) => void;
}

export const AppLoginScreen: React.FC<AppLoginScreenProps> = ({
  companyName = 'OLIVERPA',
  arabicSubtitle = 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
  logoUrl,
  lang = 'fr',
  onSelectLanguage,
  onAuthenticated,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockUntilMs, setLockUntilMs] = useState(0);
  const [remainingCooldownSec, setRemainingCooldownSec] = useState(0);
  const isRtl = isRtlLang(lang);
  const safeLogoUrl = sanitizeSafeUrl(logoUrl);

  useEffect(() => {
    if (lockUntilMs <= Date.now()) {
      setRemainingCooldownSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((lockUntilMs - Date.now()) / 1000));
      setRemainingCooldownSec(rem);
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [lockUntilMs]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (lockUntilMs > Date.now()) {
      const waitSec = Math.max(1, Math.ceil((lockUntilMs - Date.now()) / 1000));
      setError(
        tr(
          lang,
          'Trop de tentatives échouées. Veuillez patienter {sec} seconde(s).',
          'محاولات متكررة فاشلة. يرجى الانتظار {sec} ثانية.',
          { sec: waitSec }
        )
      );
      return;
    }
    if (!email.trim() || !password) {
      setError(
        tr(
          lang,
          'Veuillez saisir votre adresse email et votre mot de passe.',
          'يرجى إدخال البريد الإلكتروني وكلمة العبور.'
        )
      );
      return;
    }

    setLoading(true);
    try {
      const profile = await signInWithEmailPassword(email, password);
      setFailedAttempts(0);
      setLockUntilMs(0);
      onAuthenticated(profile);
    } catch (err: any) {
      const nextFailures = failedAttempts + 1;
      setFailedAttempts(nextFailures);
      if (nextFailures >= 5) {
        const cooldownSec = Math.min(60, 15 * Math.pow(2, nextFailures - 5));
        setLockUntilMs(Date.now() + cooldownSec * 1000);
      }
      setError(err?.message || tr(lang, 'Échec de connexion.', 'تعذّر تسجيل الدخول.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-dvh-app pt-safe pb-safe bg-[#120f1d] flex flex-col items-center justify-center p-4 relative overflow-hidden"
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,_rgba(139,92,246,0.22),_transparent_52%),radial-gradient(circle_at_bottom_left,_rgba(56,189,248,0.12),_transparent_55%)] pointer-events-none" />
      <div className="absolute inset-0 erp-dot-grid opacity-45 pointer-events-none" />

      <div className="w-full max-w-md erp-glass-surface rounded-3xl overflow-hidden relative z-10">
        <div className="p-6 sm:p-7 bg-gradient-to-br from-[#231d3a]/90 via-[#1b162e]/90 to-[#161226]/90 border-b border-violet-300/12 text-center relative">
          {onSelectLanguage && (
            <div className="mb-4 flex items-center justify-center flex-wrap gap-1.5">
              <Globe className="w-3.5 h-3.5 text-violet-300 shrink-0" />
              {LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => onSelectLanguage(opt.code)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 border transition-all cursor-pointer ${
                    lang === opt.code
                      ? 'erp-pill-cta text-white border-transparent'
                      : 'bg-white/[0.06] hover:bg-violet-500/20 border-violet-300/15 text-violet-200'
                  }`}
                >
                  <span>{opt.flag}</span>
                  <span>{opt.code.toUpperCase()}</span>
                </button>
              ))}
            </div>
          )}

          <div className="w-16 h-16 mx-auto rounded-2xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center overflow-hidden mb-4 shadow-[0_8px_24px_-8px_rgba(139,92,246,0.5)]">
            {safeLogoUrl ? (
              <img
                src={safeLogoUrl}
                alt={companyName}
                className="w-full h-full object-contain p-1.5 bg-white rounded-xl"
              />
            ) : (
              <img
                src="/assets/aistudio/profile_picture_1080_6b0d968e.png"
                alt="OLIVERPA"
                className="w-full h-full object-contain"
              />
            )}
          </div>
          <h1 className="text-xl font-black text-white tracking-tight">{companyName}</h1>
          <p className="text-sm font-arabic text-violet-300 font-bold mt-1" dir="rtl">
            {arabicSubtitle}
          </p>
          <p className="text-xs text-violet-200/65 mt-2">
            {tr(
              lang,
              'Accès sécurisé · Système ERP & Gestion Cuverie',
              'دخول مؤمّن · منظومة إدارة المعصرة والمخزون'
            )}
          </p>
        </div>

        <div className="p-6 sm:p-7 space-y-5">
          {!isSupabaseConfigured && (
            <div className="p-4 rounded-2xl bg-amber-500/12 border border-amber-400/30 text-amber-100 text-xs space-y-1.5">
              <div className="flex items-center gap-2 font-bold text-amber-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{tr(lang, 'Configuration serveur requise', 'إعداد الاتصال بالخادم مطلوب')}</span>
              </div>
              <p className="leading-relaxed text-amber-100/85">
                {tr(
                  lang,
                  'Définissez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY dans les variables d’environnement avant de vous connecter.',
                  'يرجى ضبط متغيرات البيئة VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY قبل تسجيل الدخول.'
                )}
              </p>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/35 text-rose-100 text-xs font-medium flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-violet-200/90 mb-1.5">
                {tr(lang, 'Adresse Email', 'البريد الإلكتروني')}
              </label>
              <div className="relative">
                <Mail
                  className={`w-4 h-4 text-violet-300/60 absolute ${
                    isRtl ? 'right-3.5' : 'left-3.5'
                  } top-1/2 -translate-y-1/2`}
                />
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nom@oliverpa.tn"
                  className={`w-full min-h-[46px] ${
                    isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'
                  } py-2.5 bg-[#120f1e]/90 border border-violet-300/15 focus:border-violet-400 focus:ring-2 focus:ring-violet-500/25 rounded-xl text-base sm:text-sm text-white placeholder-violet-300/35 outline-none transition`}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-violet-200/90 mb-1.5">
                {tr(lang, 'Mot de passe', 'كلمة العبور')}
              </label>
              <div className="relative">
                <Lock
                  className={`w-4 h-4 text-violet-300/60 absolute ${
                    isRtl ? 'right-3.5' : 'left-3.5'
                  } top-1/2 -translate-y-1/2`}
                />
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`w-full min-h-[46px] ${
                    isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'
                  } py-2.5 bg-[#120f1e]/90 border border-violet-300/15 focus:border-violet-400 focus:ring-2 focus:ring-violet-500/25 rounded-xl text-base sm:text-sm text-white placeholder-violet-300/35 outline-none transition`}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !isSupabaseConfigured || remainingCooldownSec > 0}
              className="w-full min-h-[48px] py-3 rounded-full erp-pill-cta disabled:opacity-50 disabled:cursor-not-allowed text-white font-extrabold text-sm transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{tr(lang, 'Connexion en cours...', 'جاري تسجيل الدخول...')}</span>
                </>
              ) : remainingCooldownSec > 0 ? (
                <>
                  <Lock className="w-4 h-4" />
                  <span>
                    {tr(lang, 'Veuillez patienter ({sec}s)', 'يرجى الانتظار ({sec}ث)', {
                      sec: remainingCooldownSec,
                    })}
                  </span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>{tr(lang, 'Se Connecter à l’ERP', 'الدخول إلى النظام')}</span>
                </>
              )}
            </button>
          </form>

          <a
            href="https://nexvision.taplink.bio/"
            target="_blank"
            rel="noopener noreferrer"
            dir="ltr"
            title="NEXVISION"
            className="group pt-3 border-t border-violet-300/10 flex flex-col items-center justify-center gap-1.5"
          >
            <span className="text-[9px] font-extrabold tracking-[0.22em] text-violet-300/65 group-hover:text-violet-200 uppercase transition-colors">
              POWERED BY
            </span>
            <img
              src="/assets/aistudio/Gemini_Generated_Image_u4eitzu4eitzu4ei_bea64e2d.jfif"
              alt="NEXVISION - Next Generation Vision"
              className="w-40 h-auto rounded-lg object-contain border border-violet-300/15 group-hover:border-violet-400/50 transition-all group-hover:scale-[1.03]"
            />
          </a>

          <OliverpaSocialLinks variant="login" lang={lang} />
        </div>
      </div>
    </div>
  );
};
