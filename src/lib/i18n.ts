/**
 * Centralized 5-Language Internationalization System (FR / EN / AR / ES / IT) for OLIVERPA ERP
 * Supports RTL (Arabic with Western numerals) & LTR (French, English, Spanish, Italian)
 */

import type { Language } from './preferences';
import { DICT_1, type PhraseEntry } from './i18n/dict_1';
import { DICT_2 } from './i18n/dict_2';
import { DICT_3 } from './i18n/dict_3';
import { DICT_4 } from './i18n/dict_4';
import { DICT_5_EXTRA } from './i18n/dict_5_extra';
import { DICT_6_EXTRA } from './i18n/dict_6_extra';

export type { Language, PhraseEntry };

export interface LanguageOption {
  code: Language;
  name: string;
  nativeName: string;
  flag: string;
  dir: 'ltr' | 'rtl';
  locale: string;
  numberLocale: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  {
    code: 'fr',
    name: 'Français',
    nativeName: 'Français',
    flag: '🇫🇷',
    dir: 'ltr',
    locale: 'fr-TN',
    numberLocale: 'fr-TN',
  },
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    flag: '🇬🇧',
    dir: 'ltr',
    locale: 'en-GB',
    numberLocale: 'en-GB',
  },
  {
    code: 'ar',
    name: 'العربية',
    nativeName: 'العربية (تونس)',
    flag: '🇹🇳',
    dir: 'rtl',
    locale: 'ar-TN',
    numberLocale: 'ar-TN-u-nu-latn',
  },
  {
    code: 'es',
    name: 'Español',
    nativeName: 'Español',
    flag: '🇪🇸',
    dir: 'ltr',
    locale: 'es-ES',
    numberLocale: 'es-ES',
  },
  {
    code: 'it',
    name: 'Italiano',
    nativeName: 'Italiano',
    flag: '🇮🇹',
    dir: 'ltr',
    locale: 'it-IT',
    numberLocale: 'it-IT',
  },
];

export const PHRASE_DICT: Record<string, PhraseEntry> = {
  ...DICT_1,
  ...DICT_2,
  ...DICT_3,
  ...DICT_4,
  ...DICT_5_EXTRA,
  ...DICT_6_EXTRA,
};

function normalizeLookupKey(text: string): string {
  return text
    .replace(/\u2019/g, "'")
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NORMALIZED_PHRASE_DICT: Record<string, PhraseEntry> = (() => {
  const map: Record<string, PhraseEntry> = {};
  for (const [key, entry] of Object.entries(PHRASE_DICT)) {
    const norm = normalizeLookupKey(key);
    if (!map[norm]) {
      map[norm] = entry;
    }
  }
  return map;
})();

function interpolate(
  template: string,
  vars?: Record<string, string | number | null | undefined>
): string {
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    const val = vars[key];
    return val !== undefined && val !== null ? String(val) : match;
  });
}

/**
 * Primary phrase translator across FR / EN / AR / ES / IT.
 * Always passes exact French source key; optional `arFallback` preserves custom inline Arabic strings,
 * while `vars` performs `{token}` interpolation cleanly across all 5 languages.
 */
export function tr(
  lang: Language,
  fr: string,
  arFallback?: string,
  vars?: Record<string, string | number | null | undefined>
): string {
  if (lang === 'fr') {
    return interpolate(fr, vars);
  }
  const entry = PHRASE_DICT[fr] ?? NORMALIZED_PHRASE_DICT[normalizeLookupKey(fr)];
  if (lang === 'ar') {
    const resolvedAr = entry?.ar ?? arFallback ?? fr;
    return interpolate(resolvedAr, vars);
  }
  const resolved = entry?.[lang] ?? fr;
  return interpolate(resolved, vars);
}

export function isRtlLang(lang: Language): boolean {
  return lang === 'ar';
}

export function getLocaleForLang(lang: Language): string {
  switch (lang) {
    case 'en':
      return 'en-GB';
    case 'ar':
      return 'ar-TN';
    case 'es':
      return 'es-ES';
    case 'it':
      return 'it-IT';
    case 'fr':
    default:
      return 'fr-TN';
  }
}

export function getNumberLocaleForLang(lang: Language): string {
  switch (lang) {
    case 'en':
      return 'en-GB';
    case 'ar':
      return 'ar-TN-u-nu-latn';
    case 'es':
      return 'es-ES';
    case 'it':
      return 'it-IT';
    case 'fr':
    default:
      return 'fr-TN';
  }
}

export function formatDateLocalized(
  value: string | Date | number | null | undefined,
  lang: Language,
  options?: Intl.DateTimeFormatOptions
): string {
  if (value === null || value === undefined || value === '') return '-';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  try {
    return dt.toLocaleDateString(getNumberLocaleForLang(lang), options);
  } catch {
    return dt.toLocaleDateString('fr-TN', options);
  }
}

export function formatDateTimeLocalized(
  value: string | Date | number | null | undefined,
  lang: Language,
  options?: Intl.DateTimeFormatOptions
): string {
  if (value === null || value === undefined || value === '') return '-';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  try {
    return dt.toLocaleString(getNumberLocaleForLang(lang), options);
  } catch {
    return dt.toLocaleString('fr-TN', options);
  }
}

