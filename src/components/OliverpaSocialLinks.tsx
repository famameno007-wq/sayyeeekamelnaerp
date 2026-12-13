import React from 'react';
import { Mail } from 'lucide-react';
import { Language, tr } from '../lib/i18n';

export const OLIVERPA_SOCIAL_LINKS = {
  facebook: 'https://www.facebook.com/oliverrpa1',
  instagram: 'https://www.instagram.com/oliverpa.1',
  email: 'contact@oliverpa.pro',
} as const;

interface OliverpaSocialLinksProps {
  variant?: 'navbar' | 'sidebar' | 'login';
  lang?: Language;
}

const FacebookGlyph: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
  </svg>
);

const InstagramGlyph: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
    <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
    <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
  </svg>
);

export const OliverpaSocialLinks: React.FC<OliverpaSocialLinksProps> = ({
  variant = 'sidebar',
  lang = 'fr',
}) => {
  if (variant === 'navbar') {
    return (
      <div
        dir="ltr"
        className="hidden xl:flex items-center gap-1.5 bg-[#221d38]/75 backdrop-blur-md border border-violet-300/12 rounded-full px-2 py-1 shadow-[0_6px_20px_-8px_rgba(0,0,0,0.65)]"
      >
        <a
          href={OLIVERPA_SOCIAL_LINKS.facebook}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Facebook Oliverpa"
          title="Facebook — Oliverpa"
          className="w-7 h-7 rounded-full bg-white/[0.05] hover:bg-violet-500/25 border border-violet-300/15 hover:border-violet-400/45 text-violet-200 hover:text-amber-300 flex items-center justify-center transition-all"
        >
          <FacebookGlyph className="w-3.5 h-3.5" />
        </a>

        <a
          href={OLIVERPA_SOCIAL_LINKS.instagram}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Instagram Oliverpa"
          title="Instagram — @oliverpa.1"
          className="w-7 h-7 rounded-full bg-white/[0.05] hover:bg-violet-500/25 border border-violet-300/15 hover:border-violet-400/45 text-violet-200 hover:text-amber-300 flex items-center justify-center transition-all"
        >
          <InstagramGlyph className="w-3.5 h-3.5" />
        </a>

        <a
          href={`mailto:${OLIVERPA_SOCIAL_LINKS.email}`}
          title={OLIVERPA_SOCIAL_LINKS.email}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-violet-500/25 border border-violet-300/15 hover:border-violet-400/45 text-violet-200 hover:text-amber-200 text-[11px] font-semibold transition-all"
        >
          <Mail className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span className="font-mono">{OLIVERPA_SOCIAL_LINKS.email}</span>
        </a>
      </div>
    );
  }

  return (
    <div
      dir="ltr"
      className={
        variant === 'login'
          ? 'pt-3 border-t border-violet-300/10 flex flex-col items-center gap-2'
          : 'mb-3 px-3 py-2.5 rounded-2xl bg-[#130f21]/85 border border-violet-300/12 flex flex-col items-center gap-2 shadow-sm'
      }
    >
      <div className="flex items-center justify-center gap-2">
        <a
          href={OLIVERPA_SOCIAL_LINKS.facebook}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={tr(lang, 'Facebook Oliverpa', 'صفحة فيسبوك أوليفيربا')}
          title="Facebook — Oliverpa"
          className="w-8 h-8 rounded-full bg-white/[0.05] hover:bg-violet-500/25 border border-violet-300/18 hover:border-violet-400/45 text-violet-200 hover:text-amber-300 flex items-center justify-center transition-all"
        >
          <FacebookGlyph className="w-4 h-4" />
        </a>

        <a
          href={OLIVERPA_SOCIAL_LINKS.instagram}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={tr(lang, 'Instagram Oliverpa', 'حساب إنستغرام أوليفيربا')}
          title="Instagram — @oliverpa.1"
          className="w-8 h-8 rounded-full bg-white/[0.05] hover:bg-violet-500/25 border border-violet-300/18 hover:border-violet-400/45 text-violet-200 hover:text-amber-300 flex items-center justify-center transition-all"
        >
          <InstagramGlyph className="w-4 h-4" />
        </a>
      </div>

      <a
        href={`mailto:${OLIVERPA_SOCIAL_LINKS.email}`}
        title={OLIVERPA_SOCIAL_LINKS.email}
        className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-violet-500/20 border border-violet-300/12 hover:border-violet-400/40 text-violet-100 hover:text-amber-200 text-[11px] font-medium transition-all"
      >
        <Mail className="w-3.5 h-3.5 text-amber-300 shrink-0" />
        <span className="font-mono truncate">{OLIVERPA_SOCIAL_LINKS.email}</span>
      </a>
    </div>
  );
};
