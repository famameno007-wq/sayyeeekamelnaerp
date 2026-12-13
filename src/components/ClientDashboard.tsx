import React from 'react';
import { 
  Layers, 
  Printer, 
  Download, 
  LogOut, 
  Phone, 
  FileText, 
  ShieldCheck, 
  CheckCircle2, 
  ArrowDownLeft, 
  ArrowUpRight, 
  Calendar,
  Clock,
  Share2
} from 'lucide-react';
import { Client, ClientBalance, Cuve, Movement, AppSettings, UserSession } from '../types';
import { exporterReleveClientExcel } from '../services/excelExport';
import { sanitizeSafeUrl } from '../lib/sanitize';
import {
  Language,
  tr,
  isRtlLang,
  formatDateLocalized,
  formatNumberLocalized,
  formatMovementTypeLabel,
  getNumberLocaleForLang,
} from '../lib/i18n';

interface ClientDashboardProps {
  currentUser: UserSession;
  clientBalance: ClientBalance | null;
  cuves: Cuve[];
  mouvements: Movement[];
  onLogout: () => void;
  onPrintBon: (mouv: Movement) => void;
  settings: AppSettings;
  lang?: Language;
}

export const ClientDashboard: React.FC<ClientDashboardProps> = ({
  currentUser,
  clientBalance,
  cuves,
  mouvements,
  onLogout,
  onPrintBon,
  settings,
  lang = 'fr'
}) => {
  const isRtl = isRtlLang(lang);
  const numLocale = getNumberLocaleForLang(lang);

  if (!clientBalance) {
    return (
      <div className="min-h-screen bg-[#120f1d] erp-dot-grid p-8 flex items-center justify-center" dir={isRtl ? 'rtl' : 'ltr'}>
        <div className="erp-glass-surface p-6 rounded-2xl text-center">
          <p className="text-sm text-violet-200/80">{tr(lang, 'Compte client introuvable.', 'حساب الحريف غير موجود.')}</p>
          <button onClick={onLogout} className="mt-3 px-4 py-2 bg-white/[0.08] hover:bg-white/[0.15] border border-violet-300/20 text-white rounded-full text-xs font-bold cursor-pointer">
            {tr(lang, 'Retour', 'عودة')}
          </button>
        </div>
      </div>
    );
  }

  const { client, totalStock, parCuve } = clientBalance;
  const clientMouvements = mouvements.filter(m => m.clientId === client.id);

  return (
    <div className="min-h-screen bg-[#120f1d] erp-dot-grid flex flex-col font-sans text-[#f5f3ff]" dir={isRtl ? 'rtl' : 'ltr'}>
      
      {/* Header Espace Client */}
      <header className="erp-glass-rail text-white border-b border-violet-300/12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between gap-4">
          
          <div className="flex items-center space-x-3.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500 to-indigo-500 p-0.5 shadow-md flex items-center justify-center overflow-hidden">
              <div className="w-full h-full bg-[#151126] rounded-[10px] flex items-center justify-center overflow-hidden">
                {sanitizeSafeUrl(settings.logoUrl) ? (
                  <img src={sanitizeSafeUrl(settings.logoUrl) as string} alt={settings.nomEntreprise} className="w-full h-full object-contain p-0.5 bg-white" />
                ) : (
                  <img src="/assets/aistudio/profile_picture_1080_6b0d968e.png" alt="OLIVERPA" className="w-full h-full object-contain" />
                )}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-white uppercase">{settings.nomEntreprise}</h1>
                <span className="text-violet-300 text-xs font-arabic font-bold">{settings.sousTitreArabe}</span>
              </div>
              <p className="text-xs text-violet-300/75 font-medium">
                {tr(lang, 'Espace Déposant • Suivi Personnel de Stockage', 'فضاء المودع • المتابعة الشخصية للمخزون')}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            <div className={`${isRtl ? 'text-left' : 'text-right'} hidden sm:block`}>
              <span className="text-xs font-bold text-white block">{client.nomComplet}</span>
              <span className="text-[11px] font-mono text-violet-300/65">{client.codeClient}</span>
            </div>

            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white/[0.06] hover:bg-rose-500/20 hover:text-rose-200 border border-violet-300/18 hover:border-rose-400/25 rounded-full text-xs font-bold text-violet-200 transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{tr(lang, 'Déconnexion', 'تسجيل الخروج')}</span>
            </button>
          </div>

        </div>
      </header>

      {/* Contenu Espace Déposant */}
      <main className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 space-y-6 flex-1">
        
        {/* Banner Bienvenue */}
        <div className="erp-glass-surface bg-gradient-to-r from-violet-600/20 via-[#1c1730]/90 to-emerald-500/15 text-white p-6 sm:p-8 rounded-3xl flex flex-wrap items-center justify-between gap-6">
          <div className="space-y-1 max-w-lg">
            <span className="text-xs uppercase font-bold text-emerald-300 tracking-wider">
              {tr(lang, 'Compte Producteur Actif', 'حساب منتج نشط')} &bull; {client.codeClient}
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              {tr(lang, 'Bienvenue, {name}', 'مرحباً، {name}', { name: client.nomComplet })}
            </h2>
            <p className="text-xs sm:text-sm text-violet-200/75">
              {tr(
                lang,
                "Votre huile d'olive est entreposée dans les cuves inox certifiées OLIVERPA. Retrouvez ici la situation exacte de votre stock et vos bons officiels.",
                'زيت الزيتون الخاص بكم مخزن في خزانات فولاذية معتمدة لدى OLIVERPA. تصفح هنا وضعية مخزونكم الدقيقة والوصولات الرسمية.'
              )}
            </p>
          </div>

          <div className="bg-[#151126]/80 backdrop-blur-md p-5 rounded-2xl border border-violet-300/20 text-center min-w-[200px]">
            <span className="text-xs font-bold uppercase text-violet-300/70 block mb-1">
              {tr(lang, "Votre Solde d'Huile Total", 'إجمالي رصيد الزيت')}
            </span>
            <div className="text-3xl font-black font-mono tabular-nums text-emerald-300">
              {formatNumberLocalized(totalStock, lang, { minimumFractionDigits: 1 })}
              <span className="text-base font-semibold text-white ms-1.5">{settings.unite === 'L' ? tr(lang, 'L', 'ل') : settings.unite}</span>
            </div>
            <span className="text-[11px] text-violet-300/70 block mt-1">
              {tr(lang, 'Réparti dans {count} cuve(s)', 'موزع في {count} خزان(ات)', { count: parCuve.length })}
            </span>
          </div>
        </div>

        {/* Détail par Cuve */}
        <div className="erp-glass-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-violet-300/12">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-violet-300" />
                {tr(lang, 'Localisation de votre Huile dans les Piles / Cuves', 'توزيع زيتكم في الخزانات والصهاريج')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(lang, 'Chaque lot est étanche et rigoureusement tracé', 'كل دفعة محفوظة بدقة وتتبع صارم')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {parCuve.length === 0 ? (
              <div className="col-span-3 text-center py-6 text-violet-300/50 text-xs italic">
                {tr(lang, "Vous n'avez actuellement aucun stock déposé dans l'huilerie.", 'لا يوجد لديكم حالياً أي مخزون مودع بالمعصرة.')}
              </div>
            ) : (
              parCuve.map((item, idx) => (
                <div key={idx} className="bg-[#151126]/80 rounded-2xl p-4 border border-violet-300/12 space-y-2">
                  <div className="flex justify-between items-start">
                    <span className="font-mono text-xs font-bold bg-violet-500/20 border border-violet-400/25 text-violet-200 px-2.5 py-0.5 rounded-full">
                      {item.cuve.numero}
                    </span>
                    <span className="font-mono tabular-nums font-bold text-sm text-emerald-300">
                      {formatNumberLocalized(item.quantite, lang)} {tr(lang, 'L', 'ل')}
                    </span>
                  </div>
                  <h4 className="text-xs font-bold text-white">{item.cuve.nom}</h4>
                  <div className="text-[11px] text-violet-300/65 font-mono tabular-nums">
                    {tr(lang, 'Capacité cuve :', 'سعة الخزان:')} {formatNumberLocalized(item.cuve.capaciteMax, lang)} {tr(lang, 'L', 'ل')}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Historique des Bons & Mouvements */}
        <div className="erp-glass-card rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-violet-300/12">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-violet-300" />
                {tr(lang, 'Vos Bons Officiels de Pesée & de Livraison', 'وصولات الوزن والتسليم الرسمية الخاصة بكم')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(lang, "Consultez et réimprimez n'importe quel bon officiel à tout moment", 'اطلع وأعد طباعة أي وصل رسمي في أي وقت')}
              </p>
            </div>

            <button
              onClick={() => exporterReleveClientExcel(client, clientMouvements, cuves, totalStock, lang)}
              className="inline-flex items-center gap-1.5 px-4 py-2 border border-emerald-400/25 bg-emerald-500/15 text-emerald-200 rounded-full text-xs font-bold hover:bg-emerald-500/25 cursor-pointer transition"
            >
              <Download className="w-4 h-4 text-emerald-300" />
              <span>{tr(lang, 'Télécharger mon Relevé (.xlsx)', 'تحميل كشف الحساب (.xlsx)')}</span>
            </button>
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto rounded-2xl border border-violet-300/12 bg-[#151126]/60">
            <table className={`w-full ${isRtl ? 'text-right' : 'text-left'} text-xs`}>
              <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase tracking-wider border-b border-violet-300/12">
                <tr>
                  <th className="py-2.5 px-3">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Date', 'التاريخ')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Opération', 'العملية')}</th>
                  <th className="py-2.5 px-3">{tr(lang, 'Cuve', 'الخزان')}</th>
                  <th className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'}`}>{tr(lang, 'Quantité', 'الكمية')}</th>
                  <th className="py-2.5 px-3 text-center">{tr(lang, 'Bon A4', 'وصل A4')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-300/8">
                {clientMouvements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-violet-300/50 italic">
                      {tr(lang, 'Aucune opération enregistrée sur votre compte.', 'لا توجد أي عملية مسجلة على حسابكم.')}
                    </td>
                  </tr>
                ) : (
                  clientMouvements.map(m => {
                    const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE';
                    const targetCuve = cuves.find(c => c.id === m.cuveId);

                    return (
                      <tr key={m.id} className={m.estAnnule ? 'bg-rose-500/[0.06] text-violet-300/45 line-through' : 'hover:bg-violet-400/[0.06] text-violet-100/90'}>
                        <td className="py-2.5 px-3 font-mono font-bold text-white">{m.numeroBon}</td>
                        <td className="py-2.5 px-3 text-violet-200/75">{formatDateLocalized(m.dateMouvement, lang)} {new Date(m.dateMouvement).toLocaleTimeString(numLocale, { hour: '2-digit', minute: '2-digit' })}</td>
                        <td className="py-2.5 px-3">
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${
                            m.estAnnule ? 'bg-rose-500/15 border-rose-400/25 text-rose-300 line-through' : isEntree ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300' : 'bg-amber-500/15 border-amber-400/25 text-amber-300'
                          }`}>
                            {formatMovementTypeLabel(m.typeMouvement, lang)}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-violet-200/80">{targetCuve?.numero} - {targetCuve?.nom}</td>
                        <td className={`py-2.5 px-3 ${isRtl ? 'text-left' : 'text-right'} font-mono tabular-nums font-bold ${isEntree ? 'text-emerald-300' : 'text-amber-300'}`}>
                          {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang)} {tr(lang, 'L', 'ل')}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => onPrintBon(m)}
                              className="p-1.5 text-sky-300 hover:text-sky-200 hover:bg-sky-500/15 rounded-full cursor-pointer transition"
                              title={tr(lang, 'Partager le bon (WhatsApp, Messenger, PDF)', 'مشاركة الوصل (واتساب، PDF)')}
                            >
                              <Share2 className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => onPrintBon(m)}
                              className="p-1.5 text-violet-200 hover:text-emerald-300 hover:bg-emerald-500/15 rounded-full cursor-pointer transition"
                              title={tr(lang, 'Imprimer / Télécharger le bon A4 officiel', 'طباعة / تحميل الوصل الرسمي A4')}
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List for Smartphones */}
          <div className="md:hidden divide-y divide-violet-300/10">
            {clientMouvements.length === 0 ? (
              <div className="py-6 text-center text-violet-300/50 italic text-xs">
                {tr(lang, 'Aucune opération enregistrée sur votre compte.', 'لا توجد أي عملية مسجلة على حسابكم.')}
              </div>
            ) : (
              clientMouvements.map(m => {
                const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE';
                const targetCuve = cuves.find(c => c.id === m.cuveId);

                return (
                  <div key={m.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-xs bg-violet-500/15 text-violet-200 px-2 py-0.5 rounded-full border border-violet-400/25">
                            {m.numeroBon}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${
                            m.estAnnule ? 'bg-rose-500/15 border-rose-400/25 text-rose-300 line-through' : isEntree ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300' : 'bg-amber-500/15 border-amber-400/25 text-amber-300'
                          }`}>
                            {formatMovementTypeLabel(m.typeMouvement, lang)}
                          </span>
                        </div>
                        <div className="text-[11px] text-violet-300/65 mt-1">
                          {targetCuve ? `${targetCuve.numero} - ${targetCuve.nom}` : tr(lang, 'Cuve', 'خزان')} &bull; {formatDateLocalized(m.dateMouvement, lang)} {new Date(m.dateMouvement).toLocaleTimeString(numLocale, { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </div>

                      <div className={isRtl ? 'text-left' : 'text-right'}>
                        <div className={`font-mono tabular-nums font-bold text-base ${isEntree ? 'text-emerald-300' : 'text-amber-300'}`}>
                          {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang)} {tr(lang, 'L', 'ل')}
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        onClick={() => onPrintBon(m)}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-full text-xs font-bold active:scale-95 transition cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Partager & Imprimer Bon', 'مشاركة وطباعة الوصل')}</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

      </main>

      <footer className="erp-glass-rail text-violet-300/65 py-4 text-xs text-center border-t border-violet-300/12">
        {settings.nomEntreprise || 'OLIVERPA'} &bull; {tr(lang, 'Tél :', 'هاتف:')} {settings.contactTelephone} &bull; {settings.adresse}
      </footer>

    </div>
  );
};
