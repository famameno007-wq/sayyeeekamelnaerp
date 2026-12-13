/**
 * Service de Partage Professionnel et Génération PDF des Bons Officiels
 * OLIVERPA ERP
 * Compatible WhatsApp, Messenger, Email, Web Share API natif mobile et téléchargement PDF A4
 */

// @ts-ignore
import html2pdf from 'html2pdf.js';
import { Movement, Client, Cuve, AppSettings } from '../types';
import {
  Language,
  tr,
  formatDateLocalized,
  formatNumberLocalized,
  getNumberLocaleForLang,
} from '../lib/i18n';

export interface ShareOptions {
  movement: Movement;
  client?: Client;
  cuve?: Cuve;
  settings: AppSettings;
  elementId?: string;
}

/**
 * Génère le texte officiel récapitulatif du bon d'entrée ou de sortie dans la langue sélectionnée
 */
export function buildReceiptShareSummary(
  movement: Movement,
  client?: Client,
  cuve?: Cuve,
  settings?: AppSettings,
  lang: Language = 'fr'
): string {
  const isEntree = movement.typeMouvement === 'ENTREE';
  const isSortie = movement.typeMouvement === 'SORTIE';
  const isPropTransfer = movement.typeMouvement === 'TRANSFERT_PROPRIETE';
  const isTransfer =
    movement.typeMouvement === 'TRANSFERT_ENTREE' || movement.typeMouvement === 'TRANSFERT_SORTIE';
  const typeLabel = isEntree
    ? tr(lang, "RÉCEPTION D'HUILE D'OLIVE", 'إدخال زيت الزيتون')
    : isSortie
      ? tr(lang, 'BON DE LIVRAISON / SORTIE', 'وصل تسليم / إخراج زيت')
      : isPropTransfer
        ? tr(lang, 'TRANSFERT DE PROPRIÉTÉ', 'تحويل ملكية الزيت')
        : isTransfer
          ? tr(lang, 'TRANSFERT INTER-CUVES', 'تحويل بين الخزانات')
          : movement.typeMouvement;

  const dateStr = formatDateLocalized(movement.dateMouvement, lang, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const dt = new Date(movement.dateMouvement);
  const timeStr = Number.isNaN(dt.getTime())
    ? ''
    : dt.toLocaleTimeString(getNumberLocaleForLang(lang), {
        hour: '2-digit',
        minute: '2-digit',
      });

  const enterprise = settings?.nomEntreprise || 'OLIVERPA';
  const enterpriseArabic = settings?.sousTitreArabe || 'أوليفيربا لإنتاج وتخزين زيت الزيتون';
  const qtyStr = formatNumberLocalized(movement.quantite, lang, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  });

  const clientLine =
    isPropTransfer && movement.sourceClientNom && movement.destClientNom
      ? `👥 *${tr(lang, 'Transfert :')}* ${movement.sourceClientNom} → ${movement.destClientNom}`
      : `👤 *${tr(lang, 'Client / Producteur :')}* ${client?.nomComplet || tr(lang, 'Client')} (${client?.codeClient || 'CLI'})`;

  const cuveLine =
    isPropTransfer && movement.sourceCuveNom && movement.destCuveNom && movement.sourceCuveId !== movement.destCuveId
      ? `🏢 *${tr(lang, 'Piles / Cuves :')}* ${movement.sourceCuveNom} → ${movement.destCuveNom}`
      : `🏢 *${tr(lang, 'Pile / Cuve :')}* ${cuve?.numero || 'P-00'} - ${cuve?.nom || tr(lang, 'Cuve Inox')}`;

  const lines = [
    `🫒 *${enterprise}*`,
    `*${enterpriseArabic}*`,
    `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
    `📄 *${typeLabel}*`,
    `📌 *${tr(lang, 'N° Bon :')}* ${movement.numeroBon}`,
    `📅 *${tr(lang, 'Date :')}* ${dateStr}${timeStr ? ` · ${timeStr}` : ''}`,
    clientLine,
    cuveLine,
    `⚖️ *${tr(lang, 'Quantité :')}* *${qtyStr} ${tr(lang, 'Litres')}*`,
  ];

  if (movement.observations) {
    lines.push(`📝 *${tr(lang, 'Observations :')}* ${movement.observations}`);
  }
  if (movement.motif) {
    lines.push(`📋 *${tr(lang, 'Motif :')}* ${movement.motif}`);
  }
  lines.push(`👨‍💼 *${tr(lang, 'Opérateur responsable :')}* ${movement.utilisateur}`);
  lines.push(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  lines.push(tr(lang, 'Document officiel infalsifiable généré par OLIVERPA.'));

  return lines.join('\n');
}

/**
 * Génère et télécharge le fichier PDF au format A4 du bon affiché
 * Assure le chargement des polices (dont Noto Sans Arabic pour la mise en forme RTL arabe)
 */
export async function downloadReceiptPDF(elementId: string, filename: string): Promise<Blob | null> {
  const element = document.getElementById(elementId);
  if (!element) {
    console.error('Élément introuvable pour la génération PDF :', elementId);
    return null;
  }

  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await (document as any).fonts.ready;
    } catch {
      // ignore font readiness failure
    }
  }

  const opt = {
    margin: 8,
    filename: filename.endsWith('.pdf') ? filename : `${filename}.pdf`,
    image: { type: 'jpeg' as const, quality: 0.98 },
    html2canvas: {
      scale: 2,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
    },
    jsPDF: { unit: 'mm' as const, format: 'a4' as const, orientation: 'portrait' as const },
  };

  try {
    await html2pdf().set(opt).from(element).save();
    const pdfBlob = await html2pdf().set(opt).from(element).output('blob');
    return pdfBlob;
  } catch (err) {
    console.error('Erreur lors de la génération PDF :', err);
    return null;
  }
}

function openExternalLink(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Ouvre le partage WhatsApp avec le texte du bon
 */
export function shareViaWhatsApp(text: string, phone?: string): void {
  const encoded = encodeURIComponent(text);
  let cleanPhone = phone ? phone.replace(/[^\d+]/g, '') : '';
  if (cleanPhone.startsWith('00')) cleanPhone = cleanPhone.substring(2);
  if (cleanPhone.startsWith('+')) cleanPhone = cleanPhone.substring(1);

  const url =
    cleanPhone && cleanPhone.length >= 8
      ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encoded}`
      : `https://api.whatsapp.com/send?text=${encoded}`;

  openExternalLink(url);
}

/**
 * Ouvre le partage Facebook Messenger
 */
export function shareViaMessenger(text: string): void {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).catch(() => {});
  }
  openExternalLink('https://www.messenger.com/t/');
}

