/** Testes de CONCORRÊNCIA — servico-admin.js REAL (roda no navegador do admin) com Firestore FALSO transacional + core.js real. */
'use strict';
const fs = require('fs'); const vm = require('vm');
const { assert, criarSuite, FakeFirestore, FieldValue } = require('./test-helpers');
const Core = require('./core.js');
const { criarServico, ErroServico } = require('./servico-admin.js');

// firebase-service.js REAL (mapeamento doc → oficina, inclui `versao`)
const ctx = { console, navigator: {}, setTimeout }; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(require.resolve('./firebase-service.js'), 'utf8'), ctx);
const FS = ctx.FirebaseService;

const U = 'uuidOficialAAAAAAAAAA';
function novoAmbiente() {
  const db = new FakeFirestore();
  db.semear(U, { nome: 'Oficina X', endereco: 'Rua 1', cidade: 'Curitiba', estado: 'PR', telefone: '(41) 3000-0000', mapsLink: '', lat: -25, lng: -49, verificada: true, idNumerico: 12, versao: 1 });
  const srv = criarServico({ db, FieldValue });
  return { db, srv };
}
/** Um "dispositivo" carrega o catálogo (via mapeamento real do firebase-service) e cria pendência. */
async function carregarDispositivo(db) {
  const snap = await db.collection('oficinas_oficiais').get();
  const lista = []; snap.forEach((doc) => lista.push(FS.docParaOficina(doc)));
  const r = Core.aplicarCatalogoOficial({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, lista, {});
  return { estado: r.estado, pendentes: {} };
}
function editar(disp, campos, n) {
  const of = disp.estado.oficinas.find((o) => o.uuid === U);
  disp.pendentes = Core.registrarPendente(disp.pendentes, of, campos, { gerarId: () => 'op-' + n });
  Object.assign(of, campos); of.origem = 'pendente';
}
const ops = (disp) => Core.prepararPublicacao(disp.estado.oficinas, disp.pendentes).ops;

(async () => {
  const { t, finalizar } = criarSuite('CONCORRÊNCIA (mock Firestore transacional)');

  await t('K1-K3 dois dispositivos, mesma versão-base; ambos editam; A publica com sucesso e versão sobe', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); const B = await carregarDispositivo(db);
    assert.strictEqual(A.estado.oficinas[0].versao, 1);
    editar(A, { telefone: '(41) 9999-0000' }, 1); editar(B, { endereco: 'Rua NOVA 99' }, 2);
    const rA = await srv.publicar(ops(A));
    assert.strictEqual(rA.atualizadas, 1); assert.strictEqual(rA.conflitos, 0); assert.strictEqual(rA.detalheAtualizadas[0].versao, 2);
    assert.strictEqual(db.oficial(U).telefone, '(41) 9999-0000'); assert.strictEqual(db.oficial(U).versao, 2);
    assert.strictEqual(db.oficial(U).idNumerico, 12);                  // merge não apaga campos fora da whitelist
  });

  await t('K4-K7 B publica cópia antiga → backend detecta conflito, NÃO sobrescreve, devolve dados p/ revisão, pendência de B permanece', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); const B = await carregarDispositivo(db);
    editar(A, { telefone: '(41) 9999-0000' }, 1); editar(B, { endereco: 'Rua NOVA 99' }, 2);
    await srv.publicar(ops(A));
    const antes = JSON.stringify(db.oficial(U));
    const rB = await srv.publicar(ops(B));
    assert.strictEqual(rB.atualizadas, 0); assert.strictEqual(rB.conflitos, 1);
    assert.strictEqual(JSON.stringify(db.oficial(U)), antes, 'documento intocado');
    assert.strictEqual(db.oficial(U).endereco, 'Rua 1');
    const c = rB.detalheConflitos[0];
    assert.strictEqual(c.tipo, 'versao_divergente'); assert.strictEqual(c.versaoBase, 1); assert.strictEqual(c.versaoAtual, 2);
    assert.strictEqual(c.atual.telefone, '(41) 9999-0000'); assert.strictEqual(c.pendente.endereco, 'Rua NOVA 99');
    assert.deepStrictEqual(c.camposAlteradosPorOutro, ['telefone']); assert.deepStrictEqual(c.camposConflitantes, []);
    // cliente: pendência de B continua disponível
    const r = Core.aplicarResultadoPublicacao(B.estado, B.pendentes, rB);
    assert.ok(r.pendentes[U]); assert.strictEqual(r.pendentes[U].dados.endereco, 'Rua NOVA 99'); assert.strictEqual(r.conflitos.length, 1);
    assert.strictEqual(r.estado.oficinas[0].origem, 'pendente');
  });

  await t('K8 atualização legítima baseada na versão atual é aceita', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); editar(A, { telefone: '111' }, 1);
    const r1 = await srv.publicar(ops(A));
    const res = Core.aplicarResultadoPublicacao(A.estado, A.pendentes, r1); A.estado = res.estado; A.pendentes = res.pendentes;
    assert.deepStrictEqual(A.pendentes, {});                              // pendência aceita é removida
    assert.strictEqual(A.estado.oficinas[0].versao, 2); assert.strictEqual(A.estado.oficinas[0].origem, 'oficial');
    editar(A, { telefone: '222' }, 2);                                     // nova edição sobre a versão 2
    const r2 = await srv.publicar(ops(A));
    assert.strictEqual(r2.atualizadas, 1); assert.strictEqual(db.oficial(U).versao, 3); assert.strictEqual(db.oficial(U).telefone, '222');
  });

  await t('K9 escrita concorrente ENTRE a leitura e o commit: transação reexecuta e rejeita (sem lost update)', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); editar(A, { telefone: 'A-tel' }, 1);
    // outro admin grava exatamente depois da leitura da transação e antes do commit
    db.antesDoCommit = async () => { db._set('oficinas_oficiais/' + U, { endereco: 'OUTRO ADMIN', versao: 2 }, { merge: true }); };
    const r = await srv.publicar(ops(A));
    assert.ok(db.tentativasTx >= 2, 'transação foi reexecutada');
    assert.strictEqual(r.atualizadas, 0); assert.strictEqual(r.conflitos, 1);
    assert.strictEqual(db.oficial(U).endereco, 'OUTRO ADMIN'); assert.notStrictEqual(db.oficial(U).telefone, 'A-tel');
  });

  await t('K10 pendência legada SEM versão-base nunca é aceita automaticamente (vai para revisão)', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); editar(A, { telefone: '333' }, 1); delete A.pendentes[U].versaoBase;
    A.pendentes[U].versaoBase = null;
    const r = await srv.publicar(ops(A));
    assert.strictEqual(r.conflitos, 1); assert.strictEqual(r.detalheConflitos[0].tipo, 'versao_base_ausente');
    assert.notStrictEqual(db.oficial(U).telefone, '333');
  });

  await t('K11 resolução consciente: "manter minha" re-baseia na versão atual e a nova publicação é aceita', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); const B = await carregarDispositivo(db);
    editar(A, { telefone: 'T-A' }, 1); editar(B, { endereco: 'E-B' }, 2);
    await srv.publicar(ops(A));
    const rB = await srv.publicar(ops(B)); const c = rB.detalheConflitos[0];
    const antes = db.oficial(U).versao;
    const res = Core.resolverConflito(B.pendentes, U, 'manter_minha', Object.assign({}, c.atual, { versao: c.versaoAtual }));
    assert.ok(res.ok); B.pendentes = res.pendentes;
    assert.strictEqual(db.oficial(U).versao, antes, 'resolver não publica sozinho');
    assert.strictEqual(B.pendentes[U].versaoBase, 2); assert.strictEqual(B.pendentes[U].dados.endereco, 'E-B');
    const r2 = await srv.publicar(ops(B));
    assert.strictEqual(r2.atualizadas, 1); assert.strictEqual(db.oficial(U).endereco, 'E-B'); assert.strictEqual(db.oficial(U).telefone, 'T-A');
    // "descartar" remove somente quando o admin decide
    const d = Core.resolverConflito({ [U]: { x: 1 } }, U, 'descartar_minha', null); assert.deepStrictEqual(d.pendentes, {});
    assert.strictEqual(Core.resolverConflito({ [U]: {} }, U, 'manter_minha', null).ok, false);
  });

  await t('K12 reenvio do mesmo opId (rede caiu após o commit) é idempotente — não gera conflito falso', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); editar(A, { telefone: '777' }, 1);
    const o = ops(A);
    await srv.publicar(o); const r2 = await srv.publicar(o);
    assert.strictEqual(r2.conflitos, 0); assert.strictEqual(r2.atualizadas, 1); assert.strictEqual(r2.detalheAtualizadas[0].jaAplicada, true);
    assert.strictEqual(db.oficial(U).versao, 2);
  });

  await t('K13 conflito de mesmo campo: camposConflitantes lista o campo; nenhuma versão é escolhida silenciosamente', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); const B = await carregarDispositivo(db);
    editar(A, { telefone: 'A' }, 1); editar(B, { telefone: 'B' }, 2);
    await srv.publicar(ops(A)); const r = await srv.publicar(ops(B));
    assert.deepStrictEqual(r.detalheConflitos[0].camposConflitantes, ['telefone']); assert.strictEqual(db.oficial(U).telefone, 'A');
  });

  await t('K14 atualização de oficina inexistente nunca a recria (conflito oficial_nao_encontrada)', async () => {
    const { db, srv } = novoAmbiente();
    const A = await carregarDispositivo(db); editar(A, { telefone: 'Z' }, 1);
    await srv.excluir(U);
    const r = await srv.publicar(ops(A));
    assert.strictEqual(r.detalheConflitos[0].tipo, 'oficial_nao_encontrada'); assert.strictEqual(db.oficial(U), undefined);
  });

  await t('K15 exclusão oficial registra lápide: sincronização/publicação antiga NÃO recria o registro excluído', async () => {
    const { db, srv } = novoAmbiente();
    await srv.excluir(U); assert.strictEqual(db.oficial(U), undefined);
    const r = await srv.publicar([{ _operacao: 'criar', opId: 'n1', uuid: U, nome: 'Oficina X', endereco: 'outra rua' }]);
    assert.strictEqual(r.adicionadas, 0); assert.strictEqual(r.detalheConflitos[0].tipo, 'oficialmente_excluida'); assert.strictEqual(db.oficial(U), undefined);
  });

  await t('K16 criação: duplicata por conteúdo/telefone vai para revisão; nova oficina recebe versão 1 e id para o cliente', async () => {
    const { db, srv } = novoAmbiente();
    const dup = await srv.publicar([{ _operacao: 'criar', opId: 'a', localId: 3, nome: 'oficina x', endereco: 'rua 1', cidade: 'curitiba', estado: 'pr' }]);
    assert.strictEqual(dup.duplicatas, 1); assert.strictEqual(dup.adicionadas, 0);
    const nova = await srv.publicar([{ _operacao: 'criar', opId: 'b', localId: 3, idNumerico: 3, nome: 'Totalmente Nova', endereco: 'Av 2' }]);
    assert.strictEqual(nova.adicionadas, 1); assert.strictEqual(nova.detalheAdicionadas[0].localId, 3);
    assert.strictEqual(db.oficial(nova.detalheAdicionadas[0].id).versao, 1);
    const cli = Core.aplicarResultadoPublicacao({ oficinas: [Core.normalizarOficina({ id: 3, nome: 'Totalmente Nova', origem: 'local' })], rotas: [] }, {}, nova);
    assert.strictEqual(cli.estado.oficinas[0].uuid, nova.detalheAdicionadas[0].id); assert.strictEqual(cli.estado.oficinas[0].id, 3);   // ID local estável → rotas OK
  });

  await t('K17 validações: lote vazio/grande recusado; whitelist impede alterar versao/idNumerico/deletada via payload', async () => {
    const { db, srv } = novoAmbiente();
    await assert.rejects(() => srv.publicar([]), (e) => e instanceof ErroServico && e.code === 'invalid-argument');
    await assert.rejects(() => srv.publicar(new Array(1001).fill({ nome: 'x' })), (e) => e.code === 'invalid-argument');
    const A = await carregarDispositivo(db); editar(A, { telefone: '5' }, 1);
    const o = ops(A); o[0].dados.versao = 999; o[0].dados.idNumerico = 77; o[0].dados.deletada = true;
    await srv.publicar(o);
    assert.strictEqual(db.oficial(U).versao, 2); assert.strictEqual(db.oficial(U).idNumerico, 12); assert.notStrictEqual(db.oficial(U).deletada, true);
  });

  await t('K19 firebase-service real expõe `versao` (legado sem campo = 0)', async () => {
    const db = new FakeFirestore(); db.semear('x1', { nome: 'Legada' });
    const s = await db.collection('oficinas_oficiais').get(); let o; s.forEach((d) => { o = FS.docParaOficina(d); });
    assert.strictEqual(o.versao, 0); assert.strictEqual(o.uuid, 'x1');
  });

  await t('K20 cenário do administrador: restaura backup local → publica → aparelho NOVO recebe sozinho (sem senha, sem backup)', async () => {
    const db = new FakeFirestore(); const srv = criarServico({ db, FieldValue });
    // Aparelho A restaura um backup local antigo (oficinas sem UUID = "só neste aparelho")
    const pack = Core.interpretarBackup([{ id: 1, nome: 'Peças Norte', endereco: 'Rua A', cidade: 'Curitiba', lat: -25.4, lng: -49.2 }, { id: 2, nome: 'Peças Sul', endereco: 'Rua B', cidade: 'Curitiba' }]).pack;
    const A = Core.restaurarSubstituir({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, {}, pack);
    A.estado.oficinas = Core.garantirIdsUnicos(A.estado.oficinas).oficinas;
    assert.ok(A.estado.oficinas.every((o) => !o.uuid && o.origem === 'local' && o.idUnico));
    // Só "baixar backup" NÃO publica: nuvem continua vazia e o aparelho B não recebe nada
    const antes = await db.collection('oficinas_oficiais').get(); assert.strictEqual(antes.size, 0);
    // Publicar (botão correto)
    const prep = Core.prepararPublicacao(A.estado.oficinas, {});
    const res = await srv.publicar(prep.ops); assert.strictEqual(res.adicionadas, 2);
    // Aparelho B (novo, sem nada salvo) abre o app: lê o catálogo público e integra automaticamente
    const snap = await db.collection('oficinas_oficiais').get(); const lista = []; snap.forEach((d) => lista.push(FS.docParaOficina(d)));
    const B = Core.aplicarCatalogoOficial({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, lista, { pendentes: {}, exclusoesLocais: {} });
    assert.deepStrictEqual(B.estado.oficinas.map((o) => o.nome).sort(), ['Peças Norte', 'Peças Sul']);
    assert.ok(B.estado.oficinas.every((o) => o.uuid && o.origem === 'oficial'));
    // Depois: o admin adiciona outra; B recebe na próxima leitura sem perder as suas rotas/locais
    const nova = Core.prepararPublicacao(Core.garantirIdsUnicos([Core.normalizarOficina({ id: 3, nome: 'Peças Leste', endereco: 'Rua C', origem: 'local' })]).oficinas, {});
    await srv.publicar(nova.ops);
    const snap2 = await db.collection('oficinas_oficiais').get(); const l2 = []; snap2.forEach((d) => l2.push(FS.docParaOficina(d)));
    const B2 = Core.aplicarCatalogoOficial(Object.assign({}, B.estado, { rotas: [{ id: 1, nome: 'R', oficinaIds: [B.estado.oficinas[0].id], paradasSnapshot: [] }] }), l2, {});
    assert.strictEqual(B2.estado.oficinas.length, 3); assert.strictEqual(B2.estado.rotas.length, 1);
  });

  await t('K21 diagnosticar() distingue: tudo OK / leitura bloqueada / admin não logado / conta sem permissão / Firebase vazio', async () => {
    const mk = (docs, leituraErr, usuario, pendErr) => {
      const c2 = { console, navigator: { onLine: true }, setTimeout }; c2.window = c2; vm.createContext(c2);
      c2.FIREBASE_CONFIG = { apiKey: 'AIzaX', projectId: 'p' };
      const col = (nome) => ({ get: async () => { if (nome === 'oficinas_oficiais' && leituraErr) { const e = new Error('Missing or insufficient permissions.'); e.code = leituraErr; throw e; } return { size: docs, forEach() {} }; },
        where: () => ({ limit: () => ({ get: async () => { if (pendErr) { const e = new Error('x'); e.code = pendErr; throw e; } return { size: 0, forEach() {} }; } }) }) });
      c2.firebase = { initializeApp: () => ({}), firestore: () => ({ settings() {}, enablePersistence: () => Promise.resolve(), collection: col }),
        auth: () => ({ currentUser: usuario, onAuthStateChanged: (cb) => { setTimeout(cb, 0); return () => {}; } }) };
      vm.runInContext(fs.readFileSync(require.resolve('./firebase-service.js'), 'utf8'), c2); return c2.FirebaseService;
    };
    const adm = { uid: 'u1', email: 'a@x.com', isAnonymous: false };
    let r = await mk(326, null, adm, null).diagnosticar();
    assert.ok(r.leitura.ok && r.leitura.quantidade === 326 && r.admin.estado === 'admin_ok' && r.admin.email === 'a@x.com');
    r = await mk(0, null, null, null).diagnosticar(); assert.strictEqual(r.leitura.quantidade, 0); assert.strictEqual(r.admin.estado, 'nao_logado');
    r = await mk(0, null, adm, 'permission-denied').diagnosticar(); assert.strictEqual(r.admin.estado, 'conta_sem_permissao');
    r = await mk(0, 'permission-denied', null, null).diagnosticar(); assert.strictEqual(r.leitura.ok, false); assert.strictEqual(r.leitura.codigo, 'permission-denied');
    const naoConf = { console, navigator: {}, setTimeout }; naoConf.window = naoConf; vm.createContext(naoConf); naoConf.FIREBASE_CONFIG = { apiKey: 'COLOQUE_SUA_API_KEY_AQUI', projectId: 'SEU_PROJETO_ID' };
    vm.runInContext(fs.readFileSync(require.resolve('./firebase-service.js'), 'utf8'), naoConf); assert.strictEqual((await naoConf.FirebaseService.diagnosticar()).configurado, false);
  });

  finalizar();
})();
