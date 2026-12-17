import React, { useState, useEffect, useMemo } from 'react';
import { 
  ArrowUpRight, 
  AlertTriangle, 
  CheckCircle2, 
  X, 
  User, 
  ShieldAlert,
  Layers
} from 'lucide-react';
import { CuveDetails, Client, UserSession, AppSettings, Movement, ClientBalance } from '../types';
import { Language, tr, isRtlLang, formatNumberLocalized } from '../lib/i18n';
import { useBackdropClose } from '../lib/useBackdropClose';
import { ModalPortal } from './Common/ModalPortal';

interface MovementExitModalProps {
  isOpen: boolean;
  onClose: () => void;
  cuvesDetails: CuveDetails[];
  clients: Client[];
  clientBalances: ClientBalance[];
  initialClientId?: string;
  currentUser: UserSession;
  onSubmit: (params: {
    clientId: string;
    cuveId: string;
    quantite: number;
    utilisateur: string;
    motif?: string;
    observations?: string;
  }) => Promise<Movement> | Movement;
  onOpenReceipt: (movement: Movement) => void;
  settings: AppSettings;
  lang?: Language;
}

export const MovementExitModal: React.FC<MovementExitModalProps> = ({
  isOpen,
  onClose,
  cuvesDetails,
  clients,
  clientBalances,
  initialClientId,
  currentUser,
  onSubmit,
  onOpenReceipt,
  settings,
  lang = 'fr'
}) => {
  const isAr = isRtlLang(lang);

  const selectableClients = useMemo(
    () =>
      clients.filter(
        c =>
          c.actif !== false ||
          (clientBalances.find(b => b.client.id === c.id)?.totalStock ?? 0) > 0.001
      ),
    [clients, clientBalances]
  );

  const [selectedClientId, setSelectedClientId] = useState<string>(initialClientId || '');
  const [selectedCuveId, setSelectedCuveId] = useState<string>('');
  const [quantite, setQuantite] = useState<string>('');
  const [motif, setMotif] = useState<string>('');
  const [observations, setObservations] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const currentClientBalance = clientBalances.find(cb => cb.client.id === selectedClientId);

  // Cuves où ce client a un solde positif
  const cuvesWithClientStock = useMemo(
    () => currentClientBalance?.parCuve || [],
    [currentClientBalance]
  );

  useEffect(() => {
    if (!isOpen) return;
    setSelectedClientId(
      initialClientId && selectableClients.some(c => c.id === initialClientId) ? initialClientId : ''
    );
    setSelectedCuveId('');
    setQuantite('');
    setMotif('');
    setObservations('');
    setErrorMessage('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialClientId]);

  if (!isOpen) return null;

  const currentItemInCuve = cuvesWithClientStock.find(item => item.cuve.id === selectedCuveId);
  const soldeClientDansCuve = currentItemInCuve ? currentItemInCuve.quantite : 0;
  const numQty = parseFloat(quantite) || 0;
  const isOverBalance = numQty > soldeClientDansCuve;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage('');

    if (!selectedClientId) {
      setErrorMessage(tr(lang, 'Client / Déposant introuvable.', 'يرجى اختيار الحريف أولاً.'));
      return;
    }

    if (!selectedCuveId) {
      setErrorMessage(
        tr(
          lang,
          'Veuillez sélectionner une cuve contenant du stock pour ce client.',
          'يرجى اختيار صهريج يحتوي على رصيد لهذا الحريف.'
        )
      );
      return;
    }

    if (numQty <= 0) {
      setErrorMessage(
        tr(lang, 'La quantité à retirer doit être supérieure à zéro.', 'يجب أن تكون الكمية المسحوبة أكبر من الصفر.')
      );
      return;
    }

    if (isOverBalance) {
      setErrorMessage(
        tr(
          lang,
          'Solde insuffisant : Le client ne possède que {bal} L dans cette cuve. Sortie de {qty} L refusée !',
          'الرصيد غير كافٍ: لا يملك الحريف سوى {bal} ل في هذا الصهريج. تم رفض سحب {qty} ل!',
          {
            bal: formatNumberLocalized(soldeClientDansCuve, lang),
            qty: formatNumberLocalized(numQty, lang),
          }
        )
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const createdMovement = await onSubmit({
        clientId: selectedClientId,
        cuveId: selectedCuveId,
        quantite: numQty,
        utilisateur: currentUser.nomAffiche,
        motif,
        observations
      });

      onClose();
      onOpenReceipt(createdMovement);
    } catch (err: any) {
      setErrorMessage(err.message || tr(lang, "Erreur lors de la sortie d'huile", 'حدث خطأ أثناء تسجيل إخراج الزيت.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalPortal>
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[92dvh] flex flex-col overflow-hidden erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-violet-300/35" />
        </div>
        
        {/* Header */}
        <div className="flex justify-between items-start px-4 sm:px-6 pt-3 sm:pt-5 pb-3 border-b border-violet-300/12 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/25 text-amber-300 flex items-center justify-center">
              <ArrowUpRight className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">
                {tr(lang, "Sortie d'Huile (Livraison / Retrait Déposant)", 'إخراج زيت (تسليم / سحب حريف)')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(lang, 'Contrôle strict du solde client et émission de bon officiel', 'مراقبة دقيقة لرصيد الحريف وإصدار وصل رسمي')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-violet-300/70 hover:text-white p-2 rounded-xl hover:bg-white/[0.08] cursor-pointer transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto min-h-0 flex-1">
        {errorMessage && (
          <div className={`mb-4 p-3 bg-rose-500/15 border-rose-400 text-xs text-rose-200 flex items-start gap-2 ${isAr ? 'border-r-4 rounded-l-xl' : 'border-l-4 rounded-r-xl'}`}>
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          
          {/* Sélection Client */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-bold text-violet-200/80">
                {tr(lang, 'Client / Déposant Bénéficiaire *', 'الحريف / المودع المستفيد *')}
              </label>
              {currentClientBalance && (
                <span className="text-xs font-bold text-emerald-300 font-mono">
                  {tr(lang, 'Total déposé : {qty} L', 'إجمالي المودع: {qty} ل', {
                    qty: formatNumberLocalized(currentClientBalance.totalStock, lang),
                  })}
                </span>
              )}
            </div>
            <select
              value={selectedClientId}
              onChange={(e) => {
                setSelectedClientId(e.target.value);
                setSelectedCuveId('');
              }}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400 focus:outline-none"
            >
              <option value="">
                {tr(lang, '-- Sélectionner un client / déposant --', '-- اختر الحريف / المودِع --')}
              </option>
              {selectableClients.map(c => {
                const bal = clientBalances.find(b => b.client.id === c.id);
                const tot = bal ? bal.totalStock : 0;
                return (
                  <option key={c.id} value={c.id}>
                    {c.codeClient} - {c.nomComplet}{c.actif === false ? ` [${tr(lang, 'Archivé', 'مؤرشف')}]` : ''} ({tr(lang, 'Solde disponible: {qty} L', 'الرصيد المتاح: {qty} ل', { qty: formatNumberLocalized(tot, lang) })})
                  </option>
                );
              })}
            </select>
          </div>

          {/* Sélection de la Cuve où le client a de l'huile */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-bold text-violet-200/80">
                {tr(lang, 'Pile / Cuve Source du Retrait *', 'الصهريج / الخزان المصدر للسحب *')}
              </label>
              {currentItemInCuve && (
                <span className="text-xs font-bold text-amber-300 font-mono">
                  {tr(lang, 'Solde dans cette cuve : {qty} L', 'الرصيد في هذا الصهريج: {qty} ل', {
                    qty: formatNumberLocalized(soldeClientDansCuve, lang),
                  })}
                </span>
              )}
            </div>

            {!selectedClientId ? (
              <select
                value=""
                disabled
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-violet-300/60 opacity-70 focus:outline-none"
              >
                <option value="">
                  {tr(lang, "-- Sélectionnez d'abord un client --", '-- اختر الحريف أولاً --')}
                </option>
              </select>
            ) : cuvesWithClientStock.length === 0 ? (
              <div className="p-3 bg-amber-500/15 border border-amber-400/25 rounded-xl text-xs text-amber-200">
                {tr(
                  lang,
                  "⚠️ Ce client n'a actuellement aucun stock d'huile déposé dans les cuves de l'huilerie.",
                  '⚠️ لا يملك هذا الحريف حالياً أي مخزون زيت مودع في صهاريج المعصرة.'
                )}
              </div>
            ) : (
              <select
                value={selectedCuveId}
                onChange={(e) => setSelectedCuveId(e.target.value)}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400 focus:outline-none"
              >
                <option value="">
                  {tr(lang, '-- Sélectionner une pile / cuve --', '-- اختر الخزان / الصهريج --')}
                </option>
                {cuvesWithClientStock.map(item => (
                  <option key={item.cuve.id} value={item.cuve.id}>
                    {item.cuve.numero} - {item.cuve.nom} ({tr(lang, 'Solde : {qty} L', 'الرصيد: {qty} ل', { qty: formatNumberLocalized(item.quantite, lang) })})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Quantité à retirer */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-bold text-violet-200/80">
                {tr(lang, "Quantité d'Huile Sortante (Litres) *", 'كمية الزيت المسحوبة (باللتر) *')}
              </label>
              {isOverBalance && (
                <span className="text-xs font-bold text-rose-300 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {tr(lang, 'Solde dépassé de {diff} L !', 'تجاوز الرصيد بـ {diff} ل!', {
                    diff: (numQty - soldeClientDansCuve).toFixed(1),
                  })}
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type="number"
                step="any"
                min="0.1"
                required
                dir="ltr"
                value={quantite}
                onChange={(e) => setQuantite(e.target.value)}
                className={`w-full px-3 py-3 sm:py-2.5 border rounded-xl text-xl sm:text-lg font-mono font-bold focus:ring-2 focus:outline-none ${
                  isOverBalance 
                    ? 'border-rose-400 bg-rose-500/15 text-rose-200 focus:ring-rose-400/40' 
                    : 'bg-[#120f1e]/90 border-violet-300/20 focus:ring-amber-400/40 focus:border-amber-400 text-white'
                }`}
                placeholder="0.0"
              />
              <span className={`absolute ${isAr ? 'left-3' : 'right-3'} top-3.5 sm:top-3 text-xs font-bold text-violet-300/60`}>
                {tr(lang, 'Litres', 'لتر')} ({settings.unite})
              </span>
            </div>

            {/* Quick volume chips for mobile touch convenience */}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[50, 100, 250, 500].map(val => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setQuantite(String(val))}
                  className="px-3 py-1.5 min-h-[34px] text-xs font-mono font-semibold rounded-full bg-white/[0.06] hover:bg-amber-500/20 hover:text-amber-200 text-violet-200 border border-violet-300/15 transition cursor-pointer active:scale-95"
                >
                  {val} L
                </button>
              ))}
              {soldeClientDansCuve > 0 && (
                <button
                  type="button"
                  onClick={() => setQuantite(String(Math.floor(soldeClientDansCuve * 10) / 10))}
                  className="px-3 py-1.5 min-h-[34px] text-xs font-mono font-semibold rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/30 hover:bg-amber-500/25 transition cursor-pointer active:scale-95"
                >
                  {tr(lang, 'Tout retirer ({qty} L)', 'سحب الكل ({qty} ل)', {
                    qty: soldeClientDansCuve,
                  })}
                </button>
              )}
            </div>
          </div>

          {/* Motif */}
          <div>
            <label className="block text-xs font-bold text-violet-200/80 mb-1">
              {tr(lang, 'Motif du Retrait / Livraison', 'سبب السحب / التسليم')}
            </label>
            <input
              type="text"
              value={motif}
              onChange={(e) => setMotif(e.target.value)}
              placeholder={tr(
                lang,
                'ex: Enlèvement camion citerne, vente bidons 5L, consommation personnelle',
                'مثال: شحن شاحنة صهريج، بيع براميل، استهلاك شخصي'
              )}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400 focus:outline-none"
            />
          </div>

          {/* Observations */}
          <div>
            <label className="block text-xs font-bold text-violet-200/80 mb-1">
              {tr(lang, 'Observations complémentaires', 'ملاحظات إضافية')}
            </label>
            <input
              type="text"
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
              placeholder={tr(
                lang,
                'ex: Immatriculation du véhicule, numéro de bon de pesée externe',
                'مثال: رقم تسجيل الشاحنة، رقم وصل الميزان الخارجي'
              )}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400 focus:outline-none"
            />
          </div>

          {/* Opérateur */}
          <div className="bg-[#151126]/80 px-3 py-2 rounded-xl text-xs text-violet-200/80 flex items-center justify-between border border-violet-300/12">
            <span className="flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-violet-300/60" />
              {tr(lang, 'Opérateur responsable :', 'المشغّل المسؤول:')}
            </span>
            <span className="font-bold text-white">{currentUser.nomAffiche}</span>
          </div>

          {/* Boutons */}
          <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 sm:py-2 min-h-[42px] sm:min-h-0 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer transition flex items-center justify-center"
            >
              {tr(lang, 'Annuler', 'إلغاء')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isOverBalance || numQty <= 0 || cuvesWithClientStock.length === 0}
              className={`px-5 py-2.5 min-h-[42px] sm:min-h-0 rounded-full text-xs font-bold shadow-md transition flex items-center justify-center gap-1.5 ${
                isSubmitting || isOverBalance || numQty <= 0 || cuvesWithClientStock.length === 0
                  ? 'bg-white/10 text-violet-300/40 cursor-not-allowed'
                  : 'bg-amber-500/90 hover:bg-amber-400 text-slate-950 active:scale-95 cursor-pointer'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? tr(lang, 'Traitement...', 'جاري المعالجة...')
                  : tr(lang, 'Valider la Sortie & Imprimer Bon', 'تأكيد الإخراج وطباعة الوصل')}
              </span>
            </button>
          </div>

        </form>
        </div>

      </div>
    </div>
    </ModalPortal>
  );
};
