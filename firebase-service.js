/**
 * firebase-service.js
 * Camada de acesso ao Firestore e ao Firebase Authentication (plano gratuito Spark).
 * SEM Cloud Functions, SEM servidor, SEM faturamento.
 *
 * Regras (impostas pelo Firestore — ver regras.txt):
 * - Leitura do catálogo oficial e das lápides de exclusão: pública, sem autenticação.
 * - Criação em `oficinas_pendentes`: pública (somente criar, com validação de campos).
 * - Todo o resto (publicar, aprovar, excluir, ler pendentes): somente o administrador autenticado
 *   (Firebase Authentication). A senha 3003 da interface NÃO é segurança — só evita toques acidentais.
 * - Rotas NUNCA vão para o Firestore.
 */

(function (global) {
  'use strict';

  let _app = null;
  let _db = null;
  let _auth = null;
  let _excluidas = [];
  let _ultimaLista = null;
  let _listenerExc = null;
  let _listener = null;
  let _status = 'desconectado'; // desconectado | conectando | online | offline | erro
  let _ultimoErro = null;
  let _callbacksStatus = [];

  function notificarStatus() {
    _callbacksStatus.forEach(function (cb) {
      try { cb(_status, _ultimoErro); } catch (_) {}
    });
  }

  function onStatusChange(cb) {
    if (typeof cb === 'function') _callbacksStatus.push(cb);
  }

  function getStatus() {
    return { status: _status, erro: _ultimoErro };
  }

  /**
   * Inicializa o Firebase a partir de window.FIREBASE_CONFIG.
   * Retorna true se conseguiu inicializar, false se config incompleta.
   */
  function init() {
    if (_app) return true;
    const cfg = global.FIREBASE_CONFIG;
    if (!cfg || !cfg.apiKey || cfg.apiKey.indexOf('COLOQUE_') === 0 || cfg.projectId.indexOf('SEU_') === 0) {
      _status = 'desconectado';
      _ultimoErro = 'Firebase ainda não configurado (firebase-config.js).';
      notificarStatus();
      console.warn('[Firebase] Configuração incompleta. Catálogo oficial indisponível até configurar.');
      return false;
    }
    if (typeof firebase === 'undefined') {
      _status = 'erro';
      _ultimoErro = 'SDK Firebase não carregado.';
      notificarStatus();
      return false;
    }
    try {
      _app = firebase.initializeApp(cfg);
      _db = firebase.firestore();
      // Alguns navegadores/redes (ex.: Brave com Shields, proxies) bloqueiam o canal de streaming do
      // Firestore; com isso o SDK cai sozinho para long-polling em vez de falhar em silêncio.
      try { _db.settings({ experimentalAutoDetectLongPolling: true, merge: true }); } catch (_) {}
      // Persistência offline do Firestore (cache local)
      try {
        _db.enablePersistence({ synchronizeTabs: true }).catch(function (err) {
          if (err.code === 'failed-precondition') {
            console.warn('[Firebase] Persistência: múltiplas abas abertas.');
          } else if (err.code === 'unimplemented') {
            console.warn('[Firebase] Persistência offline não suportada neste navegador.');
          }
        });
      } catch (_) {}
      try { _auth = firebase.auth(); } catch (e) { console.warn('[Firebase] Authentication indisponível:', e); }
      _status = 'conectando';
      notificarStatus();
      return true;
    } catch (e) {
      console.error('[Firebase] Falha ao inicializar:', e);
      _status = 'erro';
      _ultimoErro = e.message || String(e);
      notificarStatus();
      return false;
    }
  }

  /** Converte um documento Firestore no formato interno (inclui `versao` p/ controle de concorrência). */
  function docParaOficina(doc) {
    const d = doc.data() || {};
    let atualizadoEm = d.atualizadoEm || null;
    if (atualizadoEm && typeof atualizadoEm.toDate === 'function') {
      try { atualizadoEm = atualizadoEm.toDate().toISOString(); } catch (_) { atualizadoEm = null; }
    }
    return {
      id: d.idNumerico != null ? d.idNumerico : doc.id,
      uuid: doc.id,
      nome: d.nome || '',
      endereco: d.endereco || null,
      cidade: d.cidade || null,
      estado: d.estado || null,
      telefone: d.telefone || null,
      mapsLink: d.mapsLink || '',
      lat: d.lat != null ? +d.lat : null,
      lng: d.lng != null ? +d.lng : null,
      verificada: !!d.verificada,
      deletada: !!d.deletada,
      versao: Number.isFinite(d.versao) ? d.versao : 0,
      origem: 'oficial',
      atualizadoEm: atualizadoEm
    };
  }

  function snapParaLista(snap) {
    const lista = [];
    snap.forEach(function (doc) { lista.push(docParaOficina(doc)); });
    return lista;
  }

  const NOME_EXCLUIDAS = 'oficinas_excluidas';
  const NOME_PENDENTES = 'oficinas_pendentes';

  function colecaoOficinas() {
    const nome = global.FIRESTORE_COLECAO_OFICINAS || 'oficinas_oficiais';
    return _db.collection(nome);
  }

  /**
   * Lê uma vez o catálogo oficial.
   * Retorna Promise<Array> de oficinas normalizadas (sem fotos).
   */
  function carregarOficinasOficiais() {
    if (!init() || !_db) {
      return Promise.reject(new Error(_ultimoErro || 'Firebase não disponível'));
    }
    return colecaoOficinas()
      .get({ source: 'default' })
      .then(function (snap) {
        _status = 'online';
        _ultimoErro = null;
        notificarStatus();
        const lista = snapParaLista(snap);
        return lista;
      })
      .catch(function (err) {
        console.error('[Firebase] Erro ao ler oficinas:', err);
        _status = navigator.onLine === false ? 'offline' : 'erro';
        _ultimoErro = err.message || String(err);
        notificarStatus();
        // tenta cache
        return colecaoOficinas()
          .get({ source: 'cache' })
          .then(function (snap) {
            const lista = snapParaLista(snap);
            if (lista.length) {
              _status = 'offline';
              notificarStatus();
              return lista;
            }
            throw err;
          })
          .catch(function () {
            throw err;
          });
      });
  }

  /**
   * Listener em tempo real do catálogo oficial.
   * callback(lista) é chamado a cada atualização.
   * Retorna função para cancelar o listener.
   */
  function observarOficinasOficiais(callback) {
    if (!init() || !_db) {
      return function () {};
    }
    if (_listener) {
      try { _listener(); } catch (_) {}
      _listener = null;
    }
    _listener = colecaoOficinas().onSnapshot(
      function (snap) {
        _status = 'online';
        _ultimoErro = null;
        notificarStatus();
        const lista = snapParaLista(snap);
        _ultimaLista = lista;
        if (typeof callback === 'function') callback(lista, _excluidas.slice());
      },
      function (err) {
        console.error('[Firebase] Listener erro:', err);
        _status = navigator.onLine === false ? 'offline' : 'erro';
        _ultimoErro = err.message || String(err);
        notificarStatus();
      }
    );
    // Lápides (exclusões OFICIAIS) — coleção pequena de leitura pública
    if (_listenerExc) { try { _listenerExc(); } catch (_) {} _listenerExc = null; }
    try {
      _listenerExc = _db.collection(NOME_EXCLUIDAS).onSnapshot(function (snap) {
        const ids = []; snap.forEach(function (d) { ids.push(d.id); });
        _excluidas = ids;
        if (_ultimaLista && typeof callback === 'function') callback(_ultimaLista, _excluidas.slice());
      }, function () { /* sem lápides: segue sem propagar exclusões oficiais */ });
    } catch (_) {}
    return function cancelar() {
      if (_listener) {
        try { _listener(); } catch (_) {}
        _listener = null;
      }
      if (_listenerExc) { try { _listenerExc(); } catch (_) {} _listenerExc = null; }
    };
  }

  /** Lê as lápides de exclusão oficial (leitura pública). Falha → lista vazia (nada é removido). */
  function carregarExcluidas() {
    if (!init() || !_db) return Promise.resolve([]);
    return _db.collection(NOME_EXCLUIDAS).get().then(function (snap) {
      const ids = []; snap.forEach(function (d) { ids.push(d.id); });
      _excluidas = ids; return ids;
    }).catch(function () { return _excluidas.slice(); });
  }

  /** Catálogo oficial + lápides, para a sincronização. */
  function carregarCatalogo() {
    return carregarOficinasOficiais().then(function (lista) {
      return carregarExcluidas().then(function (ex) { return { oficinas: lista, excluidas: ex }; });
    });
  }

  /* ============================ Administração (Firebase Authentication) ============================ */

  function usuarioAtual() {
    const u = _auth && _auth.currentUser;
    return u ? { uid: u.uid, email: u.email || null, anonimo: !!u.isAnonymous } : null;
  }
  function ehAdminLogado() { const u = usuarioAtual(); return !!(u && !u.anonimo && u.email); }

  /** Aguarda o SDK restaurar a sessão salva (evita achar que não está logado logo ao abrir). */
  function aguardarAuth() {
    if (!init() || !_auth) return Promise.resolve(null);
    return new Promise(function (resolve) {
      const cancelar = _auth.onAuthStateChanged(function () { try { cancelar(); } catch (_) {} resolve(usuarioAtual()); });
    });
  }

  function loginAdmin(email, senha) {
    if (!init() || !_auth) return Promise.reject(new Error(_ultimoErro || 'Firebase Authentication não disponível'));
    return _auth.signInWithEmailAndPassword(String(email || '').trim(), String(senha || '')).then(function () { return usuarioAtual(); });
  }
  function logoutAdmin() { return _auth ? _auth.signOut() : Promise.resolve(); }

  function servicoAdmin() {
    if (!init() || !_db) throw new Error(_ultimoErro || 'Firebase não disponível');
    if (!global.ServicoAdmin) throw new Error('servico-admin.js não carregado');
    return global.ServicoAdmin.criarServico({
      db: _db, FieldValue: firebase.firestore.FieldValue,
      colecao: global.FIRESTORE_COLECAO_OFICINAS || 'oficinas_oficiais',
      colecaoExcluidas: NOME_EXCLUIDAS, colecaoPendentes: NOME_PENDENTES
    });
  }

  /** Publicação por mesclagem (admin autenticado; o Firestore recusa qualquer outra conta). */
  function publicarOficinas(ops, opcoes) { return servicoAdmin().publicar(ops, opcoes); }
  function excluirOficinaOficial(uuidOuId) { return servicoAdmin().excluir(uuidOuId); }
  function gerarBackupOficial() { return servicoAdmin().backup(); }
  function listarPendentes() { return servicoAdmin().listarPendentes(); }
  function aprovarPendente(id, opcoes) { return servicoAdmin().aprovarPendente(id, opcoes); }
  function descartarPendente(id) { return servicoAdmin().descartarPendente(id); }

  /**
   * Envia uma oficina cadastrada localmente à fila de verificação (SEM senha, SEM login).
   * A regra do Firestore só permite CRIAR (o ID é o idUnico): reenviar a mesma oficina é recusado,
   * o que aqui significa "já enviada". Retorna {estado:'enviada'|'ja_existente'|'timeout'}.
   */
  function enviarPendente(payload, timeoutMs) {
    if (!init() || !_db) return Promise.reject(new Error(_ultimoErro || 'Firebase não disponível'));
    const id = String(payload.idUnico);
    const dados = Object.assign({}, payload, { enviadoEm: firebase.firestore.FieldValue.serverTimestamp() });
    const envio = _db.collection(NOME_PENDENTES).doc(id).set(dados).then(
      function () { return { estado: 'enviada' }; },
      function (err) {
        if (err && /permission-denied/.test(String(err.code || ''))) return { estado: 'ja_existente', codigo: err.code };
        throw err;
      });
    const limite = new Promise(function (resolve) { setTimeout(function () { resolve({ estado: 'timeout' }); }, timeoutMs || 10000); });
    return Promise.race([envio, limite]);
  }

  /** Teste simples de leitura pública. */
  function testarConexao() {
    return carregarOficinasOficiais().then(function (l) { return { ok: true, quantidade: l.length }; });
  }

  /**
   * Diagnóstico em etapas independentes (nunca grava nada):
   *  1) configuração; 2) LEITURA pública do catálogo direto do servidor;
   *  3) administrador: login + permissão de leitura da fila de pendentes (só o admin das regras lê).
   */
  function diagnosticar() {
    const r = { configurado: false, leitura: null, admin: null };
    if (!init() || !_db) {
      r.leitura = { ok: false, codigo: 'config', mensagem: _ultimoErro || 'Firebase não inicializado' };
      r.admin = { estado: 'nao_testado' };
      return Promise.resolve(r);
    }
    r.configurado = true;
    return colecaoOficinas().get({ source: 'server' })
      .then(function (snap) { r.leitura = { ok: true, quantidade: snap.size }; })
      .catch(function (err) { r.leitura = { ok: false, codigo: (err && err.code) || '', mensagem: (err && err.message) || String(err) }; })
      .then(function () { return aguardarAuth(); })
      .then(function () {
        if (!ehAdminLogado()) { r.admin = { estado: 'nao_logado' }; return; }
        return _db.collection(NOME_PENDENTES).where('status', '==', 'aguardando').limit(1).get()
          .then(function () { r.admin = { estado: 'admin_ok', email: usuarioAtual().email, uid: usuarioAtual().uid }; })
          .catch(function (err) {
            const codigo = (err && err.code) || '';
            r.admin = { estado: /permission-denied/.test(codigo) ? 'conta_sem_permissao' : 'erro', codigo: codigo, mensagem: (err && err.message) || String(err), email: usuarioAtual().email, uid: usuarioAtual().uid };
          });
      })
      .then(function () { return r; });
  }

  global.FirebaseService = {
    init,
    diagnosticar,
    getStatus,
    onStatusChange,
    carregarOficinasOficiais,
    carregarExcluidas,
    carregarCatalogo,
    observarOficinasOficiais,
    docParaOficina,
    usuarioAtual,
    ehAdminLogado,
    aguardarAuth,
    loginAdmin,
    logoutAdmin,
    publicarOficinas,
    excluirOficinaOficial,
    gerarBackupOficial,
    listarPendentes,
    aprovarPendente,
    descartarPendente,
    enviarPendente,
    testarConexao
  };
})(window);