export function formatNumberLocalized(
  value: number,
  lang: Language,
  options?: Intl.NumberFormatOptions | number
): string {
  const num = Number(value) || 0;
  const resolvedOptions: Intl.NumberFormatOptions | undefined =
    typeof options === 'number' && Number.isFinite(options)
      ? {
          minimumFractionDigits: Math.max(0, Math.min(20, Math.trunc(options))),
          maximumFractionDigits: Math.max(0, Math.min(20, Math.trunc(options))),
        }
      : typeof options === 'object'
        ? options
        : undefined;
  try {
    return num.toLocaleString(getNumberLocaleForLang(lang), resolvedOptions);
  } catch {
    return num.toLocaleString('fr-TN', resolvedOptions);
  }
}

const FR_TRANSLATIONS = {
  // Brand
  brandName: 'OLIVERPA',
  brandSubtitle: 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
  companyTagline: 'Gestion de Stock & Système ERP Oléicole Intégré',

  // Nav
  navCuves: 'Gestion Cuves & Stock',
  navReceptions: 'Réception Olives',
  navProduction: 'Trituration & File',
  navCustomerHistory: 'Historique Clients',
  navGrignons: 'Vente Grignons',
  navPurchases: 'Achats & Fournisseurs',
  navFinances: 'Caisse & Finances ERP',
  navOperations: 'Mouvements & Bons',
  navClients: 'Répertoire Clients',
  navSettings: 'Paramètres & Sauvegarde',

  // Roles
  roleAdmin: 'Administrateur (Gérant)',
  roleOperator: 'Opérateur Machine',
  currentUser: 'Utilisateur connecté',
  switchRole: 'Changer de rôle',

  // Cuves Module
  cuvesTitle: 'État du Parc de Stockage (Cuves & Bassins)',
  cuvesSubtitle: 'Contrôle strict des capacités, taux de remplissage et répartition par producteur',
  totalCapacity: 'Capacité Totale',
  totalStockInTanks: 'Huile Stockée en Cuves',
  availableCapacity: 'Capacité Disponible',
  fillingRate: 'Taux Moyen de Remplissage',
  alertThreshold: 'Seuil d’alerte',
  activeTanks: 'Cuves Actives',
  newOperation: 'Nouveau Mouvement',
  stockIn: 'Réception / Entrée Stock',
  stockOut: 'Sortie / Retrait Stock',
  transfer: 'Transfert Inter-Cuves',
  tankDetails: 'Détail de la Cuve',
  emptyTank: 'Cuve Vide',
  fullTank: 'Cuve Pleine',
  clientAllocations: 'Répartition Clients dans cette Cuve',
  capacityReached: 'Capacité dépassée !',

  // Olive Reception
  receptionTitle: 'Réception & Pesée des Olives',
  receptionSubtitle: 'Enregistrement des arrivages, pesée brute/tare/net et émission des tickets',
  newOliveReception: 'Nouvelle Réception Olives',
  oliveVariety: 'Variété d’olives',
  boxesCount: 'Nombre de caisses / sacs',
  grossWeight: 'Poids Brut (KG)',
  tareWeight: 'Tare (KG)',
  netWeight: 'Poids Net (KG)',
  quality: 'Qualité / État sanitaire',
  qualitySuperieure: 'Supérieure / Saine',
  qualityStandard: 'Standard',
  qualityLeaves: 'Avec Feuilles / Rameaux',
  qualityPiquee: 'Piquée / Tombée',
  sendToQueue: 'Mettre en File de Trituration',
  receptionTicket: 'Ticket Réception Olives',

  // Production / Milling
  productionTitle: 'File de Trituration & Presse',
  productionSubtitle: 'Gestion des lots en attente, saisie opérateur en KG/L et calcul automatique du rendement',
  queueWaiting: 'En Attente de Broyage',
  queueInProgress: 'En Cours de Trituration',
  queueCompleted: 'Trituration Terminée & Confirmée',
  pressLine: 'Ligne de Presse / Broyeur',
  operatorInput: 'Saisie Opérateur d’Huile Produite',
  oilProducedKg: 'Huile Produite en KG',
  oilProducedL: 'Huile Produite en Litres',
  oilDensity: 'Densité appliquée (KG/L)',
  yieldPercent: 'Rendement Huile (%)',
  yieldL100Kg: 'Rendement (L / 100 KG)',
  grignonsEst: 'Frituration / Grignons Estimés (KG)',
  millingFees: 'Frais de Trituration',
  millingRateKg: 'Tarif Trituration (TND / KG)',
  millingMode: 'Mode de Paiement Frais',
  modeCash: 'Espèces',
  modeNature: 'En Nature / Huile',
  modeCheque: 'Chèque',
  modeCredit: 'À terme / Crédit',
  confirmProduction: 'Confirmer la Production',
  lockWarning: 'Une fois confirmée, la fiche est définitivement verrouillée pour les opérateurs ordinaires.',
  oilDestination: 'Destination de l’huile produite',
  destTakenHome: 'Enlèvement immédiat par le client (Sortie directe)',
  destStoreInTank: 'Déposer en Cuve de Stockage (Créer Bon d’Entrée Stock)',
  destUndefined: 'À définir avec le producteur',

  // Customer History
  customerHistoryTitle: 'Historique de Production par Client',
  customerHistorySubtitle: 'Suivi permanent des récoltes triturées, rendements obtenus et solde des frais',
  filterByClient: 'Filtrer par Client / Producteur',
  totalOlivesCrushed: 'Total Olives Triturées',
  totalOilProduced: 'Total Huile Produite',
  averageYield: 'Rendement Moyen',
  feesPaid: 'Frais Réglés',
  feesDue: 'Reste à Régler',
  oilTakenDirectly: 'Huile Emportée Directement',
  oilInStorage: 'Huile en Cuves de Stockage',
  transferToTankAction: 'Transférer en Cuve de Stockage',

  // Grignons Sales
  grignonsTitle: 'Vente des Grignons (Faytous)',
  grignonsSubtitle: 'Bons de vente indépendants sans gestion de stock (chargement direct par camion)',
  newGrignonSale: 'Nouveau Bon de Vente Grignons',
  buyerName: 'Acheteur / Usine d’extraction',
  truckPlate: 'Matricule du Camion (optionnel)',
  driverName: 'Nom du Chauffeur',
  netWeightTonnes: 'Poids Net (KG)',
  pricePerTonne: 'Prix par kg (TND / KG)',
  totalSaleTnd: 'Montant Total (TND)',
  paymentStatus: 'Statut Paiement',
  statusPaid: 'Payé',
  statusUnpaid: 'Non Payé / Crédit',

  // Common / UI
  search: 'Rechercher...',
  client: 'Client / Producteur',
  date: 'Date & Heure',
  operator: 'Opérateur',
  status: 'Statut',
  actions: 'Actions',
  save: 'Enregistrer',
  cancel: 'Annuler',
  print: 'Imprimer le Bon',
  exportExcel: 'Exporter Excel',
  downloadZip: 'Télécharger Projet (ZIP Complet)',
  confirm: 'Confirmer',
  delete: 'Supprimer',
  edit: 'Modifier',
  notes: 'Observations / Remarques',
  phone: 'Téléphone',
  code: 'Code',
  valide: 'Validé',
  annule: 'Annulé',
  syncStatus: 'Synchronisation Serveur',
  syncOnline: 'Connecté au Serveur',
  syncOffline: 'Mode Hors-Ligne (Stockage Local)',
  unitL: 'Litres (L)',
  unitKg: 'Kilogrammes (KG)',
  currency: 'TND',
  close: 'Fermer',
  back: 'Retour',
  all: 'Tous',
};

