import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_MALAXEURS,
  deriveEffectiveActiveMalaxeurAssignments,
  findActiveMalaxeurConflicts,
  formatMalaxeurDisplay,
  formatMalaxeursDisplay,
  getNextMalaxeurNumber,
  normalizeMalaxeurNumbers,
  normalizeMalaxeursList,
  parseMalaxeurNumbersFromBatch,
  resolveConfiguredMalaxeurs,
} from '../src/lib/triturationWorkflow';
import { filterAndRankParties } from '../src/components/OlivesModule/SearchablePartySelect';
import type { Party } from '../src/types/stock';

// 1. Default malaxeurs when not yet configured
const fallbackList = resolveConfiguredMalaxeurs(null);
assert.equal(fallbackList.length, 4);
assert.deepEqual(
  fallbackList.map((m) => m.number),
  [1, 2, 3, 4]
);

// 2. Preserves explicit saved list from settings_json.malaxeurs (including custom names & unsorted order)
const fromJson = resolveConfiguredMalaxeurs({
  settings_json: {
    malaxeurs: [
      { number: 5, name: 'Ligne Nord' },
      { number: 2, name: 'Malaxeur 2' },
      { number: 2, name: 'Duplicate should be ignored' },
      { number: 0, name: 'Invalid zero' },
      { number: -3, name: 'Invalid negative' },
      { number: 8, name: '' },
    ],
  },
});
assert.deepEqual(fromJson, [
  { number: 2, name: 'Malaxeur 2' },
  { number: 5, name: 'Ligne Nord' },
  { number: 8, name: 'Malaxeur 8' },
]);

// 3. Preserves explicit empty list []
const emptySaved = resolveConfiguredMalaxeurs({
  malaxeurs: [],
});
assert.deepEqual(emptySaved, []);

// 4. normalizeMalaxeursList accepts plain numbers or objects
assert.deepEqual(normalizeMalaxeursList([3, 1, '7']), [
  { number: 1, name: 'Malaxeur 1' },
  { number: 3, name: 'Malaxeur 3' },
  { number: 7, name: 'Malaxeur 7' },
]);

// 5. getNextMalaxeurNumber & formatMalaxeurDisplay
assert.equal(getNextMalaxeurNumber([]), 1);
assert.equal(getNextMalaxeurNumber(DEFAULT_MALAXEURS), 5);
assert.equal(getNextMalaxeurNumber(fromJson), 9);

assert.equal(formatMalaxeurDisplay(2, fromJson, 'fr'), 'Malaxeur N° 2');
assert.equal(formatMalaxeurDisplay(5, fromJson, 'fr'), 'N° 5 · Ligne Nord');
assert.equal(formatMalaxeurDisplay(null, fromJson, 'fr'), 'Non assigné');

// 5b. Multi-malaxeur helpers (2 to 5+ malaxeurs per client)
assert.deepEqual(normalizeMalaxeurNumbers([5, 2, 2, 1, 0, -1, 4]), [1, 2, 4, 5]);
assert.equal(formatMalaxeursDisplay([1, 2, 5], fromJson, 'fr'), 'Malaxeurs N° 1, 2, 5');
assert.equal(formatMalaxeursDisplay([5], fromJson, 'fr'), 'N° 5 · Ligne Nord');
assert.equal(formatMalaxeursDisplay([], fromJson, 'fr'), 'Non assigné');

assert.deepEqual(
  parseMalaxeurNumbersFromBatch({
    malaxeur_number: 1,
    malaxeur_numbers: [1, 2, 5],
    press_line: 'Malaxeurs 1, 2, 5',
  }),
  [1, 2, 5]
);
assert.deepEqual(
  parseMalaxeurNumbersFromBatch({
    malaxeur_number: 1,
    press_line: 'Malaxeurs 1, 3, 4',
  }),
  [1, 3, 4]
);

const sampleConflicts = findActiveMalaxeurConflicts(
  [
    {
      id: 'a1',
      malaxeur_number: 1,
      reception_id: 'rec-other-1',
      reception_ticket: 'BON-1',
      party_id: 'p1',
      party_name: 'Client A',
      status: 'ACTIVE',
      assigned_at: '2026-12-01T08:00:00Z',
      assigned_by: 'Admin',
      created_at: '2026-12-01T08:00:00Z',
    },
    {
      id: 'a2',
      malaxeur_number: 2,
      reception_id: 'rec-self',
      reception_ticket: 'BON-2',
      party_id: 'p2',
      party_name: 'Client B',
      status: 'ACTIVE',
      assigned_at: '2026-12-01T08:00:00Z',
      assigned_by: 'Admin',
      created_at: '2026-12-01T08:00:00Z',
    },
    {
      id: 'a3',
      malaxeur_number: 4,
      reception_id: 'rec-other-2',
      reception_ticket: 'BON-3',
      party_id: 'p3',
      party_name: 'Client C',
      status: 'ACTIVE',
      assigned_at: '2026-12-01T08:00:00Z',
      assigned_by: 'Admin',
      created_at: '2026-12-01T08:00:00Z',
    },
  ],
  [1, 2, 3, 4],
  'rec-self'
);
assert.deepEqual(
  sampleConflicts.map((c) => c.malaxeur_number),
  [1, 4]
);

