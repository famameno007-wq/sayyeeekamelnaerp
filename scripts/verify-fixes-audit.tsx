import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { generateEntityUuid, isValidUuidString } from '../src/lib/uuid';
import {
  UNPAID_CONFIRM_ERROR_AR,
  UNPAID_CONFIRM_ERROR_FR,
  formatTriturationConfirmError,
  validateMalaxeurNumber,
  findActiveMalaxeurConflict,
  getMalaxeurConflictMessage,
  checkBatchPaymentEligibility,
  getClientAutocompleteSuggestions,
  filterProductionBatchesHistory,
  sortProductionBatchesHistory,
} from '../src/lib/triturationWorkflow';
import { computeOilConversionAndYields, OIL_KG_TO_LITRES_FACTOR } from '../src/lib/supabase';
import { dbService, StorageService } from '../src/services/db';
import { MalaxageModal } from '../src/components/ProductionModule/MalaxageModal';
import { ProductionEntryModal } from '../src/components/ProductionModule/ProductionEntryModal';
import { ProductionQueue } from '../src/components/ProductionModule/ProductionQueue';
import { SettingsView } from '../src/components/SettingsModule/SettingsView';
import { DEFAULT_UI_PREFERENCES } from '../src/lib/preferences';
import { UsersPermissionsManager } from '../src/components/SettingsModule/UsersPermissionsManager';
import { MovementEntryModal } from '../src/components/MovementEntryModal';
import { OliverpaSocialLinks } from '../src/components/OliverpaSocialLinks';
import { ReportsManager } from '../src/components/ReportsManager';
import { BackupManager } from '../src/components/BackupManager';
import {
  MalaxeurAssignment,
  OliveReception,
  ProductionBatch,
} from '../src/types/production';
import { AppSettings, UserProfile } from '../src/types/stock';

