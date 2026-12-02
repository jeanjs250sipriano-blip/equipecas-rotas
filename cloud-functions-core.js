/**
 * cloud-functions-core.js — lógica do backend SEM dependência de firebase-functions.
 * Recebe `db` (Firestore Admin ou mock compatível) por injeção, o que permite testar
 * o código real com mock e com o Firebase Emulator.
 *
 * Concorrência: cada atualização oficial roda em db.runTransaction():
 *   lê o documento → compara versão atual × versaoBase → grava (versao+1) ou rejeita.
 */
'use strict';

const crypto = require('crypto');

const CAMPOS = ['nome', 'endereco', 'cidade', 'estado', 'telefone', 'mapsLink', 'lat', 'lng', 'verificada'];

class ErroServico extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function normTexto(s) {
  return (s || '').toString().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}
function chaveDup(o) {
  return normTexto(o.nome) + '|' + normTexto(o.endereco) + '|' + normTexto(o.cidade) + '|' + normTexto(o.estado);
}
function telefoneNorm(t) { return String(t || '').replace(/\D/g, ''); }
function versaoDe(d) { return Number.isFinite(d && d.versao) ? d.versao : 0; }
function iguais(a, b) { return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b); }

/** Comparação de senha em tempo constante (hash + timingSafeEqual). */
function compararSenha(informada, secreta) {
  if (!secreta) return false;
  const h = (x) => crypto.createHash('sha256').update(String(x == null ? '' : x)).digest();
  return crypto.timingSafeEqual(h(informada), h(secreta));
}

/** Campos editáveis normalizados (whitelist — nunca toca idNumerico/deletada/versao). */
function camposNormalizados(o) {
  const nome = (o && o.nome != null ? o.nome : '').toString().trim();
  if (!nome) return null;
  const num = (v) => (v != null && v !== '' && isFinite(+v) ? +v : null);
  return {
    nome,
    endereco: o.endereco || null, cidade: o.cidade || null, estado: o.estado || null,
    telefone: o.telefone || null, mapsLink: o.mapsLink || '',
    lat: num(o.lat), lng: num(o.lng), verificada: !!o.verificada
  };
}

function publico(d) {
  const out = {};
  CAMPOS.forEach((c) => { out[c] = d[c] === undefined ? null : d[c]; });
  out.versao = versaoDe(d);
  return out;
}