const AR_TRANSLATIONS: typeof FR_TRANSLATIONS = {
  brandName: 'OLIVERPA',
  brandSubtitle: 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
  companyTagline: 'نظام إدارة المخزون والمخطط الشامل لمعاصر الزيتون',

  navCuves: 'إدارة الخزانات والمخزون',
  navReceptions: 'استلام الزيتون',
  navProduction: 'العصر وخط الإنتاج',
  navCustomerHistory: 'سجل الحرفاء والإنتاج',
  navGrignons: 'بيع الفيتورة (القرين)',
  navPurchases: 'المشتريات والمزودين',
  navFinances: 'الصندوق والمالية',
  navOperations: 'الحركات والوصولات',
  navClients: 'دليل الحرفاء والفلاحين',
  navSettings: 'الإعدادات والنسخ الاحتياطي',

  roleAdmin: 'مدير المعصرة (مشرف)',
  roleOperator: 'عامل الماكينة والوزن',
  currentUser: 'المستخدم الحالي',
  switchRole: 'تغيير الدور',

  cuvesTitle: 'وضعية خزانات الزيت (البيال والمصارف)',
  cuvesSubtitle: 'مراقبة دقيقة للطاقة الاستيعابية، نسبة الامتلاء وتوزيع الزيت حسب كل حريف',
  totalCapacity: 'طاقة الاستيعاب الإجمالية',
  totalStockInTanks: 'الزيت المخزن بالخزانات',
  availableCapacity: 'الطاقة الشاغرة',
  fillingRate: 'معدل الامتلاء العام',
  alertThreshold: 'حد التنبيه',
  activeTanks: 'الخزانات قيد الاستخدام',
  newOperation: 'حركة جديدة',
  stockIn: 'وصل دخول / إيداع زيت',
  stockOut: 'وصل خروج / تسليم زيت',
  transfer: 'تحويل بين الخزانات',
  tankDetails: 'تفاصيل الخزان',
  emptyTank: 'خزان فارغ',
  fullTank: 'خزان ممتلئ',
  clientAllocations: 'تفصيل الحرفاء في هذا الخزان',
  capacityReached: 'تم تجاوز طاقة استيعاب الخزان !',

  receptionTitle: 'استلام ووزن الزيتون',
  receptionSubtitle: 'تسجيل وصولات الزيتون، الوزن الإجمالي/الفارغ/الصافي وطباعة الوصولات',
  newOliveReception: 'تسجيل استلام زيتون جديد',
  oliveVariety: 'صنف الزيتون',
  boxesCount: 'عدد الصناديق / الأكياس',
  grossWeight: 'الوزن الجملي (كغ)',
  tareWeight: 'وزن الفارغ (كغ)',
  netWeight: 'الوزن الصافي (كغ)',
  quality: 'الحالة والجودة',
  qualitySuperieure: 'ممتازة / سليمة',
  qualityStandard: 'عادية',
  qualityLeaves: 'تحتوي على أوراق وأغصان',
  qualityPiquee: 'ساقطة / مصابة',
  sendToQueue: 'إحالة إلى طابور العصر',
  receptionTicket: 'تذكرة استلام الزيتون',

  productionTitle: 'طابور العصر والماكينات',
  productionSubtitle: 'متابعة الدفعات قيد الانتظار، إدخال كمية الزيت بالكغ أو اللتر واحتساب المردود تلقائياً',
  queueWaiting: 'في انتظار العصر',
  queueInProgress: 'قيد العصر الآن',
  queueCompleted: 'تم العصر وتأكيد الدفعة',
  pressLine: 'خط العصر / الماكينة',
  operatorInput: 'إدخال المشغّل لكمية الزيت',
  oilProducedKg: 'الزيت المنتج بالكيلوغرام',
  oilProducedL: 'الزيت المنتج باللتر',
  oilDensity: 'الكثافة المعتمدة (كغ/ل)',
  yieldPercent: 'مردود الزيت (%)',
  yieldL100Kg: 'المردود (لتر لكل 100 كغ)',
  grignonsEst: 'الفيتورة الناتجة التقديرية (كغ)',
  millingFees: 'معلوم العصر (أتعاب المعصرة)',
  millingRateKg: 'سعر العصر (د.ت / كغ)',
  millingMode: 'طريقة دفع معلوم العصر',
  modeCash: 'نقداً',
  modeNature: 'بالفائدة (زيت)',
  modeCheque: 'شيك',
  modeCredit: 'مؤجل / على الحساب',
  confirmProduction: 'تأكيد عملية العصر',
  lockWarning: 'بعد التأكيد يتم قفل المعطيات نهائياً ولا يمكن تعديلها إلا من قبل المدير.',
  oilDestination: 'وجهة الزيت المستخرج',
  destTakenHome: 'استلام فوري من قبل الحريف',
  destStoreInTank: 'إيداع في خزانات المعصرة (إنشاء وصل دخول مخزون)',
  destUndefined: 'لم يحدد بعد',

  customerHistoryTitle: 'سجل إنتاج الحرفاء والفلاحين',
  customerHistorySubtitle: 'متابعة شاملة لكميات الزيتون المعصورة، المردود ومستحقات المعصرة',
  filterByClient: 'تصفية حسب الحريف',
  totalOlivesCrushed: 'مجموع الزيتون المعصور',
  totalOilProduced: 'مجموع الزيت المستخرج',
  averageYield: 'معدل المردود',
  feesPaid: 'المبالغ المستخلصة',
  feesDue: 'المتبقي للخلاص',
  oilTakenDirectly: 'الزيت المستلم فوراً',
  oilInStorage: 'الزيت المودع بالخزانات',
  transferToTankAction: 'تحويل إلى خزان التخزين',

  grignonsTitle: 'بيع الفيتورة (عقد بيع فوري)',
  grignonsSubtitle: 'وصولات بيع مستقلة بدون إدارة مخزون محدد (شحن مباشر على الشاحنات)',
  newGrignonSale: 'وصل بيع فيتورة جديد',
  buyerName: 'الشاري / مصنع الفيتورة',
  truckPlate: 'رقم تسجيل الشاحنة (اختياري)',
  driverName: 'اسم السائق',
  netWeightTonnes: 'الوزن الصافي (كغ)',
  pricePerTonne: 'سعر الكيلوغرام (د.ت / كغ)',
  totalSaleTnd: 'المبلغ الجملي (دينار تونسي)',
  paymentStatus: 'حالة الخلاص',
  statusPaid: 'خالص',
  statusUnpaid: 'غير خالص / مؤجل',

  search: 'بحث...',
  client: 'الحريف / الفلاح',
  date: 'التاريخ والتوقيت',
  operator: 'المشغّل',
  status: 'الحالة',
  actions: 'الإجراءات',
  save: 'حفظ',
  cancel: 'إلغاء',
  print: 'طباعة الوصل',
  exportExcel: 'تصدير إكسل',
  downloadZip: 'تحميل المشروع (ملف ZIP كامل)',
  confirm: 'تأكيد',
  delete: 'حذف',
  edit: 'تعديل',
  notes: 'ملاحظات',
  phone: 'الهاتف',
  code: 'الرمز',
  valide: 'مؤكد',
  annule: 'ملغى',
  syncStatus: 'حالة الاتصال',
  syncOnline: 'متصل',
  syncOffline: 'وضع العمل المحلي (دون إنترنت)',
  unitL: 'لتر',
  unitKg: 'كغ',
  currency: 'د.ت',
  close: 'إغلاق',
  back: 'رجوع',
  all: 'الكل',
};

