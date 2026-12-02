/**
 * cloud-functions.js
 * -----------------------------------------------------------------
 * Código-fonte das Cloud Functions (Firebase) — Equipe Peças – Rotas
 *
 * DEPLOY (fora do repositório do GitHub Pages):
 *
 *   mkdir equipecas-functions && cd equipecas-functions
 *   firebase init functions   # JavaScript, Node 18, mesmo projectId
 *   # Copie ESTE arquivo para functions/index.js
 *   # e cloud-functions-core.js para functions/cloud-functions-core.js
 *   # (use functions-package.json como functions/package.json)
 *
 *   firebase functions:secrets:set ADMIN_PASSWORD
 *   # Digite senha FORTE e NOVA (não reutilize 3003 nem chaves JSONBin)
 *
 *   # package.json das functions:
 *   #   "engines": { "node": "18" }
 *   #   "dependencies": {
 *   #     "firebase-admin": "^12.0.0",
 *   #     "firebase-functions": "^5.0.0"
 *   #   }
 *
 *   firebase deploy --only functions,firestore:rules
 *
 * O segredo ADMIN_PASSWORD é vinculado explicitamente a cada function
 * via runWith / secrets: [ADMIN_PASSWORD].
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const admin = require('firebase-admin');
const { criarServico, ErroServico, compararSenha } = require('./cloud-functions-core');

admin.initializeApp();
const db = admin.firestore();
const COLECAO = 'oficinas_oficiais';
const REGION = 'southamerica-east1';

const servico = criarServico({ db, FieldValue: admin.firestore.FieldValue, colecao: COLECAO });

/** Converte erros do core em HttpsError. */
async function executar(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ErroServico) throw new HttpsError(e.code, e.message);
    if (e instanceof HttpsError) throw e;
    console.error('Erro interno:', e);
    throw new HttpsError('internal', 'Falha ao processar a operação. Nenhuma confirmação de sucesso.');
  }
}

/** Segredo administrativo — Secret Manager */
const ADMIN_PASSWORD = defineSecret('ADMIN_PASSWORD');

/** Rate-limit em memória (por instância) */
const tentativas = new Map();
const MAX_TENTATIVAS = 8;
const JANELA_MS = 15 * 60 * 1000;

function chaveIp(request) {
  const ip =
    (request.rawRequest &&
      (request.rawRequest.headers['x-forwarded-for'] ||
        request.rawRequest.ip)) ||
    'unknown';
  return String(ip).split(',')[0].trim();
}

function registrarTentativa(ip, ok) {
  const agora = Date.now();
  let reg = tentativas.get(ip) || { falhas: 0, desde: agora };
  if (agora - reg.desde > JANELA_MS) {
    reg = { falhas: 0, desde: agora };
  }
  if (!ok) reg.falhas += 1;
  else reg.falhas = 0;
  tentativas.set(ip, reg);
  return reg;
}

function bloqueado(ip) {
  const reg = tentativas.get(ip);
  if (!reg) return false;
  if (Date.now() - reg.desde > JANELA_MS) return false;
  return reg.falhas >= MAX_TENTATIVAS;
}

function senhaCorreta(senhaInformada) {
  const secreta = ADMIN_PASSWORD.value() || '';
  if (!secreta) {
    console.error('ADMIN_PASSWORD não configurada no ambiente.');
    return false;
  }
  return compararSenha(senhaInformada, secreta);
}

function exigirSenha(data, request) {
  const ip = chaveIp(request);
  if (bloqueado(ip)) {
    throw new HttpsError(
      'resource-exhausted',
      'Muitas tentativas inválidas. Aguarde alguns minutos.'
    );
  }
  const ok = senhaCorreta(data && data.senhaAdmin);
  registrarTentativa(ip, ok);
  if (!ok) {
    throw new HttpsError('permission-denied', 'Senha administrativa incorreta.');
  }
}

/** adminPublicarOficinas — merge com controle otimista de concorrência (transações). */
exports.adminPublicarOficinas = onCall(
  { region: REGION, secrets: [ADMIN_PASSWORD], cors: true, timeoutSeconds: 120 },
  async (request) => {
    const data = request.data || {};
    exigirSenha(data, request);
    return executar(() => servico.publicar(data.oficinas));
  }
);

/** adminExcluirOficina — exclusão OFICIAL definitiva (registra lápide para impedir recriação). */
exports.adminExcluirOficina = onCall(
  { region: REGION, secrets: [ADMIN_PASSWORD], cors: true },
  async (request) => {
    const data = request.data || {};
    exigirSenha(data, request);
    return executar(() => servico.excluir(data.id));
  }
);

/** adminBackupOficial — somente catálogo (sem rotas). */
exports.adminBackupOficial = onCall(
  { region: REGION, secrets: [ADMIN_PASSWORD], cors: true },
  async (request) => {
    const data = request.data || {};
    exigirSenha(data, request);
    return executar(() => servico.backup());
  }
);
