/**
 * Testes da arquitetura SPARK (sem Cloud Functions): login do admin, fila de pendentes, aprovação,
 * publicação por mesclagem e segurança. Executa firebase-service.js, servico-admin.js e core.js REAIS
 * contra um Firestore FALSO que aplica uma SIMULAÇÃO das regras lida do regras.txt.
 * ⚠ Simulação ≠ Firebase real: o teste com o Emulator/regras publicadas depende do proprietário.
 */
'use strict';
const fs = require('fs'); const vm = require('vm');
const { assert, criarSuite, FakeFirestore, FieldValue, FakeStorage, regrasSimuladas } = require('./test-helpers');
const Core = require('./core.js');
const { criarAmbiente, esperar } = require('./testes-app-integracao');

const REGRAS = fs.readFileSync(require.resolve('./regras.txt'), 'utf8');
const UID_ADMIN = 'uid-do-admin-123';
const N = (o) => Core.normalizarOficina(o);

/** Ambiente: firebase-service REAL + servico-admin REAL sobre FakeFirestore com regras simuladas. */
function ambiente() {
  const db = new FakeFirestore({ regras: regrasSimuladas(REGRAS, UID_ADMIN), auth: null });
  Object.assign(db, { settings() {}, enablePersistence: () => Promise.resolve() });
  const usuarios = { 'admin@teste.com': { senha: 'Segura#123', uid: UID_ADMIN }, 'outro@teste.com': { senha: 'Outra#123', uid: 'uid-intruso' } };
  const auth = { currentUser: null,
    onAuthStateChanged(cb) { setTimeout(cb, 0); return () => {}; },
    async signInWithEmailAndPassword(e, s) { const u = usuarios[e]; if (!u || u.senha !== s) { const er = new Error('x'); er.code = 'auth/invalid-credential'; throw er; } auth.currentUser = { uid: u.uid, email: e, isAnonymous: false }; db.setAuth({ uid: u.uid }); },
    async signOut() { auth.currentUser = null; db.setAuth(null); } };
  const c = { console, navigator: { onLine: true }, setTimeout, clearTimeout }; c.window = c; vm.createContext(c);
  c.FIREBASE_CONFIG = { apiKey: 'AIzaX', projectId: 'p' };
  c.firebase = { initializeApp: () => ({}), firestore: Object.assign(() => db, { FieldValue }), auth: () => auth };
  ['servico-admin.js', 'firebase-service.js'].forEach((f) => vm.runInContext(fs.readFileSync(require.resolve('./' + f), 'utf8'), c));
  return { db, auth, FS: c.FirebaseService, login: (e, s) => c.FirebaseService.loginAdmin(e, s) };
}
const pend = (nome, extra) => Object.assign(Core.montarPendenteEnvio(N(Object.assign({ id: 1, nome, endereco: 'Rua X', cidade: 'Curitiba', lat: -25.4, lng: -49.2, origem: 'local', idUnico: Core.gerarId() }, extra || {})), { dispositivo: 'dev-1' }));