const EN_TRANSLATIONS: typeof FR_TRANSLATIONS = {
  brandName: 'OLIVERPA',
  brandSubtitle: 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
  companyTagline: 'Integrated Olive Mill Inventory & ERP System',

  navCuves: 'Tanks & Stock Management',
  navReceptions: 'Olive Reception',
  navProduction: 'Milling & Queue',
  navCustomerHistory: 'Customer History',
  navGrignons: 'Pomace Sales',
  navPurchases: 'Purchases & Suppliers',
  navFinances: 'Cash Register & Finances',
  navOperations: 'Movements & Vouchers',
  navClients: 'Customer Directory',
  navSettings: 'Settings & Backup',

  roleAdmin: 'Administrator (Manager)',
  roleOperator: 'Machine Operator',
  currentUser: 'Signed-in User',
  switchRole: 'Switch Role',

  cuvesTitle: 'Storage Facility Overview (Tanks & Basins)',
  cuvesSubtitle: 'Strict capacity monitoring, fill rates and producer stock allocation',
  totalCapacity: 'Total Capacity',
  totalStockInTanks: 'Oil Stored in Tanks',
  availableCapacity: 'Available Capacity',
  fillingRate: 'Average Fill Rate',
  alertThreshold: 'Alert Threshold',
  activeTanks: 'Active Tanks',
  newOperation: 'New Movement',
  stockIn: 'Stock Deposit / Receipt',
  stockOut: 'Stock Withdrawal / Exit',
  transfer: 'Inter-Tank Transfer',
  tankDetails: 'Tank Details',
  emptyTank: 'Empty Tank',
  fullTank: 'Full Tank',
  clientAllocations: 'Customer Allocations in this Tank',
  capacityReached: 'Capacity exceeded!',

  receptionTitle: 'Olive Reception & Weighing',
  receptionSubtitle: 'Record deliveries, gross/tare/net weighing and issue tickets',
  newOliveReception: 'New Olive Reception',
  oliveVariety: 'Olive Variety',
  boxesCount: 'Number of Crates / Bags',
  grossWeight: 'Gross Weight (KG)',
  tareWeight: 'Tare (KG)',
  netWeight: 'Net Weight (KG)',
  quality: 'Quality / Sanitary State',
  qualitySuperieure: 'Superior / Healthy',
  qualityStandard: 'Standard',
  qualityLeaves: 'With Leaves / Twigs',
  qualityPiquee: 'Bruised / Fallen',
  sendToQueue: 'Send to Milling Queue',
  receptionTicket: 'Olive Reception Ticket',

  productionTitle: 'Milling & Press Queue',
  productionSubtitle: 'Manage queued batches, operator oil output entry in KG/L and auto yield calculation',
  queueWaiting: 'Waiting for Milling',
  queueInProgress: 'Milling in Progress',
  queueCompleted: 'Milling Completed & Confirmed',
  pressLine: 'Press / Milling Line',
  operatorInput: 'Operator Oil Output Entry',
  oilProducedKg: 'Oil Produced (KG)',
  oilProducedL: 'Oil Produced (Litres)',
  oilDensity: 'Applied Density (KG/L)',
  yieldPercent: 'Oil Yield (%)',
  yieldL100Kg: 'Yield (L / 100 KG)',
  grignonsEst: 'Estimated Pomace (KG)',
  millingFees: 'Milling Fees',
  millingRateKg: 'Milling Rate (TND / KG)',
  millingMode: 'Fee Payment Method',
  modeCash: 'Cash',
  modeNature: 'In-Kind / Oil',
  modeCheque: 'Cheque',
  modeCredit: 'On Credit / Term',
  confirmProduction: 'Confirm Production',
  lockWarning: 'Once confirmed, the batch record is permanently locked for standard operators.',
  oilDestination: 'Produced Oil Destination',
  destTakenHome: 'Immediate customer pickup (Direct exit)',
  destStoreInTank: 'Deposit in Storage Tank (Create Stock Entry Voucher)',
  destUndefined: 'To be decided with producer',

  customerHistoryTitle: 'Customer Production History',
  customerHistorySubtitle: 'Ongoing tracking of milled harvests, yields and fee balances',
  filterByClient: 'Filter by Customer / Producer',
  totalOlivesCrushed: 'Total Olives Milled',
  totalOilProduced: 'Total Oil Produced',
  averageYield: 'Average Yield',
  feesPaid: 'Fees Paid',
  feesDue: 'Balance Due',
  oilTakenDirectly: 'Oil Taken Directly',
  oilInStorage: 'Oil in Storage Tanks',
  transferToTankAction: 'Transfer to Storage Tank',

  grignonsTitle: 'Olive Pomace Sales',
  grignonsSubtitle: 'Standalone sales vouchers without stock tracking (direct truck loading)',
  newGrignonSale: 'New Pomace Sale Voucher',
  buyerName: 'Buyer / Extraction Plant',
  truckPlate: 'Truck License Plate (optional)',
  driverName: 'Driver Name',
  netWeightTonnes: 'Net Weight (KG)',
  pricePerTonne: 'Price per kg (TND / KG)',
  totalSaleTnd: 'Total Amount (TND)',
  paymentStatus: 'Payment Status',
  statusPaid: 'Paid',
  statusUnpaid: 'Unpaid / Credit',

  search: 'Search...',
  client: 'Customer / Producer',
  date: 'Date & Time',
  operator: 'Operator',
  status: 'Status',
  actions: 'Actions',
  save: 'Save',
  cancel: 'Cancel',
  print: 'Print Voucher',
  exportExcel: 'Export Excel',
  downloadZip: 'Download Project (Full ZIP)',
  confirm: 'Confirm',
  delete: 'Delete',
  edit: 'Edit',
  notes: 'Notes / Remarks',
  phone: 'Phone',
  code: 'Code',
  valide: 'Validated',
  annule: 'Cancelled',
  syncStatus: 'Server Sync',
  syncOnline: 'Connected to Server',
  syncOffline: 'Offline Mode (Local Storage)',
  unitL: 'Litres (L)',
  unitKg: 'Kilograms (KG)',
  currency: 'TND',
  close: 'Close',
  back: 'Back',
  all: 'All',
};

