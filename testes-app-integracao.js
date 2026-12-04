/**
 * Integração: executa o app.js REAL (e core.js, local-storage.js, admin-service.js) dentro de um
 * contexto Node `vm` com DOM FALSO (Proxy) e Firebase FALSO. Não usa navegador nem Firebase reais.
 */
'use strict';
const fs = require('fs'); const vm = require('vm');
const { assert, criarSuite, FakeStorage } = require('./test-helpers');

function criarEl() {
  const store = { value: '', textContent: '', innerHTML: '', className: '', checked: false, files: [], children: [], dataset: {}, style: {} };
  const cls = new Set();
  const classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle: (c) => (cls.has(c) ? cls.delete(c) : cls.add(c)), contains: (c) => cls.has(c) };
  return new Proxy(store, {
    get(t, p) {
      if (p === 'classList') return classList;
      if (p in t) return t[p];
      if (p === 'then') return undefined;
      return function () { return criarEl(); };
    },
    set(t, p, v) { t[p] = v; return true; }
  });
}

function criarAmbiente(storage, nuvemRef) {
  const els = new Map(); const blobs = []; const chamadas = { publicar: 0, excluirOficial: 0, pendentes: [] };
  const ctx = {
    console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    localStorage: storage, navigator: { onLine: true, userAgent: 'node', geolocation: {}, clipboard: {} },
    history: { pushState() {}, replaceState() {}, back() {} }, location: { href: 'http://x/', hash: '', search: '' },
    confirm: () => true, alert: () => {}, prompt: () => null, crypto: globalThis.crypto, Intl, JSON, Math, Date,
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }), requestAnimationFrame: (f) => setTimeout(f, 0),
    Blob: class { constructor(parts) { blobs.push(parts.join('')); } }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    FileReader: class {}, fetch: () => Promise.reject(new Error('sem rede (teste)')), AbortController, performance: { now: () => 0 },
    addEventListener() {}, removeEventListener() {}, innerWidth: 400, screen: {},
    document: {
      getElementById: (id) => { if (!els.has(id)) els.set(id, criarEl()); return els.get(id); },
      querySelector: () => criarEl(), querySelectorAll: () => [], createElement: () => criarEl(),
      body: criarEl(), documentElement: criarEl(), addEventListener() {}, removeEventListener() {}, readyState: 'complete', hidden: false
    },
    FirebaseService: {
      init: () => true, getStatus: () => ({ status: 'online' }), onStatusChange() {}, observarOficinasOficiais: () => () => {},
      carregarOficinasOficiais: async () => JSON.parse(JSON.stringify(nuvemRef.lista)),
      carregarExcluidas: async () => JSON.parse(JSON.stringify(nuvemRef.excluidas || [])),
      carregarCatalogo: async () => ({ oficinas: JSON.parse(JSON.stringify(nuvemRef.lista)), excluidas: JSON.parse(JSON.stringify(nuvemRef.excluidas || [])) }),
      // administrador já logado (a camada de login é testada em testes-pendentes.js)
      aguardarAuth: async () => ({ uid: 'u', email: 'admin@teste.com' }), ehAdminLogado: () => nuvemRef.adminLogado !== false,
      usuarioAtual: () => ({ uid: 'u', email: 'admin@teste.com' }), loginAdmin: async () => ({ uid: 'u' }), logoutAdmin: async () => {},
      publicarOficinas: async () => { chamadas.publicar++; return { ok: true, adicionadas: 0, atualizadas: 0, duplicatas: 0, ignoradas: 0, conflitos: 0, erros: 0, detalheAdicionadas: [], detalheAtualizadas: [], detalheDuplicatas: [], detalheConflitos: [], detalheErros: [] }; },
      excluirOficinaOficial: async () => { chamadas.excluirOficial++; return { ok: true }; },
      enviarPendente: async (p) => { chamadas.pendentes = (chamadas.pendentes || []).concat([p]); return { estado: 'enviada' }; },
      listarPendentes: async () => [], aprovarPendente: async () => ({}), descartarPendente: async () => ({}), gerarBackupOficial: async () => ({ oficinas: [] })
    },
    EQUIPECAS_MODO_DEMO: false
  };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
  ['core.js', 'local-storage.js', 'admin-service.js', 'app.js'].forEach((f) => {
    vm.runInContext(fs.readFileSync(require.resolve('./' + f), 'utf8'), ctx, { filename: f });
  });
  const ev = (c) => vm.runInContext(c, ctx);
  return { ctx, ev, els, blobs, chamadas, el: (id) => ctx.document.getElementById(id) };
}
const esperar = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const U1 = 'uuid-oficial-0000000001', U2 = 'uuid-oficial-0000000002';
const nuvem = () => [{ id: 5, uuid: U1, nome: 'Oficial 1', endereco: 'Rua 1', cidade: 'C', telefone: '1', versao: 4 }, { id: 6, uuid: U2, nome: 'Oficial 2', endereco: 'Rua 2', cidade: 'C', versao: 1 }];

