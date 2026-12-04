/**
 * Teste das REGRAS REAIS (regras.txt, sem login) no Firebase Emulator — NÃO EXECUTADO na entrega
 * (o ambiente de auditoria não tinha Java/firebase-tools/rede). Execute no seu computador:
 *
 *   npm i --no-save @firebase/rules-unit-testing firebase
 *   npx firebase-tools emulators:exec --only firestore "node testes-regras-emulador.js"
 */
'use strict';
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.log('FIRESTORE_EMULATOR_HOST não definido — teste do emulador PULADO.'); process.exit(0); }
const fs = require('fs');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, getDocs, collection, serverTimestamp, query, where } = require('firebase/firestore');

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-equipecas', firestore: { rules: fs.readFileSync(__dirname + '/regras.txt', 'utf8'), host: '127.0.0.1', port: 8080 } });
  const db = env.unauthenticatedContext().firestore();            // sem login: é assim que o app grava
  const ID = '0123456789abcdef0123';
  const pendente = (extra) => Object.assign({ idUnico: ID, nome: 'Teste', status: 'aguardando', enviadoEm: serverTimestamp(), lat: -25.4, lng: -49.2 }, extra || {});
  let falhas = 0; const ok = async (nome, p) => { try { await p; console.log('  OK   ' + nome); } catch (e) { falhas++; console.log('  FAIL ' + nome + ' — ' + e.message); } };
  await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'oficinas_oficiais/of1'), { nome: 'Oficial', versao: 1 }); });

  await ok('lê o catálogo', assertSucceeds(getDocs(collection(db, 'oficinas_oficiais'))));
  await ok('cria oficial válida', assertSucceeds(setDoc(doc(db, 'oficinas_oficiais/of9'), { nome: 'Nova', versao: 1, deletada: false, criadoEm: serverTimestamp() })));
  await ok('NÃO cria oficial com campo estranho', assertFails(setDoc(doc(db, 'oficinas_oficiais/of8'), { nome: 'Nova', lixo: 1 })));
  await ok('NÃO cria oficial com latitude inválida', assertFails(setDoc(doc(db, 'oficinas_oficiais/of7'), { nome: 'Nova', lat: 500 })));
  await ok('atualiza oficial com versão +1', assertSucceeds(updateDoc(doc(db, 'oficinas_oficiais/of1'), { nome: 'Oficial 2', versao: 2 })));
  await ok('NÃO atualiza oficial sem incrementar a versão', assertFails(updateDoc(doc(db, 'oficinas_oficiais/of1'), { nome: 'hack' })));
  await ok('NÃO apaga oficial', assertFails(deleteDoc(doc(db, 'oficinas_oficiais/of1'))));
  await ok('cria pendente válida', assertSucceeds(setDoc(doc(db, 'oficinas_pendentes/' + ID), pendente())));
  await ok('NÃO recria/edita pendente existente (set)', assertFails(setDoc(doc(db, 'oficinas_pendentes/' + ID), pendente({ nome: 'Outro' }))));
  await ok('pendente com status forjado é recusada', assertFails(setDoc(doc(db, 'oficinas_pendentes/fedcba9876543210fedc'), pendente({ idUnico: 'fedcba9876543210fedc', status: 'aprovada' }))));
  await ok('pendente com campo extra é recusada', assertFails(setDoc(doc(db, 'oficinas_pendentes/aaaaaaaaaaaaaaaaaaaa'), pendente({ idUnico: 'aaaaaaaaaaaaaaaaaaaa', admin: true }))));
  await ok('lista a fila', assertSucceeds(getDocs(query(collection(db, 'oficinas_pendentes'), where('status', '==', 'aguardando')))));
  await ok('muda só o status da pendente', assertSucceeds(updateDoc(doc(db, 'oficinas_pendentes/' + ID), { status: 'aprovada', processadoEm: serverTimestamp() })));
  await ok('NÃO altera outros campos da pendente', assertFails(updateDoc(doc(db, 'oficinas_pendentes/' + ID), { nome: 'trocado' })));
  await ok('NÃO apaga pendente', assertFails(deleteDoc(doc(db, 'oficinas_pendentes/' + ID))));
  await ok('grava lápide válida', assertSucceeds(setDoc(doc(db, 'oficinas_excluidas/zzzzzzzzzzzzzzzzzzzz'), { excluidaEm: serverTimestamp(), nome: 'X' })));
  await ok('NÃO edita/apaga lápide', Promise.all([assertFails(updateDoc(doc(db, 'oficinas_excluidas/zzzzzzzzzzzzzzzzzzzz'), { nome: 'Y' })), assertFails(deleteDoc(doc(db, 'oficinas_excluidas/zzzzzzzzzzzzzzzzzzzz')))]));
  await ok('NÃO recria oficial com lápide', assertFails(setDoc(doc(db, 'oficinas_oficiais/zzzzzzzzzzzzzzzzzzzz'), { nome: 'Volta', versao: 1 })));
  await ok('coleção desconhecida negada', assertFails(getDoc(doc(db, 'qualquer/coisa'))));

  await env.cleanup();
  console.log(falhas ? '\n' + falhas + ' FALHA(S) nas regras!' : '\nRegras: OK no emulador'); process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('Emulador: ERRO', e); process.exit(1); });