function criarServico(cfg) {
  const db = cfg.db;
  const FV = cfg.FieldValue;
  const COL = cfg.colecao || 'oficinas_oficiais';
  const COL_EXC = cfg.colecaoExcluidas || '_oficinas_excluidas';
  const COL_AUD = cfg.colecaoAuditoria || '_auditoria_admin';
  const MAX_LOTE = cfg.maxPorPublicacao || 200;
  const ts = () => FV.serverTimestamp();

  async function auditar(obj) {
    try { await db.collection(COL_AUD).add(Object.assign({}, obj, { em: ts() })); } catch (_) { /* auditoria é best-effort */ }
  }

  async function atualizarUma(op, targetId) {
    const campos = camposNormalizados(op.dados || op);
    if (!campos) return { invalida: true };
    return db.runTransaction(async (tx) => {
      const ref = db.collection(COL).doc(targetId);
      const snap = await tx.get(ref);
      if (!snap.exists) return { conflito: { tipo: 'oficial_nao_encontrada', id: targetId, opId: op.opId || null } };
      const atual = snap.data() || {};
      const versaoAtual = versaoDe(atual);
      if (op.opId && atual.ultimaOperacaoId === op.opId) {
        return { ok: true, jaAplicada: true, versao: versaoAtual };       // reenvio idempotente
      }
      const base = (op.base && typeof op.base === 'object') ? op.base : null;
      const baseOk = Number.isFinite(op.versaoBase);
      if (!baseOk || op.versaoBase !== versaoAtual) {
        const alteradosPorOutro = base ? CAMPOS.filter((c) => !iguais(atual[c], base[c])) : [];
        const meus = base ? CAMPOS.filter((c) => !iguais(campos[c], base[c])) : CAMPOS.filter((c) => !iguais(campos[c], atual[c]));
        return {
          conflito: {
            tipo: baseOk ? 'versao_divergente' : 'versao_base_ausente',
            id: targetId, opId: op.opId || null,
            versaoBase: baseOk ? op.versaoBase : null, versaoAtual,
            atual: publico(atual), pendente: campos, base,
            camposAlteradosPorOutro: alteradosPorOutro,
            camposConflitantes: meus.filter((c) => alteradosPorOutro.indexOf(c) >= 0 && !iguais(campos[c], atual[c]))
          }
        };
      }
      tx.set(ref, Object.assign({}, campos, {
        versao: versaoAtual + 1, ultimaOperacaoId: op.opId || null, atualizadoEm: ts()
      }), { merge: true });
      return { ok: true, versao: versaoAtual + 1 };
    });
  }

  async function criarUma(op, id) {
    const campos = camposNormalizados(op);
    return db.runTransaction(async (tx) => {
      const ref = db.collection(COL).doc(id);
      const snap = await tx.get(ref);
      if (snap.exists) return { duplicata: { tipo: 'id_existente', existenteId: id } };
      const lapide = await tx.get(db.collection(COL_EXC).doc(id));
      if (lapide.exists) return { conflito: { tipo: 'oficialmente_excluida', id, opId: op.opId || null } };
      tx.set(ref, Object.assign({}, campos, {
        deletada: false, idNumerico: op.idNumerico != null ? op.idNumerico : (typeof op.id === 'number' ? op.id : null),
        versao: 1, ultimaOperacaoId: op.opId || null, criadoEm: ts(), atualizadoEm: ts()
      }));
      return { ok: true, versao: 1 };
    });
  }

  async function publicar(lista) {
    if (!Array.isArray(lista) || !lista.length) throw new ErroServico('invalid-argument', 'Nenhuma oficina enviada.');
    if (lista.length > MAX_LOTE) throw new ErroServico('invalid-argument', 'Limite de ' + MAX_LOTE + ' registros por publicação.');

    const snapAll = await db.collection(COL).get();
    const porId = new Map(); const porChave = new Map(); const porTel = new Map();
    snapAll.forEach((doc) => {
      const d = doc.data() || {};
      porId.set(doc.id, Object.assign({ id: doc.id }, d));
      porChave.set(chaveDup(d), doc.id);
      const t = telefoneNorm(d.telefone); if (t.length >= 8) porTel.set(t, doc.id);
    });

    const adicionadas = []; const atualizadas = []; const duplicatas = []; const conflitos = []; const ignoradas = [];
    for (const raw of lista) {
      const campos = camposNormalizados(raw && (raw.dados || raw));
      if (!campos) { ignoradas.push({ motivo: 'invalido' }); continue; }
      const oficialId = (raw._oficialId || raw.uuid || (typeof raw.id === 'string' && raw.id.length >= 16 ? raw.id : null)) || null;

      if (raw._operacao === 'atualizar') {
        let alvo = null;
        if (oficialId && porId.has(String(oficialId))) alvo = String(oficialId);
        else if (oficialId) porId.forEach((ex, id) => { if (!alvo && ex.idNumerico != null && String(ex.idNumerico) === String(oficialId)) alvo = id; });
        if (!alvo) { conflitos.push({ tipo: 'oficial_nao_encontrada', id: oficialId, opId: raw.opId || null }); continue; }
        const r = await atualizarUma(raw, alvo);
        if (r.invalida) { ignoradas.push({ motivo: 'invalido' }); continue; }
        if (r.conflito) { conflitos.push(r.conflito); continue; }
        atualizadas.push({ id: alvo, nome: campos.nome, opId: raw.opId || null, versao: r.versao, jaAplicada: !!r.jaAplicada });
        continue;
      }

      // CRIAÇÃO — detecção de duplicatas por conteúdo/telefone (vai para revisão, nunca sobrescreve)
      if (oficialId && porId.has(String(oficialId))) { duplicatas.push({ tipo: 'id_existente', candidato: campos, existenteId: String(oficialId) }); continue; }
      const k = chaveDup(campos);
      if (porChave.has(k)) { duplicatas.push({ tipo: 'conteudo_similar', candidato: campos, existenteId: porChave.get(k) }); continue; }
      const tel = telefoneNorm(campos.telefone);
      if (tel.length >= 8 && porTel.has(tel)) { duplicatas.push({ tipo: 'telefone_similar', candidato: campos, existenteId: porTel.get(tel) }); continue; }

      const id = oficialId ? String(oficialId) : db.collection(COL).doc().id;
      const r = await criarUma(Object.assign({}, raw, campos), id);
      if (r.duplicata) { duplicatas.push(Object.assign({ candidato: campos }, r.duplicata)); continue; }
      if (r.conflito) { conflitos.push(r.conflito); continue; }
      adicionadas.push({ id, nome: campos.nome, opId: raw.opId || null, localId: raw.localId != null ? raw.localId : null, versao: r.versao });
      porId.set(id, Object.assign({ id }, campos)); porChave.set(k, id); if (tel.length >= 8) porTel.set(tel, id);
    }

    await auditar({ acao: 'publicar', adicionadas: adicionadas.length, atualizadas: atualizadas.length, duplicatas: duplicatas.length, conflitos: conflitos.length });
    return {
      ok: true,
      adicionadas: adicionadas.length, atualizadas: atualizadas.length, duplicatas: duplicatas.length,
      conflitos: conflitos.length, ignoradas: ignoradas.length,
      detalheAdicionadas: adicionadas, detalheAtualizadas: atualizadas, detalheDuplicatas: duplicatas, detalheConflitos: conflitos
    };
  }

  async function excluir(id) {
    if (!id) throw new ErroServico('invalid-argument', 'id obrigatório.');
    let alvo = String(id);
    let existe = (await db.collection(COL).doc(alvo).get()).exists;
    if (!existe && isFinite(+id)) {
      const q = await db.collection(COL).where('idNumerico', '==', +id).limit(1).get();
      if (!q.empty) { alvo = q.docs[0].id; existe = true; }
    }
    if (!existe) throw new ErroServico('not-found', 'Oficina não encontrada.');
    await db.runTransaction(async (tx) => {
      const ref = db.collection(COL).doc(alvo);
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const d = snap.data() || {};
      tx.set(db.collection(COL_EXC).doc(alvo), { excluidaEm: ts(), nome: d.nome || null, idNumerico: d.idNumerico != null ? d.idNumerico : null });
      tx.delete(ref);
    });
    await auditar({ acao: 'excluir', id: alvo });
    return { ok: true, id: alvo };
  }

  async function backup() {
    const snap = await db.collection(COL).get();
    const oficinas = [];
    snap.forEach((doc) => {
      const d = doc.data() || {};
      oficinas.push({
        uuid: doc.id, id: d.idNumerico != null ? d.idNumerico : doc.id,
        nome: d.nome, endereco: d.endereco || null, cidade: d.cidade || null, estado: d.estado || null,
        telefone: d.telefone || null, mapsLink: d.mapsLink || '',
        lat: d.lat != null ? d.lat : null, lng: d.lng != null ? d.lng : null,
        verificada: !!d.verificada, versao: versaoDe(d)
      });
    });
    return { ok: true, gerado_em: new Date().toISOString(), quantidade: oficinas.length, oficinas };
  }

  return { publicar, excluir, backup };
}

module.exports = { criarServico, ErroServico, compararSenha, camposNormalizados, CAMPOS };
