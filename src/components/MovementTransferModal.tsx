import React, { useState, useEffect, useMemo } from 'react';
import { 
  ArrowLeftRight, 
  AlertTriangle, 
  CheckCircle2, 
  X, 
  User, 
  ShieldAlert
} from 'lucide-react';
import { CuveDetails, Client, UserSession, AppSettings, Movement, ClientBalance } from '../types';
import { Language, tr, isRtlLang, formatNumberLocalized } from '../lib/i18n';
import { useBackdropClose } from '../lib/useBackdropClose';
import { ModalPortal } from './Common/ModalPortal';

interface MovementTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  cuvesDetails: CuveDetails[];
  clients: Client[];
  clientBalances: ClientBalance[];
  initialCuveSourceId?: string;
  currentUser: UserSession;
  onSubmit: (params: {
    clientId: string;
    cuveSourceId: string;
    cuveDestId: string;
    quantite: number;
    utilisateur: string;
    motif?: string;
  }) => Promise<{ sortie: Movement; entree: Movement }> | { sortie: Movement; entree: Movement };
  onOpenReceipt: (movement: Movement) => void;
  settings: AppSettings;
  lang?: Language;
}

export const MovementTransferModal: React.FC<MovementTransferModalProps> = ({
  isOpen,
  onClose,
  cuvesDetails,
  clients,
  clientBalances,
  initialCuveSourceId,
  currentUser,
  onSubmit,
  onOpenReceipt,
  settings,
  lang = 'fr'
}) => {
  const isAr = isRtlLang(lang);
  const defaultMotif = tr(lang, 'Transvasement pour décantation / filtration', 'تحويل للترسيب / التصفية');
  const activeCuves = useMemo(() => cuvesDetails.filter(c => c.active), [cuvesDetails]);
  const selectableClients = useMemo(
    () =>
      clients.filter(
        c =>
          c.actif !== false ||
          (clientBalances.find(b => b.client.id === c.id)?.totalStock ?? 0) > 0.001
      ),
    [clients, clientBalances]
  );

  const [selectedClientId, setSelectedClientId] = useState<string>(selectableClients[0]?.id || '');
  const [selectedCuveSourceId, setSelectedCuveSourceId] = useState<string>(initialCuveSourceId || (activeCuves[0]?.id || ''));
  const [selectedCuveDestId, setSelectedCuveDestId] = useState<string>('');
  const [quantite, setQuantite] = useState<string>('500');
  const [motif, setMotif] = useState<string>(defaultMotif);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const currentClientBalance = clientBalances.find(cb => cb.client.id === selectedClientId);

  // Cuves où ce client a du stock
  const cuvesWithClientStock = useMemo(
    () => currentClientBalance?.parCuve || [],
    [currentClientBalance]
  );

  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage('');
    setSelectedClientId(prev => {
      if (prev && selectableClients.some(c => c.id === prev)) return prev;
      return selectableClients[0]?.id || '';
    });
  }, [isOpen, selectableClients]);

  useEffect(() => {
    setMotif(defaultMotif);
  }, [defaultMotif]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialCuveSourceId && activeCuves.some(c => c.id === initialCuveSourceId)) {
      setSelectedCuveSourceId(initialCuveSourceId);
    } else if (cuvesWithClientStock.length > 0) {
      setSelectedCuveSourceId(prev =>
        prev && cuvesWithClientStock.some(p => p.cuve.id === prev)
          ? prev
          : cuvesWithClientStock[0].cuve.id
      );
    } else {
      setSelectedCuveSourceId(prev =>
        prev && activeCuves.some(c => c.id === prev) ? prev : activeCuves[0]?.id || ''
      );
    }
  }, [isOpen, initialCuveSourceId, selectedClientId, cuvesWithClientStock, activeCuves]);

  // Choisir une cuve de destination par défaut différente de la source
  useEffect(() => {
    if (!isOpen) return;
    const defaultDest = activeCuves.find(c => c.id !== selectedCuveSourceId);
    if (defaultDest) {
      setSelectedCuveDestId(prev =>
        prev && prev !== selectedCuveSourceId && activeCuves.some(c => c.id === prev)
          ? prev
          : defaultDest.id
      );
    } else {
      setSelectedCuveDestId('');
    }
  }, [isOpen, selectedCuveSourceId, activeCuves]);

  if (!isOpen) return null;

  const currentSourceItem = cuvesWithClientStock.find(item => item.cuve.id === selectedCuveSourceId);
  const soldeClientSource = currentSourceItem ? currentSourceItem.quantite : 0;
  
  const destCuve = activeCuves.find(c => c.id === selectedCuveDestId);
  const capDestLibre = destCuve ? destCuve.capaciteRestante : 0;

  const numQty = parseFloat(quantite) || 0;
  const isOverSource = numQty > soldeClientSource;
  const isOverDest = numQty > capDestLibre;
  const isSameCuve = selectedCuveSourceId === selectedCuveDestId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage('');

    if (!selectedClientId) {
      setErrorMessage(tr(lang, 'Client / Déposant introuvable.', 'يرجى اختيار الحريف أولاً.'));
      return;
    }

    if (!selectedCuveSourceId || !selectedCuveDestId) {
      setErrorMessage(
        tr(
          lang,
          "L'identifiant de la cuve source et destination est obligatoire.",
          'يرجى تحديد الصهريج المصدر والصهريج الوجهة.'
        )
      );
      return;
    }

    if (isSameCuve) {
      setErrorMessage(
        tr(
          lang,
          'La cuve source et la cuve destination doivent être différentes.',
          'يجب أن يكون الصهريج المصدر والصهريج الوجهة مختلفين.'
        )
      );
      return;
    }

    if (numQty <= 0) {
      setErrorMessage(
        tr(lang, 'La quantité à transférer doit être strictement positive.', 'يجب أن تكون الكمية المحوّلة أكبر من الصفر.')
      );
      return;
    }

    if (isOverSource) {
      setErrorMessage(
        tr(
          lang,
          'Solde source insuffisant : Le client ne dispose que de {bal} L dans la cuve source. Transfert de {qty} L refusé !',
          'رصيد الصهريج المصدر غير كافٍ: لا يملك الحريف سوى {bal} ل في الصهريج المصدر. تم رفض تحويل {qty} ل!',
          {
            bal: formatNumberLocalized(soldeClientSource, lang),
            qty: formatNumberLocalized(numQty, lang),
          }
        )
      );
      return;
    }

    if (isOverDest) {
      setErrorMessage(
        tr(
          lang,
          'Capacité destination insuffisante : La cuve destination ne peut accueillir que {cap} L. Transfert de {qty} L refusé !',
          'سعة الصهريج الوجهة غير كافية: لا يستوعب سوى {cap} ل إضافية. تم رفض تحويل {qty} ل!',
          {
            cap: formatNumberLocalized(capDestLibre, lang),
            qty: formatNumberLocalized(numQty, lang),
          }
        )
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await onSubmit({
        clientId: selectedClientId,
        cuveSourceId: selectedCuveSourceId,
        cuveDestId: selectedCuveDestId,
        quantite: numQty,
        utilisateur: currentUser.nomAffiche,
        motif
      });

      onClose();
      onOpenReceipt(res.sortie);
    } catch (err: any) {
      setErrorMessage(err.message || tr(lang, 'Erreur de transfert', 'حدث خطأ أثناء التحويل'));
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
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/25 text-sky-300 flex items-center justify-center">
              <ArrowLeftRight className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">
                {tr(lang, "Transfert d'Huile Inter-Cuves", 'تحويل زيت بين الصهاريج')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(
                  lang,
                  "Déplacement traçable d'une pile à une autre pour un même client",
                  'نقل متتبّع من صهريج إلى آخر لنفس الحريف'
                )}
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
            <label className="block text-xs font-bold text-violet-200/80 mb-1">
              {tr(lang, 'Client / Déposant Propriétaire *', 'الحريف / المودع المالك للكمية *')}
            </label>
            <select
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white focus:ring-2 focus:ring-sky-400/40 focus:border-sky-400 focus:outline-none"
            >
              {selectableClients.map(c => {
                const bal = clientBalances.find(b => b.client.id === c.id);
                const tot = bal ? bal.totalStock : 0;
                return (
                  <option key={c.id} value={c.id}>
                    {c.codeClient} - {c.nomComplet}{c.actif === false ? ` [${tr(lang, 'Archivé', 'مؤرشف')}]` : ''} ({tr(lang, 'Stock total: {qty} L', 'المخزون الإجمالي: {qty} ل', { qty: formatNumberLocalized(tot, lang) })})
                  </option>
                );
              })}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Cuve Source */}
            <div>
              <label className="block text-xs font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Cuve Origine (Source) *', 'الصهريج الأصلي (المصدر) *')}
              </label>
              <select
                value={selectedCuveSourceId}
                onChange={(e) => setSelectedCuveSourceId(e.target.value)}
                className="w-full px-2.5 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white focus:ring-2 focus:ring-sky-400/40 focus:border-sky-400 focus:outline-none"
              >
                {activeCuves.map(cu => {
                  const solde = currentClientBalance?.parCuve.find(p => p.cuve.id === cu.id)?.quantite || 0;
                  return (
                    <option key={cu.id} value={cu.id}>
                      {cu.numero} ({tr(lang, 'Solde: {qty} L', 'الرصيد: {qty} ل', { qty: formatNumberLocalized(solde, lang) })})
                    </option>
                  );
                })}
              </select>
              <div className="text-[11px] text-violet-300/65 mt-1 font-mono">
                {tr(lang, 'Disponible :', 'المتاح:')}{' '}
                <strong className="text-amber-300" dir="ltr">
                  {formatNumberLocalized(soldeClientSource, lang)} L
                </strong>
              </div>
            </div>

            {/* Cuve Destination */}
            <div>
              <label className="block text-xs font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Cuve Destination *', 'الصهريج الوجهة *')}
              </label>
              <select
                value={selectedCuveDestId}
                onChange={(e) => setSelectedCuveDestId(e.target.value)}
                className="w-full px-2.5 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white focus:ring-2 focus:ring-sky-400/40 focus:border-sky-400 focus:outline-none"
              >
                {activeCuves.map(cu => (
                  <option key={cu.id} value={cu.id} disabled={cu.id === selectedCuveSourceId}>
                    {cu.numero} - {cu.nom} ({formatNumberLocalized(cu.capaciteRestante, lang)} {tr(lang, 'L libre', 'ل متاح')})
                  </option>
                ))}
              </select>
              <div className="text-[11px] text-violet-300/65 mt-1 font-mono">
                {tr(lang, 'Place libre :', 'السعة المتاحة:')}{' '}
                <strong className="text-emerald-300" dir="ltr">
                  {formatNumberLocalized(capDestLibre, lang)} L
                </strong>
              </div>
            </div>
          </div>

          {/* Quantité */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-bold text-violet-200/80">
                {tr(lang, 'Quantité Transférée (Litres) *', 'الكمية المحوّلة (باللتر) *')}
              </label>
              {(isOverSource || isOverDest) && (
                <span className="text-xs font-bold text-rose-300 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {isOverSource
                    ? tr(lang, 'Solde source insuffisant', 'رصيد المصدر غير كافٍ')
                    : tr(lang, 'Capacité destination dépassée', 'تجاوز سعة الوجهة')}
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
                  isOverSource || isOverDest 
                    ? 'border-rose-400 bg-rose-500/15 text-rose-200 focus:ring-rose-400/40' 
                    : 'bg-[#120f1e]/90 border-violet-300/20 focus:ring-sky-400/40 focus:border-sky-400 text-white'
                }`}
                placeholder="0.0"
              />
              <span className={`absolute ${isAr ? 'left-3' : 'right-3'} top-3.5 sm:top-3 text-xs font-bold text-violet-300/60`}>
                {tr(lang, 'Litres', 'لتر')} ({settings.unite})
              </span>
            </div>

            {/* Quick volume chips */}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[100, 250, 500, 1000].map(val => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setQuantite(String(val))}
                  className="px-3 py-1.5 min-h-[34px] text-xs font-mono font-semibold rounded-full bg-white/[0.06] hover:bg-sky-500/20 hover:text-sky-200 text-violet-200 border border-violet-300/15 transition cursor-pointer active:scale-95"
                >
                  {val} L
                </button>
              ))}
              {soldeClientSource > 0 && (
                <button
                  type="button"
                  onClick={() => setQuantite(String(Math.min(soldeClientSource, capDestLibre)))}
                  className="px-3 py-1.5 min-h-[34px] text-xs font-mono font-semibold rounded-full bg-sky-500/15 text-sky-200 border border-sky-400/30 hover:bg-sky-500/25 transition cursor-pointer active:scale-95"
                >
                  {tr(lang, 'Max possible ({qty} L)', 'الحد الأقصى المتاح ({qty} ل)', {
                    qty: Math.min(soldeClientSource, capDestLibre),
                  })}
                </button>
              )}
            </div>
          </div>

          {/* Motif */}
          <div>
            <label className="block text-xs font-bold text-violet-200/80 mb-1">
              {tr(lang, 'Motif du Transfert', 'سبب التحويل')}
            </label>
            <input
              type="text"
              value={motif}
              onChange={(e) => setMotif(e.target.value)}
              placeholder={tr(
                lang,
                'ex: Décantation, regroupement de lots, maintenance de cuve...',
                'مثال: تصفية وترسيب، تجميع دفعات، صيانة صهريج...'
              )}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:ring-2 focus:ring-sky-400/40 focus:border-sky-400 focus:outline-none"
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
              disabled={isSubmitting || isOverSource || isOverDest || numQty <= 0 || isSameCuve}
              className={`px-5 py-2.5 min-h-[42px] sm:min-h-0 rounded-full text-xs font-bold shadow-md transition flex items-center justify-center gap-1.5 ${
                isSubmitting || isOverSource || isOverDest || numQty <= 0 || isSameCuve
                  ? 'bg-white/10 text-violet-300/40 cursor-not-allowed'
                  : 'bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/30 text-sky-100 active:scale-95 cursor-pointer'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? tr(lang, 'Transfert en cours...', 'جاري التحويل...')
                  : tr(lang, 'Exécuter le Transfert Inter-Cuves', 'تنفيذ التحويل بين الصهاريج')}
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