async function run() {
  StorageService.isTestMode = true;
  console.log('=== AUDIT & FIXES VERIFICATION SUITE (PARTS 1 TO 5) ===');

  // --------------------------------------------------------------------------
  // PART 1: UUID COMPLIANCE & MIGRATION 010 SAFETY RULES
  // --------------------------------------------------------------------------
  for (let i = 0; i < 20; i++) {
    const id = generateEntityUuid();
    assert.equal(isValidUuidString(id), true, `Generated ID must be valid RFC-4122 UUID: ${id}`);
  }
  assert.equal(isValidUuidString('log-123456'), false);
  assert.equal(isValidUuidString('pay-abc'), false);
  assert.equal(isValidUuidString('cli-huilerie-propre'), false);

  const filesWithoutPrefixedIds = [
    'api/admin/users.ts',
    'api/movement.ts',
    'src/services/db.ts',
    'src/lib/supabase.ts',
  ];
  for (const filePath of filesWithoutPrefixedIds) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      /`(log|op-api|tm-api|cli|cuve|op|mov|mod|pay|bpay|vpay)-/.test(src),
      false,
      `${filePath} must not generate prefixed ID strings`
    );
  }
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  assert.equal(appSrc.includes('cli-huilerie-propre'), false, 'App.tsx must not hardcode cli-huilerie-propre');
  assert.equal(appSrc.includes('paymentSubmitLockRef'), true, 'App.tsx must guard reception payment against double-click');
  assert.equal(appSrc.includes('confirmBatchLockRef'), true, 'App.tsx must guard batch confirmation against double-click');

  const migrationSql = fs.readFileSync(
    'supabase/migrations/010_trituration_malaxeur_and_uuid_fix.sql',
    'utf8'
  );
  assert.equal(
    /ALTER\s+TABLE[^;]*TYPE\s+TEXT\b/i.test(migrationSql),
    false,
    'Migration 010 must NEVER alter UUID columns to TEXT'
  );
  const dropConstraintMatches = migrationSql.match(/DROP\s+CONSTRAINT[^\n;]*/gi) || [];
  assert.equal(
    dropConstraintMatches.every((m) => m.includes('v_constraint_name')),
    true,
    'Migration 010 must NEVER drop PK or FK constraints (only safely expands status CHECK constraint)'
  );
  assert.equal(migrationSql.includes('_col_is_uuid'), true);
  assert.equal(migrationSql.includes('uq_malaxeur_single_active'), true);
  assert.equal(migrationSql.includes('uq_malaxeur_active_reception'), true);
  assert.equal(migrationSql.includes(UNPAID_CONFIRM_ERROR_AR), true);
  console.log('✓ [Part 1] Conformité UUID, verrou double-clic & Migration 010 validées.');

  // --------------------------------------------------------------------------
  // PART 2: TRITURATION WORKFLOW (MALAXAGE -> EN COURS -> SAISIE HUILE -> HISTORIQUE)
  // --------------------------------------------------------------------------
  assert.equal(validateMalaxeurNumber('1'), 1);
  assert.equal(validateMalaxeurNumber('5'), 5);
  assert.equal(validateMalaxeurNumber('12'), 12);
  assert.equal(validateMalaxeurNumber('0'), null);
  assert.equal(validateMalaxeurNumber('-3'), null);
  assert.equal(validateMalaxeurNumber('abc'), null);

  const clientAReception: OliveReception = {
    id: generateEntityUuid(),
    ticket_number: 'BON-OLV-2026-0101',
    date: '2026-12-01',
    party_id: generateEntityUuid(),
    party_name: 'Mohamed Salah',
    party_code: 'CLI-001',
    gross_weight_kg: 1200,
    tare_weight_kg: 200,
    net_weight_kg: 1000,
    milling_fee_per_kg: 0.2,
    total_milling_fee_tnd: 200,
    paid_amount_tnd: 0,
    remaining_amount_tnd: 200,
    payment_status: 'IMPAYE',
    status: 'EN_COURS',
    operator: 'Admin',
    created_at: '2026-12-01T08:30:00Z',
  };

  const clientBReception: OliveReception = {
    id: generateEntityUuid(),
    ticket_number: 'BON-OLV-2026-0102',
    date: '2026-12-01',
    party_id: generateEntityUuid(),
    party_name: 'Ali Ben Salem',
    party_code: 'CLI-002',
    gross_weight_kg: 900,
    tare_weight_kg: 100,
    net_weight_kg: 800,
    milling_fee_per_kg: 0.2,
    total_milling_fee_tnd: 160,
    paid_amount_tnd: 160,
    remaining_amount_tnd: 0,
    payment_status: 'PAYE',
    status: 'EN_FILE',
    operator: 'Admin',
    created_at: '2026-12-01T09:00:00Z',
  };

  const activeMalaxeur1: MalaxeurAssignment = {
    id: generateEntityUuid(),
    malaxeur_number: 1,
    reception_id: clientAReception.id,
    reception_ticket: clientAReception.ticket_number,
    party_id: clientAReception.party_id,
    party_name: clientAReception.party_name,
    status: 'ACTIVE',
    assigned_at: '2026-12-01T08:35:00Z',
    assigned_by: 'Admin',
    created_at: '2026-12-01T08:35:00Z',
  };

  const conflict = findActiveMalaxeurConflict([activeMalaxeur1], 1, clientBReception.id);
  assert.equal(conflict?.party_name, 'Mohamed Salah');
  assert.equal(
    getMalaxeurConflictMessage('Mohamed Salah', 'ar'),
    'هذا المعلف مستعمل حالياً من طرف العميل Mohamed Salah. هل خرجت العجينة الخاصة بهذا العميل من هذا المعلف؟'
  );

  const malaxageHtml = renderToStaticMarkup(
    React.createElement(MalaxageModal, {
      reception: clientBReception,
      activeAssignments: [activeMalaxeur1],
      lang: 'fr',
      onClose: () => {},
      onAssignMalaxeur: async () => ({
        conflict: false,
        malaxeur_number: 5,
      }),
    })
  );
  assert.equal(malaxageHtml.includes('Ali Ben Salem'), true);
  assert.equal(malaxageHtml.includes('BON-OLV-2026-0102'), true);
  assert.equal(malaxageHtml.includes('N° 1 · Mohamed Salah'), true);

  // Conversion 1 kg = 1.1 L & En cours preservation check
  const oilCalc = computeOilConversionAndYields(1000, 150, 'KG');
  assert.equal(OIL_KG_TO_LITRES_FACTOR, 1.1);
  assert.equal(oilCalc.oil_quantity_kg, 150);
  assert.equal(oilCalc.oil_quantity_litres, 165);
  assert.equal(oilCalc.yield_percentage, 15);
  assert.equal(oilCalc.yield_litres_per_100kg, 16.5);

  const entryHtml = renderToStaticMarkup(
    React.createElement(ProductionEntryModal, {
      reception: clientAReception,
      malaxeurNumber: 4,
      currentOperator: 'Admin',
      lang: 'fr',
      onClose: () => {},
      onSubmit: async () => {},
    })
  );
  assert.equal(entryHtml.includes('Malaxeur N° 4'), true);

  // Payment gating before Historique Confirmation
  const unpaidBatch: ProductionBatch = {
    id: generateEntityUuid(),
    ticket_number: 'LOT-TRT-2026-0501',
    reception_id: clientAReception.id,
    reception_ticket: clientAReception.ticket_number,
    party_id: clientAReception.party_id,
    party_name: 'Mohamed Salah',
    malaxeur_number: 1,
    malaxeur_assigned_at: '2026-12-01T08:35:00Z',
    malaxeur_status: 'ACTIVE',
    olives_net_kg: 1000,
    oil_input_unit: 'KG',
    oil_quantity_entered: 200,
    oil_density: 1.1,
    oil_quantity_kg: 200,
    oil_quantity_litres: 220,
    yield_percentage: 20,
    yield_litres_per_100kg: 22,
    grignons_estimated_kg: 450,
    milling_fee_rate: 0.2,
    milling_fee_mode: 'ESPECES',
    milling_fee_total_tnd: 200,
    milling_fee_paid: false,
    status: 'EN_COURS',
    is_confirmed: false,
    oil_destination: 'NON_DEFINI',
    started_at: '2026-12-01T08:35:00Z',
    operator: 'Admin',
    created_at: '2026-12-01T08:35:00Z',
  };

  const blockedCheckFr = checkBatchPaymentEligibility(
    unpaidBatch,
    [clientAReception, clientBReception],
    'fr'
  );
  assert.equal(blockedCheckFr.eligible, false);
  assert.equal(blockedCheckFr.errorMessage, UNPAID_CONFIRM_ERROR_FR);

  const blockedCheckAr = checkBatchPaymentEligibility(
    unpaidBatch,
    [clientAReception, clientBReception],
    'ar'
  );
  assert.equal(blockedCheckAr.eligible, false);
  assert.equal(blockedCheckAr.errorMessage, UNPAID_CONFIRM_ERROR_AR);
  assert.equal(
    formatTriturationConfirmError(UNPAID_CONFIRM_ERROR_AR, 'fr'),
    UNPAID_CONFIRM_ERROR_FR
  );
  assert.equal(
    formatTriturationConfirmError(UNPAID_CONFIRM_ERROR_FR, 'ar'),
    UNPAID_CONFIRM_ERROR_AR
  );

  const paidBatch: ProductionBatch = {
    ...unpaidBatch,
    id: generateEntityUuid(),
    ticket_number: 'LOT-TRT-2026-0502',
    reception_id: clientBReception.id,
    reception_ticket: clientBReception.ticket_number,
    party_id: clientBReception.party_id,
    party_name: 'Ali Ben Salem',
    milling_fee_paid: true,
    started_at: '2026-12-02T10:15:00Z',
    created_at: '2026-12-02T10:15:00Z',
  };
  const allowedCheck = checkBatchPaymentEligibility(paidBatch, [clientAReception, clientBReception]);
  assert.equal(allowedCheck.eligible, true);
  console.log('✓ [Part 2] Workflow Malaxage -> En cours -> Saisie Huile -> Historique Confirmer (blocage impayé) validé.');

  // --------------------------------------------------------------------------
  // PART 3: HISTORIQUE PREFIX AUTOCOMPLETE & OPTIONAL DATE FILTER
  // --------------------------------------------------------------------------
  const thirdBatch: ProductionBatch = {
    ...paidBatch,
    id: generateEntityUuid(),
    party_name: 'Mohamed Amine',
    started_at: '2026-12-01T14:00:00Z',
    created_at: '2026-12-01T14:00:00Z',
  };
  const historyList = [unpaidBatch, paidBatch, thirdBatch];

  const mohSuggestions = getClientAutocompleteSuggestions(historyList, 'Moh');
  assert.deepEqual(mohSuggestions, ['Mohamed Amine', 'Mohamed Salah']);
  assert.equal(getClientAutocompleteSuggestions(historyList, 'Sal').length, 0, 'Must match prefix, not substring');

  const filteredByPrefix = filterProductionBatchesHistory(historyList, { clientQuery: 'Moh' });
  assert.equal(filteredByPrefix.length, 2);

  const filteredByPrefixAndDate = filterProductionBatchesHistory(historyList, {
    clientQuery: 'moh',
    dateFilter: '2026-12-01',
  });
  assert.equal(filteredByPrefixAndDate.length, 2);

  const filteredAllNoFilters = filterProductionBatchesHistory(historyList, {
    clientQuery: '',
    dateFilter: '',
  });
  assert.equal(filteredAllNoFilters.length, 3);

  // Issue 3: Two-group sorting (unconfirmed oldest->newest at top, confirmed newest->oldest at bottom)
  const uncOld = {
    ...unpaidBatch,
    id: generateEntityUuid(),
    ticket_number: 'LOT-UNC-OLD',
    is_confirmed: false,
    started_at: '2026-12-01T07:00:00Z',
  };
  const uncNew = {
    ...unpaidBatch,
    id: generateEntityUuid(),
    ticket_number: 'LOT-UNC-NEW',
    is_confirmed: false,
    started_at: '2026-12-03T11:00:00Z',
  };
  const confOlder = {
    ...paidBatch,
    id: generateEntityUuid(),
    ticket_number: 'LOT-CONF-OLD',
    is_confirmed: true,
    confirmed_at: '2026-12-01T15:00:00Z',
  };
  const confRecent = {
    ...paidBatch,
    id: generateEntityUuid(),
    ticket_number: 'LOT-CONF-NEW',
    is_confirmed: true,
    confirmed_at: '2026-12-04T16:30:00Z',
  };
  const sortedBatches = sortProductionBatchesHistory([
    confOlder,
    uncNew,
    confRecent,
    uncOld,
  ]);
  assert.deepEqual(
    sortedBatches.map((b) => b.ticket_number),
    ['LOT-UNC-OLD', 'LOT-UNC-NEW', 'LOT-CONF-NEW', 'LOT-CONF-OLD']
  );

  const queueComponentHtml = renderToStaticMarkup(
    React.createElement(ProductionQueue, {
      queueReceptions: [clientBReception],
      inProgressReceptions: [clientAReception],
      allReceptions: [clientAReception, clientBReception],
      productionBatches: historyList,
      malaxeurAssignments: [activeMalaxeur1],
      canCreate: true,
      canEdit: true,
      canConfirm: true,
      canExport: true,
      lang: 'fr',
      onOpenMalaxage: () => {},
      onStartOilEntry: () => {},
      onConfirmBatch: async () => {},
      onPrintBatch: () => {},
      onExportExcel: () => {},
    })
  );
  assert.equal(queueComponentHtml.includes('Malaxage'), true);
  console.log('✓ [Part 3] Recherche préfixe client (autocomplete) & filtre date optionnel validés.');

  // --------------------------------------------------------------------------
  // PART 4: SETTINGS BLACK SCREEN HARDENING
  // --------------------------------------------------------------------------
  const adminProfile: UserProfile = {
    id: generateEntityUuid(),
    auth_user_id: generateEntityUuid(),
    email: 'admin@huilerie-jemai.tn',
    username: 'admin',
    display_name: 'Admin Test',
    role: 'admin',
    phone: null,
    is_active: true,
    permissions: {} as any,
  };
  const malformedSettings = {
    company_name: 'Huilerie Jemai',
    arabic_subtitle: 'معصرة جماعي',
    phone: '55111222',
    address: 'Mahdia',
    threshold: 85,
    settings_json: null,
  } as unknown as AppSettings;

  // Should NOT crash even with malformed object details or null timestamp
  const malformedLogs = [
    {
      id: generateEntityUuid(),
      timestamp: 'not-a-date',
      user: { nested: 'obj' } as any,
      module: 'SETTINGS',
      action: 'TEST',
      details: { foo: 'bar' } as any,
    },
  ];
  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: malformedSettings,
      currentProfile: adminProfile,
      isOnline: true,
      auditLogs: malformedLogs,
      lang: 'fr',
      savedUiPrefs: DEFAULT_UI_PREFERENCES,
      previewUiPrefs: null,
      onPreviewAppearance: () => {},
      onSaveAppearance: () => {},
      onSelectLanguage: () => {},
      onSaveSettings: () => {},
      onSyncSupabase: () => {},
    })
  );
  assert.equal(settingsHtml.includes('Huilerie Jemai'), true);
  assert.equal(settingsHtml.replace(/&quot;/g, '"').includes('{"foo":"bar"}'), true);
  assert.equal(settingsHtml.includes("Banc d'Essai"), false);
  assert.equal(settingsHtml.includes('Base de Données Cloud Synchronisée'), false);
  const settingsArHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: malformedSettings,
      currentProfile: adminProfile,
      isOnline: true,
      auditLogs: malformedLogs,
      lang: 'ar',
      savedUiPrefs: DEFAULT_UI_PREFERENCES,
      previewUiPrefs: null,
      onPreviewAppearance: () => {},
      onSaveAppearance: () => {},
      onSelectLanguage: () => {},
      onSaveSettings: () => {},
      onSyncSupabase: () => {},
    })
  );
  assert.equal(settingsArHtml.includes('اختبارات النظام'), false);
  assert.equal(settingsArHtml.includes('قاعدة البيانات السحابية المتزامنة'), false);

  const usersHtml = renderToStaticMarkup(
    React.createElement(UsersPermissionsManager, {
      currentProfile: adminProfile,
      lang: 'fr',
    })
  );
  assert.equal(usersHtml.includes('Gestion des Comptes Utilisateurs'), true);
  console.log('✓ [Part 4] Module Paramètres protégé contre les crashs React (logs/JSON malformés).');

  // --------------------------------------------------------------------------
  // PART 5: STOCKAGE ENTRÉE D'HUILE VALIDATION & ASYNC SELECTION
  // --------------------------------------------------------------------------
  await assert.rejects(
    async () =>
      dbService.enregistrerEntree({
        clientId: 'cli-1',
        cuveId: '',
        quantite: 100,
        utilisateur: 'Admin',
      }),
    /L'identifiant de la cuve ou le lot est obligatoire/i
  );

  const validCuve =
    dbService.getCuves().find((c) => c.active) ||
    dbService.ajouterCuve('P-TEST-AUDIT', 'Cuve Audit', 5000, 'Test audit');
  await assert.rejects(
    async () =>
      dbService.enregistrerEntree({
        clientId: '',
        cuveId: validCuve.id,
        quantite: 100,
        utilisateur: 'Admin',
      }),
    /Client \/ Déposant introuvable/i
  );

  const entryModalHtml = renderToStaticMarkup(
    React.createElement(MovementEntryModal, {
      isOpen: true,
      onClose: () => {},
      cuvesDetails: [],
      clients: [],
      currentUser: {
        id: adminProfile.id,
        nomAffiche: 'Admin',
        role: 'admin',
      } as any,
      onSubmit: () => {
        throw new Error('Should not be submitted when disabled');
      },
      onOpenReceipt: () => {},
      settings: {
        nomEntreprise: 'Huilerie Jemai',
        sousTitreArabe: 'معصرة جماعي',
        contactTelephone: '55111222',
        adresse: 'Mahdia',
        precisionDecimales: 2,
        unite: 'Litres',
        alertSeuilRemplissage: 85,
        logoUrl: undefined,
      },
      lang: 'fr',
    })
  );
  assert.equal(entryModalHtml.includes('Aucun client disponible'), true);
  assert.equal(entryModalHtml.includes('Aucune cuve active disponible'), true);
  console.log('✓ [Part 5] Validation stricte Stockage & synchronisation asynchrone validées.');

  // --------------------------------------------------------------------------
  // PART 6: AUDIT REMEDIATION + SOCIAL/EMAIL LINKS + HIDDEN TEST/CLOUD CARDS
  // --------------------------------------------------------------------------
  for (const variant of ['navbar', 'sidebar', 'login'] as const) {
    const socialHtml = renderToStaticMarkup(
      React.createElement(OliverpaSocialLinks, { variant, lang: 'fr' })
    );
    assert.equal(socialHtml.includes('https://www.instagram.com/oliverpa.1'), true);
    assert.equal(socialHtml.includes('https://www.facebook.com/oliverrpa1'), true);
    assert.equal(socialHtml.includes('mailto:contact@oliverpa.pro'), true);
    assert.equal(socialHtml.includes('contact@oliverpa.pro'), true);
  }

  const migration011 = fs.readFileSync('supabase/migrations/011_tenant_isolation_and_audit_fixes.sql', 'utf8');
  assert.equal(migration011.includes('current_huilerie_id'), true);
  assert.equal(migration011.includes('AS RESTRICTIVE'), true);
  assert.equal(migration011.includes('public.record_audit_log'), true);

  const reportsSrc = fs.readFileSync('src/components/ReportsManager.tsx', 'utf8');
  assert.equal(reportsSrc.includes('getLocalTodayIsoDate'), true);
  assert.equal(reportsSrc.includes('setSelectedClientId(clients[0].id)'), true);
  assert.equal(reportsSrc.includes('setSelectedCuveId(cuves[0].id)'), true);

  const backupHtml = renderToStaticMarkup(
    React.createElement(BackupManager, {
      backups: [],
      onCreateBackup: () => ({} as any),
      onRestoreSnapshot: () => {},
      onRestoreJSON: () => {},
      onExportSQLiteScript: () => '',
      onExportFullErpJSON: () => '{}',
      onResetData: () => {},
      settings: {
        nomEntreprise: 'Huilerie Jemai',
        sousTitreArabe: 'معصرة جماعي',
        contactTelephone: '55111222',
        adresse: 'Mahdia',
        precisionDecimales: 2,
        unite: 'Litres',
        alertSeuilRemplissage: 85,
      },
      lang: 'fr',
    })
  );
  assert.equal(backupHtml.includes('Exporter Backup Complet ERP (.json)'), true);

  const reportsHtml = renderToStaticMarkup(
    React.createElement(ReportsManager, {
      cuvesDetails: [],
      cuves: [],
      clients: [],
      mouvements: [],
      onPrintBon: () => {},
      settings: {
        nomEntreprise: 'Huilerie Jemai',
        sousTitreArabe: 'معصرة جماعي',
        contactTelephone: '55111222',
        adresse: 'Mahdia',
        precisionDecimales: 2,
        unite: 'Litres',
        alertSeuilRemplissage: 85,
      },
      lang: 'fr',
    })
  );
  assert.equal(reportsHtml.includes('Situation Globale'), true);
  console.log('✓ [Part 6] Liens FB/IG/Email, masquage Banc d’Essai/Cloud, dates locales & isolation multi-huilerie validés.');

  console.log('=== ALL 6 AUDIT & FIX SUITES PASSED SUCCESSFULLY ===');
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
