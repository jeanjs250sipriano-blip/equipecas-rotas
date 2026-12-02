/** Testes de IDs / REFERÊNCIAS DE ROTAS na importação — core.js real. */
'use strict';
const { assert, criarSuite } = require('./test-helpers');
const Core = require('./core.js');
const N = (o) => Core.normalizarOficina(o);
const U5 = 'uuid-importada-00000005', UL = 'uuid-local-existente-0001';

/** Dispositivo com oficinas 1..5 e uma rota que as usa. */
function destino() {
  return {
    oficinas: [N({ id: 1, nome: 'Local 1', origem: 'local', endereco: 'R1', cidade: 'C' }), N({ id: 5, nome: 'Existente 5', origem: 'local', endereco: 'R5', cidade: 'C' }),
      N({ id: 9, uuid: UL, nome: 'Oficial Existente', origem: 'oficial' })],
    rotas: [{ id: 1, nome: 'Rota do dispositivo', oficinaIds: [5, 1, 9], enderecosExtras: [], paradasSnapshot: [{ id: 5, uuid: null, nome: 'Existente 5 (snap)', lat: 1, lng: 1 }] }],
    proximoIdOficina: 10, proximoIdRota: 2
  };
}
const paradas = (est, rota) => rota.oficinaIds.map((ref) => { const o = est.oficinas.find((x) => x.id === ref || x.uuid === ref); return o ? o.nome : ((rota.paradasSnapshot.find((s) => s.id === ref) || {}).nome + ' [snap]'); });
const importar = (dest, json, opts) => Core.restaurarMesclar(dest, { pendentes: {}, exclusoesLocais: {} }, Core.interpretarBackup(json).pack, opts);

