/**
 * servico-admin.js — operações ADMINISTRATIVAS sobre o Firestore, executadas NO NAVEGADOR do
 * administrador (sem Cloud Functions, sem plano Blaze). Também roda no Node (testes).
 *
 * Segurança: SEM login. A senha "3003" é só uma trava de interface; o Firestore valida formato e impede
 * apagar documentos (ver regras.txt), mas não distingue o administrador de outra pessoa.
 *
 * Concorrência: cada atualização roda em db.runTransaction() (compara versaoBase × versão atual).
 * Recebe `db` (Firestore compat do navegador ou mock) por injeção.
 *
 * Regras da publicação (MERGE):
 *  - oficina nova (ID inexistente, sem conteúdo similar) → adicionada;
 *  - oficina que já existe → IGNORADA (nunca sobrescreve, nunca duplica);
 *  - nunca apaga oficinas do Firebase (exclusão oficial é operação separada: excluir()).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ServicoAdmin = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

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

  /** Campos editáveis normalizados (lista branca — nunca toca idNumerico/deletada/versao). */
  function camposNormalizados(o) {
    const nome = (o && o.nome != null ? o.nome : '').toString().trim();
    if (!nome) return null;
    const num = (v) => (v != null && v !== '' && isFinite(+v) ? +v : null);
    return {
      nome: nome.slice(0, 200),
      endereco: o.endereco ? String(o.endereco).slice(0, 300) : null,
      cidade: o.cidade ? String(o.cidade).slice(0, 120) : null,
      estado: o.estado ? String(o.estado).slice(0, 60) : null,
      telefone: o.telefone ? String(o.telefone).slice(0, 40) : null,
      mapsLink: o.mapsLink ? String(o.mapsLink).slice(0, 500) : '',
      lat: num(o.lat), lng: num(o.lng), verificada: !!o.verificada
    };
  }

  function publico(d) {
    const out = {};
    CAMPOS.forEach((c) => { out[c] = d[c] === undefined ? null : d[c]; });
    out.versao = versaoDe(d);
    return out;
  }

  /** Executa tarefas com no máximo `n` em paralelo. */
  async function emLotes(tarefas, n, executar, onProgress) {
    let proximo = 0; let feitas = 0;
    async function trabalhador() {
      while (proximo < tarefas.length) {
        const i = proximo++;
        await executar(tarefas[i], i);
        feitas++; if (onProgress) { try { onProgress(feitas, tarefas.length); } catch (_) { /* UI */ } }
      }
    }
    await Promise.all(new Array(Math.min(n, tarefas.length)).fill(0).map(trabalhador));
  }

  function criarServico(cfg) {
    const db = cfg.db;
    const FV = cfg.FieldValue;
    const COL = cfg.colecao || 'oficinas_oficiais';
    const COL_EXC = cfg.colecaoExcluidas || 'oficinas_excluidas';
    const COL_PEND = cfg.colecaoPendentes || 'oficinas_pendentes';
    const MAX_LOTE = cfg.maxPorPublicacao || 1000;
    const PARALELO = cfg.paralelo || 6;
    const ts = () => FV.serverTimestamp();

    function erroDe(e) { return { codigo: (e && e.code) || 'erro', mensagem: (e && e.message) || String(e) }; }
    const permissaoNegada = (e) => /permission-denied/.test(String((e && e.code) || ''));

    async function atualizarUma(op, targetId) {
      const campos = camposNormalizados(op.dados || op);
      if (!campos) return { invalida: true };
      return db.runTransaction(async (tx) => {
        const ref = db.collection(COL).doc(targetId);
        const snap = await tx.get(ref);
        if (!snap.exists) return { conflito: { tipo: 'oficial_nao_encontrada', id: targetId, opId: op.opId || null } };
        const lapideAtual = await tx.get(db.collection(COL_EXC).doc(targetId));
        if (lapideAtual.exists) return { conflito: { tipo: 'oficialmente_excluida', id: targetId, opId: op.opId || null } };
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
        const lapide = await tx.get(db.collection(COL_EXC).doc(id));
        if (lapide.exists) return { conflito: { tipo: 'oficialmente_excluida', id, opId: op.opId || null } };
        const snap = await tx.get(ref);
        if (snap.exists) return { duplicata: { tipo: 'id_existente', existenteId: id } };
        tx.set(ref, Object.assign({}, campos, {
          deletada: false, idNumerico: op.idNumerico != null ? op.idNumerico : null,
          versao: 1, ultimaOperacaoId: op.opId || null, criadoEm: ts(), atualizadoEm: ts()
        }));
        return { ok: true, versao: 1 };
      });
    }

    /**
     * Publicação por MESCLAGEM. `lista` = operações do core.prepararPublicacao().
     * Retorna resumo + detalhes; `erros` traz falhas por oficina (ex.: permission-denied).
     */
    async function publicar(lista, opcoes) {
      opcoes = opcoes || {};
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

      const lapides = new Set();                                     // exclusões oficiais (poucos documentos)
      try { (await db.collection(COL_EXC).get()).forEach((d) => lapides.add(d.id)); } catch (_) { /* a transação revalida */ }
      const adicionadas = []; const atualizadas = []; const duplicatas = []; const conflitos = []; const invalidas = []; const erros = [];
      const tarefas = [];

      // Fase 1 (síncrona): decide o que fazer com cada operação (dedupe também DENTRO do lote)
      for (const raw of lista) {
        const campos = camposNormalizados(raw && (raw.dados || raw));
        if (!campos) { invalidas.push({ motivo: 'invalido' }); continue; }
        const idBruto = raw._oficialId || raw.oficialId || raw.uuid || null;
        const oficialId = idBruto ? String(idBruto) : null;

        if (raw._operacao === 'atualizar') {
          let alvo = null;
          if (oficialId && porId.has(oficialId)) alvo = oficialId;
          else if (oficialId) porId.forEach((ex, id) => { if (!alvo && ex.idNumerico != null && String(ex.idNumerico) === oficialId) alvo = id; });
          if (!alvo) { conflitos.push({ tipo: 'oficial_nao_encontrada', id: oficialId, opId: raw.opId || null }); continue; }
          if (lapides.has(alvo)) { conflitos.push({ tipo: 'oficialmente_excluida', id: alvo, opId: raw.opId || null }); continue; }
          tarefas.push({ tipo: 'atualizar', raw, campos, alvo });
          continue;
        }

        if (oficialId && lapides.has(oficialId)) { conflitos.push({ tipo: 'oficialmente_excluida', id: oficialId, opId: raw.opId || null }); continue; }
        if (oficialId && porId.has(oficialId)) { duplicatas.push({ tipo: 'id_existente', candidato: campos, existenteId: oficialId, nome: campos.nome }); continue; }
        const k = chaveDup(campos);
        if (porChave.has(k)) { duplicatas.push({ tipo: 'conteudo_similar', candidato: campos, existenteId: porChave.get(k), nome: campos.nome }); continue; }
        const tel = telefoneNorm(campos.telefone);
        if (tel.length >= 8 && porTel.has(tel)) { duplicatas.push({ tipo: 'telefone_similar', candidato: campos, existenteId: porTel.get(tel), nome: campos.nome }); continue; }

        const id = oficialId || db.collection(COL).doc().id;
        porId.set(id, Object.assign({ id }, campos)); porChave.set(k, id); if (tel.length >= 8) porTel.set(tel, id);
        tarefas.push({ tipo: 'criar', raw, campos, id });
      }

      // Fase 2: grava em paralelo controlado. Permissão negada interrompe o resto (todas falhariam igual).
      let abortou = null;
      await emLotes(tarefas, PARALELO, async (t) => {
        if (abortou) return;
        try {
          if (t.tipo === 'atualizar') {
            const r = await atualizarUma(t.raw, t.alvo);
            if (r.invalida) { invalidas.push({ motivo: 'invalido' }); return; }
            if (r.conflito) { conflitos.push(r.conflito); return; }
            atualizadas.push({ id: t.alvo, nome: t.campos.nome, opId: t.raw.opId || null, versao: r.versao, jaAplicada: !!r.jaAplicada });
          } else {
            const r = await criarUma(Object.assign({}, t.raw, t.campos), t.id);
            if (r.duplicata) { duplicatas.push(Object.assign({ candidato: t.campos, nome: t.campos.nome }, r.duplicata)); return; }
            if (r.conflito) { conflitos.push(r.conflito); return; }
            adicionadas.push({ id: t.id, nome: t.campos.nome, opId: t.raw.opId || null, localId: t.raw.localId != null ? t.raw.localId : null, versao: r.versao });
          }
        } catch (e) {
          erros.push(Object.assign({ nome: t.campos.nome }, erroDe(e)));
          if (permissaoNegada(e)) abortou = e;
        }
      }, opcoes.onProgress);

      return {
        ok: erros.length === 0,
        adicionadas: adicionadas.length, atualizadas: atualizadas.length,
        duplicatas: duplicatas.length, ignoradas: duplicatas.length + invalidas.length,
        conflitos: conflitos.length, erros: erros.length,
        permissaoNegada: !!abortou,
        detalheAdicionadas: adicionadas, detalheAtualizadas: atualizadas, detalheDuplicatas: duplicatas,
        detalheConflitos: conflitos, detalheErros: erros
      };
    }

    /** Exclusão OFICIAL: grava a lápide (impede recriação e propaga aos aparelhos). O documento fica no banco, oculto. */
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
        // Sem login, as regras NÃO permitem apagar documentos: a exclusão é só a lápide, que os aparelhos obedecem.
        tx.set(db.collection(COL_EXC).doc(alvo), { excluidaEm: ts(), nome: d.nome || null });
      });
      return { ok: true, id: alvo };
    }

    /** Cópia do catálogo (somente leitura; a leitura é pública). */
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

    /* ----------------------- fila de oficinas enviadas por outros dispositivos ----------------------- */

    async function listarPendentes() {
      const snap = await db.collection(COL_PEND).where('status', '==', 'aguardando').get();
      const lista = [];
      snap.forEach((doc) => lista.push(Object.assign({ id: doc.id }, doc.data() || {})));
      lista.sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
      return lista;
    }

    /**
     * Aprova UMA oficina pendente (individual, nunca em massa):
     *  1) valida se já existe no banco oficial (ID, conteúdo, telefone);
     *  2) se não existe → adiciona ao catálogo oficial (ID oficial = idUnico do cadastro);
     *  3) só DEPOIS de gravar com sucesso, marca a pendência como processada;
     *  4) falha na publicação → a pendência continua na fila.
     * Retorna {resultado:'adicionada'|'ja_cadastrada'|'similar'|'conflito'|'erro'|'ja_processada', ...}.
     */
    async function aprovarPendente(id, opcoes) {
      opcoes = opcoes || {};
      const ref = db.collection(COL_PEND).doc(String(id));
      const snap = await ref.get();
      if (!snap.exists) throw new ErroServico('not-found', 'Pendência não encontrada (talvez já processada).');
      const p = snap.data() || {};
      if (p.status && p.status !== 'aguardando') return { resultado: 'ja_processada', id: String(id) };

      const r = await publicar([Object.assign({}, p, { _operacao: 'criar', oficialId: String(id), opId: 'aprovar-' + id })]);
      if (r.erros) return { resultado: 'erro', erro: r.detalheErros[0], id: String(id) };
      if (r.conflitos) return { resultado: 'conflito', detalhe: r.detalheConflitos[0], id: String(id) };

      if (r.adicionadas) {
        await ref.update({ status: 'aprovada', processadoEm: ts(), oficialId: String(id) });
        return { resultado: 'adicionada', id: String(id), nome: p.nome };
      }
      const dup = r.detalheDuplicatas[0] || {};
      if (dup.tipo === 'id_existente') {
        await ref.update({ status: 'ja_cadastrada', processadoEm: ts(), oficialId: dup.existenteId });
        return { resultado: 'ja_cadastrada', id: String(id), existenteId: dup.existenteId, nome: p.nome };
      }
      // conteúdo/telefone parecido com OUTRA oficina: não adiciona e NÃO tira da fila sozinho
      if (opcoes.marcarSimilarComoCadastrada) {
        await ref.update({ status: 'ja_cadastrada', processadoEm: ts(), oficialId: dup.existenteId || null });
        return { resultado: 'ja_cadastrada', id: String(id), existenteId: dup.existenteId, nome: p.nome };
      }
      return { resultado: 'similar', id: String(id), existenteId: dup.existenteId, tipo: dup.tipo, nome: p.nome };
    }

    async function descartarPendente(id) {
      await db.collection(COL_PEND).doc(String(id)).update({ status: 'descartada', processadoEm: ts() });
      return { ok: true };
    }

    return { publicar, excluir, backup, listarPendentes, aprovarPendente, descartarPendente };
  }

  return { criarServico: criarServico, ErroServico: ErroServico, camposNormalizados: camposNormalizados, CAMPOS: CAMPOS };
});
