import React, { useEffect, useState } from 'react';
import {
  Printer,
  X,
  Download,
  FileCheck,
  FileText,
  Receipt,
  Share2,
  Mail,
  MessageCircle,
  Copy,
  Check,
  Smartphone,
} from 'lucide-react';
import { Movement, Client, Cuve, AppSettings } from '../types';
import {
  Language,
  tr,
  isRtlLang,
  getLocaleForLang,
  getNumberLocaleForLang,
  formatDateLocalized,
  formatDateTimeLocalized,
  formatNumberLocalized,
} from '../lib/i18n';
import { sanitizeSafeUrl } from '../lib/sanitize';
import {
  buildReceiptShareSummary,
  downloadReceiptPDF,
  shareViaWhatsApp,
  shareViaMessenger,
  shareViaEmail,
  shareNatively,
} from '../services/receiptShare';
import { useBackdropClose } from '../lib/useBackdropClose';
import { ModalPortal } from './Common/ModalPortal';

interface ReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  movement: Movement | null;
  clients: Client[];
  cuves: Cuve[];
  settings: AppSettings;
  isDuplicate?: boolean;
  initialFormat?: 'RP80' | 'A4';
  lang?: Language;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  isOpen,
  onClose,
  movement,
  clients,
  cuves,
  settings,
  isDuplicate = false,
  initialFormat = 'RP80',
  lang = 'fr',
}) => {
  const isRtl = isRtlLang(lang);
  const locale = getLocaleForLang(lang);
  const numLocale = getNumberLocaleForLang(lang);
  const [format, setFormat] = useState<'RP80' | 'A4'>(initialFormat);
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [copied, setCopied] = useState(false);
  const backdropProps = useBackdropClose(onClose);

  useEffect(() => {
    if (isOpen) {
      setFormat(initialFormat);
      setShowShareMenu(false);
    }
  }, [isOpen, movement?.id, initialFormat]);

  if (!isOpen || !movement) return null;

  const client = clients.find((c) => c.id === movement.clientId);
  const cuve = cuves.find((c) => c.id === movement.cuveId);
  const safeLogoUrl = sanitizeSafeUrl(settings.logoUrl);

  const typeConfig: Record<string, { label: string; category: string; badge: string }> = {
    ENTREE: {
      category: tr(lang, 'Mouvement de Stock', 'حركة المخزون'),
      label: tr(lang, "BON DE RÉCEPTION D'HUILE D'OLIVE", 'وصل استلام وإيداع زيت زيتون'),
      badge: tr(lang, 'ENTRÉE', 'دخول (+)'),
    },
    SORTIE: {
      category: tr(lang, 'Mouvement de Stock', 'حركة المخزون'),
      label: tr(lang, "BON DE LIVRAISON / SORTIE D'HUILE", 'وصل تسليم / إخراج زيت زيتون'),
      badge: tr(lang, 'SORTIE', 'خروج (-)'),
    },
    TRANSFERT_SORTIE: {
      category: tr(lang, 'Transfert Interne', 'تحويل داخلي'),
      label: tr(lang, 'BON DE TRANSFERT (SORTIE DE PILE)', 'وصل تحويل زيت (إخراج من الصهريج)'),
      badge: tr(lang, 'TRANSFERT', 'تحويل (-)'),
    },
    TRANSFERT_ENTREE: {
      category: tr(lang, 'Transfert Interne', 'تحويل داخلي'),
      label: tr(lang, 'BON DE TRANSFERT (ENTRÉE EN PILE)', 'وصل تحويل زيت (إدخال إلى الصهريج)'),
      badge: tr(lang, 'TRANSFERT', 'تحويل (+)'),
    },
    TRANSFERT_PROPRIETE: {
      category: tr(lang, 'Transfert de Propriété', 'تحويل الملكية'),
      label: tr(lang, 'ATTESTATION DE TRANSFERT DE PROPRIÉTÉ', 'وصل تحويل ملكية زيت الزيتون'),
      badge: tr(lang, 'CESSION', 'تنازل / ملكية'),
    },
    ANNULATION: {
      category: tr(lang, 'Régularisation', 'إشعار محاسبي'),
      label: tr(lang, "AVIS D'ANNULATION / CONTRE-PASSATION", 'إشعار إلغاء / قيد عكسي'),
      badge: tr(lang, 'ANNULÉ', 'ملغى'),
    },
  };

  const currentType = typeConfig[movement.typeMouvement] || {
    category: tr(lang, 'Mouvement de Stock', 'حركة المخزون'),
    label: tr(lang, "BON DE MOUVEMENT D'HUILE", 'وصل حركة زيت'),
    badge: tr(lang, 'MOUVEMENT', 'حركة'),
  };

  const handlePrint = () => {
    window.print();
  };

  const summaryText = buildReceiptShareSummary(movement, client, cuve, settings, lang);
  const pdfFilename = `${movement.numeroBon}_${
    client?.nomComplet ? client.nomComplet.replace(/[^a-zA-Z0-9]/g, '_') : 'Bon'
  }`;

  const handleNativeShare = async () => {
    setIsGeneratingPdf(true);
    try {
      const blob = await downloadReceiptPDF('printable-voucher', pdfFilename);
      await shareNatively(
        summaryText,
        `${movement.numeroBon} - ${settings.nomEntreprise || 'OLIVERPA'}`,
        blob,
        `${pdfFilename}.pdf`
      );
    } finally {
      setIsGeneratingPdf(false);
      setShowShareMenu(false);
    }
  };

  const handleDownloadPDF = async () => {
    setIsGeneratingPdf(true);
    try {
      await downloadReceiptPDF('printable-voucher', pdfFilename);
    } finally {
      setIsGeneratingPdf(false);
      setShowShareMenu(false);
    }
  };

  const handleWhatsApp = () => {
    shareViaWhatsApp(summaryText, client?.telephone);
    setShowShareMenu(false);
  };

  const handleMessenger = () => {
    shareViaMessenger(summaryText);
    setShowShareMenu(false);
  };

  const handleEmail = () => {
    shareViaEmail(movement, summaryText, undefined, lang);
    setShowShareMenu(false);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(summaryText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const formattedDate = formatDateLocalized(movement.dateMouvement, lang);
  const formattedTime = new Date(movement.dateMouvement).toLocaleTimeString(numLocale, {
    hour: '2-digit',
    minute: '2-digit',
  });

  const hasNativeShare = typeof navigator !== 'undefined' && Boolean(navigator.share);

  const modalNode = (
    <div
      id="receipt-portal-root"
      dir={isRtl ? 'rtl' : 'ltr'}
      lang={lang}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <style>{`
        @media print {
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            width: ${format === 'RP80' ? '80mm' : 'auto'} !important;
            height: auto !important;
            min-height: 0 !important;
            background: #ffffff !important;
            color: #000000 !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #root {
            display: none !important;
          }
          .no-print {
            display: none !important;
          }
          #receipt-portal-root,
          #receipt-modal-card,
          #receipt-preview-scroll {
            position: static !important;
            display: block !important;
            width: auto !important;
            max-width: none !important;
            max-height: none !important;
            height: auto !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            overflow: visible !important;
            background: #ffffff !important;
          }
          #printable-voucher {
            padding: ${format === 'RP80' ? '2mm 2mm' : '0'} !important;
            margin: ${format === 'RP80' ? '0 auto' : '0'} !important;
            width: ${format === 'RP80' ? '74mm' : '100%'} !important;
            min-width: 0 !important;
            max-width: ${format === 'RP80' ? '74mm' : 'none'} !important;
            border: none !important;
            box-shadow: none !important;
            overflow: visible !important;
            background: #ffffff !important;
            color: #000000 !important;
          }
          #printable-voucher img {
            filter: grayscale(100%) contrast(120%);
          }
          @page {
            size: ${format === 'RP80' ? '80mm auto' : 'A4 portrait'};
            margin: ${format === 'RP80' ? '2mm 3mm' : '12mm 13mm'};
          }
        }
      `}</style>

      <div
        id="receipt-modal-card"
        className={`erp-glass-surface rounded-t-3xl sm:rounded-3xl w-full shadow-2xl flex flex-col max-h-[94dvh] overflow-hidden erp-sheet-enter ${
          format === 'RP80' ? 'max-w-md' : 'max-w-3xl'
        }`}
      >
        <div className="no-print sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 bg-[#1c1730]/95">
          <div className="w-10 h-1 rounded-full bg-violet-300/35" />
        </div>
        {/* Barre d'outils (Non imprimée) */}
        <div className="no-print bg-[#1c1730]/95 text-white px-3.5 sm:px-5 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 border-b border-violet-300/12 relative shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileCheck className="w-4 h-4 text-violet-300 shrink-0" />
            <span className="text-xs font-bold tracking-wide truncate">
              {format === 'RP80'
                ? tr(lang, 'Ticket Thermique 80 mm', 'تذكرة حرارية 80 مم')
                : tr(lang, 'Aperçu du Bon Officiel', 'معاينة الوصل الرسمي')}{' '}
              &bull;{' '}
              <span className="font-mono text-violet-200" dir="ltr">
                {movement.numeroBon}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            <div className="bg-[#120f1e]/90 p-0.5 rounded-full border border-violet-300/18 flex items-center">
              <button
                type="button"
                onClick={() => setFormat('RP80')}
                className={`px-2.5 sm:px-3 py-1.5 sm:py-1 min-h-[34px] sm:min-h-0 rounded-full text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                  format === 'RP80'
                    ? 'erp-pill-cta text-white shadow-xs'
                    : 'text-violet-200/75 hover:text-white'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
              </button>

              <button
                type="button"
                onClick={() => setFormat('A4')}
                className={`px-2.5 sm:px-3 py-1.5 sm:py-1 min-h-[34px] sm:min-h-0 rounded-full text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                  format === 'A4'
                    ? 'erp-pill-cta text-white shadow-xs'
                    : 'text-violet-200/75 hover:text-white'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>A4</span>
              </button>
            </div>
            <button
              type="button"
              onClick={handleWhatsApp}
              className="sm:hidden inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-bold shadow transition cursor-pointer active:scale-95"
              title={tr(lang, 'Envoyer sur WhatsApp', 'إرسال عبر واتساب')}
            >
              <span>{tr(lang, 'WhatsApp', 'واتساب')}</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowShareMenu(!showShareMenu)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] sm:min-h-0 bg-white/[0.08] hover:bg-white/[0.15] border border-violet-300/20 text-violet-100 rounded-full text-xs font-bold shadow transition cursor-pointer active:scale-95"
                title={tr(lang, 'Partager ce bon via WhatsApp, Messenger, Email ou Menu Natif', 'مشاركة هذا الوصل عبر واتساب أو البريد أو PDF')}
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{tr(lang, 'Partager', 'مشاركة')}</span>
              </button>

              {showShareMenu && (
                <div
                  className={`absolute ${
                    isRtl ? 'left-0' : 'right-0'
                  } top-full mt-2 w-64 max-w-[calc(100vw-1.5rem)] bg-[#1c1730]/98 backdrop-blur-xl rounded-2xl shadow-2xl border border-violet-300/20 py-1.5 z-50 text-xs text-violet-100`}
                >
                  <div className="px-3 py-1.5 border-b border-violet-300/12 text-[10px] font-bold uppercase tracking-wider text-violet-300/70">
                    {tr(lang, 'Partager le bon officiel', 'مشاركة الوصل الرسمي')}
                  </div>

                  {hasNativeShare && (
                    <button
                      type="button"
                      onClick={handleNativeShare}
                      disabled={isGeneratingPdf}
                      className={`w-full ${
                        isRtl ? 'text-right' : 'text-left'
                      } px-3.5 py-2 hover:bg-violet-400/[0.10] flex items-center gap-2.5 transition cursor-pointer`}
                    >
                      <Smartphone className="w-4 h-4 text-emerald-400" />
                      <div>
                        <div className="font-bold text-white">
                          {tr(lang, 'Menu Natif Smartphone', 'قائمة المشاركة بالهاتف')}
                        </div>
                        <div className="text-[10px] text-violet-300/65">
                          {tr(lang, 'WhatsApp, AirDrop, Messages...', 'واتساب، الرسائل، مشاركة سريعة...')}
                        </div>
                      </div>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleWhatsApp}
                    className={`w-full ${
                      isRtl ? 'text-right' : 'text-left'
                    } px-3.5 py-2 hover:bg-violet-400/[0.10] flex items-center gap-2.5 transition cursor-pointer`}
                  >
                    <div className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0">
                      <span className="text-[10px] font-bold">W</span>
                    </div>
                    <div>
                      <div className="font-bold text-white">{tr(lang, 'WhatsApp', 'واتساب')}</div>
                      <div className="text-[10px] text-violet-300/65">
                        {client?.telephone
                          ? `${tr(lang, 'Vers', 'إلى')} ${client.telephone}`
                          : tr(lang, 'Ouvrir WhatsApp', 'فتح واتساب')}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={handleMessenger}
                    className={`w-full ${
                      isRtl ? 'text-right' : 'text-left'
                    } px-3.5 py-2 hover:bg-violet-400/[0.10] flex items-center gap-2.5 transition cursor-pointer`}
                  >
                    <div className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
                      <MessageCircle className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <div className="font-bold text-white">Facebook Messenger</div>
                      <div className="text-[10px] text-violet-300/65">
                        {tr(lang, 'Envoyer au client', 'إرسال إلى الحريف')}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={handleEmail}
                    className={`w-full ${
                      isRtl ? 'text-right' : 'text-left'
                    } px-3.5 py-2 hover:bg-violet-400/[0.10] flex items-center gap-2.5 transition cursor-pointer`}
                  >
                    <Mail className="w-4 h-4 text-amber-300" />
                    <div>
                      <div className="font-bold text-white">
                        {tr(lang, 'Email', 'البريد الإلكتروني')}
                      </div>
                      <div className="text-[10px] text-violet-300/65">
                        {tr(lang, 'Ouvrir client de messagerie', 'فتح تطبيق البريد')}
                      </div>
                    </div>
                  </button>

                  <div className="border-t border-violet-300/12 my-1"></div>

                  <button
                    type="button"
                    onClick={handleDownloadPDF}
                    disabled={isGeneratingPdf}
                    className={`w-full ${
                      isRtl ? 'text-right' : 'text-left'
                    } px-3.5 py-2 hover:bg-violet-400/[0.10] flex items-center gap-2.5 transition cursor-pointer`}
                  >
                    <Download
                      className={`w-4 h-4 text-emerald-400 ${
                        isGeneratingPdf ? 'animate-bounce' : ''
                      }`}
                    />
                    <div>
                      <div className="font-bold text-white">
                        {isGeneratingPdf
                          ? tr(lang, 'Génération PDF...', 'جاري إنشاء PDF...')
                          : tr(lang, 'Télécharger en PDF A4', 'تحميل بصيغة PDF A4')}
                      </div>
                      <div className="text-[10px] text-violet-300/65">
                        {tr(lang, 'Format certifié pour impression', 'نسخة معتمدة للطباعة')}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopy}
                    className={`w-full ${
                      isRtl ? 'text-right' : 'text-left'
                    } px-3.5 py-2 hover:bg-violet-400/[0.10] flex items-center gap-2.5 transition cursor-pointer`}
                  >
                    {copied ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4 text-violet-300" />
                    )}
                    <div>
                      <div className="font-bold text-white">
                        {copied
                          ? tr(lang, 'Texte Copié !', 'تم نسخ النص!')
                          : tr(lang, 'Copier le Texte du Bon', 'نسخ نص الوصل')}
                      </div>
                      <div className="text-[10px] text-violet-300/65">
                        {tr(lang, 'Détails et récapitulatif complet', 'التفاصيل والملخص الكامل')}
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] sm:min-h-0 erp-pill-cta text-white rounded-full text-xs font-bold shadow transition cursor-pointer active:scale-95"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {format === 'RP80'
                  ? tr(lang, 'Imprimer Ticket', 'طباعة التذكرة')
                  : tr(lang, 'Imprimer (A4)', 'طباعة (A4)')}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className={`text-violet-300 hover:text-white hover:bg-white/[0.08] p-2 rounded-full cursor-pointer transition ${
                isRtl ? 'mr-0.5 sm:mr-1' : 'ml-0.5 sm:ml-1'
              }`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Corps Imprimable — Pure HEX/RGB Monochrome Design */}
        <div
          id="receipt-preview-scroll"
          className={`flex-1 overflow-auto bg-[#0f0c1a]/90 p-2.5 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-5 ${
            format === 'RP80' ? 'flex justify-center items-start' : ''
          }`}
        >
        {format === 'RP80' ? (
          <div
            id="printable-voucher"
            dir={isRtl ? 'rtl' : 'ltr'}
            lang={lang}
            style={{
              backgroundColor: '#ffffff',
              color: '#000000',
              width: '100%',
              maxWidth: '315px',
              padding: '14px',
              border: '1px solid #a1a1aa',
              fontFamily: isRtl
                ? "'Noto Sans Arabic', 'Amiri', Arial, sans-serif"
                : "'Plus Jakarta Sans', Arial, sans-serif",
              fontSize: '12px',
              lineHeight: '1.45',
            }}
          >
            {(isDuplicate || movement.estAnnule) && (
              <div
                style={{
                  textAlign: 'center',
                  marginBottom: '8px',
                  border: '1.5px dashed #000000',
                  backgroundColor: '#f4f4f5',
                  color: '#000000',
                  padding: '3px 8px',
                  fontWeight: 800,
                  fontSize: '10px',
                  textTransform: 'uppercase',
                }}
              >
                {movement.estAnnule
                  ? tr(lang, 'ANNULÉ / CONTRE-PASSÉ', 'ملغى / قيد عكسي')
                  : tr(lang, 'DUPLICATA DE RÉIMPRESSION', 'نسخة مطابقة لإعادة الطباعة')}
              </div>
            )}

            <div style={{ textAlign: 'center', marginBottom: '6px' }}>
              <div
                style={{
                  fontSize: '16px',
                  fontWeight: 900,
                  letterSpacing: '-0.02em',
                  textTransform: 'uppercase',
                  color: '#000000',
                  lineHeight: '1.25',
                }}
              >
                {settings.nomEntreprise}
              </div>
              {settings.sousTitreArabe && (
                <div
                  style={{ fontSize: '11.5px', fontWeight: 700, color: '#000000', marginTop: '2px' }}
                  dir="rtl"
                >
                  {settings.sousTitreArabe}
                </div>
              )}
              {(settings.contactTelephone || settings.adresse) && (
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#000000', marginTop: '2px' }}>
                  {[settings.contactTelephone, settings.adresse].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>

            <div style={{ borderTop: '1.5px dashed #000000', margin: '8px 0' }} />

            <div style={{ textAlign: 'center', marginBottom: '6px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 900, textTransform: 'uppercase', color: '#000000' }}>
                {currentType.label}
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  marginTop: '6px',
                  gap: '8px',
                }}
              >
                <span dir="ltr" style={{ fontFamily: 'monospace', fontWeight: 900 }}>
                  {movement.numeroBon}
                </span>
                <span dir="ltr" style={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                  {formattedDate} · {formattedTime}
                </span>
              </div>
              <div style={{ marginTop: '6px' }}>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '2px 10px',
                    border: '1.5px solid #000000',
                    fontSize: '10.5px',
                    fontWeight: 900,
                    textTransform: 'uppercase',
                  }}
                >
                  {currentType.badge}
                </span>
              </div>
            </div>

            <div style={{ borderTop: '1.5px dashed #000000', margin: '8px 0' }} />

            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '11.5px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontWeight: 600 }}>{tr(lang, 'Client :', 'الحريف :')}</span>
                <span style={{ fontWeight: 900, textAlign: isRtl ? 'left' : 'right' }}>
                  {client?.nomComplet || tr(lang, 'Client Inconnu', 'حريف غير معروف')}
                </span>
              </div>
              {client?.codeClient && (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                  <span style={{ fontWeight: 600 }}>{tr(lang, 'Code :', 'الرمز :')}</span>
                  <span dir="ltr" style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                    {client.codeClient}
                  </span>
                </div>
              )}
              {client?.telephone && (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                  <span style={{ fontWeight: 600 }}>{tr(lang, 'Tél. :', 'الهاتف :')}</span>
                  <span dir="ltr" style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                    {client.telephone}
                  </span>
                </div>
              )}
              {movement.typeMouvement === 'TRANSFERT_PROPRIETE' &&
                movement.sourceClientNom &&
                movement.destClientNom && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                      <span style={{ fontWeight: 600 }}>{tr(lang, 'Cédant :', 'المتنازل :')}</span>
                      <span style={{ fontWeight: 800 }}>{movement.sourceClientNom}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                      <span style={{ fontWeight: 600 }}>{tr(lang, 'Acquéreur :', 'المستفيد :')}</span>
                      <span style={{ fontWeight: 800 }}>{movement.destClientNom}</span>
                    </div>
                  </>
                )}
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontWeight: 600 }}>{tr(lang, 'Pile / Cuve :', 'الصهريج :')}</span>
                <span style={{ fontWeight: 900, textAlign: isRtl ? 'left' : 'right' }}>
                  {movement.sourceCuveNom &&
                  movement.destCuveNom &&
                  movement.sourceCuveId !== movement.destCuveId
                    ? `${movement.sourceCuveNom} → ${movement.destCuveNom}`
                    : `${cuve?.numero || ''} · ${cuve?.nom || ''}`}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontWeight: 600 }}>{tr(lang, 'Opérateur :', 'المشغّل :')}</span>
                <span style={{ fontWeight: 700 }}>{movement.utilisateur}</span>
              </div>
            </div>

            <div
              style={{
                borderTop: '2px solid #000000',
                borderBottom: '2px solid #000000',
                padding: '7px 0',
                margin: '10px 0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
              }}
            >
              <span style={{ fontSize: '12.5px', fontWeight: 900, textTransform: 'uppercase' }}>
                {tr(lang, 'QUANTITÉ HUILE :', 'كمية الزيت :')}
              </span>
              <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: '17px', fontWeight: 900 }}>
                {formatNumberLocalized(movement.quantite, lang, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 2,
                })}{' '}
                {tr(lang, 'L', 'لتر')}
              </span>
            </div>

            {(movement.observations || movement.motif) && (
              <div style={{ fontSize: '11px', marginBottom: '8px', color: '#18181b' }}>
                <strong>{tr(lang, 'Note :', 'ملاحظة :')}</strong>{' '}
                {movement.observations || movement.motif}
              </div>
            )}

            {movement.estAnnule && (
              <div
                style={{
                  border: '1.5px solid #000000',
                  padding: '6px 8px',
                  fontSize: '10.5px',
                  marginBottom: '8px',
                }}
              >
                <strong>{tr(lang, "Motif d'annulation :", 'سبب الإلغاء :')}</strong>{' '}
                {movement.motifAnnulation}
              </div>
            )}

            <div style={{ borderTop: '1.5px dashed #000000', margin: '8px 0' }} />

            <div style={{ textAlign: 'center', fontSize: '10px', fontWeight: 700, color: '#27272a' }}>
              {tr(lang, 'Document officiel', 'وثيقة رسمية')} · {settings.nomEntreprise}
            </div>
          </div>
        ) : (
        <div
          id="printable-voucher"
          dir={isRtl ? 'rtl' : 'ltr'}
          lang={lang}
          style={{
            backgroundColor: '#ffffff',
            color: '#000000',
            padding: '24px 24px',
            minWidth: '560px',
            fontFamily: isRtl
              ? "'Noto Sans Arabic', 'Amiri', Arial, sans-serif"
              : "'Plus Jakarta Sans', Arial, sans-serif",
            fontSize: '12px',
            lineHeight: '1.45',
            position: 'relative',
          }}
        >
          {(isDuplicate || movement.estAnnule) && (
            <div
              style={{
                display: 'inline-block',
                marginBottom: '12px',
                border: '1.5px dashed #000000',
                backgroundColor: '#f4f4f5',
                color: '#000000',
                padding: '4px 10px',
                fontWeight: 800,
                fontSize: '10px',
                letterSpacing: isRtl ? '0' : '0.1em',
                textTransform: 'uppercase',
              }}
            >
              {movement.estAnnule
                ? tr(lang, 'ANNULÉ / CONTRE-PASSÉ', 'ملغى / قيد عكسي')
                : tr(lang, 'DUPLICATA DE RÉIMPRESSION', 'نسخة مطابقة لإعادة الطباعة')}
            </div>
          )}

          {/* En-tête unifié avec Logo et Identité Entreprise */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '16px',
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
                <img
                  src={safeLogoUrl || '/assets/aistudio/profile_picture_1080_6b0d968e.png'}
                  alt={settings.nomEntreprise || 'OLIVERPA'}
                  referrerPolicy="no-referrer"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    filter: 'grayscale(100%) contrast(125%)',
                  }}
                />
              </div>
              <div>
                <div
                  style={{
                    fontSize: '18px',
                    fontWeight: 900,
                    letterSpacing: '-0.02em',
                    color: '#000000',
                    textTransform: 'uppercase',
                  }}
                >
                  {settings.nomEntreprise}
                </div>
                {settings.sousTitreArabe && (
                  <div
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: '#52525b',
                      marginTop: '2px',
                    }}
                    dir="rtl"
                  >
                    {settings.sousTitreArabe}
                  </div>
                )}
              </div>
            </div>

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
              {settings.adresse && <div>{settings.adresse}</div>}
              {settings.contactTelephone && (
                <div style={{ fontFamily: 'monospace' }} dir="ltr">
                  {settings.contactTelephone}
                </div>
              )}
              {settings.email && (
                <div style={{ fontFamily: 'monospace' }} dir="ltr">
                  {settings.email}
                </div>
              )}
              {settings.website && (
                <div style={{ fontFamily: 'monospace' }} dir="ltr">
                  {settings.website}
                </div>
              )}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: '16px',
              borderBottom: '1.5px solid #18181b',
              paddingBottom: '12px',
              marginBottom: '16px',
            }}
          >
            <div>
              <div
                style={{
                  fontSize: '9px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: isRtl ? '0' : '0.12em',
                  color: '#71717a',
                }}
              >
                {currentType.category}
              </div>
              <div
                style={{
                  fontSize: '20px',
                  fontWeight: 900,
                  color: '#000000',
                  textTransform: 'uppercase',
                  marginTop: '2px',
                  lineHeight: '1.1',
                }}
              >
                {currentType.label}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                <span
                  dir="ltr"
                  style={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontWeight: 800,
                    fontSize: '11.5px',
                    color: '#27272a',
                  }}
                >
                  N° {movement.numeroBon}
                </span>
                <span
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 900,
                    border: '1px solid #27272a',
                    borderRadius: '4px',
                    backgroundColor: '#ffffff',
                    padding: '1px 7px',
                    textTransform: 'uppercase',
                    letterSpacing: isRtl ? '0' : '0.06em',
                    color: '#000000',
                  }}
                >
                  {currentType.badge}
                </span>
              </div>
            </div>

            <div
              style={{
                backgroundColor: '#f4f4f5',
                border: '1px solid #e4e4e7',
                borderRadius: '10px',
                padding: '9px 14px',
                fontSize: '10.5px',
                color: '#27272a',
                flexShrink: 0,
              }}
            >
              {tr(lang, "Date d'émission :", 'التاريخ:')}{' '}
              <strong style={{ color: '#000000' }} dir="ltr">{formattedDate}</strong> ·{' '}
              <strong style={{ color: '#000000' }} dir="ltr">{formattedTime}</strong>
            </div>
          </div>

          {/* Grille Informations Client et Cuve */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '12px',
              marginBottom: '18px',
            }}
          >
            <div
              style={{
                backgroundColor: '#fafafa',
                padding: '12px',
                border: '1px solid #d4d4d8',
              }}
            >
              <div
                style={{
                  fontSize: '9.5px',
                  textTransform: 'uppercase',
                  fontWeight: 800,
                  color: '#71717a',
                  letterSpacing: isRtl ? '0' : '0.08em',
                  borderBottom: '1px solid #e4e4e7',
                  paddingBottom: '4px',
                  marginBottom: '8px',
                }}
              >
                {tr(lang, 'Identité du Client / Déposant', 'هوية الحريف / المودع')}
              </div>
              <div style={{ fontSize: '11.5px', lineHeight: '1.6' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#52525b' }}>
                    {tr(lang, 'Code Client :', 'رمز الحريف:')}
                  </span>
                  <span dir="ltr" style={{ fontFamily: 'monospace', fontWeight: 700, color: '#000000' }}>
                    {client?.codeClient || 'CLI-000'}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#52525b' }}>
                    {tr(lang, 'Nom / Raison :', 'الاسم / الصفة:')}
                  </span>
                  <span style={{ fontWeight: 800, color: '#000000' }}>
                    {client?.nomComplet || tr(lang, 'Client Inconnu', 'حريف غير معروف')}
                  </span>
                </div>
                {client?.telephone && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#52525b' }}>{tr(lang, 'Téléphone :', 'الهاتف:')}</span>
                    <span dir="ltr" style={{ fontFamily: 'monospace', fontWeight: 600, color: '#000000' }}>
                      {client.telephone}
                    </span>
                  </div>
                )}
                {movement.typeMouvement === 'TRANSFERT_PROPRIETE' && movement.sourceClientNom && movement.destClientNom && (
                  <div style={{ marginTop: '4px', paddingTop: '4px', borderTop: '1px dashed #d4d4d8', fontSize: '10.5px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#52525b' }}>{tr(lang, 'Cédant :', 'المتنازل:')}</span>
                      <span style={{ fontWeight: 700, color: '#000000' }}>{movement.sourceClientNom}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#52525b' }}>{tr(lang, 'Acquéreur :', 'المستفيد:')}</span>
                      <span style={{ fontWeight: 700, color: '#000000' }}>{movement.destClientNom}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div
              style={{
                backgroundColor: '#fafafa',
                padding: '12px',
                border: '1px solid #d4d4d8',
              }}
            >
              <div
                style={{
                  fontSize: '9.5px',
                  textTransform: 'uppercase',
                  fontWeight: 800,
                  color: '#71717a',
                  letterSpacing: isRtl ? '0' : '0.08em',
                  borderBottom: '1px solid #e4e4e7',
                  paddingBottom: '4px',
                  marginBottom: '8px',
                }}
              >
                {tr(lang, 'Emplacement de Stockage', 'موقع التخزين')}
              </div>
              <div style={{ fontSize: '11.5px', lineHeight: '1.6' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#52525b' }}>
                    {tr(lang, 'N° Pile / Cuve :', 'رقم الصهريج:')}
                  </span>
                  <span dir="ltr" style={{ fontFamily: 'monospace', fontWeight: 700, color: '#000000' }}>
                    {cuve?.numero || 'P-00'}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#52525b' }}>{tr(lang, 'Désignation :', 'التسمية:')}</span>
                  <span style={{ fontWeight: 800, color: '#000000' }}>
                    {cuve?.nom || tr(lang, 'Cuve Inox', 'صهريج ستانلس')}
                  </span>
                </div>
                {movement.sourceCuveNom && movement.destCuveNom && movement.sourceCuveId !== movement.destCuveId && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px', fontSize: '10.5px' }}>
                    <span style={{ color: '#52525b' }}>{tr(lang, 'Trajet Cuves :', 'المسار:')}</span>
                    <span style={{ fontWeight: 700, color: '#000000' }}>
                      {movement.sourceCuveNom} &rarr; {movement.destCuveNom}
                    </span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#52525b' }}>{tr(lang, 'Opérateur :', 'المشغّل:')}</span>
                  <span style={{ fontWeight: 600, color: '#000000' }}>{movement.utilisateur}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Tableau Quantité Officielle */}
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              border: '1px solid #d4d4d8',
              fontSize: '11.5px',
              marginBottom: '16px',
              textAlign: isRtl ? 'right' : 'left',
            }}
          >
            <thead>
              <tr style={{ backgroundColor: '#27272a', color: '#ffffff' }}>
                <th style={{ padding: '9px 12px', border: '1px solid #3f3f46', fontWeight: 700, fontSize: '10px', textTransform: 'uppercase' }}>
                  {tr(lang, 'Désignation', 'البيان')}
                </th>
                <th style={{ padding: '9px 12px', border: '1px solid #3f3f46', fontWeight: 700, fontSize: '10px', textTransform: 'uppercase' }}>
                  {tr(lang, 'Pile Assignée', 'الصهريج المخصّص')}
                </th>
                <th
                  style={{
                    padding: '9px 12px',
                    border: '1px solid #3f3f46',
                    fontWeight: 700,
                    fontSize: '10px',
                    textTransform: 'uppercase',
                    textAlign: isRtl ? 'left' : 'right',
                  }}
                >
                  {tr(lang, 'Quantité Officielle', 'الكمية الرسمية')}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={{ padding: '12px', border: '1px solid #d4d4d8' }}>
                  <strong style={{ color: '#000000', fontSize: '12px' }}>
                    {tr(lang, "Huile d'olive extra-vierge", 'زيت زيتون بكر ممتاز')}
                  </strong>
                  <div style={{ fontSize: '10.5px', color: '#52525b', marginTop: '3px' }}>
                    {movement.observations ||
                      movement.motif ||
                      tr(lang, 'Conforme aux normes de pesée et de cuverie', 'مطابق لمعايير الوزن والتخزين')}
                  </div>
                </td>
                <td style={{ padding: '12px', border: '1px solid #d4d4d8', fontWeight: 600, color: '#000000' }}>
                  {movement.sourceCuveNom && movement.destCuveNom && movement.sourceCuveId !== movement.destCuveId
                    ? `${movement.sourceCuveNom} → ${movement.destCuveNom}`
                    : `${cuve?.numero || ''} • ${cuve?.nom || ''}`}
                </td>
                <td
                  style={{
                    padding: '12px',
                    border: '1px solid #d4d4d8',
                    textAlign: isRtl ? 'left' : 'right',
                    fontFamily: 'monospace',
                  }}
                >
                  <span style={{ fontSize: '18px', fontWeight: 900, color: '#000000' }} dir="ltr">
                    {formatNumberLocalized(movement.quantite, lang, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      color: '#000000',
                      marginLeft: isRtl ? '0' : '5px',
                      marginRight: isRtl ? '5px' : '0',
                    }}
                  >
                    {tr(lang, 'Litres (L)', 'لتر (L)')}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>

          {movement.estAnnule && (
            <div
              style={{
                padding: '10px 12px',
                backgroundColor: '#f4f4f5',
                border: '1.5px solid #000000',
                fontSize: '11px',
                color: '#000000',
                marginBottom: '16px',
              }}
            >
              <strong>{tr(lang, "Motif d'annulation :", 'سبب الإلغاء:')}</strong>{' '}
              {movement.motifAnnulation}
              <br />
              <span style={{ fontSize: '10px', color: '#52525b' }}>
                {tr(lang, 'Annulé le', 'تم الإلغاء بتاريخ')}{' '}
                <span dir="ltr">{formatDateTimeLocalized(movement.dateAnnulation || '', lang)}</span>{' '}
                {tr(lang, 'par', 'بواسطة')} {movement.utilisateurAnnulation}
              </span>
            </div>
          )}

          {/* Signatures */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '20px',
              paddingTop: '14px',
              marginTop: '18px',
              borderTop: '1px solid #d4d4d8',
              fontSize: '11px',
            }}
          >
            <div
              style={{
                border: '1px solid #d4d4d8',
                backgroundColor: '#fafafa',
                padding: '12px',
                height: '88px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                textAlign: 'center',
              }}
            >
              <span style={{ fontWeight: 700, color: '#000000' }}>
                {tr(lang, 'Visa & Signature du Déposant', 'إمضاء وتوقيع المودع')}
              </span>
              <div>
                <div
                  style={{
                    width: '130px',
                    borderBottom: '1px dashed #a1a1aa',
                    margin: '0 auto 4px auto',
                  }}
                />
                <span style={{ fontSize: '9.5px', color: '#71717a' }}>
                  {tr(lang, '(Mention "Lu et approuvé")', '(عبارة "قُرئ وصودق عليه")')}
                </span>
              </div>
            </div>

            <div
              style={{
                border: '1px solid #d4d4d8',
                backgroundColor: '#fafafa',
                padding: '12px',
                height: '88px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                textAlign: 'center',
              }}
            >
              <span style={{ fontWeight: 700, color: '#000000' }}>
                {tr(lang, 'Cachet & Signature {company}', 'عن {company}', {
                  company: settings.nomEntreprise,
                })}
              </span>
              <div>
                <div
                  style={{
                    width: '130px',
                    borderBottom: '1px dashed #a1a1aa',
                    margin: '0 auto 4px auto',
                  }}
                />
                <span style={{ fontSize: '9.5px', color: '#71717a' }}>
                  {tr(lang, "Cachet & Signature de l'Opérateur", 'ختم وتوقيع المشغّل')}
                </span>
              </div>
            </div>
          </div>

          {/* Bas de page officiel */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '9.5px',
              color: '#52525b',
              marginTop: '14px',
              padding: '8px 12px',
              backgroundColor: '#f4f4f5',
              borderTop: '2px solid #27272a',
              borderRadius: '0 0 8px 8px',
              fontFamily: isRtl ? "'Noto Sans Arabic', monospace" : 'monospace',
            }}
          >
            <span style={{ fontWeight: 700, color: '#18181b' }}>
              {tr(lang, 'Document officiel', 'وثيقة رسمية')} · {settings.nomEntreprise}
            </span>
            <span dir="ltr">
              {[settings.adresse, settings.contactTelephone, settings.email, settings.website]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        </div>
        )}
        </div>
      </div>
    </div>
  );

  return <ModalPortal>{modalNode}</ModalPortal>;
};
