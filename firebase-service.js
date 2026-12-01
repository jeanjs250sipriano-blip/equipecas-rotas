/**
 * firebase-service.js
 * Camada de acesso ao Firestore (leitura pública) e Cloud Functions (admin).
 *
 * Regras:
 * - Leitura do catálogo oficial: pública, sem autenticação.
 * - Escrita: somente via Cloud Functions com validação de senha no servidor.
 * - Rotas NUNCA vão para o Firestore.
 */

(function (global) {
  'use strict';

  let _app = null;
  let _db = null;
  let _functions = null;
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
      const region = global.FIREBASE_FUNCTIONS_REGION || 'southamerica-east1';
      try {
        _functions = firebase.app().functions(region);
      } catch (_) {
        _functions = firebase.functions();
      }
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
        const lista = [];
        snap.forEach(function (doc) {
          const d = doc.data() || {};
          lista.push({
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
            origem: 'oficial',
            atualizadoEm: d.atualizadoEm || null
          });
        });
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
            const lista = [];
            snap.forEach(function (doc) {
              const d = doc.data() || {};
              lista.push({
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
                origem: 'oficial',
                atualizadoEm: d.atualizadoEm || null
              });
            });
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
        const lista = [];
        snap.forEach(function (doc) {
          const d = doc.data() || {};
          lista.push({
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
            origem: 'oficial',
            atualizadoEm: d.atualizadoEm || null
          });
        });
        if (typeof callback === 'function') callback(lista);
      },
      function (err) {
        console.error('[Firebase] Listener erro:', err);
        _status = navigator.onLine === false ? 'offline' : 'erro';
        _ultimoErro = err.message || String(err);
        notificarStatus();
      }
    );
    return function cancelar() {
      if (_listener) {
        try { _listener(); } catch (_) {}
        _listener = null;
      }
    };
  }

  /**
   * Chama Cloud Function administrativa.
   * @param {string} nomeFuncao - nome da callable
   * @param {object} dados - payload (deve incluir senhaAdmin)
   */
  function chamarAdmin(nomeFuncao, dados) {
    if (!init() || !_functions) {
      return Promise.reject(new Error(_ultimoErro || 'Firebase Functions não disponível'));
    }
    const fn = _functions.httpsCallable(nomeFuncao);
    return fn(dados || {}).then(function (res) {
      return res && res.data ? res.data : res;
    });
  }

  /**
   * Publicação com merge (somente registros selecionados).
   * Requer senhaAdmin validada no servidor.
   */
  function publicarOficinas(senhaAdmin, registros) {
    return chamarAdmin('adminPublicarOficinas', {
      senhaAdmin: senhaAdmin,
      oficinas: registros
    });
  }

  /**
   * Exclusão oficial definitiva.
   */
  function excluirOficinaOficial(senhaAdmin, uuidOuId) {
    return chamarAdmin('adminExcluirOficina', {
      senhaAdmin: senhaAdmin,
      id: uuidOuId
    });
  }

  /**
   * Backup oficial (somente catálogo, sem rotas).
   */
  function gerarBackupOficial(senhaAdmin) {
    return chamarAdmin('adminBackupOficial', {
      senhaAdmin: senhaAdmin
    });
  }

  /**
   * Testa conectividade (leitura pública).
   */
  function testarConexao() {
    if (!init()) {
      return Promise.reject(new Error(_ultimoErro || 'Config incompleta'));
    }
    return carregarOficinasOficiais().then(function (lista) {
      return {
        ok: true,
        quantidade: lista.length,
        status: _status
      };
    });
  }

  global.FirebaseService = {
    init,
    getStatus,
    onStatusChange,
    carregarOficinasOficiais,
    observarOficinasOficiais,
    chamarAdmin,
    publicarOficinas,
    excluirOficinaOficial,
    gerarBackupOficial,
    testarConexao
  };
})(window);
