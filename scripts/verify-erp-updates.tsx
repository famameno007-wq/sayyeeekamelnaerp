import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OliveReceptionModal } from '../src/components/OlivesModule/OliveReceptionModal';
import { OliveReceptionsList } from '../src/components/OlivesModule/OliveReceptionsList';
import { ProductionQueue } from '../src/components/ProductionModule/ProductionQueue';
import { ProductionEntryModal } from '../src/components/ProductionModule/ProductionEntryModal';
import {
  SaleVoucherModal,
  computeEffectiveTankAvailability,
  validateSalesVoucherAllocations,
} from '../src/components/BonVenteModule/SaleVoucherModal';
import { SalesVouchersList } from '../src/components/BonVenteModule/SalesVouchersList';
import { GrignonsSalesList } from '../src/components/GrignonsModule/GrignonsSalesList';
import { PurchasesList } from '../src/components/PurchasesModule/PurchasesList';
import { PersonnelManager } from '../src/components/PersonnelModule/PersonnelManager';
import { FinancesManager } from '../src/components/FinancesModule/FinancesManager';
import { PrintDocument } from '../src/components/Documents/PrintDocument';
import { AppLoginScreen } from '../src/components/Auth/AppLoginScreen';
import { Navbar } from '../src/components/Navbar';
import { getOrderedSidebarItems } from '../src/components/Sidebar';
import {
  DEFAULT_APP_SETTINGS,
  computeOilConversionAndYields,
  OIL_KG_TO_LITRES_FACTOR,
} from '../src/lib/supabase';
import { canAccessModule, canPerformAction } from '../src/lib/permissions';
import { calculateTankStocks, calculateClientStocks } from '../src/lib/stockCalculation';
import { extractUniqueSalesCustomers } from '../src/lib/statements';
import { OliveReception, ProductionBatch, SalesVoucher } from '../src/types/production';
import { Party, Tank, TankStockDetail, UserProfile } from '../src/types/stock';

