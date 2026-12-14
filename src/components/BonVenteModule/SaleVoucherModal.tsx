import React, { useMemo, useState } from 'react';
import {
  X,
  Plus,
  Trash2,
  CheckCircle,
  AlertTriangle,
  Receipt,
  Layers,
  Wand2,
  User,
} from 'lucide-react';
import {
  SalesTankAllocation,
  SalesVoucher,
  SalesVoucherCreateInput,
  SalesVoucherItem,
} from '../../types/production';
import { TankStockDetail } from '../../types/stock';
import { Language, tr, isRtlLang, formatNumberLocalized } from '../../lib/i18n';
import { useBackdropClose } from '../../lib/useBackdropClose';
import { ModalPortal } from '../Common/ModalPortal';

interface SaleVoucherModalProps {
  tanks?: TankStockDetail[];
  editingVoucher?: SalesVoucher | null;
  operator: string;
  lang?: Language;
  onSave: (input: SalesVoucherCreateInput, editingVoucherId?: string) => Promise<void>;
  onClose: () => void;
}

interface AllocationRow {
  id: string;
  tank_id: string;
  party_id: string;
  quantity: string;
}

const getLocalTodayIsoDate = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const createEmptyLine = (): {
  id: string;
  designation: string;
  quantity: string;
  unit_price_tnd: string;
} => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  designation: '',
  quantity: '1',
  unit_price_tnd: '',
});

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

export function computeEffectiveTankAvailability(
  tanks: TankStockDetail[],
  editingVoucher?: SalesVoucher | null
): Map<string, number> {
  const oldByTank = new Map<string, number>();
  if (editingVoucher && editingVoucher.status !== 'ANNULE') {
    for (const a of editingVoucher.tank_allocations || []) {
      const prev = oldByTank.get(a.tank_id) || 0;
      oldByTank.set(a.tank_id, round3(prev + Number(a.quantity || 0)));
    }
  }
  const map = new Map<string, number>();
  for (const t of tanks) {
    const base = Math.max(0, Number(t.current_quantity || 0));
    const restored = oldByTank.get(t.tank.id) || 0;
    map.set(t.tank.id, round3(base + restored));
  }
  return map;
}

