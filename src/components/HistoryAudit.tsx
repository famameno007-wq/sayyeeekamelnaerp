import React, { useState, useEffect } from 'react';
import {
  History,
  Search,
  Filter,
  Download,
  Printer,
  RotateCcw,
  ShieldAlert,
  CheckCircle,
  XCircle,
  Eye,
  AlertTriangle,
  Clock,
  Share2,
  X,
  Edit3,
  Loader2,
  Trash2,
} from 'lucide-react';
import { Movement, Client, Cuve, AuditLog, UserSession, AppSettings } from '../types';
import { exporterHistoriqueMouvementsExcel } from '../services/excelExport';
import { fetchModificationHistory } from '../lib/supabase';
import { ReceiptModificationHistory } from '../types/production';
import {
  Language,
  tr,
  isRtlLang,
  formatDateLocalized,
  formatDateTimeLocalized,
  formatNumberLocalized,
  getNumberLocaleForLang,
  formatMovementTypeLabel,
} from '../lib/i18n';
import { getLocalTodayIsoDate } from '../lib/dateUtils';
import { formatAuditDetailsText } from '../lib/sanitize';
import { useBackdropClose } from '../lib/useBackdropClose';
import { ModalPortal } from './Common/ModalPortal';

export interface ModifyStockReceptionPayload {
  operationId: string;
  tankId: string;
  partyId: string;
  quantity: number;
  operationDate: string;
  notes?: string;
  reason: string;
}

interface HistoryAuditProps {
  mouvements: Movement[];
  clients: Client[];
  cuves: Cuve[];
  auditLogs: AuditLog[];
  currentUser: UserSession;
  canEditEntree?: boolean;
  canDeleteMouvement?: boolean;
  onAnnulerMouvement: (mouvementId: string, motif: string, utilisateur: string) => Promise<any> | void;
  onSupprimerMouvement?: (mouvementId: string, utilisateur: string) => Promise<any> | void;
  onModifierEntree?: (payload: ModifyStockReceptionPayload) => Promise<void>;
  onPrintBon: (mouv: Movement) => void;
  settings: AppSettings;
  lang?: Language;
}

