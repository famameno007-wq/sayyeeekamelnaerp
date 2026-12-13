import React from 'react';
import { 
  Database, 
  TrendingUp, 
  TrendingDown, 
  AlertTriangle, 
  CheckCircle2, 
  Droplet, 
  Users, 
  ArrowUpRight, 
  ArrowDownLeft, 
  Plus, 
  Layers,
  ShieldCheck,
  PlusCircle,
  MinusCircle,
  ArrowLeftRight,
  Share2,
  Smartphone
} from 'lucide-react';
import { CuveDetails, Movement, Client, ClientBalance, AppSettings } from '../types';
import {
  Language,
  tr,
  isRtlLang,
  formatMovementTypeLabel,
  formatNumberLocalized,
  formatDateLocalized,
  getNumberLocaleForLang,
} from '../lib/i18n';
import { getLocalTodayIsoDate } from '../lib/dateUtils';

interface DashboardProps {
  cuvesDetails: CuveDetails[];
  mouvements: Movement[];
  clients: Client[];
  clientBalances: ClientBalance[];
  onOpenEntreeForCuve: (cuveId: string) => void;
  onOpenSortieForClient: (clientId: string) => void;
  onOpenEntree?: () => void;
  onOpenSortie?: () => void;
  onOpenTransfert?: () => void;
  onOpenPropertyTransfer?: () => void;
  onPrintBon?: (movement: Movement) => void;
  onSelectTab: (tabKey: string) => void;
  canCreateStock?: boolean;
  settings: AppSettings;
  lang?: Language;
}

