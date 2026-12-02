/** Testes básicos de identidade/snapshots — agora executam o core.js REAL (antes eram réplicas da lógica). */
'use strict';
const { assert, criarSuite } = require('./test-helpers');
const Core = require('./core.js');
(async () => {
  const { t, finalizar } = criarSuite('IDENTIDADE / SNAPSHOTS (core real)');
  await t('L1 normalizarOficina preserva uuid, origem, oficialId, id numérico e campos desconhecidos', () => {
    const n = Core.normalizarOficina({ id: 5, uuid: 'abc-uuid-123456789012', origem: 'pendente', oficialId: 'abc-uuid-123456789012', nome: 'Teste', campoExtra: 'x' });
    assert.strictEqual(n.uuid, 'abc-uuid-123456789012'); assert.strictEqual(n.origem, 'pendente'); assert.strictEqual(n.oficialId, 'abc-uuid-123456789012'); assert.strictEqual(n.id, 5); assert.strictEqual(n.campoExtra, 'x');
  });
  await t('L2 backup legado (array): preserva IDs não sequenciais e fotos', () => {
    const r = Core.interpretarBackup([{ id: 10, nome: 'A', fotoDataUrl: 'data:image/png;base64,xx' }, { id: 3, nome: 'B', lat: -25.4, lng: -49.2 }]);
    assert.deepStrictEqual(r.pack.oficinas.map((o) => o.id), [10, 3]); assert.ok(r.pack.oficinas[0].fotoDataUrl.startsWith('data:'));
  });
  await t('L3 snapshot: rota continua resolvendo parada após a oficina deixar de existir', () => {
    const rotas = Core.preservarSnapshotNasRotas([{ id: 1, oficinaIds: [7], paradasSnapshot: [] }], { id: 7, uuid: 'u7', nome: 'Snap', cidade: 'CTBA', lat: -25.5, lng: -49.3 });
    assert.strictEqual(rotas[0].paradasSnapshot.find((s) => s.id === 7).nome, 'Snap');
  });
  await t('L4 IDs numéricos iguais com UUIDs diferentes não se confundem (identidade pelo uuid)', () => {
    const a = Core.normalizarOficina({ id: 1, nome: 'Local', origem: 'local' }), b = Core.normalizarOficina({ id: 1, uuid: 'uuid-oficial-aaaaaaaa', nome: 'Oficial', origem: 'oficial' });
    assert.ok(!a.uuid && b.uuid);
  });
  finalizar();
})();
