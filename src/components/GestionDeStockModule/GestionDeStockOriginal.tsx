/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  LayoutDashboard,
  Layers,
  Users,
  History,
  FileSpreadsheet,
  HardDrive,
  CheckCircle,
  PlusCircle,
  MinusCircle,
  ArrowLeftRight,
  RefreshCw,
} from 'lucide-react';

import { dbService } from '../../services/db';
import {
  Cuve,
  Client,
  Movement,
  AuditLog,
  AppSettings,
  UserSession,
  CuveDetails,
  ClientBalance,
  BackupSnapshot,
} from '../../types';
import { UserProfile, AppSettings as StockAppSettings } from '../../types/stock';
import { canPerformAction } from '../../lib/permissions';
import { Language, tr } from '../../lib/i18n';

import { Header } from '../Header';
import { Dashboard } from '../Dashboard';
import { CuvesManager } from '../CuvesManager';
import { ClientsManager } from '../ClientsManager';
import { HistoryAudit, ModifyStockReceptionPayload } from '../HistoryAudit';
import { ReportsManager } from '../ReportsManager';
import { BackupManager } from '../BackupManager';
import { MovementEntryModal } from '../MovementEntryModal';
import { MovementExitModal } from '../MovementExitModal';
import { MovementTransferModal } from '../MovementTransferModal';
import { PropertyTransferModal } from '../CuvesModule/PropertyTransferModal';
import { ReceiptModal } from '../ReceiptModal';
import { MobileNavigation } from '../MobileNavigation';
import { ModalPortal } from '../Common/ModalPortal';

interface GestionDeStockOriginalProps {
  currentProfile: UserProfile;
  appSettings: StockAppSettings;
  lang?: Language;
  embeddedInErp?: boolean;
  onLogout: () => void;
  onDataMutated?: () => void;
  onExportFullErpJSON?: () => string;
}