const ES_TRANSLATIONS: typeof FR_TRANSLATIONS = {
  brandName: 'OLIVERPA',
  brandSubtitle: 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
  companyTagline: 'Gestión de Stock y Sistema ERP Oleícola Integrado',

  navCuves: 'Gestión de Depósitos y Stock',
  navReceptions: 'Recepción de Aceituna',
  navProduction: 'Molturación y Cola',
  navCustomerHistory: 'Historial de Clientes',
  navGrignons: 'Venta de Orujo',
  navPurchases: 'Compras y Proveedores',
  navFinances: 'Caja y Finanzas ERP',
  navOperations: 'Movimientos y Albaranes',
  navClients: 'Directorio de Clientes',
  navSettings: 'Configuración y Copias',

  roleAdmin: 'Administrador (Gerente)',
  roleOperator: 'Operador de Maquinaria',
  currentUser: 'Usuario conectado',
  switchRole: 'Cambiar de rol',

  cuvesTitle: 'Estado del Parque de Almacenamiento (Depósitos)',
  cuvesSubtitle: 'Control estricto de capacidades, llenado y reparto por productor',
  totalCapacity: 'Capacidad Total',
  totalStockInTanks: 'Aceite en Depósitos',
  availableCapacity: 'Capacidad Disponible',
  fillingRate: 'Tasa Media de Llenado',
  alertThreshold: 'Umbral de alerta',
  activeTanks: 'Depósitos Activos',
  newOperation: 'Nuevo Movimiento',
  stockIn: 'Recepción / Entrada Stock',
  stockOut: 'Salida / Retirada Stock',
  transfer: 'Trasvase entre Depósitos',
  tankDetails: 'Detalle del Depósito',
  emptyTank: 'Depósito Vacío',
  fullTank: 'Depósito Lleno',
  clientAllocations: 'Reparto de Clientes en este Depósito',
  capacityReached: '¡Capacidad superada!',

  receptionTitle: 'Recepción y Pesaje de Aceituna',
  receptionSubtitle: 'Registro de entradas, peso bruto/tara/neto y emisión de tickets',
  newOliveReception: 'Nueva Recepción de Aceituna',
  oliveVariety: 'Variedad de aceituna',
  boxesCount: 'Número de cajas / sacos',
  grossWeight: 'Peso Bruto (KG)',
  tareWeight: 'Tara (KG)',
  netWeight: 'Peso Neto (KG)',
  quality: 'Calidad / Estado sanitario',
  qualitySuperieure: 'Superior / Sana',
  qualityStandard: 'Estándar',
  qualityLeaves: 'Con Hojas / Ramas',
  qualityPiquee: 'Picada / Caída',
  sendToQueue: 'Enviar a Cola de Molturación',
  receptionTicket: 'Ticket de Recepción',

  productionTitle: 'Cola de Molturación y Prensa',
  productionSubtitle: 'Gestión de lotes en espera, registro en KG/L y cálculo automático de rendimiento',
  queueWaiting: 'En Espera de Molienda',
  queueInProgress: 'En Curso de Molturación',
  queueCompleted: 'Molturación Finalizada y Confirmada',
  pressLine: 'Línea de Prensa / Molino',
  operatorInput: 'Registro de Aceite Producido',
  oilProducedKg: 'Aceite Producido en KG',
  oilProducedL: 'Aceite Producido en Litros',
  oilDensity: 'Densidad aplicada (KG/L)',
  yieldPercent: 'Rendimiento Aceite (%)',
  yieldL100Kg: 'Rendimiento (L / 100 KG)',
  grignonsEst: 'Orujo Estimado (KG)',
  millingFees: 'Gastos de Molturación',
  millingRateKg: 'Tarifa Molturación (TND / KG)',
  millingMode: 'Método de Pago',
  modeCash: 'Efectivo',
  modeNature: 'En Especie / Aceite',
  modeCheque: 'Cheque',
  modeCredit: 'A plazo / Crédito',
  confirmProduction: 'Confirmar Producción',
  lockWarning: 'Una vez confirmada, la ficha queda bloqueada definitivamente para operadores estándar.',
  oilDestination: 'Destino del aceite producido',
  destTakenHome: 'Retirada inmediata por el cliente (Salida directa)',
  destStoreInTank: 'Depositar en Depósito (Crear Albarán de Entrada)',
  destUndefined: 'Por definir con el productor',

  customerHistoryTitle: 'Historial de Producción por Cliente',
  customerHistorySubtitle: 'Seguimiento de cosechas molturadas, rendimientos y saldo de tarifas',
  filterByClient: 'Filtrar por Cliente / Productor',
  totalOlivesCrushed: 'Total Aceituna Molturada',
  totalOilProduced: 'Total Aceite Producido',
  averageYield: 'Rendimiento Medio',
  feesPaid: 'Tarifas Pagadas',
  feesDue: 'Saldo Pendiente',
  oilTakenDirectly: 'Aceite Retirado Directamente',
  oilInStorage: 'Aceite en Depósitos',
  transferToTankAction: 'Transferir a Depósito',

  grignonsTitle: 'Venta de Orujo (Faytous)',
  grignonsSubtitle: 'Albaranes independientes sin control de stock (carga directa en camión)',
  newGrignonSale: 'Nuevo Albarán de Venta de Orujo',
  buyerName: 'Comprador / Extractora',
  truckPlate: 'Matrícula del Camión (opcional)',
  driverName: 'Nombre del Conductor',
  netWeightTonnes: 'Peso Neto (KG)',
  pricePerTonne: 'Precio por kg (TND / KG)',
  totalSaleTnd: 'Importe Total (TND)',
  paymentStatus: 'Estado de Pago',
  statusPaid: 'Pagado',
  statusUnpaid: 'Impago / Crédito',

  search: 'Buscar...',
  client: 'Cliente / Productor',
  date: 'Fecha y Hora',
  operator: 'Operador',
  status: 'Estado',
  actions: 'Acciones',
  save: 'Guardar',
  cancel: 'Cancelar',
  print: 'Imprimir Comprobante',
  exportExcel: 'Exportar Excel',
  downloadZip: 'Descargar Proyecto (ZIP Completo)',
  confirm: 'Confirmar',
  delete: 'Eliminar',
  edit: 'Editar',
  notes: 'Observaciones',
  phone: 'Teléfono',
  code: 'Código',
  valide: 'Validado',
  annule: 'Anulado',
  syncStatus: 'Sincronización Servidor',
  syncOnline: 'Conectado al Servidor',
  syncOffline: 'Modo Sin Conexión (Local)',
  unitL: 'Litros (L)',
  unitKg: 'Kilogramos (KG)',
  currency: 'TND',
  close: 'Cerrar',
  back: 'Volver',
  all: 'Todos',
};