if (require.main !== module) { module.exports = { criarAmbiente, esperar, nuvem }; }
(async () => {
  if (require.main !== module) return;
  const { t, finalizar } = criarSuite('INTEGRAÇÃO app.js REAL (DOM/Firebase falsos)');
  const storage = new FakeStorage(); const nuvemRef = { lista: nuvem() };
  storage.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 20, proximoIdRota: 3, oficinas: [{ id: 5, uuid: U1, nome: 'Oficial 1', origem: 'oficial', fotoDataUrl: 'data:foto' }, { id: 11, nome: 'Local', origem: 'local', lat: -25.4, lng: -49.2 }], rotas: [{ id: 2, nome: 'R', oficinaIds: [5, 11], enderecosExtras: [], paradasSnapshot: [] }] }));
  const A = criarAmbiente(storage, nuvemRef); await esperar();

  await t('A1 boot do app.js real carrega estado local, sincroniza com a nuvem falsa e preserva foto/rota/local', () => {
    const of = A.ev('oficinas'); assert.strictEqual(of.length, 3);
    assert.strictEqual(of.find((o) => o.uuid === U1).fotoDataUrl, 'data:foto');
    assert.strictEqual(of.find((o) => o.uuid === U1).versao, 4); assert.ok(of.find((o) => o.nome === 'Local'));
    assert.strictEqual(A.ev('rotas')[0].oficinaIds.length, 2);
  });

  await t('A2 excluirOficinaDireto (real): oculta localmente, grava exclusão persistente e NÃO chama nenhuma exclusão/publicação no Firebase', async () => {
    A.ev('excluirOficinaDireto(5, "Oficial 1")');
    assert.ok(JSON.parse(storage.getItem('equipecas_exclusoes_locais_v1'))[U1]);
    assert.strictEqual(A.chamadas.excluirOficial, 0); assert.strictEqual(A.chamadas.publicar, 0);
    assert.ok(A.ev('oficinas').find((o) => o.uuid === U1).deletada);
  });

  await t('A3 reinício + sincronização (app.js novo sobre o mesmo localStorage) → oficina continua oculta e existe na nuvem', async () => {
    const B = criarAmbiente(storage, nuvemRef); await esperar();
    assert.ok(B.ev('oficinas').find((o) => o.uuid === U1).deletada);
    await B.ev('restaurarDaNuvem()');
    assert.ok(B.ev('oficinas').find((o) => o.uuid === U1).deletada);
    assert.ok(nuvemRef.lista.some((o) => o.uuid === U1));
    assert.strictEqual(B.ev('rotas')[0].paradasSnapshot.find((s) => s.uuid === U1).nome, 'Oficial 1');
  });

  await t('A4 salvarOficina (real) em oficina oficial grava pendência COM versão-base e base original', () => {
    A.ev('restaurarOficina') ; // função existe
    A.ev('_restaurarLocal([5])');
    A.ev('oficinaFormAtualId = 5'); A.el('ofNome').value = 'Oficial 1 EDITADA'; A.el('ofEndereco').value = 'Rua 1'; A.el('ofCidade').value = 'C'; A.el('ofMapsLink').value = '';
    A.ev('salvarOficina()');
    const p = JSON.parse(storage.getItem('equipecas_alteracoes_pendentes_v1'))[U1];
    assert.strictEqual(p.versaoBase, 4); assert.strictEqual(p.base.nome, 'Oficial 1'); assert.strictEqual(p.dados.nome, 'Oficial 1 EDITADA');
    assert.strictEqual(p.dados.telefone, '1', 'campos não editados no formulário não são zerados'); assert.ok(p.opId);
    // 2ª edição preserva versão-base/base originais
    A.el('ofNome').value = 'Oficial 1 EDITADA 2'; A.ev('oficinaFormAtualId = 5'); A.ev('salvarOficina()');
    const p2 = JSON.parse(storage.getItem('equipecas_alteracoes_pendentes_v1'))[U1];
    assert.strictEqual(p2.versaoBase, 4); assert.strictEqual(p2.base.nome, 'Oficial 1'); assert.notStrictEqual(p2.opId, p.opId);
  });

  await t('A5 backup (gerarPublicarBackupOficial real) contém pendentes, exclusões, versão do formato e fotos', () => {
    A.ev('exclusoesTeste = 0'.replace('exclusoesTeste = 0', '0'));
    A.ev('gerarPublicarBackupOficial()');
    const json = JSON.parse(A.blobs[0]);
    assert.strictEqual(json.backupVersion, 2); assert.ok(json.createdAt && json.appVersion);
    assert.ok(json.payload.pendentes[U1].versaoBase === 4); assert.ok(json.payload.oficinas.find((o) => o.uuid === U1).fotoDataUrl === 'data:foto');
    assert.ok('exclusoesLocais' in json.payload); assert.strictEqual(json.payload.proximoIdRota, 3);
  });

  await t('A6 restaurar (real) em OUTRO dispositivo: pendência segue pendente, nada publicado, sync não a sobrescreve', async () => {
    const json = JSON.parse(A.blobs[0]);
    const st2 = new FakeStorage(); const B = criarAmbiente(st2, { lista: nuvem() }); await esperar();
    B.ctx._json = json;
    B.ev('_arquivoRestaurarDados = interpretarBackupCompleto(_json)'); B.ev('restaurarSubstituirTudo()'); await esperar();
    const p = JSON.parse(st2.getItem('equipecas_alteracoes_pendentes_v1'));
    assert.strictEqual(p[U1].versaoBase, 4); assert.strictEqual(p[U1].dados.nome, 'Oficial 1 EDITADA 2');
    assert.strictEqual(B.chamadas.publicar, 0);
    const o = B.ev('oficinas').find((x) => x.uuid === U1); assert.strictEqual(o.nome, 'Oficial 1 EDITADA 2'); assert.strictEqual(o.origem, 'pendente');
    assert.ok(JSON.parse(st2.getItem('motorista_expedicao_dados_v1')).oficinas.length >= 2, 'estado salvo');
  });

  await t('A7 restaurarMesclarNovos (real) remapeia IDs das rotas e mantém as rotas do aparelho', async () => {
    const st3 = new FakeStorage();
    st3.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 6, proximoIdRota: 2, oficinas: [{ id: 5, nome: 'Daqui 5', origem: 'local', endereco: 'a', cidade: 'b' }], rotas: [{ id: 1, nome: 'Daqui', oficinaIds: [5], enderecosExtras: [], paradasSnapshot: [] }] }));
    const B = criarAmbiente(st3, { lista: [] }); await esperar();
    B.ctx._pack = { oficinas: [{ id: 5, nome: 'De fora 5', endereco: 'z', cidade: 'y' }], rotas: [{ id: 1, nome: 'De fora', oficinaIds: [5] }] };
    B.ev('_arquivoRestaurarDados = interpretarBackupCompleto(_pack)'); B.ev('restaurarMesclarNovos()'); await esperar();
    const of = B.ev('oficinas'); const rt = B.ev('rotas');
    const daqui = rt.find((r) => r.nome === 'Daqui'); const fora = rt.find((r) => r.nome === 'De fora');
    assert.strictEqual(of.find((o) => o.id === daqui.oficinaIds[0]).nome, 'Daqui 5');
    assert.strictEqual(of.find((o) => o.id === fora.oficinaIds[0]).nome, 'De fora 5'); assert.notStrictEqual(fora.oficinaIds[0], 5);
  });

  await t('A8 publicarSelecionadasNoFirebase (real): envia versaoBase + base + opId; conflito mantém pendência', async () => {
    let enviado = null;
    A.ctx.FirebaseService.publicarOficinas = async (ops) => { enviado = ops; return { ok: true, adicionadas: 0, atualizadas: 0, duplicatas: 0, conflitos: 1, ignoradas: 0, erros: 0, detalheAdicionadas: [], detalheAtualizadas: [], detalheDuplicatas: [],
      detalheConflitos: [{ tipo: 'versao_divergente', id: U1, opId: ops[0].opId, versaoBase: 4, versaoAtual: 5, atual: { nome: 'Outro nome', telefone: '1' }, pendente: ops[0].dados, base: ops[0].base, camposAlteradosPorOutro: ['nome'], camposConflitantes: ['nome'] }] }; };
    A.ctx.exigirSenhaAdmin = (cb) => cb('3003'); A.ev('exigirSenhaAdmin = window.exigirSenhaAdmin');
    A.ev('publicarSelecionadasNoFirebase()'); await esperar(80);
    assert.ok(enviado, 'publicou'); const op = enviado.find((o) => o._operacao === 'atualizar');
    assert.strictEqual(op.versaoBase, 4); assert.strictEqual(op.base.nome, 'Oficial 1'); assert.ok(op.opId);
    assert.ok(JSON.parse(storage.getItem('equipecas_alteracoes_pendentes_v1'))[U1], 'pendência mantida após conflito');
    assert.strictEqual(A.ev('_conflitosAbertos').length, 1);
    // resolver conscientemente
    A.ev('resolverConflitoUI(0, "manter_minha")');
    assert.strictEqual(JSON.parse(storage.getItem('equipecas_alteracoes_pendentes_v1'))[U1].versaoBase, 5);
  });

  await t('A9 onclick inline com IDs UUID não quebra (idLit)', () => {
    assert.strictEqual(A.ev('idLit(5)'), '5'); assert.strictEqual(A.ev('idLit("abc-DEF_123")'), "'abc-DEF_123'"); assert.strictEqual(A.ev('idLit("x\');alert(1);//")'), "'xalert1'");
  });

  await t('A10 FLUXO REAL DA SENHA (sem substituir exigirSenhaAdmin): digitar senha + Entrar → publica com a senha digitada', async () => {
    const st = new FakeStorage(); const U = 'uuid-oficial-0000000077';
    st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 3, proximoIdRota: 1, rotas: [], oficinas: [{ id: 1, nome: 'Só aqui', origem: 'local', endereco: 'R', cidade: 'C' }] }));
    const B = criarAmbiente(st, { lista: [] }); await esperar();
    let recebido = null;
    B.ctx.FirebaseService.publicarOficinas = async (ops) => { recebido = { ops }; return { ok: true, adicionadas: 1, atualizadas: 0, duplicatas: 0, conflitos: 0, ignoradas: 0, erros: 0, detalheAdicionadas: [{ id: U, localId: 1, opId: ops[0].opId, versao: 1 }], detalheAtualizadas: [], detalheDuplicatas: [], detalheConflitos: [] }; };
    B.ev('publicarSelecionadasNoFirebase()');                        // confirm() = true no ambiente de teste
    assert.ok(!B.el('modalSenha').classList.contains('oculto'), 'cartão da senha foi aberto');
    B.el('inputSenhaAdmin').value = '1234'; B.ev('validarSenhaAdmin()'); await esperar(40);
    assert.ok(!recebido, 'senha operacional ERRADA não executa nada'); assert.ok(!B.el('modalSenha').classList.contains('oculto'), 'cartão continua aberto');
    B.el('inputSenhaAdmin').value = '3003'; B.ev('validarSenhaAdmin()'); await esperar(80);
    assert.ok(recebido, 'a publicação foi executada após a senha 3003'); assert.strictEqual(recebido.ops[0]._operacao, 'criar'); assert.strictEqual(recebido.ops[0].oficialId, B.ev('oficinas')[0].idUnico, 'ID oficial = idUnico');
    assert.strictEqual(B.ev('oficinas')[0].uuid, U);                   // oficina passou a ser oficial
    assert.ok(B.el('modalSenha').classList.contains('oculto'));
  });

  await t('A11 senha vazia não executa nada e Cancelar descarta a ação', async () => {
    const st = new FakeStorage();
    st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 3, proximoIdRota: 1, rotas: [], oficinas: [{ id: 1, nome: 'X', origem: 'local' }] }));
    const B = criarAmbiente(st, { lista: [] }); await esperar(); let chamou = 0;
    B.ctx.FirebaseService.publicarOficinas = async () => { chamou++; return {}; };
    B.ev('publicarSelecionadasNoFirebase()'); B.el('inputSenhaAdmin').value = '   '; B.ev('validarSenhaAdmin()'); await esperar(30);
    B.ev('fecharModalSenha()'); B.el('inputSenhaAdmin').value = '3003'; B.ev('validarSenhaAdmin()'); await esperar(30);
    assert.strictEqual(chamou, 0);
  });

  await t('A12 publicação que FALHA mostra aviso persistente com código+dica, preserva tudo e registra a última tentativa', async () => {
    const st = new FakeStorage();
    st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 3, proximoIdRota: 1, rotas: [], oficinas: [{ id: 1, nome: 'Só aqui', origem: 'local' }] }));
    const B = criarAmbiente(st, { lista: [] }); await esperar(); const avisos = []; B.ctx.alert = (m) => avisos.push(String(m));
    for (const [codigo, trecho] of [['permission-denied', 'RECUSOU'], ['unavailable', 'Sem conexão'], ['resource-exhausted', 'cota gratuita']]) {
      B.ctx.FirebaseService.publicarOficinas = async () => { const e = new Error('falhou'); e.code = codigo; throw e; };
      B.ev('publicarSelecionadasNoFirebase()'); B.el('inputSenhaAdmin').value = '3003'; B.ev('validarSenhaAdmin()'); await esperar(60);
      const a = avisos[avisos.length - 1]; assert.ok(a.includes('NÃO foi concluída') && a.includes(trecho), codigo + ' → ' + a);
      if (codigo === 'permission-denied') assert.ok(a.includes('UID: u') && a.includes('admin@teste.com'), 'mostra a conta/UID logada: ' + a);
    }
    assert.strictEqual(B.ev('oficinas').length, 1); assert.ok(JSON.parse(st.getItem('equipecas_ultima_publicacao_v1')).texto.startsWith('FALHOU'));
  });

  await t('A13 publicação OK mostra RESUMO (adicionadas/ignoradas/erros) e relê o servidor (prova de gravação)', async () => {
    const st = new FakeStorage(); const nuv = { lista: [] };
    st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 3, proximoIdRota: 1, rotas: [], oficinas: [{ id: 1, nome: 'Só aqui', origem: 'local' }, { id: 2, nome: 'Outra', origem: 'local' }] }));
    const B = criarAmbiente(st, nuv); await esperar(); const avisos = []; B.ctx.alert = (m) => avisos.push(String(m));
    B.ctx.FirebaseService.publicarOficinas = async (ops) => { const novas = ops.slice(0, 1); novas.forEach((o) => nuv.lista.push({ id: o.localId, uuid: o.oficialId, nome: o.nome, versao: 1 }));
      return { ok: true, adicionadas: 1, atualizadas: 0, duplicatas: 1, ignoradas: 1, conflitos: 0, erros: 0, detalheAdicionadas: novas.map((o) => ({ id: o.oficialId, localId: o.localId, opId: o.opId, versao: 1 })), detalheAtualizadas: [], detalheDuplicatas: [{ tipo: 'conteudo_similar' }], detalheConflitos: [], detalheErros: [] }; };
    B.ev('publicarSelecionadasNoFirebase()'); B.el('inputSenhaAdmin').value = '3003'; B.ev('validarSenhaAdmin()'); await esperar(80);
    const a = avisos[avisos.length - 1];
    assert.ok(a.includes('Adicionadas: 1') && a.includes('Ignoradas') && a.includes(': 1') && a.includes('Erros: 0') && a.includes('agora tem 1 oficina'), a);
    assert.strictEqual(B.ev('oficinas').filter((o) => o.uuid).length, 1);
  });

  await t('A14 login do administrador cancelado: nada é publicado e nada se perde', async () => {
    const st = new FakeStorage();
    st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 2, proximoIdRota: 1, rotas: [], oficinas: [{ id: 1, nome: 'X', origem: 'local' }] }));
    const B = criarAmbiente(st, { lista: [], adminLogado: false }); await esperar(); let chamou = 0;
    B.ctx.FirebaseService.publicarOficinas = async () => { chamou++; return {}; };
    B.ev('publicarSelecionadasNoFirebase()'); B.el('inputSenhaAdmin').value = '3003'; B.ev('validarSenhaAdmin()'); await esperar(40);
    assert.ok(!B.el('modalLoginAdmin').classList.contains('oculto'), 'pede o login do administrador');
    B.ev('fecharLoginAdmin()'); await esperar(40);
    assert.strictEqual(chamou, 0); assert.strictEqual(B.ev('oficinas').length, 1);
  });

  finalizar();
  setTimeout(() => process.exit(process.exitCode || 0), 50);
})();
