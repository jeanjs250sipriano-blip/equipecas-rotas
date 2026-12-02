/** Testes de BACKUP/RESTAURAÇÃO — executam core.js e local-storage.js reais. */
'use strict';
const { assert, criarSuite, FakeStorage, carregarLocalStorageService } = require('./test-helpers');
const Core = require('./core.js');
const U1 = 'uuid-oficial-0000000001', U2 = 'uuid-oficial-0000000002';

function cenario() {
  const oficinas = [
    Core.normalizarOficina({ id: 40, uuid: U1, origem: 'pendente', oficialId: U1, nome: 'Oficial Editada', telefone: '(41) 3000-0001', versao: 3, fotoDataUrl: 'data:image/png;base64,AAAA', campoExtra: 'x' }),
    Core.normalizarOficina({ id: 7, uuid: U2, origem: 'oficial', nome: 'Oficial B', versao: 1, deletada: true, ocultaLocalmente: true }),
    Core.normalizarOficina({ id: 2, nome: 'Local C', origem: 'local', endereco: 'Rua C', cidade: 'Curitiba', fotoDataUrl: 'data:image/png;base64,BBBB' })
  ];
  const rotas = [{ id: 9, nome: 'Rota Manhã', oficinaIds: [40, 7, 2], enderecosExtras: [{ id: -1, nome: 'Extra', lat: 1, lng: 2 }],
    paradasSnapshot: [{ id: 7, uuid: U2, nome: 'Oficial B (snapshot)', lat: -25.1, lng: -49.1 }], otimizada: true, distancia: 12.5, mapsUrl: 'http://m', algoritmo: 'nn', campoRotaExtra: 'r' }];
  const estado = { oficinas, rotas, proximoIdOficina: 50, proximoIdRota: 10 };
  const aux = {
    pendentes: { [U1]: { oficialId: U1, uuid: U1, opId: 'op-1', versaoBase: 2, base: { nome: 'Oficial', telefone: null }, dados: { nome: 'Oficial Editada', telefone: '(41) 3000-0001' }, editadoEm: '2026-11-30T10:00:00Z', marcadoEm: '2026-11-30T09:00:00Z' } },
    exclusoesLocais: { [U2]: { uuid: U2, nome: 'Oficial B', excluidoEm: '2026-11-29T10:00:00Z' } },
    usosMapbox: { total: 5, porMes: { '2026-11': 5 }, ultimoUso: '2026-11-30' },
    preferencias: { modoUI: 'desktop' }, desconhecidos: { algoNovo: [1, 2, 3] }
  };
  return { estado, aux };
}
const viaJson = (o) => JSON.parse(JSON.stringify(o));