(async () => {
  const { t, finalizar } = criarSuite('SPARK: login admin, fila de pendentes, regras (simuladas), sem Functions');

  await t('S1 leitura das oficinas oficiais SEM login (qualquer aparelho)', async () => {
    const { db, FS } = ambiente(); db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial', versao: 1 });
    const lista = await FS.carregarOficinasOficiais(); assert.strictEqual(lista.length, 1); assert.strictEqual(FS.ehAdminLogado(), false);
    assert.strictEqual(JSON.stringify(await FS.carregarExcluidas()), '[]');
  });

  await t('S2/S3 sincronização traz oficinas novas ao armazenamento local, sem duplicar em sincronizações repetidas', async () => {
    const { db, FS } = ambiente(); db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial 1', endereco: 'R1', versao: 1 }); db.semear('of2aaaaaaaaaaaaaaaa', { nome: 'Oficial 2', endereco: 'R2', versao: 1 });
    let est = { oficinas: [N({ id: 1, nome: 'Minha local', origem: 'local' })], rotas: [], proximoIdOficina: 2, proximoIdRota: 1 };
    for (let i = 0; i < 3; i++) { const cat = await FS.carregarCatalogo(); est = Core.aplicarCatalogoOficial(est, cat.oficinas, { excluidasOficialmente: cat.excluidas }).estado; }
    assert.strictEqual(est.oficinas.length, 3); assert.ok(est.oficinas.some((o) => o.nome === 'Minha local'));
    db.semear('of3aaaaaaaaaaaaaaaa', { nome: 'Oficial 3', versao: 1 });                                   // nova no Firebase
    const cat = await FS.carregarCatalogo(); est = Core.aplicarCatalogoOficial(est, cat.oficinas, {}).estado; assert.strictEqual(est.oficinas.length, 4);
    // atualização de uma já existente (mesma identificação única) é aplicada sem duplicar
    db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial 1 (atualizada)', endereco: 'R1', versao: 2 });
    est = Core.aplicarCatalogoOficial(est, (await FS.carregarCatalogo()).oficinas, {}).estado;
    assert.strictEqual(est.oficinas.length, 4); assert.strictEqual(est.oficinas.find((o) => o.uuid === 'of1aaaaaaaaaaaaaaaa').nome, 'Oficial 1 (atualizada)');
  });

  await t('S4/S5 oficina local → payload da fila é ACEITO pelas regras (sem login); reenviar é recusado = "já enviada"; sem foto', async () => {
    const { db, FS } = ambiente(); const p = pend('Nova Oficina');
    assert.ok(!('fotoDataUrl' in p)); assert.strictEqual(p.status, 'aguardando');
    assert.strictEqual((await FS.enviarPendente(p)).estado, 'enviada');
    const doc = db.docs.get('oficinas_pendentes/' + p.idUnico); assert.strictEqual(doc.nome, 'Nova Oficina'); assert.strictEqual(doc.lat, -25.4); assert.strictEqual(doc.enviadoEm, 'TS'); assert.strictEqual(doc.dispositivo, 'dev-1');
    assert.strictEqual((await FS.enviarPendente(p)).estado, 'ja_existente');
    assert.strictEqual(db.docs.size, 1);
  });

  await t('S5b regras recusam envios malformados/abusivos à fila (campo extra, status forjado, nome vazio, ID≠idUnico, nome gigante)', async () => {
    const { FS } = ambiente(); const ok = pend('Valida');
    for (const mut of [(p) => { p.admin = true; }, (p) => { p.status = 'aprovada'; }, (p) => { p.nome = ''; }, (p) => { p.nome = 'x'.repeat(201); }, (p) => { p.lat = 999; }, (p) => { p.idUnico = 'curto'; }]) {
      const p = Object.assign({}, ok, { idUnico: Core.gerarId() }); mut(p);
      const r = await FS.enviarPendente(p); assert.strictEqual(r.estado, 'ja_existente', 'recusada (permission-denied) → ' + JSON.stringify(p).slice(0, 60));
    }
    assert.strictEqual((await FS.enviarPendente(Object.assign({}, ok, { idUnico: Core.gerarId() }))).estado, 'enviada');
  });

  await t('S6 admin (login Firebase) vê a pendência na fila; visitante e conta errada NÃO leem', async () => {
    const { db, FS, login } = ambiente(); const p = pend('Para verificar'); await FS.enviarPendente(p);
    await assert.rejects(() => FS.listarPendentes(), (e) => e.code === 'permission-denied');            // visitante
    await login('outro@teste.com', 'Outra#123'); await assert.rejects(() => FS.listarPendentes(), (e) => e.code === 'permission-denied'); await FS.logoutAdmin();
    await assert.rejects(() => login('admin@teste.com', 'errada'), (e) => e.code === 'auth/invalid-credential');
    await login('admin@teste.com', 'Segura#123'); assert.ok(FS.ehAdminLogado());
    const lista = await FS.listarPendentes(); assert.strictEqual(lista.length, 1); assert.strictEqual(lista[0].nome, 'Para verificar'); assert.strictEqual(lista[0].id, p.idUnico);
  });

  await t('S8 aprovação INDIVIDUAL: adiciona ao catálogo oficial (ID = idUnico) e só então tira da fila; segunda aprovação é ignorada', async () => {
    const { db, FS, login } = ambiente(); const a = pend('A'), b = pend('B', { endereco: 'Outra rua' }); await FS.enviarPendente(a); await FS.enviarPendente(b);
    await login('admin@teste.com', 'Segura#123');
    const r = await FS.aprovarPendente(a.idUnico); assert.strictEqual(r.resultado, 'adicionada');
    const of = db.docs.get('oficinas_oficiais/' + a.idUnico); assert.ok(of && of.nome === 'A' && of.versao === 1 && of.lat === -25.4);
    assert.ok(!db.docs.has('oficinas_oficiais/' + b.idUnico), 'B não foi aprovada junto (sem aprovação em massa)');
    assert.strictEqual(db.docs.get('oficinas_pendentes/' + a.idUnico).status, 'aprovada');
    assert.strictEqual(JSON.stringify((await FS.listarPendentes()).map((x) => x.nome)), '["B"]');
    assert.strictEqual((await FS.aprovarPendente(a.idUnico)).resultado, 'ja_processada');
  });

  await t('S8b já existe no banco oficial: não duplica, informa e tira da fila; parecida: não adiciona nem some sozinha', async () => {
    const { db, FS, login } = ambiente(); await login('admin@teste.com', 'Segura#123');
    const p = pend('Igual'); await FS.enviarPendente(p); db.semear(p.idUnico, { nome: 'Igual', endereco: 'Rua X', versao: 1 });          // mesmo ID já no oficial
    let r = await FS.aprovarPendente(p.idUnico); assert.strictEqual(r.resultado, 'ja_cadastrada'); assert.strictEqual(db.docs.get('oficinas_pendentes/' + p.idUnico).status, 'ja_cadastrada');
    const q = pend('Parecida'); await FS.enviarPendente(q); db.semear('ofzzzzzzzzzzzzzzzz', { nome: 'Parecida', endereco: 'Rua X', cidade: 'Curitiba', versao: 1 });  // outra oficina, mesmo conteúdo
    r = await FS.aprovarPendente(q.idUnico); assert.strictEqual(r.resultado, 'similar');
    assert.ok(!db.docs.has('oficinas_oficiais/' + q.idUnico)); assert.strictEqual(db.docs.get('oficinas_pendentes/' + q.idUnico).status, 'aguardando', 'continua na fila');
    assert.strictEqual((await FS.aprovarPendente(q.idUnico, { marcarSimilarComoCadastrada: true })).resultado, 'ja_cadastrada');
    const d = pend('Lixo'); await FS.enviarPendente(d); await FS.descartarPendente(d.idUnico); assert.strictEqual(db.docs.get('oficinas_pendentes/' + d.idUnico).status, 'descartada');
  });

  await t('S8c FALHA na publicação NÃO tira a oficina da fila (erro de rede / permissão / excluída oficialmente)', async () => {
    const { db, FS, login } = ambiente(); await login('admin@teste.com', 'Segura#123');
    const p = pend('Resiste'); await FS.enviarPendente(p);
    const orig = db.runTransaction.bind(db);
    db.runTransaction = async () => { const e = new Error('rede caiu'); e.code = 'unavailable'; throw e; };
    let r = await FS.aprovarPendente(p.idUnico); assert.strictEqual(r.resultado, 'erro'); assert.strictEqual(db.docs.get('oficinas_pendentes/' + p.idUnico).status, 'aguardando');
    db.runTransaction = orig;
    db.semear('x', {}); db._set('oficinas_excluidas/' + p.idUnico, { nome: 'Resiste' });                          // lápide
    r = await FS.aprovarPendente(p.idUnico); assert.strictEqual(r.resultado, 'conflito'); assert.strictEqual(db.docs.get('oficinas_pendentes/' + p.idUnico).status, 'aguardando');
    db.docs.delete('oficinas_excluidas/' + p.idUnico);
    await FS.logoutAdmin(); await assert.rejects(() => FS.aprovarPendente(p.idUnico), (e) => e.code === 'permission-denied');
  });

  await t('S9/S10 admin publica 400 oficinas novas; republicar IGNORA as que já existem (sem duplicar, sem sobrescrever) e informa resumo', async () => {
    const { db, FS, login } = ambiente(); await login('admin@teste.com', 'Segura#123');
    const locais = Core.garantirIdsUnicos(Array.from({ length: 400 }, (_, i) => N({ id: i + 1, nome: 'Oficina ' + (i + 1), endereco: 'Rua ' + (i + 1), cidade: 'Curitiba', origem: 'local' }))).oficinas;
    let prog = 0; const r1 = await FS.publicarOficinas(Core.prepararPublicacao(locais, {}).ops, { onProgress: () => { prog++; } });
    assert.strictEqual(r1.adicionadas, 400); assert.strictEqual(r1.ignoradas, 0); assert.strictEqual(r1.erros, 0); assert.strictEqual(prog, 400);
    assert.strictEqual(Array.from(db.docs.keys()).filter((k) => k.startsWith('oficinas_oficiais/')).length, 400);
    db._set('oficinas_oficiais/' + locais[0].idUnico, { nome: 'EDITADA NO FIREBASE' }, { merge: true });
    const r2 = await FS.publicarOficinas(Core.prepararPublicacao(locais.concat([N({ id: 401, nome: 'Nova 401', endereco: 'Av 401', origem: 'local', idUnico: Core.gerarId() })]), {}).ops);
    assert.strictEqual(r2.adicionadas, 1); assert.strictEqual(r2.ignoradas, 400); assert.strictEqual(r2.erros, 0);
    assert.strictEqual(Array.from(db.docs.keys()).filter((k) => k.startsWith('oficinas_oficiais/')).length, 401);
    assert.strictEqual(db.docs.get('oficinas_oficiais/' + locais[0].idUnico).nome, 'EDITADA NO FIREBASE', 'não sobrescreveu');
  });

  await t('S11 alterações NÃO autorizadas no banco oficial são impedidas (visitante, conta errada, sem login)', async () => {
    const { db, FS, login } = ambiente(); db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial', versao: 1 });
    const antes = JSON.stringify(Array.from(db.docs.entries()));
    const ops = Core.prepararPublicacao(Core.garantirIdsUnicos([N({ id: 1, nome: 'Invasora', endereco: 'x', origem: 'local' })]).oficinas, {}).ops;
    for (const quem of ['visitante', 'conta_errada']) {
      if (quem === 'conta_errada') await login('outro@teste.com', 'Outra#123');
      const r = await FS.publicarOficinas(ops); assert.ok(r.permissaoNegada && r.erros >= 1 && r.adicionadas === 0, quem);
      await assert.rejects(() => FS.excluirOficinaOficial('of1aaaaaaaaaaaaaaaa'), (e) => e.code === 'permission-denied');
      await assert.rejects(() => db.collection('oficinas_oficiais').doc('of1aaaaaaaaaaaaaaaa').set({ nome: 'hack' }), (e) => e.code === 'permission-denied');
      await assert.rejects(() => db.collection('oficinas_oficiais').doc('of1aaaaaaaaaaaaaaaa').delete(), (e) => e.code === 'permission-denied');
      await assert.rejects(() => db.collection('oficinas_excluidas').doc('qualquer').set({ x: 1 }), (e) => e.code === 'permission-denied');
      await assert.rejects(() => db.collection('outra_colecao').doc('a').get(), (e) => e.code === 'permission-denied');
      await assert.rejects(() => db.collection('oficinas_pendentes').doc('x'.repeat(20)).update({ status: 'aprovada' }), (e) => e.code === 'permission-denied');
    }
    assert.strictEqual(JSON.stringify(Array.from(db.docs.entries())), antes, 'banco intacto');
  });

  await t('S11b exclusão OFICIAL pelo admin grava lápide: aparelhos removem a cópia (com snapshot) e ninguém recria', async () => {
    const { db, FS, login } = ambiente(); await login('admin@teste.com', 'Segura#123'); db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial', versao: 1 }); db.semear('of2aaaaaaaaaaaaaaaa', { nome: 'Outra', versao: 1 });
    let est = Core.aplicarCatalogoOficial({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, (await FS.carregarCatalogo()).oficinas, {}).estado;
    est.rotas = [{ id: 1, nome: 'R', oficinaIds: [est.oficinas.find((o) => o.nome === 'Oficial').id], paradasSnapshot: [], enderecosExtras: [] }];
    await FS.excluirOficinaOficial('of1aaaaaaaaaaaaaaaa'); await FS.logoutAdmin();
    const cat = await FS.carregarCatalogo(); assert.strictEqual(JSON.stringify(cat.excluidas), '["of1aaaaaaaaaaaaaaaa"]');                 // público
    est = Core.aplicarCatalogoOficial(est, cat.oficinas, { excluidasOficialmente: cat.excluidas }).estado;
    assert.strictEqual(est.oficinas.length, 1); assert.strictEqual(est.rotas[0].paradasSnapshot[0].nome, 'Oficial'); assert.ok(Core.verificarIntegridade(est).ok);
    await login('admin@teste.com', 'Segura#123');
    const r = await FS.publicarOficinas([{ _operacao: 'criar', oficialId: 'of1aaaaaaaaaaaaaaaa', opId: 'z', nome: 'Oficial' }]);
    assert.strictEqual(r.conflitos, 1); assert.strictEqual(db.docs.has('oficinas_oficiais/of1aaaaaaaaaaaaaaaa'), false);
  });

  await t('S13 oficina aprovada/publicada é ADOTADA pelo aparelho de origem (mesmo idUnico): sem duplicar, mesmo ID local, rotas intactas', async () => {
    const { FS, login, db } = ambiente(); await login('admin@teste.com', 'Segura#123');
    const loc = Core.garantirIdsUnicos([N({ id: 7, nome: 'Minha nova', endereco: 'Rua M', origem: 'local' })]).oficinas;
    let est = { oficinas: loc, rotas: [{ id: 1, nome: 'R', oficinaIds: [7], paradasSnapshot: [], enderecosExtras: [] }], proximoIdOficina: 8, proximoIdRota: 2 };
    await FS.enviarPendente(Core.montarPendenteEnvio(loc[0], {})); await FS.aprovarPendente(loc[0].idUnico);
    est = Core.aplicarCatalogoOficial(est, (await FS.carregarCatalogo()).oficinas, {}).estado;
    assert.strictEqual(est.oficinas.length, 1); const o = est.oficinas[0]; assert.strictEqual(o.id, 7); assert.strictEqual(o.uuid, loc[0].idUnico); assert.strictEqual(o.origem, 'oficial');
    assert.strictEqual(JSON.stringify(est.rotas[0].oficinaIds), '[7]'); assert.ok(Core.verificarIntegridade(est).ok);
  });

  await t('S14 app.js REAL: salvar oficina nova → vai à fila SEM senha/login; não reenvia; offline tenta de novo; admin logado não envia; antigas/importadas não vão', async () => {
    const st = new FakeStorage(); st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 3, proximoIdRota: 1, rotas: [], oficinas: [{ id: 1, nome: 'Antiga', origem: 'local' }, { id: 2, nome: 'Importada', origem: 'local' }] }));
    const B = criarAmbiente(st, { lista: [], adminLogado: false }); await esperar();
    assert.strictEqual(B.chamadas.pendentes.length, 0, 'antigas não são enviadas');
    B.ev('oficinaFormAtualId = null'); B.el('ofNome').value = 'Cadastrada agora'; B.el('ofEndereco').value = 'Rua N'; B.el('ofCidade').value = 'Curitiba'; B.ev('salvarOficina()'); await esperar(60);
    assert.strictEqual(B.chamadas.pendentes.length, 1); const p = B.chamadas.pendentes[0]; assert.strictEqual(p.nome, 'Cadastrada agora'); assert.ok(p.idUnico && p.status === 'aguardando' && !('fotoDataUrl' in p));
    const of = B.ev('oficinas').find((o) => o.nome === 'Cadastrada agora'); assert.strictEqual(of.origem, 'local'); assert.strictEqual(of.aguardaEnvioVerificacao, false); assert.ok(of.enviadaVerificacaoEm);
    await B.ev('enviarFilaVerificacao()'); assert.strictEqual(B.chamadas.pendentes.length, 1, 'não reenvia');
    // offline: timeout → continua aguardando, sem gastar tentativas
    B.ctx.FirebaseService.enviarPendente = async () => ({ estado: 'timeout' });
    B.el('ofNome').value = 'Offline 1'; B.ev('oficinaFormAtualId = null'); B.ev('salvarOficina()'); await esperar(60);
    let o2 = B.ev('oficinas').find((o) => o.nome === 'Offline 1'); assert.strictEqual(o2.aguardaEnvioVerificacao, true); assert.ok(!o2.tentativasVerificacao);
    B.ctx.FirebaseService.enviarPendente = async (q) => { B.chamadas.pendentes.push(q); return { estado: 'enviada' }; };
    await B.ev('enviarFilaVerificacao()'); assert.strictEqual(B.ev('oficinas').find((o) => o.nome === 'Offline 1').aguardaEnvioVerificacao, false);
    // admin logado publica direto: não envia à fila
    B.ctx.FirebaseService.ehAdminLogado = () => true; const n = B.chamadas.pendentes.length;
    B.el('ofNome').value = 'Do admin'; B.ev('oficinaFormAtualId = null'); B.ev('salvarOficina()'); await esperar(60); assert.strictEqual(B.chamadas.pendentes.length, n);
    assert.strictEqual(B.chamadas.publicar, 0, 'nunca publica no catálogo oficial sozinho');
  });

  await t('S15 app.js REAL: tela de verificação lista a pendência, abre o MAPA existente e aprova individualmente', async () => {
    const st = new FakeStorage(); st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 1, proximoIdRota: 1, rotas: [], oficinas: [] }));
    const B = criarAmbiente(st, { lista: [] }); await esperar();
    const itens = [{ id: 'p1' + 'x'.repeat(20), nome: 'Pendente Um', lat: -25.43, lng: -49.27, endereco: 'Rua A', status: 'aguardando' }, { id: 'p2' + 'x'.repeat(20), nome: 'Pendente Dois', status: 'aguardando' }];
    B.ctx.FirebaseService.listarPendentes = async () => itens.slice();
    const aprovadas = []; B.ctx.FirebaseService.aprovarPendente = async (id) => { aprovadas.push(id); return { resultado: 'adicionada', id }; };
    B.ev('abrirPendentesVerificacao()'); assert.ok(!B.el('modalSenha').classList.contains('oculto'), 'pede a senha 3003 antes'); B.el('inputSenhaAdmin').value = '3003'; B.ev('validarSenhaAdmin()'); await esperar(60);
    assert.ok(!B.el('modalPendentes').classList.contains('oculto')); assert.strictEqual(B.ev('_pendentesVerificacao').length, 2); assert.ok(/2 aguardando/.test(B.el('contadorPendentes').textContent));
    let aberto = null; B.ctx.open = (u) => { aberto = u; }; B.ev('verPendenteNoMapa(0)'); assert.ok(/-25\.43/.test(aberto) && /-49\.27/.test(aberto), aberto);
    B.ev('verPendenteNoMapa(1)');                                         // sem localização → aviso, não abre nada
    B.ev('aprovarPendenteUI(0)'); await esperar(60);
    assert.strictEqual(JSON.stringify(aprovadas), JSON.stringify([itens[0].id])); assert.strictEqual(B.ev('_pendentesVerificacao').length, 1); assert.strictEqual(B.ev('_pendentesVerificacao')[0].nome, 'Pendente Dois');
  });

  await t('S16 SEM Cloud Functions / Blaze: nenhum código, HTML, config ou arquivo depende delas', () => {
    const dir = __dirname; const arquivos = fs.readdirSync(dir).filter((f) => /\.(js|html|json|txt)$/.test(f) && !/^(testes-|test-helpers|executar-testes)/.test(f));
    const proibidos = [/httpsCallable/, /firebase-functions/, /functions-compat/, /defineSecret/, /secrets:set/, /\.functions\(/, /firebase\.functions/];
    arquivos.forEach((f) => { const txt = fs.readFileSync(dir + '/' + f, 'utf8'); proibidos.forEach((re) => assert.ok(!re.test(txt), f + ' contém ' + re)); });
    ['cloud-functions.js', 'cloud-functions-core.js', 'functions-package.json'].forEach((f) => assert.ok(!fs.existsSync(dir + '/' + f), f + ' ainda existe'));
    assert.ok(!('functions' in JSON.parse(fs.readFileSync(dir + '/firebase.json', 'utf8'))));
    assert.ok(/firebase-auth-compat/.test(fs.readFileSync(dir + '/index.html', 'utf8')));
  });

  await t('S17 regras.txt (análise estática): nunca "if true" em escrita, UID placeholder = falha segura, negação padrão, fila só-criação', () => {
    const linhas = REGRAS.split('\n').filter((l) => /allow/.test(l) && !/^\s*\/\//.test(l));
    linhas.forEach((l) => { if (/(write|create|update|delete)/.test(l) && !/read, write: if false/.test(l)) assert.ok(!/if true/.test(l), 'escrita aberta: ' + l); });
    assert.ok(/match \/\{document=\*\*\}[\s\S]*allow read, write: if false/.test(REGRAS));
    assert.ok(/COLE_AQUI_O_UID_DO_ADMINISTRADOR/.test(REGRAS), 'placeholder presente (ninguém é admin até o dono configurar)');
    const rg = regrasSimuladas(REGRAS, undefined);
    assert.strictEqual(rg('create', 'oficinas_oficiais', 'a'.repeat(20), { nome: 'x' }, { auth: { uid: 'COLE_AQUI_O_UID_DO_ADMINISTRADOR' }, existe: () => false }), false, 'placeholder não vira admin');
    const pend = /match \/oficinas_pendentes[\s\S]*?\n    }/.exec(REGRAS)[0]; assert.ok(/allow create: if pendenteValida/.test(pend) && /allow get, list, update, delete: if isAdmin\(\)/.test(pend));
    assert.ok(!/allow (read|get|list)[^\n]*if true/.test(pend), 'fila não é lida por qualquer um');
  });

  finalizar(); setTimeout(() => process.exit(process.exitCode || 0), 50);
})();