(async () => {
  const { t, finalizar } = criarSuite('IDs / ROTAS NA IMPORTAÇÃO');

  await t('I1 importar SEM colisões: IDs preservados, rotas apontam para as oficinas certas', () => {
    const json = { oficinas: [{ id: 20, nome: 'Imp A', endereco: 'X', cidade: 'Y' }, { id: 21, nome: 'Imp B', endereco: 'W', cidade: 'Z' }],
      rotas: [{ id: 7, nome: 'Rota Imp', oficinaIds: [21, 20] }] };
    const d = destino(); const r = importar(d, json); assert.ok(r.ok, JSON.stringify(r.erros));
    assert.deepStrictEqual(r.relatorio.mapaIds, []);
    const rota = r.estado.rotas.find((x) => x.nome === 'Rota Imp'); assert.strictEqual(rota.id, 7);
    assert.deepStrictEqual(paradas(r.estado, rota), ['Imp B', 'Imp A']);
  });

  await t('I2/I5/I6/I7 COLISÃO de ID com múltiplas paradas: mapa explícito 5→novo; cada parada na oficina correta; rotas existentes intactas', () => {
    const json = { oficinas: [{ id: 5, nome: 'Importada 5', endereco: 'Z', cidade: 'Q' }, { id: 1, nome: 'Importada 1', endereco: 'Zz', cidade: 'Qq' }, { id: 3, nome: 'Importada 3', endereco: 'A', cidade: 'B' }],
      rotas: [{ id: 1, nome: 'Rota Importada', oficinaIds: [5, 3, 1, 5] }] };
    const d = destino(); const antesRotas = JSON.stringify(d.rotas); const antesOf = JSON.stringify(d.oficinas);
    const r = importar(d, json); assert.ok(r.ok, JSON.stringify(r.erros));
    const m = r.relatorio.mapaIds; assert.ok(m.find((x) => x.de === 5 && x.para >= 10), 'mapa 5 → novo'); assert.ok(m.find((x) => x.de === 1));
    assert.ok(!m.find((x) => x.de === 3), 'id livre é preservado');
    const rota = r.estado.rotas.find((x) => x.nome === 'Rota Importada');
    assert.notStrictEqual(rota.id, 1, 'ID de rota em colisão também é remapeado');
    assert.deepStrictEqual(paradas(r.estado, rota), ['Importada 5', 'Importada 3', 'Importada 1', 'Importada 5']);
    // dispositivo: nada mudou
    assert.strictEqual(JSON.stringify(r.estado.rotas.find((x) => x.id === 1 && x.nome === 'Rota do dispositivo')), JSON.stringify(JSON.parse(antesRotas)[0]));
    assert.deepStrictEqual(paradas(r.estado, r.estado.rotas[0]), ['Existente 5', 'Local 1', 'Oficial Existente']);
    assert.strictEqual(JSON.stringify(r.estado.oficinas.slice(0, 3)), antesOf);
    assert.ok(Core.verificarIntegridade(r.estado).ok);
  });

  await t('I3 importar COM UUID: mesma oficina (mesmo uuid, ID diferente) não duplica e as rotas importadas apontam para a existente', () => {
    const json = { oficinas: [{ id: 5, uuid: UL, nome: 'Oficial Existente (nome antigo)', origem: 'oficial' }, { id: 6, uuid: U5, nome: 'Nova Oficial', origem: 'oficial' }],
      rotas: [{ id: 3, nome: 'Rota uuid', oficinaIds: [5, 6] }] };
    const d = destino(); const r = importar(d, json);
    assert.strictEqual(r.relatorio.duplicadasPorUuid, 1); assert.strictEqual(r.estado.oficinas.filter((o) => o.uuid === UL).length, 1);
    assert.strictEqual(r.estado.oficinas.find((o) => o.uuid === UL).nome, 'Oficial Existente', 'existente não é sobrescrita');
    const rota = r.estado.rotas.find((x) => x.nome === 'Rota uuid');
    assert.strictEqual(rota.oficinaIds[0], 9, 'ID 5 do arquivo → ID 9 do dispositivo (mesmo UUID)');   // NÃO é a "Existente 5"
    assert.deepStrictEqual(paradas(r.estado, rota), ['Oficial Existente', 'Nova Oficial']);
    assert.strictEqual(r.estado.oficinas.find((o) => o.uuid === U5).uuid, U5);            // UUID preservado
  });

  await t('I4 importar SEM UUID: correspondência única por conteúdo é reportada; sem ela entra como nova com novo ID', () => {
    const json = { oficinas: [{ id: 5, nome: 'existente 5', endereco: 'r5', cidade: 'c' }, { id: 5, nome: 'Outra', endereco: 'O', cidade: 'P' }],
      rotas: [{ id: 4, nome: 'Rota sem uuid', oficinaIds: [1], paradasSnapshot: [] }] };
    // ids duplicados dentro do arquivo → referência 5 ambígua; referência 1 inexistente no arquivo
    const d = destino(); const r = importar(d, json);
    assert.strictEqual(r.relatorio.correspondenciasPorConteudo.length, 1);
    assert.strictEqual(r.relatorio.correspondenciasPorConteudo[0].existenteId, 5);
    assert.ok(r.estado.oficinas.some((o) => o.nome === 'Outra'));
  });

  await t('I9/I10 referências AMBÍGUAS (ID duplicado no arquivo / ID ausente) NÃO são resolvidas silenciosamente', () => {
    const json = { oficinas: [{ id: 5, nome: 'Gêmea A', endereco: 'a', cidade: 'c' }, { id: 5, nome: 'Gêmea B', endereco: 'b', cidade: 'c' }],
      rotas: [{ id: 8, nome: 'Rota ambígua', oficinaIds: [5, 77] }] };
    const d = destino(); const r = importar(d, json); assert.ok(r.ok);
    const rota = r.estado.rotas.find((x) => x.nome === 'Rota ambígua');
    assert.ok(rota.oficinaIds.every((x) => typeof x === 'string' && x.startsWith('snap-')), 'nenhuma ref aponta para oficina real');
    const tipos = r.relatorio.pendencias.map((p) => p.tipo).sort();
    assert.deepStrictEqual(tipos, ['referencia_ambigua', 'referencia_nao_resolvida']);
    const ps = rota.paradasSnapshot; assert.ok(ps.every((s) => s._naoResolvida)); assert.ok(/ID original 5/.test(ps[0].nome));
    // IMPORTANTE: 77 NÃO virou a oficina 5/9 do dispositivo
    assert.ok(paradas(r.estado, rota).every((n) => /\[snap\]/.test(n)), 'todas as paradas são só-snapshot (nenhuma aponta a oficina real)');
    assert.ok(Core.verificarIntegridade(r.estado).ok);
  });

  await t('I9b ID duplicado no arquivo é desambiguado SOMENTE por evidência inequívoca (snapshot com uuid)', () => {
    const json = { oficinas: [{ id: 5, uuid: 'uuid-gemea-aaaaaaaaaaaa1', nome: 'Gêmea A', origem: 'oficial' }, { id: 5, uuid: 'uuid-gemea-bbbbbbbbbbbb2', nome: 'Gêmea B', origem: 'oficial' }],
      rotas: [{ id: 8, nome: 'R', oficinaIds: [5], paradasSnapshot: [{ id: 5, uuid: 'uuid-gemea-bbbbbbbbbbbb2', nome: 'Gêmea B' }] }] };
    const r = importar(destino(), json); const rota = r.estado.rotas.find((x) => x.nome === 'R');
    assert.deepStrictEqual(paradas(r.estado, rota), ['Gêmea B']); assert.strictEqual(r.relatorio.pendencias.length, 0);
  });

  await t('I8 snapshots históricos importados são preservados (conteúdo intacto) e a rota funciona sem a oficina no catálogo', () => {
    const snapOrig = { id: 66, uuid: 'uuid-sumiu-00000000066', nome: 'Oficina que não existe mais', endereco: 'Rua Velha', lat: -25.4, lng: -49.2, _snapshotEm: '2026-01-01' };
    const json = { oficinas: [{ id: 5, nome: 'Importada 5', endereco: 'z', cidade: 'q' }], rotas: [{ id: 2, nome: 'Com histórico', oficinaIds: [66, 5], paradasSnapshot: [snapOrig] }] };
    const r = importar(destino(), json); const rota = r.estado.rotas.find((x) => x.nome === 'Com histórico');
    const sn = rota.paradasSnapshot.find((s) => s.uuid === snapOrig.uuid);
    ['nome', 'endereco', 'lat', 'lng', '_snapshotEm', 'uuid'].forEach((k) => assert.strictEqual(sn[k], snapOrig[k], k));
    assert.strictEqual(rota.oficinaIds[0], sn.id); assert.strictEqual(r.relatorio.pendencias.length, 0);
    assert.deepStrictEqual(paradas(r.estado, rota), ['Oficina que não existe mais [snap]', 'Importada 5']);
  });

  await t('I8b snapshot de oficina presente no catálogo NÃO é substituído por dados atuais da oficina', () => {
    const json = { oficinas: [{ id: 5, nome: 'Nome ATUAL', endereco: 'z', cidade: 'q' }], rotas: [{ id: 2, nome: 'R', oficinaIds: [5], paradasSnapshot: [{ id: 5, nome: 'Nome HISTÓRICO', lat: 9, lng: 9 }] }] };
    const r = importar(destino(), json); const rota = r.estado.rotas.find((x) => x.nome === 'R');
    assert.strictEqual(rota.paradasSnapshot[0].nome, 'Nome HISTÓRICO'); assert.strictEqual(rota.paradasSnapshot[0].id, rota.oficinaIds[0]);
  });

  await t('I11 importar duas vezes o mesmo arquivo não duplica rotas nem oficinas', () => {
    const json = { oficinas: [{ id: 5, nome: 'Importada 5', endereco: 'z', cidade: 'q' }], rotas: [{ id: 3, nome: 'R3', oficinaIds: [5] }] };
    const r1 = importar(destino(), json); const r2 = importar({ oficinas: r1.estado.oficinas, rotas: r1.estado.rotas, proximoIdOficina: r1.estado.proximoIdOficina, proximoIdRota: r1.estado.proximoIdRota }, json);
    assert.strictEqual(r2.relatorio.rotasDuplicadas, 1); assert.strictEqual(r2.estado.rotas.length, r1.estado.rotas.length); assert.strictEqual(r2.estado.oficinas.length, r1.estado.oficinas.length);
  });

  await t('I12 pendências/exclusões do arquivo são incorporadas sem sobrescrever as locais; contadores ficam acima do maior ID', () => {
    const json = Core.criarBackupCompleto({ oficinas: [N({ id: 3, uuid: U5, nome: 'O', origem: 'pendente' })], rotas: [], proximoIdOficina: 4, proximoIdRota: 1 },
      { pendentes: { [U5]: { opId: 'imp', versaoBase: 1, dados: { nome: 'O2' } }, [UL]: { opId: 'imp2' } }, exclusoesLocais: { [U5]: { uuid: U5 } } });
    const auxLocal = { pendentes: { [UL]: { opId: 'local' } }, exclusoesLocais: {} };
    const r = Core.restaurarMesclar(destino(), auxLocal, Core.interpretarBackup(JSON.parse(JSON.stringify(json))).pack);
    assert.strictEqual(r.pendentes[UL].opId, 'local'); assert.strictEqual(r.pendentes[U5].opId, 'imp');
    assert.strictEqual(r.relatorio.pendentesEmConflito.length, 1); assert.ok(r.exclusoesLocais[U5]);
    assert.ok(r.estado.proximoIdOficina > Math.max(...r.estado.oficinas.map((o) => o.id)));
  });

  await t('I13 verificarIntegridade DETECTA a corrupção clássica (ref apontando para outra identidade) — protege a restauração', () => {
    const est = { oficinas: [N({ id: 5, uuid: 'uuid-AAAAAAAAAAAAAAAAAAAA', nome: 'A' })], rotas: [{ id: 1, oficinaIds: [5], paradasSnapshot: [{ id: 5, uuid: 'uuid-BBBBBBBBBBBBBBBBBBBB', nome: 'B' }] }] };
    const v = Core.verificarIntegridade(est); assert.strictEqual(v.ok, false); assert.strictEqual(v.erros[0].tipo, 'referencia_identidade_divergente');
    const dup = Core.verificarIntegridade({ oficinas: [N({ id: 5, nome: 'a' }), N({ id: 5, nome: 'b' })], rotas: [] }); assert.strictEqual(dup.erros[0].tipo, 'id_duplicado');
  });

  await t('I14 substituir-tudo com rotas do arquivo mantém IDs EXATAMENTE como no backup (mesmo espaço de IDs)', () => {
    const json = { oficinas: [{ id: 5, nome: 'X' }, { id: 12, nome: 'Y' }], rotas: [{ id: 3, nome: 'R', oficinaIds: [12, 5] }], proximoIdOficina: 13, proximoIdRota: 4 };
    const r = Core.restaurarSubstituir(destino(), {}, Core.interpretarBackup(json).pack);
    assert.deepStrictEqual(r.estado.rotas[0].oficinaIds, [12, 5]); assert.ok(r.ok);
  });

  finalizar();
})();
