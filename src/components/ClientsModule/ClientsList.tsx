import React, { useState } from 'react';
import {
  User,
  Search,
  Plus,
  Printer,
  FileSpreadsheet,
  Phone,
  Database,
  Edit3,
  Archive,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  X,
  FileText,
} from 'lucide-react';
import { Party, ClientStockSummary } from '../../types/stock';
import { Language, tr, isRtlLang, formatNumberLocalized } from '../../lib/i18n';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface ClientsListProps {
  clients: ClientStockSummary[];
  canCreate?: boolean;
  canEdit?: boolean;
  canExport?: boolean;
  lang: Language;
  onNewClient: (client: { name: string; phone?: string; notes?: string }) => Promise<void>;
  onUpdateClient?: (
    partyId: string,
    updates: { name: string; phone?: string; notes?: string }
  ) => Promise<void>;
  onToggleActive?: (partyId: string, nextActive: boolean) => Promise<void>;
  onPrintClientStatement: (clientSummary: ClientStockSummary) => void;
  onOpenAccountStatement?: (partyId?: string) => void;
  onExportExcel: () => void;
}

export const ClientsList: React.FC<ClientsListProps> = ({
  clients,
  canCreate = false,
  canEdit = false,
  canExport = false,
  lang = 'fr',
  onNewClient,
  onUpdateClient,
  onToggleActive,
  onPrintClientStatement,
  onOpenAccountStatement,
  onExportExcel,
}) => {
  const isRtl = isRtlLang(lang);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingParty, setEditingParty] = useState<Party | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const modalBackdropProps = useBackdropClose(() => setIsModalOpen(false), isSubmitting);

  const filtered = clients.filter(
    (c) =>
      c.party.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.party.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (c.party.phone || '').includes(searchTerm)
  );

  const totalStockAllClients = clients.reduce((sum, c) => sum + Number(c.total_quantity || 0), 0);

  const openCreateModal = () => {
    setEditingParty(null);
    setName('');
    setPhone('');
    setNotes('');
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (party: Party) => {
    setEditingParty(party);
    setName(party.name);
    setPhone(party.phone || '');
    setNotes(party.notes || '');
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError(
        tr(lang, 'Le nom complet du producteur est obligatoire.', 'الاسم الكامل للفلاح إجباري.')
      );
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingParty && onUpdateClient) {
        await onUpdateClient(editingParty.id, {
          name: name.trim(),
          phone: phone.trim() || undefined,
          notes: notes.trim() || undefined,
        });
      } else {
        await onNewClient({
          name: name.trim(),
          phone: phone.trim() || undefined,
          notes: notes.trim() || undefined,
        });
      }
      setIsModalOpen(false);
    } catch (err: any) {
      setFormError(
        err?.message ||
          tr(lang, 'Erreur lors de la sauvegarde du client.', 'تعذر حفظ بيانات الحريف.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Top Banner Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] sm:text-xs text-violet-200/75 font-medium block">
              {tr(lang, 'Total Producteurs', 'إجمالي الفلاحين')}
            </span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-white mt-0.5 block">
              {clients.length} {tr(lang, 'fiches', 'بطاقة')}
            </span>
          </div>
          <div className="p-2 sm:p-2.5 bg-violet-500/15 border border-violet-400/25 text-violet-300 rounded-xl shrink-0">
            <User className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="erp-glass-card p-3.5 sm:p-5 rounded-2xl border-amber-400/20 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] sm:text-xs text-violet-200/75 font-medium block">
              {tr(lang, 'Avec Huile en Cuve', 'لديهم زيت بالخزانات')}
            </span>
            <span className="font-mono tabular-nums text-lg sm:text-2xl font-black text-amber-300 mt-0.5 block">
              {clients.filter((c) => c.total_quantity > 0).length}{' '}
              {tr(lang, 'actifs', 'نشط')}
            </span>
          </div>
          <div className="p-2 sm:p-2.5 bg-amber-500/15 border border-amber-400/25 text-amber-300 rounded-xl shrink-0">
            <Database className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>

        <div className="col-span-2 sm:col-span-1 erp-glass-card p-3.5 sm:p-5 rounded-2xl border-emerald-400/20 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] sm:text-xs text-violet-200/75 font-medium block">
              {tr(lang, 'Total Huile Détenue par les Clients', 'مجموع رصيد الزيت للحرفاء')}
            </span>
            <span className="font-mono tabular-nums text-xl sm:text-2xl font-black text-emerald-300 mt-0.5 block" dir="ltr">
              {formatNumberLocalized(totalStockAllClients, lang)} {tr(lang, 'L', 'ل')}
            </span>
          </div>
          <div className="p-2 sm:p-2.5 bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 rounded-xl shrink-0">
            <Database className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 erp-glass-card p-4 rounded-2xl">
        <div className="relative flex-1">
          <Search
            className={`w-4 h-4 absolute top-1/2 -translate-y-1/2 text-violet-300/60 ${
              isRtl ? 'right-3.5' : 'left-3.5'
            }`}
          />
          <input
            type="text"
            placeholder={tr(
              lang,
              'Rechercher par nom, code CLI-xxx ou téléphone...',
              'ابحث بالاسم، المعرف CLI-xxx أو رقم الهاتف...'
            )}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`w-full py-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-sm text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 ${
              isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'
            }`}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenAccountStatement && (
            <button
              type="button"
              onClick={() => onOpenAccountStatement()}
              className="flex-1 sm:flex-none min-h-[42px] px-4 py-2 bg-amber-500/90 hover:bg-amber-400 text-slate-950 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition-colors shadow-md cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              <span>
                {tr(lang, 'Relevé de Compte Client', 'كشف حساب الحريف')}
              </span>
            </button>
          )}

          {canExport && (
            <button
              type="button"
              onClick={onExportExcel}
              className="min-h-[42px] px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 text-violet-100 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-300" />
              <span>{tr(lang, 'Excel', 'تصدير Excel')}</span>
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="w-full sm:w-auto erp-pill-cta min-h-[42px] px-4 py-2 text-white rounded-full text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{tr(lang, 'Nouveau Producteur', 'فلاح / حريف جديد')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="erp-glass-surface rounded-2xl overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className={`w-full text-xs ${isRtl ? 'text-right' : 'text-left'}`}>
            <thead className="bg-[#251f3f]/90 text-violet-200/80 font-bold border-b border-violet-300/12 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="p-3.5">{tr(lang, 'Code Unique', 'المعرف')}</th>
                <th className="p-3.5">{tr(lang, 'Nom du Producteur', 'اسم الفلاح / الحريف')}</th>
                <th className="p-3.5">{tr(lang, 'Téléphone', 'الهاتف')}</th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Huile en Cuves', 'الزيت بالخزانات')}
                </th>
                <th className="p-3.5">
                  {tr(lang, 'Répartition dans les Cuves', 'التوزيع على الخزانات')}
                </th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Opérations', 'العمليات')}
                </th>
                <th className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                  {tr(lang, 'Actions', 'الإجراءات')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-violet-300/8">
              {filtered.length > 0 ? (
                filtered.map((c) => {
                  const isActive = c.party.is_active !== false;
                  return (
                    <tr
                      key={c.party.id}
                      className={`hover:bg-violet-400/[0.06] transition-colors ${
                        !isActive ? 'opacity-60 bg-white/[0.02]' : ''
                      }`}
                    >
                      <td className="p-3.5">
                        <span className="font-mono font-bold text-violet-200 block">
                          {c.party.code}
                        </span>
                        {!isActive && (
                          <span className="text-[10px] font-bold text-amber-300 bg-amber-500/15 border border-amber-400/25 px-2 py-0.5 rounded-full inline-block mt-0.5">
                            {tr(lang, 'Archivé', 'مؤرشف')}
                          </span>
                        )}
                      </td>

                      <td className="p-3.5">
                        <span className="font-bold text-white block">{c.party.name}</span>
                        {c.party.notes && (
                          <span className="text-[10px] text-violet-300/65">{c.party.notes}</span>
                        )}
                      </td>

                      <td className="p-3.5">
                        {c.party.phone ? (
                          <span className="flex items-center gap-1 text-violet-200 font-mono" dir="ltr">
                            <Phone className="w-3 h-3 text-violet-300/60" />
                            {c.party.phone}
                          </span>
                        ) : (
                          <span className="text-violet-300/40">-</span>
                        )}
                      </td>

                      <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                        <span
                          className={`font-mono tabular-nums text-sm font-black ${
                            c.total_quantity > 0 ? 'text-amber-300' : 'text-violet-300/45'
                          }`}
                          dir="ltr"
                        >
                          {formatNumberLocalized(c.total_quantity, lang)} {tr(lang, 'L', 'ل')}
                        </span>
                      </td>

                      <td className="p-3.5">
                        <div className="flex flex-wrap gap-1">
                          {c.tanks_distribution.length > 0 ? (
                            c.tanks_distribution.map((td, idx) => (
                              <span
                                key={idx}
                                className="font-mono tabular-nums text-[10px] bg-white/[0.06] border border-violet-300/15 px-2 py-0.5 rounded-full text-violet-100 font-semibold"
                              >
                                {td.tank_code}: {formatNumberLocalized(td.quantity, lang)} {tr(lang, 'L', 'ل')}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-violet-300/50 italic">
                              {tr(lang, 'Aucun stockage actuel', 'لا يوجد مخزون حالياً')}
                            </span>
                          )}
                        </div>
                      </td>

                      <td
                        className={`p-3.5 font-mono tabular-nums text-violet-200/80 ${
                          isRtl ? 'text-left' : 'text-right'
                        }`}
                      >
                        {c.total_operations} {tr(lang, 'bon(s)', 'وصل')}
                      </td>

                      <td className={`p-3.5 ${isRtl ? 'text-left' : 'text-right'}`}>
                        <div className={`inline-flex items-center ${isRtl ? 'justify-start' : 'justify-end'} gap-1.5`}>
                          {canEdit && onUpdateClient && (
                            <button
                              type="button"
                              onClick={() => openEditModal(c.party)}
                              className="p-1.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-400/25 rounded-lg cursor-pointer transition"
                              title={tr(lang, 'Modifier la fiche client', 'تعديل بطاقة الحريف')}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canEdit && onToggleActive && (
                            <button
                              type="button"
                              onClick={() => onToggleActive(c.party.id, !isActive)}
                              className="p-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-400/25 rounded-lg cursor-pointer transition"
                              title={
                                isActive
                                  ? tr(lang, 'Archiver ce client', 'أرشفة هذا الحريف')
                                  : tr(lang, 'Réactiver ce client', 'إعادة تفعيل الحريف')
                              }
                            >
                              {isActive ? (
                                <Archive className="w-3.5 h-3.5" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
                              )}
                            </button>
                          )}

                          {onOpenAccountStatement && (
                            <button
                              type="button"
                              onClick={() => onOpenAccountStatement(c.party.id)}
                              className="p-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-400/25 rounded-lg cursor-pointer transition"
                              title={tr(
                                lang,
                                'Relevé de compte financier (réceptions & paiements)',
                                'كشف الحساب المالي (الوصولات والدفعات)'
                              )}
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onPrintClientStatement(c)}
                            className="p-1.5 bg-white/[0.06] hover:bg-white/[0.14] text-violet-200 hover:text-white border border-violet-300/18 rounded-lg cursor-pointer transition"
                            title={tr(lang, 'Imprimer le relevé de compte', 'طباعة كشف الحساب')}
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-violet-300/55 italic">
                    {tr(lang, 'Aucun producteur trouvé.', 'لم يتم العثور على أي فلاح.')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-violet-300/10">
          {filtered.length > 0 ? (
            filtered.map((c) => {
              const isActive = c.party.is_active !== false;
              return (
                <div
                  key={c.party.id}
                  className={`p-3.5 space-y-2.5 transition-colors ${!isActive ? 'opacity-65 bg-white/[0.02]' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-bold text-[11px] text-violet-200 bg-white/[0.08] px-2 py-0.5 rounded-lg border border-violet-300/15">
                          {c.party.code}
                        </span>
                        {!isActive && (
                          <span className="text-[10px] font-bold text-amber-300 bg-amber-500/15 border border-amber-400/25 px-2 py-0.5 rounded-full">
                            {tr(lang, 'Archivé', 'مؤرشف')}
                          </span>
                        )}
                      </div>
                      <div className="font-bold text-sm text-white truncate mt-1">{c.party.name}</div>
                      {c.party.phone && (
                        <div className="flex items-center gap-1 text-xs text-violet-200/80 font-mono mt-0.5" dir="ltr">
                          <Phone className="w-3 h-3 text-violet-300/60" />
                          <span>{c.party.phone}</span>
                        </div>
                      )}
                    </div>
                    <div className={`${isRtl ? 'text-left' : 'text-right'} shrink-0`}>
                      <div
                        className={`font-mono tabular-nums text-base font-black ${
                          c.total_quantity > 0 ? 'text-amber-300' : 'text-violet-300/45'
                        }`}
                        dir="ltr"
                      >
                        {formatNumberLocalized(c.total_quantity, lang)} {tr(lang, 'L', 'ل')}
                      </div>
                      <div className="font-mono text-[10px] text-violet-300/65">
                        {c.total_operations} {tr(lang, 'bon(s)', 'وصل')}
                      </div>
                    </div>
                  </div>

                  {c.tanks_distribution.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {c.tanks_distribution.map((td, idx) => (
                        <span
                          key={idx}
                          className="font-mono tabular-nums text-[10px] bg-white/[0.06] border border-violet-300/15 px-2 py-0.5 rounded-full text-violet-100 font-semibold"
                        >
                          {td.tank_code}: {formatNumberLocalized(td.quantity, lang)} {tr(lang, 'L', 'ل')}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-violet-300/10">
                    {canEdit && onUpdateClient && (
                      <button
                        type="button"
                        onClick={() => openEditModal(c.party)}
                        className="min-h-[40px] min-w-[40px] px-3 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-400/25 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Modifier', 'تعديل')}</span>
                      </button>
                    )}

                    {canEdit && onToggleActive && (
                      <button
                        type="button"
                        onClick={() => onToggleActive(c.party.id, !isActive)}
                        className="min-h-[40px] min-w-[40px] px-3 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-400/25 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition"
                        title={isActive ? tr(lang, 'Archiver', 'أرشفة') : tr(lang, 'Réactiver', 'تفعيل')}
                      >
                        {isActive ? <Archive className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />}
                      </button>
                    )}

                    {onOpenAccountStatement && (
                      <button
                        type="button"
                        onClick={() => onOpenAccountStatement(c.party.id)}
                        className="min-h-[40px] px-3 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/25 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{tr(lang, 'Relevé', 'الحساب')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onPrintClientStatement(c)}
                      className="min-h-[40px] min-w-[40px] px-3 bg-white/[0.06] hover:bg-white/[0.14] text-violet-200 hover:text-white border border-violet-300/18 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="p-6 text-center text-xs text-violet-300/55 italic">
              {tr(lang, 'Aucun producteur trouvé.', 'لم يتم العثور على أي فلاح.')}
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Client Modal */}
      {isModalOpen && (
        <ModalPortal>
        <div
          {...modalBackdropProps}
          className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
          dir={isRtl ? 'rtl' : 'ltr'}
        >
          <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl shadow-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-4 erp-sheet-enter">
            <div className="sm:hidden flex justify-center -mt-2 pb-1">
              <div className="w-10 h-1 rounded-full bg-violet-300/35" />
            </div>
            <div className="flex items-center justify-between border-b border-violet-300/12 pb-3">
              <div>
                <h3 className="font-bold text-white text-base">
                  {editingParty
                    ? tr(lang, 'Modifier Fiche ({code})', 'تعديل بطاقة ({code})', { code: editingParty.code })
                    : tr(lang, 'Nouveau Client / Producteur', 'حريف / فلاح جديد')}
                </h3>
                <p className="text-[11px] text-violet-200/70">
                  {editingParty
                    ? tr(
                        lang,
                        'Mise à jour de la fiche sans fusionner avec d’autres homonymes.',
                        'تحديث البطاقة دون دمجها مع أسماء متشابهة أخرى.'
                      )
                    : tr(
                        lang,
                        'Chaque client reçoit un identifiant unique CLI-xxx.',
                        'يحصل كل حريف على معرف وحيد CLI-xxx.'
                      )}
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsModalOpen(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl text-violet-300/70 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-rose-500/15 border border-rose-400/30 rounded-xl text-xs text-rose-200 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-300 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Nom et Prénom *', 'الاسم واللقب *')}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={tr(lang, 'Ex: Hedi Jemai', 'مثال: الهادي الجماعي')}
                  className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                />
              </div>

              <div>
                <label className="block font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Téléphone', 'رقم الهاتف')}
                </label>
                <input
                  type="tel"
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Ex: +216 98 123 456"
                  className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                />
              </div>

              <div>
                <label className="block font-semibold text-violet-200/80 mb-1">
                  {tr(lang, 'Notes / Région / Parcelles', 'ملاحظات / الجهة / الضيعة')}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={tr(lang, 'Ex: Oulad Chamekh...', 'مثال: أولاد الشامخ...')}
                  className="w-full p-2.5 bg-[#120f1e]/90 border border-violet-300/20 rounded-xl text-xs text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-violet-300/12">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 bg-white/[0.06] hover:bg-white/[0.12] border border-violet-300/18 rounded-full text-violet-100 cursor-pointer"
                >
                  {tr(lang, 'Annuler', 'إلغاء')}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="erp-pill-cta min-h-[42px] px-5 py-2 disabled:opacity-50 text-white rounded-full font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {editingParty
                      ? tr(lang, 'Enregistrer les modifications', 'حفظ التعديلات')
                      : tr(lang, 'Enregistrer', 'تسجيل')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
