/**
 * firebase-config.js
 * -----------------------------------------------------------------
 * Configuração pública do Firebase (Equipe Peças – Rotas)
 *
 * INSTRUÇÕES PARA O PROPRIETÁRIO DO PROJETO:
 * 1. Acesse https://console.firebase.google.com
 * 2. Crie (ou selecione) um projeto Firebase
 * 3. Ative o Firestore Database (modo produção)
 * 4. Em Project settings → Your apps → Web, registre o app e copie o
 *    objeto firebaseConfig abaixo
 * 5. Substitua os valores PLACEHOLDER pelos reais
 * 6. NÃO coloque senha administrativa nem chaves privadas neste arquivo
 * 7. Publique as regras (regras.txt / firestore.rules) no console
 * 8. Deploy das Cloud Functions (ver README.md)
 *
 * A configuração abaixo é pública por natureza (SDK Web).
 * A segurança real fica nas regras do Firestore + Cloud Functions.
 */

window.FIREBASE_CONFIG = {
  apiKey: "COLOQUE_SUA_API_KEY_AQUI",
  authDomain: "SEU_PROJETO.firebaseapp.com",
  projectId: "SEU_PROJETO_ID",
  storageBucket: "SEU_PROJETO.appspot.com",
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:abcdef0123456789"
};

/** Nome da coleção de oficinas oficiais no Firestore */
window.FIRESTORE_COLECAO_OFICINAS = "oficinas_oficiais";

/** Região das Cloud Functions (ajuste se necessário) */
window.FIREBASE_FUNCTIONS_REGION = "southamerica-east1";