// 5c. deriveEffectiveActiveMalaxeurAssignments fallback when malaxeur_assignments is empty or partial
const derivedEffective = deriveEffectiveActiveMalaxeurAssignments(
  [
    {
      id: 'ma-1',
      malaxeur_number: 1,
      reception_id: 'rec-1',
      reception_ticket: 'BON-OLV-1',
      party_id: 'p1',
      party_name: 'Client Un',
      status: 'ACTIVE',
      assigned_at: '2026-12-13T08:00:00Z',
      assigned_by: 'Admin',
      created_at: '2026-12-13T08:00:00Z',
    },
  ],
  [
    {
      id: 'batch-1',
      ticket_number: 'BON-PRD-1',
      reception_id: 'rec-1',
      reception_ticket: 'BON-OLV-1',
      party_id: 'p1',
      party_name: 'Client Un',
      olives_net_kg: 1000,
      press_line: 'Malaxeurs 1, 3',
      oil_input_unit: 'KG',
      oil_quantity_entered: 0,
      oil_density: 1.1,
      oil_quantity_kg: 0,
      oil_quantity_litres: 0,
      yield_percentage: 0,
      yield_litres_per_100kg: 0,
      grignons_estimated_kg: 450,
      milling_fee_rate: 0.2,
      milling_fee_mode: 'ESPECES',
      milling_fee_total_tnd: 200,
      milling_fee_paid: false,
      operator: 'Admin',
      status: 'EN_COURS',
      started_at: '2026-12-13T08:00:00Z',
      is_confirmed: false,
      oil_destination: 'NON_DEFINI',
      created_at: '2026-12-13T08:00:00Z',
    },
    {
      id: 'batch-confirmed',
      ticket_number: 'BON-PRD-2',
      reception_id: 'rec-2',
      reception_ticket: 'BON-OLV-2',
      party_id: 'p2',
      party_name: 'Client Deux',
      olives_net_kg: 800,
      press_line: 'Malaxeurs 2, 4',
      oil_input_unit: 'KG',
      oil_quantity_entered: 150,
      oil_density: 1.1,
      oil_quantity_kg: 150,
      oil_quantity_litres: 165,
      yield_percentage: 18.75,
      yield_litres_per_100kg: 20.6,
      grignons_estimated_kg: 360,
      milling_fee_rate: 0.2,
      milling_fee_mode: 'ESPECES',
      milling_fee_total_tnd: 160,
      milling_fee_paid: true,
      operator: 'Admin',
      status: 'CONFIRME',
      started_at: '2026-12-13T07:00:00Z',
      is_confirmed: true,
      oil_destination: 'SORTIE_CLIENT',
      created_at: '2026-12-13T07:00:00Z',
    },
  ]
);
assert.deepEqual(
  derivedEffective.map((a) => ({ num: a.malaxeur_number, rec: a.reception_id })),
  [
    { num: 1, rec: 'rec-1' },
    { num: 3, rec: 'rec-1' },
  ]
);

// 5d. Entering oil quantity immediately releases malaxeurs even before batch confirmation
const releasedOnOilEntry = deriveEffectiveActiveMalaxeurAssignments(
  [
    {
      id: 'ma-oil-1',
      malaxeur_number: 2,
      reception_id: 'rec-oil',
      reception_ticket: 'BON-OLV-99',
      party_id: 'p9',
      party_name: 'Client Huile',
      status: 'ACTIVE',
      assigned_at: '2026-12-13T09:00:00Z',
      assigned_by: 'Admin',
      created_at: '2026-12-13T09:00:00Z',
    },
  ],
  [
    {
      id: 'batch-oil',
      ticket_number: 'BON-PRD-99',
      reception_id: 'rec-oil',
      reception_ticket: 'BON-OLV-99',
      party_id: 'p9',
      party_name: 'Client Huile',
      olives_net_kg: 500,
      press_line: 'Malaxeur 2',
      malaxeur_number: 2,
      malaxeur_numbers: [2],
      malaxeur_status: 'ACTIVE',
      oil_input_unit: 'KG',
      oil_quantity_entered: 110,
      oil_density: 1.1,
      oil_quantity_kg: 110,
      oil_quantity_litres: 121,
      yield_percentage: 22,
      yield_litres_per_100kg: 24.2,
      grignons_estimated_kg: 225,
      milling_fee_rate: 0.2,
      milling_fee_mode: 'ESPECES',
      milling_fee_total_tnd: 100,
      milling_fee_paid: false,
      operator: 'Admin',
      status: 'EN_COURS',
      started_at: '2026-12-13T09:00:00Z',
      is_confirmed: false,
      oil_destination: 'NON_DEFINI',
      created_at: '2026-12-13T09:00:00Z',
    },
  ]
);
assert.deepEqual(
  releasedOnOilEntry,
  [],
  'Malaxeur must be immediately free/available once oil quantity > 0 is entered'
);

