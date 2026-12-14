import React, { useState } from 'react';
import { 
  Layers, 
  Plus, 
  Edit3, 
  PowerOff, 
  Power, 
  ArrowLeftRight, 
  Search, 
  Download, 
  AlertCircle,
  CheckCircle,
  Users,
  Trash2,
  ShieldAlert,
  AlertTriangle,
  X,
  History,
  Clock,
  ArrowDownRight,
  ArrowUpRight,
  FileText,
  Droplets
} from 'lucide-react';
import { CuveDetails, Cuve, AppSettings, Movement, Client } from '../types';
import { exporterSituationStockExcel } from '../services/excelExport';
import {
  Language,
  tr,
  isRtlLang,
  formatDateLocalized,
  formatNumberLocalized,
  getNumberLocaleForLang,
  formatMovementTypeLabel,
} from '../lib/i18n';
import { useBackdropClose } from '../lib/useBackdropClose';
import { ModalPortal } from './Common/ModalPortal';

interface CuvesManagerProps {
  cuvesDetails: CuveDetails[];
  mouvements?: Movement[];
  clients?: Client[];
  onAddCuve: (numero: string, nom: string, capaciteMax: number, notes?: string) => Promise<void> | void;
  onEditCuve: (cuveId: string, nom: string, capaciteMax: number, notes?: string) => Promise<void> | void;
  onToggleActive: (cuveId: string) => Promise<void> | void;
  onDeleteCuve?: (cuveId: string) => Promise<void> | void;
  onOpenTransfertForCuve: (cuveId: string) => void;
  onOpenEntreeForCuve: (cuveId: string) => void;
  onOpenPropertyTransfer?: (cuveId?: string, clientId?: string) => void;
  canCreateCuve?: boolean;
  canEditCuve?: boolean;
  canDeleteCuve?: boolean;
  canOperateStock?: boolean;
  settings: AppSettings;
  lang?: Language;
}

