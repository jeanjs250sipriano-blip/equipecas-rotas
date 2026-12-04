/** Testes de EXCLUSÃO LOCAL persistente — core.js + local-storage.js reais. */
'use strict';
const { assert, criarSuite, FakeStorage, carregarLocalStorageService } = require('./test-helpers');
const Core = require('./core.js');
const U1 = 'uuid-oficial-0000000001', U2 = 'uuid-oficial-0000000002';
const nuvem = () => [
  { id: 5, uuid: U1, nome: 'Oficial 1', endereco: 'Rua 1', versao: 1 },
  { id: 6, uuid: U2, nome: 'Oficial 2', endereco: 'Rua 2', versao: 1 }
];
const vazio = () => ({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 });

/** Simula um "dispositivo": memória + storage; reinício = recriar memória a partir do storage. */
function dispositivo(storage) {
  const svc = carregarLocalStorageService(storage);
  const d = { svc, estado: vazio(),
    sync(lista, excluidas) { const a = svc.lerAuxiliares(); const r = Core.aplicarCatalogoOficial(d.estado, lista, { pendentes: a.pendentes, exclusoesLocais: a.exclusoesLocais, excluidasOficialmente: excluidas || [] }); d.estado = r.estado; svc.salvarExclusoes(r.exclusoesLocais); return r; },
    salvar() { svc.salvarEstado(d.estado); },
    reiniciar() { const e = svc.carregarEstado(); d.estado = Object.assign(vazio(), e); },
    visiveis() { return d.estado.oficinas.filter((o) => !o.deletada).map((o) => o.uuid || o.nome); }
  };
  return d;
}

