/**
 * Teste de integração contra o FIREBASE EMULATOR (Firestore) — NÃO EXECUTADO na entrega
 * (o ambiente de auditoria não tinha Java/firebase-tools/rede). Execute localmente:
 *
 *   npm i firebase-admin            # no ambiente de deploy/desenvolvimento
 *   firebase emulators:exec --only firestore "node testes-emulador.js"
 *
 * Usa o MESMO cloud-functions-core.js de produção, com o Firestore Admin real do emulador.
 */
'use strict';
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.log('FIRESTORE_EMULATOR_HOST não definido — teste do emulador PULADO.'); process.exit(0); }
const assert = require('assert');
const admin = require('firebase-admin');
const { criarServico } = require('./cloud-functions-core');
admin.initializeApp({ projectId: 'demo-equipecas' });
const db = admin.firestore();
(async () => {
  const srv = criarServico({ db, FieldValue: admin.firestore.FieldValue });
  const U = 'emuOficialAAAAAAAAAAA';
  await db.collection('oficinas_oficiais').doc(U).set({ nome: 'X', endereco: 'R1', versao: 1 });
  const base = { _operacao: 'atualizar', _oficialId: U, versaoBase: 1, base: { nome: 'X' } };
  const [a, b] = await Promise.all([
    srv.publicar([Object.assign({ opId: 'a', dados: { nome: 'X', telefone: 'A' } }, base)]),
    srv.publicar([Object.assign({ opId: 'b', dados: { nome: 'X', telefone: 'B' } }, base)])
  ]);
  assert.strictEqual(a.atualizadas + b.atualizadas, 1, 'exatamente uma publicação vence');
  assert.strictEqual(a.conflitos + b.conflitos, 1, 'a outra é rejeitada');
  assert.strictEqual((await db.collection('oficinas_oficiais').doc(U).get()).data().versao, 2);
  console.log('Emulador: OK'); process.exit(0);
})().catch((e) => { console.error('Emulador: FALHOU', e); process.exit(1); });
