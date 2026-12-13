import React, { useState, useEffect } from 'react';
import {
  Download,
  Printer,
  Calendar,
  Users,
  Layers,
} from 'lucide-react';
import { CuveDetails, Client, Movement, AppSettings, Cuve } from '../types';
import { exporterSituationStockExcel, exporterHistoriqueMouvementsExcel, exporterReleveClientExcel } from '../services/excelExport';
import {
  Language,
  tr,
  isRtlLang,
  formatMovementTypeLabel,
  formatDateLocalized,
  formatNumberLocalized,
} from '../lib/i18n';
import { sanitizeSafeUrl } from '../lib/sanitize';
import { getLocalTodayIsoDate } from '../lib/dateUtils';

interface ReportsManagerProps {
  cuvesDetails: CuveDetails[];
  cuves: Cuve[];
  clients: Client[];
  mouvements: Movement[];
  onPrintBon: (mouv: Movement) => void;
  settings: AppSettings;
  lang?: Language;
}

export const ReportsManager: React.FC<ReportsManagerProps> = ({
  cuvesDetails,
  cuves,
  clients,
  mouvements,
  onPrintBon,
  settings,
  lang = 'fr'
}) => {
  const isRtl = isRtlLang(lang);
  const [reportType, setReportType] = useState<'situation' | 'client' | 'cuve' | 'periode'>('situation');

  // Filtres
  const [selectedClientId, setSelectedClientId] = useState<string>(clients[0]?.id || '');
  const [selectedCuveId, setSelectedCuveId] = useState<string>(cuves[0]?.id || '');
  const [selectedPeriod, setSelectedPeriod] = useState<'jour' | 'mois' | 'annee'>('mois');
  const [customDate, setCustomDate] = useState<string>(getLocalTodayIsoDate());

  useEffect(() => {
    if (clients.length === 0) {
      if (selectedClientId) setSelectedClientId('');
      return;
    }
    if (!clients.some((c) => c.id === selectedClientId)) {
      setSelectedClientId(clients[0].id);
    }
  }, [clients, selectedClientId]);

  useEffect(() => {
    if (cuves.length === 0) {
      if (selectedCuveId) setSelectedCuveId('');
      return;
    }
    if (!cuves.some((c) => c.id === selectedCuveId)) {
      setSelectedCuveId(cuves[0].id);
    }
  }, [cuves, selectedCuveId]);

  const isPropAcquisition = (m: Movement) =>
    m.typeMouvement === 'TRANSFERT_PROPRIETE' && Boolean(m.destClientId && m.clientId === m.destClientId);

  const isPhysicalInterTankPropTransfer = (m: Movement) =>
    m.typeMouvement === 'TRANSFERT_PROPRIETE' &&
    Boolean(m.sourceCuveId && m.destCuveId && m.sourceCuveId !== m.destCuveId);

  const sortMovementsDesc = (list: Movement[]) =>
    [...list].sort((a, b) => new Date(b.dateMouvement).getTime() - new Date(a.dateMouvement).getTime());

  // Client sélectionné
  const currentClient = clients.find(c => c.id === selectedClientId);
  const clientMouvements = sortMovementsDesc(mouvements.filter(m => m.clientId === selectedClientId));
  const clientSoldeTotal = clientMouvements
    .filter(m => !m.estAnnule)
    .reduce((acc, m) => {
      if (m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition(m)) {
        return acc + m.quantite;
      }
      if (m.typeMouvement === 'SORTIE' || m.typeMouvement === 'TRANSFERT_SORTIE' || m.typeMouvement === 'TRANSFERT_PROPRIETE') {
        return acc - m.quantite;
      }
      return acc;
    }, 0);

  // Cuve sélectionnée
  const currentCuve = cuvesDetails.find(c => c.id === selectedCuveId);
  const cuveMouvements = sortMovementsDesc(mouvements.filter(m => m.cuveId === selectedCuveId));

  // Mouvements selon période
  const filteredByPeriod = sortMovementsDesc(
    mouvements.filter(m => {
      if (selectedPeriod === 'jour') {
        return m.dateMouvement.slice(0, 10) === customDate;
      } else if (selectedPeriod === 'mois') {
        return m.dateMouvement.slice(0, 7) === customDate.slice(0, 7);
      } else {
        return m.dateMouvement.slice(0, 4) === customDate.slice(0, 4);
      }
    })
  );

  const totalPeriodEntrees = filteredByPeriod
    .filter(
      m =>
        !m.estAnnule &&
        (m.typeMouvement === 'ENTREE' ||
          m.typeMouvement === 'TRANSFERT_ENTREE' ||
          (isPhysicalInterTankPropTransfer(m) && isPropAcquisition(m)))
    )
    .reduce((a, m) => a + m.quantite, 0);

  const totalPeriodSorties = filteredByPeriod
    .filter(
      m =>
        !m.estAnnule &&
        (m.typeMouvement === 'SORTIE' ||
          m.typeMouvement === 'TRANSFERT_SORTIE' ||
          (isPhysicalInterTankPropTransfer(m) && !isPropAcquisition(m)))
    )
    .reduce((a, m) => a + m.quantite, 0);

  const safeLogoUrl = sanitizeSafeUrl(settings.logoUrl);

  const reportHeaderMeta = (() => {
    switch (reportType) {
      case 'situation':
        return {
          category: tr(lang, 'RAPPORT OFFICIEL DE STOCK', 'تقرير المخزون الرسمي'),
          title: tr(lang, "Situation Globale des Piles & Cuves d'Huile", 'الوضعية العامة لخزانات وصهاريج الزيت'),
        };
      case 'client':
        return {
          category: tr(lang, 'RELEVÉ DE COMPTE DÉPOSANT', 'كشف حساب حريف / مودع'),
          title: tr(lang, 'Relevé Déposant / Client', 'كشف حركات ورصيد المودع'),
        };
      case 'cuve':
        return {
          category: tr(lang, 'REGISTRE DE PILE / CUVE', 'سجل حركة صهريج'),
          title: tr(lang, "Mouvements d'une Cuve", 'حركات خزان محدد'),
        };
      case 'periode':
        return {
          category: tr(lang, 'BILAN PÉRIODIQUE', 'الحصيلة الدورية للمخزون'),
          title: tr(lang, 'Bilan Périodique des Mouvements', 'الحصيلة الدورية للحركات'),
        };
    }
  })();

  const todayFormatted = formatDateLocalized(new Date(), lang);

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} lang={lang} className="space-y-6 reports-printable-root">
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 12mm 13mm;
          }
          .reports-printable-root {
            background: #ffffff !important;
            color: #000000 !important;
            font-family: ${isRtl ? "'Noto Sans Arabic', 'Amiri', Arial, sans-serif" : "'Plus Jakarta Sans', Arial, sans-serif"} !important;
          }
          .reports-printable-root img {
            filter: grayscale(100%) contrast(125%) !important;
          }
          .reports-printable-root thead {
            display: table-header-group !important;
          }
          .reports-printable-root tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
        }
      `}</style>

      {/* En-tête Monochrome Officiel (visible uniquement à l'impression A4) */}
      <div
        dir={isRtl ? 'rtl' : 'ltr'}
        className="hidden print:flex justify-between items-start gap-6 pb-4 border-b-2 border-black"
      >
        <div className="flex items-start gap-3.5">
          {safeLogoUrl ? (
            <div className="w-16 h-16 border border-zinc-400 bg-white flex items-center justify-center p-1 shrink-0">
              <img
                src={safeLogoUrl}
                alt={settings.nomEntreprise}
                className="max-w-full max-h-full object-contain grayscale contrast-125"
              />
            </div>
          ) : (
            <div className="w-16 h-16 border-2 border-black bg-zinc-50 flex items-center justify-center shrink-0">
              <svg viewBox="0 0 36 36" className="w-9 h-9" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path
                  d="M18 4C18 4 8.5 15.2 8.5 22.2C8.5 27.6 12.75 31.5 18 31.5C23.25 31.5 27.5 27.6 27.5 22.2C27.5 15.2 18 4 18 4Z"
                  stroke="#000000"
                  strokeWidth="2.2"
                  fill="#f4f4f5"
                />
                <path
                  d="M14.2 22.5C14.2 25.1 15.9 27 18.2 27.2"
                  stroke="#000000"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          )}
          <div className="space-y-0.5">
            <div className="text-[16px] font-extrabold uppercase tracking-tight text-black leading-tight">
              {settings.nomEntreprise}
            </div>
            {settings.sousTitreArabe && (
              <div className="text-[13px] font-bold text-zinc-800" style={{ fontFamily: "'Amiri', serif" }}>
                {settings.sousTitreArabe}
              </div>
            )}
            <div className="text-[10px] text-zinc-700 leading-snug">
              {settings.adresse && <div>{settings.adresse}</div>}
              {settings.contactTelephone && (
                <div dir="ltr" className="font-mono text-zinc-900">
                  {tr(lang, 'Tél :', 'الهاتف :')} {settings.contactTelephone}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className={`${isRtl ? 'text-left' : 'text-right'} shrink-0`}>
          <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-zinc-600">
            {reportHeaderMeta.category}
          </div>
          <div className="text-[15px] font-extrabold tracking-tight text-black mt-0.5">
            {reportHeaderMeta.title}
          </div>
          <div className="text-[10px] font-mono text-zinc-700 mt-1 tabular-nums">
            {tr(lang, 'Édité le', 'تاريخ الطباعة:')}{' '}
            <span dir="ltr">{todayFormatted}</span>
          </div>
        </div>
      </div>

      {/* Sélecteur de type de rapport */}
      <div className="no-print erp-glass-card p-3.5 sm:p-4 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none flex-nowrap w-full md:w-auto pb-0.5 md:pb-0">
          <button
            onClick={() => setReportType('situation')}
            className={`shrink-0 min-h-[40px] px-3.5 py-2 rounded-full text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              reportType === 'situation'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{tr(lang, 'Inventaire Global des Cuves', 'الجرد العام للخزانات')}</span>
          </button>

          <button
            onClick={() => setReportType('client')}
            className={`shrink-0 min-h-[40px] px-3.5 py-2 rounded-full text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              reportType === 'client'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>{tr(lang, 'Relevé Déposant / Client', 'كشف حساب مودِع / حريف')}</span>
          </button>

          <button
            onClick={() => setReportType('cuve')}
            className={`shrink-0 min-h-[40px] px-3.5 py-2 rounded-full text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              reportType === 'cuve'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{tr(lang, "Mouvements d'une Cuve", 'حركات خزان محدد')}</span>
          </button>

          <button
            onClick={() => setReportType('periode')}
            className={`shrink-0 min-h-[40px] px-3.5 py-2 rounded-full text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              reportType === 'periode'
                ? 'erp-pill-cta text-white'
                : 'bg-white/[0.06] text-violet-200/80 hover:bg-white/[0.12] border border-violet-300/15'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>{tr(lang, 'Bilan Périodique (Jour / Mois)', 'الحصيلة الدورية (يوم / شهر)')}</span>
          </button>
        </div>

        <button
          onClick={() => window.print()}
          className="w-full md:w-auto justify-center min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-white/[0.08] hover:bg-white/[0.14] border border-violet-300/20 text-white rounded-full text-xs font-bold cursor-pointer transition shrink-0"
        >
          <Printer className="w-3.5 h-3.5 text-violet-300" />
          <span>{tr(lang, 'Imprimer la page A4', 'طباعة صفحة A4')}</span>
        </button>
      </div>

      {/* 1. Situation du Stock des Cuves */}
      {reportType === 'situation' && (
        <div className="erp-glass-surface rounded-2xl p-4 sm:p-6 space-y-4 print:bg-white print:text-black print:border-0 print:shadow-none print:p-0 print:rounded-none">
          <div className="flex flex-wrap justify-between items-start gap-3 pb-4 border-b border-violet-300/12 print:hidden">
            <div>
              <span className="text-[11px] font-bold text-violet-300/60 uppercase tracking-wider">
                {tr(lang, 'Rapport Officiel', 'تقرير رسمي')}
              </span>
              <h2 className="text-base sm:text-lg font-bold text-white mt-0.5">
                {tr(lang, "Situation Globale des Piles & Cuves d'Huile", 'الوضعية العامة لخزانات وصهاريج الزيت')}
              </h2>
              <p className="text-xs text-violet-300/65">
                {tr(lang, 'Arrêté au', 'موقوف بتاريخ')} <span dir="ltr">{todayFormatted}</span> &bull; {settings.nomEntreprise}
              </p>
            </div>

            <button
              onClick={() => exporterSituationStockExcel(cuvesDetails, id => {
                const c = cuvesDetails.find(x => x.id === id);
                return c ? c.stockActuel : 0;
              }, settings.nomEntreprise, lang)}
              className="no-print w-full sm:w-auto justify-center min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 border border-emerald-400/25 bg-emerald-500/15 text-emerald-200 rounded-full text-xs font-bold hover:bg-emerald-500/25 cursor-pointer transition"
            >
              <Download className="w-4 h-4 text-emerald-300" />
              <span>{tr(lang, 'Télécharger Excel (.xlsx)', 'تحميل ملف إكسل (.xlsx)')}</span>
            </button>
          </div>

          <div className="hidden md:block print:block overflow-x-auto print:overflow-visible">
            <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs print:border print:border-zinc-300`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase tracking-wider border-b border-violet-300/12 print:bg-zinc-100 print:text-black print:border-b-2 print:border-black">
                <tr>
                  <th className="py-2.5 px-3">{tr(lang, 'N° Pile', 'رقم الخزان')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Désignation', 'التسمية')}</th>
                  <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Capacité Max', 'السعة القصوى')}</th>
                  <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Stock Actuel', 'المخزون الحالي')}</th>
                  <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Disponible', 'السعة المتاحة')}</th>
                  <th className="py-2.5 px-3 text-center">{tr(lang, 'Taux', 'النسبة')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Clients Associés', 'المودِعون المرتبطون')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8 print:divide-zinc-200">
                {cuvesDetails.map((c, idx) => (
                  <tr key={c.id} className={`hover:bg-violet-400/[0.06] ${idx % 2 === 1 ? 'print:bg-zinc-50' : ''}`}>
                    <td className="py-2.5 px-3 font-mono font-bold text-white print:text-black">{c.numero}</td>
                    <td className="py-2.5 px-3 font-semibold text-violet-100 print:text-black">{c.nom}</td>
                    <td className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums text-violet-200/80 print:text-black`} dir="ltr">{formatNumberLocalized(c.capaciteMax, lang)} L</td>
                    <td className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'} font-mono font-bold tabular-nums text-emerald-300 print:text-black`} dir="ltr">{formatNumberLocalized(c.stockActuel, lang)} L</td>
                    <td className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums text-violet-200/80 print:text-zinc-800`} dir="ltr">{formatNumberLocalized(c.capaciteRestante, lang)} L</td>
                    <td className="py-2.5 px-3 text-center font-bold tabular-nums text-white print:text-black">{c.tauxRemplissage}%</td>
                    <td className="py-2.5 px-3 text-[11px] text-violet-300/70 print:text-zinc-800">
                      {c.clients.map(cl => `${cl.client.nomComplet} (${cl.quantite}L)`).join(isRtl ? '، ' : ', ') || tr(lang, 'Vide', 'فارغ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Screen Situation Cards */}
          <div className="md:hidden print:hidden divide-y divide-violet-300/10 rounded-2xl border border-violet-300/12 bg-[#151126]/60 overflow-hidden">
            {cuvesDetails.map((c) => (
              <div key={`rs-${c.id}`} className="p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-amber-300">{c.numero}</span>
                    <span className="mx-1.5 text-white font-bold">{c.nom}</span>
                  </div>
                  <span className="font-mono font-extrabold text-emerald-300" dir="ltr">
                    {formatNumberLocalized(c.stockActuel, lang)} L
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-violet-300/70">
                  <span dir="ltr">
                    {c.tauxRemplissage}% &bull; {tr(lang, 'Libre:', 'المتاح:')} {formatNumberLocalized(c.capaciteRestante, lang)} L
                  </span>
                  <span dir="ltr">/ {formatNumberLocalized(c.capaciteMax, lang)} L</span>
                </div>
                <div className="text-[11px] text-violet-200/75">
                  {c.clients.map(cl => `${cl.client.nomComplet} (${cl.quantite}L)`).join(isRtl ? '، ' : ', ') || tr(lang, 'Vide', 'فارغ')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Relevé Déposant / Client */}
      {reportType === 'client' && (
        <div className="erp-glass-surface rounded-2xl p-4 sm:p-6 space-y-4 print:bg-white print:text-black print:border-0 print:shadow-none print:p-0 print:rounded-none">
          <div className="no-print flex flex-wrap justify-between items-center gap-3 pb-4 border-b border-violet-300/12">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
              <label className="text-xs font-bold text-violet-200/80 shrink-0">
                {tr(lang, 'Sélectionner un Client :', 'اختيار حريف:')}
              </label>
              <select
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(e.target.value)}
                className="w-full sm:w-auto px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white font-medium focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              >
                {clients.map(c => (
                  <option key={c.id} value={c.id}>{c.codeClient} - {c.nomComplet}</option>
                ))}
              </select>
            </div>

            {currentClient && (
              <button
                onClick={() => exporterReleveClientExcel(currentClient, clientMouvements, cuves, clientSoldeTotal, lang)}
                className="w-full sm:w-auto justify-center min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 border border-emerald-400/25 bg-emerald-500/15 text-emerald-200 rounded-full text-xs font-bold hover:bg-emerald-500/25 cursor-pointer transition"
              >
                <Download className="w-4 h-4 text-emerald-300" />
                <span>{tr(lang, 'Exporter Relevé Client (.xlsx)', 'تصدير كشف الحريف (.xlsx)')}</span>
              </button>
            )}
          </div>

          {currentClient && (
            <div className="space-y-4">
              <div className="bg-[#151126]/80 p-4 rounded-2xl border border-violet-300/12 flex flex-wrap justify-between items-center gap-3 print:bg-zinc-50 print:border-2 print:border-black print:rounded-none">
                <div>
                  <h3 className="text-base font-extrabold text-white print:text-black">{currentClient.nomComplet}</h3>
                  <div className="text-xs text-violet-300/65 font-mono mt-0.5 print:text-zinc-700">
                    {currentClient.codeClient} {currentClient.telephone && <>&bull; <span dir="ltr">{currentClient.telephone}</span></>}
                  </div>
                </div>
                <div className={isRtl ? 'text-left' : 'text-right'}>
                  <span className="text-[10px] font-bold text-violet-300/60 uppercase print:text-zinc-600">
                    {tr(lang, 'Solde Net Disponible', 'الرصيد الصافي المتاح')}
                  </span>
                  <div className="text-xl sm:text-2xl font-black font-mono tabular-nums text-emerald-300 print:text-black" dir="ltr">
                    {formatNumberLocalized(clientSoldeTotal, lang, { minimumFractionDigits: 1 })} L
                  </div>
                </div>
              </div>

              <div className="hidden md:block print:block overflow-x-auto print:overflow-visible">
                <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs border border-violet-300/12 rounded-xl print:border-zinc-300 print:rounded-none`}>
                  <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase print:bg-zinc-100 print:text-black print:border-b-2 print:border-black">
                    <tr>
                      <th className="py-2.5 px-3">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                      <th className="py-2.5 px-3">{tr(lang, 'Date', 'التاريخ')}</th>
                      <th className="py-2.5 px-3">{tr(lang, 'Opération', 'العملية')}</th>
                      <th className="py-2.5 px-3">{tr(lang, 'Cuve', 'الخزان')}</th>
                      <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Quantité', 'الكمية')}</th>
                      <th className="no-print py-2.5 px-3 text-center">{tr(lang, 'Bon A4', 'وصل A4')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-violet-300/8 print:divide-zinc-200">
                    {clientMouvements.map((m, idx) => {
                      const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition(m);
                      const cuve = cuves.find(c => c.id === m.cuveId);
                      return (
                        <tr
                          key={m.id}
                          className={
                            m.estAnnule
                              ? 'bg-rose-500/[0.08] line-through text-violet-300/45 print:bg-zinc-50 print:text-zinc-500'
                              : idx % 2 === 1
                              ? 'hover:bg-violet-400/[0.06] print:bg-zinc-50'
                              : 'hover:bg-violet-400/[0.06]'
                          }
                        >
                          <td className="py-2.5 px-3 font-mono font-bold text-white print:text-black">{m.numeroBon}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-violet-200/80 print:text-zinc-800">{formatDateLocalized(m.dateMouvement, lang)}</td>
                          <td className="py-2.5 px-3 uppercase font-bold text-[10px] text-violet-100 print:text-black">
                            <div>{formatMovementTypeLabel(m.typeMouvement, lang)}</div>
                            {m.typeMouvement === 'TRANSFERT_PROPRIETE' && m.sourceClientNom && m.destClientNom && (
                              <div className="text-[9px] font-normal normal-case text-amber-200/80 print:text-zinc-600">
                                {m.sourceClientNom} &rarr; {m.destClientNom}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-violet-200/80 print:text-black">{cuve ? `${cuve.numero} - ${cuve.nom}` : '-'}</td>
                          <td className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'} font-mono font-bold tabular-nums ${isEntree ? 'text-emerald-300' : 'text-amber-300'} print:text-black`} dir="ltr">
                            {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang)} L
                          </td>
                          <td className="no-print py-2.5 px-3 text-center">
                            <button
                              onClick={() => onPrintBon(m)}
                              className="p-1.5 rounded-lg text-violet-200/75 hover:text-emerald-300 hover:bg-emerald-500/15 cursor-pointer transition"
                              title={tr(lang, 'Réimprimer le bon', 'إعادة طباعة الوصل')}
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Screen Client Cards */}
              <div className="md:hidden print:hidden divide-y divide-violet-300/10 rounded-2xl border border-violet-300/12 bg-[#151126]/60 overflow-hidden">
                {clientMouvements.map((m) => {
                  const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition(m);
                  const cuve = cuves.find(c => c.id === m.cuveId);
                  return (
                    <div key={`rc-${m.id}`} className={`p-3.5 flex items-center justify-between gap-2 text-xs ${m.estAnnule ? 'bg-rose-500/[0.08] line-through text-violet-300/45' : ''}`}>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-white">{m.numeroBon}</span>
                          <span className="text-[10px] font-bold text-violet-300/80 uppercase">{formatMovementTypeLabel(m.typeMouvement, lang)}</span>
                        </div>
                        <div className="text-[11px] text-violet-300/65 truncate mt-0.5">
                          {cuve ? `${cuve.numero} - ${cuve.nom}` : '-'} &bull; {formatDateLocalized(m.dateMouvement, lang)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`font-mono font-bold tabular-nums ${isEntree ? 'text-emerald-300' : 'text-amber-300'}`} dir="ltr">
                          {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang)} L
                        </span>
                        <button
                          type="button"
                          onClick={() => onPrintBon(m)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full bg-white/[0.06] text-violet-100 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Mouvements d'une cuve */}
      {reportType === 'cuve' && (
        <div className="erp-glass-surface rounded-2xl p-4 sm:p-6 space-y-4 print:bg-white print:text-black print:border-0 print:shadow-none print:p-0 print:rounded-none">
          <div className="no-print flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 pb-4 border-b border-violet-300/12">
            <label className="text-xs font-bold text-violet-200/80 shrink-0">
              {tr(lang, 'Sélectionner la Cuve :', 'اختيار الخزان:')}
            </label>
            <select
              value={selectedCuveId}
              onChange={(e) => setSelectedCuveId(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white font-medium focus:outline-none focus:ring-2 focus:ring-violet-500/30"
            >
              {cuves.map(c => (
                <option key={c.id} value={c.id}>{c.numero} - {c.nom}</option>
              ))}
            </select>
          </div>

          {currentCuve && (
            <div className="space-y-4">
              <div className="bg-[#151126]/80 p-4 rounded-2xl border border-violet-300/12 flex flex-wrap justify-between items-center gap-3 print:bg-zinc-50 print:border-2 print:border-black print:rounded-none">
                <div>
                  <h3 className="text-base font-extrabold text-white print:text-black">{currentCuve.numero} - {currentCuve.nom}</h3>
                  <div className="text-xs text-violet-300/65 mt-0.5 print:text-zinc-700">
                    {tr(lang, 'Capacité max :', 'السعة القصوى:')} <span dir="ltr">{formatNumberLocalized(currentCuve.capaciteMax, lang)}</span> {tr(lang, 'L', 'لتر')} &bull;{' '}
                    {tr(lang, 'Libre :', 'المتاح:')} <span dir="ltr">{formatNumberLocalized(currentCuve.capaciteRestante, lang)}</span> {tr(lang, 'L', 'لتر')}
                  </div>
                </div>
                <div className={isRtl ? 'text-left' : 'text-right'}>
                  <span className="text-[10px] font-bold text-violet-300/60 uppercase print:text-zinc-600">
                    {tr(lang, 'Stock Actuel', 'المخزون الحالي')}
                  </span>
                  <div className="text-xl sm:text-2xl font-black font-mono tabular-nums text-emerald-300 print:text-black" dir="ltr">
                    {formatNumberLocalized(currentCuve.stockActuel, lang)} L ({currentCuve.tauxRemplissage}%)
                  </div>
                </div>
              </div>

              <div className="hidden md:block print:block overflow-x-auto print:overflow-visible">
                <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs border border-violet-300/12 rounded-xl print:border-zinc-300 print:rounded-none`}>
                  <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase print:bg-zinc-100 print:text-black print:border-b-2 print:border-black">
                    <tr>
                      <th className="py-2.5 px-3">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                      <th className="py-2.5 px-3">{tr(lang, 'Date', 'التاريخ')}</th>
                      <th className="py-2.5 px-3">{tr(lang, 'Type', 'النوع')}</th>
                      <th className="py-2.5 px-3">{tr(lang, 'Client', 'الحريف')}</th>
                      <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Quantité', 'الكمية')}</th>
                      <th className="no-print py-2.5 px-3 text-center">{tr(lang, 'Bon', 'الوصل')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-violet-300/8 print:divide-zinc-200">
                    {cuveMouvements.map((m, idx) => {
                      const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition(m);
                      const cl = clients.find(c => c.id === m.clientId);
                      return (
                        <tr
                          key={m.id}
                          className={
                            m.estAnnule
                              ? 'bg-rose-500/[0.08] line-through text-violet-300/45 print:bg-zinc-50 print:text-zinc-500'
                              : idx % 2 === 1
                              ? 'hover:bg-violet-400/[0.06] print:bg-zinc-50'
                              : 'hover:bg-violet-400/[0.06]'
                          }
                        >
                          <td className="py-2.5 px-3 font-mono font-bold text-white print:text-black">{m.numeroBon}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-violet-200/80 print:text-zinc-800">{formatDateLocalized(m.dateMouvement, lang)}</td>
                          <td className="py-2.5 px-3 uppercase font-bold text-[10px] text-violet-100 print:text-black">{formatMovementTypeLabel(m.typeMouvement, lang)}</td>
                          <td className="py-2.5 px-3 text-violet-100 print:text-black">
                            <div>{cl?.nomComplet}</div>
                            {m.typeMouvement === 'TRANSFERT_PROPRIETE' && m.sourceClientNom && m.destClientNom && (
                              <div className="text-[10px] text-amber-200/80 print:text-zinc-600">
                                {m.sourceClientNom} &rarr; {m.destClientNom}
                              </div>
                            )}
                          </td>
                          <td className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'} font-mono font-bold tabular-nums ${isEntree ? 'text-emerald-300' : 'text-amber-300'} print:text-black`} dir="ltr">
                            {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang)} L
                          </td>
                          <td className="no-print py-2.5 px-3 text-center">
                            <button
                              onClick={() => onPrintBon(m)}
                              className="p-1.5 rounded-lg text-violet-200/75 hover:text-emerald-300 hover:bg-emerald-500/15 cursor-pointer transition"
                              title={tr(lang, 'Réimprimer le bon', 'إعادة طباعة الوصل')}
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Screen Cuve Cards */}
              <div className="md:hidden print:hidden divide-y divide-violet-300/10 rounded-2xl border border-violet-300/12 bg-[#151126]/60 overflow-hidden">
                {cuveMouvements.map((m) => {
                  const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition(m);
                  const cl = clients.find(c => c.id === m.clientId);
                  return (
                    <div key={`rcu-${m.id}`} className={`p-3.5 flex items-center justify-between gap-2 text-xs ${m.estAnnule ? 'bg-rose-500/[0.08] line-through text-violet-300/45' : ''}`}>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-white">{m.numeroBon}</span>
                          <span className="text-[10px] font-bold text-violet-300/80 uppercase">{formatMovementTypeLabel(m.typeMouvement, lang)}</span>
                        </div>
                        <div className="text-[11px] text-violet-300/65 truncate mt-0.5">
                          {cl?.nomComplet} &bull; {formatDateLocalized(m.dateMouvement, lang)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`font-mono font-bold tabular-nums ${isEntree ? 'text-emerald-300' : 'text-amber-300'}`} dir="ltr">
                          {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang)} L
                        </span>
                        <button
                          type="button"
                          onClick={() => onPrintBon(m)}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full bg-white/[0.06] text-violet-100 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Bilan Périodique */}
      {reportType === 'periode' && (
        <div className="erp-glass-surface rounded-2xl p-4 sm:p-6 space-y-4 print:bg-white print:text-black print:border-0 print:shadow-none print:p-0 print:rounded-none">
          <div className="no-print flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-violet-300/12">
            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              <span className="text-xs font-bold text-violet-200/80">
                {tr(lang, 'Période :', 'الفترة:')}
              </span>
              <div className="flex rounded-full bg-white/[0.06] p-0.5 border border-violet-300/15">
                {(['jour', 'mois', 'annee'] as const).map(p => (
                  <button
                    key={p}
                    onClick={() => setSelectedPeriod(p)}
                    className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-bold capitalize transition cursor-pointer ${
                      selectedPeriod === p ? 'bg-violet-500/30 text-white shadow-xs' : 'text-violet-300/70 hover:text-white'
                    }`}
                  >
                    {p === 'jour'
                      ? tr(lang, 'Jour', 'يوم')
                      : p === 'mois'
                      ? tr(lang, 'Mois', 'شهر')
                      : tr(lang, 'Année', 'سنة')}
                  </button>
                ))}
              </div>

              <input
                type={selectedPeriod === 'jour' ? 'date' : selectedPeriod === 'mois' ? 'month' : 'number'}
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="flex-1 sm:flex-initial px-2.5 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              />
            </div>

            <button
              onClick={() => exporterHistoriqueMouvementsExcel(filteredByPeriod, clients, cuves, lang)}
              className="w-full sm:w-auto justify-center min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 border border-emerald-400/25 bg-emerald-500/15 text-emerald-200 rounded-full text-xs font-bold hover:bg-emerald-500/25 cursor-pointer transition"
            >
              <Download className="w-4 h-4 text-emerald-300" />
              <span>{tr(lang, 'Exporter Bilan Période (.xlsx)', 'تصدير حصيلة الفترة (.xlsx)')}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div className="bg-emerald-500/15 border border-emerald-400/25 p-4 rounded-2xl print:bg-zinc-50 print:border-2 print:border-black print:rounded-none">
              <span className="text-xs font-bold text-emerald-200 uppercase print:text-zinc-700">
                {tr(lang, 'Total Entrées Réceptionnées', 'إجمالي الإيداعات المستلمة')}
              </span>
              <div className="text-xl sm:text-2xl font-black font-mono tabular-nums text-emerald-300 mt-1 print:text-black" dir="ltr">
                +{formatNumberLocalized(totalPeriodEntrees, lang)} {tr(lang, 'Litres', 'لتر')}
              </div>
            </div>

            <div className="bg-amber-500/15 border border-amber-400/25 p-4 rounded-2xl print:bg-zinc-50 print:border-2 print:border-black print:rounded-none">
              <span className="text-xs font-bold text-amber-200 uppercase print:text-zinc-700">
                {tr(lang, 'Total Sorties Livrées', 'إجمالي السحوبات المسلّمة')}
              </span>
              <div className="text-xl sm:text-2xl font-black font-mono tabular-nums text-amber-300 mt-1 print:text-black" dir="ltr">
                -{formatNumberLocalized(totalPeriodSorties, lang)} {tr(lang, 'Litres', 'لتر')}
              </div>
            </div>
          </div>

          <div className="hidden md:block print:block overflow-x-auto mt-4 print:overflow-visible">
            <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs border border-violet-300/12 rounded-xl print:border-zinc-300 print:rounded-none`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase print:bg-zinc-100 print:text-black print:border-b-2 print:border-black">
                <tr>
                  <th className="py-2.5 px-3">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Date', 'التاريخ')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Type', 'النوع')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Client', 'الحريف')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Cuve', 'الخزان')}</th>
                  <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Quantité (L)', 'الكمية (لتر)')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8 print:divide-zinc-200">
                {filteredByPeriod.map((m, idx) => {
                  const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition(m);
                  const cl = clients.find(c => c.id === m.clientId);
                  const cu = cuves.find(c => c.id === m.cuveId);
                  return (
                    <tr
                      key={m.id}
                      className={
                        m.estAnnule
                          ? 'bg-rose-500/[0.08] line-through text-violet-300/45 print:bg-zinc-50 print:text-zinc-500'
                          : idx % 2 === 1
                          ? 'hover:bg-violet-400/[0.06] print:bg-zinc-50'
                          : 'hover:bg-violet-400/[0.06]'
                      }
                    >
                      <td className="py-2 px-3 font-mono font-bold text-white print:text-black">{m.numeroBon}</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-violet-200/80 print:text-zinc-800">{formatDateLocalized(m.dateMouvement, lang)}</td>
                      <td className="py-2 px-3 uppercase text-[10px] font-bold text-violet-100 print:text-black">{formatMovementTypeLabel(m.typeMouvement, lang)}</td>
                      <td className="py-2 px-3 text-violet-100 print:text-black">{cl?.nomComplet}</td>
                      <td className="py-2 px-3 text-violet-200/80 print:text-black">{cu?.numero}</td>
                      <td className={`py-2 px-3 ${isRtl ? 'text-left' : 'text-right'} font-mono font-bold tabular-nums ${isEntree ? 'text-emerald-300' : 'text-amber-300'} print:text-black`} dir="ltr">
                        {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang)} L
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Screen Period Cards */}
          <div className="md:hidden print:hidden divide-y divide-violet-300/10 rounded-2xl border border-violet-300/12 bg-[#151126]/60 overflow-hidden">
            {filteredByPeriod.map((m) => {
              const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition(m);
              const cl = clients.find(c => c.id === m.clientId);
              const cu = cuves.find(c => c.id === m.cuveId);
              return (
                <div key={`rp-${m.id}`} className={`p-3.5 flex items-center justify-between gap-2 text-xs ${m.estAnnule ? 'bg-rose-500/[0.08] line-through text-violet-300/45' : ''}`}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-white">{m.numeroBon}</span>
                      <span className="text-[10px] font-bold text-violet-300/80 uppercase">{formatMovementTypeLabel(m.typeMouvement, lang)}</span>
                    </div>
                    <div className="text-[11px] text-violet-300/65 truncate mt-0.5">
                      {cl?.nomComplet} &bull; {cu?.numero} &bull; {formatDateLocalized(m.dateMouvement, lang)}
                    </div>
                  </div>
                  <span className={`font-mono font-bold tabular-nums shrink-0 ${isEntree ? 'text-emerald-300' : 'text-amber-300'}`} dir="ltr">
                    {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang)} L
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

    </div>
  );
};
