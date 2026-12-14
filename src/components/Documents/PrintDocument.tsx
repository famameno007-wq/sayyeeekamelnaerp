import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer,
  X,
  FileText,
  Receipt,
  Info,
  MapPin,
  Phone,
  Mail,
  Globe,
  Calendar,
  User,
} from 'lucide-react';
import { AppSettings } from '../../types/stock';
import {
  OliveReception,
  ProductionBatch,
  GrignonSale,
  PurchaseBatch,
  SalaryAdvance,
  SalaryPayment,
  SalesVoucher,
} from '../../types/production';
import { resolveGrignonPricePerKg } from '../../lib/grignonPricing';
import {
  Language,
  formatPaymentStatusLabel,
  formatPaymentModeLabel,
  formatDateLocalized,
  formatNumberLocalized,
  tr,
  isRtlLang,
} from '../../lib/i18n';
import { sanitizeSafeUrl } from '../../lib/sanitize';
import {
  formatMalaxeursDisplay,
  parseMalaxeurNumbersFromBatch,
} from '../../lib/triturationWorkflow';
import type {
  CustomerAccountStatementData,
  SupplierAccountStatementData,
  SalesCustomerAccountStatementData,
} from '../../lib/statements';
import { useBackdropClose } from '../../lib/useBackdropClose';

export type PrintableDocType =
  | 'STOCK_IN'
  | 'STOCK_OUT'
  | 'STOCK_TRANSFER'
  | 'OLIVE_RECEPTION'
  | 'PRODUCTION_TICKET'
  | 'BON_VENTE'
  | 'GRIGNON_SALE'
  | 'PURCHASE_RECEIPT'
  | 'CLIENT_STATEMENT'
  | 'CUSTOMER_FINANCIAL_STATEMENT'
  | 'SUPPLIER_STATEMENT'
  | 'SALES_CUSTOMER_STATEMENT'
  | 'SALARY_ADVANCE'
  | 'SALARY_SETTLEMENT';

export type PrintFormat = 'A4' | 'RP80';

interface PrintDocumentProps {
  docType: PrintableDocType;
  settings: AppSettings;
  data: any;
  initialFormat?: PrintFormat;
  lang?: Language;
  onClose: () => void;
}

