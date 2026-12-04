/**
 * Testes da arquitetura SPARK SEM LOGIN (só senha 3003): fila de pendentes, aprovação, publicação por
 * mesclagem e as proteções que as regras ainda oferecem. Executa firebase-service.js, servico-admin.js
 * e core.js REAIS contra um Firestore FALSO que aplica uma SIMULAÇÃO das regras (regras.txt).
 * ⚠ Simulação ≠ Firebase real: o teste com o Emulator/regras publicadas depende do proprietário.
 */
'use strict';
const fs = require('fs'); const vm = require('vm');
const { assert, criarSuite, FakeFirestore, FieldValue, FakeStorage, regrasSimuladas } = require('./test-helpers');
const Core = require('./core.js');
const { criarAmbiente, esperar } = require('./testes-app-integracao');

const REGRAS = fs.readFileSync(require.resolve('./regras.txt'), 'utf8');
const N = (o) => Core.normalizarOficina(o);

/** Ambiente: firebase-service REAL + servico-admin REAL sobre FakeFirestore com regras simuladas (sem login). */
function ambiente() {
  const db = new FakeFirestore({ regras: regrasSimuladas(REGRAS) });
  Object.assign(db, { settings() {}, enablePersistence: () => Promise.resolve() });
  const c = { console, navigator: { onLine: true }, setTimeout, clearTimeout }; c.window = c; vm.createContext(c);
  c.FIREBASE_CONFIG = { apiKey: 'AIzaX', projectId: 'p' };
  c.firebase = { initializeApp: () => ({}), firestore: Object.assign(() => db, { FieldValue }) };
  ['servico-admin.js', 'firebase-service.js'].forEach((f) => vm.runInContext(fs.readFileSync(require.resolve('./' + f), 'utf8'), c));
  return { db, FS: c.FirebaseService };
}
const pend = (nome, extra) => Object.assign(Core.montarPendenteEnvio(N(Object.assign({ id: 1, nome, endereco: 'Rua X', cidade: 'Curitiba', lat: -25.4, lng: -49.2, origem: 'local', idUnico: Core.gerarId() }, extra || {})), { dispositivo: 'dev-1' }));
const negado = (e) => e && e.code === 'permission-denied';
const oficiais = (db) => Array.from(db.docs.keys()).filter((k) => k.startsWith('oficinas_oficiais/')).length;