export const HistoryAudit: React.FC<HistoryAuditProps> = ({
  mouvements,
  clients,
  cuves,
  auditLogs,
  currentUser,
  canEditEntree = false,
  canDeleteMouvement = true,
  onAnnulerMouvement,
  onSupprimerMouvement,
  onModifierEntree,
  onPrintBon,
  settings,
  lang = 'fr',
}) => {
  const isAr = isRtlLang(lang);
  const [activeSubTab, setActiveSubTab] = useState<'mouvements' | 'audit'>('mouvements');

  // Filtres
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<string>('ALL');
  const [filterCuveId, setFilterCuveId] = useState<string>('ALL');
  const [filterClientId, setFilterClientId] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [dateDebut, setDateDebut] = useState('');
  const [dateFin, setDateFin] = useState('');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  const activeFilterCount =
    (filterType !== 'ALL' ? 1 : 0) +
    (filterCuveId !== 'ALL' ? 1 : 0) +
    (filterClientId !== 'ALL' ? 1 : 0) +
    (filterStatus !== 'ALL' ? 1 : 0) +
    (dateDebut ? 1 : 0);

  // Annulation Modal
  const [mouvementToCancel, setMouvementToCancel] = useState<Movement | null>(null);
  const [cancelMotif, setCancelMotif] = useState('');
  const [cancelError, setCancelError] = useState('');
  const [isCancelling, setIsCancelling] = useState(false);

  // Suppression définitive Modal
  const [mouvementToDelete, setMouvementToDelete] = useState<Movement | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  // Modification BON-REC Modal
  const [mouvementToEdit, setMouvementToEdit] = useState<Movement | null>(null);
  const [editTankId, setEditTankId] = useState('');
  const [editPartyId, setEditPartyId] = useState('');
  const [editQuantity, setEditQuantity] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editHistory, setEditHistory] = useState<ReceiptModificationHistory[]>([]);
  const [loadingEditHistory, setLoadingEditHistory] = useState(false);

  // Détail Modal
  const [mouvementDetail, setMouvementDetail] = useState<Movement | null>(null);
  const [detailHistory, setDetailHistory] = useState<ReceiptModificationHistory[]>([]);

  const editBackdrop = useBackdropClose(() => setMouvementToEdit(null), isSavingEdit);
  const cancelBackdrop = useBackdropClose(() => setMouvementToCancel(null), isCancelling);
  const deleteBackdrop = useBackdropClose(() => setMouvementToDelete(null), isDeleting);
  const detailBackdrop = useBackdropClose(() => setMouvementDetail(null));

  useEffect(() => {
    if (!mouvementDetail || mouvementDetail.typeMouvement !== 'ENTREE') {
      setDetailHistory([]);
      return;
    }
    const opId = mouvementDetail.mouvementOrigineId || mouvementDetail.id;
    fetchModificationHistory('BON-REC', opId)
      .then(setDetailHistory)
      .catch(() => setDetailHistory([]));
  }, [mouvementDetail]);

  const openEditEntreeModal = (m: Movement) => {
    setMouvementToEdit(m);
    setEditTankId(m.cuveId);
    setEditPartyId(m.clientId);
    setEditQuantity(String(m.quantite));
    setEditDate(m.dateMouvement ? m.dateMouvement.slice(0, 10) : getLocalTodayIsoDate());
    setEditNotes(m.observations || m.motif || '');
    setEditReason('');
    setEditError('');
    setEditHistory([]);
    setLoadingEditHistory(true);
    const opId = m.mouvementOrigineId || m.id;
    fetchModificationHistory('BON-REC', opId)
      .then(setEditHistory)
      .catch(() => setEditHistory([]))
      .finally(() => setLoadingEditHistory(false));
  };

  const handleSaveEditEntree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mouvementToEdit || !onModifierEntree) return;
    setEditError('');

    const qty = Number(editQuantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      setEditError(tr(lang, 'La quantité doit être strictement supérieure à 0.', 'يجب أن تكون الكمية أكبر من 0.'));
      return;
    }
    if (editReason.trim().length < 4) {
      setEditError(tr(lang, 'Le motif de modification est obligatoire (minimum 4 caractères).', 'سبب التعديل إجباري (4 أحرف على الأقل).'));
      return;
    }

    const opId = mouvementToEdit.mouvementOrigineId;
    if (!opId) {
      setEditError(tr(lang, "Identifiant d'opération parente introuvable pour ce bon BON-REC.", 'معرّف العملية الأصلية غير موجود لهذا الوصل.'));
      return;
    }

    setIsSavingEdit(true);
    try {
      const isoDate = editDate.includes('T') ? editDate : `${editDate}T12:00:00.000Z`;
      await onModifierEntree({
        operationId: opId,
        tankId: editTankId,
        partyId: editPartyId,
        quantity: qty,
        operationDate: isoDate,
        notes: editNotes.trim() || undefined,
        reason: editReason.trim(),
      });
      setMouvementToEdit(null);
    } catch (err: any) {
      setEditError(err?.message || tr(lang, 'Erreur lors de la modification du bon BON-REC.', 'خطأ أثناء تعديل الوصل.'));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const normalize = (str: string) => {
    return (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  };

  const getMovementAcidite = (m: Movement) => {
    if ((m as any).acidite) return `${(m as any).acidite}°`;
    const combined = `${m.observations || ''} ${m.motif || ''}`;
    const match = combined.match(
      /(?:acidit[eé]|acidity|acid|degre|degré)\s*[:=]?\s*([0-9]+[.,]?[0-9]*)\s*°?/i
    );
    if (match) return `${match[1]}°`;
    return '—';
  };

  const cleanSearch = normalize(searchTerm);
  const searchWords = cleanSearch.split(/\s+/).filter(Boolean);

  const filteredMouvements = mouvements.filter((m) => {
    const client = clients.find((c) => c.id === m.clientId);
    const sourceClient = m.sourceClientId ? clients.find((c) => c.id === m.sourceClientId) : undefined;
    const destClient = m.destClientId ? clients.find((c) => c.id === m.destClientId) : undefined;
    const cuve = cuves.find((c) => c.id === m.cuveId);
    const sourceCuve = m.sourceCuveId ? cuves.find((c) => c.id === m.sourceCuveId) : undefined;
    const destCuve = m.destCuveId ? cuves.find((c) => c.id === m.destCuveId) : undefined;

    if (searchWords.length > 0) {
      const clientNom = client ? normalize(client.nomComplet) : '';
      const clientCode = client ? normalize(client.codeClient) : '';
      const clientTel = client?.telephone ? normalize(client.telephone) : '';
      const sourceNom = normalize(m.sourceClientNom || sourceClient?.nomComplet || '');
      const destNom = normalize(m.destClientNom || destClient?.nomComplet || '');
      const cuveNom = cuve ? normalize(cuve.nom) : '';
      const cuveNum = cuve ? normalize(cuve.numero) : '';
      const sourceCuveNom = normalize(m.sourceCuveNom || sourceCuve?.nom || '');
      const destCuveNom = normalize(m.destCuveNom || destCuve?.nom || '');
      const bon = normalize(m.numeroBon);
      const motif = normalize(m.motif || '');
      const obs = normalize(m.observations || '');
      const user = normalize(m.utilisateur || '');

      const matchesClient = searchWords.every(
        (word) =>
          clientNom.includes(word) ||
          clientCode.includes(word) ||
          clientTel.includes(word) ||
          sourceNom.includes(word) ||
          destNom.includes(word)
      );

      const matchesGeneral = searchWords.every(
        (word) =>
          bon.includes(word) ||
          cuveNom.includes(word) ||
          cuveNum.includes(word) ||
          sourceCuveNom.includes(word) ||
          destCuveNom.includes(word) ||
          motif.includes(word) ||
          obs.includes(word) ||
          user.includes(word)
      );

      if (!matchesClient && !matchesGeneral) return false;
    }

    if (filterType !== 'ALL' && m.typeMouvement !== filterType) return false;
    if (
      filterCuveId !== 'ALL' &&
      m.cuveId !== filterCuveId &&
      m.sourceCuveId !== filterCuveId &&
      m.destCuveId !== filterCuveId
    ) {
      return false;
    }
    if (
      filterClientId !== 'ALL' &&
      m.clientId !== filterClientId &&
      m.sourceClientId !== filterClientId &&
      m.destClientId !== filterClientId
    ) {
      return false;
    }
    if (filterStatus === 'VALIDE' && m.estAnnule) return false;
    if (filterStatus === 'ANNULE' && !m.estAnnule) return false;
    if (dateDebut && m.dateMouvement.slice(0, 10) < dateDebut) return false;
    if (dateFin && m.dateMouvement.slice(0, 10) > dateFin) return false;

    return true;
  });

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mouvementToCancel) return;
    setCancelError('');
    setIsCancelling(true);

    try {
      await onAnnulerMouvement(mouvementToCancel.id, cancelMotif, currentUser.nomAffiche);
      setMouvementToCancel(null);
      setCancelMotif('');
    } catch (err: any) {
      setCancelError(err?.message || tr(lang, "Erreur lors de l'annulation", 'خطأ أثناء الإلغاء'));
    } finally {
      setIsCancelling(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!mouvementToDelete || !onSupprimerMouvement) return;
    setDeleteError('');
    setIsDeleting(true);

    try {
      await onSupprimerMouvement(mouvementToDelete.id, currentUser.nomAffiche);
      setMouvementToDelete(null);
    } catch (err: any) {
      setDeleteError(err?.message || tr(lang, 'Erreur lors de la suppression du bon', 'خطأ أثناء حذف الوصل'));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6" dir={isAr ? 'rtl' : 'ltr'}>
      {/* Sélecteur de sous-onglets */}
      <div className="flex border-b border-violet-300/12 gap-4 overflow-x-auto scrollbar-none flex-nowrap">
        <button
          onClick={() => setActiveSubTab('mouvements')}
          className={`shrink-0 pb-3 text-sm font-bold flex items-center gap-2 border-b-2 transition cursor-pointer ${
            activeSubTab === 'mouvements'
              ? 'border-violet-400 text-white'
              : 'border-transparent text-violet-300/60 hover:text-violet-100'
          }`}
        >
          <History className="w-4 h-4 text-violet-300" />
          <span>{tr(lang, 'Registre des Mouvements ({count})', 'سجل الحركات ({count})', { count: filteredMouvements.length })}</span>
        </button>

        <button
          onClick={() => setActiveSubTab('audit')}
          className={`shrink-0 pb-3 text-sm font-bold flex items-center gap-2 border-b-2 transition cursor-pointer ${
            activeSubTab === 'audit'
              ? 'border-violet-400 text-white'
              : 'border-transparent text-violet-300/60 hover:text-violet-100'
          }`}
        >
          <Clock className="w-4 h-4 text-violet-300" />
          <span>{tr(lang, "Journal d'Audit Système ({count})", 'سجل المراجعة للنظام ({count})', { count: auditLogs.length })}</span>
        </button>
      </div>

      {activeSubTab === 'mouvements' && (
        <>
          {/* Panneau de filtres avancés */}
          <div className="erp-glass-card p-3.5 sm:p-4 rounded-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex-1 min-w-0 w-full sm:min-w-[260px] relative">
                <Search className={`w-4 h-4 text-violet-300/50 absolute ${isAr ? 'right-3.5' : 'left-3.5'} top-3 pointer-events-none`} />
                <input
                  type="text"
                  placeholder={tr(lang, 'Rechercher par client, bon, cuve, motif...', 'ابحث باسم الحريف أو رقم الوصل أو الخزان...')}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-10 pr-10 py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white placeholder-violet-300/40 focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:outline-none"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className={`absolute ${isAr ? 'left-2.5' : 'right-2.5'} top-2.5 p-1 rounded-full text-violet-300/50 hover:text-white hover:bg-white/[0.08] transition cursor-pointer`}
                    title={tr(lang, 'Effacer la recherche (X)', 'مسح البحث')}
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setShowMobileFilters((v) => !v)}
                  className={`md:hidden flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold border transition cursor-pointer ${
                    showMobileFilters || activeFilterCount > 0
                      ? 'bg-violet-500/25 border-violet-400/40 text-white'
                      : 'bg-white/[0.06] border-violet-300/18 text-violet-100'
                  }`}
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Filtres', 'تصفية')}</span>
                  {activeFilterCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black leading-none">
                      {activeFilterCount}
                    </span>
                  )}
                </button>

                <button
                  onClick={() => exporterHistoriqueMouvementsExcel(filteredMouvements, clients, cuves, lang)}
                  className="flex-1 sm:flex-initial min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer transition"
                >
                  <Download className="w-4 h-4 text-violet-300" />
                  <span>{tr(lang, 'Exporter (.xlsx)', 'تصدير (.xlsx)')}</span>
                </button>
              </div>
            </div>

            {searchTerm && (
              <div className="flex items-center justify-between bg-emerald-500/15 border border-emerald-400/25 px-3 py-1.5 rounded-xl text-xs text-emerald-200">
                <div className="flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                  <span>
                    {tr(
                      lang,
                      'Historique filtré pour "{query}" : {count} mouvement(s) trouvés.',
                      'السجل مصفّى حسب "{query}" : {count} حركة مطابقة.',
                      { query: searchTerm, count: filteredMouvements.length }
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="inline-flex items-center gap-1 text-xs font-bold text-emerald-200 hover:text-white underline mx-2 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Effacer', 'مسح')}</span>
                </button>
              </div>
            )}

            <div className={`${showMobileFilters ? 'grid' : 'hidden md:grid'} grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 pt-3 border-t border-violet-300/10 text-xs`}>
              <div>
                <label className="block text-violet-200/70 font-bold mb-1">
                  {tr(lang, "Type d'opération", 'نوع العملية')}
                </label>
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                >
                  <option value="ALL">{tr(lang, 'Tous les types', 'جميع الأنواع')}</option>
                  <option value="ENTREE">{tr(lang, 'Entrées (Réceptions)', 'إيداع (استلام زيت)')}</option>
                  <option value="SORTIE">{tr(lang, 'Sorties (Livraisons)', 'خروج (تسليم زيت)')}</option>
                  <option value="TRANSFERT_PROPRIETE">{tr(lang, 'Transferts de propriété', 'تحويلات الملكية')}</option>
                  <option value="TRANSFERT_SORTIE">{tr(lang, 'Transfert (Sortie)', 'تحويل (خروج)')}</option>
                  <option value="TRANSFERT_ENTREE">{tr(lang, 'Transfert (Entrée)', 'تحويل (دخول)')}</option>
                </select>
              </div>

              <div>
                <label className="block text-violet-200/70 font-bold mb-1">
                  {tr(lang, 'Filtrer par Client', 'تصفية حسب الحريف')}
                </label>
                <select
                  value={filterClientId}
                  onChange={(e) => setFilterClientId(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                >
                  <option value="ALL">{tr(lang, 'Tous les clients', 'جميع الحرفاء')}</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nomComplet} ({c.codeClient})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-violet-200/70 font-bold mb-1">
                  {tr(lang, 'Filtrer par Cuve', 'تصفية حسب الخزان')}
                </label>
                <select
                  value={filterCuveId}
                  onChange={(e) => setFilterCuveId(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                >
                  <option value="ALL">{tr(lang, 'Toutes les cuves', 'جميع الخزانات')}</option>
                  {cuves.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.numero} - {c.nom}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-violet-200/70 font-bold mb-1">
                  {tr(lang, "Statut d'Audit", 'حالة الاعتماد')}
                </label>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                >
                  <option value="ALL">{tr(lang, 'Tous les statuts', 'جميع الحالات')}</option>
                  <option value="VALIDE">{tr(lang, 'Validés uniquement', 'المؤكّدة فقط')}</option>
                  <option value="ANNULE">{tr(lang, 'Annulés / Contre-passés', 'الملغاة / المعكوسة')}</option>
                </select>
              </div>

              <div>
                <label className="block text-violet-200/70 font-bold mb-1">
                  {tr(lang, 'Période (Depuis)', 'الفترة (منذ)')}
                </label>
                <input
                  type="date"
                  value={dateDebut}
                  onChange={(e) => setDateDebut(e.target.value)}
                  className="w-full px-2 py-1.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                />
              </div>
            </div>
          </div>

          {/* Tableau d'Historique Permanent */}
          <div className="erp-glass-surface rounded-2xl overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className={`w-full ${isAr ? 'text-right' : 'text-left'} text-xs`}>
                <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold uppercase tracking-wider border-b border-violet-300/12">
                  <tr>
                    <th className="py-3 px-4">{tr(lang, 'N° Bon', 'رقم الوصل')}</th>
                    <th className="py-3 px-4">{tr(lang, 'Date & Heure', 'التاريخ والوقت')}</th>
                    <th className="py-3 px-4">{tr(lang, 'Type', 'النوع')}</th>
                    <th className="py-3 px-4">{tr(lang, 'Client / Déposant', 'الحريف / المودِع')}</th>
                    <th className="py-3 px-4">{tr(lang, 'Pile / Cuve', 'الخزان / الصهريج')}</th>
                    <th className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'}`}>{tr(lang, 'Quantité (L)', 'الكمية (لتر)')}</th>
                    <th className="py-3 px-4 text-center">{tr(lang, 'Acidité', 'الحموضة')}</th>
                    <th className="py-3 px-4">{tr(lang, 'Opérateur', 'المشغّل')}</th>
                    <th className="py-3 px-4 text-center">{tr(lang, 'Statut', 'الحالة')}</th>
                    <th className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'}`}>{tr(lang, 'Actions', 'إجراءات')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-violet-300/8">
                  {filteredMouvements.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-violet-300/50 italic">
                        {tr(lang, 'Aucun mouvement correspondant aux critères sélectionnés.', 'لا توجد حركات مطابقة للمعايير المحددة.')}
                      </td>
                    </tr>
                  ) : (
                    filteredMouvements.map((m) => {
                      const isPropTransfer = m.typeMouvement === 'TRANSFERT_PROPRIETE';
                      const isPropAcquisition = isPropTransfer && m.destClientId && m.clientId === m.destClientId;
                      const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition;
                      const isTransfert = m.typeMouvement.startsWith('TRANSFERT');
                      const client = clients.find((c) => c.id === m.clientId);
                      const cuve = cuves.find((c) => c.id === m.cuveId);
                      const aciditeVal = getMovementAcidite(m);
                      const canEditThisBon =
                        canEditEntree &&
                        Boolean(onModifierEntree) &&
                        !m.estAnnule &&
                        m.typeMouvement === 'ENTREE' &&
                        Boolean(m.mouvementOrigineId);

                      return (
                        <tr
                          key={m.id}
                          className={`hover:bg-violet-400/[0.06] transition ${m.estAnnule ? 'bg-rose-500/[0.06] text-violet-300/45' : ''}`}
                        >
                          <td className="py-3 px-4 font-mono font-bold text-white">{m.numeroBon}</td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-medium text-white">
                              {formatDateLocalized(m.dateMouvement, lang)}
                            </div>
                            <div className="text-[10px] text-violet-300/60 font-mono">
                              {new Date(m.dateMouvement).toLocaleTimeString(getNumberLocaleForLang(lang), {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                m.estAnnule
                                  ? 'bg-rose-500/20 text-rose-200 border border-rose-400/25 line-through'
                                  : isPropTransfer
                                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/25'
                                  : isEntree
                                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/25'
                                  : isTransfert
                                  ? 'bg-sky-500/20 text-sky-200 border border-sky-400/25'
                                  : 'bg-amber-500/20 text-amber-200 border border-amber-400/25'
                              }`}
                            >
                              {formatMovementTypeLabel(m.typeMouvement, lang)}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-medium text-white">
                            <div>{client?.nomComplet || tr(lang, 'Inconnu', 'غير معروف')}</div>
                            {isPropTransfer && m.sourceClientNom && m.destClientNom && (
                              <div className="text-[10px] text-amber-300/80 mt-0.5">
                                {m.sourceClientNom} &rarr; {m.destClientNom}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-violet-200/80">
                            {cuve ? `${cuve.numero} - ${cuve.nom}` : tr(lang, 'Inconnue', 'غير محدد')}
                          </td>
                          <td className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'} font-mono font-extrabold text-sm tabular-nums`} dir="ltr">
                            <span
                              className={
                                m.estAnnule
                                  ? 'line-through text-violet-300/40'
                                  : isEntree
                                  ? 'text-emerald-300'
                                  : 'text-amber-300'
                              }
                            >
                              {isEntree ? '+' : '-'}
                              {formatNumberLocalized(m.quantite, lang, 1)} L
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-medium text-violet-100">
                            {aciditeVal !== '—' ? (
                              <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-400/25 text-[11px] font-bold">
                                {aciditeVal}
                              </span>
                            ) : (
                              <span className="text-violet-300/30">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-violet-200/75">{m.utilisateur}</td>
                          <td className="py-3 px-4 text-center">
                            {m.estAnnule ? (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/25"
                                title={m.motifAnnulation}
                              >
                                <XCircle className="w-3 h-3" />
                                {tr(lang, 'Annulé', 'ملغى')}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/25">
                                <CheckCircle className="w-3 h-3" />
                                {tr(lang, 'Validé', 'مؤكّد')}
                              </span>
                            )}
                          </td>
                          <td className={`py-3 px-4 ${isAr ? 'text-left' : 'text-right'}`}>
                            <div className={`flex items-center ${isAr ? 'justify-start' : 'justify-end'} gap-1`}>
                              <button
                                onClick={() => setMouvementDetail(m)}
                                className="p-1.5 rounded-lg hover:bg-white/[0.08] text-violet-200/80 hover:text-white cursor-pointer transition"
                                title={tr(lang, 'Voir les détails complets', 'عرض التفاصيل الكاملة')}
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {canEditThisBon && (
                                <button
                                  onClick={() => openEditEntreeModal(m)}
                                  className="p-1.5 rounded-lg hover:bg-amber-500/15 text-amber-300 cursor-pointer transition"
                                  title={tr(lang, "Modifier ce bon BON-REC (avec historique d'audit)", 'تعديل وصل الإيداع (مع سجل مراجعة)')}
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                onClick={() => onPrintBon(m)}
                                className="p-1.5 rounded-lg hover:bg-sky-500/15 text-sky-300 cursor-pointer transition"
                                title={tr(lang, 'Partager le bon', 'مشاركة الوصل')}
                              >
                                <Share2 className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => onPrintBon(m)}
                                className="p-1.5 rounded-lg hover:bg-emerald-500/15 text-emerald-300 cursor-pointer transition"
                                title={tr(lang, 'Réimprimer le bon officiel (Duplicata)', 'إعادة طباعة الوصل الرسمي')}
                              >
                                <Printer className="w-4 h-4" />
                              </button>
                              {!m.estAnnule && canDeleteMouvement && (
                                <button
                                  onClick={() => {
                                    setMouvementToCancel(m);
                                    setCancelError('');
                                    setCancelMotif('');
                                  }}
                                  className="p-1.5 rounded-lg hover:bg-rose-500/15 text-rose-300 cursor-pointer transition"
                                  title={tr(lang, 'Annuler avec motif obligatoire (Contre-passation)', 'إلغاء الوصل مع ذكر السبب الإجباري')}
                                >
                                  <RotateCcw className="w-4 h-4" />
                                </button>
                              )}
                              {canDeleteMouvement && onSupprimerMouvement && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeleteError('');
                                    setMouvementToDelete(m);
                                  }}
                                  className="px-2 py-1 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/35 rounded-lg font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                                  title={tr(lang, 'Supprimer définitivement ce bon', 'حذف هذا الوصل نهائياً')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>{tr(lang, 'Delete', 'حذف')}</span>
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

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-violet-300/10">
              {filteredMouvements.length === 0 ? (
                <div className="py-8 text-center text-violet-300/50 italic text-xs">
                  {tr(lang, 'Aucun mouvement correspondant aux critères.', 'لا توجد حركات مطابقة للمعايير.')}
                </div>
              ) : (
                filteredMouvements.map((m) => {
                  const isPropTransfer = m.typeMouvement === 'TRANSFERT_PROPRIETE';
                  const isPropAcquisition = isPropTransfer && m.destClientId && m.clientId === m.destClientId;
                  const isEntree = m.typeMouvement === 'ENTREE' || m.typeMouvement === 'TRANSFERT_ENTREE' || isPropAcquisition;
                  const isTransfert = m.typeMouvement.startsWith('TRANSFERT');
                  const client = clients.find((c) => c.id === m.clientId);
                  const cuve = cuves.find((c) => c.id === m.cuveId);
                  const aciditeVal = getMovementAcidite(m);
                  const canEditThisBon =
                    canEditEntree &&
                    Boolean(onModifierEntree) &&
                    !m.estAnnule &&
                    m.typeMouvement === 'ENTREE' &&
                    Boolean(m.mouvementOrigineId);

                  return (
                    <div key={m.id} className={`p-4 transition ${m.estAnnule ? 'bg-rose-500/[0.06]' : 'hover:bg-violet-400/[0.05]'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-extrabold text-xs text-white bg-white/[0.08] px-2 py-0.5 rounded-lg border border-violet-300/15">
                              {m.numeroBon}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                m.estAnnule
                                  ? 'bg-rose-500/20 text-rose-200 border border-rose-400/25 line-through'
                                  : isPropTransfer
                                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/25'
                                  : isEntree
                                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/25'
                                  : isTransfert
                                  ? 'bg-sky-500/20 text-sky-200 border border-sky-400/25'
                                  : 'bg-amber-500/20 text-amber-200 border border-amber-400/25'
                              }`}
                            >
                              {formatMovementTypeLabel(m.typeMouvement, lang)}
                            </span>
                          </div>
                          <h4 className="font-bold text-sm text-white mt-1.5">
                            {client?.nomComplet || tr(lang, 'Client Inconnu', 'حريف غير معروف')}
                          </h4>
                          {isPropTransfer && m.sourceClientNom && m.destClientNom && (
                            <p className="text-[11px] text-amber-300/80 font-medium">
                              {m.sourceClientNom} &rarr; {m.destClientNom}
                            </p>
                          )}
                          <p className="text-xs text-violet-300/65">
                            {cuve ? `${cuve.numero} - ${cuve.nom}` : tr(lang, 'Cuve', 'خزان')} &bull;{' '}
                            {tr(lang, 'Opérateur :', 'المشغّل:')} {m.utilisateur}
                            {aciditeVal !== '—' && (
                              <span className="mx-1 text-emerald-300 font-bold">
                                &bull; {tr(lang, 'Acidité :', 'الحموضة:')} {aciditeVal}
                              </span>
                            )}
                          </p>
                        </div>

                        <div className={`${isAr ? 'text-left' : 'text-right'} shrink-0`}>
                          <div
                            className={`font-mono font-extrabold text-base tabular-nums ${
                              m.estAnnule ? 'line-through text-violet-300/40' : isEntree ? 'text-emerald-300' : 'text-amber-300'
                            }`}
                            dir="ltr"
                          >
                            {isEntree ? '+' : '-'}
                            {formatNumberLocalized(m.quantite, lang, 1)} L
                          </div>
                          <span className="text-[10px] text-violet-300/50 block mt-0.5 font-mono">
                            {formatDateLocalized(m.dateMouvement, lang)}{' '}
                            {new Date(m.dateMouvement).toLocaleTimeString(getNumberLocaleForLang(lang), {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 pt-2.5 border-t border-violet-300/10 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onPrintBon(m)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs active:scale-95 transition cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>{tr(lang, 'Bon', 'الوصل')}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setMouvementDetail(m)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 text-violet-100 text-xs font-medium active:scale-95 transition cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{tr(lang, 'Détails', 'التفاصيل')}</span>
                          </button>

                          {canEditThisBon && (
                            <button
                              type="button"
                              onClick={() => openEditEntreeModal(m)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/25 text-amber-200 text-xs font-bold active:scale-95 transition cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Modifier', 'تعديل')}</span>
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!m.estAnnule && canDeleteMouvement && (
                            <button
                              type="button"
                              onClick={() => {
                                setMouvementToCancel(m);
                                setCancelError('');
                                setCancelMotif('');
                              }}
                              className="p-1.5 rounded-lg text-rose-300 hover:bg-rose-500/15 text-xs font-bold active:scale-95 transition cursor-pointer"
                              title={tr(lang, 'Annuler ce bon', 'إلغاء هذا الوصل')}
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          )}
                          {canDeleteMouvement && onSupprimerMouvement && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError('');
                                setMouvementToDelete(m);
                              }}
                              className="min-h-[38px] px-2.5 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/35 rounded-xl font-bold text-xs flex items-center gap-1 active:scale-95 transition cursor-pointer"
                              title={tr(lang, 'Supprimer définitivement ce bon', 'حذف هذا الوصل نهائياً')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'Delete', 'حذف')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}

      {/* Sous-onglet Journal d'Audit Système */}
      {activeSubTab === 'audit' && (
        <div className="erp-glass-surface rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-violet-300/12">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-violet-300" />
                {tr(lang, "Journal d'Audit et de Traçabilité Permanente", 'سجل المراجعة والتتبع الدائم')}
              </h3>
              <p className="text-xs text-violet-300/65 mt-0.5">
                {tr(
                  lang,
                  'Toute opération, création, modification ou annulation est enregistrée de façon inaltérable.',
                  'كل عملية إنشاء أو تعديل أو إلغاء تُسجَّل بشكل دائم وغير قابل للتلاعب.'
                )}
              </p>
            </div>
          </div>

          <div className="divide-y divide-violet-300/10 text-xs">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4 hover:bg-violet-400/[0.06] px-2.5 rounded-xl transition">
                <div className="flex items-start gap-2.5">
                  <div className="w-2 h-2 rounded-full bg-violet-400 mt-1.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-white px-2 py-0.5 rounded-lg bg-white/[0.08] border border-violet-300/15">
                        {log.action}
                      </span>
                      <span className="text-[11px] text-violet-300/65">
                        {tr(lang, 'Table :', 'الجدول:')} <strong className="text-violet-100">{log.tableCible}</strong>
                      </span>
                    </div>
                    <div className="text-xs text-violet-100 mt-1 font-medium break-words">
                      {formatAuditDetailsText(log.details)}
                    </div>
                  </div>
                </div>

                <div className={`flex sm:block items-center justify-between ${isAr ? 'sm:text-left' : 'sm:text-right'} shrink-0 pl-4 sm:pl-0`}>
                  <div className="font-semibold text-violet-200">{log.utilisateur}</div>
                  <div className="text-[10px] text-violet-300/50 font-mono" dir="ltr">
                    {formatDateLocalized(log.dateAction, lang)}{' '}
                    {new Date(log.dateAction).toLocaleTimeString(getNumberLocaleForLang(lang))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal de Modification BON-REC + Historique des Modifications */}
      {mouvementToEdit && (
        <ModalPortal>
        <div {...editBackdrop} dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter">
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-lg w-full p-4 sm:p-6 max-h-[92dvh] overflow-y-auto erp-sheet-enter pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6">
            <div className="sm:hidden flex justify-center pb-2 -mt-1">
              <span className="w-10 h-1 rounded-full bg-white/25" />
            </div>
            <div className="flex items-center justify-between border-b border-violet-300/12 pb-3 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-500/15 border border-amber-400/25 text-amber-300 rounded-xl">
                  <Edit3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {tr(lang, 'Modifier le Bon {bon}', 'تعديل الوصل {bon}', { bon: mouvementToEdit.numeroBon })}
                  </h3>
                  <p className="text-xs text-violet-300/65">
                    {tr(
                      lang,
                      'Modification auditée avec contrôle automatique de capacité et solde client.',
                      'تعديل موثّق مع التحقق التلقائي من سعة الخزان ورصيد الحريف.'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMouvementToEdit(null)}
                className="p-1.5 rounded-xl hover:bg-white/[0.08] text-violet-300/70 hover:text-white cursor-pointer transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className={`mb-3 p-3 bg-rose-500/15 ${isAr ? 'border-r-4' : 'border-l-4'} border-rose-400 rounded-xl text-xs text-rose-200 font-medium`}>
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveEditEntree} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-violet-200/80 mb-1">
                    {tr(lang, 'Client / Déposant *', 'الحريف / المودِع *')}
                  </label>
                  <select
                    required
                    value={editPartyId}
                    onChange={(e) => setEditPartyId(e.target.value)}
                    className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                  >
                    {clients
                      .filter((c) => c.actif !== false || c.id === editPartyId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nomComplet} ({c.codeClient})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-violet-200/80 mb-1">
                    {tr(lang, 'Cuve / Pile *', 'الخزان / الصهريج *')}
                  </label>
                  <select
                    required
                    value={editTankId}
                    onChange={(e) => setEditTankId(e.target.value)}
                    className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                  >
                    {cuves
                      .filter((c) => c.active || c.id === editTankId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.numero} - {c.nom} ({c.capaciteMax} L)
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-violet-200/80 mb-1">
                    {tr(lang, 'Quantité (Litres) *', 'الكمية (لتر) *')}
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    required
                    value={editQuantity}
                    onChange={(e) => setEditQuantity(e.target.value)}
                    className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono font-bold text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                  />
                </div>

                <div>
                  <label className="block font-bold text-violet-200/80 mb-1">
                    {tr(lang, "Date d'opération *", 'تاريخ العملية *')}
                  </label>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl font-mono text-white focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Observations', 'ملاحظات')}
                </label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder={tr(lang, 'Observations sur la réception...', 'ملاحظات حول الاستلام...')}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30"
                />
              </div>

              <div>
                <label className="block font-bold text-violet-200/80 mb-1">
                  {tr(lang, 'Motif obligatoire de modification * (min. 4 caractères)', 'سبب التعديل الإجباري * (4 أحرف على الأقل)')}
                </label>
                <textarea
                  required
                  rows={2}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder={tr(
                    lang,
                    "Ex: Erreur d'affectation de pile ou correction volume mesuré...",
                    'مثال: خطأ في اختيار الخزان أو تصحيح الكمية المقاسة...'
                  )}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-white placeholder-violet-300/40 focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMouvementToEdit(null)}
                  className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full font-semibold text-violet-100 cursor-pointer transition"
                >
                  {tr(lang, 'Annuler', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit || editReason.trim().length < 4}
                  className="px-5 py-2 bg-amber-500/90 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-full font-bold shadow cursor-pointer flex items-center gap-1.5 transition"
                >
                  {isSavingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{tr(lang, 'Enregistrer la Modification', 'حفظ التعديل')}</span>
                </button>
              </div>
            </form>

            {/* Historique des modifications du bon BON-REC */}
            <div className="mt-5 pt-4 border-t border-violet-300/12">
              <h4 className="text-xs font-bold text-violet-100 mb-2 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-amber-300" />
                {tr(lang, 'Historique des Modifications ({count})', 'سجل التعديلات ({count})', { count: editHistory.length })}
              </h4>
              {loadingEditHistory ? (
                <div className="text-xs text-violet-300/60 flex items-center gap-1.5 py-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{tr(lang, "Chargement de l'historique...", 'جاري تحميل السجل...')}</span>
                </div>
              ) : editHistory.length === 0 ? (
                <p className="text-xs text-violet-300/50 italic">
                  {tr(lang, 'Aucune modification antérieure enregistrée.', 'لا توجد تعديلات سابقة مسجلة.')}
                </p>
              ) : (
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {editHistory.map((h) => (
                    <div key={h.id} className="p-2.5 bg-[#151126]/80 border border-violet-300/12 rounded-xl text-[11px]">
                      <div className="flex justify-between font-bold text-white">
                        <span>{h.modified_by_name}</span>
                        <span className="font-mono text-violet-300/60" dir="ltr">
                          {formatDateTimeLocalized(h.created_at, lang)}
                        </span>
                      </div>
                      <p className="text-violet-200/80 mt-0.5">
                        {tr(lang, 'Motif :', 'السبب:')} <strong className="text-white">{h.reason}</strong>
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* Modal d'Annulation avec Contre-passation Auditée */}
      {mouvementToCancel && (
        <ModalPortal>
        <div {...cancelBackdrop} dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter">
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 max-h-[92dvh] overflow-y-auto erp-sheet-enter pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6">
            <div className="sm:hidden flex justify-center pb-2 -mt-1">
              <span className="w-10 h-1 rounded-full bg-white/25" />
            </div>
            <div className="flex items-start gap-3 text-rose-300 mb-3">
              <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-400/25">
                <AlertTriangle className="w-5 h-5 shrink-0" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  {tr(lang, 'Annuler le Bon {bon}', 'إلغاء الوصل {bon}', { bon: mouvementToCancel.numeroBon })}
                </h3>
                <p className="text-xs text-violet-300/65 mt-0.5">
                  {tr(
                    lang,
                    "Règle de gestion : L'opération ne sera pas supprimée mais marquée annulée avec motif audit.",
                    'قاعدة التسيير: لا تُحذف العملية، بل تُوسَم كملغاة مع تسجيل السبب في المراجعة.'
                  )}
                </p>
              </div>
            </div>

            {cancelError && (
              <div className={`mb-3 p-3 bg-rose-500/15 ${isAr ? 'border-r-4' : 'border-l-4'} border-rose-400 rounded-xl text-xs text-rose-200`}>
                {cancelError}
              </div>
            )}

            <form onSubmit={handleConfirmCancel} className="space-y-4">
              <div className="bg-[#151126]/80 p-3.5 rounded-2xl border border-violet-300/12 text-xs space-y-1 text-violet-200/80">
                <div>
                  {tr(lang, 'Type :', 'النوع:')} <strong className="text-white">{formatMovementTypeLabel(mouvementToCancel.typeMouvement, lang)}</strong>
                </div>
                <div>
                  {tr(lang, 'Quantité :', 'الكمية:')} <strong className="text-white font-mono" dir="ltr">{formatNumberLocalized(mouvementToCancel.quantite, lang, 1)} {tr(lang, 'Litres', 'لتر')}</strong>
                </div>
                <div>
                  {tr(lang, "Opérateur d'origine :", 'المشغّل الأصلي:')} <strong className="text-white">{mouvementToCancel.utilisateur}</strong>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-violet-200/80 mb-1">
                  {tr(lang, "Motif d'annulation obligatoire * (minimum 4 caractères)", 'سبب الإلغاء الإجباري * (4 أحرف على الأقل)')}
                </label>
                <textarea
                  required
                  rows={3}
                  value={cancelMotif}
                  onChange={(e) => setCancelMotif(e.target.value)}
                  placeholder={tr(
                    lang,
                    'ex: Erreur de saisie ticket de pesée n°12, annulation demandée par le client...',
                    'مثال: خطأ في إدخال تذكرة الوزن رقم 12، إلغاء بطلب من الحريف...'
                  )}
                  className="w-full px-3 py-2 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:ring-2 focus:ring-rose-500/40 focus:border-rose-400 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMouvementToCancel(null)}
                  className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer transition"
                >
                  {tr(lang, 'Fermer sans annuler', 'إغلاق دون إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={isCancelling || cancelMotif.trim().length < 4}
                  className="px-4 py-2 bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white rounded-full text-xs font-bold shadow cursor-pointer flex items-center gap-1.5 transition"
                >
                  {isCancelling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{tr(lang, 'Confirmer la Contre-passation', 'تأكيد الإلغاء العكسي')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* Modal Détail du Mouvement */}
      {mouvementDetail && (
        <ModalPortal>
        <div {...detailBackdrop} dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter">
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-lg w-full p-5 sm:p-6 max-h-[92dvh] overflow-y-auto erp-sheet-enter pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6">
            <div className="sm:hidden flex justify-center pb-2 -mt-1">
              <span className="w-10 h-1 rounded-full bg-white/25" />
            </div>
            <h3 className="text-base font-bold text-white mb-4 flex items-center justify-between border-b border-violet-300/12 pb-3">
              <span>{tr(lang, 'Détails du Bon {bon}', 'تفاصيل الوصل {bon}', { bon: mouvementDetail.numeroBon })}</span>
              <span
                className={`text-xs px-2.5 py-0.5 rounded-full uppercase font-bold ${
                  mouvementDetail.estAnnule
                    ? 'bg-rose-500/20 text-rose-200 border border-rose-400/25'
                    : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/25'
                }`}
              >
                {mouvementDetail.estAnnule ? tr(lang, 'Annulé', 'ملغى') : tr(lang, 'Validé', 'مؤكّد')}
              </span>
            </h3>

            <div className="space-y-2 text-xs divide-y divide-violet-300/10">
              <div className="pt-2 flex justify-between">
                <span className="text-violet-300/65">{tr(lang, 'Date enregistrée :', 'التاريخ المسجّل:')}</span>
                <span className="font-medium text-white font-mono" dir="ltr">
                  {formatDateTimeLocalized(mouvementDetail.dateMouvement, lang)}
                </span>
              </div>
              <div className="pt-2 flex justify-between">
                <span className="text-violet-300/65">{tr(lang, 'Client / Déposant :', 'الحريف / المودِع:')}</span>
                <span className="font-bold text-white">
                  {clients.find((c) => c.id === mouvementDetail.clientId)?.nomComplet}
                </span>
              </div>
              <div className="pt-2 flex justify-between">
                <span className="text-violet-300/65">{tr(lang, 'Cuve assignée :', 'الخزان المعني:')}</span>
                <span className="font-bold text-white">
                  {cuves.find((c) => c.id === mouvementDetail.cuveId)?.nom}
                </span>
              </div>
              <div className="pt-2 flex justify-between">
                <span className="text-violet-300/65">{tr(lang, 'Quantité nette :', 'الكمية الصافية:')}</span>
                <span className="font-mono font-bold text-emerald-300 text-sm tabular-nums" dir="ltr">
                  {formatNumberLocalized(mouvementDetail.quantite, lang, 1)} {tr(lang, 'Litres', 'لتر')}
                </span>
              </div>
              <div className="pt-2 flex justify-between">
                <span className="text-violet-300/65">{tr(lang, 'Opérateur :', 'المشغّل:')}</span>
                <span className="font-medium text-violet-100">{mouvementDetail.utilisateur}</span>
              </div>
              {mouvementDetail.motif && (
                <div className="pt-2">
                  <span className="text-violet-300/65 block mb-1">{tr(lang, 'Motif :', 'السبب:')}</span>
                  <p className="bg-[#151126]/80 border border-violet-300/12 p-2.5 rounded-xl text-violet-100">{mouvementDetail.motif}</p>
                </div>
              )}
              {mouvementDetail.observations && (
                <div className="pt-2">
                  <span className="text-violet-300/65 block mb-1">{tr(lang, 'Observations :', 'ملاحظات:')}</span>
                  <p className="bg-[#151126]/80 border border-violet-300/12 p-2.5 rounded-xl text-violet-100">{mouvementDetail.observations}</p>
                </div>
              )}
              {mouvementDetail.estAnnule && (
                <div className="pt-2 bg-rose-500/15 border border-rose-400/25 p-3 rounded-xl text-rose-200">
                  <span className="font-bold block mb-1">{tr(lang, "Détails d'annulation :", 'تفاصيل الإلغاء:')}</span>
                  <div>{tr(lang, 'Motif :', 'السبب:')} {mouvementDetail.motifAnnulation}</div>
                  <div className="text-[10px] text-rose-300/80 mt-1">
                    {tr(lang, 'Annulé le {date} par {user}', 'أُلغي بتاريخ {date} بواسطة {user}', {
                      date: formatDateTimeLocalized(mouvementDetail.dateAnnulation || '', lang),
                      user: mouvementDetail.utilisateurAnnulation || '—',
                    })}
                  </div>
                </div>
              )}
              {detailHistory.length > 0 && (
                <div className="pt-2">
                  <span className="font-bold text-amber-300 block mb-1">
                    {tr(lang, 'Historique des modifications ({count}) :', 'سجل التعديلات ({count}):', { count: detailHistory.length })}
                  </span>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {detailHistory.map((h) => (
                      <div key={h.id} className="p-2.5 bg-amber-500/15 border border-amber-400/25 rounded-xl text-[11px] text-amber-100">
                        <strong>{h.modified_by_name}</strong> ({formatDateTimeLocalized(h.created_at, lang)}) :{' '}
                        {h.reason}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 pt-3 border-t border-violet-300/12 flex justify-between">
              <button
                onClick={() => {
                  onPrintBon(mouvementDetail);
                  setMouvementDetail(null);
                }}
                className="px-4 py-2 erp-pill-cta text-white rounded-full text-xs font-bold cursor-pointer flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Imprimer le Bon', 'طباعة الوصل')}</span>
              </button>

              <button
                onClick={() => setMouvementDetail(null)}
                className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 text-violet-100 rounded-full text-xs font-semibold cursor-pointer transition"
              >
                {tr(lang, 'Fermer', 'إغلاق')}
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
      {/* Modal de Suppression Définitive d'un Bon */}
      {mouvementToDelete && (
        <ModalPortal>
        <div {...deleteBackdrop} dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter">
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 max-h-[92dvh] overflow-y-auto erp-sheet-enter pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6">
            <div className="sm:hidden flex justify-center pb-2 -mt-1">
              <span className="w-10 h-1 rounded-full bg-white/25" />
            </div>
            <div className="flex items-start gap-3 text-rose-300 mb-3">
              <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-400/25">
                <Trash2 className="w-5 h-5 shrink-0" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  {tr(lang, 'Supprimer le Bon {bon} ?', 'حذف الوصل {bon} ؟', { bon: mouvementToDelete.numeroBon })}
                </h3>
                <p className="text-xs text-violet-300/70 mt-0.5">
                  {mouvementToDelete.estAnnule
                    ? tr(
                        lang,
                        'Ce bon est déjà annulé. Sa suppression définitive retirera cette ligne de l’historique tout en conservant son numéro archivé.',
                        'هذا الوصل ملغى مسبقاً. حذفه النهائي سيزيله من السجل مع الاحتفاظ برقمه دون إعادة استخدام.'
                      )
                    : tr(
                        lang,
                        'Action irréversible : ce bon sera supprimé définitivement, le stock de la pile/du client sera réajusté automatiquement, et son numéro ne sera jamais réutilisé.',
                        'إجراء نهائي: سيتم حذف هذا الوصل وتعديل رصيد الخزان والحريف تلقائياً، ولن يُعاد استخدام رقم الوصل أبداً.'
                      )}
                </p>
              </div>
            </div>

            {deleteError && (
              <div className={`mb-3 p-3 bg-rose-500/15 ${isAr ? 'border-r-4' : 'border-l-4'} border-rose-400 rounded-xl text-xs text-rose-200 font-medium`}>
                {deleteError}
              </div>
            )}

            <div className="bg-[#151126]/80 p-3.5 rounded-2xl border border-violet-300/12 text-xs space-y-1.5 text-violet-200/80 mb-4">
              <div>
                {tr(lang, 'N° Bon :', 'رقم الوصل:')} <strong className="text-white font-mono">{mouvementToDelete.numeroBon}</strong>
              </div>
              <div>
                {tr(lang, 'Type :', 'النوع:')} <strong className="text-white">{formatMovementTypeLabel(mouvementToDelete.typeMouvement, lang)}</strong>
              </div>
              <div>
                {tr(lang, 'Client :', 'الحريف:')} <strong className="text-white">{clients.find((c) => c.id === mouvementToDelete.clientId)?.nomComplet || tr(lang, 'Inconnu', 'غير معروف')}</strong>
              </div>
              <div>
                {tr(lang, 'Pile / Cuve :', 'الخزان:')} <strong className="text-white">{(() => {
                  const c = cuves.find((cuve) => cuve.id === mouvementToDelete.cuveId);
                  return c ? `${c.numero} - ${c.nom}` : tr(lang, 'Inconnue', 'غير محدد');
                })()}</strong>
              </div>
              <div>
                {tr(lang, 'Quantité :', 'الكمية:')} <strong className="text-white font-mono" dir="ltr">{formatNumberLocalized(mouvementToDelete.quantite, lang, 1)} {tr(lang, 'Litres', 'لتر')}</strong>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setMouvementToDelete(null)}
                className="px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-xs font-semibold text-violet-100 cursor-pointer transition disabled:opacity-50"
              >
                {tr(lang, 'Annuler', 'إلغاء')}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white rounded-full text-xs font-bold shadow cursor-pointer flex items-center gap-1.5 transition"
              >
                {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>{tr(lang, 'Confirmer Delete', 'تأكيد الحذف')}</span>
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