/**
 * Ouvre le client Email par défaut avec Sujet et Corps pré-remplis
 */
export function shareViaEmail(
  movement: Movement,
  summaryText: string,
  clientEmail?: string,
  lang: Language = 'fr'
): void {
  const docLabel =
    movement.typeMouvement === 'ENTREE'
      ? tr(lang, "Bon d'Entrée")
      : movement.typeMouvement === 'SORTIE'
        ? tr(lang, 'Bon de Sortie')
        : movement.typeMouvement === 'TRANSFERT_PROPRIETE'
          ? tr(lang, 'Transfert de Propriété')
          : tr(lang, 'Bon de Transfert');
  const subject = encodeURIComponent(`${docLabel} OLIVERPA - ${movement.numeroBon}`);
  const body = encodeURIComponent(summaryText);
  const target = clientEmail ? encodeURIComponent(clientEmail) : '';
  window.location.href = `mailto:${target}?subject=${subject}&body=${body}`;
}

/**
 * Déclenche le menu de partage natif (sur smartphone Android / iPhone) avec fichier ou texte
 */
export async function shareNatively(
  summaryText: string,
  title: string,
  pdfBlob?: Blob | null,
  filename: string = 'Bon_Officiel.pdf'
): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      if (pdfBlob && navigator.canShare) {
        const file = new File([pdfBlob], filename, { type: 'application/pdf' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            title,
            text: summaryText,
            files: [file],
          });
          return true;
        }
      }

      await navigator.share({
        title,
        text: summaryText,
        url: window.location.href,
      });
      return true;
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        console.warn('Échec du partage natif :', err);
      }
      return false;
    }
  }
  return false;
}