(async () => {
  const { t, finalizar } = criarSuite('SPARK SEM LOGIN: fila de pendentes, publicação, regras (simuladas), sem Functions');

  await t('S1 leitura das oficinas oficiais em qualquer aparelho (sem login, sem senha)', async () => {
    const { db, FS } = ambiente(); db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial', versao: 1 });
    assert.strictEqual((await FS.carregarOficinasOficiais()).length, 1); assert.strictEqual(JSON.stringify(await FS.carregarExcluidas()), '[]');
  });

  await t('S2/S3 sincronização traz oficinas novas ao armazenamento local, sem duplicar em sincronizações repetidas', async () => {
    const { db, FS } = ambiente(); db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial 1', endereco: 'R1', versao: 1 }); db.semear('of2aaaaaaaaaaaaaaaa', { nome: 'Oficial 2', endereco: 'R2', versao: 1 });
    let est = { oficinas: [N({ id: 1, nome: 'Minha local', origem: 'local' })], rotas: [], proximoIdOficina: 2, proximoIdRota: 1 };
    for (let i = 0; i < 3; i++) { const cat = await FS.carregarCatalogo(); est = Core.aplicarCatalogoOficial(est, cat.oficinas, { excluidasOficialmente: cat.excluidas }).estado; }
    assert.strictEqual(est.oficinas.length, 3); assert.ok(est.oficinas.some((o) => o.nome === 'Minha local'));
    db.semear('of3aaaaaaaaaaaaaaaa', { nome: 'Oficial 3', versao: 1 });
    est = Core.aplicarCatalogoOficial(est, (await FS.carregarCatalogo()).oficinas, {}).estado; assert.strictEqual(est.oficinas.length, 4);
    db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial 1 (atualizada)', endereco: 'R1', versao: 2 });
    est = Core.aplicarCatalogoOficial(est, (await FS.carregarCatalogo()).oficinas, {}).estado;
    assert.strictEqual(est.oficinas.length, 4); assert.strictEqual(est.oficinas.find((o) => o.uuid === 'of1aaaaaaaaaaaaaaaa').nome, 'Oficial 1 (atualizada)');
  });

  await t('S4/S5 oficina local → payload da fila é ACEITO pelas regras (sem login); reenviar é recusado = "já enviada"; sem foto', async () => {
    const { db, FS } = ambiente(); const p = pend('Nova Oficina');
    assert.ok(!('fotoDataUrl' in p)); assert.strictEqual(p.status, 'aguardando');
    assert.strictEqual((await FS.enviarPendente(p)).estado, 'enviada');
    const doc = db.docs.get('oficinas_pendentes/' + p.idUnico); assert.strictEqual(doc.nome, 'Nova Oficina'); assert.strictEqual(doc.lat, -25.4); assert.strictEqual(doc.enviadoEm, 'TS'); assert.strictEqual(doc.dispositivo, 'dev-1');
    assert.strictEqual((await FS.enviarPendente(p)).estado, 'ja_existente'); assert.strictEqual(db.docs.size, 1);
  });

  await t('S5b regras recusam envios malformados à fila (campo extra, status forjado, nome vazio/gigante, lat inválida, ID≠idUnico)', async () => {
    const { FS } = ambiente(); const ok = pend('Valida');
    for (const mut of [(p) => { p.admin = true; }, (p) => { p.status = 'aprovada'; }, (p) => { p.nome = ''; }, (p) => { p.nome = 'x'.repeat(201); }, (p) => { p.lat = 999; }, (p) => { p.idUnico = 'curto'; }]) {
      const p = Object.assign({}, ok, { idUnico: Core.gerarId() }); mut(p);
      assert.strictEqual((await FS.enviarPendente(p)).estado, 'ja_existente', 'recusada → ' + JSON.stringify(p).slice(0, 60));
    }
    assert.strictEqual((await FS.enviarPendente(Object.assign({}, ok, { idUnico: Core.gerarId() }))).estado, 'enviada');
  });

  await t('S6 a fila aparece para o administrador (lista só "aguardando", com os dados completos)', async () => {
    const { FS } = ambiente(); const p = pend('Para verificar'); await FS.enviarPendente(p);
    const lista = await FS.listarPendentes(); assert.strictEqual(lista.length, 1); assert.strictEqual(lista[0].nome, 'Para verificar'); assert.strictEqual(lista[0].id, p.idUnico); assert.strictEqual(lista[0].lng, -49.2);
  });

  await t('S8 aprovação INDIVIDUAL: adiciona ao catálogo oficial (ID = idUnico) e só então tira da fila; segunda aprovação é ignorada', async () => {
    const { db, FS } = ambiente(); const a = pend('A'), b = pend('B', { endereco: 'Outra rua' }); await FS.enviarPendente(a); await FS.enviarPendente(b);
    const r = await FS.aprovarPendente(a.idUnico); assert.strictEqual(r.resultado, 'adicionada');
    const of = db.docs.get('oficinas_oficiais/' + a.idUnico); assert.ok(of && of.nome === 'A' && of.versao === 1 && of.lat === -25.4);
    assert.ok(!db.docs.has('oficinas_oficiais/' + b.idUnico), 'B não foi aprovada junto (sem aprovação em massa)');
    assert.strictEqual(db.docs.get('oficinas_pendentes/' + a.idUnico).status, 'aprovada');
    assert.strictEqual(JSON.stringify((await FS.listarPendentes()).map((x) => x.nome)), '["B"]');
    assert.strictEqual((await FS.aprovarPendente(a.idUnico)).resultado, 'ja_processada');
  });

  await t('S8b já existe no banco oficial: não duplica, informa e tira da fila; parecida: não adiciona nem some sozinha; descartar', async () => {
    const { db, FS } = ambiente();
    const p = pend('Igual'); await FS.enviarPendente(p); db.semear(p.idUnico, { nome: 'Igual', endereco: 'Rua X', versao: 1 });
    let r = await FS.aprovarPendente(p.idUnico); assert.strictEqual(r.resultado, 'ja_cadastrada'); assert.strictEqual(db.docs.get('oficinas_pendentes/' + p.idUnico).status, 'ja_cadastrada');
    const q = pend('Parecida'); await FS.enviarPendente(q); db.semear('ofzzzzzzzzzzzzzzzz', { nome: 'Parecida', endereco: 'Rua X', cidade: 'Curitiba', versao: 1 });
    r = await FS.aprovarPendente(q.idUnico); assert.strictEqual(r.resultado, 'similar');
    assert.ok(!db.docs.has('oficinas_oficiais/' + q.idUnico)); assert.strictEqual(db.docs.get('oficinas_pendentes/' + q.idUnico).status, 'aguardando', 'continua na fila');
    assert.strictEqual((await FS.aprovarPendente(q.idUnico, { marcarSimilarComoCadastrada: true })).resultado, 'ja_cadastrada');
    const d = pend('Lixo'); await FS.enviarPendente(d); await FS.descartarPendente(d.idUnico); assert.strictEqual(db.docs.get('oficinas_pendentes/' + d.idUnico).status, 'descartada');
  });

  await t('S8c FALHA na publicação NÃO tira a oficina da fila (erro de rede / excluída oficialmente)', async () => {
    const { db, FS } = ambiente(); const p = pend('Resiste'); await FS.enviarPendente(p);
    const orig = db.runTransaction.bind(db);
    db.runTransaction = async () => { const e = new Error('rede caiu'); e.code = 'unavailable'; throw e; };
    let r = await FS.aprovarPendente(p.idUnico); assert.strictEqual(r.resultado, 'erro'); assert.strictEqual(db.docs.get('oficinas_pendentes/' + p.idUnico).status, 'aguardando');
    db.runTransaction = orig; db._set('oficinas_excluidas/' + p.idUnico, { nome: 'Resiste' });
    r = await FS.aprovarPendente(p.idUnico); assert.strictEqual(r.resultado, 'conflito'); assert.strictEqual(db.docs.get('oficinas_pendentes/' + p.idUnico).status, 'aguardando');
  });

  await t('S9/S10 publica 400 oficinas novas; republicar IGNORA as que já existem (sem duplicar, sem sobrescrever) e informa o resumo', async () => {
    const { db, FS } = ambiente();
    const locais = Core.garantirIdsUnicos(Array.from({ length: 400 }, (_, i) => N({ id: i + 1, nome: 'Oficina ' + (i + 1), endereco: 'Rua ' + (i + 1), cidade: 'Curitiba', origem: 'local' }))).oficinas;
    let prog = 0; const r1 = await FS.publicarOficinas(Core.prepararPublicacao(locais, {}).ops, { onProgress: () => { prog++; } });
    assert.strictEqual(r1.adicionadas, 400); assert.strictEqual(r1.ignoradas, 0); assert.strictEqual(r1.erros, 0); assert.strictEqual(prog, 400); assert.strictEqual(oficiais(db), 400);
    db._set('oficinas_oficiais/' + locais[0].idUnico, { nome: 'EDITADA NO FIREBASE' }, { merge: true });
    const r2 = await FS.publicarOficinas(Core.prepararPublicacao(locais.concat([N({ id: 401, nome: 'Nova 401', endereco: 'Av 401', origem: 'local', idUnico: Core.gerarId() })]), {}).ops);
    assert.strictEqual(r2.adicionadas, 1); assert.strictEqual(r2.ignoradas, 400); assert.strictEqual(r2.erros, 0); assert.strictEqual(oficiais(db), 401);
    assert.strictEqual(db.docs.get('oficinas_oficiais/' + locais[0].idUnico).nome, 'EDITADA NO FIREBASE', 'não sobrescreveu');
  });

  await t('S11 proteções que as regras AINDA dão sem login: ninguém apaga, dados validados, versão obrigatória, fila só muda status, lápide só criar', async () => {
    const { db, FS } = ambiente(); db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial', versao: 1 }); const p = pend('Fila'); await FS.enviarPendente(p);
    const ref = (c, i) => db.collection(c).doc(i);
    await assert.rejects(() => ref('oficinas_oficiais', 'of1aaaaaaaaaaaaaaaa').delete(), negado);                                  // não apaga oficial
    await assert.rejects(() => ref('oficinas_pendentes', p.idUnico).delete(), negado);                                           // não apaga pendente
    await assert.rejects(() => ref('oficinas_oficiais', 'of1aaaaaaaaaaaaaaaa').set({ nome: 'hack' }), negado);                    // sem versão+1
    await assert.rejects(() => ref('oficinas_oficiais', 'of1aaaaaaaaaaaaaaaa').update({ nome: '' , versao: 2 }), negado);         // nome inválido
    await assert.rejects(() => ref('oficinas_oficiais', 'novaaaaaaaaaaaaaaaaa').set({ nome: 'x', lixo: 1 }), negado);             // campo estranho
    await assert.rejects(() => ref('oficinas_oficiais', 'novbbbbbbbbbbbbbbbbb').set({ nome: 'x', lat: 500 }), negado);            // lat inválida
    await assert.rejects(() => ref('oficinas_pendentes', p.idUnico).update({ nome: 'trocado', status: 'aprovada' }), negado);    // fila: só status
    await assert.rejects(() => ref('oficinas_pendentes', p.idUnico).update({ status: 'qualquer' }), negado);
    await assert.rejects(() => ref('oficinas_excluidas', 'zzzzzzzzzzzzzzzzzzzz').set({ excluidaEm: 'agora', lixo: 1 }), negado);
    await assert.rejects(() => ref('qualquer_outra', 'a').get(), negado);
    await ref('oficinas_oficiais', 'of1aaaaaaaaaaaaaaaa').update({ nome: 'Atualizada', versao: 2 });                              // permitido: versão +1
    assert.strictEqual(db.docs.get('oficinas_oficiais/of1aaaaaaaaaaaaaaaa').nome, 'Atualizada');
    assert.strictEqual(db.docs.get('oficinas_pendentes/' + p.idUnico).nome, 'Fila');
  });

  await t('S11b exclusão OFICIAL = lápide (nada é apagado): aparelhos removem a cópia com snapshot, o catálogo some para todos e ninguém recria/edita', async () => {
    const { db, FS } = ambiente(); db.semear('of1aaaaaaaaaaaaaaaa', { nome: 'Oficial', versao: 1 }); db.semear('of2aaaaaaaaaaaaaaaa', { nome: 'Outra', versao: 1 });
    let est = Core.aplicarCatalogoOficial({ oficinas: [], rotas: [], proximoIdOficina: 1, proximoIdRota: 1 }, (await FS.carregarCatalogo()).oficinas, {}).estado;
    est.rotas = [{ id: 1, nome: 'R', oficinaIds: [est.oficinas.find((o) => o.nome === 'Oficial').id], paradasSnapshot: [], enderecosExtras: [] }];
    await FS.excluirOficinaOficial('of1aaaaaaaaaaaaaaaa');
    assert.ok(db.docs.has('oficinas_oficiais/of1aaaaaaaaaaaaaaaa'), 'documento permanece (regras não deixam apagar)');
    const cat = await FS.carregarCatalogo(); assert.strictEqual(JSON.stringify(cat.excluidas), '["of1aaaaaaaaaaaaaaaa"]');
    est = Core.aplicarCatalogoOficial(est, cat.oficinas, { excluidasOficialmente: cat.excluidas }).estado;
    assert.strictEqual(est.oficinas.length, 1); assert.strictEqual(est.oficinas[0].nome, 'Outra'); assert.strictEqual(est.rotas[0].paradasSnapshot[0].nome, 'Oficial'); assert.ok(Core.verificarIntegridade(est).ok);
    let r = await FS.publicarOficinas([{ _operacao: 'criar', oficialId: 'of1aaaaaaaaaaaaaaaa', opId: 'z', nome: 'Oficial' }]); assert.strictEqual(r.conflitos, 1); assert.strictEqual(r.adicionadas, 0);
    r = await FS.publicarOficinas([{ _operacao: 'atualizar', _oficialId: 'of1aaaaaaaaaaaaaaaa', opId: 'y', versaoBase: 1, dados: { nome: 'Volta' } }]); assert.strictEqual(r.conflitos, 1);
    assert.strictEqual(db.docs.get('oficinas_oficiais/of1aaaaaaaaaaaaaaaa').nome, 'Oficial');
  });

  await t('S13 oficina aprovada/publicada é ADOTADA pelo aparelho de origem (mesmo idUnico): sem duplicar, mesmo ID local, rotas intactas', async () => {
    const { FS } = ambiente();
    const loc = Core.garantirIdsUnicos([N({ id: 7, nome: 'Minha nova', endereco: 'Rua M', origem: 'local' })]).oficinas;
    let est = { oficinas: loc, rotas: [{ id: 1, nome: 'R', oficinaIds: [7], paradasSnapshot: [], enderecosExtras: [] }], proximoIdOficina: 8, proximoIdRota: 2 };
    await FS.enviarPendente(Core.montarPendenteEnvio(loc[0], {})); await FS.aprovarPendente(loc[0].idUnico);
    est = Core.aplicarCatalogoOficial(est, (await FS.carregarCatalogo()).oficinas, {}).estado;
    assert.strictEqual(est.oficinas.length, 1); const o = est.oficinas[0]; assert.strictEqual(o.id, 7); assert.strictEqual(o.uuid, loc[0].idUnico); assert.strictEqual(o.origem, 'oficial');
    assert.strictEqual(JSON.stringify(est.rotas[0].oficinaIds), '[7]'); assert.ok(Core.verificarIntegridade(est).ok);
  });

  await t('S14 app.js REAL: salvar oficina nova → vai à fila SEM senha/login; não reenvia; offline tenta de novo; antigas não vão; nunca publica sozinho', async () => {
    const st = new FakeStorage(); st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 3, proximoIdRota: 1, rotas: [], oficinas: [{ id: 1, nome: 'Antiga', origem: 'local' }, { id: 2, nome: 'Importada', origem: 'local' }] }));
    const B = criarAmbiente(st, { lista: [] }); await esperar();
    assert.strictEqual(B.chamadas.pendentes.length, 0, 'antigas não são enviadas');
    B.ev('oficinaFormAtualId = null'); B.el('ofNome').value = 'Cadastrada agora'; B.el('ofEndereco').value = 'Rua N'; B.el('ofCidade').value = 'Curitiba'; B.ev('salvarOficina()'); await esperar(60);
    assert.strictEqual(B.chamadas.pendentes.length, 1); const p = B.chamadas.pendentes[0]; assert.strictEqual(p.nome, 'Cadastrada agora'); assert.ok(p.idUnico && p.status === 'aguardando' && !('fotoDataUrl' in p));
    const of = B.ev('oficinas').find((o) => o.nome === 'Cadastrada agora'); assert.strictEqual(of.origem, 'local'); assert.strictEqual(of.aguardaEnvioVerificacao, false); assert.ok(of.enviadaVerificacaoEm);
    await B.ev('enviarFilaVerificacao()'); assert.strictEqual(B.chamadas.pendentes.length, 1, 'não reenvia');
    B.ctx.FirebaseService.enviarPendente = async () => ({ estado: 'timeout' });
    B.el('ofNome').value = 'Offline 1'; B.ev('oficinaFormAtualId = null'); B.ev('salvarOficina()'); await esperar(60);
    const o2 = B.ev('oficinas').find((o) => o.nome === 'Offline 1'); assert.strictEqual(o2.aguardaEnvioVerificacao, true); assert.ok(!o2.tentativasVerificacao);
    B.ctx.FirebaseService.enviarPendente = async (q) => { B.chamadas.pendentes.push(q); return { estado: 'enviada' }; };
    await B.ev('enviarFilaVerificacao()'); assert.strictEqual(B.ev('oficinas').find((o) => o.nome === 'Offline 1').aguardaEnvioVerificacao, false);
    assert.strictEqual(B.chamadas.publicar, 0, 'nunca publica no catálogo oficial sozinho');
  });

  await t('S15 app.js REAL: tela de verificação pede 3003, lista a pendência, abre o MAPA existente e aprova individualmente', async () => {
    const st = new FakeStorage(); st.setItem('motorista_expedicao_dados_v1', JSON.stringify({ proximoIdOficina: 1, proximoIdRota: 1, rotas: [], oficinas: [] }));
    const B = criarAmbiente(st, { lista: [] }); await esperar();
    const itens = [{ id: 'p1' + 'x'.repeat(20), nome: 'Pendente Um', lat: -25.43, lng: -49.27, endereco: 'Rua A', status: 'aguardando' }, { id: 'p2' + 'x'.repeat(20), nome: 'Pendente Dois', status: 'aguardando' }];
    let listou = 0; B.ctx.FirebaseService.listarPendentes = async () => { listou++; return itens.slice(); };
    const aprovadas = []; B.ctx.FirebaseService.aprovarPendente = async (id) => { aprovadas.push(id); return { resultado: 'adicionada', id }; };
    B.ev('abrirPendentesVerificacao()'); assert.ok(!B.el('modalSenha').classList.contains('oculto'), 'pede a senha 3003 antes');
    B.el('inputSenhaAdmin').value = '1234'; B.ev('validarSenhaAdmin()'); await esperar(30); assert.strictEqual(listou, 0, 'senha errada não abre nem lê a fila');
    B.el('inputSenhaAdmin').value = '3003'; B.ev('validarSenhaAdmin()'); await esperar(60);
    assert.ok(!B.el('modalPendentes').classList.contains('oculto')); assert.strictEqual(B.ev('_pendentesVerificacao').length, 2); assert.ok(/2 aguardando/.test(B.el('contadorPendentes').textContent));
    let aberto = null; B.ctx.open = (u) => { aberto = u; }; B.ev('verPendenteNoMapa(0)'); assert.ok(/-25\.43/.test(aberto) && /-49\.27/.test(aberto), aberto);
    B.ev('aprovarPendenteUI(0)'); await esperar(60);
    assert.strictEqual(JSON.stringify(aprovadas), JSON.stringify([itens[0].id])); assert.strictEqual(B.ev('_pendentesVerificacao').length, 1); assert.strictEqual(B.ev('_pendentesVerificacao')[0].nome, 'Pendente Dois');
  });

  await t('S16 SEM Cloud Functions, SEM Authentication, SEM Blaze: nada no código/HTML/config depende disso', () => {
    const dir = __dirname; const arquivos = fs.readdirSync(dir).filter((f) => /\.(js|html|json|txt)$/.test(f) && !/^(testes-|test-helpers|executar-testes)/.test(f));
    const proibidos = [/httpsCallable/, /firebase-functions/, /functions-compat/, /defineSecret/, /secrets:set/, /\.functions\(/, /firebase\.functions/, /firebase-auth/, /signInWith/, /firebase\.auth\(/, /onAuthStateChanged/];
    arquivos.forEach((f) => { const txt = fs.readFileSync(dir + '/' + f, 'utf8'); proibidos.forEach((re) => assert.ok(!re.test(txt), f + ' contém ' + re)); });
    ['cloud-functions.js', 'cloud-functions-core.js', 'functions-package.json'].forEach((f) => assert.ok(!fs.existsSync(dir + '/' + f), f + ' ainda existe'));
    assert.ok(!('functions' in JSON.parse(fs.readFileSync(dir + '/firebase.json', 'utf8'))));
  });

  await t('S17 regras.txt (análise estática): ninguém apaga; escrita sempre validada; fila só-criação; negação padrão', () => {
    const linhas = REGRAS.split('\n').filter((l) => /allow/.test(l) && !/^\s*\/\//.test(l));
    linhas.forEach((l) => { if (/(write|create|update|delete)/.test(l) && !/read, write: if false/.test(l)) assert.ok(!/if true/.test(l), 'escrita aberta: ' + l); });
    assert.ok(/match \/\{document=\*\*\}[\s\S]*allow read, write: if false/.test(REGRAS));
    assert.strictEqual((REGRAS.match(/allow delete: if false|allow update, delete: if false/g) || []).length, 3, 'delete negado nas 3 coleções');
    assert.ok(/allow create: if pendenteValida/.test(REGRAS) && /affectedKeys\(\)\.hasOnly\(\['status', 'processadoEm', 'oficialId'\]\)/.test(REGRAS));
    assert.ok(/get\('versao', 0\) == resource\.data\.get\('versao', 0\) \+ 1/.test(REGRAS), 'update exige versão+1');
  });

  finalizar(); setTimeout(() => process.exit(process.exitCode || 0), 50);
})();
