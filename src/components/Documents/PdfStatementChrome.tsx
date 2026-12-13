import React from 'react';
import { AppSettings } from '../../types/stock';
import { Language, tr, isRtlLang, formatDateTimeLocalized } from '../../lib/i18n';
import { sanitizeSafeUrl } from '../../lib/sanitize';

/**
 * Pure inline HEX/RGB monochrome header & footer components for html2pdf.js A4 exports.
 * Zero Tailwind oklch() classes so html2canvas renders razor-sharp Black, White & Grey documents.
 */
function resolveInlineContacts(settings: AppSettings) {
  const json =
    settings.settings_json && typeof settings.settings_json === 'object'
      ? settings.settings_json
      : {};
  const email = (settings.email || (json.email ? String(json.email) : '')).trim();
  const website = (settings.website || (json.website ? String(json.website) : '')).trim();
  const address = (settings.address || '').trim();
  const phone = (settings.phone || '').trim();
  return { address, phone, email, website };
}

export const PdfStatementHeader: React.FC<{
  settings: AppSettings;
  category: string;
  title: string;
  arabicSubtitle?: string;
  generatedAt: string;
  lang: Language;
}> = ({ settings, category, title, arabicSubtitle, generatedAt, lang }) => {
  const isRtl = isRtlLang(lang);
  const safeLogoUrl = sanitizeSafeUrl(settings.logo_url);
  const contact = resolveInlineContacts(settings);

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      lang={lang}
      style={{
        position: 'relative',
        overflow: 'hidden',
        marginBottom: '14px',
        fontFamily: isRtl
          ? "'Noto Sans Arabic', 'Amiri', Arial, sans-serif"
          : "'Plus Jakarta Sans', Arial, sans-serif",
      }}
    >
      {/* Top Branding + Vertical Divider + Contact Details */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '18px',
          paddingBottom: '12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '56px',
              height: '56px',
              backgroundColor: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {safeLogoUrl ? (
              <img
                src={safeLogoUrl}
                alt={settings.company_name}
                referrerPolicy="no-referrer"
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  filter: 'grayscale(100%) contrast(125%)',
                }}
              />
            ) : (
              <svg viewBox="0 0 80 56" style={{ width: '54px', height: '40px' }} fill="none">
                <path d="M8 38 C24 30, 46 21, 70 14" stroke="#18181b" strokeWidth="2.2" strokeLinecap="round" />
                <path d="M22 31 C18 22, 24 14, 33 17 C31 24, 27 29, 22 31 Z" fill="#18181b" />
                <path d="M39 24 C36 14, 44 7, 53 11 C50 18, 45 22, 39 24 Z" fill="#18181b" />
                <path d="M52 20 C56 26, 65 27, 72 21 C65 17, 58 17, 52 20 Z" fill="#18181b" />
                <ellipse cx="32" cy="36" rx="5.5" ry="7.8" transform="rotate(-18 32 36)" fill="#18181b" />
                <ellipse cx="47" cy="30" rx="5" ry="7.2" transform="rotate(14 47 30)" fill="#18181b" />
              </svg>
            )}
          </div>
          <div>
            <div
              style={{
                fontSize: '17px',
                fontWeight: 900,
                color: '#000000',
                textTransform: 'uppercase',
                letterSpacing: '-0.02em',
              }}
            >
              {settings.company_name}
            </div>
            {settings.arabic_subtitle && (
              <div style={{ fontSize: '11px', color: '#52525b', fontWeight: 700, marginTop: '2px' }} dir="rtl">
                {settings.arabic_subtitle}
              </div>
            )}
          </div>
        </div>

        {(contact.address || contact.phone || contact.email || contact.website) && (
          <div
            style={{
              borderLeft: isRtl ? 'none' : '1px solid #d4d4d8',
              borderRight: isRtl ? '1px solid #d4d4d8' : 'none',
              paddingLeft: isRtl ? '0' : '16px',
              paddingRight: isRtl ? '16px' : '0',
              fontSize: '9.5px',
              color: '#3f3f46',
              lineHeight: '1.55',
            }}
          >
            {contact.address && <div>{contact.address}</div>}
            {contact.phone && (
              <div style={{ fontFamily: 'monospace' }} dir="ltr">
                {contact.phone}
              </div>
            )}
            {contact.email && (
              <div style={{ fontFamily: 'monospace' }} dir="ltr">
                {contact.email}
              </div>
            )}
            {contact.website && (
              <div style={{ fontFamily: 'monospace' }} dir="ltr">
                {contact.website}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Document Title Band + Rounded Metadata Card */}
      <div
        style={{
          borderBottom: '1.5px solid #18181b',
          paddingBottom: '10px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          gap: '16px',
        }}
      >
        <div>
          <div
            style={{
              fontSize: '8.5px',
              fontWeight: 800,
              textTransform: 'uppercase',
              letterSpacing: isRtl ? '0' : '0.12em',
              color: '#71717a',
            }}
          >
            {category}
          </div>
          <div
            style={{
              fontSize: '17px',
              fontWeight: 900,
              color: '#000000',
              textTransform: 'uppercase',
              marginTop: '2px',
            }}
          >
            {title}
          </div>
          {lang === 'fr' && arabicSubtitle && (
            <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#52525b' }} dir="rtl">
              {arabicSubtitle}
            </div>
          )}
        </div>

        <div
          style={{
            backgroundColor: '#f4f4f5',
            border: '1px solid #e4e4e7',
            borderRadius: '10px',
            padding: '8px 12px',
            fontSize: '9.5px',
            color: '#27272a',
            fontFamily: isRtl ? "'Noto Sans Arabic', monospace" : 'monospace',
            flexShrink: 0,
          }}
        >
          {tr(lang, 'Généré le :', 'تاريخ الإصدار:')}{' '}
          <strong style={{ color: '#000000' }} dir="ltr">
            {formatDateTimeLocalized(generatedAt, lang)}
          </strong>
        </div>
      </div>
    </div>
  );
};

export const PdfStatementFooter: React.FC<{
  settings: AppSettings;
  partyRoleFr: string;
  partyRoleAr?: string;
  lang: Language;
}> = ({ settings, partyRoleFr, partyRoleAr, lang }) => {
  const isRtl = isRtlLang(lang);
  const contact = resolveInlineContacts(settings);
  const cleanStampName = (settings.company_name || 'ENTREPRISE').toUpperCase().slice(0, 26);

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      lang={lang}
      style={{
        marginTop: '18px',
        paddingTop: '10px',
        fontFamily: isRtl
          ? "'Noto Sans Arabic', 'Amiri', Arial, sans-serif"
          : "'Plus Jakarta Sans', Arial, sans-serif",
      }}
    >
      <div style={{ textAlign: 'center', marginBottom: '10px' }}>
        <div style={{ fontSize: '11px', fontWeight: 700, fontStyle: isRtl ? 'normal' : 'italic', color: '#27272a' }}>
          {tr(lang, 'Merci pour votre confiance', 'شكراً لثقتكم بمعصرتنا')}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          gap: '16px',
          fontSize: '10px',
        }}
      >
        <div
          style={{
            border: '1px solid #e4e4e7',
            backgroundColor: '#f4f4f5',
            borderRadius: '10px',
            padding: '10px 14px',
            width: '44%',
            height: '72px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            textAlign: 'center',
          }}
        >
          <span style={{ fontWeight: 700, color: '#000000' }}>
            {tr(lang, partyRoleFr, partyRoleAr)}
          </span>
          <div style={{ width: '120px', borderBottom: '1px dashed #a1a1aa', margin: '0 auto' }} />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 700, color: '#000000', marginBottom: '26px' }}>
              {isRtl
                ? tr(lang, 'Cachet {company}', 'ختم {company}', { company: settings.company_name })
                : tr(lang, 'La Direction', 'الإدارة')}
            </div>
            <div style={{ width: '110px', borderBottom: '1px dashed #a1a1aa' }} />
          </div>
          <svg viewBox="0 0 120 120" style={{ width: '76px', height: '76px', flexShrink: 0 }}>
            <circle cx="60" cy="60" r="54" fill="none" stroke="#18181b" strokeWidth="1.6" />
            <circle cx="60" cy="60" r="49" fill="none" stroke="#18181b" strokeWidth="0.9" />
            <circle cx="60" cy="60" r="29" fill="none" stroke="#18181b" strokeWidth="0.9" />
            <text x="60" y="24" textAnchor="middle" fill="#18181b" fontSize="6.5" fontWeight="900">
              {cleanStampName.slice(0, 18)}
            </text>
            <path d="M44 66 C53 62, 65 57, 76 53" stroke="#18181b" strokeWidth="1.6" strokeLinecap="round" fill="none" />
            <path d="M51 62 C49 56, 53 51, 59 53 C57 58, 54 61, 51 62 Z" fill="#18181b" />
            <path d="M62 57 C61 51, 66 47, 71 50 C69 55, 65 57, 62 57 Z" fill="#18181b" />
            <ellipse cx="58" cy="67" rx="3.4" ry="4.8" transform="rotate(-14 58 67)" fill="#18181b" />
          </svg>
        </div>
      </div>

      <div
        style={{
          marginTop: '12px',
          padding: '7px 12px',
          backgroundColor: '#f4f4f5',
          borderTop: '2px solid #27272a',
          borderRadius: '0 0 8px 8px',
          display: 'flex',
          justifyContent: 'space-between',
          gap: '8px',
          fontSize: '8.5px',
          color: '#52525b',
          fontFamily: isRtl ? "'Noto Sans Arabic', monospace" : 'monospace',
        }}
      >
        <span style={{ fontWeight: 700, color: '#18181b' }}>
          {tr(lang, 'Document officiel', 'وثيقة رسمية')} · {settings.company_name}
        </span>
        <span dir="ltr">
          {[contact.address, contact.phone, contact.email, contact.website]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
    </div>
  );
};