(async () => {
  const { t, finalizar } = criarSuite('EXCLUSÃO LOCAL');
  const st = new FakeStorage(); const d = dispositivo(st);
  d.sync(nuvem());
  d.estado.rotas = [{ id: 1, nome: 'R', oficinaIds: [5, 6], paradasSnapshot: [], enderecosExtras: [] }];
  d.estado.proximoIdRota = 2;

  await t('E1 excluir localmente oficina oficial → oculta, snapshot preservado, rota intacta', () => {
    const r = Core.excluirLocalmente(d.estado, d.svc.carregarExclusoes(), U1);
    assert.ok(r.ok); assert.strictEqual(r.tipo, 'oficial_oculta');
    d.estado = r.estado; d.svc.salvarExclusoes(r.exclusoesLocais); d.salvar();
    assert.ok(!d.visiveis().includes(U1));
    assert.deepStrictEqual(d.estado.rotas[0].oficinaIds, [5, 6]);
    assert.strictEqual(d.estado.rotas[0].paradasSnapshot.find((s) => s.uuid === U1).nome, 'Oficial 1');
  });

  await t('E2/E3/E4 reiniciar o app, sincronizar com o Firebase → continua oculta', () => {
    d.reiniciar();
    assert.ok(d.estado.oficinas.find((o) => o.uuid === U1).deletada, 'estado persistido');
    const r = d.sync(nuvem());                                   // Firebase ainda devolve a oficina
    assert.ok(!d.visiveis().includes(U1)); assert.ok(d.visiveis().includes(U2));
    const o = d.estado.oficinas.find((x) => x.uuid === U1); assert.strictEqual(o.deletada, true); assert.strictEqual(o.ocultaLocalmente, true);
    d.sync(nuvem()); d.sync(nuvem());                            // sincronizações repetidas
    assert.ok(!d.visiveis().includes(U1));
  });

  await t('E4b resposta ANTIGA/atrasada do Firebase não desfaz a exclusão (exclusão lida do storage na hora)', () => {
    const respostaAntiga = nuvem();                              // "chegou depois" da ação local
    d.sync(respostaAntiga);
    assert.ok(!d.visiveis().includes(U1));
  });

  await t('E5/E6 backup completo preserva a exclusão e a restauração a recoloca (outro dispositivo)', () => {
    const b = JSON.parse(JSON.stringify(Core.criarBackupCompleto(d.estado, d.svc.lerAuxiliares())));
    assert.ok(b.payload.exclusoesLocais[U1]);
    const d2 = dispositivo(new FakeStorage());
    const r = Core.interpretarBackup(b);
    const out = Core.restaurarSubstituir(d2.estado, d2.svc.lerAuxiliares(), r.pack);
    d2.estado = out.estado; d2.svc.gravarAuxiliares({ pendentes: out.pendentes, exclusoesLocais: out.exclusoesLocais });
    assert.ok(d2.svc.carregarExclusoes()[U1]);
    d2.sync(nuvem());
    assert.ok(!d2.visiveis().includes(U1));
  });

  await t('E5b restaurar backup ANTIGO (sem exclusões) não apaga as exclusões locais atuais', () => {
    const antigo = Core.interpretarBackup({ oficinas: [{ id: 5, uuid: U1, nome: 'Oficial 1', origem: 'oficial' }] });
    const out = Core.restaurarSubstituir(d.estado, d.svc.lerAuxiliares(), antigo.pack);
    assert.ok(out.exclusoesLocais[U1]);
    assert.strictEqual(out.estado.oficinas.find((o) => o.uuid === U1).deletada, true);
  });

  await t('E7 a oficina continua no catálogo OFICIAL: exclusão local não gera nenhuma operação de exclusão global', () => {
    const nuvemAntes = JSON.stringify(nuvem());
    d.sync(nuvem());
    assert.strictEqual(JSON.stringify(nuvem()), nuvemAntes);
    // O catálogo recebido continua tendo a oficina e outro dispositivo (sem exclusão) a enxerga
    const outro = dispositivo(new FakeStorage()); outro.sync(nuvem());
    assert.ok(outro.visiveis().includes(U1));
    // Core.excluirLocalmente não expõe qualquer caminho de rede/admin
    assert.ok(!/adminExcluir|excluirOficinaOficial|httpsCallable|fetch/.test(Core.excluirLocalmente.toString()));
    // e não toca em pendentes
    assert.ok(!/pendentes/.test(Core.excluirLocalmente.toString()));
  });

  await t('E8 exclusão OFICIAL é diferente: aplicarExclusaoOficial remove do catálogo local, limpa exclusão/pendência e mantém snapshots', () => {
    const pend = { [U1]: { opId: 'x', versaoBase: 1 } };
    const r = Core.aplicarExclusaoOficial(d.estado, pend, d.svc.carregarExclusoes(), U1);
    assert.ok(!r.estado.oficinas.some((o) => o.uuid === U1)); assert.ok(!r.pendentes[U1]); assert.ok(!r.exclusoesLocais[U1]);
    assert.ok(r.estado.rotas[0].paradasSnapshot.some((s) => s.uuid === U1));
    assert.deepStrictEqual(r.estado.rotas[0].oficinaIds, [5, 6]);
  });

  await t('E9 oficina excluída OFICIALMENTE (lápide) some do catálogo local, mas a rota mantém o snapshot; ausência SEM lápide não apaga', () => {
    const d3 = dispositivo(new FakeStorage()); d3.sync(nuvem());
    d3.estado.rotas = [{ id: 1, nome: 'R', oficinaIds: [5, 6], paradasSnapshot: [], enderecosExtras: [] }];
    d3.sync([nuvem()[1]]);                                        // U1 ausente da resposta, SEM lápide → NÃO apaga
    assert.ok(d3.estado.oficinas.some((o) => o.uuid === U1), 'ausência não apaga');
    const r = d3.sync([nuvem()[1]], [U1]);                        // lápide oficial de U1 → remove (com snapshot)
    assert.ok(!d3.estado.oficinas.some((o) => o.uuid === U1));
    assert.strictEqual(r.removidasOficialmente[0].uuid, U1);
    assert.strictEqual(d3.estado.rotas[0].paradasSnapshot.find((s) => s.uuid === U1).nome, 'Oficial 1');
    assert.ok(Core.verificarIntegridade(d3.estado).ok);
  });

  await t('E10 restaurar da lixeira local remove a exclusão persistente (e reaparece após sync)', () => {
    const r = Core.restaurarLocalmente(d.estado, d.svc.carregarExclusoes(), U1);
    d.estado = r.estado; d.svc.salvarExclusoes(r.exclusoesLocais);
    d.sync(nuvem()); assert.ok(d.visiveis().includes(U1));
  });

  await t('E11 migração: exclusão feita ANTES desta versão (só deletada:true, sem mapa) é convertida em exclusão persistente', () => {
    const d4 = dispositivo(new FakeStorage()); d4.sync(nuvem());
    d4.estado.oficinas.find((o) => o.uuid === U2).deletada = true;        // estado legado
    const r = d4.sync(nuvem());
    assert.ok(!d4.visiveis().includes(U2)); assert.ok(d4.svc.carregarExclusoes()[U2].migrada);
  });

  await t('E12 sincronização preserva oficinas locais, pendências, fotos locais e e uma resposta vazia não apaga nada', () => {
    const d5 = dispositivo(new FakeStorage()); d5.sync(nuvem());
    d5.estado.oficinas.push(Core.normalizarOficina({ id: 50, nome: 'Local X', origem: 'local' }));
    d5.estado.oficinas.find((o) => o.uuid === U1).fotoDataUrl = 'data:foto';
    const pend = Core.registrarPendente({}, d5.estado.oficinas.find((o) => o.uuid === U1), { nome: 'Editada' });
    d5.svc.salvarPendentes(pend);
    d5.sync(nuvem());
    assert.ok(d5.estado.oficinas.some((o) => o.nome === 'Local X'));
    const o = d5.estado.oficinas.find((x) => x.uuid === U1);
    assert.strictEqual(o.fotoDataUrl, 'data:foto'); assert.strictEqual(o.nome, 'Editada'); assert.strictEqual(o.origem, 'pendente');
    d5.sync([]);                                                           // resposta vazia/parcial NUNCA apaga cópias locais
    assert.ok(d5.estado.oficinas.some((x) => x.uuid === U1) && d5.estado.oficinas.some((x) => x.nome === 'Local X'));
  });

  await t('E13 ID oficial colidindo com ID local → oficial usa UUID, local e suas rotas ficam intactos', () => {
    const d6 = dispositivo(new FakeStorage());
    d6.estado = { oficinas: [Core.normalizarOficina({ id: 5, nome: 'Minha local 5', origem: 'local' })], rotas: [{ id: 1, nome: 'R', oficinaIds: [5], paradasSnapshot: [], enderecosExtras: [] }], proximoIdOficina: 6, proximoIdRota: 2 };
    const r = d6.sync(nuvem());                                           // oficial também tem id 5
    const local = d6.estado.oficinas.find((o) => o.nome === 'Minha local 5');
    const oficial = d6.estado.oficinas.find((o) => o.uuid === U1);
    assert.strictEqual(local.id, 5); assert.strictEqual(oficial.id, U1);
    assert.ok(r.avisos.some((a) => a.tipo === 'id_oficial_colidiu'));
    assert.deepStrictEqual(d6.estado.rotas[0].oficinaIds, [5]); assert.ok(Core.verificarIntegridade(d6.estado).ok);
    d6.sync(nuvem()); assert.strictEqual(d6.estado.oficinas.find((o) => o.uuid === U1).id, U1);   // estável
  });

  finalizar();
})();
