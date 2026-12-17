-- ============================================================================
-- Migration 027: Isolation des clients de Gestion de Stock (Clients & Déposants)
-- Distingue les déposants enregistrés dans Gestion de Stock des producteurs/clients
-- créés uniquement pour Bon de Réception (Olives) ou Bon de Vente (HUILERIE).
-- ============================================================================

ALTER TABLE public.parties
  ADD COLUMN IF NOT EXISTS is_stock_depositor BOOLEAN;

-- Réinitialiser puis marquer TRUE uniquement les parties qui :
-- 1) Ont au moins un mouvement de cuve (tank_movements) dans Gestion de Stock, OU
-- 2) Ne sont pas 'HUILERIE' et n'ont aucune réception d'olives ni lot de trituration
--    (donc créées manuellement depuis Clients & Déposants).
UPDATE public.parties
SET is_stock_depositor = FALSE
WHERE is_stock_depositor IS DISTINCT FROM FALSE;

UPDATE public.parties p
SET is_stock_depositor = TRUE
WHERE COALESCE(p.is_deleted, FALSE) = FALSE
  AND (
    EXISTS (
      SELECT 1
      FROM public.tank_movements tm
      WHERE tm.party_id::TEXT = p.id::TEXT
        AND tm.tenant_id IS NOT DISTINCT FROM p.tenant_id
    )
    OR (
      UPPER(COALESCE(p.code, '')) <> 'HUILERIE'
      AND NOT EXISTS (
        SELECT 1
        FROM public.olive_receptions r
        WHERE r.party_id::TEXT = p.id::TEXT
          AND r.tenant_id IS NOT DISTINCT FROM p.tenant_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.production_batches pb
        WHERE pb.party_id::TEXT = p.id::TEXT
          AND pb.tenant_id IS NOT DISTINCT FROM p.tenant_id
      )
    )
  );

ALTER TABLE public.parties
  ALTER COLUMN is_stock_depositor SET DEFAULT FALSE;

ALTER TABLE public.parties
  ALTER COLUMN is_stock_depositor SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_parties_tenant_stock_depositor
  ON public.parties (tenant_id, is_stock_depositor)
  WHERE COALESCE(is_deleted, FALSE) = FALSE;

NOTIFY pgrst, 'reload schema';