export const PrintDocument: React.FC<PrintDocumentProps> = ({
  docType,
  settings,
  data,
  initialFormat = 'A4',
  lang = 'fr',
  onClose,
}) => {
  const [format, setFormat] = useState<PrintFormat>(initialFormat);
  const [showPrinterTips, setShowPrinterTips] = useState<boolean>(false);
  const safeLogoUrl = sanitizeSafeUrl(settings.logo_url);
  const isRtl = isRtlLang(lang);
  const backdropProps = useBackdropClose(onClose);

  const handlePrint = () => {
    window.print();
  };

  const isStatementDoc =
    docType === 'CUSTOMER_FINANCIAL_STATEMENT' ||
    docType === 'SUPPLIER_STATEMENT' ||
    docType === 'SALES_CUSTOMER_STATEMENT';
  const effectiveFormat: PrintFormat = isStatementDoc ? 'A4' : format;
  const hasDedicatedRP80 = !isStatementDoc;
  const useRP80Layout = effectiveFormat === 'RP80' && hasDedicatedRP80;

  const headerDocBadge =
    data.doc_number ||
    data.ticket_number ||
    (docType === 'CUSTOMER_FINANCIAL_STATEMENT'
      ? data.party?.code || 'REL-CLIENT'
      : docType === 'SUPPLIER_STATEMENT'
      ? 'REL-FOURN'
      : docType === 'SALES_CUSTOMER_STATEMENT'
      ? 'REL-VENTES'
      : docType === 'CLIENT_STATEMENT'
      ? data.party_code || 'REL-PROD'
      : 'DOC-OFFICIEL');

  const docHeaderMeta = getA4HeaderMeta(docType, data, lang);
  const docDateRaw =
    data.date ||
    data.advance_date ||
    data.payment_date ||
    data.operation_date ||
    data.started_at ||
    data.generatedAt;
  const docDueDateRaw = data.due_date || data.date_echeance || null;

  const modalNode = (
    <div
      id="print-portal-root"
      dir={isRtl ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <style>{`
        @media print {
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            width: ${effectiveFormat === 'RP80' ? '80mm' : 'auto'} !important;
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
          #print-portal-root,
          #print-modal-card,
          #print-preview-scroll {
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
          #printable-area {
            position: static !important;
            margin: ${effectiveFormat === 'RP80' ? '0 auto' : '0'} !important;
            padding: ${effectiveFormat === 'RP80' ? '2mm 2mm' : '0'} !important;
            width: ${effectiveFormat === 'RP80' ? '74mm' : '100%'} !important;
            max-width: ${effectiveFormat === 'RP80' ? '74mm' : 'none'} !important;
            border: none !important;
            box-shadow: none !important;
            border-radius: 0 !important;
            background: #ffffff !important;
            color: #000000 !important;
            font-family: ${
              isRtl
                ? "'Noto Sans Arabic', 'Amiri', 'Plus Jakarta Sans', Arial, sans-serif"
                : "'Plus Jakarta Sans', 'Inter', Arial, sans-serif"
            } !important;
            font-size: ${effectiveFormat === 'RP80' ? '12px' : '11px'} !important;
            line-height: ${effectiveFormat === 'RP80' ? '1.45' : '1.45'} !important;
          }
          #printable-area img {
            filter: grayscale(100%) contrast(120%);
          }
          #printable-area table {
            width: 100%;
            border-collapse: collapse;
          }
          #printable-area thead {
            display: table-header-group;
          }
          #printable-area tfoot {
            display: table-row-group;
          }
          #printable-area tr,
          #printable-area .print-avoid-break {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          #printable-area .bg-stone-900,
          #printable-area .bg-emerald-950,
          #printable-area .bg-amber-950 {
            background: #ffffff !important;
            background-color: #ffffff !important;
            color: #000000 !important;
            border: 2px solid #000000 !important;
          }
          #printable-area .a4-dark-bar {
            background: #27272a !important;
            background-color: #27272a !important;
            color: #ffffff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          @page {
            size: ${effectiveFormat === 'RP80' ? '80mm auto' : 'A4 portrait'};
            margin: ${effectiveFormat === 'RP80' ? '2mm 3mm' : '11mm 12mm'};
          }
        }
      `}</style>

      <div
        id="print-modal-card"
        className={`erp-glass-surface text-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full sm:my-4 overflow-hidden flex flex-col max-h-[94dvh] erp-sheet-enter ${
          effectiveFormat === 'RP80' ? 'max-w-md' : 'max-w-4xl'
        }`}
      >
        <div className="no-print sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 bg-[#1c1730]/95">
          <div className="w-10 h-1 rounded-full bg-violet-300/35" />
        </div>
        {/* Modal Toolbar (Non-printed) */}
        <div className="no-print bg-[#1c1730]/95 text-white px-3.5 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 border-b border-violet-300/12 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Printer className="w-5 h-5 text-violet-300 shrink-0" />
            <div className="min-w-0">
              <span className="font-extrabold text-xs sm:text-sm block truncate">
                {effectiveFormat === 'A4'
                  ? tr(lang, 'Aperçu Impression — Format A4 Noir & Blanc', 'معاينة الطباعة — ورقة رسمية A4 (أبيض وأسود)')
                  : tr(lang, 'Aperçu Impression — Ticket Thermique 80 mm', 'معاينة الطباعة — تذكرة حرارية 80 مم')}
              </span>
              <span className="text-[10px] text-violet-300/70 font-mono">{headerDocBadge}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            {!isStatementDoc && (
              <div className="bg-[#120f1e]/90 p-0.5 rounded-full border border-violet-300/18 flex items-center">
                <button
                  type="button"
                  onClick={() => setFormat('A4')}
                  className={`px-3 py-1.5 sm:py-1 min-h-[34px] sm:min-h-0 rounded-full text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                    effectiveFormat === 'A4'
                      ? 'erp-pill-cta text-white shadow-xs'
                      : 'text-violet-200/75 hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>A4</span>
                </button>

                <button
                  type="button"
                  onClick={() => setFormat('RP80')}
                  className={`px-3 py-1.5 sm:py-1 min-h-[34px] sm:min-h-0 rounded-full text-xs font-bold flex items-center gap-1 transition cursor-pointer ${
                    effectiveFormat === 'RP80'
                      ? 'erp-pill-cta text-white shadow-xs'
                      : 'text-violet-200/75 hover:text-white'
                  }`}
                >
                  <Receipt className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Ticket', 'تذكرة')}</span>
                </button>
              </div>
            )}

            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 min-h-[36px] sm:min-h-0 erp-pill-cta text-white font-bold text-xs rounded-full transition-colors shadow-xs active:scale-95 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{tr(lang, 'Imprimer / PDF', 'طباعة / PDF')}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPrinterTips(!showPrinterTips)}
              className="w-9 h-9 flex items-center justify-center hover:bg-white/[0.08] rounded-full text-violet-300 hover:text-white transition cursor-pointer"
              title={tr(lang, 'Conseils de configuration impression', 'إرشادات ضبط الطابعة')}
            >
              <Info className="w-4 h-4" />
            </button>

            <button
              onClick={onClose}
              className="w-9 h-9 flex items-center justify-center hover:bg-white/[0.08] rounded-full text-violet-300 hover:text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {showPrinterTips && (
          <div className="no-print bg-[#151126]/95 border-b border-violet-300/12 px-4 py-2.5 text-xs text-violet-100 flex items-start justify-between gap-3">
            <div>
              <span className="font-bold block mb-0.5 text-white">
                {effectiveFormat === 'RP80'
                  ? tr(lang, "Configuration recommandée pour l'imprimante RP80 :", 'الإعدادات الموصى بها للطابعة الحرارية 80 مم:')
                  : tr(lang, 'Conseils pour une impression A4 optimale :', 'إرشادات الطباعة الاحترافية A4:')}
              </span>
              <ul className="list-disc list-inside text-[11px] text-violet-200/80 space-y-0.5">
                {effectiveFormat === 'RP80' ? (
                  <>
                    <li>{tr(lang, 'Sélectionnez la taille de papier 80 mm.', 'اختر قياس الورق 80 مم (أو شريط التذاكر).')}</li>
                    <li>{tr(lang, 'Réglez les marges sur « Aucune » (ou « Minimum »).', 'اضبط الهوامش على «بدون هوامش».')}</li>
                  </>
                ) : (
                  <>
                    <li>{tr(lang, 'Sélectionnez le format A4 en orientation Portrait.', 'اختر قياس الورق A4 واتجاه عمودي (Portrait).')}</li>
                    <li>{tr(lang, "Cochez « Graphiques d'arrière-plan » pour afficher les nuances de gris.", 'فعّل خيار «رسومات الخلفية» لإظهار التدرجات الرمادية الخفيفة بوضوح.')}</li>
                  </>
                )}
              </ul>
            </div>
            <button
              onClick={() => setShowPrinterTips(false)}
              className="text-violet-300 hover:text-white font-bold text-xs cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Printable Document Viewport */}
        <div
          id="print-preview-scroll"
          className="p-2.5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-auto flex-1 bg-[#0f0c1a]/90 flex justify-center items-start"
        >
          <div
            id="printable-area"
            dir={isRtl ? 'rtl' : 'ltr'}
            style={{
              fontFamily: isRtl
                ? "'Noto Sans Arabic', 'Amiri', 'Plus Jakarta Sans', Arial, sans-serif"
                : "'Plus Jakarta Sans', 'Inter', Arial, sans-serif",
            }}
            className={`bg-white text-black ${
              useRP80Layout
                ? 'w-full max-w-[315px] p-3.5 text-[12px] leading-[1.45] border border-zinc-400 shadow-sm'
                : 'w-full max-w-[794px] p-4 sm:p-10 text-xs border border-zinc-300 shadow-sm'
            }`}
          >
            {effectiveFormat === 'RP80' && docType === 'OLIVE_RECEPTION' ? (
              renderOliveReceptionRP80(data, settings, lang)
            ) : effectiveFormat === 'RP80' && docType === 'GRIGNON_SALE' ? (
              renderGrignonSaleRP80(data, settings, lang)
            ) : effectiveFormat === 'RP80' && docType === 'PURCHASE_RECEIPT' ? (
              renderPurchaseReceiptRP80(data, settings, lang)
            ) : effectiveFormat === 'RP80' && docType === 'SALARY_ADVANCE' ? (
              renderSalaryAdvanceRP80(data, settings, lang)
            ) : effectiveFormat === 'RP80' && docType === 'PRODUCTION_TICKET' ? (
              renderProductionTicketRP80(data, settings, lang)
            ) : effectiveFormat === 'RP80' && docType === 'BON_VENTE' ? (
              renderBonVenteRP80(data, settings, lang)
            ) : effectiveFormat === 'RP80' &&
              (docType === 'STOCK_IN' || docType === 'STOCK_OUT') ? (
              renderStockOperationRP80(data, docType, settings, lang)
            ) : effectiveFormat === 'RP80' && docType === 'STOCK_TRANSFER' ? (
              renderStockTransferRP80(data, settings, lang)
            ) : effectiveFormat === 'RP80' && docType === 'CLIENT_STATEMENT' ? (
              renderClientStatementRP80(data, settings, lang)
            ) : effectiveFormat === 'RP80' && docType === 'SALARY_SETTLEMENT' ? (
              renderSalarySettlementRP80(data, settings, lang)
            ) : (
              <div className="space-y-5 bg-white text-black">
                {/* Unified Modern Monochrome A4 Header */}
                <A4DocumentHeader
                  settings={settings}
                  safeLogoUrl={safeLogoUrl}
                  categoryLabel={docHeaderMeta.category}
                  titleLabel={docHeaderMeta.title}
                  arabicTitle={docHeaderMeta.titleAr}
                  docNumber={headerDocBadge}
                  dateLabel={formatTicketDate(docDateRaw, lang)}
                  dueDateLabel={docDueDateRaw ? formatTicketDate(docDueDateRaw, lang) : undefined}
                  statusLabel={docHeaderMeta.statusLabel}
                  operatorLabel={docHeaderMeta.operatorLabel}
                  lang={lang}
                />

                {docType === 'OLIVE_RECEPTION' && renderOliveReceptionA4(data, lang)}
                {docType === 'STOCK_IN' && renderStockOperation(data, lang)}
                {docType === 'STOCK_OUT' && renderStockOperation(data, lang)}
                {docType === 'STOCK_TRANSFER' && renderStockTransfer(data, lang)}
                {docType === 'PRODUCTION_TICKET' && renderProductionTicket(data, lang)}
                {docType === 'BON_VENTE' && renderBonVenteA4(data, lang)}
                {docType === 'GRIGNON_SALE' && renderGrignonSale(data, lang)}
                {docType === 'PURCHASE_RECEIPT' && renderPurchaseReceipt(data, lang)}
                {docType === 'CLIENT_STATEMENT' && renderClientStatement(data, lang)}
                {docType === 'CUSTOMER_FINANCIAL_STATEMENT' &&
                  renderCustomerFinancialStatementA4(data, lang)}
                {docType === 'SUPPLIER_STATEMENT' && renderSupplierStatementA4(data, lang)}
                {docType === 'SALES_CUSTOMER_STATEMENT' &&
                  renderSalesCustomerStatementA4(data, lang)}
                {docType === 'SALARY_ADVANCE' && renderSalaryAdvance(data, lang)}
                {docType === 'SALARY_SETTLEMENT' && renderSalarySettlement(data, lang)}

                {/* Unified Modern Monochrome A4 Footer & Signatures */}
                <A4DocumentFooter docType={docType} settings={settings} lang={lang} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
};

// ==========================================
// UNIFIED MODERN MONOCHROME A4 SYSTEM
// ==========================================

function resolveSettingsContact(settings: AppSettings) {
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

function MonochromeLogoMark({
  safeLogoUrl,
  companyName,
}: {
  safeLogoUrl: string | null;
  companyName: string;
}) {
  return (
    <div className="w-16 h-16 flex items-center justify-center shrink-0 overflow-hidden bg-white">
      <img
        src={safeLogoUrl || '/assets/aistudio/profile_picture_1080_6b0d968e.png'}
        alt={companyName || 'OLIVERPA'}
        referrerPolicy="no-referrer"
        className="w-full h-full object-contain grayscale contrast-125"
      />
    </div>
  );
}

function getA4HeaderMeta(
  docType: PrintableDocType,
  data: any,
  lang: Language
): {
  category: string;
  title: string;
  titleAr?: string;
  statusLabel?: string;
  operatorLabel?: string;
} {
  switch (docType) {
    case 'BON_VENTE':
      return {
        category: tr(lang, 'Facturation & Ventes', 'وثيقة تجارية'),
        title: tr(lang, 'Facture / Bon de Vente', 'فاتورة / وصل بيع'),
        titleAr: 'وصل بيع',
        statusLabel: formatPaymentStatusLabel(data.payment_status, lang),
        operatorLabel: data.operator,
      };
    case 'PURCHASE_RECEIPT':
      return {
        category: tr(lang, 'Approvisionnement', 'وثيقة شراء'),
        title: tr(lang, 'BON D’ACHAT DIRECT', 'وصل شراء مباشر'),
        titleAr: 'وصل شراء لحساب المعصرة',
        statusLabel: formatPaymentStatusLabel(data.payment_status, lang),
        operatorLabel: data.operator,
      };
    case 'OLIVE_RECEPTION':
      return {
        category: tr(lang, 'Réception & Pesage', 'استلام ووزن'),
        title: tr(lang, 'BON DE RÉCEPTION OLIVES', 'وصل استلام الزيتون'),
        titleAr: 'وصل استلام ووزن الزيتون',
        statusLabel: formatPaymentStatusLabel(data.payment_status, lang),
        operatorLabel: data.operator,
      };
    case 'PRODUCTION_TICKET':
      return {
        category: tr(lang, 'Production & Extraction', 'الإنتاج والعصر'),
        title: tr(lang, 'BON DE TRITURATION', 'وصل عصر الزيتون والمردود'),
        titleAr: 'وصل عصر الزيتون واحتساب المردود',
        statusLabel: data.is_confirmed
          ? tr(lang, 'CONFIRMÉ', 'مؤكد ومختوم')
          : tr(lang, 'EN COURS', 'قيد الإدخال'),
        operatorLabel: data.operator,
      };
    case 'GRIGNON_SALE':
      return {
        category: tr(lang, 'Expédition Grignons', 'مبيعات الفيتورة'),
        title: tr(lang, 'BON DE VENTE GRIGNONS', 'وصل بيع الفيتورة'),
        titleAr: 'وصل بيع ونقل الفيتورة',
        statusLabel: formatPaymentStatusLabel(data.payment_status, lang),
        operatorLabel: data.operator,
      };
    case 'STOCK_IN':
      return {
        category: tr(lang, 'Mouvement de Stock', 'حركة المخزون'),
        title: tr(lang, 'BON D’ENTRÉE HUILE', 'وصل استلام وإيداع زيت'),
        titleAr: 'وصل إيداع زيت',
        statusLabel:
          data.status === 'VALIDE'
            ? tr(lang, 'VALIDÉ', 'مصادق عليه')
            : tr(lang, 'ANNULÉ', 'ملغى'),
        operatorLabel: data.operator,
      };
    case 'STOCK_OUT':
      return {
        category: tr(lang, 'Mouvement de Stock', 'حركة المخزون'),
        title: tr(lang, 'BON DE LIVRAISON / SORTIE', 'وصل تسليم وإخراج زيت'),
        titleAr: 'وصل تسليم زيت',
        statusLabel:
          data.status === 'VALIDE'
            ? tr(lang, 'VALIDÉ', 'مصادق عليه')
            : tr(lang, 'ANNULÉ', 'ملغى'),
        operatorLabel: data.operator,
      };
    case 'STOCK_TRANSFER':
      return {
        category: tr(lang, 'Transfert Interne', 'حركة داخلية'),
        title: tr(lang, 'BON DE TRANSFERT', 'وصل تحويل بين الخزانات'),
        titleAr: 'وصل تحويل داخلي بين الخزانات',
        operatorLabel: data.operator,
      };
    case 'CLIENT_STATEMENT':
      return {
        category: tr(lang, 'Synthèse Production', 'ملخص الإنتاج'),
        title: tr(lang, 'RELEVÉ PRODUCTEUR', 'كشف إنتاج الفلاح'),
        titleAr: 'كشف حساب الفلاح',
      };
    case 'CUSTOMER_FINANCIAL_STATEMENT':
      return {
        category: tr(lang, 'État Financier', 'كشف مالي'),
        title: tr(lang, 'RELEVÉ DE COMPTE CLIENT', 'كشف حساب الحريف'),
        titleAr: 'كشف حساب الحريف المفصل',
      };
    case 'SUPPLIER_STATEMENT':
      return {
        category: tr(lang, 'État Fournisseur', 'كشف مالي'),
        title: tr(lang, 'RELEVÉ FOURNISSEUR', 'كشف حساب المزود'),
        titleAr: 'كشف حساب المزود المفصل',
      };
    case 'SALES_CUSTOMER_STATEMENT':
      return {
        category: tr(lang, 'État des Ventes', 'كشف مالي'),
        title: tr(lang, 'RELEVÉ CLIENT — VENTES', 'كشف حساب المبيعات'),
        titleAr: 'كشف حساب الحريف — المبيعات',
      };
    case 'SALARY_ADVANCE':
      return {
        category: tr(lang, 'Ressources Humaines', 'الموارد البشرية'),
        title: tr(lang, 'BON D’AVANCE SALAIRE', 'وصل تسبقة على الأجرة'),
        titleAr: 'وصل تسبقة على الأجرة',
        statusLabel: data.is_settled
          ? tr(lang, 'SOLDÉE', 'مخصومة')
          : tr(lang, 'EN COURS', 'جارية'),
        operatorLabel: data.operator,
      };
    case 'SALARY_SETTLEMENT':
      return {
        category: tr(lang, 'Ressources Humaines', 'الموارد البشرية'),
        title: tr(lang, 'BULLETIN DE SALAIRE', 'كشف وخلاص الأجرة'),
        titleAr: 'وصل خلاص الأجرة الشهرية',
        operatorLabel: data.operator,
      };
  }
}

function A4DocumentHeader({
  settings,
  safeLogoUrl,
  categoryLabel,
  titleLabel,
  arabicTitle,
  docNumber,
  dateLabel,
  dueDateLabel,
  statusLabel,
  operatorLabel,
  lang = 'fr',
}: {
  settings: AppSettings;
  safeLogoUrl: string | null;
  categoryLabel: string;
  titleLabel: string;
  arabicTitle?: string;
  docNumber: string;
  dateLabel: string;
  dueDateLabel?: string;
  statusLabel?: string;
  operatorLabel?: string;
  lang?: Language;
}) {
  const isRtl = isRtlLang(lang);
  const contact = resolveSettingsContact(settings);

  return (
    <header className="relative overflow-hidden print-avoid-break">
      {/* Subtle monochrome botanical olive branch accent in top-right corner (low toner usage) */}
      <svg
        viewBox="0 0 260 110"
        className="pointer-events-none select-none absolute -top-2 end-0 w-56 h-24 text-zinc-200"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M258 18 C205 26, 154 34, 96 42"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M190 28 C166 12, 146 14, 134 29 C155 34, 174 33, 190 28 Z"
          fill="currentColor"
        />
        <path
          d="M236 22 C214 6, 194 7, 182 21 C203 26, 220 26, 236 22 Z"
          fill="currentColor"
        />
        <path
          d="M148 35 C124 22, 108 24, 98 37 C118 41, 134 40, 148 35 Z"
          fill="currentColor"
        />
        <ellipse cx="176" cy="48" rx="9" ry="12" transform="rotate(-16 176 48)" stroke="#d4d4d8" strokeWidth="1.6" fill="#f4f4f5" />
        <ellipse cx="212" cy="43" rx="10" ry="13.5" transform="rotate(10 212 43)" stroke="#d4d4d8" strokeWidth="1.6" fill="#f4f4f5" />
        <ellipse cx="242" cy="54" rx="8.5" ry="11.5" transform="rotate(-12 242 54)" stroke="#d4d4d8" strokeWidth="1.6" fill="#f4f4f5" />
      </svg>

      {/* Top Branding + Vertical Divider + Contact Details */}
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6 pb-4">
        {/* Left: Official Logo + Dynamic Company Name & Subtitle */}
        <div className="flex items-center gap-3.5 min-w-0">
          <MonochromeLogoMark safeLogoUrl={safeLogoUrl} companyName={settings.company_name} />
          <div className="min-w-0">
            <h1 className="text-[19px] font-black tracking-tight text-black uppercase leading-tight">
              {settings.company_name}
            </h1>
            {settings.arabic_subtitle && (
              <div className="flex items-center gap-2 mt-1">
                <span className="h-px w-4 bg-zinc-400 shrink-0" aria-hidden="true" />
                <p className="text-[11px] font-arabic font-bold text-zinc-600 truncate" dir="rtl">
                  {settings.arabic_subtitle}
                </p>
                <span className="h-px w-4 bg-zinc-400 shrink-0" aria-hidden="true" />
              </div>
            )}
          </div>
        </div>

        {/* Vertical hairline separator + Contact Info (renders ONLY non-empty fields) */}
        {(contact.address || contact.phone || contact.email || contact.website) && (
          <div className="sm:border-s sm:border-zinc-300 sm:ps-5 space-y-1 text-[10.5px] text-zinc-700 min-w-0">
            {contact.address && (
              <div className="flex items-center gap-2">
                <MapPin className="w-3.5 h-3.5 text-zinc-800 shrink-0" />
                <span className="truncate">{contact.address}</span>
              </div>
            )}
            {contact.phone && (
              <div className="flex items-center gap-2">
                <Phone className="w-3.5 h-3.5 text-zinc-800 shrink-0" />
                <span className="font-mono tabular-nums" dir="ltr">
                  {contact.phone}
                </span>
              </div>
            )}
            {contact.email && (
              <div className="flex items-center gap-2">
                <Mail className="w-3.5 h-3.5 text-zinc-800 shrink-0" />
                <span className="font-mono truncate" dir="ltr">
                  {contact.email}
                </span>
              </div>
            )}
            {contact.website && (
              <div className="flex items-center gap-2">
                <Globe className="w-3.5 h-3.5 text-zinc-800 shrink-0" />
                <span className="font-mono truncate" dir="ltr">
                  {contact.website}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Document Title Band + Rounded Light-Grey Date/Metadata Card */}
      <div className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1 pb-3.5 border-b-[1.5px] border-zinc-900">
        <div className="space-y-1 min-w-0">
          <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-zinc-500">
            {categoryLabel}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-2xl sm:text-[26px] font-black tracking-tight text-black uppercase leading-none">
              {titleLabel}
            </h2>
            {lang === 'fr' && arabicTitle && (
              <span className="text-xs font-arabic font-bold text-zinc-600" dir="rtl">
                {arabicTitle}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span dir="ltr" className="font-mono text-xs font-extrabold tracking-wide text-zinc-800 tabular-nums">
              {tr(lang, 'N°', 'رقم')} {docNumber}
            </span>
            {statusLabel && (
              <span className="px-2 py-0.5 border border-zinc-800 bg-white rounded text-[9.5px] font-black uppercase tracking-wider text-black">
                {statusLabel}
              </span>
            )}
          </div>
        </div>

        {/* Light-grey rounded date & metadata card matching reference */}
        <div className="bg-zinc-100 border border-zinc-200 rounded-xl px-4 py-2.5 text-[11px] text-zinc-800 space-y-1 shrink-0 min-w-[210px]">
          <div className="flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
            <span>
              {tr(lang, "Date d'émission :", 'تاريخ الإصدار :')}{' '}
              <strong className="font-mono tabular-nums text-black">{dateLabel}</strong>
            </span>
          </div>
          {dueDateLabel && (
            <div className="flex items-center gap-2">
              <Calendar className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
              <span>
                {tr(lang, "Date d'échéance :", 'تاريخ الاستحقاق :')}{' '}
                <strong className="font-mono tabular-nums text-black">{dueDateLabel}</strong>
              </span>
            </div>
          )}
          {operatorLabel && (
            <div className="flex items-center gap-2 text-[10px] text-zinc-600">
              <User className="w-3 h-3 text-zinc-600 shrink-0" />
              <span>
                {tr(lang, 'Opérateur :', 'المشغّل :')}{' '}
                <strong className="text-zinc-900">{operatorLabel}</strong>
              </span>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

function A4CircularStamp({
  companyName,
  address,
}: {
  companyName: string;
  address?: string;
}) {
  const cleanName = (companyName || 'ENTREPRISE').toUpperCase().slice(0, 26);
  const cleanAddr = (address || '').slice(0, 28);
  return (
    <svg viewBox="0 0 120 120" className="w-24 h-24 text-zinc-900 shrink-0" aria-hidden="true">
      <defs>
        <path id="stampTopArc" d="M 18,60 A 42,42 0 1,1 102,60" />
        <path id="stampBottomArc" d="M 102,62 A 42,42 0 1,1 18,62" />
      </defs>
      <circle cx="60" cy="60" r="55" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="60" cy="60" r="50" fill="none" stroke="currentColor" strokeWidth="0.9" />
      <circle cx="60" cy="60" r="30" fill="none" stroke="currentColor" strokeWidth="0.9" />

      <text
        fill="currentColor"
        fontSize="8.5"
        fontWeight="900"
        letterSpacing="1.2"
        textAnchor="middle"
      >
        <textPath href="#stampTopArc" startOffset="50%">
          {cleanName}
        </textPath>
      </text>

      {cleanAddr && (
        <text
          fill="#3f3f46"
          fontSize="6.8"
          fontWeight="700"
          letterSpacing="0.4"
          textAnchor="middle"
        >
          <textPath href="#stampBottomArc" startOffset="50%">
            {cleanAddr}
          </textPath>
        </text>
      )}

      {/* Center olive branch emblem */}
      <path d="M44 66 C53 62, 65 57, 76 53" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      <path d="M51 62 C49 56, 53 51, 59 53 C57 58, 54 61, 51 62 Z" fill="currentColor" />
      <path d="M62 57 C61 51, 66 47, 71 50 C69 55, 65 57, 62 57 Z" fill="currentColor" />
      <ellipse cx="58" cy="67" rx="3.4" ry="4.8" transform="rotate(-14 58 67)" fill="currentColor" />
      <ellipse cx="68" cy="63" rx="3.1" ry="4.4" transform="rotate(14 68 63)" fill="currentColor" />

      {/* Decorative side stars */}
      <circle cx="20" cy="60" r="1.6" fill="currentColor" />
      <circle cx="100" cy="60" r="1.6" fill="currentColor" />
    </svg>
  );
}

function A4DocumentFooter({
  docType,
  settings,
  lang = 'fr',
}: {
  docType: PrintableDocType;
  settings: AppSettings;
  lang?: Language;
}) {
  const contact = resolveSettingsContact(settings);
  const leftSig =
    docType === 'SALARY_ADVANCE' || docType === 'SALARY_SETTLEMENT'
      ? tr(lang, 'Signature de l’Employé / Bénéficiaire', 'توقيع العامل / المستفيد')
      : docType === 'SUPPLIER_STATEMENT' || docType === 'PURCHASE_RECEIPT'
      ? tr(lang, 'Signature du Fournisseur', 'توقيع المزود')
      : tr(lang, 'Signature du Client / Producteur', 'توقيع الحريف / الفلاح');

  return (
    <footer className="mt-6 pt-3 print-avoid-break">
      {/* Centered gratitude note with subtle curved flourish */}
      <div className="text-center mb-4">
        <p className="text-xs font-bold italic text-zinc-800">
          {tr(lang, 'Merci pour votre confiance', 'شكراً لثقتكم بمعصرتنا')}
        </p>
        <svg viewBox="0 0 180 12" className="w-36 h-2.5 mx-auto mt-0.5 text-zinc-700" fill="none" aria-hidden="true">
          <path d="M8 9 C54 2, 122 2, 172 6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </div>

      {/* Signatures & Dynamic Monochrome Circular Stamp */}
      <div className="flex flex-wrap items-end justify-between gap-6 px-1">
        <div className="min-w-[190px] text-center space-y-6">
          <span className="text-[11px] font-bold text-zinc-900 block">
            {leftSig}
          </span>
          <div className="pt-4">
            <div className="w-44 border-b border-dashed border-zinc-400 mx-auto" />
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-center space-y-1">
            <span className="text-[11px] font-bold text-zinc-900 block">
              {tr(lang, 'La Direction', 'الإدارة / الختم')}
            </span>
            <div className="h-12 flex items-end justify-center">
              <div className="w-32 border-b border-dashed border-zinc-400" />
            </div>
          </div>
          <A4CircularStamp companyName={settings.company_name} address={contact.address} />
        </div>
      </div>

      {/* Subtle ink-saving botanical olive grove line-art + monochrome footer bar */}
      <div className="mt-4">
        <svg
          viewBox="0 0 720 34"
          className="w-full h-7 text-zinc-300 block"
          fill="none"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0 31 Q180 22 360 28 T720 26" stroke="currentColor" strokeWidth="1.2" />
          <path d="M36 31 L36 16 M36 22 C26 20 24 11 36 10 C48 11 46 20 36 22 Z" stroke="currentColor" strokeWidth="1.2" fill="#f4f4f5" />
          <path d="M82 30 L82 19 M82 23 C74 22 73 15 82 14 C91 15 90 22 82 23 Z" stroke="currentColor" strokeWidth="1.1" fill="#f4f4f5" />
          <path d="M135 29 L135 20 M135 23 C129 22 128 17 135 16 C142 17 141 22 135 23 Z" stroke="currentColor" strokeWidth="1" fill="#f4f4f5" />
          <path d="M585 28 L585 19 M585 22 C579 21 578 16 585 15 C592 16 591 21 585 22 Z" stroke="currentColor" strokeWidth="1" fill="#f4f4f5" />
          <path d="M640 28 L640 16 M640 21 C631 19 630 12 640 11 C650 12 649 19 640 21 Z" stroke="currentColor" strokeWidth="1.1" fill="#f4f4f5" />
        </svg>
        <div className="border-t-2 border-zinc-800 bg-zinc-100 px-3.5 py-2 rounded-b-lg flex flex-wrap items-center justify-between gap-2 text-[9.5px] text-zinc-700">
          <span className="font-bold text-zinc-900">
            {tr(lang, 'Document officiel · {company}', 'وثيقة رسمية صادرة عن {company}', {
              company: settings.company_name,
            })}
          </span>
          <span className="font-mono text-zinc-600">
            {[contact.address, contact.phone, contact.email, contact.website]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      </div>
    </footer>
  );
}

function A4PartyCard({
  tabLabel,
  children,
}: {
  tabLabel: string;
  children: React.ReactNode;
}) {
  return (
    <div className="print-avoid-break">
      <div className="a4-dark-bar inline-flex items-center gap-1.5 bg-zinc-800 text-white px-3.5 py-1 rounded-t-lg text-[10.5px] font-bold tracking-wide">
        <User className="w-3.5 h-3.5 shrink-0" />
        <span>{tabLabel}</span>
      </div>
      <div className="bg-zinc-100 border border-zinc-200 rounded-b-xl rounded-tr-xl rtl:rounded-tr-none rtl:rounded-tl-xl px-4 py-3 text-xs text-black">
        {children}
      </div>
    </div>
  );
}

function A4InfoBlock({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="p-3 bg-zinc-100 border border-zinc-200 rounded-xl">
      <span className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-zinc-500 block mb-1">
        {label}
      </span>
      <div className="text-xs text-black">{children}</div>
    </div>
  );
}

function A4SectionHeading({ title }: { title: string }) {
  return (
    <h3 className="text-[10px] font-black uppercase tracking-[0.1em] text-zinc-700 border-b border-zinc-300 pb-1.5 mb-2.5">
      {title}
    </h3>
  );
}

function A4MetricCell({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string | number;
  highlight?: boolean;
}) {
  return (
    <div
      className={`p-3 rounded-xl ${
        highlight
          ? 'border-2 border-zinc-900 bg-zinc-100'
          : 'border border-zinc-200 bg-zinc-50'
      }`}
    >
      <span className="text-[9.5px] font-bold uppercase tracking-wider text-zinc-600 block">
        {label}
      </span>
      <span
        className={`font-mono tabular-nums block mt-0.5 ${
          highlight ? 'text-base font-black text-black' : 'text-sm font-bold text-black'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

// Shared compact formatting helpers for receipts
function formatTicketDate(val?: string | null, lang: Language = 'fr'): string {
  if (!val) return formatDateLocalized(new Date(), lang);
  return formatDateLocalized(val, lang);
}

function formatPaymentModeFr(mode?: string, lang: Language = 'fr'): string {
  return formatPaymentModeLabel(mode || '-', lang);
}

function ThermalRow({
  label,
  value,
  bold = false,
  nowrapValue = false,
  lang = 'fr',
}: {
  label: string;
  value: string;
  bold?: boolean;
  nowrapValue?: boolean;
  lang?: Language;
}) {
  const isRtl = isRtlLang(lang);
  return (
    <div className="flex justify-between items-baseline gap-2 py-[2px]">
      <span className="text-[11px] font-semibold text-black shrink-0">{label}</span>
      <span
        className={`${isRtl ? 'text-left' : 'text-right'} min-w-0 font-mono text-[12px] ${
          bold ? 'font-black text-black' : 'font-bold text-black'
        } ${nowrapValue ? 'whitespace-nowrap tabular-nums' : 'break-words'}`}
      >
        {value}
      </span>
    </div>
  );
}

function ThermalHeader({
  settings,
  titleFr,
  titleAr,
  docNumber,
  dateStr,
  badgeText,
  lang = 'fr',
}: {
  settings: AppSettings;
  titleFr: string;
  titleAr?: string;
  docNumber: string;
  dateStr: string;
  badgeText?: string;
  lang?: Language;
}) {
  const isRtl = isRtlLang(lang);
  return (
    <>
      <div className="text-center space-y-1">
        <h1 className="text-[16px] font-black tracking-tight uppercase text-black leading-snug">
          {settings.company_name}
        </h1>
        {settings.arabic_subtitle && (
          <p className="font-arabic font-bold text-[12px] leading-snug text-black" dir="rtl">
            {settings.arabic_subtitle}
          </p>
        )}
        <p className="text-[11px] font-semibold text-black leading-snug">
          {tr(lang, 'Tél:', 'الهاتف:')} {settings.phone}
          {settings.address ? ` · ${settings.address}` : ''}
        </p>
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-2" />

      <div className="text-center space-y-1">
        <div className="text-[13px] font-black uppercase tracking-wide text-black">
          {isRtl ? titleAr || titleFr : titleFr}
        </div>
        {titleAr && lang === 'fr' && (
          <div className="font-arabic text-[12px] font-bold text-black leading-snug" dir="rtl">
            {titleAr}
          </div>
        )}
        <div className="flex items-center justify-between text-[12px] font-bold pt-1 gap-2">
          <span className="font-mono font-black text-black break-all">{docNumber}</span>
          <span className="font-mono font-bold whitespace-nowrap tabular-nums text-black">
            {dateStr}
          </span>
        </div>
        {badgeText && (
          <div className="pt-1">
            <span className="inline-block px-2.5 py-0.5 border-[1.5px] border-black text-[11px] font-black uppercase tracking-wider text-black">
              {badgeText}
            </span>
          </div>
        )}
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-2" />
    </>
  );
}

// ==========================================
// 1. BON DE RÉCEPTION OLIVES — FORMAT A4
// ==========================================
function renderOliveReceptionA4(rec: OliveReception, lang: Language = 'fr') {
  const isRtl = isRtlLang(lang);
  const rem = Math.max(0, rec.remaining_amount_tnd || 0);
  const unitKg = tr(lang, 'KG', 'كغ');
  const cur = tr(lang, 'TND', 'د.ت');

  return (
    <div className="space-y-4 bg-white text-black">
      {/* Producteur & Transport */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Producteur / Fellaḥ', 'الفلاح / الحريف')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Nom :', 'الاسم :')} </span>
              <strong className="font-black text-sm">{rec.party_name}</strong>
              {rec.party_code && (
                <span className="ms-2 font-mono text-[10.5px] text-zinc-600">({rec.party_code})</span>
              )}
            </div>
            {rec.phone && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Tél. :', 'الهاتف :')} </span>
                <span className="font-mono font-bold tabular-nums" dir="ltr">
                  {rec.phone}
                </span>
              </div>
            )}
          </div>
        </A4PartyCard>

        <A4InfoBlock label={tr(lang, 'Transport & Véhicule', 'النقل والشاحنة')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Matricule :', 'ترقيم الشاحنة :')} </span>
              <span className="font-mono font-bold">{rec.vehicle_plate || '-'}</span>
            </div>
            <div>
              <span className="text-zinc-600">{tr(lang, 'Chauffeur :', 'السائق :')} </span>
              <span className="font-bold">{rec.driver_name || '-'}</span>
            </div>
          </div>
        </A4InfoBlock>
      </div>

      {/* Résultats de la Pesée */}
      <div className="print-avoid-break">
        <A4SectionHeading
          title={tr(lang, 'Résultats de la Pesée', 'نتائج الوزن بالميزان')}
        />
        <div className="grid grid-cols-3 gap-3 text-center">
          <A4MetricCell
            label={tr(lang, 'Poids Brut', 'الوزن الجملي')}
            value={`${formatNumberLocalized(rec.gross_weight_kg || 0, lang)} ${unitKg}`}
          />
          <A4MetricCell
            label={tr(lang, 'Tare Déduite', 'وزن الفارغ')}
            value={`${formatNumberLocalized(rec.tare_weight_kg || 0, lang)} ${unitKg}`}
          />
          <A4MetricCell
            label={tr(lang, "Poids Net d'Olives", 'صافي الزيتون')}
            value={`${formatNumberLocalized(rec.net_weight_kg || 0, lang)} ${unitKg}`}
            highlight
          />
        </div>
      </div>

      {/* Décompte Financier */}
      <div className="print-avoid-break space-y-4">
        <div className="border border-zinc-300 rounded-lg overflow-hidden">
          <table className={`w-full border-collapse text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
            <thead className="a4-dark-bar bg-zinc-800 text-white text-[10px] font-bold uppercase tracking-wider">
              <tr>
                <th className="py-2.5 px-3 border-e border-zinc-700">
                  {tr(lang, 'Désignation', 'البيان')}
                </th>
                <th className={`py-2.5 px-3 border-e border-zinc-700 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Poids Net Facturé', 'الكمية الصافية')}
                </th>
                <th className={`py-2.5 px-3 border-e border-zinc-700 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Tarif Trituration', 'تعريفة العصر')}
                </th>
                <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Montant Total', 'المبلغ الجملي')}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-white">
                <td className="p-2.5 border-e border-zinc-200 font-bold">
                  {tr(lang, 'Prestation de trituration d’olives', 'خدمة عصر الزيتون')}
                </td>
                <td className={`p-2.5 border-e border-zinc-200 font-mono tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                  {formatNumberLocalized(rec.net_weight_kg || 0, lang)} {unitKg}
                </td>
                <td className={`p-2.5 border-e border-zinc-200 font-mono tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                  {(rec.milling_fee_per_kg || 0).toFixed(3)} {cur}/{unitKg}
                </td>
                <td className={`p-2.5 font-mono font-bold tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                  {(rec.total_milling_fee_tnd || 0).toFixed(3)} {cur}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
          <div className="sm:col-span-6">
            {rec.notes && (
              <div className="p-3.5 bg-zinc-100 border border-zinc-200 rounded-xl text-xs">
                <div className="flex items-center gap-1.5 font-bold text-black mb-1">
                  <Info className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
                  <span>{tr(lang, 'Observations :', 'ملاحظات :')}</span>
                </div>
                <p className="text-zinc-700">{rec.notes}</p>
              </div>
            )}
          </div>

          <div className="sm:col-span-6 border border-zinc-300 rounded-xl overflow-hidden bg-white">
            <div className="px-3.5 py-2 border-b border-zinc-200 bg-zinc-50 flex items-baseline justify-between gap-3 text-xs">
              <span className="font-bold text-zinc-800">
                {tr(lang, 'Total Frais de Trituration', 'المبلغ الجملي :')}
              </span>
              <span className="font-mono font-bold tabular-nums">
                {(rec.total_milling_fee_tnd || 0).toFixed(3)} {cur}
              </span>
            </div>
            <div className="px-3.5 py-2 border-b border-zinc-200 flex items-baseline justify-between gap-3 text-xs">
              <span className="text-zinc-600 font-semibold">
                {tr(lang, 'Montant Déjà Réglé', 'المدفوع مسبقاً :')}
              </span>
              <span className="font-mono font-bold tabular-nums">
                {(rec.paid_amount_tnd || 0).toFixed(3)} {cur}
              </span>
            </div>
            <div className="a4-dark-bar px-3.5 py-2.5 bg-zinc-800 text-white flex items-baseline justify-between gap-3">
              <span className="text-[11px] font-black uppercase tracking-wider">
                {tr(lang, 'Reste à Régler', 'الباقي للخلاص')}
              </span>
              <span className="font-mono text-base font-black tabular-nums">
                {rem.toFixed(3)} {cur}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 2. BON DE RÉCEPTION OLIVES — TICKET THERMIQUE
// ==========================================
function renderOliveReceptionRP80(rec: OliveReception, settings: AppSettings, lang: Language = 'fr') {
  const recDateStr = formatTicketDate(rec.date, lang);
  const rem = Math.max(0, rec.remaining_amount_tnd || 0);
  const unitKg = tr(lang, 'KG', 'كغ');
  const cur = tr(lang, 'TND', 'د.ت');
  const statusLabel = formatPaymentStatusLabel(rec.payment_status, lang).toUpperCase();

  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-2 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, 'TICKET RÉCEPTION OLIVES', 'وصل استلام ووزن الزيتون')}
        titleAr="وصل استلام ووزن الزيتون"
        docNumber={rec.ticket_number}
        dateStr={recDateStr}
        badgeText={statusLabel}
        lang={lang}
      />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Producteur :', 'الفلاح :')} value={rec.party_name} bold lang={lang} />
        {rec.phone && <ThermalRow label={tr(lang, 'Téléphone :', 'الهاتف :')} value={rec.phone} nowrapValue lang={lang} />}
        {rec.vehicle_plate && (
          <ThermalRow label={tr(lang, 'Matricule :', 'الترقيم :')} value={rec.vehicle_plate} nowrapValue lang={lang} />
        )}
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Poids Brut :', 'الوزن الجملي :')} value={`${formatNumberLocalized(rec.gross_weight_kg || 0, lang)} ${unitKg}`} nowrapValue lang={lang} />
        <ThermalRow label={tr(lang, 'Tare :', 'الفارغ :')} value={`${formatNumberLocalized(rec.tare_weight_kg || 0, lang)} ${unitKg}`} nowrapValue lang={lang} />
        <div className="flex justify-between items-baseline gap-2 pt-1 mt-1 border-t border-black">
          <span className="text-[12px] font-black uppercase">
            {tr(lang, 'POIDS NET :', 'الوزن الصافي :')}
          </span>
          <span className="font-mono text-[15px] font-black whitespace-nowrap tabular-nums">
            {formatNumberLocalized(rec.net_weight_kg || 0, lang)} {unitKg}
          </span>
        </div>
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />

      <div className="space-y-0.5">
        <ThermalRow
          label={tr(lang, 'Prix trituration :', 'تعريفة العصر :')}
          value={`${(rec.milling_fee_per_kg || 0).toFixed(3)} ${cur}/${unitKg}`}
          nowrapValue
          lang={lang}
        />
        <div className="border-y-2 border-black py-1.5 my-1.5 flex justify-between items-baseline gap-2">
          <span className="text-[12px] font-black uppercase">
            {tr(lang, 'TOTAL À PAYER :', 'المبلغ الجملي :')}
          </span>
          <span className="font-mono text-[15px] font-black whitespace-nowrap tabular-nums">
            {(rec.total_milling_fee_tnd || 0).toFixed(3)} {cur}
          </span>
        </div>
        <ThermalRow
          label={tr(lang, 'Déjà réglé :', 'المدفوع :')}
          value={`${(rec.paid_amount_tnd || 0).toFixed(3)} ${cur}`}
          nowrapValue
          lang={lang}
        />
        <ThermalRow
          label={tr(lang, 'Reste à payer :', 'الباقي :')}
          value={`${rem.toFixed(3)} ${cur}`}
          bold
          nowrapValue
          lang={lang}
        />
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />

      <div className="text-center text-[11px] space-y-1 pt-0.5">
        <p className="font-bold text-black">
          {tr(lang, 'Opérateur :', 'المشغّل :')} {rec.operator || tr(lang, 'Huilerie', 'المعصرة')}
        </p>
        <p className="font-bold text-black">
          {tr(lang, 'Merci de votre confiance !', 'مع الشكر لثقتكم بمعصرتنا')}
        </p>
        {lang === 'fr' && (
          <p className="font-arabic font-bold text-[12px] text-black" dir="rtl">
            مع الشكر لثقتكم بمعصرتنا
          </p>
        )}
      </div>
    </div>
  );
}

// ==========================================
// 3. STOCK IN / OUT & TRANSFER — FORMAT A4
// ==========================================
function renderStockOperation(op: any, lang: Language = 'fr') {
  const isRtl = isRtlLang(lang);
  const unitL = tr(lang, 'L', 'ل');
  return (
    <div className="space-y-4 bg-white text-black">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Producteur / Client', 'الفلاح / الحريف')}>
          <span className="font-black text-sm">{op.party_name || op.party_id}</span>
        </A4PartyCard>
        <A4InfoBlock label={tr(lang, 'Opérateur responsable', 'المشغّل المسؤول')}>
          <span className="font-bold">
            {op.operator || tr(lang, 'Personnel Huilerie', 'طاقم المعصرة')}
          </span>
        </A4InfoBlock>
      </div>

      <div className="border border-zinc-300 rounded-lg overflow-hidden">
        <table className={`w-full border-collapse text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
          <thead className="a4-dark-bar bg-zinc-800 text-white text-[10px] font-bold uppercase tracking-wider">
            <tr>
              <th className="py-2.5 px-3 border-e border-zinc-700">{tr(lang, 'Cuve Affectée', 'الخزان المعني')}</th>
              <th className="py-2.5 px-3 border-e border-zinc-700">{tr(lang, 'Mouvement', 'نوع الحركة')}</th>
              <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                {tr(lang, 'Quantité (Litres)', 'الكمية (لتر)')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            {op.movements && op.movements.length > 0 ? (
              op.movements.map((m: any, idx: number) => (
                <tr key={idx} className={idx % 2 === 1 ? 'bg-zinc-50' : 'bg-white'}>
                  <td className="p-2.5 border-e border-zinc-200 font-mono font-bold">
                    {m.tank_code || m.tank_id}
                  </td>
                  <td className="p-2.5 border-e border-zinc-200 text-zinc-700 font-semibold">
                    {m.direction === 'IN'
                      ? tr(lang, 'Entrée (+)', 'دخول (+)')
                      : tr(lang, 'Sortie (-)', 'خروج (-)')}
                  </td>
                  <td className={`p-2.5 font-mono font-bold tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                    {formatNumberLocalized(m.quantity || 0, lang)} {unitL}
                  </td>
                </tr>
              ))
            ) : (
              <tr className="bg-white">
                <td className="p-2.5 border-e border-zinc-200 font-bold">
                  {tr(lang, 'Cuve assignée', 'الخزان المعيّن')}
                </td>
                <td className="p-2.5 border-e border-zinc-200 text-zinc-700 font-semibold">
                  {op.type === 'ENTREE'
                    ? tr(lang, 'Entrée (+)', 'دخول (+)')
                    : tr(lang, 'Sortie (-)', 'خروج (-)')}
                </td>
                <td className={`p-2.5 font-mono font-bold tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                  {formatNumberLocalized(op.total_quantity || 0, lang)} {unitL}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start print-avoid-break">
        <div className="sm:col-span-6">
          {op.notes && (
            <div className="p-3.5 bg-zinc-100 border border-zinc-200 rounded-xl text-xs">
              <div className="flex items-center gap-1.5 font-bold text-black mb-1">
                <Info className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
                <span>{tr(lang, 'Observations :', 'ملاحظات :')}</span>
              </div>
              <p className="text-zinc-700">{op.notes}</p>
            </div>
          )}
        </div>
        <div className="sm:col-span-6 border border-zinc-300 rounded-xl overflow-hidden bg-white">
          <div className="a4-dark-bar bg-zinc-800 text-white px-4 py-2.5 flex items-baseline justify-between">
            <span className="text-[11px] font-black uppercase tracking-wider">
              {tr(lang, 'TOTAL GÉNÉRAL', 'المجموع العام')}
            </span>
            <span className="font-mono text-base font-black tabular-nums">
              {formatNumberLocalized(op.total_quantity || 0, lang)} {unitL}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function renderStockTransfer(op: any, lang: Language = 'fr') {
  return (
    <div className="space-y-4 bg-white text-black">
      <div className="grid grid-cols-2 gap-3.5 print-avoid-break">
        <A4InfoBlock label={tr(lang, 'Cuve Source (Origine)', 'خزان المصدر')}>
          <span className="font-mono font-black text-sm">
            {op.source_tank_code || tr(lang, 'Cuve Source', 'المصدر')}
          </span>
        </A4InfoBlock>
        <A4InfoBlock label={tr(lang, 'Cuve Destination (Réceptrice)', 'الخزان المستقبِل')}>
          <span className="font-mono font-black text-sm">
            {op.target_tank_code || tr(lang, 'Cuve Destination', 'الوجهة')}
          </span>
        </A4InfoBlock>
      </div>

      <div className="a4-dark-bar rounded-xl bg-zinc-800 text-white px-4 py-3.5 flex items-center justify-between print-avoid-break">
        <span className="text-xs font-black uppercase tracking-wider">
          {tr(lang, 'VOLUME TRANSFÉRÉ :', 'الكمية المحوّلة :')}
        </span>
        <span className="font-mono text-xl font-black tabular-nums">
          {formatNumberLocalized(op.total_quantity || 0, lang)} {tr(lang, 'Litres', 'لتر')}
        </span>
      </div>
    </div>
  );
}

// ==========================================
// 4. BON DE TRITURATION & RENDEMENT — A4 & TICKET
// ==========================================
function renderProductionTicket(batch: ProductionBatch, lang: Language = 'fr') {
  const isRtl = isRtlLang(lang);
  const inputUnit = batch.oil_input_unit || 'KG';
  const unitDisplay = inputUnit === 'L' ? tr(lang, 'L', 'ل') : tr(lang, 'KG', 'كغ');
  const unitKg = tr(lang, 'KG', 'كغ');
  const unitL = tr(lang, 'L', 'ل');
  const enteredQty =
    batch.oil_quantity_entered !== undefined && batch.oil_quantity_entered !== null
      ? batch.oil_quantity_entered
      : inputUnit === 'L'
      ? batch.oil_quantity_litres
      : batch.oil_quantity_kg;

  return (
    <div className="space-y-4 bg-white text-black">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Producteur / Client', 'الفلاح / الحريف')}>
          <span className="font-black text-sm">
            {batch.party_name} {batch.party_code ? `(${batch.party_code})` : ''}
          </span>
        </A4PartyCard>
        <A4InfoBlock label={tr(lang, 'Bon Réception Olives lié', 'وصل استلام الزيتون المرتبط')}>
          <span className="font-mono font-bold text-sm">{batch.reception_ticket}</span>
        </A4InfoBlock>
      </div>

      <div className="print-avoid-break">
        <A4SectionHeading
          title={tr(lang, 'Production & Rendement', 'الكميات المستخرجة والمردود')}
        />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
          <A4MetricCell
            label={tr(lang, 'Olives Net', 'صافي الزيتون')}
            value={`${formatNumberLocalized(batch.olives_net_kg || 0, lang)} ${unitKg}`}
          />
          <A4MetricCell
            label={tr(lang, 'Huile Saisie ({unit})', 'الكمية المدخلة ({unit})', { unit: unitDisplay })}
            value={`${formatNumberLocalized(enteredQty || 0, lang)} ${unitDisplay}`}
          />
          <A4MetricCell
            label={tr(lang, 'Huile (KG / L)', 'الزيت (كغ / لتر)')}
            value={`${formatNumberLocalized(batch.oil_quantity_kg || 0, lang)} ${unitKg} · ${formatNumberLocalized(batch.oil_quantity_litres || 0, lang)} ${unitL}`}
          />
          <A4MetricCell
            label={tr(lang, 'Rendement %', 'نسبة الاستخراج %')}
            value={`${batch.yield_percentage.toFixed(2)} %`}
            highlight
          />
        </div>
      </div>

      <div className="border border-zinc-300 rounded-lg overflow-hidden print-avoid-break">
        <table className={`w-full border-collapse text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
          <thead className="a4-dark-bar bg-zinc-800 text-white text-[10px] font-bold uppercase tracking-wider">
            <tr>
              <th className="py-2 px-3 border-e border-zinc-700">{tr(lang, 'Paramètre', 'البيان')}</th>
              <th className="py-2 px-3">{tr(lang, 'Valeur', 'القيمة')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            {parseMalaxeurNumbersFromBatch(batch).length > 0 && (
              <tr className="bg-white">
                <td className="p-2.5 border-e border-zinc-200 bg-zinc-50 font-bold text-zinc-700 w-1/2">
                  {tr(lang, 'Malaxeur(s)', 'المعلف / المعالف')}
                </td>
                <td className="p-2.5 font-mono font-bold">
                  {formatMalaxeursDisplay(parseMalaxeurNumbersFromBatch(batch), undefined, lang)}
                </td>
              </tr>
            )}
            <tr className="bg-white">
              <td className="p-2.5 border-e border-zinc-200 bg-zinc-50 font-bold text-zinc-700 w-1/2">
                {tr(lang, 'Rendement en Litres / 100 KG', 'المردود باللتر لكل 100 كغ زيتون')}
              </td>
              <td className="p-2.5 font-mono font-bold tabular-nums">
                {batch.yield_litres_per_100kg.toFixed(2)} {tr(lang, 'L / 100 KG', 'ل / 100 كغ')}
              </td>
            </tr>
            <tr className="bg-zinc-50/50">
              <td className="p-2.5 border-e border-zinc-200 bg-zinc-50 font-bold text-zinc-700">
                {tr(lang, "Destination de l'huile", 'وجهة الزيت')}
              </td>
              <td className="p-2.5 font-bold">
                {batch.oil_destination === 'SORTIE_CLIENT'
                  ? tr(lang, 'Enlèvement par le producteur', 'استلمه الفلاح مباشرة')
                  : batch.oil_destination === 'STOCKAGE_CUVE'
                  ? tr(lang, 'Mise en Cuve ({tank})', 'إيداع بالخزان ({tank})', {
                      tank: batch.destination_tank_id || tr(lang, 'assignée', 'معيّن'),
                    })
                  : tr(lang, 'En attente de décision client', 'في انتظار قرار الحريف')}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function renderProductionTicketRP80(
  batch: ProductionBatch,
  settings: AppSettings,
  lang: Language = 'fr'
) {
  const inputUnit = batch.oil_input_unit || 'KG';
  const unitDisplay = inputUnit === 'L' ? tr(lang, 'L', 'ل') : tr(lang, 'KG', 'كغ');
  const unitKg = tr(lang, 'KG', 'كغ');
  const unitL = tr(lang, 'L', 'ل');
  const enteredQty =
    batch.oil_quantity_entered !== undefined && batch.oil_quantity_entered !== null
      ? batch.oil_quantity_entered
      : inputUnit === 'L'
      ? batch.oil_quantity_litres
      : batch.oil_quantity_kg;

  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-2 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, 'TICKET TRITURATION & HUILE', 'وصل عصر الزيتون والزيت')}
        titleAr="وصل عصر الزيتون والزيت"
        docNumber={batch.ticket_number}
        dateStr={formatTicketDate(batch.completed_at || batch.started_at, lang)}
        badgeText={
          batch.is_confirmed
            ? tr(lang, 'CONFIRMÉ', 'مؤكد')
            : tr(lang, 'EN COURS', 'جاري')
        }
        lang={lang}
      />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Producteur :', 'الفلاح :')} value={batch.party_name} bold lang={lang} />
        {batch.reception_ticket && (
          <ThermalRow label={tr(lang, 'Réception :', 'وصل الاستلام :')} value={batch.reception_ticket} nowrapValue lang={lang} />
        )}
        {parseMalaxeurNumbersFromBatch(batch).length > 0 && (
          <ThermalRow
            label={tr(lang, 'Malaxeur(s) :', 'المعلف :')}
            value={formatMalaxeursDisplay(parseMalaxeurNumbersFromBatch(batch), undefined, lang)}
            lang={lang}
          />
        )}
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Olives Net :', 'صافي الزيتون :')} value={`${formatNumberLocalized(batch.olives_net_kg || 0, lang)} ${unitKg}`} nowrapValue lang={lang} />
        <ThermalRow
          label={tr(lang, 'Quantité saisie ({unit}) :', 'الكمية المدخلة ({unit}) :', { unit: unitDisplay })}
          value={`${formatNumberLocalized(enteredQty || 0, lang)} ${unitDisplay}`}
          bold
          nowrapValue
          lang={lang}
        />
        <ThermalRow label={tr(lang, 'Huile (KG) :', 'الزيت (كغ) :')} value={`${formatNumberLocalized(batch.oil_quantity_kg || 0, lang)} ${unitKg}`} nowrapValue lang={lang} />
        <ThermalRow label={tr(lang, 'Huile (L) :', 'الزيت (لتر) :')} value={`${formatNumberLocalized(batch.oil_quantity_litres || 0, lang)} ${unitL}`} nowrapValue lang={lang} />
      </div>

      <div className="border-y-2 border-black py-1.5 my-1.5 space-y-1">
        <div className="flex justify-between items-baseline gap-2">
          <span className="text-[12px] font-black uppercase">
            {tr(lang, 'RENDEMENT (%) :', 'نسبة الاستخراج (%) :')}
          </span>
          <span className="font-mono text-[15px] font-black tabular-nums">
            {batch.yield_percentage.toFixed(2)} %
          </span>
        </div>
        <div className="flex justify-between items-baseline gap-2">
          <span className="text-[11px] font-bold">
            {tr(lang, 'Rendement (L/100kg) :', 'المردود (لتر/100 كغ) :')}
          </span>
          <span className="font-mono text-[13px] font-black tabular-nums">
            {batch.yield_litres_per_100kg.toFixed(2)} {tr(lang, 'L/100 KG', 'ل/100 كغ')}
          </span>
        </div>
      </div>

      <div className="text-center text-[11px] space-y-1 pt-0.5">
        <p className="font-bold text-black">
          {tr(lang, 'Opérateur :', 'المشغّل :')} {batch.operator || tr(lang, 'Huilerie', 'المعصرة')}
        </p>
        <p className="font-bold text-black">
          {tr(lang, 'Merci de votre confiance !', 'شكرا لثقتكم بمعصرتنا')}
        </p>
        {lang === 'fr' && (
          <p className="font-arabic font-bold text-[12px] text-black" dir="rtl">
            شكرا لثقتكم بمعصرتنا
          </p>
        )}
      </div>
    </div>
  );
}

// ==========================================
// 5. BON DE VENTE (BON-VTE) — A4 & TICKET
// ==========================================
function renderBonVenteA4(voucher: SalesVoucher, lang: Language = 'fr') {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const unitL = tr(lang, 'L', 'ل');
  const totalTnd = Number(voucher.total_price_tnd || 0);
  const paidTnd =
    voucher.paid_amount_tnd !== undefined && voucher.paid_amount_tnd !== null
      ? Number(voucher.paid_amount_tnd)
      : voucher.payment_status === 'PAYE'
      ? totalTnd
      : 0;
  const remainingTnd =
    voucher.remaining_amount_tnd !== undefined && voucher.remaining_amount_tnd !== null
      ? Math.max(0, Number(voucher.remaining_amount_tnd))
      : Math.max(0, Math.round((totalTnd - paidTnd) * 1000) / 1000);
  const hasNotesOrPaymentInfo = Boolean(voucher.notes || voucher.payment_status);

  const allocs = voucher.tank_allocations || [];
  const isCancelled = voucher.status === 'ANNULE';

  return (
    <div className="space-y-4 bg-white text-black">
      {isCancelled && (
        <div className="border-2 border-zinc-900 bg-zinc-100 px-3 py-2 rounded-lg text-center text-xs font-black uppercase tracking-wider text-black">
          {tr(lang, 'BON ANNULÉ — STOCK RÉTABLI', 'وصل ملغى — تم إرجاع المخزون')}
        </div>
      )}
      {/* Reference-style Client Tab Card */}
      <div className="max-w-md">
        <A4PartyCard tabLabel={tr(lang, 'Client', 'الحريف')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Nom :', 'الاسم :')} </span>
              <strong className="font-black text-sm">{voucher.client_name}</strong>
            </div>
            {voucher.client_phone && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Tél. :', 'الهاتف :')} </span>
                <span className="font-mono font-bold tabular-nums" dir="ltr">
                  {voucher.client_phone}
                </span>
              </div>
            )}
            {voucher.client_id_number && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'CIN / ID :', 'رقم الهوية :')} </span>
                <span className="font-mono font-bold tabular-nums">{voucher.client_id_number}</span>
              </div>
            )}
            {voucher.tax_id && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Matricule Fiscal :', 'المعرّف الجبائي :')} </span>
                <span className="font-mono font-bold tabular-nums">{voucher.tax_id}</span>
              </div>
            )}
            {allocs.length > 0 && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Cuves / Piles :', 'الخزانات :')} </span>
                <span className="font-mono font-bold">
                  {allocs
                    .map((a) => `${a.tank_code || a.tank_name || a.tank_id} (${Number(a.quantity).toFixed(3)} ${unitL})`)
                    .join(', ')}
                </span>
              </div>
            )}
          </div>
        </A4PartyCard>
      </div>

      {/* Items Table — Compact dark charcoal header, crisp rows & tabular numbers */}
      <div className="border border-zinc-300 rounded-lg overflow-hidden">
        <table
          className={`w-full border-collapse text-xs bg-white text-black ${
            isRtl ? 'text-right' : 'text-left'
          }`}
        >
          <thead className="a4-dark-bar bg-zinc-800 text-white font-bold uppercase text-[10px] tracking-wider">
            <tr>
              <th className="py-2.5 px-3 border-e border-zinc-700 w-10 text-center">#</th>
              <th className="py-2.5 px-3 border-e border-zinc-700">
                {tr(lang, 'Désignation', 'البيان / الصنف')}
              </th>
              <th className={`py-2.5 px-3 border-e border-zinc-700 ${isRtl ? 'text-left' : 'text-right'}`}>
                {tr(lang, 'Quantité', 'الكمية')}
              </th>
              <th className={`py-2.5 px-3 border-e border-zinc-700 ${isRtl ? 'text-left' : 'text-right'}`}>
                {tr(lang, 'Prix Unitaire ({cur})', 'سعر الوحدة ({cur})', { cur })}
              </th>
              <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                {tr(lang, 'Montant Total ({cur})', 'المبلغ الجملي ({cur})', { cur })}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            {(voucher.items || []).map((item, idx) => (
              <tr key={idx} className={idx % 2 === 1 ? 'bg-zinc-50' : 'bg-white'}>
                <td className="p-2.5 border-e border-zinc-200 text-center font-mono text-zinc-500 tabular-nums">
                  {idx + 1}
                </td>
                <td className="p-2.5 border-e border-zinc-200 font-bold text-black">
                  {item.designation}
                </td>
                <td
                  className={`p-2.5 border-e border-zinc-200 font-mono tabular-nums text-black ${
                    isRtl ? 'text-left' : 'text-right'
                  }`}
                >
                  {Number(item.quantity).toFixed(3)}
                </td>
                <td
                  className={`p-2.5 border-e border-zinc-200 font-mono tabular-nums text-black ${
                    isRtl ? 'text-left' : 'text-right'
                  }`}
                >
                  {Number(item.unit_price_tnd).toFixed(3)}
                </td>
                <td
                  className={`p-2.5 font-mono font-bold tabular-nums text-black ${
                    isRtl ? 'text-left' : 'text-right'
                  }`}
                >
                  {Number(item.total_price_tnd).toFixed(3)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Bottom 2-Column Block: Left Info/Notes + Right Totals Box */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start print-avoid-break">
        <div className="sm:col-span-6">
          {hasNotesOrPaymentInfo && (
            <div className="p-3.5 bg-zinc-100 border border-zinc-200 rounded-xl text-xs text-black space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-black">
                <Info className="w-3.5 h-3.5 text-zinc-800 shrink-0" />
                <span>{tr(lang, 'Informations de règlement :', 'تفاصيل الخلاص والملاحظات :')}</span>
              </div>
              <p className="text-zinc-700 ps-5">
                {tr(lang, 'Statut :', 'حالة الدفع :')}{' '}
                <strong className="text-black">
                  {formatPaymentStatusLabel(voucher.payment_status, lang)}
                </strong>
              </p>
              {voucher.notes && <p className="text-zinc-700 ps-5">{voucher.notes}</p>}
            </div>
          )}
        </div>

        <div className="sm:col-span-6 border border-zinc-300 rounded-xl overflow-hidden bg-white text-black">
          {(paidTnd > 0.001 || voucher.payment_status === 'PARTIEL') && (
            <>
              <div className="px-3.5 py-2 border-b border-zinc-200 flex items-baseline justify-between gap-3 text-xs">
                <span className="font-semibold text-zinc-700">
                  {tr(lang, 'Sous-total Vente', 'المبلغ الجملي :')}
                </span>
                <span className="font-mono font-bold tabular-nums text-black">
                  {totalTnd.toFixed(3)} {cur}
                </span>
              </div>
              <div className="px-3.5 py-2 border-b border-zinc-200 flex items-baseline justify-between gap-3 text-xs">
                <span className="font-semibold text-zinc-700">
                  {tr(lang, 'Déjà Payé', 'المبلغ المدفوع :')}
                </span>
                <span className="font-mono font-bold tabular-nums text-black">
                  {paidTnd.toFixed(3)} {cur}
                </span>
              </div>
              <div className="px-3.5 py-2 border-b border-zinc-200 bg-zinc-50 flex items-baseline justify-between gap-3 text-xs">
                <span className="font-bold text-black">
                  {tr(lang, 'Reste à Payer', 'المبلغ المتبقي :')}
                </span>
                <span className="font-mono font-black tabular-nums text-black">
                  {remainingTnd.toFixed(3)} {cur}
                </span>
              </div>
            </>
          )}
          <div className="a4-dark-bar px-3.5 py-2.5 bg-zinc-800 text-white flex items-baseline justify-between gap-3">
            <span className="text-[11px] font-black uppercase tracking-wider">
              {tr(lang, 'Montant Total', 'المبلغ الجملي')}
            </span>
            <span className="font-mono text-base font-black tabular-nums">
              {totalTnd.toFixed(3)} {cur}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function renderBonVenteRP80(voucher: SalesVoucher, settings: AppSettings, lang: Language = 'fr') {
  const totalTnd = Number(voucher.total_price_tnd || 0);
  const paidTnd =
    voucher.paid_amount_tnd !== undefined && voucher.paid_amount_tnd !== null
      ? Number(voucher.paid_amount_tnd)
      : voucher.payment_status === 'PAYE'
      ? totalTnd
      : 0;
  const remainingTnd =
    voucher.remaining_amount_tnd !== undefined && voucher.remaining_amount_tnd !== null
      ? Math.max(0, Number(voucher.remaining_amount_tnd))
      : Math.max(0, Math.round((totalTnd - paidTnd) * 1000) / 1000);
  const cur = tr(lang, 'TND', 'د.ت');
  const unitL = tr(lang, 'L', 'ل');
  const isCancelled = voucher.status === 'ANNULE';
  const allocs = voucher.tank_allocations || [];
  const badgeText = isCancelled
    ? tr(lang, 'ANNULÉ', 'ملغى')
    : formatPaymentStatusLabel(voucher.payment_status, lang).toUpperCase();

  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-2 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, 'BON DE VENTE', 'وصل بيع')}
        titleAr="وصل بيع"
        docNumber={voucher.doc_number}
        dateStr={formatTicketDate(voucher.date, lang)}
        badgeText={badgeText}
        lang={lang}
      />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Client :', 'الحريف :')} value={voucher.client_name} bold lang={lang} />
        {voucher.client_phone && (
          <ThermalRow label={tr(lang, 'Téléphone :', 'الهاتف :')} value={voucher.client_phone} nowrapValue lang={lang} />
        )}
        {voucher.client_id_number && (
          <ThermalRow label={tr(lang, 'N° ID :', 'رقم الهوية :')} value={voucher.client_id_number} nowrapValue lang={lang} />
        )}
        {voucher.tax_id && (
          <ThermalRow label={tr(lang, 'Mat. Fiscal :', 'المعرف الجبائي :')} value={voucher.tax_id} nowrapValue lang={lang} />
        )}
        {allocs.length > 0 && (
          <ThermalRow
            label={tr(lang, 'Cuves :', 'الخزانات :')}
            value={allocs
              .map((a) => `${a.tank_code || a.tank_name || tr(lang, 'Cuve', 'خزان')}:${Number(a.quantity).toFixed(3)}${unitL}`)
              .join(' | ')}
            lang={lang}
          />
        )}
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />

      <div className="space-y-2">
        <div className="flex justify-between text-[11px] font-black uppercase border-b border-black pb-1">
          <span>{tr(lang, 'Article / Détail', 'الصنف / التفاصيل')}</span>
          <span>{tr(lang, 'Total ({cur})', 'المجموع ({cur})', { cur })}</span>
        </div>
        {(voucher.items || []).map((item, idx) => (
          <div key={idx} className="space-y-0.5 border-b border-dotted border-black pb-1.5 last:border-b-0">
            <div className="font-black text-[12px] text-black break-words">{item.designation}</div>
            <div className="flex justify-between items-baseline text-[11px] font-mono text-black">
              <span>
                {Number(item.quantity).toFixed(3)} x {Number(item.unit_price_tnd).toFixed(3)}
              </span>
              <span className="font-black text-[12px] tabular-nums">
                {Number(item.total_price_tnd).toFixed(3)} {cur}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="border-y-2 border-black py-2 my-2 space-y-1">
        <div className="flex justify-between items-baseline gap-2">
          <span className="text-[13px] font-black uppercase">
            {tr(lang, 'TOTAL À PAYER :', 'المبلغ الجملي :')}
          </span>
          <span className="font-mono text-[16px] font-black whitespace-nowrap tabular-nums">
            {totalTnd.toFixed(3)} {cur}
          </span>
        </div>
        {(paidTnd > 0.001 || voucher.payment_status === 'PARTIEL') && remainingTnd > 0.001 && (
          <>
            <ThermalRow
              label={tr(lang, 'Déjà payé :', 'المدفوع :')}
              value={`${paidTnd.toFixed(3)} ${cur}`}
              nowrapValue
              lang={lang}
            />
            <ThermalRow
              label={tr(lang, 'Reste dû :', 'المتبقي :')}
              value={`${remainingTnd.toFixed(3)} ${cur}`}
              bold
              nowrapValue
              lang={lang}
            />
          </>
        )}
      </div>

      {voucher.notes && (
        <div className="text-[11px] text-black break-words mb-1.5">
          <span className="font-bold">{tr(lang, 'Obs :', 'ملاحظة :')}</span> {voucher.notes}
        </div>
      )}

      <div className="text-center text-[11px] space-y-1 pt-1">
        <p className="font-bold text-black">
          {tr(lang, 'Opérateur :', 'المشغّل :')} {voucher.operator || tr(lang, 'Huilerie', 'المعصرة')}
        </p>
        <div className="pt-3 border-b border-dashed border-black mx-4" />
        <p className="text-[10.5px] font-semibold text-black">
          {tr(lang, 'Signature & Cachet', 'الختم والإمضاء')}
        </p>
        <p className="font-bold text-black">
          {tr(lang, 'Merci de votre confiance !', 'شكرا لتعاملكم مع معصرتنا')}
        </p>
        {lang === 'fr' && (
          <p className="font-arabic font-bold text-[12px] text-black" dir="rtl">
            شكرا لتعاملكم مع معصرتنا
          </p>
        )}
      </div>
    </div>
  );
}

// ==========================================
// 6. VENTE DES GRIGNONS — A4 & TICKET
// ==========================================
function renderGrignonSale(sale: GrignonSale, lang: Language = 'fr') {
  const isRtl = isRtlLang(lang);
  const unitPriceKg = resolveGrignonPricePerKg(sale);
  const netKg = Number(sale.net_weight_kg || 0);
  const totalTnd = Number(sale.total_price_tnd || 0);
  const unitKg = tr(lang, 'KG', 'كغ');
  const cur = tr(lang, 'TND', 'د.ت');

  return (
    <div className="space-y-4 bg-white text-black">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Acheteur / Usine', 'المشتري / المعمل')}>
          <span className="font-black text-sm">{sale.buyer_name}</span>
        </A4PartyCard>
        <A4InfoBlock label={tr(lang, 'Matricule Camion / Chauffeur', 'ترقيم الشاحنة / السائق')}>
          <span className="font-mono font-bold">
            {sale.truck_plate || tr(lang, 'Non renseigné', 'غير محدد')}
            {sale.driver_name ? ` (${sale.driver_name})` : ''}
          </span>
        </A4InfoBlock>
      </div>

      <div className="print-avoid-break space-y-4">
        <div>
          <A4SectionHeading
            title={tr(lang, 'Pesée & Facturation', 'تفاصيل الوزن والمحاسبة')}
          />
          <div className="grid grid-cols-3 gap-3 text-center">
            <A4MetricCell
              label={tr(lang, 'Poids Brut', 'الوزن الجملي')}
              value={`${formatNumberLocalized(Number(sale.gross_weight_kg || 0), lang)} ${unitKg}`}
            />
            <A4MetricCell
              label={tr(lang, 'Tare Camion', 'وزن الشاحنة فارغة')}
              value={`${formatNumberLocalized(Number(sale.tare_weight_kg || 0), lang)} ${unitKg}`}
            />
            <A4MetricCell
              label={tr(lang, 'Poids Net Chargé', 'الوزن الصافي المحمّل')}
              value={`${formatNumberLocalized(netKg, lang)} ${unitKg}`}
              highlight
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
          <div className="sm:col-span-6">
            <div className="p-3.5 bg-zinc-100 border border-zinc-200 rounded-xl text-xs space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-black">
                <Info className="w-3.5 h-3.5 text-zinc-800 shrink-0" />
                <span>{tr(lang, 'Conditions de paiement :', 'شروط الخلاص والملاحظات :')}</span>
              </div>
              <p className="text-zinc-700 ps-5">
                {tr(lang, 'Mode de règlement :', 'طريقة الخلاص :')}{' '}
                <strong className="text-black">{formatPaymentModeFr(sale.payment_mode, lang)}</strong>
              </p>
              {sale.notes && <p className="text-zinc-700 ps-5">{sale.notes}</p>}
            </div>
          </div>

          <div className="sm:col-span-6 border border-zinc-300 rounded-xl overflow-hidden bg-white">
            <div className="px-3.5 py-2 border-b border-zinc-200 flex justify-between text-xs">
              <span className="text-zinc-600 font-semibold">
                {tr(lang, 'Prix unitaire par KG', 'السعر للكيلوغرام')}
              </span>
              <span className="font-mono font-bold tabular-nums">
                {unitPriceKg.toFixed(3)} {cur}/{unitKg}
              </span>
            </div>
            <div className="a4-dark-bar px-3.5 py-2.5 bg-zinc-800 text-white flex items-baseline justify-between gap-3">
              <span className="text-[11px] font-black uppercase tracking-wider">
                {tr(lang, 'TOTAL À RÉGLER', 'المبلغ الجملي')}
              </span>
              <span className="font-mono text-base font-black tabular-nums">
                {totalTnd.toFixed(3)} {cur}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function renderGrignonSaleRP80(sale: GrignonSale, settings: AppSettings, lang: Language = 'fr') {
  const unitPriceKg = resolveGrignonPricePerKg(sale);
  const grossKg = Number(sale.gross_weight_kg || 0);
  const tareKg = Number(sale.tare_weight_kg || 0);
  const netKg = Number(sale.net_weight_kg || 0);
  const totalTnd = Number(sale.total_price_tnd || 0);
  const statusLabel = formatPaymentStatusLabel(sale.payment_status, lang).toUpperCase();
  const unitKg = tr(lang, 'kg', 'كغ');
  const unitKgUpper = tr(lang, 'KG', 'كغ');
  const cur = tr(lang, 'TND', 'د.ت');

  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-1.5 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, 'BON VENTE GRIGNONS', 'وصل بيع الفيتورة')}
        titleAr="وصل بيع الفيتورة"
        docNumber={sale.doc_number}
        dateStr={formatTicketDate(sale.date, lang)}
        badgeText={statusLabel}
        lang={lang}
      />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Acheteur :', 'المشتري :')} value={sale.buyer_name} bold lang={lang} />
        {sale.truck_plate && (
          <ThermalRow label={tr(lang, 'Matricule :', 'الترقيم :')} value={sale.truck_plate} bold nowrapValue lang={lang} />
        )}
        {sale.driver_name && <ThermalRow label={tr(lang, 'Chauffeur :', 'السائق :')} value={sale.driver_name} lang={lang} />}
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Poids Brut :', 'الوزن الجملي :')} value={`${formatNumberLocalized(grossKg, lang)} ${unitKg}`} nowrapValue lang={lang} />
        <ThermalRow label={tr(lang, 'Tare :', 'الفارغ :')} value={`${formatNumberLocalized(tareKg, lang)} ${unitKg}`} nowrapValue lang={lang} />
        <div className="flex justify-between items-baseline gap-2 pt-1 mt-1 border-t border-black">
          <span className="text-[12px] font-black uppercase">
            {tr(lang, 'POIDS NET :', 'الوزن الصافي :')}
          </span>
          <span className="font-mono text-[15px] font-black whitespace-nowrap tabular-nums">
            {formatNumberLocalized(netKg, lang)} {unitKgUpper}
          </span>
        </div>
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />

      <div className="space-y-0.5">
        <ThermalRow
          label={tr(lang, 'Prix / kg :', 'السعر / كغ :')}
          value={`${unitPriceKg.toFixed(3)} ${cur}/${unitKg}`}
          nowrapValue
          lang={lang}
        />
        <ThermalRow label={tr(lang, 'Règlement :', 'الخلاص :')} value={formatPaymentModeFr(sale.payment_mode, lang)} lang={lang} />
      </div>

      <div className="border-y-2 border-black py-1.5 my-2 flex justify-between items-baseline gap-2">
        <span className="text-[13px] font-black uppercase">{tr(lang, 'TOTAL :', 'المجموع :')}</span>
        <span className="font-mono text-[16px] font-black whitespace-nowrap tabular-nums">
          {totalTnd.toFixed(3)} {cur}
        </span>
      </div>

      {sale.notes && (
        <div className="text-[11px] text-black break-words mb-1.5">
          <span className="font-bold">{tr(lang, 'Obs:', 'ملاحظة:')}</span> {sale.notes}
        </div>
      )}

      <div className="text-center text-[11px] space-y-1 pt-0.5">
        <p className="font-bold text-black">
          {tr(lang, 'Opérateur :', 'المشغّل :')} {sale.operator || tr(lang, 'Huilerie', 'المعصرة')}
        </p>
        <div className="pt-3 border-b border-dashed border-black mx-4" />
        <p className="text-[10.5px] font-semibold text-black">
          {tr(lang, 'Signature / Cachet', 'الإمضاء / الختم')}
        </p>
        <p className="font-bold text-black">
          {tr(lang, 'Merci de votre confiance !', 'شكرا لثقتكم بمعصرتنا')}
        </p>
        {lang === 'fr' && (
          <p className="font-arabic font-bold text-[12px] text-black" dir="rtl">
            شكرا لثقتكم بمعصرتنا
          </p>
        )}
      </div>
    </div>
  );
}

// ==========================================
// 7. RELEVÉ PRODUCTEUR (SYNTHÈSE) — A4 & TICKET
// ==========================================
function renderClientStatement(clientSummary: any, lang: Language = 'fr') {
  return (
    <div className="space-y-4 bg-white text-black">
      <div className="max-w-md">
        <A4PartyCard tabLabel={tr(lang, 'Client / Producteur', 'الحريف / الفلاح')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Nom :', 'الاسم :')} </span>
              <strong className="font-black text-sm">{clientSummary.party_name}</strong>
            </div>
            {clientSummary.party_code && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Code Client :', 'المعرّف :')} </span>
                <span className="font-mono font-bold">{clientSummary.party_code}</span>
              </div>
            )}
          </div>
        </A4PartyCard>
      </div>

      <div className="grid grid-cols-3 gap-3 text-center print-avoid-break">
        <A4MetricCell
          label={tr(lang, 'Total Olives Apportées', 'إجمالي الزيتون المورّد')}
          value={`${formatNumberLocalized(clientSummary.total_olives_kg || 0, lang)} ${tr(lang, 'KG', 'كغ')}`}
        />
        <A4MetricCell
          label={tr(lang, 'Huile Totale Extraite', 'إجمالي الزيت المستخرج')}
          value={`${formatNumberLocalized(clientSummary.total_oil_litres || 0, lang)} ${tr(lang, 'L', 'ل')}`}
          highlight
        />
        <A4MetricCell
          label={tr(lang, 'Rendement Moyen', 'متوسط المردود')}
          value={`${clientSummary.average_yield_percent?.toFixed(2) || '0.00'} %`}
        />
      </div>
    </div>
  );
}

// ==========================================
// 8. BON D'ACHAT DIRECT — A4 & TICKET
// ==========================================
function renderPurchaseReceipt(purchase: any, lang: Language = 'fr') {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const unitLabel =
    purchase.item_type === 'OLIVES' ? tr(lang, 'KG', 'كغ') : tr(lang, 'L', 'ل');
  const productLabel =
    purchase.item_type === 'OLIVES'
      ? tr(lang, 'Olives en Vrac', 'زيتون سائب')
      : tr(lang, 'Huile d’Olive en Vrac', 'زيت زيتون سائب');

  return (
    <div className="space-y-4 bg-white text-black">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Fournisseur / Agriculteur', 'المزوّد / الفلاح')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Nom :', 'الاسم :')} </span>
              <strong className="font-black text-sm">{purchase.supplier_name}</strong>
            </div>
            {purchase.supplier_phone && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Tél. :', 'الهاتف :')} </span>
                <span className="font-mono font-bold tabular-nums" dir="ltr">
                  {purchase.supplier_phone}
                </span>
              </div>
            )}
          </div>
        </A4PartyCard>

        <A4InfoBlock label={tr(lang, 'Nature & Règlement', 'طبيعة البضاعة وطريقة الدفع')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Produit :', 'البضاعة :')} </span>
              <strong className="font-bold">{productLabel}</strong>
            </div>
            <div>
              <span className="text-zinc-600">{tr(lang, 'Mode :', 'الدفع :')} </span>
              <strong className="font-bold">{formatPaymentModeFr(purchase.payment_mode, lang)}</strong>
            </div>
          </div>
        </A4InfoBlock>
      </div>

      <div className="border border-zinc-300 rounded-lg overflow-hidden print-avoid-break">
        <table className={`w-full border-collapse text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
          <thead className="a4-dark-bar bg-zinc-800 text-white text-[10px] font-bold uppercase tracking-wider">
            <tr>
              <th className="py-2.5 px-3 border-e border-zinc-700">{tr(lang, 'Désignation', 'البضاعة')}</th>
              <th className={`py-2.5 px-3 border-e border-zinc-700 ${isRtl ? 'text-left' : 'text-right'}`}>
                {tr(lang, 'Quantité Achetée', 'الكمية المشتراة')}
              </th>
              <th className={`py-2.5 px-3 border-e border-zinc-700 ${isRtl ? 'text-left' : 'text-right'}`}>
                {tr(lang, 'Prix Unitaire ({cur})', 'سعر الوحدة ({cur})', { cur })}
              </th>
              <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                {tr(lang, 'Montant Total ({cur})', 'المبلغ الجملي ({cur})', { cur })}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className="bg-white">
              <td className="p-2.5 border-e border-zinc-200 font-bold">{productLabel}</td>
              <td className={`p-2.5 border-e border-zinc-200 font-mono tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                {formatNumberLocalized(purchase.quantity || 0, lang)} {unitLabel}
              </td>
              <td className={`p-2.5 border-e border-zinc-200 font-mono tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                {purchase.unit_price_tnd?.toFixed(3)}
              </td>
              <td className={`p-2.5 font-mono font-bold tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                {purchase.total_price_tnd?.toFixed(3)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start print-avoid-break">
        <div className="sm:col-span-6">
          {purchase.notes && (
            <div className="p-3.5 bg-zinc-100 border border-zinc-200 rounded-xl text-xs">
              <div className="flex items-center gap-1.5 font-bold text-black mb-1">
                <Info className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
                <span>{tr(lang, 'Observations :', 'ملاحظة :')}</span>
              </div>
              <p className="text-zinc-700 ps-5">{purchase.notes}</p>
            </div>
          )}
        </div>
        <div className="sm:col-span-6 border border-zinc-300 rounded-xl overflow-hidden bg-white">
          <div className="a4-dark-bar px-3.5 py-2.5 bg-zinc-800 text-white flex items-baseline justify-between gap-3">
            <span className="text-[11px] font-black uppercase tracking-wider">
              {tr(lang, 'TOTAL À PAYER', 'المبلغ الجملي للدفع')}
            </span>
            <span className="font-mono text-base font-black tabular-nums">
              {purchase.total_price_tnd?.toFixed(3)} {cur}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function renderPurchaseReceiptRP80(
  purchase: PurchaseBatch,
  settings: AppSettings,
  lang: Language = 'fr'
) {
  const cur = tr(lang, 'TND', 'د.ت');
  const unitLabel =
    purchase.item_type === 'OLIVES' ? tr(lang, 'KG', 'كغ') : tr(lang, 'L', 'ل');
  const unitPriceSuffix =
    purchase.item_type === 'OLIVES'
      ? tr(lang, 'TND/kg', 'د.ت/كغ')
      : tr(lang, 'TND/L', 'د.ت/ل');
  const productLabel =
    purchase.item_type === 'OLIVES'
      ? tr(lang, 'Olives en vrac', 'زيتون سائب')
      : tr(lang, "Huile d'olive en vrac", 'زيت زيتون سائب');
  const qty = Number(purchase.quantity || 0);
  const unitPrice = Number(purchase.unit_price_tnd || 0);
  const totalTnd = Number(purchase.total_price_tnd || 0);
  const statusLabel = formatPaymentStatusLabel(purchase.payment_status, lang).toUpperCase();

  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-1.5 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, "BON D'ACHAT HUILERIE", 'وصل شراء للمعصرة')}
        titleAr="وصل شراء للمعصرة"
        docNumber={purchase.doc_number}
        dateStr={formatTicketDate(purchase.date, lang)}
        badgeText={statusLabel}
        lang={lang}
      />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Fournisseur :', 'المزوّد :')} value={purchase.supplier_name} bold lang={lang} />
        {purchase.supplier_phone && (
          <ThermalRow label={tr(lang, 'Téléphone :', 'الهاتف :')} value={purchase.supplier_phone} nowrapValue lang={lang} />
        )}
      </div>

      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Produit :', 'المادة :')} value={productLabel} bold lang={lang} />
        <ThermalRow
          label={tr(lang, 'Quantité :', 'الكمية :')}
          value={`${formatNumberLocalized(qty, lang)} ${unitLabel}`}
          bold
          nowrapValue
          lang={lang}
        />
        <ThermalRow
          label={tr(lang, 'Prix Unit. :', 'سعر الوحدة :')}
          value={`${unitPrice.toFixed(3)} ${unitPriceSuffix}`}
          nowrapValue
          lang={lang}
        />
        <ThermalRow label={tr(lang, 'Règlement :', 'الخلاص :')} value={formatPaymentModeFr(purchase.payment_mode, lang)} lang={lang} />
      </div>

      <div className="border-y-2 border-black py-1.5 my-2 flex justify-between items-baseline gap-2">
        <span className="text-[13px] font-black uppercase">
          {tr(lang, 'TOTAL ACHAT :', 'إجمالي الشراء :')}
        </span>
        <span className="font-mono text-[16px] font-black whitespace-nowrap tabular-nums">
          {totalTnd.toFixed(3)} {cur}
        </span>
      </div>

      {purchase.notes && (
        <div className="text-[11px] text-black break-words mb-1.5">
          <span className="font-bold">{tr(lang, 'Obs:', 'ملاحظة:')}</span> {purchase.notes}
        </div>
      )}

      <div className="text-center text-[11px] space-y-1 pt-0.5">
        <p className="font-bold text-black">
          {tr(lang, 'Opérateur :', 'المشغّل :')} {purchase.operator || tr(lang, 'Huilerie', 'المعصرة')}
        </p>
        <div className="pt-3 border-b border-dashed border-black mx-4" />
        <p className="text-[10.5px] font-semibold text-black">
          {tr(lang, 'Signature Fournisseur & Cachet', 'إمضاء المزوّد والختم')}
        </p>
        <p className="font-bold text-black">
          {tr(lang, 'Merci de votre confiance !', 'شكرا لتعاملكم مع معصرتنا')}
        </p>
        {lang === 'fr' && (
          <p className="font-arabic font-bold text-[12px] text-black" dir="rtl">
            شكرا لتعاملكم مع معصرتنا
          </p>
        )}
      </div>
    </div>
  );
}

// ==========================================
// 9. AVANCE SUR SALAIRE — A4 & TICKET
// ==========================================
function renderSalaryAdvance(adv: SalaryAdvance, lang: Language = 'fr') {
  const cur = tr(lang, 'TND', 'د.ت');
  return (
    <div className="space-y-4 bg-white text-black">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Employé / Bénéficiaire', 'العامل / المستفيد')}>
          <span className="font-black text-sm">{adv.employee_name}</span>
        </A4PartyCard>
        <A4InfoBlock label={tr(lang, 'Période & Versement', 'الشهر وطريقة الدفع')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Période :', 'الفترة :')} </span>
              <span className="font-mono font-bold tabular-nums">
                {formatTicketDate(adv.advance_date || adv.created_at, lang)} ({adv.period_month})
              </span>
            </div>
            <div>
              <span className="text-zinc-600">{tr(lang, 'Mode :', 'الطريقة :')} </span>
              <span className="font-bold">{formatPaymentModeFr(adv.payment_mode, lang)}</span>
            </div>
          </div>
        </A4InfoBlock>
      </div>

      <div className="a4-dark-bar rounded-xl bg-zinc-800 text-white p-4 flex items-center justify-between gap-4 print-avoid-break">
        <div>
          <span className="text-[11px] font-black uppercase tracking-wider block">
            {tr(lang, "Montant de l'Avance Versée", 'مبلغ التسبقة المدفوع')}
          </span>
          {adv.operator && (
            <span className="text-[10.5px] text-zinc-300 font-mono">
              {tr(lang, 'Opérateur :', 'المشغّل :')} {adv.operator}
            </span>
          )}
        </div>
        <span className="font-mono text-2xl font-black tabular-nums">
          {Number(adv.amount_tnd).toFixed(3)} {cur}
        </span>
      </div>

      {adv.notes && (
        <div className="p-3.5 bg-zinc-100 border border-zinc-200 rounded-xl text-xs print-avoid-break">
          <div className="flex items-center gap-1.5 font-bold text-black mb-0.5">
            <Info className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
            <span>{tr(lang, 'Observations :', 'ملاحظات :')}</span>
          </div>
          <p className="text-zinc-700 ps-5">{adv.notes}</p>
        </div>
      )}
    </div>
  );
}

function renderSalaryAdvanceRP80(
  adv: SalaryAdvance,
  settings: AppSettings,
  lang: Language = 'fr'
) {
  const cur = tr(lang, 'TND', 'د.ت');
  const statusLabel = adv.is_settled
    ? tr(lang, 'DÉDUIT / SOLDÉ', 'مخصومة / خالصة')
    : tr(lang, 'EN COURS', 'جارية');
  const amountTnd = Number(adv.amount_tnd || 0);

  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-1.5 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, "BON D'AVANCE SALAIRE", 'وصل تسبقة على الأجرة')}
        titleAr="وصل تسبقة على الأجرة"
        docNumber={adv.doc_number}
        dateStr={formatTicketDate(adv.advance_date || adv.created_at, lang)}
        badgeText={statusLabel}
        lang={lang}
      />

      <div className="space-y-0.5">
        <ThermalRow label={tr(lang, 'Employé :', 'العامل :')} value={adv.employee_name} bold lang={lang} />
        <ThermalRow label={tr(lang, 'Période :', 'الشهر :')} value={adv.period_month} nowrapValue lang={lang} />
        <ThermalRow label={tr(lang, 'Mode :', 'الطريقة :')} value={formatPaymentModeFr(adv.payment_mode, lang)} lang={lang} />
        <ThermalRow label={tr(lang, 'Opérateur :', 'المشغّل :')} value={adv.operator || tr(lang, 'Huilerie', 'المعصرة')} lang={lang} />
      </div>

      <div className="border-y-2 border-black py-1.5 my-2 flex justify-between items-baseline gap-2">
        <span className="text-[13px] font-black uppercase">
          {tr(lang, 'AVANCE VERSÉE :', 'التسبقة المدفوعة :')}
        </span>
        <span className="font-mono text-[16px] font-black whitespace-nowrap tabular-nums">
          {amountTnd.toFixed(3)} {cur}
        </span>
      </div>

      {adv.notes && (
        <div className="text-[11px] text-black break-words mb-1.5">
          <span className="font-bold">{tr(lang, 'Motif :', 'السبب :')}</span> {adv.notes}
        </div>
      )}

      <div className="text-center text-[11px] space-y-1 pt-0.5">
        <div className="pt-3 border-b border-dashed border-black mx-4" />
        <p className="text-[10.5px] font-semibold text-black">
          {tr(lang, "Signature de l'Employé (Pour acquit)", 'إمضاء العامل بالاستلام')}
        </p>
        {lang === 'fr' && (
          <p className="font-arabic font-bold text-[12px] text-black" dir="rtl">
            إمضاء العامل بالاستلام
          </p>
        )}
      </div>
    </div>
  );
}

// ==========================================
// 10. RELEVÉ CLIENT OLIVES — FORMAT A4
// ==========================================
function renderCustomerFinancialStatementA4(
  stmt: CustomerAccountStatementData,
  lang: Language = 'fr'
) {
  const cur = tr(lang, 'TND', 'د.ت');
  const unitKg = tr(lang, 'KG', 'كغ');
  const periodLabel =
    stmt.startDate || stmt.endDate
      ? `${stmt.startDate ? formatTicketDate(stmt.startDate, lang) : '...'} → ${
          stmt.endDate ? formatTicketDate(stmt.endDate, lang) : '...'
        }`
      : tr(lang, 'Toutes les dates', 'جميع الفترات');

  return (
    <div className="space-y-4 bg-white text-black">
      {/* Customer & Period Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Client / Producteur', 'الحريف / الفلاح')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Nom :', 'الاسم :')} </span>
              <strong className="font-black text-sm">
                {stmt.party.name} ({stmt.party.code})
              </strong>
            </div>
            {stmt.party.phone && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Tél. :', 'الهاتف :')} </span>
                <span className="font-mono font-bold tabular-nums" dir="ltr">
                  {stmt.party.phone}
                </span>
              </div>
            )}
          </div>
        </A4PartyCard>

        <A4InfoBlock label={tr(lang, 'Période sélectionnée', 'الفترة المختارة')}>
          <span className="font-mono font-bold">{periodLabel}</span>
        </A4InfoBlock>
      </div>

      {/* 5 Monochrome Summary Cells */}
      <div className="grid grid-cols-5 gap-2 text-center print-avoid-break">
        <A4MetricCell
          label={tr(lang, 'Bons', 'الوصولات')}
          value={stmt.periodSummary.receiptsCount}
        />
        <A4MetricCell
          label={tr(lang, 'Quantité', 'الكمية')}
          value={`${formatNumberLocalized(stmt.periodSummary.totalQuantityKg || 0, lang)} ${unitKg}`}
        />
        <A4MetricCell
          label={tr(lang, 'Total Période', 'إجمالي الفترة')}
          value={`${stmt.periodSummary.totalAmountTnd.toFixed(3)} ${cur}`}
        />
        <A4MetricCell
          label={tr(lang, 'Payé', 'المدفوع')}
          value={`${stmt.periodSummary.totalPaidTnd.toFixed(3)} ${cur}`}
        />
        <A4MetricCell
          label={tr(lang, 'Reste Période', 'المتبقي (الفترة)')}
          value={`${stmt.periodSummary.totalOutstandingTnd.toFixed(3)} ${cur}`}
          highlight
        />
      </div>

      {/* Global Account Balance Bar */}
      <div className="a4-dark-bar rounded-xl p-3 bg-zinc-800 text-white flex items-center justify-between text-xs font-black print-avoid-break">
        <span>
          {tr(
            lang,
            'SOLDE GLOBAL DU COMPTE (Toutes périodes) :',
            'الرصيد الإجمالي العام للحساب (كل الفترات):'
          )}
        </span>
        <span className="font-mono text-sm tabular-nums">
          {stmt.overallSummary.totalOutstandingTnd.toFixed(3)} {cur}
        </span>
      </div>

      {/* Detailed Receipts Table */}
      <div className="border border-zinc-300 rounded-lg overflow-hidden">
        <table className="w-full border-collapse text-[10.5px] bg-white text-black">
          <thead className="a4-dark-bar bg-zinc-800 text-white font-bold uppercase text-[9.5px] tracking-wider">
            <tr>
              <th className="border-e border-zinc-700 p-2 text-start">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
              <th className="border-e border-zinc-700 p-2 text-start">{tr(lang, 'Date & Heure', 'التاريخ')}</th>
              <th className="border-e border-zinc-700 p-2 text-end">{tr(lang, 'Qté (KG)', 'الكمية')}</th>
              <th className="border-e border-zinc-700 p-2 text-end">{tr(lang, 'Total', 'الإجمالي')}</th>
              <th className="border-e border-zinc-700 p-2 text-end">{tr(lang, 'Payé', 'المدفوع')}</th>
              <th className="border-e border-zinc-700 p-2 text-end">{tr(lang, 'Reste', 'المتبقي')}</th>
              <th className="p-2 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            {stmt.receipts.map((line, idx) => (
              <tr key={line.reception.id} className={idx % 2 === 1 ? 'bg-zinc-50' : 'bg-white'}>
                <td className="border-e border-zinc-200 p-1.5 font-mono font-bold">
                  {line.reception.ticket_number}
                </td>
                <td className="border-e border-zinc-200 p-1.5 font-mono tabular-nums">
                  {line.dateTimeDisplay}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                  {formatNumberLocalized(line.netWeightKg || 0, lang)} {unitKg}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                  {line.totalAmountTnd.toFixed(3)}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                  {line.paidAmountTnd.toFixed(3)}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono font-bold tabular-nums">
                  {line.remainingAmountTnd.toFixed(3)}
                </td>
                <td className="p-1.5 text-center font-bold uppercase text-[9.5px]">
                  {formatPaymentStatusLabel(line.paymentStatus, lang)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==========================================
// 11. RELEVÉ FOURNISSEUR — FORMAT A4
// ==========================================
function renderSupplierStatementA4(
  stmt: SupplierAccountStatementData,
  lang: Language = 'fr'
) {
  const cur = tr(lang, 'TND', 'د.ت');
  const periodLabel =
    stmt.startDate || stmt.endDate
      ? `${stmt.startDate ? formatTicketDate(stmt.startDate, lang) : '...'} → ${
          stmt.endDate ? formatTicketDate(stmt.endDate, lang) : '...'
        }`
      : tr(lang, 'Toutes les dates', 'جميع الفترات');

  return (
    <div className="space-y-4 bg-white text-black">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Fournisseur', 'المزود')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Nom :', 'الاسم :')} </span>
              <strong className="font-black text-sm">{stmt.supplier.name}</strong>
            </div>
            {stmt.supplier.phone && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Tél. :', 'الهاتف :')} </span>
                <span className="font-mono font-bold tabular-nums" dir="ltr">
                  {stmt.supplier.phone}
                </span>
              </div>
            )}
          </div>
        </A4PartyCard>

        <A4InfoBlock label={tr(lang, 'Période sélectionnée', 'الفترة المختارة')}>
          <span className="font-mono font-bold">{periodLabel}</span>
        </A4InfoBlock>
      </div>

      <div className="grid grid-cols-4 gap-2 text-center print-avoid-break">
        <A4MetricCell
          label={tr(lang, 'Achats', 'المشتريات')}
          value={stmt.periodSummary.purchasesCount}
        />
        <A4MetricCell
          label={tr(lang, 'Total Achats', 'إجمالي المشتريات')}
          value={`${stmt.periodSummary.totalAmountTnd.toFixed(3)} ${cur}`}
        />
        <A4MetricCell
          label={tr(lang, 'Payé', 'المدفوع')}
          value={`${stmt.periodSummary.totalPaidTnd.toFixed(3)} ${cur}`}
        />
        <A4MetricCell
          label={tr(lang, 'Reste Dû (Période)', 'المستحق (الفترة)')}
          value={`${stmt.periodSummary.totalOutstandingTnd.toFixed(3)} ${cur}`}
          highlight
        />
      </div>

      <div className="a4-dark-bar rounded-xl p-3 bg-zinc-800 text-white flex items-center justify-between text-xs font-black print-avoid-break">
        <span>
          {tr(
            lang,
            'SOLDE GLOBAL DÛ AU FOURNISSEUR (Toutes périodes) :',
            'الرصيد الإجمالي العام المستحق للمزود (كل الفترات):'
          )}
        </span>
        <span className="font-mono text-sm tabular-nums">
          {stmt.overallSummary.totalOutstandingTnd.toFixed(3)} {cur}
        </span>
      </div>

      <div className="border border-zinc-300 rounded-lg overflow-hidden">
        <table className="w-full border-collapse text-[10px] bg-white text-black">
          <thead className="a4-dark-bar bg-zinc-800 text-white font-bold uppercase text-[9px] tracking-wider">
            <tr>
              <th className="border-e border-zinc-700 p-1.5 text-start">{tr(lang, 'N° Doc', 'رقم الوصل')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-start">{tr(lang, 'Date', 'التاريخ')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-start">{tr(lang, 'Produit', 'المنتج')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-end">{tr(lang, 'Qté', 'الكمية')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-end">{tr(lang, 'P.U', 'س.و')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-end">{tr(lang, 'Total', 'الإجمالي')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-end">{tr(lang, 'Payé', 'المدفوع')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-end">{tr(lang, 'Reste', 'المتبقي')}</th>
              <th className="p-1.5 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            {stmt.purchases.map((line, idx) => (
              <tr key={line.purchase.id} className={idx % 2 === 1 ? 'bg-zinc-50' : 'bg-white'}>
                <td className="border-e border-zinc-200 p-1.5 font-mono font-bold">
                  {line.purchase.doc_number}
                </td>
                <td className="border-e border-zinc-200 p-1.5 font-mono tabular-nums">
                  {formatTicketDate(line.isoDate, lang)}
                </td>
                <td className="border-e border-zinc-200 p-1.5">
                  {tr(lang, line.productDescriptionFr, line.productDescriptionAr)}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                  {formatNumberLocalized(line.quantity || 0, lang)} {tr(lang, line.unitLabelFr, line.unitLabelAr)}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                  {line.unitPriceTnd.toFixed(3)}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                  {line.totalAmountTnd.toFixed(3)}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                  {line.paidAmountTnd.toFixed(3)}
                </td>
                <td className="border-e border-zinc-200 p-1.5 text-end font-mono font-bold tabular-nums">
                  {line.remainingAmountTnd.toFixed(3)}
                </td>
                <td className="p-1.5 text-center font-bold uppercase text-[9px]">
                  {formatPaymentStatusLabel(line.paymentStatus, lang)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==========================================
// 12. RELEVÉ CLIENT VENTES — FORMAT A4
// ==========================================
function renderSalesCustomerStatementA4(
  stmt: SalesCustomerAccountStatementData,
  lang: Language = 'fr'
) {
  const cur = tr(lang, 'TND', 'د.ت');
  const periodLabel =
    stmt.startDate || stmt.endDate
      ? `${stmt.startDate ? formatTicketDate(stmt.startDate, lang) : '...'} → ${
          stmt.endDate ? formatTicketDate(stmt.endDate, lang) : '...'
        }`
      : tr(lang, 'Toutes les dates', 'جميع الفترات');

  return (
    <div className="space-y-4 bg-white text-black">
      {/* Customer Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Client', 'الحريف')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Nom :', 'الاسم :')} </span>
              <strong className="font-black text-sm">{stmt.customer.name}</strong>
            </div>
            {stmt.customer.phone && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'Tél. :', 'الهاتف :')} </span>
                <span className="font-mono font-bold tabular-nums" dir="ltr">
                  {stmt.customer.phone}
                </span>
              </div>
            )}
            {(stmt.customer.clientIdNumber || stmt.customer.taxId) && (
              <div>
                <span className="text-zinc-600">{tr(lang, 'ID / Mat. Fiscal :', 'الهوية / المعرّف :')} </span>
                <span className="font-mono font-bold tabular-nums">
                  {[stmt.customer.clientIdNumber, stmt.customer.taxId].filter(Boolean).join(' · ')}
                </span>
              </div>
            )}
          </div>
        </A4PartyCard>

        <A4InfoBlock label={tr(lang, 'Période sélectionnée', 'الفترة المختارة')}>
          <span className="font-mono font-bold">{periodLabel}</span>
        </A4InfoBlock>
      </div>

      {/* 6 Financial Summary Boxes */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center print-avoid-break">
        <A4MetricCell label={tr(lang, 'Factures', 'الفواتير')} value={stmt.periodSummary.vouchersCount} />
        <A4MetricCell
          label={tr(lang, 'Total Ventes', 'إجمالي المبيعات')}
          value={`${stmt.periodSummary.totalAmountTnd.toFixed(3)} ${cur}`}
        />
        <A4MetricCell
          label={tr(lang, 'Payé', 'المدفوع')}
          value={`${stmt.periodSummary.totalPaidTnd.toFixed(3)} ${cur}`}
        />
        <A4MetricCell
          label={tr(lang, 'Reste Période', 'المتبقي (الفترة)')}
          value={`${stmt.periodSummary.totalOutstandingTnd.toFixed(3)} ${cur}`}
          highlight
        />
        <A4MetricCell label={tr(lang, 'Impayées', 'غير خالصة')} value={stmt.periodSummary.unpaidCount} />
        <A4MetricCell label={tr(lang, 'Partielles', 'جزئية')} value={stmt.periodSummary.partialCount} />
      </div>

      {/* Overall Balance Box */}
      <div className="a4-dark-bar rounded-xl p-3 bg-zinc-800 text-white flex items-center justify-between text-xs font-black print-avoid-break">
        <span>
          {tr(
            lang,
            'SOLDE GLOBAL CLIENT RESTANT DÛ (Toutes périodes) :',
            'الرصيد الإجمالي العام على الحريف (كل الفترات):'
          )}
        </span>
        <span className="font-mono text-sm tabular-nums">
          {stmt.overallSummary.totalOutstandingTnd.toFixed(3)} {cur}
        </span>
      </div>

      {/* Detailed Sales Table */}
      <div className="border border-zinc-300 rounded-lg overflow-hidden">
        <table className="w-full border-collapse text-[10px] bg-white text-black">
          <thead className="a4-dark-bar bg-zinc-800 text-white font-bold uppercase text-[9px] tracking-wider">
            <tr>
              <th className="border-e border-zinc-700 p-1.5 text-start">
                {tr(lang, 'N° Bon', 'رقم الفاتورة')}
              </th>
              <th className="border-e border-zinc-700 p-1.5 text-start">
                {tr(lang, 'Date & Heure', 'التاريخ والتوقيت')}
              </th>
              <th className="border-e border-zinc-700 p-1.5 text-start">
                {tr(lang, 'Produits, Qtés & P.U', 'المنتجات والكميات والأسعار')}
              </th>
              <th className="border-e border-zinc-700 p-1.5 text-end">{tr(lang, 'Total', 'الإجمالي')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-end">{tr(lang, 'Payé', 'المدفوع')}</th>
              <th className="border-e border-zinc-700 p-1.5 text-end">{tr(lang, 'Reste', 'المتبقي')}</th>
              <th className="p-1.5 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            {stmt.vouchers.map((line, idx) => (
              <React.Fragment key={line.voucher.id}>
                <tr className={idx % 2 === 1 ? 'bg-zinc-50' : 'bg-white'}>
                  <td className="border-e border-zinc-200 p-1.5 font-mono font-bold">
                    {line.voucher.doc_number}
                  </td>
                  <td className="border-e border-zinc-200 p-1.5 font-mono tabular-nums">
                    {line.dateTimeDisplay}
                  </td>
                  <td className="border-e border-zinc-200 p-1.5">
                    {(line.voucher.items || [])
                      .map(
                        (it) =>
                          `${it.designation}: ${Number(it.quantity).toFixed(3)} × ${Number(
                            it.unit_price_tnd
                          ).toFixed(3)}`
                      )
                      .join(' | ')}
                  </td>
                  <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                    {line.totalAmountTnd.toFixed(3)}
                  </td>
                  <td className="border-e border-zinc-200 p-1.5 text-end font-mono tabular-nums">
                    {line.paidAmountTnd.toFixed(3)}
                  </td>
                  <td className="border-e border-zinc-200 p-1.5 text-end font-mono font-bold tabular-nums">
                    {line.remainingAmountTnd.toFixed(3)}
                  </td>
                  <td className="p-1.5 text-center font-bold uppercase text-[9px]">
                    {formatPaymentStatusLabel(line.paymentStatus, lang)}
                  </td>
                </tr>
                {line.payments.length > 0 && (
                  <tr>
                    <td colSpan={7} className="bg-zinc-50 px-2.5 py-1 text-[9px] text-zinc-800">
                      <strong className="text-black">{tr(lang, 'Paiements :', 'الدفعات:')}</strong>{' '}
                      {line.payments
                        .map(
                          (p) =>
                            `${formatTicketDate(p.payment_date, lang)} · ${Number(p.amount_tnd).toFixed(
                              3
                            )} ${cur} (${formatPaymentModeFr(p.payment_mode, lang)}${
                              p.reference ? ` - ${p.reference}` : ''
                            })`
                        )
                        .join(' | ')}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ==========================================
// 13. BULLETIN DE PAIE — FORMAT A4
// ==========================================
function renderSalarySettlement(pay: SalaryPayment, lang: Language = 'fr') {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  return (
    <div className="space-y-4 bg-white text-black">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-end print-avoid-break">
        <A4PartyCard tabLabel={tr(lang, 'Employé', 'العامل')}>
          <span className="font-black text-sm">{pay.employee_name}</span>
        </A4PartyCard>

        <A4InfoBlock label={tr(lang, 'Période & Date de Règlement', 'الفترة وتاريخ الخلاص')}>
          <div className="space-y-1">
            <div>
              <span className="text-zinc-600">{tr(lang, 'Mois :', 'الشهر :')} </span>
              <span className="font-mono font-bold tabular-nums">{pay.period_month}</span>
            </div>
            <div>
              <span className="text-zinc-600">{tr(lang, 'Date :', 'التاريخ :')} </span>
              <span className="font-mono font-bold tabular-nums">
                {formatTicketDate(pay.payment_date || pay.created_at, lang)}
              </span>
            </div>
          </div>
        </A4InfoBlock>
      </div>

      <div className="border border-zinc-300 rounded-lg overflow-hidden print-avoid-break">
        <table className={`w-full border-collapse text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
          <thead className="a4-dark-bar bg-zinc-800 text-white font-bold uppercase text-[10px] tracking-wider">
            <tr>
              <th className="py-2.5 px-3 border-e border-zinc-700">{tr(lang, 'Rubrique', 'البند')}</th>
              <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>
                {tr(lang, 'Montant ({cur})', 'المبلغ ({cur})', { cur })}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            <tr className="bg-white">
              <td className="p-2.5 border-e border-zinc-200 font-bold">
                {tr(lang, 'Salaire Mensuel de Base', 'الأجر الشهري الأساسي')}
              </td>
              <td className={`p-2.5 font-mono font-bold tabular-nums ${isRtl ? 'text-left' : 'text-right'}`}>
                {Number(pay.base_salary_tnd).toFixed(3)} {cur}
              </td>
            </tr>
            <tr className="bg-zinc-50">
              <td className="p-2.5 border-e border-zinc-200 text-zinc-700">
                {tr(
                  lang,
                  '(-) Total Avances Déduites ({month})',
                  '(-) مجموع التسبقات المخصومة ({month})',
                  { month: pay.period_month }
                )}
              </td>
              <td className={`p-2.5 font-mono font-bold tabular-nums text-zinc-800 ${isRtl ? 'text-left' : 'text-right'}`}>
                - {Number(pay.total_advances_tnd).toFixed(3)} {cur}
              </td>
            </tr>
            {Number(pay.previous_payments_tnd || 0) > 0 && (
              <tr className="bg-white">
                <td className="p-2.5 border-e border-zinc-200 text-zinc-700">
                  {tr(lang, '(-) Règlements Antérieurs', '(-) دفعات سابقة')}
                </td>
                <td className={`p-2.5 font-mono font-bold tabular-nums text-zinc-800 ${isRtl ? 'text-left' : 'text-right'}`}>
                  - {Number(pay.previous_payments_tnd).toFixed(3)} {cur}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start print-avoid-break">
        <div className="sm:col-span-6">
          {pay.notes && (
            <div className="p-3.5 bg-zinc-100 border border-zinc-200 rounded-xl text-xs">
              <div className="flex items-center gap-1.5 font-bold text-black mb-1">
                <Info className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
                <span>{tr(lang, 'Observations :', 'ملاحظات :')}</span>
              </div>
              <p className="text-zinc-700 ps-5">{pay.notes}</p>
            </div>
          )}
        </div>
        <div className="sm:col-span-6 border border-zinc-300 rounded-xl overflow-hidden bg-white">
          <div className="a4-dark-bar bg-zinc-800 text-white px-4 py-2.5 flex items-baseline justify-between gap-3">
            <span className="text-[11px] font-black uppercase tracking-wider">
              {tr(lang, 'NET PAYÉ ({mode})', 'الصافي المدفوع ({mode})', {
                mode: formatPaymentModeFr(pay.payment_mode, lang),
              })}
            </span>
            <span className="font-mono text-base font-black tabular-nums">
              {Number(pay.net_paid_tnd).toFixed(3)} {cur}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// DEDICATED TICKET THERMIQUE FOR OTHER DOC TYPES
// ==========================================
function renderStockOperationRP80(
  op: any,
  docType: 'STOCK_IN' | 'STOCK_OUT',
  settings: AppSettings,
  lang: Language = 'fr'
) {
  const unitL = tr(lang, 'L', 'ل');
  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-1.5 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={
          docType === 'STOCK_IN'
            ? tr(lang, 'ENTRÉE HUILE EN CUVE', 'وصل إيداع زيت')
            : tr(lang, 'SORTIE HUILE DE CUVE', 'وصل تسليم زيت')
        }
        titleAr={docType === 'STOCK_IN' ? 'وصل إيداع زيت' : 'وصل تسليم زيت'}
        docNumber={op.doc_number || 'BON-STOCK'}
        dateStr={formatTicketDate(op.operation_date, lang)}
        badgeText={
          op.status === 'VALIDE'
            ? tr(lang, 'VALIDÉ', 'مصادق عليه')
            : tr(lang, 'ANNULÉ', 'ملغى')
        }
        lang={lang}
      />
      <ThermalRow label={tr(lang, 'Client :', 'الحريف :')} value={op.party_name || op.party_id || '-'} bold lang={lang} />
      <ThermalRow label={tr(lang, 'Opérateur :', 'المشغّل :')} value={op.operator || tr(lang, 'Huilerie', 'المعصرة')} lang={lang} />
      <div className="border-t-[1.5px] border-dashed border-black my-1.5" />
      {op.movements && op.movements.length > 0 ? (
        op.movements.map((m: any, idx: number) => (
          <ThermalRow
            key={idx}
            label={`${tr(lang, 'Cuve', 'خزان')} ${m.tank_code || m.tank_id} :`}
            value={`${formatNumberLocalized(m.quantity || 0, lang)} ${unitL}`}
            bold
            nowrapValue
            lang={lang}
          />
        ))
      ) : (
        <ThermalRow label={tr(lang, 'Quantité :', 'الكمية :')} value={`${formatNumberLocalized(op.total_quantity || 0, lang)} ${unitL}`} bold nowrapValue lang={lang} />
      )}
      <div className="border-y-2 border-black py-1.5 my-2 flex justify-between items-baseline">
        <span className="text-[13px] font-black uppercase">
          {tr(lang, 'TOTAL HUILE :', 'إجمالي الزيت :')}
        </span>
        <span className="font-mono text-[16px] font-black tabular-nums">
          {formatNumberLocalized(op.total_quantity || 0, lang)} {unitL}
        </span>
      </div>
    </div>
  );
}

function renderStockTransferRP80(op: any, settings: AppSettings, lang: Language = 'fr') {
  const unitL = tr(lang, 'L', 'ل');
  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-1.5 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, 'TRANSFERT INTER-CUVES', 'تحويل بين الخزانات')}
        titleAr="تحويل بين الخزانات"
        docNumber={op.doc_number || 'BON-TRF'}
        dateStr={formatTicketDate(op.operation_date, lang)}
        lang={lang}
      />
      <ThermalRow label={tr(lang, 'Origine :', 'المصدر :')} value={op.source_tank_code || '-'} bold lang={lang} />
      <ThermalRow label={tr(lang, 'Destination :', 'الوجهة :')} value={op.target_tank_code || '-'} bold lang={lang} />
      <div className="border-y-2 border-black py-1.5 my-2 flex justify-between items-baseline">
        <span className="text-[13px] font-black uppercase">{tr(lang, 'VOLUME :', 'الكمية :')}</span>
        <span className="font-mono text-[16px] font-black tabular-nums">
          {formatNumberLocalized(op.total_quantity || 0, lang)} {unitL}
        </span>
      </div>
    </div>
  );
}

function renderClientStatementRP80(clientSummary: any, settings: AppSettings, lang: Language = 'fr') {
  const unitKg = tr(lang, 'KG', 'كغ');
  const unitL = tr(lang, 'L', 'ل');
  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-1.5 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, 'RELEVÉ PRODUCTEUR', 'كشف حساب الفلاح')}
        titleAr="كشف حساب الفلاح"
        docNumber={clientSummary.party_code || 'RELEVÉ'}
        dateStr={formatTicketDate(undefined, lang)}
        lang={lang}
      />
      <ThermalRow label={tr(lang, 'Producteur :', 'الفلاح :')} value={clientSummary.party_name || '-'} bold lang={lang} />
      <ThermalRow label={tr(lang, 'Olives apportées :', 'الزيتون المورّد :')} value={`${formatNumberLocalized(clientSummary.total_olives_kg || 0, lang)} ${unitKg}`} nowrapValue lang={lang} />
      <ThermalRow label={tr(lang, 'Huile extraite :', 'الزيت المستخرج :')} value={`${formatNumberLocalized(clientSummary.total_oil_litres || 0, lang)} ${unitL}`} bold nowrapValue lang={lang} />
      <ThermalRow
        label={tr(lang, 'Rendement moyen :', 'متوسط المردود :')}
        value={`${Number(clientSummary.average_yield_percent || 0).toFixed(2)} %`}
        nowrapValue
        lang={lang}
      />
    </div>
  );
}

function renderSalarySettlementRP80(pay: SalaryPayment, settings: AppSettings, lang: Language = 'fr') {
  const cur = tr(lang, 'TND', 'د.ت');
  return (
    <div className="text-[12px] leading-[1.45] text-black space-y-1.5 py-1">
      <ThermalHeader
        settings={settings}
        titleFr={tr(lang, 'RÈGLEMENT SALAIRE', 'وصل خلاص الأجرة')}
        titleAr="وصل خلاص الأجرة"
        docNumber={pay.doc_number}
        dateStr={formatTicketDate(pay.payment_date || pay.created_at, lang)}
        lang={lang}
      />
      <ThermalRow label={tr(lang, 'Employé :', 'العامل :')} value={pay.employee_name} bold lang={lang} />
      <ThermalRow label={tr(lang, 'Période :', 'الشهر :')} value={pay.period_month} nowrapValue lang={lang} />
      <ThermalRow label={tr(lang, 'Salaire base :', 'الأجر الأساسي :')} value={`${Number(pay.base_salary_tnd).toFixed(3)} ${cur}`} nowrapValue lang={lang} />
      <ThermalRow label={tr(lang, 'Avances déduites :', 'التسبقات المخصومة :')} value={`-${Number(pay.total_advances_tnd).toFixed(3)} ${cur}`} nowrapValue lang={lang} />
      <div className="border-y-2 border-black py-1.5 my-2 flex justify-between items-baseline">
        <span className="text-[13px] font-black uppercase">
          {tr(lang, 'NET PAYÉ :', 'الصافي المدفوع :')}
        </span>
        <span className="font-mono text-[16px] font-black tabular-nums">
          {Number(pay.net_paid_tnd).toFixed(3)} {cur}
        </span>
      </div>
      <ThermalRow label={tr(lang, 'Mode :', 'الطريقة :')} value={formatPaymentModeFr(pay.payment_mode, lang)} lang={lang} />
    </div>
  );
}
