/**
 * firebase-config.js
 * -----------------------------------------------------------------
 * Configuração pública do Firebase (Equipe Peças – Rotas)
 *
 * Projeto: equipecas-rotas
 * A configuração abaixo é pública por natureza (SDK Web).
 * A segurança real fica nas regras do Firestore + Cloud Functions.
 *
 * NÃO coloque senha administrativa neste arquivo.
 */

window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyAWkXlxSzml4PClDap2zyW-x2fX0aeXSjY",
  authDomain: "equipecas-rotas.firebaseapp.com",
  projectId: "equipecas-rotas",
  storageBucket: "equipecas-rotas.firebasestorage.app",
  messagingSenderId: "978345276732",
  appId: "1:978345276732:web:13d9c027abca4630571a39"
};

/** Nome da coleção de oficinas oficiais no Firestore */
window.FIRESTORE_COLECAO_OFICINAS = "oficinas_oficiais";

/** Região das Cloud Functions (sul do Brasil) */
window.FIREBASE_FUNCTIONS_REGION = "southamerica-east1";
