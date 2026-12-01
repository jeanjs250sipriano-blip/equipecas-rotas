/**
 * cloud-functions.js
 * -----------------------------------------------------------------
 * Código-fonte das Cloud Functions (Firebase) — Equipe Peças – Rotas
 *
 * DEPLOY (fora do repositório do GitHub Pages):
 *
 *   mkdir equipecas-functions && cd equipecas-functions
 *   firebase init functions   # JavaScript, Node 18, mesmo projectId
 *   # Copie este arquivo para functions/index.js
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

admin.initializeApp();
const db = admin.firestore();
const COLECAO = 'oficinas_oficiais';
const REGION = 'southamerica-east1';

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
  const a = String(senhaInformada || '');
  const b = String(secreta);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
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

function normalizarRegistro(o) {
  if (!o || typeof o !== 'object') return null;
  const nome = (o.nome || '').toString().trim();
  if (!nome) return null;
  return {
    nome,
    endereco: o.endereco || null,
    cidade: o.cidade || null,
    estado: o.estado || null,
    telefone: o.telefone || null,
    mapsLink: o.mapsLink || '',
    lat: o.lat != null && isFinite(+o.lat) ? +o.lat : null,
    lng: o.lng != null && isFinite(+o.lng) ? +o.lng : null,
    verificada: !!o.verificada,
    deletada: false,
    idNumerico:
      o.idNumerico != null
        ? o.idNumerico
        : typeof o.id === 'number'
          ? o.id
          : null,
    atualizadoEm: admin.firestore.FieldValue.serverTimestamp()
  };
}

function normTexto(s) {
  return (s || '')
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function chaveDup(o) {
  return (
    normTexto(o.nome) +
    '|' +
    normTexto(o.endereco) +
    '|' +
    normTexto(o.cidade) +
    '|' +
    normTexto(o.estado)
  );
}

function telefoneNorm(t) {
  return String(t || '').replace(/\D/g, '');
}

/**
 * Processa operações em lotes novos a cada commit (não reutiliza batch).
 */
async function commitEmLotes(operacoes) {
  const LIMITE = 400;
  let i = 0;
  while (i < operacoes.length) {
    const batch = db.batch();
    const fatia = operacoes.slice(i, i + LIMITE);
    fatia.forEach(function (op) {
      if (op.tipo === 'set') batch.set(op.ref, op.data, op.opts || {});
      else if (op.tipo === 'update') batch.update(op.ref, op.data);
      else if (op.tipo === 'delete') batch.delete(op.ref);
    });
    await batch.commit();
    i += LIMITE;
  }
}

/**
 * adminPublicarOficinas
 * Merge: cria novos; atualiza quando _operacao=atualizar e oficialId conhecido;
 * reporta duplicatas/conflitos sem sobrescrever silenciosamente.
 */