// 6. UI & backend fallback contract verification
const supabaseSrc = fs.readFileSync(
  path.resolve(process.cwd(), 'src/lib/supabase.ts'),
  'utf8'
);
assert.ok(
  supabaseSrc.includes('assignReceptionToMalaxeursDirectFallback') &&
    !supabaseSrc.includes('Veuillez exécuter la migration SQL "022_') &&
    supabaseSrc.includes('releaseMalaxeursForReceptionAfterOilEntry') &&
    supabaseSrc.includes('deleteOliveReceptionRecord'),
  'supabase.ts must support multi-malaxeur fallback, oil-entry release, and reception deletion'
);

const malaxageModalSrc = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/ProductionModule/MalaxageModal.tsx'),
  'utf8'
);
assert.ok(
  !/type="number"/.test(malaxageModalSrc),
  'MalaxageModal must not render a manual number input; operators must click malaxeur boxes'
);
assert.ok(
  malaxageModalSrc.includes('handleSelectMalaxeurBox') &&
    malaxageModalSrc.includes('handleConfirmSelection') &&
    malaxageModalSrc.includes('selectedNumbers') &&
    malaxageModalSrc.includes('bg-emerald-500/12') &&
    malaxageModalSrc.includes('text-emerald-200'),
  'MalaxageModal must render green emerald styling for available malaxeur cards'
);

const receptionsListSrc = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/OlivesModule/OliveReceptionsList.tsx'),
  'utf8'
);
assert.ok(
  receptionsListSrc.includes('onDeleteReception') &&
    receptionsListSrc.includes('deletingReception') &&
    receptionsListSrc.includes('handleConfirmDelete') &&
    receptionsListSrc.includes("tr(lang, 'Delete', 'حذف')"),
  'OliveReceptionsList must provide a Delete button and confirmation modal on receptions'
);

const deleteApiSrc = fs.readFileSync(
  path.resolve(process.cwd(), 'api/receptions/delete.ts'),
  'utf8'
);
assert.ok(
  deleteApiSrc.includes("from('olive_receptions').delete()") &&
    !deleteApiSrc.includes("from('document_sequences').delete()") &&
    !deleteApiSrc.includes("from('document_sequences').update("),
  'Reception deletion endpoint must never decrement or reset document_sequences'
);

const settingsViewSrc = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/SettingsModule/SettingsView.tsx'),
  'utf8'
);
assert.ok(
  settingsViewSrc.includes("'MALAXEURS'") && settingsViewSrc.includes('handleAddMalaxeur'),
  'SettingsView must include the Malaxeurs configuration tab'
);

// 7. Searchable client dropdown in Nouveau Bon de Réception Olives (200+ clients, prefix-first search)
const bulkParties: Party[] = Array.from({ length: 220 }, (_, i) => ({
  id: `p-${i + 1}`,
  code: `CLI-${String(i + 1).padStart(3, '0')}`,
  name:
    i === 150
      ? 'Mourad Ben Salah'
      : i === 180
      ? 'Ali Mansour'
      : i === 199
      ? 'محمد الطرابلسي'
      : `Client_${i + 1}`,
  phone: `9800${String(i + 1).padStart(4, '0')}`,
}));
const mMatches = filterAndRankParties(bulkParties, 'm');
assert.equal(
  mMatches[0]?.id,
  'p-151',
  'Prefix match ("Mourad Ben Salah") must rank first from the first letter "m"'
);
assert.ok(
  mMatches.some((p) => p.id === 'p-181'),
  'Word-prefix match ("Ali Mansour") must also match "m"'
);
const arabicFirstLetter = filterAndRankParties(bulkParties, 'م');
assert.equal(
  arabicFirstLetter[0]?.id,
  'p-200',
  'Arabic first-letter search ("م") must match "محمد الطرابلسي" immediately'
);

