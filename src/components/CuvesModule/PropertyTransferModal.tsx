/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeftRight,
  Users,
  AlertTriangle,
  CheckCircle2,
  X,
  Droplets,
  Layers,
  ArrowRight,
  ShieldCheck,
  FileText,
  Info
} from 'lucide-react';
import { CuveDetails, Client, UserSession, AppSettings, Movement } from '../../types';
import { ModalPortal } from '../Common/ModalPortal';
import {
  Language,
  tr,
  isRtlLang,
  formatNumberLocalized,
} from '../../lib/i18n';
import { useBackdropClose } from '../../lib/useBackdropClose';

interface PropertyTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  cuvesDetails: CuveDetails[];
  clients: Client[];
  initialCuveId?: string;
  initialSourceClientId?: string;
  currentUser: UserSession;
  onSubmit: (params: {
    sourceClientId: string;
    targetClientId: string;
    cuveSourceId: string;
    cuveDestId?: string;
    quantite: number;
    utilisateur: string;
    motif?: string;
  }) => Promise<{ cession: Movement; acquisition: Movement }> | { cession: Movement; acquisition: Movement };
  onOpenReceipt?: (movement: Movement) => void;
  settings: AppSettings;
  lang?: Language;
}

export const PropertyTransferModal: React.FC<PropertyTransferModalProps> = ({
  isOpen,
  onClose,
  cuvesDetails,
  clients,
  initialCuveId,
  initialSourceClientId,
  currentUser,
  onSubmit,
  onOpenReceipt,
  settings,
  lang = 'fr',
}) => {
  const isAr = isRtlLang(lang);
  const activeCuves = useMemo(() => cuvesDetails.filter((c) => c.active), [cuvesDetails]);
  const cuvesWithStock = useMemo(() => activeCuves.filter((c) => c.stockActuel > 0.001), [activeCuves]);
  const activeDestClients = useMemo(() => clients.filter((c) => c.actif !== false), [clients]);

  const [selectedCuveSourceId, setSelectedCuveSourceId] = useState<string>('');
  const [selectedSourceClientId, setSelectedSourceClientId] = useState<string>('');
  const [selectedDestClientId, setSelectedDestClientId] = useState<string>('');
  const [isInterTank, setIsInterTank] = useState<boolean>(false);
  const [selectedCuveDestId, setSelectedCuveDestId] = useState<string>('');
  const [quantite, setQuantite] = useState<string>('');
  const [motif, setMotif] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  // Initialisation lors de l'ouverture
  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage('');
    setIsSubmitting(false);

    // Choisir la cuve source
    let sourceId = initialCuveId && cuvesWithStock.some((c) => c.id === initialCuveId)
      ? initialCuveId
      : cuvesWithStock[0]?.id || activeCuves[0]?.id || '';
    setSelectedCuveSourceId(sourceId);

    // Choisir cuve dest par défaut (même cuve)
    setSelectedCuveDestId(sourceId);
    setIsInterTank(false);
    setQuantite('');
    setMotif(tr(lang, 'Cession et transfert de propriété', 'تنازل وتحويل ملكية'));
  }, [isOpen, initialCuveId, cuvesWithStock, activeCuves, lang]);

  // Cuve source active
  const cuveSource = useMemo(
    () => activeCuves.find((c) => c.id === selectedCuveSourceId) || null,
    [activeCuves, selectedCuveSourceId]
  );

  // Propriétaires disponibles dans cette cuve
  const availableOwnersInSource = useMemo(() => {
    if (!cuveSource) return [];
    return cuveSource.clients.filter((entry) => entry.quantite > 0.001);
  }, [cuveSource]);

  // Met à jour le propriétaire source sélectionné lorsque la cuve change
  useEffect(() => {
    if (!isOpen) return;
    if (availableOwnersInSource.length === 0) {
      setSelectedSourceClientId('');
      return;
    }

    if (
      initialSourceClientId &&
      availableOwnersInSource.some((entry) => entry.client.id === initialSourceClientId)
    ) {
      setSelectedSourceClientId(initialSourceClientId);
    } else {
      setSelectedSourceClientId((prev) =>
        prev && availableOwnersInSource.some((entry) => entry.client.id === prev)
          ? prev
          : availableOwnersInSource[0]?.client.id || ''
      );
    }
  }, [isOpen, initialSourceClientId, availableOwnersInSource]);

  // Quantité maximale disponible pour le propriétaire sélectionné
  const soldeDisponibleSource = useMemo(() => {
    if (!selectedSourceClientId || !availableOwnersInSource.length) return 0;
    const entry = availableOwnersInSource.find((e) => e.client.id === selectedSourceClientId);
    return entry ? entry.quantite : 0;
  }, [selectedSourceClientId, availableOwnersInSource]);

  // Cuve destination active
  const cuveDest = useMemo(() => {
    if (!isInterTank) return cuveSource;
    return activeCuves.find((c) => c.id === selectedCuveDestId) || null;
  }, [isInterTank, cuveSource, activeCuves, selectedCuveDestId]);

  const capDestLibre = useMemo(() => {
    if (!isInterTank || !cuveDest) return 99999999;
    return cuveDest.capaciteRestante;
  }, [isInterTank, cuveDest]);

  // Initialiser le destinataire (n'importe quel client actif sauf le source s'il s'agit de la même cuve)
  useEffect(() => {
    if (!isOpen) return;
    setSelectedDestClientId((prev) => {
      if (prev && activeDestClients.some((c) => c.id === prev) && (!isInterTank ? prev !== selectedSourceClientId : true)) {
        return prev;
      }
      const candidate = activeDestClients.find((c) => c.id !== selectedSourceClientId);
      return candidate?.id || activeDestClients[0]?.id || '';
    });
  }, [isOpen, selectedSourceClientId, activeDestClients, isInterTank]);

  if (!isOpen) return null;

  const numQty = parseFloat(quantite) || 0;
  const isOverSource = numQty > soldeDisponibleSource + 0.001;
  const isOverDest = isInterTank && numQty > capDestLibre + 0.001;
  const isSameOwnerSameTank = !isInterTank && selectedSourceClientId === selectedDestClientId;
  const isInvalid =
    numQty <= 0 ||
    isOverSource ||
    isOverDest ||
    isSameOwnerSameTank ||
    !selectedSourceClientId ||
    !selectedDestClientId;

  const sourceClient = clients.find((c) => c.id === selectedSourceClientId);
  const destClient = activeDestClients.find((c) => c.id === selectedDestClientId);

  const handleApplyPercentage = (pct: number) => {
    if (soldeDisponibleSource <= 0) return;
    const val = (soldeDisponibleSource * pct) / 100;
    setQuantite((Math.floor(val * 10) / 10).toString());
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isInvalid) return;
    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const result = await onSubmit({
        sourceClientId: selectedSourceClientId,
        targetClientId: selectedDestClientId,
        cuveSourceId: selectedCuveSourceId,
        cuveDestId: isInterTank ? selectedCuveDestId : selectedCuveSourceId,
        quantite: numQty,
        utilisateur: currentUser.nomAffiche || currentUser.username,
        motif: motif.trim() || undefined,
      });

      onClose();
      if (onOpenReceipt && result?.acquisition) {
        onOpenReceipt(result.acquisition);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || tr(lang, 'Une erreur est survenue lors du transfert.', 'حدث خطأ أثناء إجراء التحويل.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalPortal>
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-2xl w-full shadow-2xl flex flex-col max-h-[92dvh] overflow-hidden border border-violet-400/25 erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-violet-950/90 shrink-0">
          <div className="w-10 h-1 rounded-full bg-violet-300/35" />
        </div>
        
        {/* Header Modal */}
        <div className="bg-gradient-to-r from-violet-900/90 via-indigo-900/90 to-purple-900/90 text-white px-5 py-4 flex items-center justify-between border-b border-violet-400/20 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-violet-500/25 border border-violet-400/40 flex items-center justify-center text-violet-200">
              <Users className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h3 className="font-extrabold text-base text-white">
                {tr(lang, 'Transfert de Propriété d’Huile', 'تحويل ملكية زيت الزيتون')}
              </h3>
              <p className="text-xs text-violet-200/80">
                {tr(
                  lang,
                  'Cession entre clients sans altérer le stock physique global',
                  'تنازل بين الحرفاء دون تغيير المخزون الفيزيائي الإجمالي'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-violet-300 hover:text-white p-2 rounded-full hover:bg-white/[0.08] transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 overflow-y-auto min-h-0 flex-1 space-y-5 text-xs text-violet-100">
          
          {errorMessage && (
            <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-400/30 text-rose-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <div className="text-xs font-semibold">{errorMessage}</div>
            </div>
          )}

          {/* Mode de transfert : Même pile vs Déplacement entre cuves */}
          <div className="bg-white/[0.04] p-3 rounded-2xl border border-violet-300/15 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-violet-300" />
              <div>
                <div className="font-bold text-white text-xs">
                  {tr(lang, 'Déplacer physiquement vers une autre cuve ?', 'نقل فيزيائي إلى خزان آخر؟')}
                </div>
                <div className="text-[11px] text-violet-300/60">
                  {isInterTank
                    ? tr(lang, 'Changement de pile et de propriétaire', 'تغيير الخزان وتغيير المالك')
                    : tr(lang, 'Transfert de propriété dans la même pile (Cession directe)', 'تحويل ملكية داخل نفس الخزان')}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsInterTank((prev) => !prev)}
              className={`px-3 py-1.5 rounded-full font-bold text-xs transition cursor-pointer border ${
                isInterTank
                  ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                  : 'bg-white/[0.08] text-violet-200 border-violet-300/20 hover:bg-white/[0.12]'
              }`}
            >
              {isInterTank ? tr(lang, 'Oui (Inter-Cuves)', 'نعم (بين الخزانات)') : tr(lang, 'Non (Même Cuve)', 'لا (نفس الخزان)')}
            </button>
          </div>

          {/* Étape 1 : Localisation et Propriétaire Actuel */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            
            {/* Pile Source */}
            <div>
              <label className="block font-bold text-violet-200 mb-1.5">
                {tr(lang, '1. Pile / Cuve Source', '1. الخزان المصدر')}
              </label>
              <select
                value={selectedCuveSourceId}
                onChange={(e) => setSelectedCuveSourceId(e.target.value)}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              >
                {activeCuves.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.numero} - {c.nom} ({formatNumberLocalized(c.stockActuel, lang, 1)} L)
                  </option>
                ))}
              </select>
            </div>

            {/* Propriétaire Actuel */}
            <div>
              <label className="block font-bold text-violet-200 mb-1.5">
                {tr(lang, '2. Propriétaire Actuel (Source)', '2. المالك الحالي (المصدر)')}
              </label>
              {availableOwnersInSource.length === 0 ? (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-amber-300 text-[11px]">
                  {tr(lang, 'Aucun client n’a de stock dans cette cuve.', 'لا يوجد أي حريف يمتلك زيتاً في هذا الخزان.')}
                </div>
              ) : (
                <select
                  value={selectedSourceClientId}
                  onChange={(e) => setSelectedSourceClientId(e.target.value)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                >
                  {availableOwnersInSource.map((entry) => (
                    <option key={entry.client.id} value={entry.client.id}>
                      {entry.client.nomComplet} — {formatNumberLocalized(entry.quantite, lang, 1)} L
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Affichage automatique du stock disponible */}
          <div className="p-3 rounded-xl bg-violet-500/10 border border-violet-400/20 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Droplets className="w-4 h-4 text-emerald-400" />
              <span className="text-violet-200">
                {tr(lang, 'Quantité disponible pour', 'الكمية المتاحة لـ')}{' '}
                <strong className="text-white">{sourceClient?.nomComplet || '—'}</strong> :
              </span>
            </div>
            <div className="font-mono text-sm font-extrabold text-emerald-300" dir="ltr">
              {formatNumberLocalized(soldeDisponibleSource, lang, 1)} L
            </div>
          </div>

          {/* Étape 2 : Destinataire et Cuve de Destination (si inter-cuves) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            
            {/* Nouveau Propriétaire */}
            <div>
              <label className="block font-bold text-violet-200 mb-1.5">
                {tr(lang, '3. Nouveau Propriétaire (Destinataire)', '3. المالك الجديد (المستفيد)')}
              </label>
              <select
                value={selectedDestClientId}
                onChange={(e) => setSelectedDestClientId(e.target.value)}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              >
                {activeDestClients.map((c) => {
                  const isCurrentSource = c.id === selectedSourceClientId;
                  return (
                    <option key={c.id} value={c.id} disabled={!isInterTank && isCurrentSource}>
                      {c.nomComplet} {c.codeClient ? `(${c.codeClient})` : ''}
                      {!isInterTank && isCurrentSource ? ` — ${tr(lang, 'Source actuelle', 'المصدر الحالي')}` : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Cuve de Destination (si inter-cuve) */}
            {isInterTank ? (
              <div>
                <label className="block font-bold text-violet-200 mb-1.5">
                  {tr(lang, '4. Pile / Cuve Destination', '4. خزان الوجهة')}
                </label>
                <select
                  value={selectedCuveDestId}
                  onChange={(e) => setSelectedCuveDestId(e.target.value)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                >
                  {activeCuves.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.numero} - {c.nom} ({tr(lang, 'Libre:', 'متاح:')} {formatNumberLocalized(c.capaciteRestante, lang, 1)} L)
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex flex-col justify-end">
                <div className="p-2.5 rounded-xl bg-white/[0.04] border border-violet-300/12 text-violet-300/80 text-[11px] flex items-center gap-2">
                  <Info className="w-4 h-4 text-violet-300 shrink-0" />
                  <span>
                    {tr(
                      lang,
                      'L’huile reste physiquement dans la cuve source.',
                      'يبقى الزيت فيزيائياً في نفس الخزان الأصلي.'
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Étape 3 : Saisie de la quantité */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-violet-200">
                {tr(lang, 'Quantité à transférer (Litres) *', 'الكمية المراد تحويلها (لتر) *')}
              </label>
              <div className="flex items-center gap-1.5">
                {[25, 50, 75, 100].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => handleApplyPercentage(pct)}
                    className="px-2 py-0.5 rounded-full bg-white/[0.08] hover:bg-violet-500/20 border border-violet-300/15 text-[10px] font-bold text-violet-200 cursor-pointer transition"
                  >
                    {pct === 100 ? tr(lang, 'Tout (100%)', 'الكل 100%') : `${pct}%`}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <input
                type="number"
                min="0.1"
                step="0.1"
                max={soldeDisponibleSource}
                placeholder="Ex: 500"
                value={quantite}
                onChange={(e) => setQuantite(e.target.value)}
                className={`w-full px-4 py-2.5 bg-[#120f1e]/90 border rounded-xl font-mono text-base font-bold text-white focus:outline-none focus:ring-2 ${
                  isOverSource
                    ? 'border-rose-400 focus:ring-rose-500/30'
                    : 'border-violet-300/20 focus:ring-violet-500/30'
                }`}
              />
              <span className={`absolute ${isAr ? 'left-3' : 'right-3'} top-3 font-mono font-bold text-violet-300/60`}>
                L
              </span>
            </div>

            {isOverSource && (
              <p className="text-rose-300 text-[11px] font-semibold">
                {tr(
                  lang,
                  `La quantité dépasse le solde disponible (${soldeDisponibleSource.toFixed(1)} L).`,
                  `الكمية تتجاوز الرصيد المتاح (${soldeDisponibleSource.toFixed(1)} لتر).`
                )}
              </p>
            )}

            {isOverDest && (
              <p className="text-rose-300 text-[11px] font-semibold">
                {tr(
                  lang,
                  `La cuve de destination n’a que ${capDestLibre.toFixed(1)} L de capacité disponible.`,
                  `خزان الوجهة لا يتسع إلا لـ ${capDestLibre.toFixed(1)} لتر.`
                )}
              </p>
            )}
          </div>

          {/* Motif / Commentaire */}
          <div>
            <label className="block font-bold text-violet-200 mb-1.5">
              {tr(lang, 'Motif / Commentaire (Facultatif)', 'سبب التحويل / ملاحظات (اختياري)')}
            </label>
            <input
              type="text"
              placeholder={tr(lang, 'Ex: Vente privée, Cession familiale, Régularisation...', 'مثال: تنازل عائلي، تسوية...')}
              value={motif}
              onChange={(e) => setMotif(e.target.value)}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
            />
          </div>

          {/* Récapitulatif Visuel Avant Validation */}
          {numQty > 0 && !isInvalid && (
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-violet-950/60 to-indigo-950/60 border border-violet-400/25 space-y-2">
              <div className="text-[11px] font-bold text-amber-300 uppercase tracking-wider">
                {tr(lang, 'Aperçu du transfert de propriété', 'معاينة تحويل الملكية')}
              </div>
              <div className="flex items-center justify-between text-xs">
                <div>
                  <div className="text-rose-300 font-bold">
                    - {formatNumberLocalized(numQty, lang, 1)} L
                  </div>
                  <div className="text-white font-medium">{sourceClient?.nomComplet}</div>
                  <div className="text-[10px] text-violet-300/60">{cuveSource?.nom}</div>
                </div>

                <ArrowRight className={`w-5 h-5 text-violet-400 ${isAr ? 'rotate-180' : ''}`} />

                <div className={isAr ? 'text-left' : 'text-right'}>
                  <div className="text-emerald-300 font-bold">
                    + {formatNumberLocalized(numQty, lang, 1)} L
                  </div>
                  <div className="text-white font-medium">{destClient?.nomComplet}</div>
                  <div className="text-[10px] text-violet-300/60">{cuveDest?.nom}</div>
                </div>
              </div>
            </div>
          )}

          {/* Boutons d'action */}
          <div className="pt-3 border-t border-violet-300/12 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-full border border-violet-300/20 text-violet-200 hover:bg-white/[0.08] font-semibold transition cursor-pointer"
            >
              {tr(lang, 'Annuler', 'إلغاء')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isInvalid}
              className="px-5 py-2 rounded-full erp-pill-cta text-white font-bold inline-flex items-center gap-1.5 shadow-lg active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? tr(lang, 'Enregistrement...', 'جاري التسجيل...')
                  : tr(lang, 'Confirmer le Transfert', 'تأكيد تحويل الملكية')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