const IT_TRANSLATIONS: typeof FR_TRANSLATIONS = {
  brandName: 'OLIVERPA',
  brandSubtitle: 'أوليفيربا لإنتاج وتخزين زيت الزيتون',
  companyTagline: 'Gestione Stock e Sistema ERP Oleario Integrato',

  navCuves: 'Gestione Cisterne e Stock',
  navReceptions: 'Ricevimento Olive',
  navProduction: 'Molitura e Coda',
  navCustomerHistory: 'Storico Clienti',
  navGrignons: 'Vendita Sansa',
  navPurchases: 'Acquisti e Fornitori',
  navFinances: 'Cassa e Finanze ERP',
  navOperations: 'Movimenti e Buoni',
  navClients: 'Elenco Clienti',
  navSettings: 'Impostazioni e Backup',

  roleAdmin: 'Amministratore (Gestore)',
  roleOperator: 'Operatore Impianto',
  currentUser: 'Utente connesso',
  switchRole: 'Cambia ruolo',

  cuvesTitle: 'Stato Impianto di Stoccaggio (Cisterne)',
  cuvesSubtitle: 'Controllo rigoroso delle capacità, riempimento e ripartizione per produttore',
  totalCapacity: 'Capacità Totale',
  totalStockInTanks: 'Olio in Cisterne',
  availableCapacity: 'Capacità Disponibile',
  fillingRate: 'Tasso Medio di Riempimento',
  alertThreshold: 'Soglia di allerta',
  activeTanks: 'Cisterne Attive',
  newOperation: 'Nuovo Movimento',
  stockIn: 'Ricevimento / Ingresso Stock',
  stockOut: 'Uscita / Prelievo Stock',
  transfer: 'Travaso tra Cisterne',
  tankDetails: 'Dettaglio Cisterna',
  emptyTank: 'Cisterna Vuota',
  fullTank: 'Cisterna Piena',
  clientAllocations: 'Ripartizione Clienti nella Cisterna',
  capacityReached: 'Capacità superata!',

  receptionTitle: 'Ricevimento e Pesatura Olive',
  receptionSubtitle: 'Registrazione arrivi, peso lordo/tara/netto ed emissione ricevute',
  newOliveReception: 'Nuovo Ricevimento Olive',
  oliveVariety: 'Varietà di olive',
  boxesCount: 'Numero casse / sacchi',
  grossWeight: 'Peso Lordo (KG)',
  tareWeight: 'Tara (KG)',
  netWeight: 'Peso Netto (KG)',
  quality: 'Qualità / Stato sanitario',
  qualitySuperieure: 'Superiore / Sana',
  qualityStandard: 'Standard',
  qualityLeaves: 'Con Foglie / Rami',
  qualityPiquee: 'Bacata / Caduta',
  sendToQueue: 'Invia in Coda di Molitura',
  receptionTicket: 'Ricevuta Ingresso Olive',

  productionTitle: 'Coda di Molitura e Frantoio',
  productionSubtitle: 'Gestione lotti in attesa, inserimento olio in KG/L e calcolo automatico resa',
  queueWaiting: 'In Attesa di Frangitura',
  queueInProgress: 'Molitura in Corso',
  queueCompleted: 'Molitura Terminata e Confermata',
  pressLine: 'Linea di Spremitura / Frantoio',
  operatorInput: 'Inserimento Olio Prodotto',
  oilProducedKg: 'Olio Prodotto in KG',
  oilProducedL: 'Olio Prodotto in Litri',
  oilDensity: 'Densità applicata (KG/L)',
  yieldPercent: 'Resa Olio (%)',
  yieldL100Kg: 'Resa (L / 100 KG)',
  grignonsEst: 'Sansa Stimata (KG)',
  millingFees: 'Spese di Molitura',
  millingRateKg: 'Tariffa Molitura (TND / KG)',
  millingMode: 'Modalità Pagamento Spese',
  modeCash: 'Contanti',
  modeNature: 'In Natura / Olio',
  modeCheque: 'Assegno',
  modeCredit: 'A termine / Credito',
  confirmProduction: 'Conferma Produzione',
  lockWarning: 'Una volta confermata, la scheda è definitivamente bloccata per gli operatori standard.',
  oilDestination: 'Destinazione olio prodotto',
  destTakenHome: 'Ritiro immediato dal cliente (Uscita diretta)',
  destStoreInTank: 'Deposita in Cisterna (Crea Buono di Ingresso)',
  destUndefined: 'Da definire con il produttore',

  customerHistoryTitle: 'Storico Produzione per Cliente',
  customerHistorySubtitle: 'Monitoraggio raccolti moliti, rese ottenute e saldo spese',
  filterByClient: 'Filtra per Cliente / Produttore',
  totalOlivesCrushed: 'Totale Olive Molite',
  totalOilProduced: 'Totale Olio Prodotto',
  averageYield: 'Resa Media',
  feesPaid: 'Spese Saldate',
  feesDue: 'Residuo da Saldare',
  oilTakenDirectly: 'Olio Ritirato Direttamente',
  oilInStorage: 'Olio in Cisterne',
  transferToTankAction: 'Trasferisci in Cisterna',

  grignonsTitle: 'Vendita Sansa (Faytous)',
  grignonsSubtitle: 'Buoni di vendita indipendenti senza gestione stock (carico diretto su camion)',
  newGrignonSale: 'Nuovo Buono Vendita Sansa',
  buyerName: 'Acquirente / Sansificio',
  truckPlate: 'Targa Camion (opzionale)',
  driverName: 'Nome Autista',
  netWeightTonnes: 'Peso Netto (KG)',
  pricePerTonne: 'Prezzo al kg (TND / KG)',
  totalSaleTnd: 'Importo Totale (TND)',
  paymentStatus: 'Stato Pagamento',
  statusPaid: 'Pagato',
  statusUnpaid: 'Non Pagato / Credito',

  search: 'Cerca...',
  client: 'Cliente / Produttore',
  date: 'Data e Ora',
  operator: 'Operatore',
  status: 'Stato',
  actions: 'Azioni',
  save: 'Salva',
  cancel: 'Annulla',
  print: 'Stampa Buono',
  exportExcel: 'Esporta Excel',
  downloadZip: 'Scarica Progetto (ZIP Completo)',
  confirm: 'Conferma',
  delete: 'Elimina',
  edit: 'Modifica',
  notes: 'Osservazioni',
  phone: 'Telefono',
  code: 'Codice',
  valide: 'Validato',
  annule: 'Annullato',
  syncStatus: 'Sincronizzazione Server',
  syncOnline: 'Connesso al Server',
  syncOffline: 'Modalità Offline (Locale)',
  unitL: 'Litri (L)',
  unitKg: 'Chilogrammi (KG)',
  currency: 'TND',
  close: 'Chiudi',
  back: 'Indietro',
  all: 'Tutti',
};