const oliveModalSrc = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/OlivesModule/OliveReceptionModal.tsx'),
  'utf8'
);
assert.ok(
  oliveModalSrc.includes('SearchablePartySelect') &&
    oliveModalSrc.includes('useBackdropClose') &&
    oliveModalSrc.includes('{...backdropProps}'),
  'OliveReceptionModal must use SearchablePartySelect and backdrop click-to-close'
);

for (const modalRelPath of [
  'src/components/Documents/PrintDocument.tsx',
  'src/components/ReceiptModal.tsx',
  'src/components/OlivesModule/EditOliveReceptionModal.tsx',
  'src/components/OlivesModule/ReceptionPaymentModal.tsx',
  'src/components/BonVenteModule/SaleVoucherModal.tsx',
  'src/components/BonVenteModule/SalesVoucherPaymentModal.tsx',
  'src/components/GrignonsModule/GrignonSaleModal.tsx',
  'src/components/PurchasesModule/PurchaseModal.tsx',
  'src/components/PurchasesModule/PurchasePaymentModal.tsx',
]) {
  const modalSrc = fs.readFileSync(path.resolve(process.cwd(), modalRelPath), 'utf8');
  assert.ok(
    modalSrc.includes('useBackdropClose') && modalSrc.includes('{...backdropProps}'),
    `${modalRelPath} must enable backdrop click-to-close`
  );
}

// 8. Mobile modal viewport portal & containing-block protection (Gestion de Stock + all modules)
const stockShellSrc = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/GestionDeStockModule/GestionDeStockOriginal.tsx'),
  'utf8'
);
assert.ok(
  stockShellSrc.includes('erp-page-panel') && !stockShellSrc.includes('flex-col erp-glass-surface'),
  'GestionDeStockOriginal must use erp-page-panel (no backdrop-filter) so mobile fixed sheets are not pushed off-screen'
);

const indexCssSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
const pagePanelMatch = indexCssSrc.match(/\.erp-page-panel\s*\{[^}]*\}/);
assert.ok(
  pagePanelMatch && !/backdrop-filter/.test(pagePanelMatch[0]),
  '.erp-page-panel must never apply backdrop-filter'
);

for (const portalModalPath of [
  'src/components/MovementEntryModal.tsx',
  'src/components/MovementExitModal.tsx',
  'src/components/MovementTransferModal.tsx',
  'src/components/CuvesModule/PropertyTransferModal.tsx',
  'src/components/CuvesManager.tsx',
  'src/components/ClientsManager.tsx',
  'src/components/HistoryAudit.tsx',
  'src/components/OlivesModule/OliveReceptionModal.tsx',
  'src/components/OlivesModule/EditOliveReceptionModal.tsx',
  'src/components/OlivesModule/ReceptionPaymentModal.tsx',
  'src/components/OlivesModule/OliveReceptionsList.tsx',
  'src/components/ProductionModule/ProductionEntryModal.tsx',
  'src/components/ProductionModule/MalaxageModal.tsx',
  'src/components/BonVenteModule/SaleVoucherModal.tsx',
  'src/components/BonVenteModule/SalesVoucherPaymentModal.tsx',
  'src/components/BonVenteModule/SalesVouchersList.tsx',
  'src/components/GrignonsModule/GrignonSaleModal.tsx',
  'src/components/PurchasesModule/PurchaseModal.tsx',
  'src/components/PurchasesModule/PurchasePaymentModal.tsx',
  'src/components/PurchasesModule/SupplierAccountStatement.tsx',
  'src/components/ClientsModule/CustomerAccountStatement.tsx',
  'src/components/BonVenteModule/SalesCustomerAccountStatement.tsx',
  'src/components/CustomerHistoryModule/CustomerProductionLedger.tsx',
  'src/components/ClientsModule/ClientsList.tsx',
  'src/components/PersonnelModule/EmployeeModal.tsx',
  'src/components/PersonnelModule/AdvanceModal.tsx',
  'src/components/PersonnelModule/PayrollSettlementModal.tsx',
  'src/components/FinancesModule/FinancesManager.tsx',
  'src/components/SettingsModule/UsersPermissionsManager.tsx',
  'src/components/mobile/MobileErpShell.tsx',
  'src/components/MobileNavigation.tsx',
]) {
  const src = fs.readFileSync(path.resolve(process.cwd(), portalModalPath), 'utf8');
  assert.ok(
    src.includes('<ModalPortal>') && src.includes('</ModalPortal>'),
    `${portalModalPath} must render fixed overlays via <ModalPortal> into document.body`
  );
}

console.log('✅ Tous les tests Malaxeurs, recherche client, fermeture clic extérieur, portail mobile & suppression bons sont VALIDÉS.');
