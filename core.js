/**
 * core.js — Regras de negócio PURAS do Equipe Peças – Rotas.
 *
 * Sem DOM, sem localStorage, sem Firebase. Funciona no navegador
 * (window.EquipecasCore) e no Node (require('./core.js')), o que permite
 * testar o código REAL do projeto.
 *
 * Contém:
 *  - normalização de oficinas;
 *  - backup completo versionado (criar / interpretar);
 *  - restauração (substituir / mesclar) com REMAPEAMENTO de IDs e rotas;
 *  - exclusão local persistente (ocultação) de oficinas oficiais;
 *  - aplicação do catálogo oficial (sincronização) sem desfazer ações locais;
 *  - alterações pendentes com versão-base (controle otimista de concorrência);
 *  - verificação de integridade referencial.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EquipecasCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const APP_VERSION = '4.0.0';
  const BACKUP_VERSION = 2;
  const CAMPOS_EDITAVEIS = ['nome', 'endereco', 'cidade', 'estado', 'telefone', 'mapsLink', 'lat', 'lng', 'verificada'];
  const ROTULOS_CAMPOS = {
    nome: 'Nome', endereco: 'Endereço', cidade: 'Cidade', estado: 'Estado', telefone: 'Telefone',
    mapsLink: 'Link do mapa', lat: 'Latitude', lng: 'Longitude', verificada: 'Verificada'
  };

  /* ------------------------------------------------------------------ util */
  function clonar(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
  function agoraISO() { return new Date().toISOString(); }
  function gerarId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  function normTexto(s) {
    return (s == null ? '' : String(s)).toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  }
  function chaveConteudo(o) {
    return normTexto(o.nome) + '|' + normTexto(o.endereco) + '|' + normTexto(o.cidade);
  }
  function conteudoForte(o) { return !!(normTexto(o.endereco) || normTexto(o.cidade)); }
  function maxIdNumerico(lista) {
    return (lista || []).reduce(function (m, o) {
      return (o && typeof o.id === 'number' && isFinite(o.id)) ? Math.max(m, o.id) : m;
    }, 0);
  }
  function ehObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }

  /* ------------------------------------------------------- normalização */
  function normalizarOficina(o) {
    if (!o || typeof o !== 'object') return null;
    const latRaw = o.lat != null && o.lat !== '' ? Number(o.lat) : (o.latitude != null && o.latitude !== '' ? Number(o.latitude) : null);
    const lngRaw = (o.lng != null && o.lng !== '') ? Number(o.lng)
      : ((o.lon != null && o.lon !== '') ? Number(o.lon)
        : ((o.longitude != null && o.longitude !== '') ? Number(o.longitude) : null));
    const nome = o.nome != null ? String(o.nome) : (o.name != null ? String(o.name) : '');
    if (!nome.trim() && !o.id && !o.uuid) return null;

    let uuid = o.uuid || null;
    if (!uuid && typeof o.id === 'string' && o.id.length >= 20) uuid = o.id;

    const out = {
      id: o.id != null ? o.id : null,
      uuid: uuid,
      oficialId: o.oficialId != null ? o.oficialId : (o.origem === 'pendente' ? uuid : null),
      origem: o.origem || (o._oficial ? 'oficial' : null),
      nome: nome,
      endereco: o.endereco != null ? o.endereco : null,
      cidade: o.cidade != null ? o.cidade : null,
      estado: o.estado != null ? o.estado : null,
      telefone: o.telefone != null ? o.telefone : null,
      mapsLink: o.mapsLink != null ? o.mapsLink : (o.maps_link != null ? o.maps_link : ''),
      lat: Number.isFinite(latRaw) ? latRaw : null,
      lng: Number.isFinite(lngRaw) ? lngRaw : null,
      verificada: !!o.verificada,
      fotoDataUrl: o.fotoDataUrl || o.foto || null,
      deletada: !!o.deletada,
      versao: (o.versao != null && o.versao !== '' && Number.isFinite(+o.versao)) ? +o.versao : null,
      atualizadoEm: o.atualizadoEm || o.atualizado_em || null,
      criadoEm: o.criadoEm || o.criado_em || null
    };
    // Preserva campos desconhecidos (backups antigos / futuros)
    Object.keys(o).forEach(function (k) {
      if (!(k in out) && ['name', 'maps_link', 'latitude', 'longitude', 'lon', 'foto', 'atualizado_em', 'criado_em'].indexOf(k) < 0) out[k] = o[k];
    });
    return out;
  }

  /** Oficial = possui UUID (id do documento no Firestore). */
  function ehOficial(o) { return !!(o && o.uuid); }

  /* ---------------------------------------------- identificação única (idUnico) */
  /**
   * Toda oficina LOCAL recebe um `idUnico` (UUID) estável. Ele vira o ID do documento quando a
   * oficina é publicada/aprovada, o que torna publicação e sincronização IDEMPOTENTES (sem duplicar).
   * `uuid` continua significando "documento oficial no Firestore".
   */
  function garantirIdsUnicos(oficinas, gerar) {
    const g = gerar || gerarId; let mudou = false;
    const out = (oficinas || []).map(function (o) {
      if (o && !o.uuid && !o.idUnico) { mudou = true; return Object.assign({}, o, { idUnico: g() }); }
      return o;
    });
    return { oficinas: out, mudou: mudou };
  }

  /** Dados enviados à coleção `oficinas_pendentes` (sem foto: documentos pequenos). */
  function montarPendenteEnvio(of, meta) {
    meta = meta || {};
    const c = extrairCampos(of);
    return {
      idUnico: String(of.idUnico), nome: c.nome, endereco: c.endereco, cidade: c.cidade, estado: c.estado,
      telefone: c.telefone, mapsLink: c.mapsLink || '', lat: c.lat, lng: c.lng, verificada: !!c.verificada,
      dispositivo: meta.dispositivo ? String(meta.dispositivo).slice(0, 64) : null,
      appVersion: APP_VERSION, status: 'aguardando'
    };
  }

  const MAX_TENTATIVAS_ENVIO = 5;
  /** Oficinas criadas neste aparelho (após este recurso) que ainda não chegaram à fila de verificação. */
  function oficinasParaVerificacao(oficinas) {
    return (oficinas || []).filter(function (o) {
      return o && !o.uuid && !o.deletada && o.aguardaEnvioVerificacao === true && o.idUnico &&
        (o.tentativasVerificacao || 0) < MAX_TENTATIVAS_ENVIO;
    });
  }
  /** resultado: 'enviada' | 'falhou' */
  function registrarEnvioVerificacao(oficinas, idUnico, resultado, agora) {
    return (oficinas || []).map(function (o) {
      if (!o || o.idUnico !== idUnico) return o;
      const c = Object.assign({}, o);
      if (resultado === 'enviada') { c.aguardaEnvioVerificacao = false; c.enviadaVerificacaoEm = agora || agoraISO(); }
      else c.tentativasVerificacao = (o.tentativasVerificacao || 0) + 1;
      return c;
    });
  }

  /* ------------------------------------------------------------ snapshots */
  function criarSnapshotParada(of, agora) {
    return {
      id: of.id, uuid: of.uuid || null, nome: of.nome || '',
      endereco: of.endereco || null, cidade: of.cidade || null, estado: of.estado || null,
      telefone: of.telefone || null, mapsLink: of.mapsLink || '',
      lat: of.lat != null ? of.lat : null, lng: of.lng != null ? of.lng : null,
      _snapshotOficina: true, _snapshotEm: agora || agoraISO()
    };
  }

  /** Devolve NOVO array de rotas com snapshot da oficina nas rotas que a usam. */
  function preservarSnapshotNasRotas(rotas, of, agora) {
    const novas = clonar(rotas || []);
    if (!of) return novas;
    const snap = criarSnapshotParada(of, agora);
    novas.forEach(function (r) {
      if (!r) return;
      const usa = (r.oficinaIds || []).some(function (oid) { return oid === of.id || (of.uuid && oid === of.uuid); });
      if (!usa) return;
      if (!Array.isArray(r.paradasSnapshot)) r.paradasSnapshot = [];
      const idx = r.paradasSnapshot.findIndex(function (s) {
        return s && (s.id === of.id || (of.uuid && s.uuid === of.uuid));
      });
      if (idx >= 0) r.paradasSnapshot[idx] = snap; else r.paradasSnapshot.push(snap);
    });
    return novas;
  }

  /* ------------------------------------------------------- pendentes */
  function extrairCampos(o) {
    const out = {};
    CAMPOS_EDITAVEIS.forEach(function (c) {
      let v = o ? o[c] : undefined;
      if (v === undefined) v = null;
      if (c === 'verificada') v = !!v;
      out[c] = v;
    });
    return out;
  }
  /** Campos (inclui foto local) de um pendente — aceita formato legado (plano) e novo ({dados}). */
  function camposDoPendente(p) {
    const d = (p && ehObj(p.dados)) ? p.dados : (p || {});
    const out = {};
    CAMPOS_EDITAVEIS.concat(['fotoDataUrl']).forEach(function (c) {
      if (Object.prototype.hasOwnProperty.call(d, c) && d[c] !== undefined) out[c] = d[c];
    });
    return out;
  }
  function iguais(a, b) { return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b); }

  /**
   * Registra/atualiza alteração pendente de oficina OFICIAL.
   * - 1ª edição: grava versaoBase (versão do servidor que originou a edição) e
   *   base (campos originais). Edições seguintes PRESERVAM versaoBase/base.
   * Retorna NOVO mapa de pendentes.
   */
  function registrarPendente(pendentes, oficialAtual, dados, opts) {
    opts = opts || {};
    const agora = opts.agora || agoraISO();
    const uuid = String(oficialAtual.uuid || oficialAtual.oficialId);
    const mapa = Object.assign({}, pendentes || {});
    const ant = mapa[uuid];
    const versaoBase = ant
      ? (ant.versaoBase !== undefined ? ant.versaoBase : null)
      : (Number.isFinite(oficialAtual.versao) ? oficialAtual.versao : null);
    const base = (ant && ant.base) ? ant.base : (ant ? null : extrairCampos(oficialAtual));
    const dadosNovos = extrairCampos(oficialAtual);
    CAMPOS_EDITAVEIS.forEach(function (c) {      // só sobrescreve campos realmente informados
      if (dados && Object.prototype.hasOwnProperty.call(dados, c) && dados[c] !== undefined) dadosNovos[c] = c === 'verificada' ? !!dados[c] : dados[c];
    });
    if (dados && dados.fotoDataUrl !== undefined) dadosNovos.fotoDataUrl = dados.fotoDataUrl;
    else if (oficialAtual.fotoDataUrl) dadosNovos.fotoDataUrl = oficialAtual.fotoDataUrl;
    mapa[uuid] = {
      oficialId: uuid, uuid: uuid,
      opId: (opts.gerarId || gerarId)(),
      versaoBase: versaoBase,
      base: base,
      dados: dadosNovos,
      editadoEm: agora,
      marcadoEm: ant && ant.marcadoEm ? ant.marcadoEm : agora
    };
    return mapa;
  }

  function diffCampos(a, b) {
    const out = [];
    CAMPOS_EDITAVEIS.forEach(function (c) {
      if (!iguais(a ? a[c] : null, b ? b[c] : null)) out.push(c);
    });
    return out;
  }

  /* ------------------------------------------------- exclusão local */
  function encontrarOficina(oficinas, ref) {
    return (oficinas || []).find(function (o) { return o.id === ref || (o.uuid && o.uuid === ref); }) || null;
  }

  /**
   * Exclusão LOCAL (somente este dispositivo). Nunca toca o catálogo oficial.
   * Oficial → registra em exclusoesLocais (persistente, chave = UUID).
   * Local   → vai para a lixeira (deletada = true).
   */
  function excluirLocalmente(estado, exclusoes, ref, opts) {
    opts = opts || {};
    const agora = opts.agora || agoraISO();
    const oficinas = clonar(estado.oficinas || []);
    const of = encontrarOficina(oficinas, ref);
    if (!of) return { ok: false, erro: 'nao_encontrada' };
    const rotas = preservarSnapshotNasRotas(estado.rotas || [], of, agora);
    const ex = Object.assign({}, exclusoes || {});
    let tipo = 'local_lixeira';
    if (of.uuid) {
      ex[String(of.uuid)] = { uuid: String(of.uuid), nome: of.nome || '', excluidoEm: agora };
      tipo = 'oficial_oculta';
    }
    of.deletada = true;
    if (of.uuid) of.ocultaLocalmente = true;
    return { ok: true, tipo: tipo, estado: Object.assign({}, estado, { oficinas: oficinas, rotas: rotas }), exclusoesLocais: ex };
  }

  function restaurarLocalmente(estado, exclusoes, ref) {
    const oficinas = clonar(estado.oficinas || []);
    const of = encontrarOficina(oficinas, ref);
    if (!of) return { ok: false, erro: 'nao_encontrada' };
    const ex = Object.assign({}, exclusoes || {});
    if (of.uuid) delete ex[String(of.uuid)];
    of.deletada = false;
    delete of.ocultaLocalmente;
    return { ok: true, estado: Object.assign({}, estado, { oficinas: oficinas }), exclusoesLocais: ex };
  }

  /** Após exclusão OFICIAL bem-sucedida no servidor: remove do catálogo local, preservando snapshots. */
  function aplicarExclusaoOficial(estado, pendentes, exclusoes, uuid, opts) {
    const agora = (opts && opts.agora) || agoraISO();
    const of = encontrarOficina(estado.oficinas || [], uuid);
    const rotas = of ? preservarSnapshotNasRotas(estado.rotas || [], of, agora) : clonar(estado.rotas || []);
    const oficinas = clonar((estado.oficinas || []).filter(function (o) { return !(o.uuid && of && o.uuid === of.uuid) && o !== of; }));
    const pend = Object.assign({}, pendentes || {}); delete pend[String(uuid)];
    const ex = Object.assign({}, exclusoes || {}); delete ex[String(uuid)];
    return { estado: Object.assign({}, estado, { oficinas: oficinas, rotas: rotas }), pendentes: pend, exclusoesLocais: ex };
  }

  /* ---------------------------------------------- sincronização (catálogo) */
  function assinaturaLista(lista) {
    return JSON.stringify((lista || []).map(function (o) {
      const c = Object.assign({}, o); delete c.fotoDataUrl; return c;
    }));
  }

  /**
   * Aplica o catálogo oficial recebido do Firebase ao estado local SEM desfazer
   * ações locais: exclusões locais, pendentes, oficinas locais, fotos e snapshots.
   * Função PURA: devolve novo estado + exclusoesLocais (podem ganhar migrações).
   */
  function aplicarCatalogoOficial(estado, listaNuvem, ctx, opts) {
    opts = opts || {}; ctx = ctx || {};
    const pendentes = ctx.pendentes || {};
    const exclusoes = Object.assign({}, ctx.exclusoesLocais || {});
    const excluidasOficialmente = new Set((ctx.excluidasOficialmente || []).map(String));
    const agora = opts.agora || agoraISO();
    const prevAll = Array.isArray(estado.oficinas) ? estado.oficinas : [];
    const avisos = [];
    let rotas = clonar(estado.rotas || []);

    const nuvem = (listaNuvem || []).map(normalizarOficina).filter(Boolean).map(function (o) {
      o.origem = 'oficial'; if (!o.uuid) o.uuid = String(o.id); return o;
    }).filter(function (o) { return !excluidasOficialmente.has(String(o.uuid)); });   // com lápide = excluída oficialmente (o documento permanece oculto)

    const prevOficiais = prevAll.filter(ehOficial);
    const prevPorUuid = new Map();
    prevOficiais.forEach(function (o) { prevPorUuid.set(String(o.uuid), o); });
    const uuidsNuvem = new Set(nuvem.map(function (o) { return String(o.uuid); }));

    // Locais: sem UUID. Uma local cujo idUnico coincide com um documento oficial FOI publicada/aprovada:
    // ela é ADOTADA pelo registro oficial (mesmo ID local → rotas intactas), sem duplicar.
    const locaisTodas = prevAll.filter(function (o) { return !ehOficial(o); }).map(function (o) {
      const c = clonar(o); c.origem = 'local'; return c;
    });
    const adotadas = new Map();      // uuid oficial → local adotada
    locaisTodas.forEach(function (o) {
      if (o.idUnico && uuidsNuvem.has(String(o.idUnico)) && !prevPorUuid.has(String(o.idUnico))) adotadas.set(String(o.idUnico), o);
    });
    const locais = locaisTodas.filter(function (o) { return !(o.idUnico && adotadas.get(String(o.idUnico)) === o); });

    const usados = new Set();
    locais.forEach(function (o) { if (o.id != null) usados.add(String(o.id)); });
    nuvem.forEach(function (c) {
      const prev = prevPorUuid.get(String(c.uuid)) || adotadas.get(String(c.uuid));
      if (prev && prev.id != null) { c._idFinal = prev.id; usados.add(String(prev.id)); }
    });
    nuvem.forEach(function (c) {
      if (c._idFinal !== undefined) return;
      let cand = c.id;
      if (cand == null || usados.has(String(cand))) {
        if (cand != null) avisos.push({ tipo: 'id_oficial_colidiu', uuid: c.uuid, idOriginal: cand });
        cand = c.uuid; // UUID nunca colide com IDs numéricos locais
      }
      c._idFinal = cand; usados.add(String(cand));
    });

    const finais = nuvem.map(function (c) {
      const prev = prevPorUuid.get(String(c.uuid)) || adotadas.get(String(c.uuid));
      const o = Object.assign({}, c, { id: c._idFinal });
      delete o._idFinal;
      if (prev) {
        if (prev.fotoDataUrl) o.fotoDataUrl = prev.fotoDataUrl;          // fotos são locais
        if (prev.criadoEm && !o.criadoEm) o.criadoEm = prev.criadoEm;
      }
      const p = pendentes[String(c.uuid)];
      if (p) {
        Object.assign(o, camposDoPendente(p));
        o.origem = 'pendente'; o.oficialId = c.uuid;
        o.divergente = !(p.versaoBase !== undefined && p.versaoBase !== null && p.versaoBase === c.versao);
      }
      // Exclusão local persistente (+ migração de exclusões feitas antes do mapa existir)
      if (!exclusoes[String(c.uuid)] && prev && prev.deletada && !c.deletada) {
        exclusoes[String(c.uuid)] = { uuid: String(c.uuid), nome: prev.nome || c.nome, excluidoEm: agora, migrada: true };
      }
      if (exclusoes[String(c.uuid)]) { o.deletada = true; o.ocultaLocalmente = true; }
      return o;
    });

    // NUNCA apaga por "ausência" na consulta (resposta parcial/cache não pode destruir dados locais).
    // Só remove a cópia oficial local quando o servidor registrou a EXCLUSÃO OFICIAL (lápide) daquele UUID;
    // mesmo assim o snapshot é preservado nas rotas.
    const removidas = []; const mantidas = [];
    prevOficiais.forEach(function (o) {
      if (uuidsNuvem.has(String(o.uuid))) return;
      if (excluidasOficialmente.has(String(o.uuid))) {
        rotas = preservarSnapshotNasRotas(rotas, o, agora);
        removidas.push({ uuid: o.uuid, nome: o.nome });
      } else mantidas.push(clonar(o));
    });

    const oficinas = finais.concat(mantidas, locais);
    const mudou = assinaturaLista(prevAll) !== assinaturaLista(oficinas);
    const maxId = maxIdNumerico(oficinas);
    const proximoIdOficina = Math.max(estado.proximoIdOficina || 1, maxId + 1);
    return {
      estado: Object.assign({}, estado, { oficinas: oficinas, rotas: rotas, proximoIdOficina: proximoIdOficina }),
      exclusoesLocais: exclusoes, mudou: mudou, avisos: avisos, removidasOficialmente: removidas,
      adotadas: Array.from(adotadas.keys())
    };
  }

  /* ---------------------------------------------------------- integridade */
  function verificarIntegridade(estado, aux) {
    aux = aux || {};
    const erros = []; const avisos = [];
    const oficinas = estado.oficinas || []; const rotas = estado.rotas || [];
    const ids = new Map(); const uuids = new Map();
    oficinas.forEach(function (o) {
      const k = String(o.id);
      if (o.id == null) erros.push({ tipo: 'oficina_sem_id', nome: o.nome });
      if (ids.has(k)) erros.push({ tipo: 'id_duplicado', id: o.id, nomes: [ids.get(k).nome, o.nome] });
      else ids.set(k, o);
      if (o.uuid) {
        if (uuids.has(String(o.uuid))) erros.push({ tipo: 'uuid_duplicado', uuid: o.uuid });
        uuids.set(String(o.uuid), o);
      }
    });
    rotas.forEach(function (r) {
      const snaps = Array.isArray(r.paradasSnapshot) ? r.paradasSnapshot : [];
      (r.oficinaIds || []).forEach(function (ref) {
        const of = oficinas.find(function (o) { return o.id === ref || (o.uuid && o.uuid === ref); });
        const sn = snaps.find(function (s) { return s && (s.id === ref || (s.uuid && s.uuid === ref)); });
        if (!of && !sn) { avisos.push({ tipo: 'referencia_orfa', rota: r.id, ref: ref }); return; }
        if (of && sn && of.uuid && sn.uuid && of.uuid !== sn.uuid) {
          erros.push({ tipo: 'referencia_identidade_divergente', rota: r.id, ref: ref, oficina: of.uuid, snapshot: sn.uuid });
        } else if (of && sn && !(of.uuid && sn.uuid) && normTexto(of.nome) !== normTexto(sn.nome)) {
          avisos.push({ tipo: 'nome_diverge_do_snapshot', rota: r.id, ref: ref, atual: of.nome, snapshot: sn.nome });
        }
      });
    });
    Object.keys(aux.pendentes || {}).forEach(function (k) {
      if (!uuids.has(String(k))) avisos.push({ tipo: 'pendente_sem_oficina', uuid: k });
    });
    return { ok: erros.length === 0, erros: erros, avisos: avisos };
  }

  /* ----------------------------------------------------------------- backup */
  function criarBackupCompleto(estado, aux, opts) {
    aux = aux || {}; opts = opts || {};
    const oficinas = estado.oficinas || []; const rotas = estado.rotas || [];
    const pendentes = aux.pendentes || {}; const exclusoes = aux.exclusoesLocais || {};
    return {
      backupVersion: BACKUP_VERSION,
      tipo: 'local_completo',
      createdAt: opts.agora || agoraISO(),
      appVersion: APP_VERSION,
      resumo: {
        oficinas: oficinas.length, rotas: rotas.length,
        pendentes: Object.keys(pendentes).length,
        exclusoesLocais: Object.keys(exclusoes).length,
        fotos: oficinas.filter(function (o) { return !!o.fotoDataUrl; }).length
      },
      payload: {
        proximoIdOficina: estado.proximoIdOficina, proximoIdRota: estado.proximoIdRota,
        oficinas: clonar(oficinas), rotas: clonar(rotas),
        pendentes: clonar(pendentes), exclusoesLocais: clonar(exclusoes),
        usosMapbox: clonar(aux.usosMapbox || null),
        preferencias: clonar(aux.preferencias || null),
        desconhecidos: clonar(aux.desconhecidos || null)
      }
    };
  }

  function normalizarRota(r) {
    if (!ehObj(r)) return null;
    const out = clonar(r);
    out.nome = r.nome || ('Rota ' + r.id);
    out.oficinaIds = Array.isArray(r.oficinaIds) ? r.oficinaIds.slice() : [];
    out.enderecosExtras = Array.isArray(r.enderecosExtras) ? clonar(r.enderecosExtras) : [];
    out.paradasSnapshot = Array.isArray(r.paradasSnapshot) ? clonar(r.paradasSnapshot) : [];
    out.otimizada = !!r.otimizada;
    out.distancia = r.distancia != null ? r.distancia : null;
    out.mapsUrl = r.mapsUrl || null;
    out.algoritmo = r.algoritmo || null;
    return out;
  }

  function normalizarExclusoes(x) {
    const out = {};
    if (Array.isArray(x)) x.forEach(function (e) {
      const u = typeof e === 'string' ? e : (e && e.uuid);
      if (u) out[String(u)] = ehObj(e) ? Object.assign({}, e, { uuid: String(u) }) : { uuid: String(u), nome: '', excluidoEm: null };
    });
    else if (ehObj(x)) Object.keys(x).forEach(function (k) {
      const e = x[k]; const u = (e && e.uuid) || k;
      out[String(u)] = ehObj(e) ? Object.assign({}, e, { uuid: String(u) }) : { uuid: String(u), nome: '', excluidoEm: null };
    });
    return out;
  }

  /**
   * Interpreta qualquer formato de backup: array legado, objeto legado (v1) e v2.
   * pack.pendentes / pack.exclusoesLocais === null  ⇒ o arquivo NÃO continha essas estruturas
   * (backups antigos) — o estado atual desses itens é preservado na restauração.
   */
  function interpretarBackup(json) {
    const erros = []; const avisos = [];
    if (!json || typeof json !== 'object') return { ok: false, erros: [{ tipo: 'arquivo_invalido' }], avisos: avisos, pack: null };
    let versao = 0; let origemFormato = 'legado-objeto'; let p = json; const desconhecidos = {};

    if (Array.isArray(json)) { origemFormato = 'legado-array'; p = { oficinas: json }; }
    else if (json.backupVersion !== undefined) {
      versao = Number(json.backupVersion);
      if (!Number.isFinite(versao) || versao < 1) return { ok: false, erros: [{ tipo: 'versao_invalida', valor: json.backupVersion }], avisos: avisos, pack: null };
      if (versao > BACKUP_VERSION) return { ok: false, erros: [{ tipo: 'versao_futura', versao: versao, suportada: BACKUP_VERSION }], avisos: avisos, pack: null };
      if (!ehObj(json.payload)) return { ok: false, erros: [{ tipo: 'payload_ausente' }], avisos: avisos, pack: null };
      p = json.payload; origemFormato = 'v' + versao;
      ['tipo', 'createdAt', 'appVersion', 'resumo', 'payload', 'backupVersion'].forEach(function () { });
      Object.keys(json).forEach(function (k) {
        if (['backupVersion', 'tipo', 'createdAt', 'appVersion', 'resumo', 'payload'].indexOf(k) < 0) desconhecidos['_raiz_' + k] = json[k];
      });
    }

    const CONHECIDOS = ['oficinas', 'rotas', 'proximoIdOficina', 'proximoIdRota', 'pendentes', 'exclusoesLocais',
      'usosMapbox', 'preferencias', 'desconhecidos', 'salvo_em', 'gerado_em', 'tipo', 'quantidade'];
    Object.keys(p).forEach(function (k) { if (CONHECIDOS.indexOf(k) < 0) desconhecidos[k] = p[k]; });
    if (ehObj(p.desconhecidos)) Object.assign(desconhecidos, p.desconhecidos);

    const listaOf = Array.isArray(p.oficinas) ? p.oficinas : [];
    const oficinas = [];
    listaOf.forEach(function (o, i) {
      const n = normalizarOficina(o);
      if (!n) { avisos.push({ tipo: 'oficina_invalida_ignorada', indice: i }); return; }
      if (!n.origem) n.origem = n.uuid ? 'oficial' : 'local';
      if (!n.uuid) n.origem = 'local';
      oficinas.push(n);
    });

    const temRotas = Array.isArray(p.rotas) && (versao >= 2 || p.rotas.length > 0);
    const rotas = [];
    (Array.isArray(p.rotas) ? p.rotas : []).forEach(function (r, i) {
      const n = normalizarRota(r);
      if (!n) { avisos.push({ tipo: 'rota_invalida_ignorada', indice: i }); return; }
      rotas.push(n);
    });

    let pendentes = null;
    if (ehObj(p.pendentes)) {
      pendentes = {};
      Object.keys(p.pendentes).forEach(function (k) {
        const v = p.pendentes[k];
        if (!ehObj(v)) { avisos.push({ tipo: 'pendente_invalido_ignorado', chave: k }); return; }
        const uuid = String(v.uuid || v.oficialId || k);
        pendentes[uuid] = clonar(v);
        pendentes[uuid].oficialId = uuid;
      });
    }
    const exclusoesLocais = (p.exclusoesLocais !== undefined && p.exclusoesLocais !== null) ? normalizarExclusoes(p.exclusoesLocais) : null;

    // Valida resumo (v2)
    if (ehObj(json.resumo)) {
      if (json.resumo.oficinas !== undefined && json.resumo.oficinas !== listaOf.length) avisos.push({ tipo: 'resumo_oficinas_diverge', esperado: json.resumo.oficinas, lido: listaOf.length });
      if (json.resumo.rotas !== undefined && json.resumo.rotas !== rotas.length) avisos.push({ tipo: 'resumo_rotas_diverge', esperado: json.resumo.rotas, lido: rotas.length });
      if (json.resumo.pendentes !== undefined && json.resumo.pendentes !== Object.keys(pendentes || {}).length) avisos.push({ tipo: 'resumo_pendentes_diverge' });
    }

    return {
      ok: true, erros: erros, avisos: avisos,
      formato: { versao: versao, origem: origemFormato, appVersion: json.appVersion || null, createdAt: json.createdAt || p.salvo_em || p.gerado_em || null },
      pack: {
        oficinas: oficinas, rotas: rotas, temRotas: temRotas,
        proximoIdOficina: Number.isFinite(p.proximoIdOficina) ? +p.proximoIdOficina : null,
        proximoIdRota: Number.isFinite(p.proximoIdRota) ? +p.proximoIdRota : null,
        pendentes: pendentes, exclusoesLocais: exclusoesLocais,
        usosMapbox: p.usosMapbox || null, preferencias: p.preferencias || null,
        desconhecidos: Object.keys(desconhecidos).length ? desconhecidos : null
      }
    };
  }

  /* --------------------------------------------- remapeamento de rotas */
  /**
   * Remapeia UMA rota usando um resolvedor de referências.
   * resolver(ref, rota) → {tipo:'oficina', id} | {tipo:'snapshot'} | {tipo:'ambigua', motivo} | {tipo:'ausente'}
   * Nunca substitui snapshots históricos por dados atuais; refs sem resolução viram
   * snapshot (ou parada-placeholder visível) com ID sentinela que não colide com nada.
   */
  function remapearRota(r, resolver, rotaIdFinal) {
    const nova = clonar(r);
    const snaps = Array.isArray(nova.paradasSnapshot) ? nova.paradasSnapshot : [];
    const usadas = new Set(); const pendencias = []; const novosSnaps = []; const refMap = {};
    const novosRefs = (nova.oficinaIds || []).map(function (ref) {
      const res = resolver(ref, r) || { tipo: 'ausente' };
      if (res.tipo === 'oficina') {
        refMap[String(ref)] = res.id;
        snaps.forEach(function (s, i) {
          if (s && String(s.id) === String(ref) && !usadas.has(i) && (!s.uuid || !res.uuid || s.uuid === res.uuid)) {
            usadas.add(i); const c = clonar(s); c.id = res.id; novosSnaps.push(c);
          }
        });
        return res.id;
      }
      const sent = 'snap-' + rotaIdFinal + '-' + String(ref);
      refMap[String(ref)] = sent;
      const cands = snaps.map(function (s, i) { return { s: s, i: i }; })
        .filter(function (x) { return x.s && !usadas.has(x.i) && (String(x.s.id) === String(ref) || (x.s.uuid && String(x.s.uuid) === String(ref))); });
      if (res.tipo === 'snapshot' && cands.length >= 1) {
        usadas.add(cands[0].i); const c = clonar(cands[0].s); c.id = sent; c._remapeadoDe = ref; novosSnaps.push(c);
        return sent;
      }
      if (res.tipo === 'ambigua' && cands.length === 1) {
        // única evidência histórica inequívoca (snapshot) — usada como histórico, mas registrada para revisão
        usadas.add(cands[0].i); const c = clonar(cands[0].s); c.id = sent; c._remapeadoDe = ref; novosSnaps.push(c);
        pendencias.push({ tipo: 'referencia_ambigua_usando_snapshot', rota: r.id, ref: ref, motivo: res.motivo });
        return sent;
      }
      novosSnaps.push({
        id: sent, nome: 'Parada não identificada (ID original ' + ref + ')', endereco: null, cidade: null, estado: null,
        telefone: null, mapsLink: '', lat: null, lng: null, _snapshotOficina: true, _naoResolvida: true, _remapeadoDe: ref
      });
      pendencias.push({ tipo: res.tipo === 'ambigua' ? 'referencia_ambigua' : 'referencia_nao_resolvida', rota: r.id, ref: ref, motivo: res.motivo || 'sem_correspondencia' });
      return sent;
    });
    snaps.forEach(function (s, i) {
      if (usadas.has(i) || !s) return;
      const c = clonar(s); c.id = 'snap-' + rotaIdFinal + '-' + String(s.id) + '-h' + i; c._remapeadoDe = s.id; novosSnaps.push(c);
    });
    nova.oficinaIds = novosRefs; nova.paradasSnapshot = novosSnaps;
    return { rota: nova, pendencias: pendencias, refMap: refMap };
  }

  /** Re-ancora rotas existentes quando o catálogo é substituído (restaurar só-oficinas). */
  function reancorarRotas(rotas, oficinasAntigas, oficinasNovas) {
    const pend = []; const out = [];
    (rotas || []).forEach(function (r) {
      const res = remapearRota(r, function (ref) {
        const m = (oficinasAntigas || []).filter(function (o) { return String(o.id) === String(ref) || (o.uuid && String(o.uuid) === String(ref)); });
        if (m.length === 0) return { tipo: 'ausente' };
        if (m.length > 1) return { tipo: 'ambigua', motivo: 'id_duplicado_no_catalogo_anterior' };
        const antiga = m[0]; let nova = null;
        if (antiga.uuid) nova = (oficinasNovas || []).find(function (n) { return n.uuid && n.uuid === antiga.uuid; });
        else {
          const c = (oficinasNovas || []).filter(function (n) { return chaveConteudo(n) === chaveConteudo(antiga) && conteudoForte(antiga); });
          if (c.length === 1) nova = c[0];
        }
        if (nova) return { tipo: 'oficina', id: nova.id, uuid: nova.uuid };
        // não existe no novo catálogo: guarda snapshot da antiga
        return { tipo: 'snapshot', _antiga: antiga };
      }, r.id);
      // garante snapshot a partir da oficina antiga quando a rota não tinha
      res.rota.oficinaIds.forEach(function (nid, i) {
        if (typeof nid === 'string' && nid.indexOf('snap-') === 0) {
          const origRef = r.oficinaIds[i];
          const antiga = (oficinasAntigas || []).find(function (o) { return String(o.id) === String(origRef) || (o.uuid && String(o.uuid) === String(origRef)); });
          const idx = res.rota.paradasSnapshot.findIndex(function (s) { return s.id === nid; });
          if (antiga && (idx < 0 || res.rota.paradasSnapshot[idx]._naoResolvida)) {
            const sn = criarSnapshotParada(antiga); sn.id = nid; sn._remapeadoDe = origRef;
            if (idx >= 0) res.rota.paradasSnapshot[idx] = sn; else res.rota.paradasSnapshot.push(sn);
            res.pendencias = res.pendencias.filter(function (p) { return p.ref !== origRef; });
          }
        }
      });
      out.push(res.rota); res.pendencias.forEach(function (p) { pend.push(p); });
    });
    return { rotas: out, pendencias: pend };
  }

  /* --------------------------------------------------------- restauração */
  function finalizarRestauracao(estado, aux, relatorio) {
    const maxOf = maxIdNumerico(estado.oficinas);
    const maxRt = (estado.rotas || []).reduce(function (m, r) { return typeof r.id === 'number' ? Math.max(m, r.id) : m; }, 0);
    estado.proximoIdOficina = Math.max(estado.proximoIdOficina || 1, maxOf + 1);
    estado.proximoIdRota = Math.max(estado.proximoIdRota || 1, maxRt + 1);
    const integ = verificarIntegridade(estado, aux);
    return { ok: integ.ok, estado: estado, pendentes: aux.pendentes, exclusoesLocais: aux.exclusoesLocais, relatorio: relatorio, integridade: integ, erros: integ.erros };
  }

  function atribuirIdsFaltantes(oficinas, contador) {
    const usados = new Set(oficinas.filter(function (o) { return o.id != null; }).map(function (o) { return String(o.id); }));
    let prox = contador;
    oficinas.forEach(function (o) {
      if (o.id == null) { while (usados.has(String(prox))) prox++; o.id = prox; usados.add(String(prox)); prox++; }
    });
    return prox;
  }

  /** SUBSTITUIR TUDO. Nunca publica nada. Não perde pendentes existentes quando o arquivo não os traz. */
  function restaurarSubstituir(atual, auxAtual, pack) {
    auxAtual = auxAtual || {};
    const oficinas = clonar(pack.oficinas);
    const estado = { oficinas: oficinas, rotas: [], proximoIdOficina: atual.proximoIdOficina || 1, proximoIdRota: atual.proximoIdRota || 1 };
    const rel = { modo: 'substituir', pendencias: [], mapaIds: [] };
    if (Number.isFinite(pack.proximoIdOficina)) estado.proximoIdOficina = Math.max(pack.proximoIdOficina, 1);
    if (Number.isFinite(pack.proximoIdRota)) estado.proximoIdRota = Math.max(pack.proximoIdRota, 1);
    estado.proximoIdOficina = atribuirIdsFaltantes(oficinas, Math.max(estado.proximoIdOficina, maxIdNumerico(oficinas) + 1));

    if (pack.temRotas) {
      estado.rotas = clonar(pack.rotas);           // IDs e snapshots exatamente como no backup
      rel.rotasSubstituidas = true;
    } else {
      const re = reancorarRotas(atual.rotas || [], atual.oficinas || [], oficinas);
      estado.rotas = re.rotas; rel.pendencias = re.pendencias; rel.rotasReancoradas = true;
    }
    const aux = {
      pendentes: pack.pendentes !== null ? clonar(pack.pendentes) : clonar(auxAtual.pendentes || {}),
      exclusoesLocais: pack.exclusoesLocais !== null ? clonar(pack.exclusoesLocais) : clonar(auxAtual.exclusoesLocais || {}),
      usosMapbox: pack.usosMapbox || auxAtual.usosMapbox || null,
      desconhecidos: pack.desconhecidos || auxAtual.desconhecidos || null
    };
    // oficinas ocultas localmente refletem a exclusão persistente
    oficinas.forEach(function (o) { if (o.uuid && aux.exclusoesLocais[o.uuid]) { o.deletada = true; o.ocultaLocalmente = true; } });
    rel.pendentesRestaurados = Object.keys(aux.pendentes).length;
    rel.exclusoesRestauradas = Object.keys(aux.exclusoesLocais).length;
    return finalizarRestauracao(estado, aux, rel);
  }

  /** MESCLAR NOVOS com remapeamento explícito de IDs e referências das rotas importadas. */
  function restaurarMesclar(atual, auxAtual, pack, opts) {
    opts = opts || {}; auxAtual = auxAtual || {};
    const oficinas = clonar(atual.oficinas || []);
    const rotas = clonar(atual.rotas || []);
    let proxOf = Math.max(atual.proximoIdOficina || 1, maxIdNumerico(oficinas) + 1);
    let proxRt = Math.max(atual.proximoIdRota || 1, rotas.reduce(function (m, r) { return typeof r.id === 'number' ? Math.max(m, r.id) : m; }, 0) + 1);
    const usados = new Set(oficinas.map(function (o) { return String(o.id); }));
    const porUuid = new Map(); const porConteudo = new Map();
    function indexar(o) {
      if (o.uuid) porUuid.set(String(o.uuid), o);
      if (o.idUnico) porUuid.set(String(o.idUnico), o);      // mesma oficina em outro aparelho / já publicada
      const k = chaveConteudo(o); if (!porConteudo.has(k)) porConteudo.set(k, []); porConteudo.get(k).push(o);
    }
    oficinas.forEach(indexar);

    const imp = clonar(pack.oficinas);
    const origemPorId = new Map(); const origemPorUuid = new Map();
    imp.forEach(function (o, i) {
      if (o.id != null) { const k = String(o.id); if (!origemPorId.has(k)) origemPorId.set(k, []); origemPorId.get(k).push(i); }
      if (o.uuid) origemPorUuid.set(String(o.uuid), i);
    });

    const rel = {
      modo: 'mesclar', adicionadas: 0, duplicadasPorUuid: 0, correspondenciasPorConteudo: [], ambiguidades: [],
      mapaIds: [], rotasAdicionadas: 0, rotasDuplicadas: 0, pendencias: [], pendentesAdicionados: 0,
      pendentesEmConflito: [], exclusoesAdicionadas: 0
    };
    const destino = new Map(); // índice importado → {id, uuid}

    imp.forEach(function (o, i) {
      let existente = null;
      const chaveUnica = [o.uuid, o.idUnico].filter(Boolean).find(function (k) { return porUuid.has(String(k)); });
      if (chaveUnica) { existente = porUuid.get(String(chaveUnica)); rel.duplicadasPorUuid++; }
      else if (!o.uuid) {
        const k = chaveConteudo(o); const cands = porConteudo.get(k) || [];
        if (cands.length === 1 && conteudoForte(o)) {
          existente = cands[0];
          rel.correspondenciasPorConteudo.push({ importada: o.nome, importadaId: o.id, existenteId: existente.id });
        } else if (cands.length >= 1) {
          rel.ambiguidades.push({ tipo: cands.length > 1 ? 'oficina_multiplas_correspondencias' : 'correspondencia_fraca',
            importada: o.nome, importadaId: o.id, candidatas: cands.map(function (c) { return c.id; }) });
        }
      }
      if (existente) { destino.set(i, { id: existente.id, uuid: existente.uuid || null }); return; }

      let novoId; let motivo;
      if (o.id != null && !usados.has(String(o.id))) { novoId = o.id; motivo = 'preservado'; }
      else { do { novoId = proxOf++; } while (usados.has(String(novoId))); motivo = o.id == null ? 'sem_id' : 'colisao'; }
      usados.add(String(novoId));
      const novo = Object.assign({}, o, { id: novoId });
      if (!novo.origem) novo.origem = novo.uuid ? 'oficial' : 'local';
      oficinas.push(novo); indexar(novo);
      destino.set(i, { id: novoId, uuid: novo.uuid || null });
      rel.adicionadas++;
      if (String(o.id) !== String(novoId)) rel.mapaIds.push({ de: o.id, para: novoId, motivo: motivo, uuid: o.uuid || null, nome: o.nome });
    });
    proxOf = Math.max(proxOf, maxIdNumerico(oficinas) + 1);

    // Rotas importadas: resolve referências DENTRO do espaço de IDs do arquivo importado
    const assinatura = function (r) {
      return JSON.stringify([r.nome, r.oficinaIds, (r.enderecosExtras || []).map(function (e) { return [e.nome, e.endereco, e.lat, e.lng]; })]);
    };
    const idsRota = new Set(rotas.map(function (r) { return String(r.id); }));
    const assinaturasExistentes = new Set(rotas.map(assinatura));
    (pack.rotas || []).forEach(function (r) {
      const rotaIdFinal = (r.id != null && !idsRota.has(String(r.id))) ? r.id : proxRt;
      const res = remapearRota(r, function (ref, rotaOrig) {
        const idxs = origemPorId.get(String(ref)) || [];
        if (idxs.length === 1) { const d = destino.get(idxs[0]); return { tipo: 'oficina', id: d.id, uuid: d.uuid }; }
        if (idxs.length > 1) {
          const snaps = (rotaOrig.paradasSnapshot || []).filter(function (s) { return s && String(s.id) === String(ref); });
          const viaSnap = snaps.length === 1 ? idxs.filter(function (ix) { return snaps[0].uuid ? imp[ix].uuid === snaps[0].uuid : normTexto(imp[ix].nome) === normTexto(snaps[0].nome); }) : [];
          if (viaSnap.length === 1) { const d = destino.get(viaSnap[0]); return { tipo: 'oficina', id: d.id, uuid: d.uuid }; }
          return { tipo: 'ambigua', motivo: 'id_duplicado_no_arquivo_importado' };
        }
        if (origemPorUuid.has(String(ref))) { const d = destino.get(origemPorUuid.get(String(ref))); return { tipo: 'oficina', id: d.id, uuid: d.uuid }; }
        const sn = (rotaOrig.paradasSnapshot || []).find(function (s) { return s && (String(s.id) === String(ref) || (s.uuid && String(s.uuid) === String(ref))); });
        if (sn && sn.uuid && porUuid.has(String(sn.uuid))) return { tipo: 'oficina', id: porUuid.get(String(sn.uuid)).id, uuid: sn.uuid };
        if (sn) return { tipo: 'snapshot' };
        return { tipo: 'ausente', motivo: 'oficina_nao_consta_no_arquivo' };
      }, rotaIdFinal);
      const nova = res.rota; res.pendencias.forEach(function (p) { rel.pendencias.push(p); });
      if (assinaturasExistentes.has(assinatura(nova))) { rel.rotasDuplicadas++; return; }
      nova.id = rotaIdFinal; if (rotaIdFinal === proxRt) proxRt++;
      rotas.push(nova); idsRota.add(String(nova.id)); assinaturasExistentes.add(assinatura(nova)); rel.rotasAdicionadas++;
    });

    // Pendentes e exclusões do arquivo (nunca sobrescrevem as locais)
    const pend = clonar(auxAtual.pendentes || {}); const exc = clonar(auxAtual.exclusoesLocais || {});
    if (opts.incluirPendentes !== false && pack.pendentes) {
      Object.keys(pack.pendentes).forEach(function (u) {
        if (pend[u]) rel.pendentesEmConflito.push({ uuid: u, motivo: 'ja_existe_pendente_local' });
        else { pend[u] = clonar(pack.pendentes[u]); rel.pendentesAdicionados++; }
      });
    }
    if (opts.incluirExclusoes !== false && pack.exclusoesLocais) {
      Object.keys(pack.exclusoesLocais).forEach(function (u) {
        if (!exc[u]) { exc[u] = clonar(pack.exclusoesLocais[u]); delete exc[u].idLocal; rel.exclusoesAdicionadas++; }
      });
    }
    oficinas.forEach(function (o) { if (o.uuid && exc[o.uuid]) { o.deletada = true; o.ocultaLocalmente = true; } });

    const estado = { oficinas: oficinas, rotas: rotas, proximoIdOficina: proxOf, proximoIdRota: proxRt };
    const aux = {
      pendentes: pend, exclusoesLocais: exc,
      usosMapbox: auxAtual.usosMapbox || null, desconhecidos: auxAtual.desconhecidos || pack.desconhecidos || null
    };
    return finalizarRestauracao(estado, aux, rel);
  }

  /* ------------------------------------------------------------ publicação */
  /**
   * Monta operações para o backend. Garante opId em pendentes legados.
   * versaoBase ausente (null) é ENVIADA como null — o servidor trata como conflito (revisão).
   */
  function prepararPublicacao(oficinas, pendentes, opts) {
    const gId = (opts && opts.gerarId) || gerarId;
    const pend = clonar(pendentes || {}); const ops = [];
    (oficinas || []).forEach(function (o) {
      if (!o || o.deletada) return;
      if (o.uuid && pend[String(o.uuid)]) {
        const p = pend[String(o.uuid)];
        if (!p.opId) p.opId = gId();
        ops.push({
          _operacao: 'atualizar', _oficialId: String(o.uuid), uuid: String(o.uuid), opId: p.opId,
          versaoBase: (p.versaoBase !== undefined) ? p.versaoBase : null,
          base: p.base || null,
          dados: extrairCampos(Object.assign({}, o, camposDoPendente(p))),
          editadoEm: p.editadoEm || p.marcadoEm || null, nome: o.nome
        });
      } else if (!o.uuid && o.origem === 'local') {
        ops.push(Object.assign({
          _operacao: 'criar', opId: gId(), localId: o.id, oficialId: o.idUnico || null,
          idNumerico: typeof o.id === 'number' ? o.id : null
        }, extrairCampos(o)));
      }
    });
    return { ops: ops, pendentes: pend };
  }

  function aplicarResultadoPublicacao(estado, pendentes, res) {
    const oficinas = clonar(estado.oficinas || []); const pend = Object.assign({}, pendentes || {});
    const avisos = [];
    (res.detalheAtualizadas || []).forEach(function (a) {
      const u = String(a.id); const p = pend[u];
      const of = oficinas.find(function (o) { return o.uuid === u; });
      if (of && Number.isFinite(a.versao)) of.versao = a.versao;
      if (p && p.opId === a.opId) {
        delete pend[u];
        if (of) { of.origem = 'oficial'; of.oficialId = null; of.divergente = false; }
      } else if (p) avisos.push({ tipo: 'editada_durante_envio', uuid: u });
    });
    (res.detalheAdicionadas || []).forEach(function (a) {
      const of = oficinas.find(function (o) { return !o.uuid && String(o.id) === String(a.localId); });
      if (of) { of.uuid = String(a.id); of.origem = 'oficial'; if (Number.isFinite(a.versao)) of.versao = a.versao; }
    });
    return { estado: Object.assign({}, estado, { oficinas: oficinas }), pendentes: pend, conflitos: res.detalheConflitos || [], avisos: avisos };
  }

  /** Resolução CONSCIENTE de conflito (decidida pelo administrador na interface). */
  function resolverConflito(pendentes, uuid, acao, atual, opts) {
    const pend = Object.assign({}, pendentes || {}); const u = String(uuid); const p = pend[u];
    if (!p) return { ok: false, erro: 'pendente_inexistente', pendentes: pend };
    if (acao === 'descartar_minha') { delete pend[u]; return { ok: true, pendentes: pend }; }
    if (acao === 'manter_minha') {
      if (!atual || !Number.isFinite(atual.versao)) return { ok: false, erro: 'versao_atual_desconhecida', pendentes: pend };
      // Reaplica SOMENTE o que o usuário realmente alterou em relação à base original;
      // campos que ele não tocou passam a refletir a versão atual (não revertem o trabalho do outro).
      const meus = camposDoPendente(p); const baseAntiga = p.base || null; const dadosNovos = extrairCampos(atual);
      CAMPOS_EDITAVEIS.forEach(function (c) {
        const alterei = baseAntiga ? !iguais(meus[c], baseAntiga[c]) : !iguais(meus[c], atual[c]);
        if (alterei && Object.prototype.hasOwnProperty.call(meus, c)) dadosNovos[c] = meus[c];
      });
      if (meus.fotoDataUrl !== undefined) dadosNovos.fotoDataUrl = meus.fotoDataUrl;
      pend[u] = Object.assign({}, p, {
        dados: dadosNovos,
        versaoBase: atual.versao, base: extrairCampos(atual),
        opId: ((opts && opts.gerarId) || gerarId)(), reavaliadaEm: (opts && opts.agora) || agoraISO()
      });
      return { ok: true, pendentes: pend };
    }
    return { ok: false, erro: 'acao_invalida', pendentes: pend };
  }

  return {
    APP_VERSION: APP_VERSION, BACKUP_VERSION: BACKUP_VERSION, CAMPOS_EDITAVEIS: CAMPOS_EDITAVEIS, ROTULOS_CAMPOS: ROTULOS_CAMPOS,
    garantirIdsUnicos: garantirIdsUnicos, montarPendenteEnvio: montarPendenteEnvio, oficinasParaVerificacao: oficinasParaVerificacao,
    registrarEnvioVerificacao: registrarEnvioVerificacao, MAX_TENTATIVAS_ENVIO: MAX_TENTATIVAS_ENVIO,
    clonar: clonar, gerarId: gerarId, normTexto: normTexto, chaveConteudo: chaveConteudo,
    normalizarOficina: normalizarOficina, ehOficial: ehOficial,
    criarSnapshotParada: criarSnapshotParada, preservarSnapshotNasRotas: preservarSnapshotNasRotas,
    extrairCampos: extrairCampos, camposDoPendente: camposDoPendente, registrarPendente: registrarPendente, diffCampos: diffCampos,
    excluirLocalmente: excluirLocalmente, restaurarLocalmente: restaurarLocalmente, aplicarExclusaoOficial: aplicarExclusaoOficial,
    aplicarCatalogoOficial: aplicarCatalogoOficial, verificarIntegridade: verificarIntegridade,
    criarBackupCompleto: criarBackupCompleto, interpretarBackup: interpretarBackup,
    remapearRota: remapearRota, reancorarRotas: reancorarRotas,
    restaurarSubstituir: restaurarSubstituir, restaurarMesclar: restaurarMesclar,
    prepararPublicacao: prepararPublicacao, aplicarResultadoPublicacao: aplicarResultadoPublicacao, resolverConflito: resolverConflito
  };
});