export const translations: Record<Language, typeof FR_TRANSLATIONS> = {
  fr: FR_TRANSLATIONS,
  en: EN_TRANSLATIONS,
  ar: AR_TRANSLATIONS,
  es: ES_TRANSLATIONS,
  it: IT_TRANSLATIONS,
};

export function formatPaymentModeLabel(
  mode: string | undefined | null,
  lang: Language = 'fr'
): string {
  const m = (mode || '').toUpperCase();
  if (m === 'ESPECES') return tr(lang, 'Espèces', 'نقداً');
  if (m === 'CHEQUE') return tr(lang, 'Chèque', 'صك بنكي');
  if (m === 'VIREMENT') return tr(lang, 'Virement bancaire', 'تحويل بنكي');
  if (m === 'NATURE_HUILE' || m === 'EN_NATURE') {
    return tr(lang, 'En Nature (Fayda)', 'بالفائدة (زيت)');
  }
  if (m === 'CREDIT' || m === 'A_TERME') return tr(lang, 'À terme / Crédit', 'مؤجل / على الحساب');
  if (m === 'CARTE') return tr(lang, 'Carte bancaire', 'بطاقة بنكية');
  return mode || tr(lang, 'Non précisé', 'غير محدد');
}

export function formatPaymentStatusLabel(
  status: string | undefined | null,
  lang: Language = 'fr',
  feminine = false
): string {
  const s = (status || '').toUpperCase();
  if (s === 'PAYE') {
    if (lang === 'fr') return feminine ? 'Payée' : 'Payé';
    return tr(lang, 'Payé', 'خالص');
  }
  if (s === 'PARTIEL') return tr(lang, 'Partiel', 'خلاص جزئي');
  if (lang === 'fr') return feminine ? 'Impayée' : 'Impayé';
  return tr(lang, 'Impayé', 'غير خالص');
}

