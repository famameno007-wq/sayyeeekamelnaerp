/**
 * OLIVERPA - Exportateur Excel Professionnel (.xlsx)
 * Génération de classeurs formatés avec totaux, dates et libellés multilingues (FR / EN / AR / ES / IT).
 */

import * as XLSX from 'xlsx';
import { Movement, Cuve, Client } from '../types';
import { sanitizeExcelRows } from '../lib/sanitize';
import { getLocalTodayIsoDate } from '../lib/dateUtils';
import {
  Language,
  tr,
  formatDateTimeLocalized,
  formatMovementTypeLabel,
} from '../lib/i18n';

export function exporterSituationStockExcel(
  cuves: Cuve[],
  getCuveStock: (id: string) => number,
  nomHuilerie: string,
  lang: Language = 'fr'
) {
  const dateStr = formatDateTimeLocalized(new Date(), lang, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const colNum = tr(lang, 'Numéro Pile');
  const colName = tr(lang, 'Désignation de la Cuve');
  const colCap = tr(lang, 'Capacité Max (L)');
  const colStock = tr(lang, 'Stock Actuel (L)');
  const colRem = tr(lang, 'Capacité Restante (L)');
  const colFill = tr(lang, 'Taux de Remplissage (%)');
  const colStatus = tr(lang, 'Statut');
  const colNotes = tr(lang, 'Notes & Emplacement');

  const rows = cuves.map((c) => {
    const stock = getCuveStock(c.id);
    const reste = Math.max(0, c.capaciteMax - stock);
    const taux = c.capaciteMax > 0 ? (stock / c.capaciteMax) * 100 : 0;

    return {
      [colNum]: c.numero,
      [colName]: c.nom,
      [colCap]: c.capaciteMax,
      [colStock]: stock,
      [colRem]: reste,
      [colFill]: `${taux.toFixed(1)} %`,
      [colStatus]: c.active ? tr(lang, 'En Service') : tr(lang, 'Désactivée'),
      [colNotes]: c.notes || '',
    };
  });

  const totalCap = cuves.reduce((acc, c) => acc + c.capaciteMax, 0);
  const totalStock = cuves.reduce((acc, c) => acc + getCuveStock(c.id), 0);
  const totalReste = Math.max(0, totalCap - totalStock);
  const tauxGlobal = totalCap > 0 ? (totalStock / totalCap) * 100 : 0;

  rows.push({
    [colNum]: tr(lang, 'TOTAL'),
    [colName]: `${tr(lang, 'TOTAL GÉNÉRAL')} — ${nomHuilerie || 'OLIVERPA'}`,
    [colCap]: totalCap,
    [colStock]: totalStock,
    [colRem]: totalReste,
    [colFill]: `${tauxGlobal.toFixed(1)} %`,
    [colStatus]: '-',
    [colNotes]: `${tr(lang, 'Inventaire arrêté le')} ${dateStr}`,
  });

  const worksheet = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  worksheet['!cols'] = [
    { wch: 14 },
    { wch: 32 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 22 },
    { wch: 14 },
    { wch: 35 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, tr(lang, 'Situation des Cuves').slice(0, 31));

  XLSX.writeFile(workbook, `OLIVERPA_Stock_Cuves_${getLocalTodayIsoDate()}.xlsx`);
}

export function exporterHistoriqueMouvementsExcel(
  mouvements: Movement[],
  clients: Client[],
  cuves: Cuve[],
  lang: Language = 'fr'
) {
  const clientMap = new Map(clients.map((c) => [c.id, c.nomComplet]));
  const cuveMap = new Map(cuves.map((c) => [c.id, `${c.numero} - ${c.nom}`]));

  const rows = mouvements.map((m) => {
    return {
      [tr(lang, 'Numéro de Bon')]: m.numeroBon,
      [tr(lang, 'Date & Heure')]: formatDateTimeLocalized(m.dateMouvement, lang),
      [tr(lang, "Type d'Opération")]: formatMovementTypeLabel(m.typeMouvement, lang),
      [tr(lang, 'Client / Déposant')]: clientMap.get(m.clientId) || tr(lang, 'Inconnu'),
      [tr(lang, 'Pile / Cuve')]: cuveMap.get(m.cuveId) || tr(lang, 'Inconnue'),
      [tr(lang, 'Quantité (Litres)')]: m.quantite,
      [tr(lang, 'Statut')]: m.estAnnule ? tr(lang, 'ANNULÉ') : tr(lang, 'VALIDÉ'),
      [tr(lang, 'Opérateur')]: m.utilisateur,
      [tr(lang, 'Motif / Observations')]: m.motif || m.observations || '',
      [tr(lang, 'Motif Annulation')]: m.motifAnnulation || '',
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  worksheet['!cols'] = [
    { wch: 20 },
    { wch: 20 },
    { wch: 18 },
    { wch: 32 },
    { wch: 30 },
    { wch: 18 },
    { wch: 12 },
    { wch: 18 },
    { wch: 35 },
    { wch: 30 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, tr(lang, 'Registre des Mouvements').slice(0, 31));

  XLSX.writeFile(workbook, `OLIVERPA_Registre_Mouvements_${getLocalTodayIsoDate()}.xlsx`);
}

export function exporterReleveClientExcel(
  client: Client,
  mouvementsClient: Movement[],
  cuves: Cuve[],
  soldeTotal: number,
  lang: Language = 'fr'
) {
  const cuveMap = new Map(cuves.map((c) => [c.id, `${c.numero} - ${c.nom}`]));

  const colBon = tr(lang, 'Numéro de Bon');
  const colDate = tr(lang, 'Date & Heure');
  const colOp = tr(lang, 'Opération');
  const colCuve = tr(lang, 'Cuve');
  const colIn = tr(lang, 'Entrée (L)');
  const colOut = tr(lang, 'Sortie (L)');
  const colStatus = tr(lang, 'Statut');
  const colObs = tr(lang, 'Observations');

  const rows: Record<string, any>[] = mouvementsClient.map((m) => {
    const isPropAcquisition =
      m.typeMouvement === 'TRANSFERT_PROPRIETE' &&
      Boolean(m.destClientId && m.clientId === m.destClientId);
    const isEntree =
      m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition;
    const baseObs = m.motif || m.observations || '';
    const transferDetails =
      m.typeMouvement === 'TRANSFERT_PROPRIETE' && m.sourceClientNom && m.destClientNom
        ? `${m.sourceClientNom} -> ${m.destClientNom}${m.sourceCuveNom && m.destCuveNom && m.sourceCuveId !== m.destCuveId ? ` (${m.sourceCuveNom} -> ${m.destCuveNom})` : ''}`
        : '';
    return {
      [colBon]: m.numeroBon,
      [colDate]: formatDateTimeLocalized(m.dateMouvement, lang),
      [colOp]: formatMovementTypeLabel(m.typeMouvement, lang),
      [colCuve]: cuveMap.get(m.cuveId) || tr(lang, 'Inconnue'),
      [colIn]: isEntree && !m.estAnnule ? m.quantite : '',
      [colOut]: !isEntree && !m.estAnnule ? m.quantite : '',
      [colStatus]: m.estAnnule ? tr(lang, 'ANNULÉ') : tr(lang, 'VALIDÉ'),
      [colObs]: baseObs || transferDetails,
    };
  });

  rows.push({
    [colBon]: tr(lang, 'SOLDE FINAL'),
    [colDate]: formatDateTimeLocalized(new Date(), lang),
    [colOp]: tr(lang, 'TOTAL EN STOCK'),
    [colCuve]: tr(lang, 'Toutes Cuves'),
    [colIn]: '',
    [colOut]: '',
    [colStatus]: `${soldeTotal.toFixed(1)} L`,
    [colObs]: `${tr(lang, 'Solde certifié OLIVERPA')} — ${client.nomComplet}`,
  });

  const worksheet = XLSX.utils.json_to_sheet(sanitizeExcelRows(rows));
  worksheet['!cols'] = [
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 28 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 35 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, `${tr(lang, 'Relevé')} ${client.codeClient}`.slice(0, 31));

  XLSX.writeFile(workbook, `Releve_${client.codeClient}_${getLocalTodayIsoDate()}.xlsx`);
}