export function validateSalesVoucherAllocations(params: {
  tanks: TankStockDetail[];
  allocations: SalesTankAllocation[];
  totalVoucherQty: number;
  editingVoucher?: SalesVoucher | null;
  lang?: Language;
}): string | null {
  const { tanks, allocations, totalVoucherQty, editingVoucher, lang = 'fr' } = params;

  if (tanks.length === 0) {
    return tr(
      lang,
      'Aucune pile / cuve active disponible dans Gestion de Stock. Veuillez créer une cuve avec du stock avant de confirmer la vente.',
      'لا توجد أي خزانات / أكوام نشطة في إدارة المخزون. يرجى إنشاء خزان وتوفير مخزون أولاً.'
    );
  }

  if (allocations.length === 0) {
    return tr(
      lang,
      'Veuillez ajouter au moins une ligne de prélèvement par pile et propriétaire.',
      'يرجى إضافة سطر سحب واحد على الأقل يحدد الخزان والمالك.'
    );
  }

  const tankLookup = new Map(tanks.map((t) => [t.tank.id, t]));
  const requestedByTankParty = new Map<
    string,
    { tankId: string; tankLabel: string; partyId: string; ownerLabel: string; totalQty: number }
  >();
  const requestedByTank = new Map<string, { tankId: string; tankLabel: string; totalQty: number }>();

  let totalAllocated = 0;
  for (let i = 0; i < allocations.length; i++) {
    const alloc = allocations[i];
    const qty = round3(Number(alloc.quantity || 0));
    const tankDetail = tankLookup.get(alloc.tank_id);
    if (!tankDetail || tankDetail.tank.is_deleted) {
      return tr(
        lang,
        'La pile / cuve sélectionnée à la ligne {index} n’existe plus dans Gestion de Stock.',
        'الخزان المحدد في السطر رقم {index} غير موجود في إدارة المخزون.',
        { index: i + 1 }
      );
    }

    const tankLabel = `${tankDetail.tank.code} (${tankDetail.tank.name})`;

    if (!alloc.tank_id) {
      return tr(
        lang,
        'Veuillez sélectionner une pile / cuve pour la ligne {index}.',
        'يرجى اختيار خزان / كومة للسطر رقم {index}.',
        { index: i + 1 }
      );
    }

    if (!alloc.party_id) {
      return tr(
        lang,
        'Veuillez sélectionner le propriétaire de l’huile dans la cuve {tankLabel} (ligne {index}).',
        'يرجى اختيار مالك الزيت في الخزان {tankLabel} (السطر {index}).',
        { tankLabel, index: i + 1 }
      );
    }

    if (!Number.isFinite(qty) || qty <= 0) {
      return tr(
        lang,
        'Veuillez saisir une quantité valide (> 0) pour la ligne {index}.',
        'يرجى إدخال كمية صالحة (> 0) للسطر رقم {index}.',
        { index: i + 1 }
      );
    }

    const ownerBreakdown = tankDetail.clients_breakdown.find((cb) => cb.party_id === alloc.party_id);
    const ownerLabel = ownerBreakdown?.party_name || alloc.party_name || alloc.party_id;

    const tpKey = `${alloc.tank_id}::${alloc.party_id}`;
    const prevTp = requestedByTankParty.get(tpKey);
    requestedByTankParty.set(tpKey, {
      tankId: alloc.tank_id,
      tankLabel,
      partyId: alloc.party_id,
      ownerLabel,
      totalQty: round3((prevTp?.totalQty || 0) + qty),
    });

    const prevT = requestedByTank.get(alloc.tank_id);
    requestedByTank.set(alloc.tank_id, {
      tankId: alloc.tank_id,
      tankLabel,
      totalQty: round3((prevT?.totalQty || 0) + qty),
    });

    totalAllocated = round3(totalAllocated + qty);
  }

  for (const grp of requestedByTankParty.values()) {
    const tankDetail = tankLookup.get(grp.tankId);
    const ownerBreakdown = tankDetail?.clients_breakdown.find((cb) => cb.party_id === grp.partyId);
    let ownerAvail = ownerBreakdown ? Number(ownerBreakdown.quantity || 0) : 0;

    if (editingVoucher && editingVoucher.status !== 'ANNULE') {
      for (const prev of editingVoucher.tank_allocations || []) {
        if (prev.tank_id === grp.tankId && prev.party_id === grp.partyId) {
          ownerAvail = round3(ownerAvail + Number(prev.quantity || 0));
        }
      }
    }

    if (grp.totalQty > ownerAvail + 0.0001) {
      return tr(
        lang,
        'La quantité demandée pour {owner} dans la cuve {tank} ({qty} L) dépasse son solde disponible ({avail} L).',
        'الكمية المطلوبة للمالك {owner} في الخزان {tank} ({qty} لتر) تتجاوز رصيده المتوفر ({avail} لتر).',
        {
          owner: grp.ownerLabel,
          tank: grp.tankLabel,
          qty: formatNumberLocalized(grp.totalQty, lang, 3),
          avail: formatNumberLocalized(ownerAvail, lang, 3),
        }
      );
    }
  }

  for (const tGrp of requestedByTank.values()) {
    const tankDetail = tankLookup.get(tGrp.tankId);
    let tankAvail = tankDetail ? Number(tankDetail.current_quantity || 0) : 0;
    if (editingVoucher && editingVoucher.status !== 'ANNULE') {
      for (const prev of editingVoucher.tank_allocations || []) {
        if (prev.tank_id === tGrp.tankId) {
          tankAvail = round3(tankAvail + Number(prev.quantity || 0));
        }
      }
    }
    if (tGrp.totalQty > tankAvail + 0.0001) {
      return tr(
        lang,
        'Le prélèvement total sur la cuve {tank} ({qty} L) dépasse son stock physique disponible ({avail} L).',
        'إجمالي السحب من الخزان {tank} ({qty} لتر) يتجاوز المخزون الفعلي المتوفر ({avail} لتر).',
        {
          tank: tGrp.tankLabel,
          qty: formatNumberLocalized(tGrp.totalQty, lang, 3),
          avail: formatNumberLocalized(tankAvail, lang, 3),
        }
      );
    }
  }

  if (Math.abs(totalAllocated - round3(totalVoucherQty)) > 0.001) {
    const diff = round3(totalVoucherQty - totalAllocated);
    return tr(
      lang,
      'Le total des quantités réparties ({allocated} L) doit correspondre exactement à la quantité totale du bon de vente ({total} L). Reste à allouer : {diff} L.',
      'إجمالي الكمية الموزعة ({allocated} لتر) لا يطابق كمية الوصل ({total} لتر). المتبقي للتوزيع: {diff} لتر.',
      {
        allocated: formatNumberLocalized(totalAllocated, lang, 3),
        total: formatNumberLocalized(totalVoucherQty, lang, 3),
        diff: formatNumberLocalized(diff, lang, 3),
      }
    );
  }

  return null;
}

