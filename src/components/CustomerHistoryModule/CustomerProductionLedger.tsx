import React, { useEffect, useState } from 'react';
import {
  Printer,
  Database,
  AlertCircle,
  X,
  RefreshCw,
  Clock,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import { Party, TankStockDetail } from '../../types/stock';
import { ProductionBatch } from '../../types/production';
import { Language, tr, isRtlLang, formatDateLocalized, formatNumberLocalized } from '../../lib/i18n';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface CustomerProductionLedgerProps {
  parties: Party[];
  batches: ProductionBatch[];
  tanks: TankStockDetail[];
  canTransferToTank?: boolean;
  canExport?: boolean;
  lang: Language;
  onPrintStatement: (clientSummary: any) => void;
  onOpenCustomerAccountStatement?: (partyId?: string) => void;
  onDepositInTank: (batch: ProductionBatch, targetTankId: string) => Promise<void>;
  onExportExcel?: () => void;
}

function formatDateSafe(val: string | null | undefined, lang: Language): string {
  return formatDateLocalized(val, lang, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export const CustomerProductionLedger: React.FC<CustomerProductionLedgerProps> = ({
  parties,
  batches,
  tanks,
  canTransferToTank = false,
  canExport = false,
  lang,
  onPrintStatement,
  onOpenCustomerAccountStatement,
  onDepositInTank,
  onExportExcel,
}) => {
  const isRtl = isRtlLang(lang);
  const [selectedPartyId, setSelectedPartyId] = useState<string>('ALL');
  const [depositModalBatch, setDepositModalBatch] = useState<ProductionBatch | null>(null);
  const [chosenTankId, setChosenTankId] = useState<string>('');
  const [isDepositing, setIsDepositing] = useState<boolean>(false);
  const [depositError, setDepositError] = useState<string | null>(null);
  const depositBackdropProps = useBackdropClose(() => setDepositModalBatch(null), isDepositing);

  const activeTanks = tanks.filter((item) => item.tank.is_active && !item.tank.is_deleted);

  // Sync chosenTankId whenever the deposit modal opens or available tanks change
  useEffect(() => {
    if (!depositModalBatch) {
      setDepositError(null);
      return;
    }
    const eligible = activeTanks.filter(
      (item) => item.remaining_capacity >= Number(depositModalBatch.oil_quantity_litres)
    );
    const preferred = eligible[0]?.tank.id || activeTanks[0]?.tank.id || '';
    setChosenTankId(preferred);
    setDepositError(null);
  }, [depositModalBatch, tanks]);

  // Filter batches by selected party
  const filteredBatches =
    selectedPartyId === 'ALL'
      ? batches
      : batches.filter((b) => b.party_id === selectedPartyId);

  // Group by client
  const clientsSummaries = parties
    .map((p) => {
      const clientBatches = batches.filter((b) => b.party_id === p.id);
      const totalOlives = clientBatches.reduce((sum, b) => sum + Number(b.olives_net_kg || 0), 0);
      const totalOilLitres = clientBatches.reduce((sum, b) => sum + Number(b.oil_quantity_litres || 0), 0);
      const totalOilKg = clientBatches.reduce((sum, b) => sum + Number(b.oil_quantity_kg || 0), 0);
      const avgYield = totalOlives > 0 ? (totalOilKg / totalOlives) * 100 : 0;

      return {
        party: p,
        batches: clientBatches,
        totalOlives,
        totalOilLitres,
        totalOilKg,
        avgYield,
      };
    })
    .filter((cs) => cs.batches.length > 0 || selectedPartyId === cs.party.id);

  // Overall totals for filtered view
  const overallOlives = filteredBatches.reduce((sum, b) => sum + Number(b.olives_net_kg || 0), 0);
  const overallOilLitres = filteredBatches.reduce((sum, b) => sum + Number(b.oil_quantity_litres || 0), 0);
  const overallOilKg = filteredBatches.reduce((sum, b) => sum + Number(b.oil_quantity_kg || 0), 0);
  const overallAvgYield = overallOlives > 0 ? (overallOilKg / overallOlives) * 100 : 0;
  const inTanksLitres = filteredBatches
    .filter((b) => b.oil_destination === 'STOCKAGE_CUVE')
    .reduce((sum, b) => sum + Number(b.oil_quantity_litres || 0), 0);

  const handleConfirmDeposit = async () => {
    if (!depositModalBatch) return;
    if (!chosenTankId) {
      setDepositError(
        tr(lang, 'Veuillez sélectionner une cuve cible.', 'يرجى اختيار الخزان المستهدف.')
      );
      return;
    }
    const targetTank = activeTanks.find((item) => item.tank.id === chosenTankId);
    if (!targetTank) {
      setDepositError(
        tr(lang, 'Cuve sélectionnée introuvable ou inactive.', 'الخزان المختار غير موجود أو غير مفعّل.')
      );
      return;
    }
    if (targetTank.remaining_capacity + 0.001 < Number(depositModalBatch.oil_quantity_litres)) {
      setDepositError(
        tr(
          lang,
          'Capacité insuffisante dans {code} ({free} L libres pour {req} L requis).',
          'السعة غير كافية في {code} ({free} ل متاحة مقابل {req} ل مطلوبة).',
          {
            code: targetTank.tank.code,
            free: targetTank.remaining_capacity.toFixed(2),
            req: depositModalBatch.oil_quantity_litres,
          }
        )
      );
      return;
    }

    setDepositError(null);
    setIsDepositing(true);
    try {
      await onDepositInTank(depositModalBatch, chosenTankId);
      setDepositModalBatch(null);
    } catch (err: any) {
      setDepositError(
        err?.message ||
          tr(lang, 'Erreur lors du transfert en cuve.', 'تعذر تحويل الزيت إلى الخزان.')
      );
    } finally {
      setIsDepositing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Client Selector & Overview Filter */}
      <div className="erp-glass-card p-5 rounded-2xl space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-white text-sm">
              {tr(
                lang,
                'Sélectionner un Producteur pour voir son Relevé',
                'اختيار الفلاح / الحريف لعرض كشف الإنتاج'
              )}
            </h3>
            <p className="text-xs text-violet-200/70">
              {tr(
                lang,
                'Historique complet des récoltes triturées, rendements (1 KG = 1,1 L) et dépôts en cuves',
                'السجل الكامل لدفعات العصر، نسب الاستخراج والمردود، والإيداعات بالخزانات'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedPartyId}
              onChange={(e) => setSelectedPartyId(e.target.value)}
              className="w-full sm:w-auto min-h-[44px] p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-semibold text-white sm:min-w-[220px] focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
            >
              <option value="ALL">
                {tr(
                  lang,
                  'Tous les Producteurs ({count} lots)',
                  'كل الفلاحين ({count} دفعة)',
                  { count: batches.length }
                )}
              </option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>

            {onOpenCustomerAccountStatement && (
              <button
                type="button"
                onClick={() =>
                  onOpenCustomerAccountStatement(
                    selectedPartyId !== 'ALL' ? selectedPartyId : undefined
                  )
                }
                className="flex-1 sm:flex-none min-h-[42px] px-4 py-2 bg-amber-500/90 hover:bg-amber-400 text-slate-950 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition-colors shadow-md cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                <span>
                  {tr(lang, 'Relevé de Compte Client', 'كشف حساب الحريف')}
                </span>
              </button>
            )}

            {canExport && onExportExcel && (
              <button
                type="button"
                onClick={onExportExcel}
                className="min-h-[42px] px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 text-violet-100 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-300" />
                <span>{tr(lang, 'Excel', 'تصدير Excel')}</span>
              </button>
            )}

            {selectedPartyId !== 'ALL' && (
              <button
                type="button"
                onClick={() => {
                  const curr = clientsSummaries.find((cs) => cs.party.id === selectedPartyId);
                  if (curr) {
                    onPrintStatement({
                      party_name: curr.party.name,
                      party_code: curr.party.code,
                      total_olives_kg: curr.totalOlives,
                      total_oil_litres: curr.totalOilLitres,
                      average_yield_percent: curr.avgYield,
                    });
                  }
                }}
                className="erp-pill-cta min-h-[42px] px-4 py-2 text-white rounded-full text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>{tr(lang, 'Imprimer Relevé', 'طباعة الكشف')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Aggregate Stats Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center pt-2">
          <div className="p-3.5 bg-[#151126]/80 rounded-2xl border border-violet-300/12">
            <span className="text-[11px] text-violet-300/70 block">
              {tr(lang, 'Total Olives Triturées', 'مجموع الزيتون المعصور')}
            </span>
            <span className="font-mono tabular-nums text-base font-black text-white mt-0.5 block">
              {formatNumberLocalized(overallOlives, lang)} {tr(lang, 'KG', 'كغ')}
            </span>
          </div>
          <div className="p-3.5 bg-amber-500/[0.08] rounded-2xl border border-amber-400/25">
            <span className="text-[11px] text-amber-300 font-semibold block">
              {tr(lang, 'Huile Totale Extraite', 'إجمالي الزيت المستخرج')}
            </span>
            <span className="font-mono tabular-nums text-base font-black text-amber-200 mt-0.5 block">
              {formatNumberLocalized(overallOilLitres, lang, { maximumFractionDigits: 2 })}{' '}
              {tr(lang, 'L', 'ل')}
            </span>
          </div>
          <div className="p-3.5 bg-emerald-500/[0.08] rounded-2xl border border-emerald-400/25">
            <span className="text-[11px] text-emerald-300 font-semibold block">
              {tr(lang, 'Rendement Moyen', 'متوسط المردود')}
            </span>
            <span className="font-mono tabular-nums text-base font-black text-emerald-200 mt-0.5 block">
              {overallAvgYield.toFixed(2)} %
            </span>
          </div>
          <div className="p-3.5 bg-sky-500/[0.08] rounded-2xl border border-sky-400/25">
            <span className="text-[11px] text-sky-300 font-semibold block">
              {tr(lang, 'Volume Transféré en Cuve', 'الكمية المحوّلة للخزانات')}
            </span>
            <span className="font-mono tabular-nums text-base font-black text-sky-200 mt-0.5 block">
              {formatNumberLocalized(inTanksLitres, lang, { maximumFractionDigits: 2 })}{' '}
              {tr(lang, 'L', 'ل')}
            </span>
          </div>
        </div>
      </div>

      {/* Batches Table */}
      <div className="erp-glass-surface rounded-2xl overflow-hidden">
        <div className="p-4 bg-[#1c1730]/90 border-b border-violet-300/12 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h4 className="font-bold text-white text-xs uppercase tracking-wider">
            {tr(
              lang,
              'Détail des Lots de Trituration ({count})',
              'تفاصيل دفعات العصر ({count})',
              { count: filteredBatches.length }
            )}
          </h4>
          <span className="text-xs text-violet-200/70">
            {tr(
              lang,
              'Seuls les lots confirmés peuvent être transférés explicitement en cuve de stockage',
              'فقط الدفعات المؤكدة يمكن تحويلها صراحةً إلى خزانات التخزين'
            )}
          </span>
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className={`w-full text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
            <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="p-3.5">{tr(lang, 'N° Bon & Date', 'رقم الوصل والتاريخ')}</th>
                <th className="p-3.5">{tr(lang, 'Producteur', 'الفلاح / الحريف')}</th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Olives Net', 'صافي الزيتون')}
                </th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Huile Obtenue', 'الزيت المستخرج')}
                </th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Rendement', 'المردود')}
                </th>
                <th className="p-3.5">{tr(lang, 'Confirmation', 'التأكيد')}</th>
                <th className="p-3.5">{tr(lang, 'Destination', 'الوجهة')}</th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Actions', 'الإجراءات')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-300/8">
              {filteredBatches.length > 0 ? (
                filteredBatches.map((b) => (
                  <tr key={b.id} className="hover:bg-violet-400/[0.06] transition-colors">
                    <td className="p-3.5">
                      <span className="font-mono font-bold text-white block">
                        {b.ticket_number}
                      </span>
                      <span className="text-[10px] text-violet-300/65">
                        {formatDateSafe(b.started_at, lang)}
                      </span>
                    </td>

                    <td className="p-3.5">
                      <span className="font-bold text-violet-100 block">{b.party_name}</span>
                      <span className="text-[10px] text-violet-300/65">
                        {tr(lang, 'Réf: {ref}', 'المرجع: {ref}', { ref: b.reception_ticket })}
                      </span>
                    </td>

                    <td
                      className={`p-3.5 font-mono tabular-nums font-bold text-violet-100 ${
                        isRtl ? 'text-left' : 'text-right'
                      }`}
                    >
                      {formatNumberLocalized(Number(b.olives_net_kg), lang)} {tr(lang, 'KG', 'كغ')}
                    </td>

                    <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                      <span className="font-mono tabular-nums font-black text-amber-300 text-sm block">
                        {formatNumberLocalized(Number(b.oil_quantity_litres), lang, {
                          maximumFractionDigits: 2,
                        })}{' '}
                        {tr(lang, 'L', 'ل')}
                      </span>
                      <span className="text-[10px] text-violet-300/65 font-mono tabular-nums">
                        ({formatNumberLocalized(Number(b.oil_quantity_kg), lang, { maximumFractionDigits: 2 })}{' '}
                        {tr(lang, 'KG', 'كغ')})
                      </span>
                    </td>

                    <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                      <span className="font-mono tabular-nums font-black text-emerald-300 text-sm block">
                        {Number(b.yield_percentage).toFixed(2)} %
                      </span>
                      <span className="text-[10px] text-violet-300/65 font-mono tabular-nums">
                        {Number(b.yield_litres_per_100kg).toFixed(2)}{' '}
                        {tr(lang, 'L/100kg', 'ل/100 كغ')}
                      </span>
                    </td>

                    <td className="p-3.5">
                      {b.is_confirmed ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 bg-emerald-500/15 px-2.5 py-0.5 rounded-full border border-emerald-400/25">
                          {tr(lang, 'Confirmé', 'مؤكد')}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300 bg-amber-500/15 px-2.5 py-0.5 rounded-full border border-amber-400/25">
                          <Clock className="w-3 h-3" />
                          {tr(lang, 'En attente', 'قيد الانتظار')}
                        </span>
                      )}
                    </td>

                    <td className="p-3.5">
                      {b.oil_destination === 'STOCKAGE_CUVE' ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300 bg-sky-500/15 px-2.5 py-0.5 rounded-full border border-sky-400/25">
                          <Database className="w-3 h-3 text-sky-300" />
                          {tr(lang, 'En Cuve Stockage', 'في خزان التخزين')}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-200 bg-white/[0.06] border border-violet-300/15 px-2.5 py-0.5 rounded-full">
                          {tr(lang, 'Historique Client', 'سجل الحريف')}
                        </span>
                      )}
                    </td>

                    <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                      {b.is_confirmed &&
                        b.oil_destination !== 'STOCKAGE_CUVE' &&
                        canTransferToTank && (
                          <button
                            type="button"
                            onClick={() => setDepositModalBatch(b)}
                            className={`px-3 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/30 rounded-full font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition ${
                              isRtl ? 'mr-auto' : 'ml-auto'
                            }`}
                            title={
                              tr(
                                lang,
                                "Transférer cette huile vers une cuve de stockage de la huilerie",
                                'تحويل هذا الزيت إلى أحد خزانات المعصرة'
                              )
                            }
                          >
                            <Database className="w-3 h-3" />
                            <span>{tr(lang, 'Mettre en Cuve', 'إيداع بخزان')}</span>
                          </button>
                        )}
                      {!b.is_confirmed && (
                        <span className="text-[10px] text-violet-300/50 italic">
                          {tr(lang, 'Confirmation requise', 'يتطلب التأكيد')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-violet-300/55 italic">
                    {tr(
                      lang,
                      'Aucun historique de trituration pour ce producteur.',
                      'لا يوجد سجل عصر لهذا الفلاح حالياً.'
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-violet-300/10">
          {filteredBatches.length > 0 ? (
            filteredBatches.map((b) => (
              <div key={b.id} className="p-3.5 space-y-2.5 hover:bg-violet-400/[0.05]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-xs text-white bg-white/[0.08] px-2 py-0.5 rounded-lg border border-violet-300/15">
                        {b.ticket_number}
                      </span>
                      {b.is_confirmed ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300 bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-400/25">
                          {tr(lang, 'Confirmé', 'مؤكد')}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded-full border border-amber-400/25">
                          <Clock className="w-3 h-3" />
                          {tr(lang, 'En attente', 'قيد الانتظار')}
                        </span>
                      )}
                    </div>
                    <div className="font-bold text-sm text-white truncate mt-1">{b.party_name}</div>
                    <div className="text-[11px] text-violet-300/65 font-mono">
                      {formatDateSafe(b.started_at, lang)} · {tr(lang, 'Réf: {ref}', 'المرجع: {ref}', { ref: b.reception_ticket })}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono tabular-nums font-black text-amber-300 text-sm">
                      {formatNumberLocalized(Number(b.oil_quantity_litres), lang, { maximumFractionDigits: 2 })} {tr(lang, 'L', 'ل')}
                    </div>
                    <div className="font-mono tabular-nums text-[11px] font-bold text-emerald-300">
                      {Number(b.yield_percentage).toFixed(2)}%
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#151126]/75 p-2.5 rounded-xl border border-violet-300/10">
                  <div>
                    <span className="text-violet-300/65 block">{tr(lang, 'Olives Net', 'صافي الزيتون')}</span>
                    <span className="font-mono font-bold text-white">
                      {formatNumberLocalized(Number(b.olives_net_kg), lang)} {tr(lang, 'KG', 'كغ')}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-violet-300/65 block">{tr(lang, 'Destination', 'الوجهة')}</span>
                    <span className={`font-bold ${b.oil_destination === 'STOCKAGE_CUVE' ? 'text-sky-300' : 'text-violet-200'}`}>
                      {b.oil_destination === 'STOCKAGE_CUVE'
                        ? tr(lang, 'En Cuve Stockage', 'في خزان التخزين')
                        : tr(lang, 'Historique Client', 'سجل الحريف')}
                    </span>
                  </div>
                </div>

                {b.is_confirmed && b.oil_destination !== 'STOCKAGE_CUVE' && canTransferToTank && (
                  <button
                    type="button"
                    onClick={() => setDepositModalBatch(b)}
                    className="w-full min-h-[40px] px-3 py-2 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/30 rounded-full font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'Mettre en Cuve', 'إيداع بخزان')}</span>
                  </button>
                )}
              </div>
            ))
          ) : (
            <div className="p-6 text-center text-xs text-violet-300/55 italic">
              {tr(
                lang,
                'Aucun historique de trituration pour ce producteur.',
                'لا يوجد سجل عصر لهذا الفلاح حالياً.'
              )}
            </div>
          )}
        </div>
      </div>

      {/* Modal for transferring confirmed customer oil into storage tanks explicitly */}
      {depositModalBatch && (
        <ModalPortal>
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          {...depositBackdropProps}
          className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
        >
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl shadow-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-4 erp-sheet-enter">
            <div className="sm:hidden flex justify-center -mt-2 pb-1">
              <div className="w-10 h-1 rounded-full bg-violet-300/35" />
            </div>
            <div className="flex items-center justify-between border-b border-violet-300/12 pb-3">
              <h3 className="font-bold text-white text-sm">
                {tr(lang, "Transférer l'huile en Cuve de Stockage", 'تحويل الزيت إلى خزان التخزين')}
              </h3>
              <button
                type="button"
                disabled={isDepositing}
                onClick={() => setDepositModalBatch(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-violet-300/70 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {depositError && (
              <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-200 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
                <span>{depositError}</span>
              </div>
            )}

            <p className="text-xs text-violet-200/85">
              {tr(
                lang,
                "Le producteur {client} souhaite déposer {litres} Litres ({kg} KG) d'huile extraite ({ticket}) dans les cuves de l'huilerie.",
                'يرغب الفلاح {client} في إيداع {litres} لتر ({kg} كغ) من الزيت المستخرج ({ticket}) في خزانات المعصرة.',
                {
                  client: depositModalBatch.party_name,
                  litres: depositModalBatch.oil_quantity_litres,
                  kg: depositModalBatch.oil_quantity_kg,
                  ticket: depositModalBatch.ticket_number,
                }
              )}
            </p>

            <div>
              <label className="block text-xs font-semibold text-violet-200/80 mb-1">
                {tr(lang, 'Choisir la Cuve de Stockage Réceptrice :', 'اختر خزان الاستقبال :')}
              </label>
              <select
                value={chosenTankId}
                onChange={(e) => setChosenTankId(e.target.value)}
                className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
              >
                {activeTanks.length === 0 ? (
                  <option value="">
                    {tr(lang, 'Aucune cuve active disponible', 'لا يوجد أي خزان مفعّل متاح')}
                  </option>
                ) : (
                  activeTanks.map((item) => {
                    const hasCapacity =
                      item.remaining_capacity + 0.001 >= Number(depositModalBatch.oil_quantity_litres);
                    return (
                      <option
                        key={item.tank.id}
                        value={item.tank.id}
                        disabled={!hasCapacity}
                      >
                        {item.tank.code} - {item.tank.name} ({tr(lang, 'Libre:', 'متاح:')} {item.remaining_capacity.toFixed(1)}{' '}
                        {tr(lang, 'L', 'ل')}
                        {!hasCapacity ? ` · ${tr(lang, 'Capacité insuffisante', 'السعة غير كافية')}` : ''})
                      </option>
                    );
                  })
                )}
              </select>
            </div>

            <div className="p-3 bg-amber-500/10 rounded-xl border border-amber-400/25 text-xs text-amber-200">
              {tr(
                lang,
                'Cela exécutera la transaction sécurisée et générera officiellement un Bon de Réception Stock (BON-REC) pour ce client.',
                'سيتم تنفيذ العملية بأمان وإصدار وصل إيداع مخزون رسمي (BON-REC) لهذا الحريف.'
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-violet-300/12">
              <button
                type="button"
                disabled={isDepositing}
                onClick={() => setDepositModalBatch(null)}
                className="min-h-[42px] px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer"
              >
                {tr(lang, 'Annuler', 'إلغاء')}
              </button>
              <button
                type="button"
                disabled={isDepositing || !chosenTankId}
                onClick={handleConfirmDeposit}
                className="min-h-[42px] px-5 py-2 bg-amber-500/90 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDepositing && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {isDepositing
                    ? tr(lang, 'Transfert...', 'جاري التحويل...')
                    : tr(lang, "Confirmer l'Entrée en Cuve", 'تأكيد الإيداع بالخزان')}
                </span>
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