export const CuvesManager: React.FC<CuvesManagerProps> = ({
  cuvesDetails,
  mouvements = [],
  clients = [],
  onAddCuve,
  onEditCuve,
  onToggleActive,
  onDeleteCuve,
  onOpenTransfertForCuve,
  onOpenEntreeForCuve,
  onOpenPropertyTransfer,
  canCreateCuve = true,
  canEditCuve = true,
  canDeleteCuve = true,
  canOperateStock = true,
  settings,
  lang = 'fr'
}) => {
  const isAr = isRtlLang(lang);
  const [searchTerm, setSearchTerm] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingCuve, setEditingCuve] = useState<CuveDetails | null>(null);
  const [cuveToDelete, setCuveToDelete] = useState<CuveDetails | null>(null);
  const [selectedCuveForHistory, setSelectedCuveForHistory] = useState<CuveDetails | null>(null);
  const [deleteError, setDeleteError] = useState<string>('');
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [togglingCuveId, setTogglingCuveId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string>('');

  // Formulaire d'ajout
  const [newNumero, setNewNumero] = useState('');
  const [newNom, setNewNom] = useState('');
  const [newCapacite, setNewCapacite] = useState<number>(5000);
  const [newNotes, setNewNotes] = useState('');
  const [formError, setFormError] = useState('');

  // Formulaire d'édition
  const [editNom, setEditNom] = useState('');
  const [editCapacite, setEditCapacite] = useState<number>(5000);
  const [editNotes, setEditNotes] = useState('');

  const addModalBackdrop = useBackdropClose(() => setShowAddModal(false), isSaving);
  const editModalBackdrop = useBackdropClose(() => setEditingCuve(null), isSaving);
  const deleteModalBackdrop = useBackdropClose(() => setCuveToDelete(null), isDeleting);
  const historyModalBackdrop = useBackdropClose(() => setSelectedCuveForHistory(null));

  const filteredCuves = cuvesDetails.filter(c => 
    c.numero.toLowerCase().includes(searchTerm.toLowerCase()) ||
    c.nom.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (c.notes && c.notes.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const handleSubmitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setFormError('');
    setIsSaving(true);
    try {
      await onAddCuve(newNumero, newNom, Number(newCapacite), newNotes);
      setShowAddModal(false);
      setNewNumero('');
      setNewNom('');
      setNewCapacite(5000);
      setNewNotes('');
    } catch (err: any) {
      setFormError(
        err?.message ||
          tr(lang, "Erreur lors de l'enregistrement de la cuve.", 'حدث خطأ أثناء حفظ الخزان.')
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleStartEdit = (cuve: CuveDetails) => {
    setEditingCuve(cuve);
    setEditNom(cuve.nom);
    setEditCapacite(cuve.capaciteMax);
    setEditNotes(cuve.notes || '');
    setFormError('');
  };

  const handleSubmitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCuve || isSaving) return;
    setFormError('');
    setIsSaving(true);
    try {
      await onEditCuve(editingCuve.id, editNom, Number(editCapacite), editNotes);
      setEditingCuve(null);
    } catch (err: any) {
      setFormError(
        err?.message ||
          tr(lang, 'Erreur lors de la modification de la cuve.', 'حدث خطأ أثناء تعديل الخزان.')
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleCuveStatus = async (cuveId: string) => {
    if (togglingCuveId) return;
    setActionError('');
    setTogglingCuveId(cuveId);
    try {
      await onToggleActive(cuveId);
    } catch (err: any) {
      const msg =
        err?.message ||
        tr(lang, 'Impossible de changer le statut de la cuve.', 'تعذر تغيير حالة الخزان.');
      if (cuveToDelete) {
        setDeleteError(msg);
      } else {
        setActionError(msg);
      }
      throw err;
    } finally {
      setTogglingCuveId(null);
    }
  };

  return (
    <div className="space-y-6" dir={isAr ? 'rtl' : 'ltr'}>
      
      {/* Barre d'action supérieure */}
      <div className="erp-glass-card p-3.5 sm:p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-0 w-full sm:min-w-[260px] relative">
          <Search className={`w-4 h-4 text-violet-300/60 absolute ${isAr ? 'right-3' : 'left-3'} top-3`} />
          <input
            type="text"
            placeholder={tr(lang, 'Rechercher par numéro de pile, nom ou note...', 'ابحث برقم الخزان أو التسمية أو الملاحظة...')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`w-full ${isAr ? 'pr-9 pl-4' : 'pl-9 pr-4'} py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400`}
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          {onOpenPropertyTransfer && canOperateStock && (
            <button
              onClick={() => onOpenPropertyTransfer()}
              className="flex-1 sm:flex-initial justify-center min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 border border-violet-400/30 rounded-full text-xs font-bold text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 cursor-pointer transition shadow-sm"
              title={tr(lang, 'Changer le propriétaire d’une quantité d’huile sans modifier le stock physique', 'تحويل ملكية زيت الزيتون بين الحرفاء')}
            >
              <Users className="w-4 h-4 text-amber-400" />
              <span>{tr(lang, 'Transférer Propriété', 'تحويل ملكية')}</span>
            </button>
          )}

          <button
            onClick={() => exporterSituationStockExcel(cuvesDetails, id => {
              const c = cuvesDetails.find(x => x.id === id);
              return c ? c.stockActuel : 0;
            }, settings.nomEntreprise, lang)}
            className="flex-1 sm:flex-initial justify-center min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 bg-white/[0.06] hover:bg-white/[0.12] cursor-pointer transition"
          >
            <Download className="w-4 h-4 text-violet-300" />
            <span>{tr(lang, 'Exporter (.xlsx)', 'تصدير إكسل (.xlsx)')}</span>
          </button>

          {canCreateCuve && (
            <button
              onClick={() => { setShowAddModal(true); setFormError(''); }}
              className="flex-1 sm:flex-initial justify-center min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-white erp-pill-cta transition active:scale-95 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{tr(lang, 'Nouvelle Pile / Cuve', 'خزان / صهريج جديد')}</span>
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-2xl text-xs text-rose-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="p-1 text-rose-200/80 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tableau détaillé des Cuves */}
      <div className="erp-glass-surface rounded-2xl overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className={`w-full ${isAr ? 'text-right' : 'text-left'} text-xs`}>
            <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase tracking-wider border-b border-violet-300/12">
              <tr>
                <th className="py-3 px-4">{tr(lang, 'N° Pile', 'رقم الخزان')}</th>
                <th className="py-3 px-4">{tr(lang, 'Désignation', 'التسمية')}</th>
                <th className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'}`}>{tr(lang, 'Capacité Max', 'السعة القصوى')}</th>
                <th className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'}`}>{tr(lang, 'Stock Actuel', 'المخزون الحالي')}</th>
                <th className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'}`}>{tr(lang, 'Capacité Libre', 'السعة المتاحة')}</th>
                <th className="py-3 px-4">{tr(lang, 'Remplissage', 'نسبة الامتلاء')}</th>
                <th className="py-3 px-4">{tr(lang, 'Déposants / Répartition', 'المودِعون / التوزيع')}</th>
                <th className="py-3 px-4 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
                <th className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'}`}>{tr(lang, 'Actions', 'إجراءات')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-300/8">
              {filteredCuves.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-violet-300/65">
                    <div className="max-w-md mx-auto space-y-3">
                      <div className="w-12 h-12 mx-auto rounded-full bg-violet-500/15 border border-violet-400/25 flex items-center justify-center text-violet-300">
                        <Layers className="w-6 h-6" />
                      </div>
                      <div className="font-bold text-white text-sm">
                        {searchTerm
                          ? tr(lang, 'Aucune pile ne correspond à votre recherche.', 'لا يوجد أي خزان مطابق لبحثك.')
                          : tr(lang, 'Aucune pile / cuve de stockage enregistrée.', 'لا توجد أي خزانات أو صهاريج مسجلة.')}
                      </div>
                      <p className="text-xs text-violet-300/60">
                        {searchTerm 
                          ? tr(lang, "Vérifiez l'orthographe du numéro ou du nom de la cuve.", 'تحقق من رقم أو تسمية الخزان.')
                          : tr(lang, "L'application est vierge de toute fausse pile. Cliquez ci-dessous pour configurer vos propres piles de stockage.", 'انقر أدناه لإضافة وتهيئة خزانات التخزين الخاصة بالمعصرة.')}
                      </p>
                      {!searchTerm && canCreateCuve && (
                        <button
                          type="button"
                          onClick={() => { setShowAddModal(true); setFormError(''); }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold text-white erp-pill-cta transition active:scale-95 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>{tr(lang, 'Créer ma Première Pile', 'إضافة أول خزان')}</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredCuves.map(cuve => {
                  const isFull = cuve.capaciteRestante <= 0.001;
                  const isNearFull = cuve.tauxRemplissage >= settings.alertSeuilRemplissage;

                  return (
                    <tr key={cuve.id} className="hover:bg-violet-400/[0.06] transition">
                      <td className="py-3 px-4 font-mono font-extrabold text-white">
                        <button
                          type="button"
                          onClick={() => setSelectedCuveForHistory(cuve)}
                          className="px-2.5 py-1 rounded-full bg-violet-500/15 hover:bg-emerald-500/20 border border-violet-400/25 hover:border-emerald-400/35 text-violet-200 hover:text-emerald-200 transition cursor-pointer"
                          title={tr(lang, "Cliquer pour voir l'historique complet de cette pile", 'انقر لعرض السجل الكامل لهذا الخزان')}
                        >
                          {cuve.numero}
                        </button>
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => setSelectedCuveForHistory(cuve)}
                          className={`font-bold text-white hover:text-violet-300 ${isAr ? 'text-right' : 'text-left'} transition cursor-pointer group`}
                          title={tr(lang, "Cliquer pour ouvrir l'historique complet de cette pile", 'انقر لفتح السجل الكامل لهذا الخزان')}
                        >
                          <span>{cuve.nom}</span>
                          <span className="hidden group-hover:inline mx-1.5 text-[10px] text-emerald-300 font-normal">
                            &bull; {tr(lang, "Voir l'historique", 'عرض السجل')}
                          </span>
                        </button>
                        {cuve.notes && <div className="text-[11px] text-violet-300/60 mt-0.5">{cuve.notes}</div>}
                      </td>
                      <td className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'} font-mono tabular-nums font-semibold text-violet-200/80`} dir="ltr">
                        {formatNumberLocalized(cuve.capaciteMax, lang)} L
                      </td>
                      <td className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'} font-mono tabular-nums font-extrabold text-emerald-300`} dir="ltr">
                        {formatNumberLocalized(cuve.stockActuel, lang, 1)} L
                      </td>
                      <td className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'} font-mono tabular-nums font-bold`} dir="ltr">
                        <span className={isFull ? 'text-rose-300' : 'text-violet-200/80'}>
                          {formatNumberLocalized(cuve.capaciteRestante, lang, 1)} L
                        </span>
                      </td>
                      <td className="py-3 px-4 min-w-[120px]">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 bg-white/[0.08] rounded-full h-2 overflow-hidden">
                            <div 
                              className={`h-2 rounded-full ${
                                isFull ? 'bg-rose-500' : isNearFull ? 'bg-amber-400' : 'bg-emerald-400'
                              }`}
                              style={{ width: `${Math.min(100, cuve.tauxRemplissage)}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-[11px] font-bold text-violet-200 w-10 text-right">
                            {cuve.tauxRemplissage}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {cuve.clients.length === 0 ? (
                          <span className="text-violet-300/45 italic">{tr(lang, 'Vide (aucun client)', 'فارغ (لا يوجد حرفاء)')}</span>
                        ) : (
                          <div className="space-y-1.5 max-w-[280px]">
                            {cuve.clients.map((c, i) => {
                              const pctOfTank = cuve.stockActuel > 0 ? Math.round((c.quantite / cuve.stockActuel) * 100) : 0;
                              return (
                                <div key={i} className="flex justify-between items-center text-[11px] bg-[#151126]/80 px-2.5 py-1 rounded-lg border border-violet-300/12 gap-2 group hover:border-amber-400/30 transition">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="truncate max-w-[120px] font-medium text-violet-100" title={c.client.nomComplet}>
                                      {c.client.nomComplet}
                                    </span>
                                    <span className="text-[10px] font-bold text-amber-300/80 font-mono">
                                      ({pctOfTank}%)
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="font-mono tabular-nums font-bold text-emerald-300" dir="ltr">
                                      {formatNumberLocalized(c.quantite, lang, 1)} L
                                    </span>
                                    {onOpenPropertyTransfer && canOperateStock && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenPropertyTransfer(cuve.id, c.client.id)}
                                        className="opacity-70 group-hover:opacity-100 p-0.5 rounded text-amber-300 hover:text-amber-200 hover:bg-amber-500/20 transition cursor-pointer"
                                        title={tr(lang, `Transférer la propriété de ${c.client.nomComplet}`, `تحويل ملكية زيت ${c.client.nomComplet}`)}
                                      >
                                        <Users className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                          cuve.active ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25' : 'bg-white/[0.06] text-violet-300/60 border-violet-300/15'
                        }`}>
                          {cuve.active ? <CheckCircle className="w-3 h-3" /> : <PowerOff className="w-3 h-3" />}
                          {cuve.active ? tr(lang, 'Active', 'نشط') : tr(lang, 'Désactivée', 'معطّل')}
                        </span>
                      </td>
                      <td className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'}`}>
                        <div className={`flex items-center ${isAr ? 'justify-start' : 'justify-end'} gap-1`}>
                          <button
                            type="button"
                            onClick={() => setSelectedCuveForHistory(cuve)}
                            className="p-1.5 rounded-full hover:bg-emerald-500/15 text-emerald-300 transition cursor-pointer"
                            title={tr(lang, "Ouvrir l'historique complet de cette pile (Entrées, Sorties, Dates)", 'عرض السجل الكامل لهذا الخزان')}
                          >
                            <History className="w-4 h-4" />
                          </button>
                          {canOperateStock && (
                            <>
                              <button
                                type="button"
                                onClick={() => onOpenEntreeForCuve(cuve.id)}
                                disabled={!cuve.active || isFull}
                                className="p-1.5 rounded-full hover:bg-emerald-500/15 text-emerald-300 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                title={tr(lang, "Entrée d'huile dans cette cuve", 'إدخال زيت في هذا الخزان')}
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenTransfertForCuve(cuve.id)}
                                disabled={!cuve.active || cuve.stockActuel <= 0}
                                className="p-1.5 rounded-full hover:bg-sky-500/15 text-sky-300 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                title={tr(lang, "Transférer de l'huile physiquement depuis cette cuve", 'تحويل زيت فيزيائياً من هذا الخزان')}
                              >
                                <ArrowLeftRight className="w-4 h-4" />
                              </button>
                              {onOpenPropertyTransfer && (
                                <button
                                  type="button"
                                  onClick={() => onOpenPropertyTransfer(cuve.id)}
                                  disabled={!cuve.active || cuve.stockActuel <= 0}
                                  className="p-1.5 rounded-full hover:bg-amber-500/15 text-amber-300 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                  title={tr(lang, "Transférer la propriété de l'huile dans cette cuve", 'تحويل ملكية الزيت في هذا الخزان')}
                                >
                                  <Users className="w-4 h-4" />
                                </button>
                              )}
                            </>
                          )}
                          {canEditCuve && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleStartEdit(cuve)}
                                className="p-1.5 rounded-full hover:bg-white/[0.08] text-violet-200 cursor-pointer"
                                title={tr(lang, 'Modifier nom ou capacité', 'تعديل التسمية أو السعة')}
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                disabled={togglingCuveId === cuve.id}
                                onClick={() => void handleToggleCuveStatus(cuve.id).catch(() => {})}
                                className={`p-1.5 rounded-full cursor-pointer disabled:opacity-40 ${
                                  cuve.active ? 'hover:bg-amber-500/15 text-amber-300' : 'hover:bg-emerald-500/15 text-emerald-300'
                                }`}
                                title={cuve.active ? tr(lang, 'Désactiver la cuve', 'تعطيل الخزان') : tr(lang, 'Réactiver la cuve', 'إعادة تفعيل الخزان')}
                              >
                                {cuve.active ? <PowerOff className="w-4 h-4" /> : <Power className="w-4 h-4" />}
                              </button>
                            </>
                          )}
                          {canDeleteCuve && (
                            <button
                              type="button"
                              onClick={() => { setCuveToDelete(cuve); setDeleteError(''); }}
                              className="p-1.5 rounded-full hover:bg-rose-500/15 text-violet-300/60 hover:text-rose-300 transition cursor-pointer"
                              title={tr(lang, 'Supprimer la cuve (Contrôle strict des stocks et historiques)', 'حذف الخزان (مع التحقق من المخزون والسجل)')}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cuves Cards */}
        <div className="md:hidden divide-y divide-violet-300/10">
          {filteredCuves.length === 0 ? (
            <div className="py-10 px-4 text-center text-violet-300/65 space-y-3">
              <div className="w-11 h-11 mx-auto rounded-full bg-violet-500/15 border border-violet-400/25 flex items-center justify-center text-violet-300">
                <Layers className="w-5 h-5" />
              </div>
              <div className="font-bold text-white text-sm">
                {searchTerm
                  ? tr(lang, 'Aucune pile ne correspond à votre recherche.', 'لا يوجد أي خزان مطابق لبحثك.')
                  : tr(lang, 'Aucune pile / cuve enregistrée.', 'لا توجد أي خزانات أو صهاريج مسجلة.')}
              </div>
              {!searchTerm && canCreateCuve && (
                <button
                  type="button"
                  onClick={() => { setShowAddModal(true); setFormError(''); }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-full text-xs font-bold text-white erp-pill-cta cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{tr(lang, 'Créer ma Première Pile', 'إضافة أول خزان')}</span>
                </button>
              )}
            </div>
          ) : (
            filteredCuves.map((cuve) => {
              const isFull = cuve.capaciteRestante <= 0.001;
              const isNearFull = cuve.tauxRemplissage >= settings.alertSeuilRemplissage;

              return (
                <div key={`m-${cuve.id}`} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setSelectedCuveForHistory(cuve)}
                          className="px-2.5 py-0.5 rounded-full bg-violet-500/20 border border-violet-400/30 text-amber-300 font-mono font-extrabold text-xs cursor-pointer"
                        >
                          {cuve.numero}
                        </button>
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          cuve.active ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25' : 'bg-white/[0.06] text-violet-300/60 border-violet-300/15'
                        }`}>
                          {cuve.active ? <CheckCircle className="w-3 h-3" /> : <PowerOff className="w-3 h-3" />}
                          {cuve.active ? tr(lang, 'Active', 'نشط') : tr(lang, 'Désactivée', 'معطّل')}
                        </span>
                      </div>
                      <h4 className="font-bold text-sm text-white mt-1.5 truncate">{cuve.nom}</h4>
                      {cuve.notes && <p className="text-[11px] text-violet-300/65 mt-0.5 line-clamp-1">{cuve.notes}</p>}
                    </div>

                    <div className={`${isAr ? 'text-left' : 'text-right'} shrink-0`}>
                      <div className="font-mono tabular-nums font-extrabold text-base text-emerald-300" dir="ltr">
                        {formatNumberLocalized(cuve.stockActuel, lang, 1)} L
                      </div>
                      <div className="text-[10px] font-mono text-violet-300/65" dir="ltr">
                        / {formatNumberLocalized(cuve.capaciteMax, lang)} L
                      </div>
                    </div>
                  </div>

                  {/* Barre remplissage */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className={isFull ? 'text-rose-300 font-bold' : 'text-violet-300/75'}>
                        {tr(lang, 'Libre:', 'المتاح:')}{' '}
                        <span className="font-mono font-bold" dir="ltr">
                          {formatNumberLocalized(cuve.capaciteRestante, lang, 1)} L
                        </span>
                      </span>
                      <span className="font-mono font-bold text-white">{cuve.tauxRemplissage}%</span>
                    </div>
                    <div className="w-full bg-white/[0.08] rounded-full h-2 overflow-hidden">
                      <div
                        className={`h-2 rounded-full ${isFull ? 'bg-rose-500' : isNearFull ? 'bg-amber-400' : 'bg-emerald-400'}`}
                        style={{ width: `${Math.min(100, cuve.tauxRemplissage)}%` }}
                      />
                    </div>
                  </div>

                  {cuve.clients.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {cuve.clients.map((c, i) => {
                        const pctOfTank = cuve.stockActuel > 0 ? Math.round((c.quantite / cuve.stockActuel) * 100) : 0;
                        return (
                          <button
                            key={i}
                            type="button"
                            disabled={!canOperateStock || !onOpenPropertyTransfer}
                            onClick={() => canOperateStock && onOpenPropertyTransfer && onOpenPropertyTransfer(cuve.id, c.client.id)}
                            className="inline-flex items-center gap-1 text-[11px] bg-[#151126]/80 px-2.5 py-1 rounded-full border border-violet-300/12 text-violet-100 hover:border-amber-400/40 disabled:hover:border-violet-300/12 transition cursor-pointer disabled:cursor-default"
                          >
                            <span className="truncate max-w-[110px]">{c.client.nomComplet}</span>
                            <span className="text-[10px] font-bold text-amber-300/80 font-mono">({pctOfTank}%)</span>
                            <span className="font-mono font-bold text-emerald-300" dir="ltr">
                              {formatNumberLocalized(c.quantite, lang)} L
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Actions tactiles */}
                  <div className="pt-1 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedCuveForHistory(cuve)}
                      className="min-h-[38px] px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 text-emerald-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'Historique', 'السجل')}</span>
                    </button>
                    {canOperateStock && (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenEntreeForCuve(cuve.id)}
                          disabled={!cuve.active || isFull}
                          className="min-h-[38px] px-3 py-1.5 rounded-full bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-30 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{tr(lang, 'Entrée', 'إدخال')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenTransfertForCuve(cuve.id)}
                          disabled={!cuve.active || cuve.stockActuel <= 0}
                          className="min-h-[38px] px-3 py-1.5 rounded-full bg-sky-500/20 border border-sky-400/25 disabled:opacity-30 text-sky-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          <span>{tr(lang, 'Transfert', 'تحويل')}</span>
                        </button>
                        {onOpenPropertyTransfer && (
                          <button
                            type="button"
                            onClick={() => onOpenPropertyTransfer(cuve.id)}
                            disabled={!cuve.active || cuve.stockActuel <= 0}
                            className="min-h-[38px] px-3 py-1.5 rounded-full bg-amber-500/20 border border-amber-400/25 disabled:opacity-30 text-amber-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Users className="w-3.5 h-3.5" />
                            <span>{tr(lang, 'Propriété', 'الملكية')}</span>
                          </button>
                        )}
                      </>
                    )}
                    <div className="flex-1" />
                    {canEditCuve && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleStartEdit(cuve)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full bg-white/[0.06] border border-violet-300/15 text-violet-200 cursor-pointer"
                          aria-label={tr(lang, 'Modifier', 'تعديل')}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={togglingCuveId === cuve.id}
                          onClick={() => void handleToggleCuveStatus(cuve.id).catch(() => {})}
                          className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full bg-white/[0.06] border border-violet-300/15 cursor-pointer disabled:opacity-40 ${
                            cuve.active ? 'text-amber-300' : 'text-emerald-300'
                          }`}
                          aria-label={cuve.active ? tr(lang, 'Désactiver', 'تعطيل') : tr(lang, 'Réactiver', 'إعادة تفعيل')}
                        >
                          {cuve.active ? <PowerOff className="w-4 h-4" /> : <Power className="w-4 h-4" />}
                        </button>
                      </>
                    )}
                    {canDeleteCuve && (
                      <button
                        type="button"
                        onClick={() => { setCuveToDelete(cuve); setDeleteError(''); }}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full bg-white/[0.06] border border-violet-300/15 text-rose-300 cursor-pointer"
                        aria-label={tr(lang, 'Supprimer', 'حذف')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Modal Ajout Nouvelle Cuve */}
      {showAddModal && (
        <ModalPortal>
        <div {...addModalBackdrop} className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter" dir={isAr ? 'rtl' : 'ltr'}>
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 max-h-[92dvh] overflow-y-auto erp-sheet-enter pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6">
            <div className="sm:hidden flex justify-center pb-2 -mt-1">
              <span className="w-10 h-1 rounded-full bg-white/25" />
            </div>
            <h3 className="text-lg font-bold text-white mb-1 flex items-center gap-2">
              <Layers className="w-5 h-5 text-violet-300" />
              {tr(lang, 'Créer une Nouvelle Pile / Cuve', 'إنشاء خزان / صهريج جديد')}
            </h3>
            <p className="text-xs text-violet-300/65 mb-4">
              {tr(
                lang,
                'Chaque cuve possède un numéro unique et une capacité maximale de contrôle.',
                'يمتلك كل خزان رقماً فريداً وسعة قصوى مضبوطة للمراقبة.'
              )}
            </p>

            {formError && (
              <div className={`mb-4 p-3 bg-rose-500/15 border border-rose-400/25 ${isAr ? 'border-r-4' : 'border-l-4'} border-rose-400 rounded-xl text-xs text-rose-200`}>
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmitAdd} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Numéro Unique de Pile (ex: P-05, CUVE-10) *', 'الرقم الفريد للخزان (مثال: P-05 أو CUVE-10) *')}
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  placeholder="ex: P-05"
                  value={newNumero}
                  onChange={(e) => setNewNumero(e.target.value)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm font-mono uppercase text-white placeholder-violet-300/40 focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Désignation / Nom de la Cuve *', 'تسمية / اسم الخزان *')}
                </label>
                <input
                  type="text"
                  required
                  placeholder={tr(lang, 'ex: Cuve Inox 316L Nord', 'مثال: صهريج إينوكس 316L شمال')}
                  value={newNom}
                  onChange={(e) => setNewNom(e.target.value)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white placeholder-violet-300/40 focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Capacité Maximale Totale (Litres) *', 'السعة القصوى الإجمالية (لتر) *')}
                </label>
                <input
                  type="number"
                  required
                  dir="ltr"
                  min="50"
                  step="10"
                  value={newCapacite}
                  onChange={(e) => setNewCapacite(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm font-mono text-white placeholder-violet-300/40 focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Emplacement / Observations techniques', 'الموقع / ملاحظات فنية')}
                </label>
                <textarea
                  rows={2}
                  placeholder={tr(lang, 'ex: Rangée Nord, réservée huile vierge extra, robinet de purge bas', 'مثال: الجناح الشمالي، مخصّص للزيت البكر الممتاز...')}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer disabled:opacity-50"
                >
                  {tr(lang, 'Annuler', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 erp-pill-cta text-white rounded-full text-xs font-bold transition cursor-pointer disabled:opacity-60"
                >
                  {isSaving
                    ? tr(lang, 'Enregistrement...', 'جاري الحفظ...')
                    : tr(lang, 'Enregistrer la Cuve', 'حفظ الخزان')}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* Modal Édition Cuve */}
      {editingCuve && (
        <ModalPortal>
        <div {...editModalBackdrop} className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter" dir={isAr ? 'rtl' : 'ltr'}>
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 max-h-[92dvh] overflow-y-auto erp-sheet-enter pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6">
            <div className="sm:hidden flex justify-center pb-2 -mt-1">
              <span className="w-10 h-1 rounded-full bg-white/25" />
            </div>
            <h3 className="text-lg font-bold text-white mb-1">
              {tr(lang, 'Modifier la Pile {numero}', 'تعديل الخزان {numero}', { numero: editingCuve.numero })}
            </h3>
            <p className="text-xs text-violet-300/65 mb-4">
              {tr(
                lang,
                'Stock actuel : {stock} L. La capacité ne peut pas être inférieure au stock déjà présent.',
                'المخزون الحالي: {stock} لتر. لا يمكن أن تقل السعة عن المخزون الموجود حالياً.',
                { stock: formatNumberLocalized(editingCuve.stockActuel, lang) }
              )}
            </p>

            {formError && (
              <div className={`mb-4 p-3 bg-rose-500/15 border border-rose-400/25 ${isAr ? 'border-r-4' : 'border-l-4'} border-rose-400 rounded-xl text-xs text-rose-200`}>
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmitEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Désignation', 'التسمية')}
                </label>
                <input
                  type="text"
                  required
                  value={editNom}
                  onChange={(e) => setEditNom(e.target.value)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Capacité Maximale (Litres)', 'السعة القصوى (لتر)')}
                </label>
                <input
                  type="number"
                  required
                  dir="ltr"
                  min={editingCuve.stockActuel}
                  step="10"
                  value={editCapacite}
                  onChange={(e) => setEditCapacite(parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm font-mono text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Notes', 'ملاحظات')}
                </label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setEditingCuve(null)}
                  className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer disabled:opacity-50"
                >
                  {tr(lang, 'Annuler', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 erp-pill-cta text-white rounded-full text-xs font-bold transition cursor-pointer disabled:opacity-60"
                >
                  {isSaving
                    ? tr(lang, 'Sauvegarde...', 'جاري الحفظ...')
                    : tr(lang, 'Sauvegarder', 'حفظ التعديلات')}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* Modal Confirmation de Suppression de Cuve avec règles de sécurité strictes */}
      {cuveToDelete && (() => {
        const stock = cuveToDelete.stockActuel;
        const hasStock = stock > 0.001;
        const cuveMouvements = (mouvements || []).filter(m => m.cuveId === cuveToDelete.id);
        const hasHistory = cuveMouvements.length > 0;
        const canPermanentlyDelete = !hasStock && !hasHistory;

        const handleConfirmDelete = async () => {
          if (!canPermanentlyDelete || !onDeleteCuve || isDeleting) return;
          setIsDeleting(true);
          setDeleteError('');
          try {
            await onDeleteCuve(cuveToDelete.id);
            setCuveToDelete(null);
          } catch (err: any) {
            setDeleteError(err?.message || tr(lang, "Erreur lors de la suppression de la cuve.", 'حدث خطأ أثناء حذف الخزان.'));
          } finally {
            setIsDeleting(false);
          }
        };

        return (
          <ModalPortal>
          <div {...deleteModalBackdrop} className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 max-h-[92dvh] overflow-y-auto erp-sheet-enter pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6">
              <div className="sm:hidden flex justify-center pb-2 -mt-1">
                <span className="w-10 h-1 rounded-full bg-white/25" />
              </div>
              <div className="flex justify-between items-start pb-3 border-b border-violet-300/12">
                <div className="flex items-center gap-2.5">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center border ${canPermanentlyDelete ? 'bg-rose-500/15 border-rose-400/25 text-rose-300' : 'bg-amber-500/15 border-amber-400/25 text-amber-300'}`}>
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-white">
                      {tr(lang, 'Suppression de Pile / Cuve', 'حذف خزان / صهريج')}
                    </h3>
                    <p className="text-xs text-violet-300/65 font-mono">
                      {cuveToDelete.numero} &bull; {cuveToDelete.nom}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setCuveToDelete(null)}
                  className="text-violet-300/70 hover:text-white p-1 rounded-full hover:bg-white/[0.08] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {deleteError && (
                <div className={`mt-3 p-3 bg-rose-500/15 border border-rose-400/25 ${isAr ? 'border-r-4' : 'border-l-4'} border-rose-400 rounded-xl text-xs text-rose-200 flex items-start gap-2`}>
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{deleteError}</span>
                </div>
              )}

              {/* Cas 1 : La cuve contient du stock */}
              {hasStock && (
                <div className="mt-4 space-y-3">
                  <div className="p-3.5 bg-rose-500/[0.09] border border-rose-400/25 rounded-2xl text-xs text-rose-100 space-y-1.5">
                    <div className="font-bold flex items-center gap-1.5 text-rose-300">
                      <AlertTriangle className="w-4 h-4 text-rose-400" />
                      {tr(lang, 'Suppression impossible : Cuve non vide', 'لا يمكن الحذف: الخزان غير فارغ')}
                    </div>
                    <p>
                      {tr(
                        lang,
                        "La cuve {numero} contient actuellement {stock} L d'huile d'olive.",
                        'يحتوي الخزان {numero} حالياً على {stock} لتر من زيت الزيتون.',
                        { numero: cuveToDelete.numero, stock: formatNumberLocalized(stock, lang) }
                      )}
                    </p>
                    <p className="text-rose-200/80 text-[11px]">
                      {tr(
                        lang,
                        "Pour protéger le capital et les stocks de l'huilerie, vous devez d'abord transférer ou sortir l'huile avant de pouvoir supprimer cette cuve.",
                        'لحماية الأمانات ومخزون المعصرة، يجب تحويل أو إخراج الزيت أولاً قبل حذف هذا الخزان.'
                      )}
                    </p>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setCuveToDelete(null)}
                      className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer"
                    >
                      {tr(lang, 'Fermer', 'إغلاق')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cid = cuveToDelete.id;
                        setCuveToDelete(null);
                        onOpenTransfertForCuve(cid);
                      }}
                      className="px-4 py-2 bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/25 text-sky-200 rounded-full text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>{tr(lang, "Transférer l'huile", 'تحويل الزيت')}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Cas 2 : La cuve est vide mais possède un historique comptable */}
              {!hasStock && hasHistory && (
                <div className="mt-4 space-y-3">
                  <div className="p-3.5 bg-amber-500/[0.09] border border-amber-400/25 rounded-2xl text-xs text-amber-100 space-y-2">
                    <div className="font-bold flex items-center gap-1.5 text-amber-300">
                      <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
                      {tr(lang, 'Suppression permanente interdite : Traçabilité historique', 'الحذف النهائي ممنوع: التتبع التاريخي')}
                    </div>
                    <p>
                      {tr(
                        lang,
                        "La cuve {numero} est actuellement vide de stock, mais elle est référencée dans {count} bon(s) officiel(s) de l'historique comptable.",
                        'الخزان {numero} فارغ حالياً، لكنه مسجّل في {count} وصل رسمي في السجل المحاسبي.',
                        { numero: cuveToDelete.numero, count: cuveMouvements.length }
                      )}
                    </p>
                    <p className="text-[11px] text-amber-200/85 bg-amber-500/10 p-2.5 rounded-xl border border-amber-400/20">
                      {tr(
                        lang,
                        'Règle de sécurité : Pour préserver la conformité légale des registres, les cuves ayant des transactions historiques ne peuvent pas être détruites. Vous pouvez la désactiver à la place pour empêcher de nouveaux dépôts.',
                        'قاعدة أمان: للحفاظ على المطابقة القانونية للسجلات، لا يمكن حذف الخزانات المرتبطة بعمليات سابقة. يمكنك تعطيله لمنع إيداعات جديدة.'
                      )}
                    </p>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setCuveToDelete(null)}
                      className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer"
                    >
                      {tr(lang, 'Annuler', 'إلغاء')}
                    </button>
                    <button
                      type="button"
                      disabled={togglingCuveId === cuveToDelete.id}
                      onClick={() => {
                        const cid = cuveToDelete.id;
                        void handleToggleCuveStatus(cid)
                          .then(() => setCuveToDelete(null))
                          .catch(() => {});
                      }}
                      className={`px-4 py-2 rounded-full text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                        cuveToDelete.active ? 'bg-amber-500/90 hover:bg-amber-400 text-slate-950' : 'bg-emerald-600/90 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {cuveToDelete.active ? <PowerOff className="w-3.5 h-3.5" /> : <Power className="w-3.5 h-3.5" />}
                      <span>
                        {cuveToDelete.active
                          ? tr(lang, 'Désactiver la cuve à la place', 'تعطيل الخزان بدلاً من الحذف')
                          : tr(lang, 'Réactiver la cuve', 'إعادة تفعيل الخزان')}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Cas 3 : Cuve vide et sans aucun historique (Suppression autorisée) */}
              {canPermanentlyDelete && (
                <div className="mt-4 space-y-3">
                  <div className="p-3.5 bg-[#151126]/80 border border-violet-300/12 rounded-2xl text-xs text-violet-200/80 space-y-1.5">
                    <p className="font-semibold text-white">
                      {tr(lang, 'Confirmation de suppression définitive :', 'تأكيد الحذف النهائي:')}
                    </p>
                    <p>
                      {tr(
                        lang,
                        'Êtes-vous certain de vouloir supprimer définitivement la cuve {numero} - {nom} ?',
                        'هل أنت متأكد من رغبتك في حذف الخزان {numero} - {nom} نهائياً؟',
                        { numero: cuveToDelete.numero, nom: cuveToDelete.nom }
                      )}
                    </p>
                    <p className="text-violet-300/65 text-[11px]">
                      {tr(
                        lang,
                        "Capacité : {cap} L • Stock actuel : 0 L. Cette cuve ne contient aucun historique et sera définitivement retirée de l'application et de la base de données.",
                        'السعة: {cap} لتر • المخزون الحالي: 0 لتر. لا يحتوي هذا الخزان على أي سجل وسيتم حذفه نهائياً.',
                        { cap: formatNumberLocalized(cuveToDelete.capaciteMax, lang) }
                      )}
                    </p>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setCuveToDelete(null)}
                      className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer"
                    >
                      {tr(lang, 'Annuler', 'إلغاء')}
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                      className="px-4 py-2 bg-rose-600/90 hover:bg-rose-500 text-white rounded-full text-xs font-bold transition flex items-center gap-1.5 cursor-pointer active:scale-95"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {isDeleting
                          ? tr(lang, 'Suppression...', 'جاري الحذف...')
                          : tr(lang, 'Confirmer la suppression', 'تأكيد الحذف')}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
          </ModalPortal>
        );
      })()}

      {/* Modal Historique Individuel Officiel de la Pile Inox */}
      {selectedCuveForHistory && (() => {
        const cuve = selectedCuveForHistory;
        const pileMouvements = mouvements
          .filter(m => m.cuveId === cuve.id)
          .sort((a, b) => new Date(b.dateMouvement).getTime() - new Date(a.dateMouvement).getTime());

        // Calculs stricts des totaux physiques de cette pile
        let totalEntrees = 0;
        let totalSorties = 0;

        pileMouvements.forEach(m => {
          if (m.estAnnule) return;
          const isPropAcquisition =
            m.typeMouvement === 'TRANSFERT_PROPRIETE' &&
            Boolean(m.destClientId && m.clientId === m.destClientId);
          const isInterTankPropTransfer =
            m.typeMouvement === 'TRANSFERT_PROPRIETE' &&
            Boolean(m.sourceCuveId && m.destCuveId && m.sourceCuveId !== m.destCuveId);

          if (
            m.typeMouvement === 'ENTREE' ||
            m.typeMouvement === 'TRANSFERT_ENTREE' ||
            (isInterTankPropTransfer && isPropAcquisition)
          ) {
            totalEntrees += m.quantite;
          } else if (
            m.typeMouvement === 'SORTIE' ||
            m.typeMouvement === 'TRANSFERT_SORTIE' ||
            (isInterTankPropTransfer && !isPropAcquisition)
          ) {
            totalSorties += m.quantite;
          }
        });

        const soldeActuel = Math.max(0, Math.round((totalEntrees - totalSorties) * 100) / 100);

        return (
          <ModalPortal>
          <div {...historyModalBackdrop} className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter" dir={isAr ? 'rtl' : 'ltr'}>
            <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-4xl w-full p-4 sm:p-6 max-h-[92dvh] flex flex-col erp-sheet-enter pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6">
              <div className="sm:hidden flex justify-center pb-2 -mt-1">
                <span className="w-10 h-1 rounded-full bg-white/25" />
              </div>
              
              {/* Entête Modal */}
              <div className="flex justify-between items-start pb-4 border-b border-violet-300/12">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center text-emerald-300 shrink-0">
                    <History className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-violet-500/20 border border-violet-400/25 text-amber-300 font-mono font-extrabold text-xs">
                        {cuve.numero}
                      </span>
                      <h3 className="text-lg font-extrabold text-white">
                        {cuve.nom}
                      </h3>
                      <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                        cuve.active ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25' : 'bg-white/[0.06] text-violet-300/60 border-violet-300/15'
                      }`}>
                        {cuve.active ? tr(lang, 'Active', 'نشط') : tr(lang, 'Désactivée', 'معطّل')}
                      </span>
                    </div>
                    <p className="text-xs text-violet-300/65 mt-0.5">
                      {tr(
                        lang,
                        'Historique chronologique et traçabilité des opérations de cette pile',
                        'السجل الزمني وتتبّع جميع العمليات الخاصة بهذا الخزان'
                      )}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedCuveForHistory(null)}
                  className="p-1.5 rounded-full text-violet-300/70 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
                  title={tr(lang, 'Fermer', 'إغلاق')}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Statistiques clés de la pile */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 my-4">
                <div className="bg-[#151126]/80 p-3 rounded-2xl border border-violet-300/12">
                  <span className="text-[10px] font-bold text-violet-300/65 uppercase tracking-wider block">
                    {tr(lang, 'Capacité Max', 'السعة القصوى')}
                  </span>
                  <div className="font-mono tabular-nums font-extrabold text-white text-lg mt-0.5" dir="ltr">
                    {formatNumberLocalized(cuve.capaciteMax, lang)} L
                  </div>
                </div>

                <div className="bg-emerald-500/[0.08] p-3 rounded-2xl border border-emerald-400/25">
                  <span className="text-[10px] font-bold text-emerald-300/80 uppercase tracking-wider block">
                    {tr(lang, 'Total Entrées', 'إجمالي الإيداعات')}
                  </span>
                  <div className="font-mono tabular-nums font-extrabold text-emerald-300 text-lg mt-0.5" dir="ltr">
                    +{formatNumberLocalized(totalEntrees, lang, 1)} L
                  </div>
                </div>

                <div className="bg-amber-500/[0.08] p-3 rounded-2xl border border-amber-400/25">
                  <span className="text-[10px] font-bold text-amber-300/80 uppercase tracking-wider block">
                    {tr(lang, 'Total Sorties', 'إجمالي السحوبات')}
                  </span>
                  <div className="font-mono tabular-nums font-extrabold text-amber-300 text-lg mt-0.5" dir="ltr">
                    -{formatNumberLocalized(totalSorties, lang, 1)} L
                  </div>
                </div>

                <div className="bg-violet-500/[0.12] p-3 rounded-2xl border border-violet-400/25">
                  <span className="text-[10px] font-bold text-amber-300 uppercase tracking-wider block">
                    {tr(lang, 'Stock Net Actuel', 'المخزون الصافي الحالي')}
                  </span>
                  <div className="font-mono tabular-nums font-extrabold text-white text-lg mt-0.5" dir="ltr">
                    {formatNumberLocalized(soldeActuel, lang, 1)} L
                  </div>
                  <div className="text-[10px] text-violet-300/65 mt-0.5">
                    {tr(lang, 'Remplissage :', 'الامتلاء:')} {cuve.capaciteMax > 0 ? Math.round((soldeActuel / cuve.capaciteMax) * 1000) / 10 : 0}%
                  </div>
                </div>
              </div>

              {/* Tableau chronologique des mouvements */}
              <div className="flex-1 min-h-0 overflow-y-auto border border-violet-300/12 rounded-2xl bg-[#151126]/60">
                {pileMouvements.length === 0 ? (
                  <div className="py-12 text-center text-violet-300/60 italic">
                    <History className="w-8 h-8 mx-auto text-violet-300/40 mb-2" />
                    <p className="font-semibold text-white">
                      {tr(lang, 'Aucun mouvement pour cette cuve.', 'لا توجد حركات مسجلة لهذا الخزان.')}
                    </p>
                    <p className="text-xs text-violet-300/55 mt-1">
                      {tr(
                        lang,
                        "Les réceptions et sorties d'huile enregistrées pour la pile {numero} apparaîtront automatiquement ici.",
                        'ستظهر عمليات الإيداع والسحب المسجلة للخزان {numero} هنا تلقائياً.',
                        { numero: cuve.numero }
                      )}
                    </p>
                  </div>
                ) : (
                  <>
                  <table className={`hidden md:table w-full ${isAr ? 'text-right' : 'text-left'} text-xs`}>
                    <thead className="bg-[#251f3f]/95 text-violet-200/80 font-bold uppercase tracking-wider sticky top-0 border-b border-violet-300/12">
                      <tr>
                        <th className="py-2.5 px-3">{tr(lang, 'Date & Heure', 'التاريخ والوقت')}</th>
                        <th className="py-2.5 px-3">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                        <th className="py-2.5 px-3">{tr(lang, 'Type', 'النوع')}</th>
                        <th className="py-2.5 px-3">{tr(lang, 'Client / Déposant', 'الحريف / المودِع')}</th>
                        <th className={`py-2.5 px-3 ${isAr ? 'text-left' : 'text-right'}`}>{tr(lang, 'Quantité (L)', 'الكمية (لتر)')}</th>
                        <th className="py-2.5 px-3">{tr(lang, 'Acidité', 'الحموضة')}</th>
                        <th className="py-2.5 px-3">{tr(lang, 'Observations / Motif', 'الملاحظات / السبب')}</th>
                        <th className="py-2.5 px-3">{tr(lang, 'Opérateur', 'المشغّل')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-violet-300/8">
                      {pileMouvements.map(m => {
                        const isPropTransfer = m.typeMouvement === 'TRANSFERT_PROPRIETE';
                        const isPropAcquisition = isPropTransfer && Boolean(m.destClientId && m.clientId === m.destClientId);
                        const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition;
                        const isTransfert = m.typeMouvement.startsWith('TRANSFERT');
                        const client = clients.find(c => c.id === m.clientId);
                        
                        const textSearch = `${m.observations || ''} ${m.motif || ''}`;
                        const aciditeMatch = textSearch.match(/(\d+[.,]?\d*)\s*(?:°|%|deg|acid)/i);
                        const aciditeValue =
                          m.acidite != null && !Number.isNaN(Number(m.acidite))
                            ? `${Number(m.acidite)}°`
                            : aciditeMatch
                            ? `${aciditeMatch[1]}°`
                            : '-';

                        return (
                          <tr key={m.id} className={`hover:bg-violet-400/[0.06] transition ${m.estAnnule ? 'bg-rose-500/[0.06] text-violet-300/45 line-through' : 'text-violet-100/90'}`}>
                            <td className="py-2.5 px-3 whitespace-nowrap font-medium text-violet-200/80">
                              <div>{formatDateLocalized(m.dateMouvement, lang)}</div>
                              <div className="text-[10px] text-violet-300/55">
                                {new Date(m.dateMouvement).toLocaleTimeString(getNumberLocaleForLang(lang), { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-white">
                              {m.numeroBon}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${
                                isEntree 
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/25' 
                                  : isTransfert 
                                  ? 'bg-sky-500/15 text-sky-300 border-sky-400/25' 
                                  : 'bg-amber-500/15 text-amber-300 border-amber-400/25'
                              }`}>
                                {isEntree ? <ArrowDownRight className="w-3 h-3 text-emerald-300" /> : <ArrowUpRight className="w-3 h-3 text-amber-300" />}
                                {formatMovementTypeLabel(m.typeMouvement, lang)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-white">
                              <div>{client ? client.nomComplet : (m.clientId || tr(lang, 'Client non spécifié', 'حريف غير محدّد'))}</div>
                              {isPropTransfer && m.sourceClientNom && m.destClientNom && (
                                <div className="text-[10px] font-normal text-amber-200/80">
                                  {m.sourceClientNom} &rarr; {m.destClientNom}
                                </div>
                              )}
                            </td>
                            <td className={`py-2.5 px-3 ${isAr ? 'text-left' : 'text-right'} font-mono tabular-nums font-extrabold text-sm`} dir="ltr">
                              <span className={isEntree ? 'text-emerald-300' : 'text-amber-300'}>
                                {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang, 1)} L
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-violet-200/80">
                              {aciditeValue}
                            </td>
                            <td className="py-2.5 px-3 text-violet-200/70 max-w-[200px] truncate" title={m.observations || m.motif}>
                              {m.observations || m.motif || '-'}
                            </td>
                            <td className="py-2.5 px-3 text-violet-300/60 text-[11px]">
                              {m.utilisateur}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  {/* Mobile Pile Movements Cards */}
                  <div className="md:hidden divide-y divide-violet-300/10">
                    {pileMouvements.map(m => {
                      const isPropAcquisition =
                        m.typeMouvement === 'TRANSFERT_PROPRIETE' &&
                        Boolean(m.destClientId && m.clientId === m.destClientId);
                      const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition;
                      const client = clients.find(c => c.id === m.clientId);
                      return (
                        <div key={`pm-${m.id}`} className={`p-3.5 space-y-1 text-xs ${m.estAnnule ? 'bg-rose-500/[0.06] line-through text-violet-300/45' : ''}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-white">{m.numeroBon}</span>
                            <span className={`font-mono font-extrabold text-sm tabular-nums ${isEntree ? 'text-emerald-300' : 'text-amber-300'}`} dir="ltr">
                              {isEntree ? '+' : '-'}{formatNumberLocalized(m.quantite, lang, 1)} L
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold text-violet-100 truncate">
                              {client ? client.nomComplet : (m.clientId || tr(lang, 'Client non spécifié', 'حريف غير محدّد'))}
                            </span>
                            <span className="font-mono text-violet-300/60 shrink-0">
                              {formatDateLocalized(m.dateMouvement, lang)}
                            </span>
                          </div>
                          {m.typeMouvement === 'TRANSFERT_PROPRIETE' && m.sourceClientNom && m.destClientNom && (
                            <p className="text-[11px] text-amber-200/80 truncate">{m.sourceClientNom} &rarr; {m.destClientNom}</p>
                          )}
                          {(m.observations || m.motif) && (
                            <p className="text-[11px] text-violet-300/70 truncate">{m.observations || m.motif}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  </>
                )}
              </div>

              {/* Pied du modal */}
              <div className="pt-4 border-t border-violet-300/12 flex justify-between items-center text-xs">
                <span className="text-violet-300/65 font-medium">
                  {tr(
                    lang,
                    '{count} mouvement(s) affiché(s) chronologiquement',
                    '{count} حركة معروضة حسب التسلسل الزمني',
                    { count: pileMouvements.length }
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCuveForHistory(null)}
                  className="px-4 py-2 bg-white/[0.08] hover:bg-white/[0.15] border border-violet-300/20 text-white rounded-full font-bold transition cursor-pointer"
                >
                  {tr(lang, "Fermer l'Historique", 'إغلاق السجل')}
                </button>
              </div>

            </div>
          </div>
          </ModalPortal>
        );
      })()}

    </div>
  );
};
