import React, { useState } from 'react';
import { X, ShoppingCart, Check, AlertCircle, Calendar, RefreshCw } from 'lucide-react';
import { PaymentStatus, PurchaseBatch } from '../../types/production';
import { TankStockDetail } from '../../types/stock';
import { Language, tr, isRtlLang, formatNumberLocalized } from '../../lib/i18n';
import { getLocalTodayIsoDate } from '../../lib/dateUtils';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

export type PurchaseCreateInput = Omit<
  PurchaseBatch,
  'id' | 'doc_number' | 'created_at' | 'updated_at'
> & {
  initial_paid_amount_tnd?: number;
  payment_reference?: string;
};

interface PurchaseModalProps {
  tanks: TankStockDetail[];
  currentOperator: string;
  lang: Language;
  onClose: () => void;
  onSubmit: (purchase: PurchaseCreateInput) => Promise<void>;
}

export const PurchaseModal: React.FC<PurchaseModalProps> = ({
  tanks,
  currentOperator,
  lang,
  onClose,
  onSubmit,
}) => {
  const isRtl = isRtlLang(lang);
  const cur = tr(lang, 'TND', 'د.ت');
  const todayStr = getLocalTodayIsoDate();

  const [purchaseDate, setPurchaseDate] = useState<string>(todayStr);
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [itemType, setItemType] = useState<'OLIVES' | 'HUILE_VRAC'>('OLIVES');
  const [quantity, setQuantity] = useState<number | ''>('');
  const [unitPrice, setUnitPrice] = useState<number | ''>('');
  const [paymentMode, setPaymentMode] = useState<'ESPECES' | 'CHEQUE' | 'VIREMENT' | 'A_TERME'>(
    'ESPECES'
  );
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('PAYE');
  const [initialPaidAmount, setInitialPaidAmount] = useState<number | ''>('');
  const [paymentReference, setPaymentReference] = useState('');
  const [destinationTankId, setDestinationTankId] = useState('');
  const [notes, setNotes] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const numQty = typeof quantity === 'number' ? quantity : 0;
  const numPrice = typeof unitPrice === 'number' ? unitPrice : 0;
  const totalPriceTnd = Math.round(numQty * numPrice * 1000) / 1000;

  const activeTanks = tanks.filter((t) => t.tank.is_active && !t.tank.is_deleted);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!supplierName.trim()) {
      setErrorMsg(
        tr(
          lang,
          'Veuillez saisir le nom du fournisseur / agriculteur.',
          'يرجى إدخال اسم المزود أو الفلاح.'
        )
      );
      return;
    }
    if (numQty <= 0) {
      setErrorMsg(
        tr(lang, 'Veuillez saisir une quantité valide (> 0).', 'يرجى إدخال كمية صالحة (> 0).')
      );
      return;
    }
    if (numPrice <= 0) {
      setErrorMsg(
        tr(
          lang,
          'Veuillez saisir un prix unitaire valide (> 0).',
          'يرجى إدخال سعر وحدة صالح (> 0).'
        )
      );
      return;
    }

    const numPartialPaid =
      paymentStatus === 'PARTIEL'
        ? typeof initialPaidAmount === 'number'
          ? initialPaidAmount
          : 0
        : paymentStatus === 'PAYE'
        ? totalPriceTnd
        : 0;

    if (paymentStatus === 'PARTIEL') {
      if (numPartialPaid <= 0 || numPartialPaid >= totalPriceTnd) {
        setErrorMsg(
          tr(
            lang,
            'Pour un règlement partiel, l’avance payée doit être > 0 et < total.',
            'للدفع الجزئي، يجب أن يكون المبلغ المدفوع أكبر من الصفر وأقل من المبلغ الإجمالي.'
          )
        );
        return;
      }
    }

    setIsSubmitting(true);
    try {
      await onSubmit({
        date: purchaseDate || todayStr,
        supplier_name: supplierName.trim(),
        supplier_phone: supplierPhone.trim() || null,
        item_type: itemType,
        quantity: numQty,
        unit_price_tnd: numPrice,
        total_price_tnd: totalPriceTnd,
        payment_mode: paymentMode,
        payment_status: paymentStatus,
        initial_paid_amount_tnd: numPartialPaid,
        payment_reference: paymentReference.trim() || undefined,
        operator: currentOperator,
        destination_tank_id:
          itemType === 'HUILE_VRAC' && destinationTankId ? destinationTankId : undefined,
        notes: notes.trim() || null,
      });
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          tr(
            lang,
            "Erreur lors de l'enregistrement de l'achat.",
            'حدث خطأ أثناء تسجيل عملية الشراء.'
          )
      );
      setIsSubmitting(false);
    }
  };

  return (
    <ModalPortal>
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-xl w-full overflow-hidden flex flex-col max-h-[92dvh] erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#1c1730]/95 shrink-0">
          <span className="w-10 h-1 rounded-full bg-white/25" />
        </div>
        {/* Header */}
        <div className="bg-[#1c1730]/95 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-violet-300/12 text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-500/20 border border-amber-400/30 text-amber-300 flex items-center justify-center font-bold shrink-0">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm sm:text-base tracking-tight text-white truncate">
                {tr(
                  lang,
                  'Nouvel Achat Huilerie (BON-ACH)',
                  'تسجيل شراء جديد (زيتون / زيت)'
                )}
              </h3>
              <p className="text-[11px] sm:text-xs text-amber-300 font-medium truncate">
                {tr(
                  lang,
                  'Achat direct pour compte propre de l’huilerie',
                  'شراء لحساب المعصرة من الفلاحة والمزودين'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="w-9 h-9 shrink-0 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-violet-300/70 hover:text-white flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-4 overflow-y-auto flex-1">
          {errorMsg && (
            <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Date d'achat */}
          <div className="p-3 bg-[#151126]/80 rounded-xl border border-violet-300/12">
            <label className="block text-xs font-bold text-violet-200/80 mb-1 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-violet-300/70" />
              <span>{tr(lang, "Date d'Achat *", 'تاريخ الشراء *')}</span>
            </label>
            <input
              type="date"
              required
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white"
            />
          </div>

          {/* Supplier Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Fournisseur / Agriculteur *', 'اسم المزود / الفلاح *')}
              </label>
              <input
                type="text"
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder={tr(lang, 'Ex: Hedi Jemai', 'مثال: الهادي جماعي')}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Téléphone', 'الهاتف')}
              </label>
              <input
                type="tel"
                value={supplierPhone}
                onChange={(e) => setSupplierPhone(e.target.value)}
                placeholder="+216 ..."
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              />
            </div>
          </div>

          {/* Type of Item */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className={itemType === 'OLIVES' ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Type de Produit Acheté *', 'نوع المشتريات *')}
              </label>
              <select
                value={itemType}
                onChange={(e) => setItemType(e.target.value as 'OLIVES' | 'HUILE_VRAC')}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              >
                <option value="OLIVES">
                  {tr(lang, 'Olives en Vrac (KG)', 'زيتون (بالكيلوغرام)')}
                </option>
                <option value="HUILE_VRAC">
                  {tr(lang, 'Huile d’Olive en Vrac (Litres)', 'زيت زيتون سائب (باللتر)')}
                </option>
              </select>
            </div>

            {itemType === 'HUILE_VRAC' && (
              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Cuve de dépôt (optionnel)', 'خزان التخزين (اختياري)')}
                </label>
                <select
                  value={destinationTankId}
                  onChange={(e) => setDestinationTankId(e.target.value)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                >
                  <option value="">
                    {tr(lang, 'Sélectionner une cuve disponible...', 'اختر خزاناً متاحاً...')}
                  </option>
                  {activeTanks.map((t) => (
                    <option key={t.tank.id} value={t.tank.id}>
                      {t.tank.name} ({t.tank.code}) - {tr(lang, 'Libre:', 'الشاغر:')} {formatNumberLocalized(t.remaining_capacity, lang, 1)}{' '}
                      {tr(lang, 'L', 'ل')}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Quantity & Unit Price */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-amber-500/10 p-3.5 rounded-2xl border border-amber-400/25">
            <div>
              <label className="block text-xs font-bold text-amber-200 mb-1">
                {itemType === 'OLIVES'
                  ? tr(lang, 'Quantité (KG) *', 'الكمية (كلغ) *')
                  : tr(lang, 'Quantité (Litres) *', 'الكمية (لتر) *')}
              </label>
              <input
                type="number"
                step="any"
                min="0.1"
                required
                value={quantity}
                onChange={(e) =>
                  setQuantity(e.target.value === '' ? '' : parseFloat(e.target.value))
                }
                placeholder={itemType === 'OLIVES' ? 'Ex: 1500' : 'Ex: 300'}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-bold font-mono text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-amber-200 mb-1">
                {tr(lang, 'Prix Unitaire (TND) *', 'سعر الوحدة (دينار) *')}
              </label>
              <input
                type="number"
                step="0.001"
                min="0.001"
                required
                value={unitPrice}
                onChange={(e) =>
                  setUnitPrice(e.target.value === '' ? '' : parseFloat(e.target.value))
                }
                placeholder={itemType === 'OLIVES' ? 'Ex: 2.200' : 'Ex: 14.500'}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-bold font-mono text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              />
            </div>

            {/* Total Display */}
            <div className="sm:col-span-2 pt-2 border-t border-amber-400/20 flex items-center justify-between">
              <span className="text-xs font-bold text-amber-200">
                {tr(lang, 'Montant Total d’Achat :', 'المبلغ الإجمالي المستحق :')}
              </span>
              <span className="text-base font-black text-amber-200 font-mono" dir="ltr">
                {formatNumberLocalized(totalPriceTnd, lang, 3)} {cur}
              </span>
            </div>
          </div>

          {/* Payment & Settlement */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Mode de Paiement', 'طريقة الدفع')}
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as any)}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              >
                <option value="ESPECES">{tr(lang, 'Espèces', 'نقداً')}</option>
                <option value="CHEQUE">{tr(lang, 'Chèque', 'صك بنكي (شيك)')}</option>
                <option value="VIREMENT">{tr(lang, 'Virement bancaire', 'تحويل بنكي')}</option>
                <option value="A_TERME">{tr(lang, 'À terme / Crédit', 'مؤجل / بالدين')}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-violet-200/80 mb-1">
                {tr(lang, 'Statut du Règlement', 'حالة الخلاص')}
              </label>
              <select
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus)}
                className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
              >
                <option value="PAYE">{tr(lang, 'Payé immédiatement', 'خالص فوراً')}</option>
                <option value="PARTIEL">{tr(lang, 'Paiement Partiel / Avance', 'خلاص جزئي / تسبقة')}</option>
                <option value="IMPAYE">{tr(lang, 'Impayé / En attente', 'غير خالص / مؤجل')}</option>
              </select>
            </div>
          </div>

          {paymentStatus === 'PARTIEL' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-emerald-500/10 rounded-xl border border-emerald-400/25">
              <div>
                <label className="block text-xs font-bold text-emerald-200 mb-1">
                  {tr(lang, 'Montant Payé Maintenant (TND) *', 'المبلغ المدفوع الآن (د.ت) *')}
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  max={totalPriceTnd > 0 ? totalPriceTnd : undefined}
                  required
                  value={initialPaidAmount}
                  onChange={(e) =>
                    setInitialPaidAmount(e.target.value === '' ? '' : parseFloat(e.target.value))
                  }
                  placeholder="0.000"
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-mono font-bold text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-emerald-200 mb-1">
                  {tr(lang, 'Référence Paiement (optionnel)', 'مرجع الدفع (اختياري)')}
                </label>
                <input
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder={tr(lang, 'N° Chèque / Virement...', 'رقم الصك أو التحويل...')}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40"
                />
              </div>
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="block text-xs font-bold text-violet-200/80 mb-1">
              {tr(lang, 'Observations & Références', 'ملاحظات')}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={tr(lang, 'Ex: Achat récolte...', 'مثال: شراء صابة...')}
              className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
            />
          </div>

          {/* Operator Signature Tag */}
          <div className="text-[11px] text-violet-300/65 flex items-center justify-between pt-2 border-t border-violet-300/12">
            <span>
              {tr(lang, 'Opérateur responsable :', 'المشغّل المسؤول:')}{' '}
              <strong className="text-white">{currentOperator}</strong>
            </span>
            <span>{tr(lang, 'Émission instantanée du bon officiel', 'إصدار فوري للوصل الرسمي')}</span>
          </div>

          {/* Buttons */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 sm:gap-3 pt-3">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2.5 bg-white/[0.05] hover:bg-white/[0.1] border border-violet-300/18 rounded-full text-xs font-bold text-violet-100 transition cursor-pointer min-h-[42px]"
            >
              {tr(lang, 'Annuler', 'إلغاء')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="erp-pill-cta px-5 py-2.5 disabled:opacity-50 text-white rounded-full text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer min-h-[42px]"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{tr(lang, 'Enregistrement...', 'جاري التسجيل...')}</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>
                    {tr(lang, "Valider l'Achat & Émettre le Bon", 'تأكيد الشراء وإصدار الوصل')}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
