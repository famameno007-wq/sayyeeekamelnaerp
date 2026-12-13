import assert from 'node:assert/strict';
import fs from 'node:fs';
import { StorageService } from '../src/services/db';

async function run() {
  StorageService.isTestMode = true;
  const service = new StorageService();

  // 1. Create -> Delete -> Recreate with exact same numero and nom
  const created1 = await service.ajouterCuveAsync('P-RECREATE-01', 'Pile Principale Nord', 5000, 'Test 1');
  assert.equal(created1.numero, 'P-RECREATE-01');
  assert.equal(created1.nom, 'Pile Principale Nord');
  assert.equal(service.getCuves().some((c) => c.id === created1.id), true);

  // Duplicate active creation must fail
  await assert.rejects(
    () => service.ajouterCuveAsync('p-recreate-01', 'Pile Principale Nord', 5000),
    /existe déjà/i
  );

  // Delete empty tank
  await service.supprimerCuveAsync(created1.id, 'fr');
  assert.equal(service.getCuves().some((c) => c.id === created1.id), false);

  // Recreate with the EXACT same numero and nom
  const created2 = await service.ajouterCuveAsync('P-RECREATE-01', 'Pile Principale Nord', 6000, 'Test 2');
  assert.notEqual(created2.id, created1.id);
  assert.equal(created2.numero, 'P-RECREATE-01');
  assert.equal(created2.nom, 'Pile Principale Nord');
  assert.equal(created2.capaciteMax, 6000);

  const activeTanks = service.getCuves().filter((c) => c.numero === 'P-RECREATE-01');
  assert.equal(activeTanks.length, 1, 'Recreated tank must remain persisted without duplicating or vanishing');

  // 2. Tank with stock or movements cannot be deleted
  const client1 = await service.ajouterClient('Producteur Alpha', '+216 99 111 222', '', true);
  await service.enregistrerEntree(
    {
      clientId: client1.id,
      cuveId: created2.id,
      quantite: 500,
      utilisateur: 'Admin',
    },
    true
  );

  await assert.rejects(
    () => service.supprimerCuveAsync(created2.id, 'fr'),
    /contient.*L d'huile/i
  );
  await assert.rejects(
    () => service.supprimerClient(client1.id, 'fr'),
    /possède encore.*L d'huile/i
  );

  // Empty client without movements can be deleted and recreated
  const client2 = await service.ajouterClient('Producteur Temporaire', undefined, undefined, true);
  await service.supprimerClient(client2.id, 'fr');
  assert.equal(service.getClients().some((c) => c.id === client2.id), false);

  // 3. Property transfer (same tank & inter-tank) works and updates client balances
  const client3 = await service.ajouterClient('Producteur Beta', '+216 99 333 444', '', true);
  const transferRes = await service.enregistrerTransfertPropriete(
    {
      sourceClientId: client1.id,
      targetClientId: client3.id,
      cuveSourceId: created2.id,
      cuveDestId: created2.id,
      quantite: 200,
      utilisateur: 'Admin',
      motif: 'Vente interne cuve',
    },
    true
  );
  assert.equal(transferRes.cession.typeMouvement, 'TRANSFERT_PROPRIETE');
  assert.equal(transferRes.acquisition.typeMouvement, 'TRANSFERT_PROPRIETE');
  assert.equal(service.getClientSoldeDansCuve(client1.id, created2.id), 300);
  assert.equal(service.getClientSoldeDansCuve(client3.id, created2.id), 200);

  // 4. Static checks on prefixed IDs & migration 019 existence
  const dbSrc = fs.readFileSync('src/services/db.ts', 'utf8');
  const supaSrc = fs.readFileSync('src/lib/supabase.ts', 'utf8');
  for (const [name, src] of [
    ['src/services/db.ts', dbSrc],
    ['src/lib/supabase.ts', supaSrc],
  ] as const) {
    assert.equal(
      /`(log|op-api|tm-api|cli|cuve|op|mov|mod|pay|bpay|vpay)-/.test(src),
      false,
      `${name} must not generate prefixed ID strings`
    );
  }
  const mig019 = fs.readFileSync('supabase/migrations/019_fix_tanks_parties_soft_delete_and_rls.sql', 'utf8');
  assert.equal(mig019.includes('uq_tanks_tenant_active_code'), true);
  assert.equal(mig019.includes('tanks_delete_tenant'), true);
  assert.equal(mig019.includes('parties_delete_tenant'), true);
  assert.equal(mig019.includes("has_action_permission('CUVES', 'cancel')"), true);
  assert.equal(mig019.includes('public.transfer_oil_ownership'), true);
  assert.equal(mig019.includes("NOTIFY pgrst, 'reload schema'"), true);

  console.log('✅ Tous les tests de cycle création -> suppression -> recréation cuves/clients sont validés.');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