exports.adminPublicarOficinas = onCall(
  { region: REGION, secrets: [ADMIN_PASSWORD], cors: true },
  async (request) => {
    const data = request.data || {};
    exigirSenha(data, request);

    const lista = Array.isArray(data.oficinas) ? data.oficinas : [];
    if (!lista.length) {
      throw new HttpsError('invalid-argument', 'Nenhuma oficina enviada.');
    }
    if (lista.length > 500) {
      throw new HttpsError(
        'invalid-argument',
        'Limite de 500 registros por publicação.'
      );
    }

    const snap = await db.collection(COLECAO).get();
    const existentesPorId = new Map();
    const existentesPorChave = new Map();
    const existentesPorTelefone = new Map();

    snap.forEach((doc) => {
      const d = doc.data() || {};
      const full = { id: doc.id, ...d };
      existentesPorId.set(doc.id, full);
      existentesPorChave.set(chaveDup(d), doc.id);
      const tel = telefoneNorm(d.telefone);
      if (tel && tel.length >= 8) existentesPorTelefone.set(tel, doc.id);
    });

    const adicionadas = [];
    const atualizadas = [];
    const duplicatas = [];
    const conflitos = [];
    const ignoradas = [];
    const ops = [];

    for (const raw of lista) {
      const reg = normalizarRegistro(raw);
      if (!reg) {
        ignoradas.push({ motivo: 'invalido' });
        continue;
      }

      const operacao = raw._operacao === 'atualizar' ? 'atualizar' : 'criar';
      const oficialId =
        raw._oficialId ||
        (typeof raw.id === 'string' && raw.id.length >= 16 ? raw.id : null) ||
        raw.uuid ||
        null;

      // ----- ATUALIZAÇÃO de oficina oficial existente -----
      if (operacao === 'atualizar' && oficialId) {
        let targetId = null;
        if (existentesPorId.has(oficialId)) {
          targetId = oficialId;
        } else {
          existentesPorId.forEach((ex, id) => {
            if (targetId) return;
            if (
              ex.idNumerico != null &&
              String(ex.idNumerico) === String(oficialId)
            ) {
              targetId = id;
            }
          });
        }
        if (!targetId) {
          conflitos.push({
            tipo: 'oficial_nao_encontrada',
            candidato: reg,
            oficialId
          });
          continue;
        }
        ops.push({
          tipo: 'set',
          ref: db.collection(COLECAO).doc(targetId),
          data: reg,
          opts: { merge: true }
        });
        atualizadas.push({ id: targetId, nome: reg.nome });
        existentesPorChave.set(chaveDup(reg), targetId);
        continue;
      }

      // ----- CRIAÇÃO -----
      if (oficialId && existentesPorId.has(oficialId)) {
        duplicatas.push({
          tipo: 'id_existente',
          candidato: reg,
          existenteId: oficialId
        });
        continue;
      }

      const k = chaveDup(reg);
      if (existentesPorChave.has(k)) {
        duplicatas.push({
          tipo: 'conteudo_similar',
          candidato: reg,
          existenteId: existentesPorChave.get(k)
        });
        continue;
      }

      const tel = telefoneNorm(reg.telefone);
      if (tel && tel.length >= 8 && existentesPorTelefone.has(tel)) {
        duplicatas.push({
          tipo: 'telefone_similar',
          candidato: reg,
          existenteId: existentesPorTelefone.get(tel)
        });
        continue;
      }

      const ref = oficialId
        ? db.collection(COLECAO).doc(oficialId)
        : db.collection(COLECAO).doc();
      ops.push({ tipo: 'set', ref, data: reg, opts: { merge: false } });
      adicionadas.push({ id: ref.id, nome: reg.nome });
      existentesPorChave.set(k, ref.id);
      existentesPorId.set(ref.id, { id: ref.id, ...reg });
      if (tel && tel.length >= 8) existentesPorTelefone.set(tel, ref.id);
    }

    try {
      await commitEmLotes(ops);
    } catch (err) {
      console.error('Falha ao gravar lotes:', err);
      throw new HttpsError(
        'internal',
        'Falha parcial ou total ao gravar. Nenhuma confirmacao de sucesso.'
      );
    }

    try {
      await db.collection('_auditoria_admin').add({
        acao: 'publicar',
        adicionadas: adicionadas.length,
        atualizadas: atualizadas.length,
        duplicatas: duplicatas.length,
        conflitos: conflitos.length,
        em: admin.firestore.FieldValue.serverTimestamp()
      });
    } catch (_) {}

    return {
      ok: true,
      adicionadas: adicionadas.length,
      atualizadas: atualizadas.length,
      duplicatas: duplicatas.length,
      conflitos: conflitos.length,
      ignoradas: ignoradas.length,
      detalheAdicionadas: adicionadas,
      detalheAtualizadas: atualizadas,
      detalheDuplicatas: duplicatas,
      detalheConflitos: conflitos
    };
  }
);

/**
 * adminExcluirOficina — exclusão definitiva do catálogo oficial.
 */
exports.adminExcluirOficina = onCall(
  { region: REGION, secrets: [ADMIN_PASSWORD], cors: true },
  async (request) => {
    const data = request.data || {};
    exigirSenha(data, request);
    const id = data && data.id;
    if (!id) {
      throw new HttpsError('invalid-argument', 'id obrigatório.');
    }

    const ref = db.collection(COLECAO).doc(String(id));
    const doc = await ref.get();
    if (!doc.exists) {
      const q = await db
        .collection(COLECAO)
        .where('idNumerico', '==', isFinite(+id) ? +id : -1)
        .limit(1)
        .get();
      if (q.empty) {
        throw new HttpsError('not-found', 'Oficina não encontrada.');
      }
      await q.docs[0].ref.delete();
      try {
        await db.collection('_auditoria_admin').add({
          acao: 'excluir',
          id: q.docs[0].id,
          em: admin.firestore.FieldValue.serverTimestamp()
        });
      } catch (_) {}
      return { ok: true, id: q.docs[0].id };
    }

    await ref.delete();
    try {
      await db.collection('_auditoria_admin').add({
        acao: 'excluir',
        id: String(id),
        em: admin.firestore.FieldValue.serverTimestamp()
      });
    } catch (_) {}
    return { ok: true, id: String(id) };
  }
);

/**
 * adminBackupOficial — somente catálogo (sem rotas).
 */
exports.adminBackupOficial = onCall(
  { region: REGION, secrets: [ADMIN_PASSWORD], cors: true },
  async (request) => {
    const data = request.data || {};
    exigirSenha(data, request);
    const snap = await db.collection(COLECAO).get();
    const oficinas = [];
    snap.forEach((doc) => {
      const d = doc.data() || {};
      oficinas.push({
        uuid: doc.id,
        id: d.idNumerico != null ? d.idNumerico : doc.id,
        nome: d.nome,
        endereco: d.endereco || null,
        cidade: d.cidade || null,
        estado: d.estado || null,
        telefone: d.telefone || null,
        mapsLink: d.mapsLink || '',
        lat: d.lat != null ? d.lat : null,
        lng: d.lng != null ? d.lng : null,
        verificada: !!d.verificada
      });
    });
    return {
      ok: true,
      gerado_em: new Date().toISOString(),
      quantidade: oficinas.length,
      oficinas
    };
  }
);