export const Dashboard: React.FC<DashboardProps> = ({
  cuvesDetails,
  mouvements,
  clients,
  clientBalances,
  onOpenEntreeForCuve,
  onOpenSortieForClient,
  onOpenEntree,
  onOpenSortie,
  onOpenTransfert,
  onOpenPropertyTransfer,
  onPrintBon,
  onSelectTab,
  canCreateStock = true,
  settings,
  lang = 'fr'
}) => {
  const isRtl = isRtlLang(lang);
  const unitLabel = settings.unite === 'L' ? tr(lang, 'L', 'ل') : settings.unite;
  const numLocale = getNumberLocaleForLang(lang);
  // Calculs globaux
  const activeCuves = cuvesDetails.filter(c => c.active);
  const totalCapacite = activeCuves.reduce((acc, c) => acc + c.capaciteMax, 0);
  const totalStock = activeCuves.reduce((acc, c) => acc + c.stockActuel, 0);
  const totalRestant = Math.max(0, totalCapacite - totalStock);
  const tauxGlobal = totalCapacite > 0 ? Math.round((totalStock / totalCapacite) * 1000) / 10 : 0;

  // Mouvements du jour
  const todayStr = getLocalTodayIsoDate();
  const mouvementsJour = mouvements.filter(m => m.dateMouvement.slice(0, 10) === todayStr && !m.estAnnule);
  const isPropAcquisition = (m: Movement) =>
    m.typeMouvement === 'TRANSFERT_PROPRIETE' && Boolean(m.destClientId && m.clientId === m.destClientId);
  const isInterTankPropTransfer = (m: Movement) =>
    m.typeMouvement === 'TRANSFERT_PROPRIETE' &&
    Boolean(m.sourceCuveId && m.destCuveId && m.sourceCuveId !== m.destCuveId);

  const entreesJour = mouvementsJour
    .filter(
      m =>
        m.typeMouvement === 'ENTREE' ||
        m.typeMouvement === 'TRANSFERT_ENTREE' ||
        (isInterTankPropTransfer(m) && isPropAcquisition(m))
    )
    .reduce((acc, m) => acc + m.quantite, 0);

  const sortiesJour = mouvementsJour
    .filter(
      m =>
        m.typeMouvement === 'SORTIE' ||
        m.typeMouvement === 'TRANSFERT_SORTIE' ||
        (isInterTankPropTransfer(m) && !isPropAcquisition(m))
    )
    .reduce((acc, m) => acc + m.quantite, 0);

  const bonsEntreeJourCount = new Set(
    mouvementsJour
      .filter(m => m.typeMouvement === 'ENTREE')
      .map(m => m.mouvementOrigineId || m.numeroBon)
  ).size;

  const bonsSortieJourCount = new Set(
    mouvementsJour
      .filter(m => m.typeMouvement === 'SORTIE')
      .map(m => m.mouvementOrigineId || m.numeroBon)
  ).size;

  // Alertes de cuves presque pleines
  const alertesCuves = activeCuves.filter(c => c.tauxRemplissage >= settings.alertSeuilRemplissage);

  return (
    <div className="space-y-4 sm:space-y-6">
      
      {/* SECTION SPÉCIALE SMARTPHONE : Actions Rapides & Synthèse Tactile */}
      <div className="md:hidden space-y-3">
        
        {/* Barre de Boutons Tactiles (Touch targets >= 48px) */}
        {canCreateStock && (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onOpenEntree ? onOpenEntree() : onOpenEntreeForCuve(activeCuves[0]?.id || '')}
                className="flex items-center justify-center gap-2 py-3 px-3.5 bg-emerald-600/90 hover:bg-emerald-500 border border-emerald-400/25 active:scale-95 text-white font-extrabold text-sm rounded-full shadow-sm transition cursor-pointer"
              >
                <PlusCircle className="w-5 h-5 text-emerald-100" />
                <span>{tr(lang, "+ Entrée d'Huile", '+ دخول زيت')}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenSortie ? onOpenSortie() : onOpenSortieForClient('')}
                className="flex items-center justify-center gap-2 py-3 px-3.5 bg-amber-500/90 hover:bg-amber-400 border border-amber-300/30 active:scale-95 text-slate-950 font-extrabold text-sm rounded-full shadow-sm transition cursor-pointer"
              >
                <MinusCircle className="w-5 h-5 text-slate-950" />
                <span>{tr(lang, "- Sortie d'Huile", '- خروج زيت')}</span>
              </button>
            </div>

            {/* Transferts rapides tactiles */}
            {(onOpenTransfert || onOpenPropertyTransfer) && (
              <div className={`grid gap-2 ${onOpenTransfert && onOpenPropertyTransfer ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {onOpenTransfert && (
                  <button
                    type="button"
                    onClick={onOpenTransfert}
                    className="w-full flex items-center justify-center gap-1.5 py-2.5 px-3 bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/25 active:scale-98 font-bold text-xs rounded-full transition cursor-pointer"
                  >
                    <ArrowLeftRight className="w-4 h-4 text-sky-300 shrink-0" />
                    <span className="truncate">{tr(lang, 'Transférer entre cuves', 'تحويل بين الخزانات')}</span>
                  </button>
                )}
                {onOpenPropertyTransfer && (
                  <button
                    type="button"
                    onClick={onOpenPropertyTransfer}
                    className="w-full flex items-center justify-center gap-1.5 py-2.5 px-3 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/30 active:scale-98 font-bold text-xs rounded-full transition cursor-pointer"
                  >
                    <Users className="w-4 h-4 text-amber-300 shrink-0" />
                    <span className="truncate">{tr(lang, 'Transfert propriété', 'تحويل الملكية')}</span>
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* Mini Carte Synthèse Mobile */}
        <div className="erp-glass-card rounded-2xl p-3.5">
          <div className="flex items-center justify-between text-xs pb-2 border-b border-violet-300/12">
            <span className="font-bold text-white flex items-center gap-1.5">
              <Droplet className="w-4 h-4 text-emerald-400 fill-emerald-400/30" />
              {tr(lang, 'État Général de la Cuverie', 'الوضع العام للخزانات')}
            </span>
            <span className="text-[11px] font-mono font-bold text-emerald-300 bg-emerald-500/15 px-2.5 py-0.5 rounded-full border border-emerald-400/25">
              {activeCuves.length} {tr(lang, 'cuves actives', 'خزانات نشطة')}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2.5">
            <div>
              <span className="text-[10px] uppercase font-bold text-violet-300/65 block">
                {tr(lang, 'Stock Total Stocké', 'إجمالي المخزون')}
              </span>
              <span className="font-mono tabular-nums font-extrabold text-base text-white">
                {formatNumberLocalized(totalStock, lang, { maximumFractionDigits: 1 })} {unitLabel}
              </span>
              <div className="text-[10px] text-emerald-300 font-semibold mt-0.5">
                {tauxGlobal}% {tr(lang, 'de la capacité', 'من السعة')}
              </div>
            </div>

            <div>
              <span className="text-[10px] uppercase font-bold text-violet-300/65 block">
                {tr(lang, 'Capacité Libre', 'السعة الشاغرة')}
              </span>
              <span className="font-mono tabular-nums font-extrabold text-base text-amber-300">
                {formatNumberLocalized(totalRestant, lang, { maximumFractionDigits: 1 })} {unitLabel}
              </span>
              <div className="text-[10px] text-violet-300/65 font-semibold mt-0.5 font-mono tabular-nums">
                {tr(lang, 'Total :', 'الإجمالي:')} {formatNumberLocalized(totalCapacite, lang)} {tr(lang, 'L', 'ل')}
              </div>
            </div>
          </div>

          {/* Statistiques Journalières Mobile */}
          <div className="mt-3 pt-2.5 border-t border-violet-300/12 grid grid-cols-2 gap-2 text-xs">
            <div className="bg-emerald-500/[0.08] p-2.5 rounded-xl border border-emerald-400/20">
              <span className="text-[10px] font-bold text-emerald-300/90 block">
                {tr(lang, 'Entrées du jour', 'دخول اليوم')}
              </span>
              <span className="font-mono tabular-nums font-extrabold text-sm text-emerald-300">
                +{formatNumberLocalized(entreesJour, lang, { maximumFractionDigits: 1 })} {tr(lang, 'L', 'ل')}
              </span>
            </div>
            <div className="bg-amber-500/[0.08] p-2.5 rounded-xl border border-amber-400/20">
              <span className="text-[10px] font-bold text-amber-300/90 block">
                {tr(lang, 'Sorties du jour', 'خروج اليوم')}
              </span>
              <span className="font-mono tabular-nums font-extrabold text-sm text-amber-300">
                -{formatNumberLocalized(sortiesJour, lang, { maximumFractionDigits: 1 })} {tr(lang, 'L', 'ل')}
              </span>
            </div>
          </div>
        </div>

      </div>
      
      {/* Alertes d'encombrement / Cuves presque pleines */}
      {alertesCuves.length > 0 && (
        <div className={`erp-glass-card bg-amber-500/[0.09] border border-amber-400/25 ${isRtl ? 'border-r-4 rounded-l-2xl border-r-amber-400' : 'border-l-4 rounded-r-2xl border-l-amber-400'} p-4 flex items-start gap-3`}>
          <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="flex-1">
            <h4 className="text-sm font-bold text-amber-200">
              {tr(
                lang,
                'Alerte Capacité Cuverie ({count} cuve(s) en vigilance)',
                'تنبيه امتلاء الخزانات ({count} خزان قيد المراقبة)',
                { count: alertesCuves.length }
              )}
            </h4>
            <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-amber-200/90">
              {alertesCuves.map(c => (
                <span key={c.id} className="inline-flex items-center gap-1 bg-amber-500/15 font-medium px-2.5 py-1 rounded-full border border-amber-400/25 font-mono tabular-nums">
                  <strong>{c.numero} - {c.nom}</strong> : {formatNumberLocalized(c.stockActuel, lang)} {tr(lang, 'L', 'ل')} / {formatNumberLocalized(c.capaciteMax, lang)} {tr(lang, 'L', 'ل')} ({c.tauxRemplissage}% {tr(lang, 'plein', 'ممتلئ')})
                  &bull; {tr(lang, 'Reste :', 'المتبقي :')} {formatNumberLocalized(c.capaciteRestante, lang)} {tr(lang, 'L', 'ل')}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Cartes KPI Principales (masquées sur smartphone car déjà résumées dans la carte synthèse tactile ci-dessus) */}
      <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-4">
        
        {/* Total Stocké */}
        <div className="erp-glass-card rounded-2xl p-5 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-violet-300/70">
                {tr(lang, 'Stock Total en Cuves', 'الرصيد الجملي بالخزانات')}
              </p>
              <h3 className="text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                {formatNumberLocalized(totalStock, lang, { minimumFractionDigits: settings.precisionDecimales, maximumFractionDigits: settings.precisionDecimales })}
                <span className="text-sm font-semibold text-emerald-300 ms-1.5">{unitLabel}</span>
              </h3>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center">
              <Droplet className="w-5 h-5 fill-emerald-400/20" />
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-violet-300/70 pt-3 border-t border-violet-300/12">
            <span>{tr(lang, 'Taux de remplissage :', 'نسبة الامتلاء:')}</span>
            <span className="font-bold font-mono tabular-nums text-emerald-300">{tauxGlobal}%</span>
          </div>
          {/* Progress bar */}
          <div className="w-full bg-white/[0.06] rounded-full h-1.5 mt-2 overflow-hidden">
            <div 
              className="bg-gradient-to-r from-emerald-500 to-teal-400 h-1.5 rounded-full transition-all duration-500" 
              style={{ width: `${Math.min(100, tauxGlobal)}%` }}
            />
          </div>
        </div>

        {/* Capacité Restante Libre */}
        <div className="erp-glass-card rounded-2xl p-5 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-violet-300/70">
                {tr(lang, 'Capacité Restante Libre', 'السعة الشاغرة المتاحة')}
              </p>
              <h3 className="text-2xl font-extrabold font-mono tabular-nums text-white mt-1">
                {formatNumberLocalized(totalRestant, lang, { minimumFractionDigits: settings.precisionDecimales, maximumFractionDigits: settings.precisionDecimales })}
                <span className="text-sm font-semibold text-amber-300 ms-1.5">{unitLabel}</span>
              </h3>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/25 text-amber-300 flex items-center justify-center">
              <Database className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-violet-300/70 pt-3 border-t border-violet-300/12">
            <span>{tr(lang, 'Capacité totale installation :', 'طاقة الاستيعاب القصوى:')}</span>
            <span className="font-bold font-mono tabular-nums text-white">{formatNumberLocalized(totalCapacite, lang)} {tr(lang, 'L', 'ل')}</span>
          </div>
          <div className="w-full bg-white/[0.06] rounded-full h-1.5 mt-2 overflow-hidden">
            <div 
              className="bg-gradient-to-r from-amber-500 to-yellow-400 h-1.5 rounded-full transition-all duration-500" 
              style={{ width: `${Math.max(0, 100 - tauxGlobal)}%` }}
            />
          </div>
        </div>

        {/* Entrées du jour */}
        <div className="erp-glass-card rounded-2xl p-5 border-emerald-400/20 bg-emerald-500/[0.06]">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-300/80">
                {tr(lang, "Entrées du Jour (Aujourd'hui)", 'الكميات الداخلة اليوم')}
              </p>
              <h3 className="text-2xl font-extrabold font-mono tabular-nums text-emerald-300 mt-1">
                +{formatNumberLocalized(entreesJour, lang, { minimumFractionDigits: 1 })}
                <span className="text-sm font-semibold text-emerald-200/70 ms-1.5">{tr(lang, 'L', 'ل')}</span>
              </h3>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center">
              <ArrowDownLeft className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-violet-300/70 pt-3 border-t border-violet-300/12">
            <span>{tr(lang, "Bons de réception aujourd'hui :", 'وصولات الاستلام اليوم:')}</span>
            <span className="font-bold font-mono tabular-nums text-white">
              {bonsEntreeJourCount} {tr(lang, 'bons', 'وصل')}
            </span>
          </div>
        </div>

        {/* Sorties du jour */}
        <div className="erp-glass-card rounded-2xl p-5 border-amber-400/20 bg-amber-500/[0.06]">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-300/80">
                {tr(lang, 'Sorties / Retraits du Jour', 'الكميات الخارجة اليوم')}
              </p>
              <h3 className="text-2xl font-extrabold font-mono tabular-nums text-amber-300 mt-1">
                -{formatNumberLocalized(sortiesJour, lang, { minimumFractionDigits: 1 })}
                <span className="text-sm font-semibold text-amber-200/70 ms-1.5">{tr(lang, 'L', 'ل')}</span>
              </h3>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/25 text-amber-300 flex items-center justify-center">
              <ArrowUpRight className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-violet-300/70 pt-3 border-t border-violet-300/12">
            <span>{tr(lang, "Bons de sortie aujourd'hui :", 'وصولات الخروج اليوم:')}</span>
            <span className="font-bold font-mono tabular-nums text-white">
              {bonsSortieJourCount} {tr(lang, 'bons', 'وصل')}
            </span>
          </div>
        </div>

      </div>

      {/* État Graphique en Temps Réel des Piles / Cuves */}
      <div className="erp-glass-surface rounded-2xl p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Layers className="w-5 h-5 text-violet-300" />
              {tr(lang, "Surveillance des Piles & Cuves d'Huile d'Olive", 'متابعة الخزانات وصهاريج زيت الزيتون')}
            </h2>
            <p className="text-xs text-violet-300/65">
              {tr(lang, 'Contrôle volumétrique et répartition par client en temps réel', 'مراقبة الحجم وتوزيع المخزون حسب الحرفاء لحظياً')}
            </p>
          </div>
          <button
            onClick={() => onSelectTab('cuves')}
            className="text-xs font-bold text-violet-300 hover:text-white flex items-center gap-1 cursor-pointer transition"
          >
            {tr(lang, 'Gérer les cuves →', 'إدارة الخزانات ←')}
          </button>
        </div>

        {activeCuves.length === 0 ? (
          <div className="bg-[#151126]/80 border border-dashed border-violet-300/20 rounded-2xl p-8 text-center">
            <Layers className="w-8 h-8 text-violet-300/50 mx-auto mb-2" />
            <h4 className="font-bold text-sm text-white">
              {tr(lang, 'Aucune pile inox configurée', 'لا توجد خزانات مسجلة بعد')}
            </h4>
            <p className="text-xs text-violet-300/65 mt-1 mb-4">
              {tr(
                lang,
                'Votre cuverie est propre et prête. Configurez vos piles de stockage pour commencer.',
                'قم بإضافة خزانات التخزين للبدء في متابعة المخزون.'
              )}
            </p>
            <button
              type="button"
              onClick={() => onSelectTab('cuves')}
              className="inline-flex items-center gap-1.5 px-4 py-2 erp-pill-cta text-white rounded-full text-xs font-bold transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{tr(lang, 'Configurer vos premières piles', 'إعداد الخزانات الأولى')}</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {activeCuves.map(cuve => {
            const isNearFull = cuve.tauxRemplissage >= settings.alertSeuilRemplissage;
            const isFull = cuve.capaciteRestante <= 0.001;

            return (
              <div 
                key={cuve.id} 
                className={`rounded-2xl border p-4.5 transition-all flex flex-col justify-between bg-[#151126]/80 ${
                  isFull 
                    ? 'border-rose-400/35 bg-rose-500/[0.08]' 
                    : isNearFull 
                    ? 'border-amber-400/35 bg-amber-500/[0.08]' 
                    : 'border-violet-300/12 hover:border-violet-300/25'
                }`}
              >
                <div>
                  <div className="flex justify-between items-start">
                    <span className="font-mono text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-violet-500/20 border border-violet-400/25 text-violet-200">
                      {cuve.numero}
                    </span>
                    <span className={`text-xs font-bold font-mono tabular-nums px-2.5 py-0.5 rounded-full border ${
                      isFull 
                        ? 'bg-rose-500/15 text-rose-300 border-rose-400/25' 
                        : isNearFull 
                        ? 'bg-amber-500/15 text-amber-300 border-amber-400/25' 
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                    }`}>
                      {cuve.tauxRemplissage}%
                    </span>
                  </div>

                  <h4 className="text-sm font-bold text-white mt-2 truncate" title={cuve.nom}>
                    {cuve.nom}
                  </h4>

                  {/* Cuve Graphic Container */}
                  <div className="my-3.5 relative bg-[#120f1e]/95 rounded-xl h-20 overflow-hidden border border-violet-300/15 flex items-end">
                    {/* Liquid fill */}
                    <div 
                      className={`w-full transition-all duration-700 flex items-center justify-center text-[11px] font-mono font-bold text-white shadow-inner ${
                        isFull 
                          ? 'bg-gradient-to-t from-rose-600 to-amber-500' 
                          : isNearFull 
                          ? 'bg-gradient-to-t from-amber-600 to-lime-500' 
                          : 'bg-gradient-to-t from-emerald-600 to-teal-400'
                      }`}
                      style={{ height: `${Math.max(8, Math.min(100, cuve.tauxRemplissage))}%` }}
                    >
                      {cuve.stockActuel > 0 && (
                        <span className="drop-shadow-sm px-1 truncate tabular-nums">
                          {formatNumberLocalized(cuve.stockActuel, lang)} {tr(lang, 'L', 'ل')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1 text-xs text-violet-200/75">
                    <div className="flex justify-between">
                      <span>{tr(lang, 'Capacité maximale :', 'السعة القصوى:')}</span>
                      <span className="font-semibold font-mono tabular-nums text-white">{formatNumberLocalized(cuve.capaciteMax, lang)} {tr(lang, 'L', 'ل')}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>{tr(lang, 'Disponible / Libre :', 'السعة الشاغرة:')}</span>
                      <span className={`font-semibold font-mono tabular-nums ${isFull ? 'text-rose-300 font-bold' : 'text-white'}`}>
                        {formatNumberLocalized(cuve.capaciteRestante, lang)} {tr(lang, 'L', 'ل')}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>{tr(lang, 'Déposants actifs :', 'المودعون:')}</span>
                      <span className="font-semibold font-mono tabular-nums text-white">{cuve.clients.length} {tr(lang, 'clients', 'حرفاء')}</span>
                    </div>
                  </div>

                  {/* Client Breakdown Pills */}
                  {cuve.clients.length > 0 && (
                    <div className="mt-3 pt-2 border-t border-violet-300/12 space-y-1">
                      <div className="text-[10px] font-bold text-violet-300/65 uppercase tracking-wider">
                        {tr(lang, 'Répartition :', 'توزيع الحرفاء:')}
                      </div>
                      <div className="space-y-1 max-h-20 overflow-y-auto pe-1">
                        {cuve.clients.map((item, idx) => (
                          <div key={idx} className="flex justify-between text-[11px] text-violet-100/85">
                            <span className="truncate max-w-[130px] font-medium" title={item.client.nomComplet}>
                              {item.client.nomComplet}
                            </span>
                            <span className="font-mono tabular-nums font-bold text-emerald-300">
                              {formatNumberLocalized(item.quantite, lang)} {tr(lang, 'L', 'ل')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {canCreateStock && (
                  <div className="mt-4 pt-3 border-t border-violet-300/12">
                    <button
                      disabled={isFull}
                      onClick={() => onOpenEntreeForCuve(cuve.id)}
                      className={`w-full min-h-[42px] py-2 px-3 rounded-full text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                        isFull 
                          ? 'bg-white/[0.05] text-violet-300/40 border border-violet-300/10 cursor-not-allowed' 
                          : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 active:scale-95 cursor-pointer border border-emerald-400/25'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {isFull ? tr(lang, 'Cuve Pleine', 'الخزان ممتلئ') : tr(lang, 'Nouvelle Entrée', 'دخول زيت جديد')}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          </div>
        )}
      </div>

      {/* Section Deux Colonnes : Soldes par Client & Derniers Mouvements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* Soldes par Client */}
        <div className="erp-glass-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Users className="w-4 h-4 text-violet-300" />
                {tr(lang, "Soldes d'Huile par Client / Déposant", 'أرصدة الزيت حسب الحريف / الفلاح')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(lang, 'Stock total confié par chaque producteur', 'مجموع الزيت المودع باسم كل فلاح')}
              </p>
            </div>
            <button
              onClick={() => onSelectTab('clients')}
              className="text-xs font-semibold text-violet-300 hover:text-white cursor-pointer transition"
            >
              {tr(lang, 'Tous les clients →', 'كل الحرفاء ←')}
            </button>
          </div>

          <div className="divide-y divide-violet-300/10 max-h-80 overflow-y-auto">
            {clientBalances.length === 0 ? (
              <div className="py-8 text-center text-xs text-violet-300/50 italic">
                {tr(lang, 'Aucun compte client enregistré pour le moment.', 'لا يوجد أي حساب حريف مسجل حالياً.')}
              </div>
            ) : (
              clientBalances.map(cb => (
                <div key={cb.client.id} className="py-2.5 flex items-center justify-between text-xs hover:bg-violet-400/[0.06] px-2 rounded-xl transition">
                  <div>
                    <div className="font-bold text-white">{cb.client.nomComplet}</div>
                    <div className="text-[11px] text-violet-300/65 font-mono flex items-center gap-2">
                      <span>{cb.client.codeClient}</span>
                      {cb.client.telephone && <span>&bull; {cb.client.telephone}</span>}
                    </div>
                  </div>
                  <div className={isRtl ? 'text-left' : 'text-right'}>
                    <div className="font-mono tabular-nums font-extrabold text-sm text-emerald-300">
                      {formatNumberLocalized(cb.totalStock, lang, { minimumFractionDigits: 1 })} {tr(lang, 'L', 'ل')}
                    </div>
                    {canCreateStock && (
                      <button
                        onClick={() => onOpenSortieForClient(cb.client.id)}
                        disabled={cb.totalStock <= 0}
                        className="text-[11px] font-bold text-amber-300 hover:text-amber-200 disabled:text-violet-300/30 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {tr(lang, 'Retirer →', 'سحب زيت ←')}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Dernières Opérations Enregistrées */}
        <div className="erp-glass-card rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-violet-300" />
                {tr(lang, 'Journal des Dernières Opérations', 'سجل آخر العمليات')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(lang, 'Traçabilité immédiate avec numéros de bons', 'متابعة فورية بأرقام الوصولات الرسمية')}
              </p>
            </div>
            <button
              onClick={() => onSelectTab('historique')}
              className="text-xs font-semibold text-violet-300 hover:text-white cursor-pointer transition"
            >
              {tr(lang, 'Journal complet →', 'السجل الكامل ←')}
            </button>
          </div>

          <div className="divide-y divide-violet-300/10 max-h-80 overflow-y-auto">
            {mouvements.length === 0 ? (
              <div className="py-8 text-center text-xs text-violet-300/50 italic">
                {tr(lang, "Aucun mouvement d'huile enregistré pour le moment.", 'لم يتم تسجيل أي حركة زيت بعد.')}
              </div>
            ) : (
              mouvements.slice(0, 7).map(m => {
              const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition(m);
              const isTransfert = m.typeMouvement.startsWith('TRANSFERT');
              const cl = clients.find(c => c.id === m.clientId);

              return (
                <div key={m.id} className="py-2.5 flex items-center justify-between text-xs hover:bg-violet-400/[0.06] px-2 rounded-xl transition">
                  <div className="flex items-start gap-2.5">
                    <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                      m.estAnnule 
                        ? 'bg-rose-400' 
                        : isEntree 
                        ? 'bg-emerald-400' 
                        : isTransfert 
                        ? 'bg-sky-400' 
                        : 'bg-amber-400'
                    }`} />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-white">{m.numeroBon}</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase ${
                          m.estAnnule
                            ? 'bg-rose-500/15 text-rose-300 border-rose-400/25 line-through'
                            : isEntree
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25'
                            : isTransfert
                            ? 'bg-sky-500/15 text-sky-300 border-sky-400/25'
                            : 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                        }`}>
                          {formatMovementTypeLabel(m.typeMouvement, lang)}
                        </span>
                      </div>
                      <div className="text-[11px] text-violet-300/65 mt-0.5">
                        {m.typeMouvement === 'TRANSFERT_PROPRIETE' && m.sourceClientNom && m.destClientNom
                          ? `${m.sourceClientNom} → ${m.destClientNom}`
                          : (cl?.nomComplet || tr(lang, 'Client', 'حريف'))}{' '}
                        &bull; {formatDateLocalized(m.dateMouvement, lang)} {new Date(m.dateMouvement).toLocaleTimeString(numLocale, { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                  </div>

                  <div className={isRtl ? 'text-left' : 'text-right'}>
                    <div className={`font-mono tabular-nums font-extrabold text-sm ${
                      m.estAnnule ? 'text-violet-300/40 line-through' : isEntree ? 'text-emerald-300' : 'text-amber-300'
                    }`}>
                      {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang, { minimumFractionDigits: 1 })} {tr(lang, 'L', 'ل')}
                    </div>
                    <span className="text-[10px] text-violet-300/50">{m.utilisateur}</span>
                  </div>
                </div>
              );
            })
          )}
          </div>
        </div>

      </div>

    </div>
  );
};