(async () => {
  const { t, finalizar } = criarSuite('BACKUP / RESTAURAÇÃO');
  const { estado, aux } = cenario();

  await t('B1 backup completo inclui pendentes, versão-base, exclusões, uuids, origem, snapshots, contadores, fotos e metadados', () => {
    const b = Core.criarBackupCompleto(estado, aux, { agora: '2026-12-01T00:00:00Z' });
    assert.strictEqual(b.backupVersion, 2); assert.strictEqual(b.createdAt, '2026-12-01T00:00:00Z'); assert.ok(b.appVersion);
    const p = b.payload;
    assert.strictEqual(p.pendentes[U1].versaoBase, 2); assert.strictEqual(p.pendentes[U1].opId, 'op-1');
    assert.deepStrictEqual(p.pendentes[U1].base, aux.pendentes[U1].base);
    assert.ok(p.exclusoesLocais[U2]);
    assert.strictEqual(p.oficinas[0].uuid, U1); assert.strictEqual(p.oficinas[0].origem, 'pendente'); assert.strictEqual(p.oficinas[0].oficialId, U1);
    assert.strictEqual(p.oficinas[0].fotoDataUrl, 'data:image/png;base64,AAAA');
    assert.strictEqual(p.rotas[0].paradasSnapshot[0].uuid, U2);
    assert.strictEqual(p.proximoIdOficina, 50); assert.strictEqual(p.proximoIdRota, 10);
    assert.deepStrictEqual(p.usosMapbox, aux.usosMapbox);
    assert.deepStrictEqual(b.resumo, { oficinas: 3, rotas: 1, pendentes: 1, exclusoesLocais: 1, fotos: 2 });
  });

  await t('B2 restaurar no MESMO dispositivo: estado idêntico, pendência continua pendente', () => {
    const b = viaJson(Core.criarBackupCompleto(estado, aux));
    const r = Core.interpretarBackup(b); assert.ok(r.ok);
    const out = Core.restaurarSubstituir(estado, aux, r.pack);
    assert.ok(out.ok, JSON.stringify(out.erros));
    assert.deepStrictEqual(out.estado.rotas, estado.rotas.map((x) => Object.assign({}, x)));
    assert.deepStrictEqual(out.pendentes, aux.pendentes);
    assert.deepStrictEqual(out.exclusoesLocais, aux.exclusoesLocais);
    assert.strictEqual(out.estado.oficinas.find((o) => o.uuid === U1).origem, 'pendente');
  });

  await t('B3 restaurar em OUTRO ambiente (localStorage vazio) via LocalStorageService real', () => {
    const b = viaJson(Core.criarBackupCompleto(estado, aux));
    const novoDisp = carregarLocalStorageService(new FakeStorage());
    assert.deepStrictEqual(novoDisp.carregarPendentes(), {});
    const r = Core.interpretarBackup(b);
    const out = Core.restaurarSubstituir({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, novoDisp.lerAuxiliares(), r.pack);
    assert.ok(out.ok);
    novoDisp.gravarAuxiliares({ pendentes: out.pendentes, exclusoesLocais: out.exclusoesLocais, usosMapbox: r.pack.usosMapbox, desconhecidos: r.pack.desconhecidos });
    assert.deepStrictEqual(novoDisp.carregarPendentes(), aux.pendentes);       // persistido de fato
    assert.deepStrictEqual(novoDisp.carregarExclusoes(), aux.exclusoesLocais);
    assert.deepStrictEqual(novoDisp.lerUsosMapbox().total, 5);
    assert.strictEqual(out.estado.proximoIdOficina, 50);
  });

  await t('B4/B5 pendência restaurada NÃO é publicada nem substituída por versão antiga da nuvem na sincronização', () => {
    const b = viaJson(Core.criarBackupCompleto(estado, aux));
    const out = Core.restaurarSubstituir({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, {}, Core.interpretarBackup(b).pack);
    // nuvem com versão ANTIGA (2) e outra, mais nova (5)
    for (const v of [2, 5]) {
      const nuvem = [{ id: 40, uuid: U1, nome: 'Oficial', telefone: null, versao: v }, { id: 7, uuid: U2, nome: 'Oficial B', versao: 1 }];
      const s = Core.aplicarCatalogoOficial(out.estado, nuvem, { pendentes: out.pendentes, exclusoesLocais: out.exclusoesLocais });
      const o = s.estado.oficinas.find((x) => x.uuid === U1);
      assert.strictEqual(o.nome, 'Oficial Editada'); assert.strictEqual(o.telefone, '(41) 3000-0001'); assert.strictEqual(o.origem, 'pendente');
      assert.strictEqual(o.divergente, v !== 2);                              // sinaliza, não resolve
      assert.strictEqual(out.pendentes[U1].versaoBase, 2);                    // versão-base intocada
    }
    // O core não possui nenhum caminho de rede: restauração + sync são funções puras
    assert.ok(!/fetch|XMLHttp|firebase/i.test(Core.restaurarSubstituir.toString() + Core.aplicarCatalogoOficial.toString()));
  });

  await t('B6 backup ANTIGO sem versionamento (objeto legado e array) é restaurado', () => {
    const legado = { proximoIdOficina: 11, proximoIdRota: 3, oficinas: [{ id: 10, nome: 'A', fotoDataUrl: 'data:x' }, { id: 3, nome: 'B' }],
      rotas: [{ id: 1, nome: 'R', oficinaIds: [10, 3] }], salvo_em: '2025-01-01', campoLegadoDesconhecido: 'preservar' };
    const r = Core.interpretarBackup(legado); assert.ok(r.ok); assert.strictEqual(r.formato.versao, 0);
    assert.strictEqual(r.pack.pendentes, null); assert.strictEqual(r.pack.exclusoesLocais, null);
    assert.deepStrictEqual(r.pack.desconhecidos, { campoLegadoDesconhecido: 'preservar' });
    const out = Core.restaurarSubstituir({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, {}, r.pack);
    assert.ok(out.ok); assert.strictEqual(out.estado.oficinas.length, 2); assert.deepStrictEqual(out.estado.rotas[0].oficinaIds, [10, 3]);
    const arr = Core.interpretarBackup([{ id: 1, nome: 'X' }]); assert.ok(arr.ok); assert.strictEqual(arr.formato.origem, 'legado-array');
  });

  await t('B6b backup legado SEM pendentes mantém as pendências já existentes do dispositivo', () => {
    const r = Core.interpretarBackup({ oficinas: [{ id: 40, uuid: U1, nome: 'Oficial', origem: 'oficial' }] });
    const out = Core.restaurarSubstituir(estado, aux, r.pack);
    assert.deepStrictEqual(out.pendentes, aux.pendentes); assert.deepStrictEqual(out.exclusoesLocais, aux.exclusoesLocais);
  });

  await t('B6c backup legado só de oficinas: rotas atuais são RE-ANCORADAS (não apontam para oficina errada)', () => {
    const atual = { oficinas: [Core.normalizarOficina({ id: 1, nome: 'Velha 1', uuid: U1, origem: 'oficial' }), Core.normalizarOficina({ id: 2, nome: 'Velha 2', origem: 'local', endereco: 'R', cidade: 'C' })],
      rotas: [{ id: 1, nome: 'R', oficinaIds: [1, 2], paradasSnapshot: [], enderecosExtras: [] }], proximoIdOficina: 3, proximoIdRota: 2 };
    // arquivo reaproveita o ID 1 para OUTRA oficina
    const r = Core.interpretarBackup([{ id: 1, nome: 'Outra Totalmente', endereco: 'X', cidade: 'Y' }, { id: 2, uuid: U1, nome: 'Velha 1', origem: 'oficial' }]);
    const out = Core.restaurarSubstituir(atual, {}, r.pack);
    assert.ok(out.ok, JSON.stringify(out.erros));
    const rota = out.estado.rotas[0];
    const ref1 = rota.oficinaIds[0];                                     // era "Velha 1" (uuid U1) → agora id 2
    assert.strictEqual(ref1, 2);
    const ref2 = rota.oficinaIds[1];                                     // "Velha 2" sem correspondência → snapshot, NÃO a oficina id 2
    assert.ok(String(ref2).startsWith('snap-'));
    assert.strictEqual(rota.paradasSnapshot.find((s) => s.id === ref2).nome, 'Velha 2');
  });

  await t('B7 backup com fotografias preserva todas as fotos', () => {
    const b = viaJson(Core.criarBackupCompleto(estado, aux));
    const o = Core.restaurarSubstituir({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, {}, Core.interpretarBackup(b).pack).estado.oficinas;
    assert.strictEqual(o.filter((x) => x.fotoDataUrl).length, 2);
  });

  await t('B8/B9 IDs não sequenciais e UUIDs preservados; contadores nunca ficam abaixo do maior ID', () => {
    const b = viaJson(Core.criarBackupCompleto(Object.assign({}, estado, { proximoIdOficina: 3 }), aux));   // contador "baixo" corrompido
    const out = Core.restaurarSubstituir({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, {}, Core.interpretarBackup(b).pack);
    assert.deepStrictEqual(out.estado.oficinas.map((o) => o.id).sort((a, b2) => a - b2), [2, 7, 40]);
    assert.deepStrictEqual(out.estado.oficinas.map((o) => o.uuid).filter(Boolean).sort(), [U1, U2]);
    assert.ok(out.estado.proximoIdOficina > 40);
  });

  await t('B10 nada é descartado: round-trip completo preserva campos desconhecidos de oficina, rota e backup', () => {
    const b = viaJson(Core.criarBackupCompleto(estado, aux)); b.payload.novoCampoFuturoV2 = { a: 1 }; b.campoRaizFuturo = true;
    const r = Core.interpretarBackup(b); assert.ok(r.ok);
    assert.strictEqual(r.pack.oficinas[0].campoExtra, 'x'); assert.strictEqual(r.pack.rotas[0].campoRotaExtra, 'r');
    assert.deepStrictEqual(r.pack.desconhecidos.algoNovo, [1, 2, 3]); assert.deepStrictEqual(r.pack.desconhecidos.novoCampoFuturoV2, { a: 1 });
    assert.strictEqual(r.pack.desconhecidos._raiz_campoRaizFuturo, true);
    const out = Core.restaurarSubstituir(estado, aux, r.pack);
    const b2 = Core.criarBackupCompleto(out.estado, { pendentes: out.pendentes, exclusoesLocais: out.exclusoesLocais, desconhecidos: {} });
    assert.strictEqual(b2.payload.oficinas.find((o) => o.uuid === U1).campoExtra, 'x');
  });

  await t('B11 formatos inválidos/futuros são recusados sem alterar nada; resumo divergente gera aviso', () => {
    assert.strictEqual(Core.interpretarBackup({ backupVersion: 99, payload: {} }).erros[0].tipo, 'versao_futura');
    assert.strictEqual(Core.interpretarBackup({ backupVersion: 2 }).erros[0].tipo, 'payload_ausente');
    assert.strictEqual(Core.interpretarBackup(null).ok, false);
    const b = viaJson(Core.criarBackupCompleto(estado, aux)); b.payload.oficinas.pop();
    assert.ok(Core.interpretarBackup(b).avisos.some((a) => a.tipo === 'resumo_oficinas_diverge'));
  });

  await t('B12 backup v2 com rotas vazias SUBSTITUI as rotas (não mantém as antigas)', () => {
    const b = viaJson(Core.criarBackupCompleto({ oficinas: estado.oficinas, rotas: [], proximoIdOficina: 50, proximoIdRota: 1 }, aux));
    const out = Core.restaurarSubstituir(estado, aux, Core.interpretarBackup(b).pack);
    assert.strictEqual(out.estado.rotas.length, 0);
  });

  await t('B13 LocalStorageService real: pendentes/exclusões sobrevivem a "reinicialização" (mesmo storage, novo carregamento)', () => {
    const st = new FakeStorage(); const s1 = carregarLocalStorageService(st);
    s1.salvarPendentes(aux.pendentes); s1.salvarExclusoes(aux.exclusoesLocais);
    const s2 = carregarLocalStorageService(st);
    assert.deepStrictEqual(s2.lerAuxiliares().pendentes, aux.pendentes); assert.deepStrictEqual(s2.lerAuxiliares().exclusoesLocais, aux.exclusoesLocais);
  });

  finalizar();
})();