export const SaleVoucherModal: React.FC<SaleVoucherModalProps> = ({
  tanks = [],
  editingVoucher = null,
  operator,
  lang = 'fr',
  onSave,
  onClose,
}) => {
  const isRtl = isRtlLang(lang);
  const isEditing = Boolean(editingVoucher?.id);

  const [clientName, setClientName] = useState(editingVoucher?.client_name || '');
  const [clientPhone, setClientPhone] = useState(editingVoucher?.client_phone || '');
  const [voucherDate, setVoucherDate] = useState<string>(
    editingVoucher?.date || getLocalTodayIsoDate()
  );
  const [clientIdNumber, setClientIdNumber] = useState(editingVoucher?.client_id_number || '');
  const [taxId, setTaxId] = useState(editingVoucher?.tax_id || '');
  const [notes, setNotes] = useState(editingVoucher?.notes || '');
  const [lines, setLines] = useState(() => {
    if (editingVoucher && Array.isArray(editingVoucher.items) && editingVoucher.items.length > 0) {
      return editingVoucher.items.map((it, idx) => ({
        id: `edit-${idx}-${Date.now()}`,
        designation: it.designation,
        quantity: String(it.quantity),
        unit_price_tnd: String(it.unit_price_tnd),
      }));
    }
    return [createEmptyLine()];
  });

  const rawAvailability = useMemo(
    () => computeEffectiveTankAvailability(tanks, editingVoucher),
    [tanks, editingVoucher]
  );

  const activeTanks = useMemo(() => {
    const oldByTank = new Map<string, number>();
    if (editingVoucher && editingVoucher.status !== 'ANNULE') {
      for (const a of editingVoucher.tank_allocations || []) {
        const prev = oldByTank.get(a.tank_id) || 0;
        oldByTank.set(a.tank_id, round3(prev + Number(a.quantity || 0)));
      }
    }
    return tanks.filter((t) => {
      if (t.tank.is_deleted) return false;
      const restored = oldByTank.get(t.tank.id) || 0;
      const isUsable = t.tank.is_active || restored > 0.001;
      if (!isUsable) return false;
      const avail = rawAvailability.get(t.tank.id) ?? 0;
      const hasOwnerStock = t.clients_breakdown.length > 0 || restored > 0.001;
      return avail > 0.001 && hasOwnerStock;
    });
  }, [tanks, rawAvailability, editingVoucher]);

  const effectiveAvailability = useMemo(
    () => computeEffectiveTankAvailability(activeTanks, editingVoucher),
    [activeTanks, editingVoucher]
  );

  // Lignes de répartition de stock par pile et propriétaire
  const [allocationRows, setAllocationRows] = useState<AllocationRow[]>(() => {
    if (
      editingVoucher &&
      Array.isArray(editingVoucher.tank_allocations) &&
      editingVoucher.tank_allocations.length > 0
    ) {
      return editingVoucher.tank_allocations
        .filter((a) => activeTanks.some((t) => t.tank.id === a.tank_id))
        .map((a, idx) => {
          const foundTank = activeTanks.find((t) => t.tank.id === a.tank_id);
          const ownerId =
            a.party_id ||
            foundTank?.clients_breakdown[0]?.party_id ||
            '';
          return {
            id: `alloc-init-${idx}-${Date.now()}`,
            tank_id: a.tank_id,
            party_id: ownerId,
            quantity: String(a.quantity),
          };
        });
    }

    // Initialisation uniquement avec une pile disposant réellement de stock dans Gestion de Stock
    const tankWithStock = activeTanks.find(
      (t) => (effectiveAvailability.get(t.tank.id) ?? 0) > 0.001 && t.clients_breakdown.length > 0
    );
    if (tankWithStock) {
      const ownerId = tankWithStock.clients_breakdown[0]?.party_id || '';
      return [
        {
          id: `alloc-0-${Date.now()}`,
          tank_id: tankWithStock.tank.id,
          party_id: ownerId,
          quantity: '',
        },
      ];
    }
    return [];
  });

  // Synchronisation automatique si une pile est supprimée, désactivée ou vidée dans Gestion de Stock
  React.useEffect(() => {
    setAllocationRows((prev) => {
      if (activeTanks.length === 0) {
        return prev.length === 0 ? prev : [];
      }
      if (prev.length === 0) {
        const firstTank = activeTanks[0];
        return [
          {
            id: `alloc-sync-${Date.now()}`,
            tank_id: firstTank.tank.id,
            party_id: firstTank.clients_breakdown[0]?.party_id || '',
            quantity: '',
          },
        ];
      }
      let changed = false;
      const next = prev.map((row) => {
        const matchingTank = activeTanks.find((t) => t.tank.id === row.tank_id);
        if (!matchingTank) {
          changed = true;
          const fallbackTank = activeTanks[0];
          return {
            ...row,
            tank_id: fallbackTank.tank.id,
            party_id: fallbackTank.clients_breakdown[0]?.party_id || '',
            quantity: '',
          };
        }
        const restoredOwner =
          editingVoucher && editingVoucher.status !== 'ANNULE'
            ? (editingVoucher.tank_allocations || []).some(
                (a) => a.tank_id === row.tank_id && a.party_id === row.party_id
              )
            : false;
        const ownerValid =
          matchingTank.clients_breakdown.some((cb) => cb.party_id === row.party_id) ||
          restoredOwner;
        if (!ownerValid) {
          changed = true;
          return {
            ...row,
            party_id: matchingTank.clients_breakdown[0]?.party_id || '',
            quantity: '',
          };
        }
        return row;
      });
      return changed ? next : prev;
    });
  }, [activeTanks, editingVoucher]);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const backdropProps = useBackdropClose(onClose, isSubmitting);

  const computedLines = useMemo(() => {
    return lines.map((line) => {
      const qty = Number.parseFloat(line.quantity);
      const unitPrice = Number.parseFloat(line.unit_price_tnd);
      const validQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
      const validUnitPrice = Number.isFinite(unitPrice) && unitPrice >= 0 ? unitPrice : 0;
      const lineTotal = round3(validQty * validUnitPrice);
      return {
        ...line,
        qty: validQty,
        unitPrice: validUnitPrice,
        lineTotal,
      };
    });
  }, [lines]);

  const grandTotal = useMemo(() => {
    const sum = computedLines.reduce((acc, item) => acc + item.lineTotal, 0);
    return round3(sum);
  }, [computedLines]);

  const totalVoucherQty = useMemo(() => {
    const sum = computedLines.reduce((acc, item) => acc + item.qty, 0);
    return round3(sum);
  }, [computedLines]);

  const totalAllocatedQty = useMemo(() => {
    const sum = allocationRows.reduce((acc, r) => {
      const num = Number.parseFloat(r.quantity);
      return acc + (Number.isFinite(num) && num > 0 ? num : 0);
    }, 0);
    return round3(sum);
  }, [allocationRows]);

  const remainingToAllocate = useMemo(
    () => round3(totalVoucherQty - totalAllocatedQty),
    [totalVoucherQty, totalAllocatedQty]
  );

  const handleAddLine = () => {
    setLines((prev) => [...prev, createEmptyLine()]);
  };

  const handleRemoveLine = (id: string) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.id !== id) : prev));
  };

  const handleUpdateLine = (
    id: string,
    field: 'designation' | 'quantity' | 'unit_price_tnd',
    value: string
  ) => {
    setLines((prev) =>
      prev.map((line) => (line.id === id ? { ...line, [field]: value } : line))
    );
  };

  // Gestion des lignes de répartition
  const handleAddAllocationRow = () => {
    const tankCandidate =
      activeTanks.find((t) => (effectiveAvailability.get(t.tank.id) ?? 0) > 0 && t.clients_breakdown.length > 0) ||
      activeTanks.find((t) => (effectiveAvailability.get(t.tank.id) ?? 0) > 0) ||
      activeTanks[0];
    const ownerCandidate =
      tankCandidate?.clients_breakdown[0]?.party_id || '';
    const suggestedQty = remainingToAllocate > 0 ? String(remainingToAllocate) : '';

    setAllocationRows((prev) => [
      ...prev,
      {
        id: `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tank_id: tankCandidate ? tankCandidate.tank.id : '',
        party_id: ownerCandidate,
        quantity: suggestedQty,
      },
    ]);
  };

  const handleRemoveAllocationRow = (rowId: string) => {
    setAllocationRows((prev) => prev.filter((r) => r.id !== rowId));
  };

  const handleUpdateAllocationRow = (
    rowId: string,
    field: 'tank_id' | 'party_id' | 'quantity',
    value: string
  ) => {
    setAllocationRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        if (field === 'tank_id') {
          const selectedTank = activeTanks.find((t) => t.tank.id === value);
          const restoredOwner =
            editingVoucher?.tank_allocations?.find((a) => a.tank_id === value)?.party_id || '';
          const firstOwner =
            selectedTank?.clients_breakdown[0]?.party_id || restoredOwner;
          return { ...r, tank_id: value, party_id: firstOwner };
        }
        return { ...r, [field]: value };
      })
    );
  };

  // Calcul du solde disponible pour une ligne spécifique
  const getAvailableForAllocationRow = (rowId: string): number => {
    const row = allocationRows.find((r) => r.id === rowId);
    if (!row || !row.tank_id || !row.party_id) return 0;

    const tankDetail = activeTanks.find((t) => t.tank.id === row.tank_id);
    if (!tankDetail) return 0;

    const ownerBreakdown = tankDetail.clients_breakdown.find(
      (cb) => cb.party_id === row.party_id
    );
    let base = ownerBreakdown ? Number(ownerBreakdown.quantity || 0) : 0;

    // Ajouter ce qui était alloué dans le bon en cours d'édition pour ce couple exact
    if (editingVoucher && editingVoucher.status !== 'ANNULE') {
      for (const prev of editingVoucher.tank_allocations || []) {
        if (prev.tank_id === row.tank_id && prev.party_id === row.party_id) {
          base = round3(base + Number(prev.quantity || 0));
        }
      }
    }

    // Déduire ce qui est alloué dans les AUTRES lignes pour le même couple (cuve, propriétaire)
    const otherRowsAllocated = allocationRows.reduce((sum, r) => {
      if (r.id === rowId || r.tank_id !== row.tank_id || r.party_id !== row.party_id) {
        return sum;
      }
      const num = Number.parseFloat(r.quantity);
      return sum + (Number.isFinite(num) && num > 0 ? num : 0);
    }, 0);

    return round3(Math.max(0, base - otherRowsAllocated));
  };

  const handleFillMaxForAllocationRow = (rowId: string) => {
    const avail = getAvailableForAllocationRow(rowId);
    const otherRowsTotal = allocationRows.reduce((sum, r) => {
      if (r.id === rowId) return sum;
      const num = Number.parseFloat(r.quantity);
      return sum + (Number.isFinite(num) && num > 0 ? num : 0);
    }, 0);
    const needed = Math.max(0, round3(totalVoucherQty - otherRowsTotal));
    const fillQty = round3(Math.min(avail, needed));
    handleUpdateAllocationRow(
      rowId,
      'quantity',
      fillQty > 0 ? String(fillQty) : '0'
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!clientName.trim()) {
      setErrorMsg(tr(lang, 'Veuillez saisir le nom du client.', 'يرجى إدخال اسم الحريف.'));
      return;
    }

    if (!voucherDate) {
      setErrorMsg(
        tr(
          lang,
          'Veuillez sélectionner une date valide pour le bon.',
          'يرجى اختيار تاريخ صالح للوصل.'
        )
      );
      return;
    }

    const validItems: SalesVoucherItem[] = [];
    for (let i = 0; i < computedLines.length; i += 1) {
      const l = computedLines[i];
      if (!l.designation.trim()) {
        setErrorMsg(
          tr(
            lang,
            'Veuillez saisir la désignation de la ligne {index}.',
            'يرجى إدخال البيان أو اسم المادة للسطر رقم {index}.',
            { index: i + 1 }
          )
        );
        return;
      }
      if (!Number.isFinite(Number.parseFloat(l.quantity)) || l.qty <= 0) {
        setErrorMsg(
          tr(
            lang,
            'Veuillez saisir une quantité valide (> 0) pour la ligne {index}.',
            'يرجى إدخال كمية صالحة (> 0) للسطر رقم {index}.',
            { index: i + 1 }
          )
        );
        return;
      }
      if (
        l.unit_price_tnd.trim() === '' ||
        !Number.isFinite(Number.parseFloat(l.unit_price_tnd)) ||
        l.unitPrice < 0
      ) {
        setErrorMsg(
          tr(
            lang,
            'Veuillez saisir un prix unitaire valide pour la ligne {index}.',
            'يرجى إدخال سعر وحدة صالح للسطر رقم {index}.',
            { index: i + 1 }
          )
        );
        return;
      }
      validItems.push({
        designation: l.designation.trim(),
        quantity: l.qty,
        unit_price_tnd: l.unitPrice,
        total_price_tnd: l.lineTotal,
      });
    }

    if (isEditing && editingVoucher) {
      const paidAlready = Number(editingVoucher.paid_amount_tnd || 0);
      if (grandTotal + 0.001 < paidAlready) {
        setErrorMsg(
          tr(
            lang,
            'Le nouveau montant ({newAmount} TND) ne peut pas être inférieur au montant déjà encaissé ({paid} TND).',
            'لا يمكن أن يكون المبلغ الجديد ({newAmount} د.ت) أقل من المبلغ المدفوع مسبقاً ({paid} د.ت).',
            {
              newAmount: formatNumberLocalized(grandTotal, lang, 3),
              paid: formatNumberLocalized(paidAlready, lang, 3),
            }
          )
        );
        return;
      }
    }

    const tankAllocations: SalesTankAllocation[] = allocationRows
      .map((r) => {
        const tankDetail = activeTanks.find((t) => t.tank.id === r.tank_id);
        const ownerBreakdown = tankDetail?.clients_breakdown.find(
          (cb) => cb.party_id === r.party_id
        );
        const parsedQty = Number.parseFloat(r.quantity);
        return {
          tank_id: r.tank_id,
          tank_code: tankDetail?.tank.code,
          tank_name: tankDetail?.tank.name,
          party_id: r.party_id || undefined,
          party_name: ownerBreakdown?.party_name || undefined,
          party_code: ownerBreakdown?.party_code || undefined,
          quantity: Number.isFinite(parsedQty) ? round3(parsedQty) : 0,
        };
      })
      .filter((a) => a.tank_id.length > 0 && a.quantity > 0);

    const allocationError = validateSalesVoucherAllocations({
      tanks: activeTanks,
      allocations: tankAllocations,
      totalVoucherQty,
      editingVoucher,
      lang,
    });
    if (allocationError) {
      setErrorMsg(allocationError);
      return;
    }

    setIsSubmitting(true);
    try {
      await onSave(
        {
          client_name: clientName.trim(),
          client_phone: clientPhone.trim() || undefined,
          client_id_number: clientIdNumber.trim() || undefined,
          tax_id: taxId.trim() || undefined,
          date: voucherDate,
          items: validItems,
          tank_allocations: tankAllocations,
          total_price_tnd: grandTotal,
          payment_status: editingVoucher?.payment_status || 'IMPAYE',
          notes: notes.trim() || undefined,
          operator,
        },
        editingVoucher?.id
      );
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          tr(
            lang,
            'Erreur lors de l’enregistrement du bon de vente.',
            'حدث خطأ أثناء حفظ وصل البيع.'
          )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const allocationMatched = Math.abs(remainingToAllocate) <= 0.001 && totalVoucherQty > 0;

  return (
    <ModalPortal>
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      {...backdropProps}
      className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 erp-fade-enter"
    >
      <div className="erp-glass-surface rounded-t-3xl sm:rounded-3xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[92dvh] erp-sheet-enter">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#1c1730]/95 shrink-0">
          <span className="w-10 h-1 rounded-full bg-white/25" />
        </div>
        <div className="bg-[#1c1730]/95 text-white px-4 sm:px-6 py-3.5 sm:py-5 border-b border-violet-300/12 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 sm:p-2.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 shrink-0">
              <Receipt className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black text-white truncate">
                {isEditing
                  ? tr(
                      lang,
                      'Modifier Bon de Vente {num}',
                      'تعديل وصل البيع {num}',
                      { num: editingVoucher?.doc_number || '' }
                    )
                  : tr(lang, 'Nouveau Bon de Vente', 'وصل بيع جديد')}
              </h3>
              <p className="text-[11px] sm:text-xs text-violet-300/65 font-medium truncate">
                {tr(
                  lang,
                  'Facturation directe & prélèvement multi-propriétaires en stock',
                  'إصدار وصل بيع وخصم المخزون حسب الخزان والمالك'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 sm:p-2 rounded-full hover:bg-white/10 text-violet-200/70 hover:text-white transition cursor-pointer shrink-0"
            aria-label={tr(lang, 'Fermer', 'إغلاق')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-5">
          {errorMsg && (
            <div className="p-3.5 bg-rose-500/15 border border-rose-400/35 rounded-2xl flex items-start gap-2.5 text-xs text-rose-200 font-bold">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <div className="flex-1 whitespace-pre-wrap">{errorMsg}</div>
            </div>
          )}

          {/* 1. Informations Client & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 bg-[#151126]/60 p-4 rounded-2xl border border-violet-300/12">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold uppercase text-violet-300/70 mb-1">
                {tr(lang, 'Nom ou Raison Sociale Client *', 'اسم الحريف أو الشركة *')}
              </label>
              <input
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder={tr(lang, 'ex: Société Al Jazira, Mohamed...', 'مثال: شركة الجزيرة، محمد...')}
                className="w-full px-3 py-2 bg-[#120f1e] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-bold text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-violet-300/70 mb-1">
                {tr(lang, 'Téléphone', 'الهاتف')}
              </label>
              <input
                type="tel"
                dir="ltr"
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="+216 -- --- ---"
                className="w-full px-3 py-2 bg-[#120f1e] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-mono text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-violet-300/70 mb-1">
                {tr(lang, 'Date de la vente *', 'تاريخ البيع *')}
              </label>
              <input
                type="date"
                required
                dir="ltr"
                value={voucherDate}
                onChange={(e) => setVoucherDate(e.target.value)}
                className="w-full px-3 py-2 bg-[#120f1e] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-violet-300/70 mb-1">
                {tr(lang, 'CIN / Passeport', 'ب.ت.و / جواز')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={clientIdNumber}
                onChange={(e) => setClientIdNumber(e.target.value)}
                placeholder="12345678"
                className="w-full px-3 py-2 bg-[#120f1e] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-mono text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-bold uppercase text-violet-300/70 mb-1">
                {tr(lang, 'Matricule Fiscal / Code TVA', 'المعرف الجبائي')}
              </label>
              <input
                type="text"
                dir="ltr"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                placeholder="ex: 1234567/A/M/000"
                className="w-full px-3 py-2 bg-[#120f1e] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-mono text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
              />
            </div>
          </div>

          {/* 2. Lignes d'articles vendus */}
          <div className="bg-[#151126]/60 p-4 rounded-2xl border border-violet-300/12 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-violet-300/12 pb-2.5">
              <h4 className="text-xs font-black uppercase tracking-wider text-white">
                {tr(lang, 'Articles vendus & Tarification', 'المواد المباعة والتسعير')}
              </h4>
              <button
                type="button"
                onClick={handleAddLine}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/30 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Ajouter un article', 'إضافة مادة')}</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {computedLines.map((line, index) => (
                <div
                  key={line.id}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2.5 bg-[#120f1e]/85 p-3 rounded-xl border border-violet-300/15 items-end"
                >
                  <div className="md:col-span-5">
                    <label className="block text-[11px] font-bold uppercase text-violet-300/70 mb-1">
                      {tr(lang, 'Désignation', 'البيان / المادة')}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder={tr(lang, 'ex: Huile Vierge Extra, Fût 30L...', 'مثال: زيت زيتون بكر ممتاز...')}
                      value={line.designation}
                      onChange={(e) => handleUpdateLine(line.id, 'designation', e.target.value)}
                      className="w-full px-3 py-2 bg-[#18132b] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-bold text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold uppercase text-violet-300/70 mb-1">
                      {tr(lang, 'Quantité (L)', 'الكمية (لتر)')}
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      min="0.001"
                      required
                      dir="ltr"
                      value={line.quantity}
                      onChange={(e) => handleUpdateLine(line.id, 'quantity', e.target.value)}
                      className="w-full px-3 py-2 bg-[#18132b] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-mono font-bold text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold uppercase text-violet-300/70 mb-1">
                      {tr(lang, 'Prix Unitaire (TND)', 'سعر الوحدة (د.ت)')}
                    </label>
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      required
                      dir="ltr"
                      value={line.unit_price_tnd}
                      onChange={(e) => handleUpdateLine(line.id, 'unit_price_tnd', e.target.value)}
                      placeholder="0.000"
                      className="w-full px-3 py-2 bg-[#18132b] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-mono font-bold text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-bold uppercase text-violet-300/70 mb-1">
                      {tr(lang, 'Prix Total', 'المبلغ الجملي')}
                    </label>
                    <div
                      className={`w-full px-3 py-2 bg-emerald-500/15 border border-emerald-400/25 rounded-xl text-sm font-black text-emerald-300 font-mono ${
                        isRtl ? 'text-left' : 'text-right'
                      } tabular-nums`}
                      dir="ltr"
                    >
                      {formatNumberLocalized(line.lineTotal, lang, 3)}
                    </div>
                  </div>
                  <div className="md:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleRemoveLine(line.id)}
                      disabled={lines.length === 1}
                      title={tr(lang, 'Supprimer cette ligne', 'حذف هذا السطر')}
                      className="w-full md:w-auto px-3 md:px-2 py-2 text-violet-300/70 md:text-violet-300/50 hover:text-rose-300 hover:bg-rose-500/15 border border-violet-300/15 md:border-transparent rounded-xl disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 min-h-[40px]"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span className="md:hidden text-xs font-bold">
                        {tr(lang, 'Supprimer', 'حذف السطر')}
                      </span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Section FONDAMENTALE : Répartition du stock par pile et propriétaire */}
          <div className="bg-[#151126]/85 p-4 sm:p-5 rounded-2xl border-2 border-emerald-500/40 space-y-4 shadow-lg shadow-emerald-950/20">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-300/15 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300">
                  <Layers className="w-5 h-5 shrink-0" />
                </div>
                <div>
                  <h4 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                    <span>
                      {tr(
                        lang,
                        'Répartition du stock par pile et propriétaire',
                        'توزيع المخزون حسب الخزان والمالك'
                      )}
                    </span>
                    <span className="text-rose-400 font-black">*</span>
                  </h4>
                  <p className="text-[11px] text-violet-300/75">
                    {tr(
                      lang,
                      'Chaque litre vendu provient obligatoirement d’une pile et d’un propriétaire identifié.',
                      'يجب خصم كل لتر مباع من خزان ومالك محدد بدقة.'
                    )}
                  </p>
                </div>
              </div>

              {/* Badges de contrôle et statut d'allocation */}
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="px-3 py-1.5 rounded-xl bg-[#1c1730] border border-violet-300/15 text-violet-200 font-bold">
                  {tr(lang, 'Qté bon :', 'كمية الوصل :')}{' '}
                  <strong className="text-white">
                    {formatNumberLocalized(totalVoucherQty, lang, 3)} L
                  </strong>
                </span>
                <span
                  className={`px-3 py-1.5 rounded-xl border font-black ${
                    allocationMatched
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                      : 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                  }`}
                >
                  {tr(lang, 'Alloué :', 'الموزع :')}{' '}
                  {formatNumberLocalized(totalAllocatedQty, lang, 3)} L
                </span>
                <span
                  className={`px-3 py-1.5 rounded-xl border font-black flex items-center gap-1.5 ${
                    allocationMatched
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                      : 'bg-rose-500/20 border-rose-400/40 text-rose-300'
                  }`}
                >
                  {allocationMatched ? (
                    <>
                      <CheckCircle className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'Complet', 'مكتمل ومطابق')}</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>
                        {tr(lang, 'Reste :', 'المتبقي :')}{' '}
                        {formatNumberLocalized(remainingToAllocate, lang, 3)} L
                      </span>
                    </>
                  )}
                </span>
              </div>
            </div>

            {activeTanks.length === 0 ? (
              <div className="p-4 bg-rose-500/10 border border-rose-400/25 rounded-2xl text-xs text-rose-200 font-bold">
                {tr(
                  lang,
                  'Aucune pile / cuve avec du stock disponible dans Gestion de Stock. Créez une pile et enregistrez une entrée d’huile avant d’émettre un bon de vente.',
                  'لا توجد خزانات بها كمية متوفرة حالياً في إدارة المخزون. يرجى إنشاء خزان وإدخال كمية زيت أولاً.'
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {allocationRows.map((row, idx) => {
                  const selectedTank = activeTanks.find((t) => t.tank.id === row.tank_id);
                  const ownersInTank = selectedTank?.clients_breakdown || [];
                  const avail = getAvailableForAllocationRow(row.id);
                  const numEntered = Number.parseFloat(row.quantity);
                  const isOver =
                    Number.isFinite(numEntered) && numEntered > 0 && numEntered > avail + 0.0001;

                  return (
                    <div
                      key={row.id}
                      className={`p-3.5 rounded-2xl border transition-all ${
                        isOver
                          ? 'bg-rose-500/10 border-rose-400/50'
                          : row.tank_id && row.party_id && numEntered > 0
                          ? 'bg-emerald-500/10 border-emerald-400/35'
                          : 'bg-[#120f1e]/90 border-violet-300/15'
                      }`}
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                        {/* 1. Sélection Pile / Cuve */}
                        <div className="sm:col-span-4">
                          <label className="block text-[11px] font-bold uppercase text-violet-300/75 mb-1 flex items-center gap-1.5">
                            <Layers className="w-3.5 h-3.5 text-violet-300" />
                            <span>{tr(lang, 'Pile / Cuve', 'الخزان / الكومة')}</span>
                          </label>
                          <select
                            value={row.tank_id}
                            onChange={(e) =>
                              handleUpdateAllocationRow(row.id, 'tank_id', e.target.value)
                            }
                            className="w-full px-3 py-2 bg-[#18132b] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                          >
                            <option value="">
                              {tr(lang, '-- Choisir une pile --', '-- اختر الخزان --')}
                            </option>
                            {activeTanks.map((td) => (
                              <option key={td.tank.id} value={td.tank.id}>
                                {td.tank.code} · {td.tank.name} (
                                {formatNumberLocalized(
                                  effectiveAvailability.get(td.tank.id) ?? td.current_quantity,
                                  lang,
                                  1
                                )}{' '}
                                L)
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* 2. Sélection Propriétaire */}
                        <div className="sm:col-span-4">
                          <label className="block text-[11px] font-bold uppercase text-violet-300/75 mb-1 flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 text-violet-300" />
                            <span>{tr(lang, 'Propriétaire', 'المالك')}</span>
                          </label>
                          <select
                            value={row.party_id}
                            disabled={!row.tank_id}
                            onChange={(e) =>
                              handleUpdateAllocationRow(row.id, 'party_id', e.target.value)
                            }
                            className="w-full px-3 py-2 bg-[#18132b] border border-violet-300/20 rounded-xl text-xs sm:text-sm font-bold text-white disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                          >
                            {(() => {
                              const extraEditedOwners =
                                editingVoucher && editingVoucher.status !== 'ANNULE'
                                  ? (editingVoucher.tank_allocations || []).filter(
                                      (a) =>
                                        a.tank_id === row.tank_id &&
                                        a.party_id &&
                                        !ownersInTank.some((cb) => cb.party_id === a.party_id)
                                    )
                                  : [];
                              if (ownersInTank.length === 0 && extraEditedOwners.length === 0) {
                                return (
                                  <option value="">
                                    {tr(lang, '-- Aucun stock propriétaire disponible --', '-- لا يوجد رصيد مالك متاح --')}
                                  </option>
                                );
                              }
                              return (
                                <>
                                  {ownersInTank.map((cb) => (
                                    <option key={cb.party_id} value={cb.party_id}>
                                      {cb.party_name} ({formatNumberLocalized(cb.quantity, lang, 1)} L)
                                    </option>
                                  ))}
                                  {extraEditedOwners.map((ex) => (
                                    <option key={ex.party_id} value={ex.party_id}>
                                      {ex.party_name || ex.party_id} ({tr(lang, 'Restauré bon', 'مسترجع من الوصل')}: {formatNumberLocalized(ex.quantity, lang, 1)} L)
                                    </option>
                                  ))}
                                </>
                              );
                            })()}
                          </select>
                        </div>

                        {/* 3. Quantité disponible (Badge auto) */}
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-bold uppercase text-violet-300/70 mb-1">
                            {tr(lang, 'Disponible', 'المتوفر')}
                          </label>
                          <div
                            className={`w-full px-2.5 py-2 rounded-xl text-xs font-mono font-bold border flex items-center justify-center ${
                              avail > 0
                                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                                : 'bg-rose-500/15 border-rose-400/30 text-rose-300'
                            }`}
                            dir="ltr"
                          >
                            {formatNumberLocalized(avail, lang, 1)} L
                          </div>
                        </div>

                        {/* 4. Quantité à prélever */}
                        <div className="sm:col-span-2">
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-bold uppercase text-violet-300/75">
                              {tr(lang, 'À prélever', 'المسحوب')}
                            </label>
                            {avail > 0 && (
                              <button
                                type="button"
                                onClick={() => handleFillMaxForAllocationRow(row.id)}
                                className="text-[10px] text-emerald-300 hover:text-emerald-200 font-extrabold underline cursor-pointer"
                                title={tr(lang, 'Remplir le maximum disponible', 'تعبئة أقصى كمية')}
                              >
                                {tr(lang, 'Max', 'أقصى')}
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              step="0.001"
                              min="0.001"
                              required
                              dir="ltr"
                              placeholder="0.000"
                              value={row.quantity}
                              onChange={(e) =>
                                handleUpdateAllocationRow(row.id, 'quantity', e.target.value)
                              }
                              className={`w-full px-2.5 py-2 bg-[#18132b] border rounded-xl text-xs sm:text-sm font-mono font-black text-white focus:outline-none focus:ring-2 ${
                                isOver
                                  ? 'border-rose-400 focus:ring-rose-500/40 text-rose-200'
                                  : 'border-violet-300/20 focus:ring-emerald-500/30 focus:border-emerald-400'
                              }`}
                            />
                            {allocationRows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveAllocationRow(row.id)}
                                className="p-2 text-violet-300/60 hover:text-rose-300 hover:bg-rose-500/15 rounded-xl transition cursor-pointer"
                                title={tr(lang, 'Supprimer cette ligne', 'حذف هذا السطر')}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {isOver && (
                        <p className="text-[11px] font-bold text-rose-300 mt-1.5 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>
                            {tr(
                              lang,
                              'La quantité saisie ({entered} L) dépasse le solde disponible ({avail} L).',
                              'الكمية المدخلة ({entered} لتر) تتجاوز الرصيد المتوفر للمالك ({avail} لتر).',
                              {
                                entered: formatNumberLocalized(numEntered, lang, 3),
                                avail: formatNumberLocalized(avail, lang, 3),
                              }
                            )}
                          </span>
                        </p>
                      )}
                    </div>
                  );
                })}

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={handleAddAllocationRow}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/30 text-xs font-bold text-violet-100 transition active:scale-95 cursor-pointer"
                  >
                    <Plus className="w-4 h-4 text-emerald-400" />
                    <span>
                      {tr(
                        lang,
                        'Ajouter une ligne de prélèvement (Autre pile ou propriétaire)',
                        'إضافة سطر سحب آخر (خزان أو مالك آخر)'
                      )}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 4. Notes & Total Général */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center pt-2">
            <div>
              <label className="block text-xs font-bold uppercase text-violet-300/70 mb-1">
                {tr(lang, 'Observations (Optionnel)', 'ملاحظات (اختياري)')}
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={tr(
                  lang,
                  'Observations sur la livraison, transporteur, conditions...',
                  'ملاحظات حول التسليم أو الناقل...'
                )}
                className="w-full px-3 py-2 bg-[#120f1e] border border-violet-300/20 rounded-xl text-xs sm:text-sm text-white placeholder-violet-300/40 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
              />
            </div>

            <div className="p-4 bg-emerald-500/10 border border-emerald-400/25 rounded-2xl flex flex-col justify-between">
              <span className="text-xs font-bold uppercase text-violet-200/80">
                {tr(lang, 'Montant Total TTC (TND)', 'المبلغ الجملي مع الأداء (د.ت)')}
              </span>
              <div
                className={`text-2xl sm:text-3xl font-black text-emerald-300 font-mono tracking-tight mt-1 ${
                  isRtl ? 'text-left' : 'text-right'
                }`}
                dir="ltr"
              >
                {formatNumberLocalized(grandTotal, lang, 3)} TND
              </div>
            </div>
          </div>

          {/* 5. Boutons d'action */}
          <div className="pt-3 border-t border-violet-300/12 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2.5 rounded-xl border border-violet-300/20 text-xs sm:text-sm font-bold text-violet-200 hover:bg-white/10 transition cursor-pointer"
            >
              {tr(lang, 'Annuler', 'إلغاء')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !allocationMatched}
              className="px-6 py-2.5 rounded-xl text-xs sm:text-sm font-black text-white erp-pill-cta transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-2 shadow-lg shadow-emerald-500/20"
            >
              <CheckCircle className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? tr(lang, 'Enregistrement en cours...', 'جارٍ الحفظ والخصم...')
                  : isEditing
                  ? tr(lang, 'Mettre à jour le Bon de Vente', 'تحديث وصل البيع')
                  : tr(lang, 'Enregistrer le Bon de Vente', 'حفظ وصل البيع وخصم المخزون')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