export function GestionDeStockOriginal({
  currentProfile,
  appSettings,
  lang = 'fr',
  embeddedInErp = true,
  onLogout,
  onDataMutated,
  onExportFullErpJSON,
}: GestionDeStockOriginalProps) {
  const canCreateStock = canPerformAction(currentProfile, 'CUVES', 'create');
  const canEditStock = canPerformAction(currentProfile, 'CUVES', 'edit');
  const canDeleteStock = canPerformAction(currentProfile, 'CUVES', 'cancel');
  const canCreateClients = canPerformAction(currentProfile, 'CLIENTS', 'create');
  const canEditClients = canPerformAction(currentProfile, 'CLIENTS', 'edit');
  const canDeleteClients = canEditClients || canDeleteStock;

  const currentUser: UserSession = useMemo(
    () => ({
      username: currentProfile.username,
      role: currentProfile.role,
      nomAffiche: currentProfile.display_name,
      email: currentProfile.email || undefined,
      telephone: currentProfile.phone || undefined,
      dernierAcces: new Date().toISOString(),
      acces: {
        peutEntrerHuile: canCreateStock,
        peutSortirHuile: canCreateStock,
        peutTransferer: canCreateStock,
        peutAnnuler: canDeleteStock,
        peutGererCuves: canEditStock || canCreateStock,
        peutGererClients: canEditClients || canCreateClients,
        peutVoirRapports: canPerformAction(currentProfile, 'CUVES', 'export'),
        peutGererParametres: canPerformAction(currentProfile, 'SETTINGS', 'edit'),
      },
    }),
    [currentProfile, canCreateStock, canEditStock, canDeleteStock, canCreateClients, canEditClients]
  );

  const settings: AppSettings = useMemo(
    () => ({
      nomEntreprise: appSettings.company_name || 'OLIVERPA',
      sousTitreArabe: appSettings.arabic_subtitle || 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
      precisionDecimales: Number(appSettings.settings_json?.precisionDecimales ?? 1),
      unite: appSettings.unit || 'L',
      contactTelephone: appSettings.phone || '+216 98 000 000',
      adresse: appSettings.address || 'Route Principale des Oliviers - Tunisie',
      email: appSettings.email || String(appSettings.settings_json?.email || ''),
      website: appSettings.website || String(appSettings.settings_json?.website || ''),
      alertSeuilRemplissage: Number(appSettings.threshold || 85),
      logoUrl: appSettings.logo_url || undefined,
    }),
    [appSettings]
  );

  const [activeTab, setActiveTab] = useState<string>('dashboard');

  const [cuves, setCuves] = useState<Cuve[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [mouvements, setMouvements] = useState<Movement[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [backups, setBackups] = useState<BackupSnapshot[]>([]);
  const [cuvesDetails, setCuvesDetails] = useState<CuveDetails[]>([]);
  const [clientBalances, setClientBalances] = useState<ClientBalance[]>([]);

  // États des Modales
  const [isEntryModalOpen, setIsEntryModalOpen] = useState(false);
  const [isExitModalOpen, setIsExitModalOpen] = useState(false);
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [isPropertyTransferModalOpen, setIsPropertyTransferModalOpen] = useState(false);
  const [propertyTransferCuveId, setPropertyTransferCuveId] = useState<string | undefined>(undefined);
  const [propertyTransferClientId, setPropertyTransferClientId] = useState<string | undefined>(undefined);
  const [receiptMovement, setReceiptMovement] = useState<Movement | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [isDuplicateReceipt, setIsDuplicateReceipt] = useState(false);

  const [preSelectedCuveId, setPreSelectedCuveId] = useState<string | undefined>(undefined);
  const [preSelectedClientId, setPreSelectedClientId] = useState<string | undefined>(undefined);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshToast, setRefreshToast] = useState<{ message: string; type: 'success' | 'info' } | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'info' = 'success') => {
    setRefreshToast({ message, type });
    setTimeout(() => {
      setRefreshToast(null);
    }, 4000);
  }, []);

  const refreshState = useCallback(() => {
    const rawCuves = dbService.getCuves();
    const rawClients = dbService.getClients();
    const rawMouvements = dbService.getMouvements();
    const rawAudit = dbService.getAuditLogs();
    const rawBackups = dbService.getBackups();

    setCuves(rawCuves);
    setClients(rawClients);
    setMouvements(rawMouvements);
    setAuditLogs(rawAudit);
    setBackups(rawBackups);

    const calculatedCuvesDetails: CuveDetails[] = rawCuves
      .map((c) => dbService.getCuveDetails(c.id))
      .filter((d): d is CuveDetails => d !== null);
    setCuvesDetails(calculatedCuvesDetails);

    const calculatedClientBalances: ClientBalance[] = rawClients
      .map((cl) => dbService.getClientBalance(cl.id))
      .filter((cb): cb is ClientBalance => cb !== null);
    setClientBalances(calculatedClientBalances);
  }, []);

  useEffect(() => {
    refreshState();
    const unsubscribe = dbService.subscribe(refreshState);
    dbService.initServerSync().then(() => refreshState()).catch(() => {});
    return () => unsubscribe();
  }, [refreshState]);

  const openEntree = (cuveId?: string, clientId?: string) => {
    if (!canCreateStock) return;
    setPreSelectedCuveId(cuveId);
    setPreSelectedClientId(clientId);
    setIsEntryModalOpen(true);
  };

  const openSortie = (clientId?: string) => {
    if (!canCreateStock) return;
    setPreSelectedClientId(clientId);
    setIsExitModalOpen(true);
  };

  const openTransfert = (cuveId?: string) => {
    if (!canCreateStock) return;
    setPreSelectedCuveId(cuveId);
    setIsTransferModalOpen(true);
  };

  const openPropertyTransfer = (cuveId?: string, clientId?: string) => {
    if (!canCreateStock) return;
    setPropertyTransferCuveId(cuveId);
    setPropertyTransferClientId(clientId);
    setIsPropertyTransferModalOpen(true);
  };

  const openReceipt = (movement: Movement, duplicate: boolean = false) => {
    setReceiptMovement(movement);
    setIsDuplicateReceipt(duplicate);
    setIsReceiptOpen(true);
  };

  const handleSmartRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      const res = await dbService.smartRefresh();
      refreshState();
      onDataMutated?.();
      showToast(
        lang === 'fr'
          ? res.message.replace('avec Supabase', 'avec le serveur')
          : tr(lang, 'Données de stock actualisées avec succès.', 'تم تحديث بيانات المخزون بنجاح.'),
        res.updated ? 'success' : 'info'
      );
    } catch (err: any) {
      showToast(
        tr(lang, "Erreur d'actualisation : {msg}", 'تعذر التحديث: {msg}', {
          msg: err.message || tr(lang, 'Serveur injoignable', 'الخادم غير متاح'),
        }),
        'info'
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleQuickBackup = () => {
    const snap = dbService.createAutomaticSnapshot(
      tr(lang, 'Snapshot mémoire manuel (Gestion de Stock)', 'نسخة احتياطية سريعة (إدارة المخزون)')
    );
    refreshState();
    showToast(
      tr(lang, 'Snapshot créé : {name} ({size} Ko)', 'تم إنشاء نسخة احتياطية: {name} ({size} ك.ب)', {
        name: snap.nomFichier,
        size: snap.tailleKo,
      }),
      'success'
    );
  };

  const denyPermission = (actionLabelFr: string, actionLabelAr: string) => {
    const msg = tr(
      lang,
      `Action non autorisée : permission insuffisante (${actionLabelFr}).`,
      `عملية غير مسموحة: لا تملك الصلاحية الكافية (${actionLabelAr}).`
    );
    showToast(msg, 'info');
    throw new Error(msg);
  };

  const handleAddCuve = async (numero: string, nom: string, capaciteMax: number, notes?: string) => {
    if (!canCreateStock) denyPermission('Créer une cuve', 'إنشاء خزان');
    await dbService.ajouterCuveAsync(numero, nom, capaciteMax, notes);
    refreshState();
    onDataMutated?.();
  };

  const handleEditCuve = async (cuveId: string, nom: string, capaciteMax: number, notes?: string) => {
    if (!canEditStock) denyPermission('Modifier une cuve', 'تعديل خزان');
    await dbService.modifierCuveAsync(cuveId, nom, capaciteMax, notes);
    refreshState();
    onDataMutated?.();
  };

  const handleToggleCuve = async (cuveId: string) => {
    if (!canEditStock) denyPermission('Activer / Désactiver une cuve', 'تفعيل / تعطيل خزان');
    await dbService.basculerStatutCuveAsync(cuveId);
    refreshState();
    onDataMutated?.();
  };

  const handleDeleteCuve = async (cuveId: string) => {
    if (!canDeleteStock) denyPermission('Supprimer une cuve', 'حذف خزان');
    await dbService.supprimerCuveAsync(cuveId, lang);
    refreshState();
    onDataMutated?.();
  };

  const handleAddClient = async (nomComplet: string, telephone?: string, notes?: string): Promise<Client> => {
    if (!canCreateClients) denyPermission('Créer un client', 'إنشاء حريف');
    const nouveauClient = await dbService.ajouterClient(nomComplet, telephone, notes);
    refreshState();
    onDataMutated?.();
    return nouveauClient;
  };

  const handleUpdateClient = async (
    clientId: string,
    nomComplet: string,
    telephone?: string,
    notes?: string
  ): Promise<Client> => {
    if (!canEditClients) denyPermission('Modifier un client', 'تعديل حريف');
    const updated = await dbService.modifierClient(clientId, nomComplet, telephone, notes);
    refreshState();
    onDataMutated?.();
    return updated;
  };

  const handleDeleteClient = async (clientId: string) => {
    if (!canDeleteClients) denyPermission('Supprimer / Archiver un client', 'حذف / أرشفة حريف');
    await dbService.supprimerClient(clientId, lang);
    refreshState();
    onDataMutated?.();
  };

  const handleToggleClientActive = async (clientId: string) => {
    if (!canEditClients) denyPermission('Archiver / Réactiver un client', 'أرشفة / تفعيل حريف');
    await dbService.basculerStatutClient(clientId);
    refreshState();
    onDataMutated?.();
  };

  const handleAnnulerMouvement = async (mouvementId: string, motif: string, utilisateur: string) => {
    if (!canDeleteStock) denyPermission('Annuler un mouvement', 'إلغاء حركة');
    await dbService.annulerMouvement(mouvementId, motif, utilisateur);
    refreshState();
    onDataMutated?.();
  };

  const handleSupprimerMouvement = async (mouvementId: string, utilisateur: string) => {
    if (!canDeleteStock) denyPermission('Supprimer un bon de mouvement', 'حذف وصل حركة');
    await dbService.supprimerMouvement(mouvementId, utilisateur);
    refreshState();
    onDataMutated?.();
    showToast(
      tr(
        lang,
        'Bon supprimé définitivement. Le numéro reste archivé et ne sera jamais réutilisé.',
        'تم حذف الوصل نهائياً، ويبقى رقمه محفوظاً ولن يُعاد استخدامه.'
      ),
      'success'
    );
  };

  const handleModifierEntree = async (payload: ModifyStockReceptionPayload) => {
    if (!canEditStock) denyPermission('Modifier un bon BON-REC', 'تعديل وصل استلام');
    await dbService.modifierEntreeStock(payload);
    refreshState();
    onDataMutated?.();
    showToast(
      tr(lang, 'Bon BON-REC modifié avec succès (audit enregistré).', 'تم تعديل وصل الاستلام بنجاح وتسجيل المراجعة.'),
      'success'
    );
  };

  const handleRestoreSnapshot = (snapshotId: string) => {
    dbService.restaurerDepuisSnapshot(snapshotId);
    refreshState();
  };

  const handleRestoreJSON = (jsonString: string) => {
    dbService.restaurerDepuisJSON(jsonString);
    refreshState();
  };

  return (
    <div className="min-h-dvh-app md:min-h-screen flex flex-col erp-page-panel text-violet-50 rounded-2xl md:rounded-3xl overflow-hidden">
      {/* Header Stock avec Logo Entreprise et Bouton Actualiser (Desktop/Tablet) */}
      <div className="hidden md:block">
        <Header
          currentUser={currentUser}
          onLogout={onLogout}
          onOpenEntree={() => openEntree()}
          onOpenSortie={() => openSortie()}
          onOpenTransfert={() => openTransfert()}
          onOpenPropertyTransfer={() => openPropertyTransfer()}
          onQuickBackup={handleQuickBackup}
          onRefresh={handleSmartRefresh}
          isRefreshing={isRefreshing}
          settings={settings}
          canCreateStock={canCreateStock}
          lang={lang}
        />
      </div>

      {/* Mobile Cuverie Quick Actions + Segmented Sub-Tabs (< md) */}
      <div className="no-print md:hidden bg-[#18132b]/90 border-b border-violet-300/12 px-3 py-3 space-y-2.5">
        {canCreateStock && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => openEntree()}
              className="min-h-[42px] px-2.5 py-2 rounded-xl erp-pill-cta text-white text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-95 transition cursor-pointer whitespace-nowrap"
            >
              <PlusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{tr(lang, 'Entrée', 'دخول')}</span>
            </button>
            <button
              type="button"
              onClick={() => openSortie()}
              className="min-h-[42px] px-2.5 py-2 rounded-xl bg-amber-500/18 border border-amber-400/30 text-amber-200 text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-95 transition cursor-pointer whitespace-nowrap"
            >
              <MinusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{tr(lang, 'Sortie', 'خروج')}</span>
            </button>
            <button
              type="button"
              onClick={() => openTransfert()}
              className="min-h-[42px] px-2.5 py-2 rounded-xl bg-sky-500/18 border border-sky-400/30 text-sky-200 text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-95 transition cursor-pointer whitespace-nowrap"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
              <span>{tr(lang, 'Transfert', 'تحويل')}</span>
            </button>
            <button
              type="button"
              onClick={() => openPropertyTransfer()}
              className="min-h-[42px] px-2.5 py-2 rounded-xl bg-amber-500/20 border border-amber-400/35 text-amber-200 text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-95 transition cursor-pointer whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              <span>{tr(lang, 'Propriété', 'الملكية')}</span>
            </button>
          </div>
        )}

        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
          {[
            { id: 'dashboard', label: tr(lang, 'Tableau de Bord', 'لوحة المتابعة'), icon: LayoutDashboard },
            { id: 'cuves', label: tr(lang, 'Cuves', 'الخزانات'), icon: Layers, badge: cuves.length },
            { id: 'clients', label: tr(lang, 'Clients', 'الحرفاء'), icon: Users, badge: clients.length },
            { id: 'historique', label: tr(lang, 'Historique', 'السجل'), icon: History, badge: mouvements.length },
            { id: 'rapports', label: tr(lang, 'Rapports', 'التقارير'), icon: FileSpreadsheet },
            { id: 'sauvegardes', label: tr(lang, 'Backups', 'النسخ'), icon: HardDrive },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 shrink-0 whitespace-nowrap transition cursor-pointer ${
                  isActive
                    ? 'erp-pill-cta text-white shadow-sm'
                    : 'bg-white/[0.05] text-violet-200/80 border border-violet-300/12'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono tabular-nums ${
                      isActive ? 'bg-white/20 text-white' : 'bg-white/[0.08] text-violet-200'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={handleSmartRefresh}
            disabled={isRefreshing}
            className="min-h-[38px] px-3 py-1.5 rounded-full bg-white/[0.05] border border-violet-300/12 text-violet-200 text-xs font-bold flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Barre de Navigation Secondaire Stock (Desktop/Tablet) */}
      <nav className="no-print bg-[#18132b]/85 backdrop-blur-xl border-y border-violet-300/12 z-20 hidden md:block mb-4">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between overflow-x-auto py-1.5 scrollbar-none">
            <div className="flex items-center gap-1.5 sm:gap-2 py-1">
              {[
                { id: 'dashboard', label: tr(lang, 'Tableau de Bord', 'لوحة المتابعة'), icon: LayoutDashboard },
                { id: 'cuves', label: tr(lang, 'Piles & Cuves', 'الخزانات والصهاريج'), icon: Layers, badge: cuves.length },
                { id: 'clients', label: tr(lang, 'Clients & Déposants', 'الحرفاء والمودعون'), icon: Users, badge: clients.length },
                { id: 'historique', label: tr(lang, 'Historique & Audit', 'السجل والمراجعة'), icon: History, badge: mouvements.length },
                { id: 'rapports', label: tr(lang, 'Rapports & Excel', 'التقارير وإكسل'), icon: FileSpreadsheet },
                { id: 'sauvegardes', label: tr(lang, 'Sauvegardes', 'النسخ الاحتياطي'), icon: HardDrive },
              ].map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;

                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3.5 py-2 rounded-full text-xs font-bold transition flex items-center space-x-1.5 shrink-0 cursor-pointer ${
                      isActive
                        ? 'erp-pill-cta text-white shadow-lg shadow-violet-950/50'
                        : 'text-violet-200/75 hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-violet-300/12'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-violet-300/75'}`} />
                    <span>{tab.label}</span>
                    {tab.badge !== undefined && (
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono tabular-nums ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-white/[0.08] text-violet-200 border border-violet-300/15'
                        }`}
                      >
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </nav>

      {/* Contenu Principal */}
      <main className={`flex-1 max-w-7xl w-full mx-auto px-2.5 sm:px-4 pt-3 md:pt-0 ${embeddedInErp ? 'pb-6' : 'pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] md:pb-6'}`}>
        {activeTab === 'dashboard' && (
          <Dashboard
            cuvesDetails={cuvesDetails}
            mouvements={mouvements}
            clients={clients}
            clientBalances={clientBalances}
            onOpenEntreeForCuve={(cid) => openEntree(cid)}
            onOpenSortieForClient={(clid) => openSortie(clid)}
            onOpenEntree={() => openEntree()}
            onOpenSortie={() => openSortie()}
            onOpenTransfert={() => openTransfert()}
            onOpenPropertyTransfer={() => openPropertyTransfer()}
            onPrintBon={(m) => openReceipt(m, true)}
            onSelectTab={setActiveTab}
            canCreateStock={canCreateStock}
            settings={settings}
            lang={lang}
          />
        )}

        {activeTab === 'cuves' && (
          <CuvesManager
            cuvesDetails={cuvesDetails}
            mouvements={mouvements}
            clients={clients}
            onAddCuve={handleAddCuve}
            onEditCuve={handleEditCuve}
            onToggleActive={handleToggleCuve}
            onDeleteCuve={handleDeleteCuve}
            onOpenTransfertForCuve={(cid) => openTransfert(cid)}
            onOpenEntreeForCuve={(cid) => openEntree(cid)}
            onOpenPropertyTransfer={(cid, clid) => openPropertyTransfer(cid, clid)}
            canCreateCuve={canCreateStock}
            canEditCuve={canEditStock}
            canDeleteCuve={canDeleteStock}
            canOperateStock={canCreateStock}
            settings={settings}
            lang={lang}
          />
        )}

        {activeTab === 'clients' && (
          <ClientsManager
            clients={clients}
            clientBalances={clientBalances}
            cuves={cuves}
            mouvements={mouvements}
            onAddClient={handleAddClient}
            onUpdateClient={handleUpdateClient}
            onDeleteClient={handleDeleteClient}
            onToggleClientActive={handleToggleClientActive}
            onOpenEntreeForClient={(clid) => openEntree(undefined, clid)}
            onOpenSortieForClient={(clid) => openSortie(clid)}
            onPrintBon={(m) => openReceipt(m, true)}
            canCreateClient={canCreateClients}
            canEditClient={canEditClients}
            canDeleteClient={canDeleteClients}
            canOperateStock={canCreateStock}
            settings={settings}
            lang={lang}
          />
        )}

        {activeTab === 'historique' && (
          <HistoryAudit
            mouvements={mouvements}
            clients={clients}
            cuves={cuves}
            auditLogs={auditLogs}
            currentUser={currentUser}
            canEditEntree={canEditStock}
            canDeleteMouvement={canDeleteStock}
            onAnnulerMouvement={handleAnnulerMouvement}
            onSupprimerMouvement={handleSupprimerMouvement}
            onModifierEntree={handleModifierEntree}
            onPrintBon={(m) => openReceipt(m, true)}
            settings={settings}
            lang={lang}
          />
        )}

        {activeTab === 'rapports' && (
          <ReportsManager
            cuvesDetails={cuvesDetails}
            cuves={cuves}
            clients={clients}
            mouvements={mouvements}
            onPrintBon={(m) => openReceipt(m, true)}
            settings={settings}
            lang={lang}
          />
        )}

        {activeTab === 'sauvegardes' && (
          <BackupManager
            backups={backups}
            onCreateBackup={(desc) => {
              const b = dbService.createAutomaticSnapshot(desc);
              refreshState();
              return b;
            }}
            onRestoreSnapshot={handleRestoreSnapshot}
            onRestoreJSON={handleRestoreJSON}
            onExportSQLiteScript={() => dbService.genererExportSQLiteSQL()}
            onExportFullErpJSON={onExportFullErpJSON}
            onResetData={() => {
              refreshState();
            }}
            settings={settings}
            lang={lang}
          />
        )}
      </main>

      {/* Modales Opérations Cuves */}
      <MovementEntryModal
        isOpen={isEntryModalOpen}
        onClose={() => setIsEntryModalOpen(false)}
        cuvesDetails={cuvesDetails}
        clients={clients}
        initialCuveId={preSelectedCuveId}
        initialClientId={preSelectedClientId}
        currentUser={currentUser}
        onSubmit={async (params) => {
          const mouv = await dbService.enregistrerEntree(params);
          refreshState();
          onDataMutated?.();
          return mouv;
        }}
        onOpenReceipt={(m) => openReceipt(m, false)}
        settings={settings}
        lang={lang}
      />

      <MovementExitModal
        isOpen={isExitModalOpen}
        onClose={() => setIsExitModalOpen(false)}
        cuvesDetails={cuvesDetails}
        clients={clients}
        clientBalances={clientBalances}
        initialClientId={preSelectedClientId}
        currentUser={currentUser}
        onSubmit={async (params) => {
          const mouv = await dbService.enregistrerSortie(params);
          refreshState();
          onDataMutated?.();
          return mouv;
        }}
        onOpenReceipt={(m) => openReceipt(m, false)}
        settings={settings}
        lang={lang}
      />

      <MovementTransferModal
        isOpen={isTransferModalOpen}
        onClose={() => setIsTransferModalOpen(false)}
        cuvesDetails={cuvesDetails}
        clients={clients}
        clientBalances={clientBalances}
        initialCuveSourceId={preSelectedCuveId}
        currentUser={currentUser}
        onSubmit={async (params) => {
          const res = await dbService.enregistrerTransfert(params);
          refreshState();
          onDataMutated?.();
          return res;
        }}
        onOpenReceipt={(m) => openReceipt(m, false)}
        settings={settings}
        lang={lang}
      />

      <PropertyTransferModal
        isOpen={isPropertyTransferModalOpen}
        onClose={() => setIsPropertyTransferModalOpen(false)}
        cuvesDetails={cuvesDetails}
        clients={clients}
        initialCuveId={propertyTransferCuveId}
        initialSourceClientId={propertyTransferClientId}
        currentUser={currentUser}
        onSubmit={async (params) => {
          const res = await dbService.enregistrerTransfertPropriete(params);
          refreshState();
          onDataMutated?.();
          showToast(
            tr(
              lang,
              `Transfert de propriété effectué (${params.quantite} L).`,
              `تم تحويل الملكية بنجاح (${params.quantite} لتر).`
            ),
            'success'
          );
          return res;
        }}
        onOpenReceipt={(m) => openReceipt(m, false)}
        settings={settings}
        lang={lang}
      />

      <ReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        movement={receiptMovement}
        clients={clients}
        cuves={cuves}
        settings={settings}
        isDuplicate={isDuplicateReceipt}
        lang={lang}
      />

      {/* Barre de Navigation Mobile Stock (only standalone) */}
      {!embeddedInErp && (
        <MobileNavigation
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          currentUser={currentUser}
          onLogout={onLogout}
          onOpenEntree={() => openEntree()}
          onOpenSortie={() => openSortie()}
          onOpenTransfert={() => openTransfert()}
          onOpenPropertyTransfer={() => openPropertyTransfer()}
          onOpenSettings={() => setActiveTab('sauvegardes')}
          onQuickBackup={handleQuickBackup}
          canCreateStock={canCreateStock}
          settings={settings}
          cuvesCount={cuves.length}
          clientsCount={clients.length}
          mouvementsCount={mouvements.length}
          lang={lang}
        />
      )}

      {/* Toast Synchronisation */}
      {refreshToast && (
        <ModalPortal lockScroll={false}>
          <div
            className={`fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:bottom-6 right-4 md:right-6 z-[55] max-w-[calc(100vw-2rem)] px-4 py-3 rounded-2xl shadow-2xl border backdrop-blur-xl text-xs font-bold flex items-center gap-2.5 transition-all duration-300 ${
              refreshToast.type === 'success'
                ? 'bg-emerald-950/90 text-emerald-100 border-emerald-400/30'
                : 'bg-[#1c1730]/95 text-violet-100 border-violet-300/20'
            }`}
          >
            <CheckCircle
              className={`w-4 h-4 shrink-0 ${
                refreshToast.type === 'success' ? 'text-emerald-400' : 'text-sky-400'
              }`}
            />
            <span>{refreshToast.message}</span>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
