/**
 * Teste das REGRAS REAIS (regras.txt) no Firebase Emulator — NÃO EXECUTADO na entrega
 * (o ambiente de auditoria não tinha Java/firebase-tools/rede). Execute no seu computador:
 *
 *   npm i --no-save @firebase/rules-unit-testing firebase
 *   npx firebase-tools emulators:exec --only firestore "node testes-regras-emulador.js"
 *
 * Usa o UID de teste "admin-uid" no lugar do placeholder (apenas em memória; regras.txt não é alterado).
 */
'use strict';
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.log('FIRESTORE_EMULATOR_HOST não definido — teste do emulador PULADO.'); process.exit(0); }
const fs = require('fs');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, getDocs, collection, serverTimestamp, query, where } = require('firebase/firestore');

(async () => {
  const regras = fs.readFileSync(__dirname + '/regras.txt', 'utf8').split('COLE_AQUI_O_UID_DO_ADMINISTRADOR').join('admin-uid');
  const env = await initializeTestEnvironment({ projectId: 'demo-equipecas', firestore: { rules: regras, host: '127.0.0.1', port: 8080 } });
  const visitante = env.unauthenticatedContext().firestore();
  const admin = env.authenticatedContext('admin-uid').firestore();
  const intruso = env.authenticatedContext('outro-uid').firestore();
  const ID = '0123456789abcdef0123';
  const pendente = (extra) => Object.assign({ idUnico: ID, nome: 'Teste', status: 'aguardando', enviadoEm: serverTimestamp(), lat: -25.4, lng: -49.2 }, extra || {});
  let falhas = 0; const ok = async (nome, p) => { try { await p; console.log('  OK   ' + nome); } catch (e) { falhas++; console.log('  FAIL ' + nome + ' — ' + e.message); } };

  await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'oficinas_oficiais/of1'), { nome: 'Oficial', versao: 1 }); });

  await ok('visitante LÊ o catálogo', assertSucceeds(getDocs(collection(visitante, 'oficinas_oficiais'))));
  await ok('visitante NÃO cria oficial', assertFails(setDoc(doc(visitante, 'oficinas_oficiais/x'), { nome: 'x' })));
  await ok('visitante NÃO altera oficial', assertFails(updateDoc(doc(visitante, 'oficinas_oficiais/of1'), { nome: 'hack' })));
  await ok('visitante NÃO exclui oficial', assertFails(deleteDoc(doc(visitante, 'oficinas_oficiais/of1'))));
  await ok('intruso logado NÃO altera oficial', assertFails(updateDoc(doc(intruso, 'oficinas_oficiais/of1'), { nome: 'hack' })));
  await ok('admin altera oficial', assertSucceeds(updateDoc(doc(admin, 'oficinas_oficiais/of1'), { nome: 'Oficial 2', versao: 2 })));
  await ok('admin cria oficial válida', assertSucceeds(setDoc(doc(admin, 'oficinas_oficiais/of9'), { nome: 'Nova', versao: 1, deletada: false, criadoEm: serverTimestamp() })));
  await ok('admin NÃO cria oficial com campo estranho', assertFails(setDoc(doc(admin, 'oficinas_oficiais/of8'), { nome: 'Nova', lixo: 1 })));
  await ok('visitante CRIA pendente válida (sem login)', assertSucceeds(setDoc(doc(visitante, 'oficinas_pendentes/' + ID), pendente())));
  await ok('visitante NÃO recria/atualiza pendente existente', assertFails(setDoc(doc(visitante, 'oficinas_pendentes/' + ID), pendente({ nome: 'Outro' }))));
  await ok('visitante NÃO lê pendente', assertFails(getDoc(doc(visitante, 'oficinas_pendentes/' + ID))));
  await ok('visitante NÃO lista pendentes', assertFails(getDocs(query(collection(visitante, 'oficinas_pendentes'), where('status', '==', 'aguardando')))));
  await ok('pendente com status forjado é recusada', assertFails(setDoc(doc(visitante, 'oficinas_pendentes/fedcba9876543210fedc'), pendente({ idUnico: 'fedcba9876543210fedc', status: 'aprovada' }))));
  await ok('pendente com campo extra é recusada', assertFails(setDoc(doc(visitante, 'oficinas_pendentes/aaaaaaaaaaaaaaaaaaaa'), pendente({ idUnico: 'aaaaaaaaaaaaaaaaaaaa', admin: true }))));
  await ok('admin lê/lista pendentes', assertSucceeds(getDocs(query(collection(admin, 'oficinas_pendentes'), where('status', '==', 'aguardando')))));
  await ok('admin aprova (update de status)', assertSucceeds(updateDoc(doc(admin, 'oficinas_pendentes/' + ID), { status: 'aprovada' })));
  await ok('visitante NÃO grava lápide; admin grava', Promise.all([assertFails(setDoc(doc(visitante, 'oficinas_excluidas/z'), { x: 1 })), assertSucceeds(setDoc(doc(admin, 'oficinas_excluidas/zzzzzzzzzzzzzzzzzzzz'), { excluidaEm: serverTimestamp() }))]));
  await ok('admin NÃO recria oficial com lápide', assertFails(setDoc(doc(admin, 'oficinas_oficiais/zzzzzzzzzzzzzzzzzzzz'), { nome: 'Volta', versao: 1 })));
  await ok('coleção desconhecida negada', assertFails(getDoc(doc(admin, 'qualquer/coisa'))));

  await env.cleanup();
  console.log(falhas ? '\n' + falhas + ' FALHA(S) nas regras!' : '\nRegras: OK no emulador'); process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('Emulador: ERRO', e); process.exit(1); });
