import React, { useState, useEffect, useMemo } from 'react';
import { 
  ArrowDownLeft, 
  AlertTriangle, 
  CheckCircle2, 
  X, 
  Calendar, 
  User, 
  FileText,
  ShieldAlert
} from 'lucide-react';
import { CuveDetails, Client, UserSession, AppSettings, Movement } from '../types';
import confetti from 'canvas-confetti';
import { Language, tr, isRtlLang, formatNumberLocalized } from '../lib/i18n';
import { useBackdropClose } from '../lib/useBackdropClose';
import { ModalPortal } from './Common/ModalPortal';

interface MovementEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  cuvesDetails: CuveDetails[];
  clients: Client[];
  initialCuveId?: string;
  initialClientId?: string;
  currentUser: UserSession;
  onSubmit: (params: {
    clientId: string;
    cuveId: string;
    quantite: number;
    utilisateur: string;
    dateMouvement?: string;
    observations?: string;
  }) => Promise<Movement> | Movement;
  onOpenReceipt: (movement: Movement) => void;
  settings: AppSettings;
  lang?: Language;
}

export const MovementEntryModal: React.FC<MovementEntryModalProps> = ({
  isOpen,
  onClose,
  cuvesDetails,
  clients,
  initialCuveId,
  initialClientId,
  currentUser,
  onSubmit,
  onOpenReceipt,
  settings,
  lang = 'fr'
}) => {
  const isAr = isRtlLang(lang);
  const activeCuves = useMemo(() => cuvesDetails.filter(c => c.active), [cuvesDetails]);
  const activeClients = useMemo(() => clients.filter(c => c.actif !== false), [clients]);
  
  const [selectedClientId, setSelectedClientId] = useState<string>(initialClientId || (activeClients[0]?.id || ''));
  const [selectedCuveId, setSelectedCuveId] = useState<string>(initialCuveId || (activeCuves[0]?.id || ''));
  const [quantite, setQuantite] = useState<string>('1000');
  const [observations, setObservations] = useState<string>(
    tr(lang, "Huile d'olive vierge extra - Première pression à froid", 'زيت زيتون بكر ممتاز - عصرة أولى على البارد')
  );
  const [dateMouvement, setDateMouvement] = useState<string>(new Date().toISOString().slice(0, 16));
  const [isCustomDate, setIsCustomDate] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  useEffect(() => {
    if (!isOpen) return;
    if (initialCuveId && activeCuves.some(c => c.id === initialCuveId)) {
      setSelectedCuveId(initialCuveId);
    } else {
      setSelectedCuveId(prev => {
        if (prev && activeCuves.some(c => c.id === prev)) return prev;
        const firstAvailable = activeCuves.find(c => c.capaciteRestante > 0) || activeCuves[0];
        return firstAvailable?.id || '';
      });
    }
  }, [isOpen, initialCuveId, activeCuves]);

  useEffect(() => {
    if (!isOpen) return;
    if (initialClientId && activeClients.some(c => c.id === initialClientId)) {
      setSelectedClientId(initialClientId);
    } else {
      setSelectedClientId(prev => {
        if (prev && activeClients.some(c => c.id === prev)) return prev;
        return activeClients[0]?.id || '';
      });
    }
  }, [isOpen, initialClientId, activeClients]);

  useEffect(() => {
    if (isOpen) {
      setErrorMessage('');
      setDateMouvement(new Date().toISOString().slice(0, 16));
      setIsCustomDate(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const currentCuve = activeCuves.find(c => c.id === selectedCuveId);
  const currentClient = activeClients.find(c => c.id === selectedClientId);

  const numQty = parseFloat(quantite) || 0;
  const capaciteRestante = currentCuve ? currentCuve.capaciteRestante : 0;
  const isOverCapacity = currentCuve ? numQty > capaciteRestante : false;
  const isCuvePleine = capaciteRestante <= 0.001;
  const hasMissingLists = activeClients.length === 0 || activeCuves.length === 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return; // Protection double clic
    setErrorMessage('');

    if (!selectedClientId || !currentClient) {
      setErrorMessage(
        tr(lang, 'Client / Déposant introuvable. Veuillez sélectionner ou créer un client.', 'يرجى اختيار أو إنشاء حريف / مودِع أولاً.')
      );
      return;
    }

    if (!selectedCuveId || !currentCuve) {
      setErrorMessage(
        tr(lang, "L'identifiant de la cuve réceptrice est obligatoire.", 'يرجى اختيار صهريج / خزان نشط لاستقبال الزيت.')
      );
      return;
    }

    if (numQty <= 0) {
      setErrorMessage(
        tr(lang, 'La quantité doit être strictement supérieure à 0 Litre.', 'يجب أن تكون الكمية أكبر من 0 لتر.')
      );
      return;
    }

    if (isOverCapacity) {
      setErrorMessage(
        tr(
          lang,
          "Capacité insuffisante : La cuve '{tank}' ne peut accueillir que {rem} L. Entrée de {qty} L refusée !",
          "السعة غير كافية: الخزان '{tank}' يتسع فقط لـ {rem} لتر. تم رفض إدخال {qty} لتر!",
          {
            tank: currentCuve?.nom || '',
            rem: formatNumberLocalized(capaciteRestante, lang),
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
        dateMouvement: isCustomDate ? new Date(dateMouvement).toISOString() : new Date().toISOString(),
        observations
      });

      // Confetti feedback
      try {
        confetti({
          particleCount: 40,
          spread: 60,
          origin: { y: 0.7 }
        });
      } catch {
        // ignore
      }

      onClose();
      onOpenReceipt(createdMovement);
    } catch (err: any) {
      setErrorMessage(err.message || tr(lang, "Erreur lors de l'enregistrement", 'خطأ أثناء الحفظ'));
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
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center">
              <ArrowDownLeft className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">
                {tr(lang, "Nouvelle Entrée d'Huile (Réception)", 'إيداع زيت جديد (استلام)')}
              </h3>
              <p className="text-xs text-violet-300/65">
                {tr(
                  lang,
                  'Génération automatique du bon officiel et contrôle des capacités',
                  'إصدار تلقائي للوصل الرسمي مع مراقبة سعة الخزانات'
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
        {/* Message d'erreur */}
        {errorMessage && (
          <div className={`mb-4 p-3 bg-rose-500/15 ${isAr ? 'border-r-4 rounded-l-xl' : 'border-l-4 rounded-r-xl'} border-rose-400 text-xs text-rose-200 flex items-start gap-2`}>
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          
          {/* Sélection du Client */}
          <div>
            <label className="block text-xs font-bold text-violet-200/80 mb-1">
              {tr(lang, "Client / Déposant (Propriétaire de l'huile) *", 'الحريف / المودِع (صاحب الزيت) *')}
            </label>
            <select
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              disabled={activeClients.length === 0}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none disabled:opacity-50"
            >
              {activeClients.length === 0 ? (
                <option value="">
                  {tr(lang, 'Aucun client disponible — créez un client', 'لا يوجد أي حريف متاح — أضف حريفاً أولاً')}
                </option>
              ) : (
                activeClients.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.codeClient} - {c.nomComplet} {c.telephone ? `(${c.telephone})` : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Sélection de la Cuve / Pile */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-bold text-violet-200/80">
                {tr(lang, 'Pile / Cuve Réceptrice *', 'الخزان / الصهريج المستقبل *')}
              </label>
              {currentCuve && (
                <span className={`text-[11px] font-bold font-mono ${
                  isCuvePleine ? 'text-rose-300' : 'text-emerald-300'
                }`} dir="ltr">
                  {tr(lang, 'Place libre :', 'المتاح:')} {formatNumberLocalized(capaciteRestante, lang)} L / {formatNumberLocalized(currentCuve.capaciteMax, lang)} L
                </span>
              )}
            </div>

            <select
              value={selectedCuveId}
              onChange={(e) => setSelectedCuveId(e.target.value)}
              disabled={activeCuves.length === 0}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none disabled:opacity-50"
            >
              {activeCuves.length === 0 ? (
                <option value="">
                  {tr(lang, 'Aucune cuve active disponible', 'لا يوجد أي صهريج نشط متاح')}
                </option>
              ) : (
                activeCuves.map(cu => {
                  const libre = cu.capaciteRestante;
                  return (
                    <option key={cu.id} value={cu.id} disabled={libre <= 0}>
                      {cu.numero} - {cu.nom} ({formatNumberLocalized(libre, lang)} L {tr(lang, 'disponible', 'متاح')} {libre <= 0 ? `- ${tr(lang, 'CUVE PLEINE', 'ممتلئ')}` : ''})
                    </option>
                  );
                })
              )}
            </select>
          </div>

          {/* Quantité en Litres */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-bold text-violet-200/80">
                {tr(lang, "Quantité d'Huile Réceptionnée (Litres) *", 'كمية الزيت المستلمة (لتر) *')}
              </label>
              {isOverCapacity && (
                <span className="text-xs font-bold text-rose-300 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {tr(lang, 'Dépassement de {diff} L !', 'تجاوز بـ {diff} لتر!', {
                    diff: (numQty - capaciteRestante).toFixed(1),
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
                  isOverCapacity 
                    ? 'border-rose-400 bg-rose-500/15 text-rose-200 focus:ring-rose-400/40' 
                    : 'bg-[#120f1e]/90 border-violet-300/20 focus:ring-violet-500/30 focus:border-violet-400 text-white'
                }`}
                placeholder="0.0"
              />
              <span className={`absolute ${isAr ? 'left-3' : 'right-3'} top-3.5 sm:top-3 text-xs font-bold text-violet-300/60`}>
                {tr(lang, 'Litres', 'لتر')} ({settings.unite})
              </span>
            </div>

            {/* Quick volume chips for mobile touch convenience */}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[100, 250, 500, 1000, 2000].map(val => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setQuantite(String(val))}
                  className="px-3 py-1.5 min-h-[34px] text-xs font-mono font-semibold rounded-full bg-white/[0.06] hover:bg-emerald-500/20 hover:text-emerald-200 text-violet-200 border border-violet-300/15 transition cursor-pointer active:scale-95"
                >
                  +{val} L
                </button>
              ))}
              {currentCuve && capaciteRestante > 0 && (
                <button
                  type="button"
                  onClick={() => setQuantite(String(Math.floor(capaciteRestante * 10) / 10))}
                  className="px-3 py-1.5 min-h-[34px] text-xs font-mono font-semibold rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-400/30 hover:bg-emerald-500/25 transition cursor-pointer active:scale-95"
                >
                  {tr(lang, 'Max ({max} L)', 'الحد الأقصى ({max} L)', {
                    max: Math.floor(capaciteRestante),
                  })}
                </button>
              )}
            </div>
          </div>

          {/* Observations */}
          <div>
            <label className="block text-xs font-bold text-violet-200/80 mb-1">
              {tr(lang, "Observations / Qualité / Type d'olive", 'الملاحظات / الجودة / صنف الزيتون')}
            </label>
            <input
              type="text"
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
              placeholder={tr(
                lang,
                'ex: Première pression à froid, acidité 0.3%, olives Chemlali',
                'مثال: عصرة أولى على البارد، حموضة 0.3%، زيتون شملالي'
              )}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
            />
          </div>

          {/* Option Date Manuelle (Admin Uniquement avec Audit) */}
          <div className="pt-2 border-t border-violet-300/12">
            <div className="flex items-center justify-between">
              <span className="text-xs text-violet-200/80 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-violet-300/60" />
                {tr(lang, 'Date et heure du mouvement', 'تاريخ وتوقيت العملية')}
              </span>
              {currentUser.role === 'admin' ? (
                <button
                  type="button"
                  onClick={() => setIsCustomDate(!isCustomDate)}
                  className="text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 cursor-pointer"
                >
                  {isCustomDate
                    ? tr(lang, "Utiliser l'heure actuelle", 'استخدام الوقت الحالي')
                    : tr(lang, 'Modifier manuellement (Audité)', 'تعديل يدوي (موثّق)')}
                </button>
              ) : (
                <span className="text-[11px] text-violet-300/50 font-mono">
                  {tr(lang, 'Enregistrement automatique', 'تسجيل تلقائي')}
                </span>
              )}
            </div>

            {isCustomDate && currentUser.role === 'admin' && (
              <div className="mt-2 bg-amber-500/15 p-2.5 rounded-xl border border-amber-400/25">
                <input
                  type="datetime-local"
                  value={dateMouvement}
                  onChange={(e) => setDateMouvement(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-lg text-xs text-white focus:outline-none"
                />
                <p className="text-[10px] text-amber-200 mt-1">
                  {tr(
                    lang,
                    "⚠️ La modification de la date sera enregistrée dans le journal d'audit de sécurité.",
                    '⚠️ سيتم تسجيل أي تعديل على التاريخ في سجل المراجعة الأمني.'
                  )}
                </p>
              </div>
            )}
          </div>

          {/* Opérateur responsable */}
          <div className="bg-[#151126]/80 px-3 py-2 rounded-xl text-xs text-violet-200/80 flex items-center justify-between border border-violet-300/12">
            <span className="flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-violet-300/60" />
              {tr(lang, 'Opérateur responsable :', 'المشغّل المسؤول:')}
            </span>
            <span className="font-bold text-white">{currentUser.nomAffiche}</span>
          </div>

          {/* Boutons d'action */}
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
              disabled={
                isSubmitting ||
                isOverCapacity ||
                numQty <= 0 ||
                hasMissingLists ||
                !selectedClientId ||
                !selectedCuveId
              }
              className={`px-5 py-2.5 min-h-[42px] sm:min-h-0 rounded-full text-xs font-bold text-white shadow-md transition flex items-center justify-center gap-1.5 ${
                isSubmitting ||
                isOverCapacity ||
                numQty <= 0 ||
                hasMissingLists ||
                !selectedClientId ||
                !selectedCuveId
                  ? 'bg-white/10 text-violet-300/40 cursor-not-allowed'
                  : 'bg-emerald-600/90 hover:bg-emerald-500 active:scale-95 cursor-pointer'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? tr(lang, 'Enregistrement...', 'جاري الحفظ...')
                  : tr(lang, "Valider l'Entrée & Générer Bon A4", 'تأكيد الإيداع وإصدار وصل A4')}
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