export function formatReceptionStatusLabel(
  status: string | undefined | null,
  lang: Language = 'fr'
): string {
  const s = (status || '').toUpperCase();
  if (s === 'RECU') return tr(lang, 'Reçu', 'مستلم (جديد)');
  if (s === 'EN_FILE') return tr(lang, 'En file', 'في طابور العصر');
  if (s === 'EN_COURS') return tr(lang, 'En cours', 'قيد العصر الآن');
  if (s === 'TERMINE') return tr(lang, 'Terminé', 'تم العصر');
  return status || '';
}

export function formatMovementTypeLabel(
  type: string | undefined | null,
  lang: Language = 'fr'
): string {
  const t = (type || '').toUpperCase();
  if (t === 'ENTREE') return tr(lang, "Bon d'Entrée", 'إيداع (دخول)');
  if (t === 'SORTIE') return tr(lang, 'Bon de Sortie', 'تسليم (خروج)');
  if (t === 'VENTE') return tr(lang, 'Sortie Vente (Bon VTE)', 'تسليم بيع (وصل بيع)');
  if (t === 'TRANSFERT_SORTIE') return tr(lang, 'Transfert Cuve (Sortie)', 'تحويل خزان (سحب)');
  if (t === 'TRANSFERT_ENTREE') return tr(lang, 'Transfert Cuve (Entrée)', 'تحويل خزان (إيداع)');
  if (t === 'TRANSFERT_PROPRIETE') return tr(lang, 'Transfert de Propriété', 'تحويل ملكية زيت');
  if (t === 'ANNULATION') return tr(lang, 'Annulation', 'إلغاء حركة');
  return type || '';
}
