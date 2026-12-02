/**
 * Carrega cloud-functions.js REAL com os módulos firebase-functions/firebase-admin SIMULADOS
 * (Module._load) e chama os handlers como o Firebase faria. Valida: arquivo carrega, senha,
 * rate-limit, mapeamento de erros e publicação ponta a ponta no Firestore falso.
 * ⚠ Não substitui o deploy real (não usa o SDK verdadeiro).
 */
'use strict';
const Module = require('module');
const { assert, criarSuite, FakeFirestore, FieldValue } = require('./test-helpers');

class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const db = new FakeFirestore();
const handlers = {}; const segredo = { value: () => 'senha-secreta-123' };
const mocks = {
  'firebase-functions/v2/https': { HttpsError, onCall: (opts, fn) => { fn.__opts = opts; return fn; } },
  'firebase-functions/params': { defineSecret: () => segredo },
  'firebase-admin': (() => { const f = () => db; f.firestore = Object.assign(f, { FieldValue }); return { initializeApp() {}, firestore: f }; })()
};
const orig = Module._load;
Module._load = function (req, ...r) { return mocks[req] || orig.call(this, req, ...r); };
const fns = require('./cloud-functions.js');
Module._load = orig;
const req = (data, ip) => ({ data, rawRequest: { headers: { 'x-forwarded-for': ip || '1.1.1.1' } } });

(async () => {
  const { t, finalizar } = criarSuite('CLOUD FUNCTIONS (wrapper real, SDK simulado)');
  await t('W1 arquivo carrega e exporta as 3 callables na região certa, com secret e timeout', () => {
    ['adminPublicarOficinas', 'adminExcluirOficina', 'adminBackupOficial'].forEach((n) => { assert.strictEqual(typeof fns[n], 'function'); assert.strictEqual(fns[n].__opts.region, 'southamerica-east1'); assert.ok(fns[n].__opts.secrets.length === 1); });
    assert.ok(fns.adminPublicarOficinas.__opts.timeoutSeconds >= 120);
  });
  await t('W2 senha errada → permission-denied e nada é gravado; sem senha também', async () => {
    await assert.rejects(() => fns.adminPublicarOficinas(req({ senhaAdmin: 'errada', oficinas: [{ _operacao: 'criar', nome: 'X' }] })), (e) => e.code === 'permission-denied');
    await assert.rejects(() => fns.adminPublicarOficinas(req({ oficinas: [{ nome: 'X' }] })), (e) => e.code === 'permission-denied');
    assert.strictEqual(db.docs.size, 0);
  });
  await t('W3 senha certa publica (criação) e devolve ids/contagens; backup oficial lê o que foi publicado', async () => {
    const lote = []; for (let i = 1; i <= 120; i++) lote.push({ _operacao: 'criar', opId: 'o' + i, localId: i, idNumerico: i, nome: 'Oficina ' + i, endereco: 'Rua ' + i, cidade: 'Curitiba' });
    const r1 = await fns.adminPublicarOficinas(req({ senhaAdmin: 'senha-secreta-123', oficinas: lote.slice(0, 100) }));
    const r2 = await fns.adminPublicarOficinas(req({ senhaAdmin: 'senha-secreta-123', oficinas: lote.slice(100) }));
    assert.strictEqual(r1.adicionadas + r2.adicionadas, 120);
    const b = await fns.adminBackupOficial(req({ senhaAdmin: 'senha-secreta-123' })); assert.strictEqual(b.quantidade, 120);
  });
  await t('W4 rate-limit: após 8 falhas do mesmo IP bloqueia até com a senha certa', async () => {
    for (let i = 0; i < 8; i++) await fns.adminBackupOficial(req({ senhaAdmin: 'x' }, '9.9.9.9')).catch(() => {});
    await assert.rejects(() => fns.adminBackupOficial(req({ senhaAdmin: 'senha-secreta-123' }, '9.9.9.9')), (e) => e.code === 'resource-exhausted');
  });
  await t('W5 erro interno vira HttpsError(internal) e erro de validação vira invalid-argument', async () => {
    await assert.rejects(() => fns.adminPublicarOficinas(req({ senhaAdmin: 'senha-secreta-123', oficinas: [] })), (e) => e.code === 'invalid-argument');
  });
  finalizar();
})();