async function run() {
  console.log('=== VERIFICATION SUITE: OLIVERPA ERP TARGETED UPDATES ===');

  const sampleParty: Party = {
    id: 'cli-1',
    code: 'CLI-001',
    name: 'Mohamed Salah',
    phone: '55111222',
    is_active: true,
    is_deleted: false,
    created_at: '2026-11-01T08:00:00Z',
  };

  // 1. OliveReceptionModal: External "Ajouter un producteur" button outside <select>
  const receptionModalHtml = renderToStaticMarkup(
    React.createElement(OliveReceptionModal, {
      parties: [sampleParty],
      lang: 'fr',
      onClose: () => {},
      onCreateParty: async () => sampleParty,
      onSubmit: async () => {},
    })
  );
  assert.equal(receptionModalHtml.includes('Ajouter un producteur'), true);
  const selectMatch = receptionModalHtml.match(/<select[\s\S]*?<\/select>/);
  assert.ok(selectMatch, 'Producer select must exist');
  assert.equal(
    selectMatch[0].includes('value="NEW"'),
    false,
    'NEW option must NOT be inside <select>'
  );
  assert.equal(
    selectMatch[0].includes('Ajouter un producteur'),
    false,
    'Button must NOT be inside <select>'
  );
  console.log('✓ [1] Bon de réception olives: bouton externe "Ajouter un producteur" validé.');

  // 2A & 2B: Trituration File d'attente ("Saisir huile" -> "Réception olive en cours") & Historique ("Saisie huile")
  const queueRec: OliveReception = {
    id: 'rec-queue-1',
    ticket_number: 'BON-OLV-2026-0010',
    date: '2026-11-17',
    party_id: 'cli-1',
    party_name: 'Mohamed Salah',
    gross_weight_kg: 1200,
    tare_weight_kg: 200,
    net_weight_kg: 1000,
    milling_fee_per_kg: 0.2,
    total_milling_fee_tnd: 200,
    paid_amount_tnd: 0,
    remaining_amount_tnd: 200,
    payment_status: 'IMPAYE',
    status: 'EN_FILE',
    operator: 'Admin',
    created_at: '2026-11-17T08:00:00Z',
  };
  const inProgressRec: OliveReception = {
    ...queueRec,
    id: 'rec-prog-1',
    ticket_number: 'BON-OLV-2026-0011',
    status: 'EN_COURS',
  };
  const completedBatch: ProductionBatch = {
    id: 'batch-1',
    ticket_number: 'LOT-TRT-2026-0001',
    reception_id: 'rec-done-1',
    reception_ticket: 'BON-OLV-2026-0009',
    party_id: 'cli-1',
    party_name: 'Mohamed Salah',
    olives_net_kg: 1000,
    oil_input_unit: 'L',
    oil_quantity_entered: 220,
    oil_density: OIL_KG_TO_LITRES_FACTOR,
    oil_quantity_kg: 200,
    oil_quantity_litres: 220,
    yield_percentage: 20,
    yield_litres_per_100kg: 22,
    grignons_estimated_kg: 0,
    milling_fee_rate: 0.2,
    milling_fee_mode: 'ESPECES',
    milling_fee_total_tnd: 200,
    milling_fee_paid: false,
    status: 'EN_ATTENTE',
    is_confirmed: false,
    oil_destination: 'NON_DEFINI',
    started_at: '2026-11-17T07:00:00Z',
    operator: 'Admin',
    created_at: '2026-11-17T07:00:00Z',
  };

  const queueHtml = renderToStaticMarkup(
    React.createElement(ProductionQueue, {
      queueReceptions: [queueRec],
      inProgressReceptions: [inProgressRec],
      productionBatches: [completedBatch],
      canCreate: true,
      canEdit: true,
      canConfirm: true,
      canExport: true,
      lang: 'fr',
      onStartMilling: () => {},
      onEditBatchOil: () => {},
      onConfirmBatch: async () => {},
      onPrintBatch: () => {},
      onPrintBatchTicket: () => {},
      onExportExcel: () => {},
    })
  );
  assert.equal(queueHtml.includes('Malaxage'), true);
  assert.equal(queueHtml.includes('Saisir huile'), false);
  assert.equal(queueHtml.includes('En cours'), true);
  assert.equal(/en attente de confirmation/i.test(queueHtml), false);

  const prodQueueSrc = fs.readFileSync('src/components/ProductionModule/ProductionQueue.tsx', 'utf8');
  assert.equal(prodQueueSrc.includes('Saisie Huile'), true, 'En cours / Historique must have Saisie Huile action');
  assert.equal(prodQueueSrc.includes("setActiveTab('IN_PROGRESS')"), true);
  console.log('✓ [2A/2B] Module Trituration: File d’attente Malaxage -> En cours & Saisie Huile validés.');

  // 2C: ProductionEntryModal removed boxes + KG/L conversion + yield preservation
  const entryModalHtml = renderToStaticMarkup(
    React.createElement(ProductionEntryModal, {
      reception: inProgressRec,
      currentOperator: 'Admin',
      lang: 'fr',
      onClose: () => {},
      onSubmit: async () => {},
    })
  );
  assert.equal(/règlement de conversion fixe/i.test(entryModalHtml), false);
  assert.equal(/facteur fixe/i.test(entryModalHtml), false);
  assert.equal(/équivalent olive|équivalent volume/i.test(entryModalHtml), false);
  assert.equal(/grignons extraits|grignons estimés/i.test(entryModalHtml), false);
  assert.equal(entryModalHtml.includes('Kilogrammes (KG)'), true);
  assert.equal(entryModalHtml.includes('Litres (L)'), true);
  assert.equal(entryModalHtml.includes('Rendement (%)'), true);
  assert.equal(entryModalHtml.includes('Rendement (L / 100 KG)'), true);

  const kgCalc = computeOilConversionAndYields(1000, 200, 'KG');
  assert.equal(kgCalc.oil_quantity_kg, 200);
  assert.equal(
    kgCalc.oil_quantity_litres,
    Math.round(200 * OIL_KG_TO_LITRES_FACTOR * 100) / 100
  );
  assert.equal(kgCalc.yield_percentage, 20);
  assert.equal(kgCalc.yield_litres_per_100kg, 22);

  const lCalc = computeOilConversionAndYields(1000, 220, 'L');
  assert.equal(lCalc.oil_quantity_litres, 220);
  assert.equal(lCalc.oil_quantity_kg, 200);
  assert.equal(lCalc.yield_percentage, 20);
  assert.equal(lCalc.yield_litres_per_100kg, 22);
  console.log('✓ [2C] Saisie trituration & rendement: suppression blocs inutiles, KG/L libre & formules rendement exactes.');

  // 3 & 4: Print buttons show "Ticket" (no "80MM") and thermal ticket readability improved
  const recListHtml = renderToStaticMarkup(
    React.createElement(OliveReceptionsList, {
      receptions: [queueRec],
      parties: [sampleParty],
      currentOperator: 'Admin',
      lang: 'fr',
      canCreate: true,
      canEdit: true,
      canPay: true,
      canExport: true,
      onNewReception: () => {},
      onEditReception: async () => {},
      onSendToQueue: () => {},
      onPrintA4: () => {},
      onPrintRP80: () => {},
      onConfirmPayment: async () => {},
      onExportExcel: () => {},
    })
  );
  const grigListHtml = renderToStaticMarkup(
    React.createElement(GrignonsSalesList, {
      sales: [
        {
          id: 'g1',
          doc_number: 'BON-GRI-2026-0001',
          date: '2026-11-17',
          buyer_name: 'Client G',
          truck_plate: null,
          gross_weight_kg: 12000,
          tare_weight_kg: 4000,
          net_weight_kg: 8000,
          net_weight_tonnes: 8,
          price_unit: 'KG',
          unit_price_per_tonne_tnd: 0,
          unit_price_tnd: 0.2,
          total_price_tnd: 1600,
          payment_mode: 'ESPECES',
          payment_status: 'PAYE',
          operator: 'Admin',
          created_at: '2026-11-17T08:00:00Z',
        },
      ],
      canCreate: true,
      canPay: true,
      canExport: true,
      lang: 'fr',
      onNewSale: () => {},
      onTogglePaymentStatus: async () => {},
      onPrintSale: () => {},
      onPrintSaleRP80: () => {},
      onExportExcel: () => {},
    })
  );
  const purchListHtml = renderToStaticMarkup(
    React.createElement(PurchasesList, {
      purchases: [
        {
          id: 'p1',
          doc_number: 'BON-ACH-2026-0001',
          date: '2026-11-17',
          supplier_name: 'Fournisseur X',
          item_type: 'OLIVES',
          quantity: 1000,
          unit_price_tnd: 2,
          total_price_tnd: 2000,
          payment_mode: 'ESPECES',
          payment_status: 'PAYE',
          operator: 'Admin',
          created_at: '2026-11-17T08:00:00Z',
        },
      ],
      canCreate: true,
      canPay: true,
      canExport: true,
      lang: 'fr',
      onNewPurchase: () => {},
      onTogglePaymentStatus: async () => {},
      onPrintPurchase: () => {},
      onPrintPurchaseRP80: () => {},
      onExportExcel: () => {},
    })
  );
  const persHtml = renderToStaticMarkup(
    React.createElement(PersonnelManager, {
      employees: [],
      salaryAdvances: [
        {
          id: 'adv-1',
          doc_number: 'BON-ADV-2026-0001',
          employee_id: 'e1',
          employee_name: 'Employé Test',
          amount_tnd: 150,
          advance_date: '2026-11-17',
          period_month: '2026-11',
          payment_mode: 'ESPECES',
          operator: 'Admin',
          is_settled: false,
          created_at: '2026-11-17T08:00:00Z',
        },
      ],
      salaryPayments: [],
      canCreate: true,
      canEdit: true,
      canPay: true,
      canExport: true,
      lang: 'fr',
      onCreateEmployee: async () => {},
      onUpdateEmployee: async () => {},
      onRecordAdvance: async () => ({} as any),
      onRecordSettlement: async () => ({} as any),
      onPrintAdvance: () => {},
      onPrintAdvanceRP80: () => {},
      onPrintSettlement: () => {},
      onExportExcel: () => {},
    })
  );

  for (const [name, html] of [
    ['OliveReceptionsList', recListHtml],
    ['GrignonsSalesList', grigListHtml],
    ['PurchasesList', purchListHtml],
    ['ProductionQueue', queueHtml],
  ]) {
    assert.equal(/80\s*mm/i.test(html), false, `${name} must not display "80mm" on print buttons`);
    assert.equal(html.includes('Ticket'), true, `${name} must display "Ticket" button`);
  }
  const personnelSrc = fs.readFileSync('src/components/PersonnelModule/PersonnelManager.tsx', 'utf8');
  assert.equal(/80\s*mm|Ticket 80/i.test(personnelSrc), false, 'PersonnelManager must not use 80mm label');
  assert.equal(personnelSrc.includes("'Ticket'") || personnelSrc.includes('>Ticket<'), true, 'PersonnelManager must display Ticket');
  assert.equal(persHtml.length > 0, true);

  const bonVenteUnpaid: SalesVoucher = {
    id: 'vte-1',
    doc_number: 'BON-VTE-2026-0001',
    client_name: 'Client Libre Sans MF',
    client_phone: '55999888',
    client_id_number: undefined,
    tax_id: undefined,
    date: '2026-11-17',
    items: [
      { designation: 'Bidon 5L Huile Extra', quantity: 4, unit_price_tnd: 110, total_price_tnd: 440 },
    ],
    total_price_tnd: 440,
    payment_status: 'IMPAYE',
    operator: 'Admin',
    created_at: '2026-11-17T09:00:00Z',
  };
  const bonVentePaid: SalesVoucher = {
    ...bonVenteUnpaid,
    id: 'vte-2',
    doc_number: 'BON-VTE-2026-0002',
    client_name: 'Société Agro Alimentaire',
    client_id_number: '09876543',
    tax_id: '1234567/A/M/000',
    total_price_tnd: 880,
    items: [
      { designation: 'Lot Bidons', quantity: 8, unit_price_tnd: 110, total_price_tnd: 880 },
    ],
    payment_status: 'PAYE',
    paid_at: '2026-11-17T10:00:00Z',
    paid_by: 'Caissier',
  };

  const printTicketHtml = renderToStaticMarkup(
    React.createElement(PrintDocument, {
      docType: 'BON_VENTE',
      settings: DEFAULT_APP_SETTINGS,
      data: bonVenteUnpaid,
      initialFormat: 'RP80',
      onClose: () => {},
    })
  );
  assert.equal(printTicketHtml.includes('<span>Ticket</span>'), true);
  assert.equal(/Ticket 80\s*mm/i.test(printTicketHtml), false);
  assert.equal(printTicketHtml.includes('BON DE VENTE'), true);
  assert.equal(printTicketHtml.includes('BON-VTE-2026-0001'), true);
  assert.equal(printTicketHtml.includes('440.000 TND'), true);
  assert.equal(printTicketHtml.includes('74mm'), true);
  console.log('✓ [3 & 4] Boutons "Ticket" (sans 80MM) et amélioration netteté/marges impression thermique validés.');

  // 5A: Sidebar menu order
  const sidebarItems = getOrderedSidebarItems('fr', 1, 0);
  const prodIdx = sidebarItems.findIndex((i) => i.id === 'PRODUCTION');
  const bonVenteIdx = sidebarItems.findIndex((i) => i.id === 'BON_VENTE');
  const grignonIdx = sidebarItems.findIndex((i) => i.id === 'GRIGNONS');
  assert.equal(bonVenteIdx, prodIdx + 1, 'Bon de vente must be directly below Trituration');
  assert.equal(grignonIdx, bonVenteIdx + 1, 'Vente Grignons must be directly below Bon de vente');
  assert.equal(sidebarItems[bonVenteIdx].label, 'Bon de vente');

  // Legacy DB profile compatibility (no BON_VENTE key in JSONB yet)
  const legacyOpProfile: UserProfile = {
    id: 'op-1',
    username: 'operateur',
    display_name: 'Opérateur Test',
    role: 'operateur',
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    permissions: {
      RECEPTIONS: { view: true, create: true, edit: true, confirm: false, pay: false, export: false },
      PRODUCTION: { view: true, create: true, edit: true, confirm: true, pay: false, export: false },
      GRIGNONS: { view: true, create: true, edit: false, confirm: false, pay: true, export: false },
      PURCHASES: { view: true, create: true, edit: false, confirm: false, pay: false, export: false },
      CUVES: { view: true, create: true, edit: false, confirm: false, pay: false, export: false },
      FINANCES: { view: false, create: false, edit: false, confirm: false, pay: false, export: false },
      CUSTOMER_HISTORY: { view: true, create: false, edit: false, confirm: false, pay: false, export: false },
      CLIENTS: { view: true, create: true, edit: false, confirm: false, pay: false, export: false },
      PERSONNEL: { view: false, create: false, edit: false, confirm: false, pay: false, export: false },
      SETTINGS: { view: false, create: false, edit: false, confirm: false, pay: false, export: false },
    },
  };
  assert.equal(canAccessModule(legacyOpProfile, 'BON_VENTE'), true);
  assert.equal(canPerformAction(legacyOpProfile, 'BON_VENTE', 'create'), true);
  console.log('✓ [5A] Position menu "Bon de vente" & compatibilité permissions RBAC validés.');

  // 5B & 5C: SaleVoucherModal (blank optional ID / Matricule fiscal) & SalesVouchersList
  const saleModalHtml = renderToStaticMarkup(
    React.createElement(SaleVoucherModal, {
      operator: 'Admin',
      onSave: async () => {},
      onClose: () => {},
    })
  );
  assert.equal(saleModalHtml.includes('Numéro ID (Optionnel)'), true);
  assert.equal(saleModalHtml.includes('Matricule fiscal (Optionnel)'), true);
  assert.equal(/Numéro ID[^<]*<\/label>\s*<input[^>]*required/i.test(saleModalHtml), false);
  assert.equal(/Matricule fiscal[^<]*<\/label>\s*<input[^>]*required/i.test(saleModalHtml), false);

  const listHtml = renderToStaticMarkup(
    React.createElement(SalesVouchersList, {
      vouchers: [bonVenteUnpaid, bonVentePaid],
      canCreate: true,
      canPay: true,
      canExport: true,
      lang: 'fr',
      onNewVoucher: () => {},
      onMarkAsPaid: async () => {},
      onPrintA4: () => {},
      onPrintTicket: () => {},
      onExportExcel: () => {},
    })
  );
  assert.equal(listHtml.includes('BON-VTE-2026-0001'), true);
  assert.equal(listHtml.includes('BON-VTE-2026-0002'), true);
  assert.equal(listHtml.includes('Payée'), true);
  assert.equal(listHtml.includes('Ticket'), true);
  console.log('✓ [5B/5C] Interface Bon de vente, champs ID/MF facultatifs et historique validés.');

  // 5D: Bon de Vente connected to Gestion de Stock (Piles / Cuves)
  const tank1: Tank = {
    id: 'cuve-1',
    code: 'C1',
    name: 'Cuve 1',
    capacity: 10000,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
  };
  const tank2: Tank = {
    id: 'cuve-2',
    code: 'C2',
    name: 'Cuve 2',
    capacity: 8000,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
  };
  const tankDetailsMock: TankStockDetail[] = [
    {
      tank: tank1,
      current_quantity: 500,
      fill_percentage: 5,
      remaining_capacity: 9500,
      is_alert: false,
      clients_breakdown: [],
    },
    {
      tank: tank2,
      current_quantity: 300,
      fill_percentage: 3.75,
      remaining_capacity: 7700,
      is_alert: false,
      clients_breakdown: [],
    },
  ];

  const stockBefore = calculateTankStocks([tank1], [sampleParty], [], [], 1000);
  const clientStockBefore = calculateClientStocks([sampleParty], [tank1], [], []);
  assert.equal(stockBefore.totalStoredOil, 0);
  assert.equal(clientStockBefore[0].total_quantity, 0);

  // Multi-pile exact allocation succeeds
  assert.equal(
    validateSalesVoucherAllocations({
      tanks: tankDetailsMock,
      allocations: [
        { tank_id: 'cuve-1', tank_code: 'C1', quantity: 400 },
        { tank_id: 'cuve-2', tank_code: 'C2', quantity: 200 },
      ],
      totalVoucherQty: 600,
      lang: 'fr',
    }),
    null
  );

  // Exceeding pile stock is blocked
  const errExceed = validateSalesVoucherAllocations({
    tanks: tankDetailsMock,
    allocations: [{ tank_id: 'cuve-2', tank_code: 'C2', quantity: 350 }],
    totalVoucherQty: 350,
    lang: 'fr',
  });
  assert.ok(errExceed && errExceed.includes('dépasse le stock disponible'));

  // Total mismatch is blocked
  const errMismatch = validateSalesVoucherAllocations({
    tanks: tankDetailsMock,
    allocations: [{ tank_id: 'cuve-1', tank_code: 'C1', quantity: 250 }],
    totalVoucherQty: 400,
    lang: 'fr',
  });
  assert.ok(errMismatch && errMismatch.includes('ne correspond pas'));

  // Editing restores old allocation before checking availability
  const editingVoucher: SalesVoucher = {
    ...bonVenteUnpaid,
    tank_allocations: [{ tank_id: 'cuve-1', tank_code: 'C1', quantity: 200 }],
  };
  const availDuringEdit = computeEffectiveTankAvailability(tankDetailsMock, editingVoucher);
  assert.equal(availDuringEdit.get('cuve-1'), 700);
  assert.equal(availDuringEdit.get('cuve-2'), 300);

  const modalWithTanksHtml = renderToStaticMarkup(
    React.createElement(SaleVoucherModal, {
      tanks: tankDetailsMock,
      operator: 'Admin',
      onSave: async () => {},
      onClose: () => {},
    })
  );
  assert.equal(modalWithTanksHtml.includes('C1 · Cuve 1'), true);
  assert.equal(modalWithTanksHtml.includes('500.000 L'), true);
  console.log('✓ [5D] Connexion Bon de Vente ↔ Gestion de Stock (multi-cuves, blocages & édition) validée.');

  // 5E: Caisse integration (unpaid vs paid vs cancelled)
  const finHtmlUnpaidOnly = renderToStaticMarkup(
    React.createElement(FinancesManager, {
      receptions: [],
      receptionPayments: [],
      productionBatches: [],
      grignonSales: [],
      salesVouchers: [bonVenteUnpaid],
      purchases: [],
      expenses: [],
      currentOperator: 'Admin',
      lang: 'fr',
      onAddExpense: async () => {},
      onExportExcel: () => {},
    })
  );
  assert.equal(finHtmlUnpaidOnly.includes('Bons de vente: 0.000'), true);
  assert.equal(finHtmlUnpaidOnly.includes('Bons de vente: 440.000'), true);

  const cancelledPaidVoucher: SalesVoucher = {
    ...bonVentePaid,
    id: 'vte-cancelled',
    doc_number: 'BON-VTE-2026-0003',
    status: 'ANNULE',
  };
  const finHtmlWithPaid = renderToStaticMarkup(
    React.createElement(FinancesManager, {
      receptions: [],
      receptionPayments: [],
      productionBatches: [],
      grignonSales: [],
      salesVouchers: [bonVenteUnpaid, bonVentePaid, cancelledPaidVoucher],
      purchases: [],
      expenses: [],
      currentOperator: 'Admin',
      lang: 'fr',
      onAddExpense: async () => {},
      onExportExcel: () => {},
    })
  );
  assert.equal(finHtmlWithPaid.includes('Bons de vente: 880.000'), true);
  assert.equal(finHtmlWithPaid.includes('BON-VTE-2026-0002'), true);
  assert.equal(finHtmlWithPaid.includes('BON-VTE-2026-0003'), false);
  assert.equal(finHtmlWithPaid.includes('+880.000 TND'), true);

  // Cancelled voucher excluded from customer financial summaries
  const customersAfterCancel = extractUniqueSalesCustomers([bonVentePaid, cancelledPaidVoucher], []);
  assert.equal(customersAfterCancel.length, 1);
  assert.equal(customersAfterCancel[0].totalAmountTnd, 880);

  // Branding & Official Logo + Migration 016 & Staff 503 diagnostics checks
  assert.equal(DEFAULT_APP_SETTINGS.company_name, 'OLIVERPA');
  assert.equal(DEFAULT_APP_SETTINGS.logo_url, null);
  const loginHtml = renderToStaticMarkup(
    React.createElement(AppLoginScreen, {
      lang: 'fr',
      onSelectLanguage: () => {},
      onAuthenticated: () => {},
    })
  );
  assert.equal(loginHtml.includes('OLIVERPA'), true);
  assert.equal(loginHtml.includes('/assets/aistudio/profile_picture_1080_6b0d968e.png'), true);
  assert.equal(loginHtml.includes('object-contain'), true);
  assert.equal(/Huilerie Jemai/i.test(loginHtml), false);

  const navbarHtml = renderToStaticMarkup(
    React.createElement(Navbar, {
      settings: { ...DEFAULT_APP_SETTINGS, logo_url: null },
      currentProfile: { ...legacyOpProfile, role: 'admin', is_active: true },
      isOnline: true,
      lang: 'fr',
      onSelectLanguage: () => {},
      onLogout: () => {},
    })
  );
  assert.equal(navbarHtml.includes('OLIVERPA'), true);
  assert.equal(navbarHtml.includes('/assets/aistudio/profile_picture_1080_6b0d968e.png'), true);
  assert.equal(navbarHtml.includes('object-contain'), true);

  const mig006 = fs.readFileSync('supabase/migrations/006_bons_vente_and_enhancements.sql', 'utf8');
  assert.equal(mig006.includes('CREATE TABLE IF NOT EXISTS public.sales_vouchers'), true);
  assert.equal(mig006.includes('mark_sales_voucher_paid'), true);

  const mig016 = fs.readFileSync('supabase/migrations/016_oliverpa_storage_rls_and_sales_stock.sql', 'utf8');
  assert.equal(mig016.includes('public_read_oliverpa_assets'), true);
  assert.equal(mig016.includes('tenant_oliverpa_assets_insert'), true);
  assert.equal(mig016.includes('create_sales_voucher_with_stock'), true);
  assert.equal(mig016.includes('update_sales_voucher_with_stock'), true);
  assert.equal(mig016.includes('cancel_sales_voucher_with_stock'), true);
  assert.equal(mig016.includes('FOR UPDATE'), true);

  const adminUsersSrc = fs.readFileSync('api/admin/users.ts', 'utf8');
  assert.equal(adminUsersSrc.includes('missing_vars'), true);
  assert.equal(adminUsersSrc.includes('SUPABASE_SERVICE_ROLE_KEY'), true);

  console.log('✓ [5E & 6] Intégration Caisse, Branding OLIVERPA, Migration 016 & Diagnostics 503 validés.');
  console.log('=== TOUS LES TESTS DE MODIFICATION ERP SONT VALIDES ===');
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
