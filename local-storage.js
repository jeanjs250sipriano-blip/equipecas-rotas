/**
 * local-storage.js
 * Persistência local do dispositivo (rotas, oficinas locais, pendências, fotos).
 * Nunca sincroniza rotas com a nuvem.
 */

(function (global) {
  'use strict';

  const Core = global.EquipecasCore || (typeof require === 'function' ? require('./core.js') : null);
  const store = function () { return global.localStorage; };

  const CHAVE_STORAGE = 'motorista_expedicao_dados_v1';
  const CHAVE_PENDENTES = 'equipecas_alteracoes_pendentes_v1';
  const CHAVE_EXCLUSOES = 'equipecas_exclusoes_locais_v1';
  const CHAVE_DESCONHECIDOS = 'equipecas_backup_desconhecidos_v1';
  const CHAVE_MODO_UI = 'equipecas-ui-modo';
  const CHAVE_USOS_MAPBOX = 'equipecas-mapbox-usos';

  /** Gera UUID v4 simples (sem dependências). */
  function gerarUUID() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  /** Normalização única (core.js) — evita divergência entre módulos. */
  function normalizarOficina(o) { return Core.normalizarOficina(o); }

  function carregarEstado() {
    try {
      const bruto = store().getItem(CHAVE_STORAGE);
      if (!bruto) return null;
      return JSON.parse(bruto);
    } catch (e) {
      console.error('Erro ao carregar localStorage:', e);
      return null;
    }
  }

  /**
   * Salva estado local.
   * fotos: se o payload ficar grande demais, remove fotos do snapshot
   * principal (elas continuam no objeto em memória até o próximo reload).
   */
  function salvarEstado(estado) {
    if (!estado) return;
    try {
      const payload = {
        proximoIdOficina: estado.proximoIdOficina,
        proximoIdRota: estado.proximoIdRota,
        oficinas: estado.oficinas || [],
        rotas: estado.rotas || [],
        salvo_em: new Date().toISOString()
      };
      const bruto = JSON.stringify(payload);
      // ~4–5 MB é limite prático de localStorage em muitos navegadores
      if (bruto.length > 4.5 * 1024 * 1024) {
        const semFotos = {
          ...payload,
          oficinas: payload.oficinas.map(({ fotoDataUrl, ...rest }) => rest)
        };
        store().setItem(CHAVE_STORAGE, JSON.stringify(semFotos));
        console.warn('Backup local sem fotos (tamanho excedido).');
      } else {
        store().setItem(CHAVE_STORAGE, bruto);
      }
    } catch (e) {
      console.error('Erro ao salvar localStorage:', e);
      try {
        // fallback sem fotos
        const semFotos = {
          proximoIdOficina: estado.proximoIdOficina,
          proximoIdRota: estado.proximoIdRota,
          oficinas: (estado.oficinas || []).map(({ fotoDataUrl, ...rest }) => rest),
          rotas: estado.rotas || [],
          salvo_em: new Date().toISOString()
        };
        store().setItem(CHAVE_STORAGE, JSON.stringify(semFotos));
      } catch (e2) {
        console.error('Falha crítica ao salvar estado local:', e2);
      }
    }
  }

  /** Alterações pendentes (edição local de oficina oficial). */
  function carregarPendentes() {
    try {
      const bruto = store().getItem(CHAVE_PENDENTES);
      if (!bruto) return {};
      const obj = JSON.parse(bruto);
      return obj && typeof obj === 'object' ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function salvarPendentes(mapa) {
    try {
      store().setItem(CHAVE_PENDENTES, JSON.stringify(mapa || {}));
    } catch (e) {
      console.warn('Não foi possível salvar alterações pendentes:', e);
    }
  }

  /**
   * Compat: registra pendência a partir da oficina oficial ATUAL (com versão-base).
   * Preserva versaoBase/base de pendências existentes.
   */
  function marcarPendente(oficialAtual, dados) {
    const mapa = Core.registrarPendente(carregarPendentes(), oficialAtual, dados);
    salvarPendentes(mapa);
    return mapa[String(oficialAtual.uuid || oficialAtual.oficialId)];
  }

  function limparPendente(oficialId) {
    const mapa = carregarPendentes();
    delete mapa[String(oficialId)];
    salvarPendentes(mapa);
  }

  function listarPendentes() {
    return carregarPendentes();
  }

  /** Exclusões locais persistentes (chave = UUID oficial). Nunca enviadas ao Firebase. */
  function carregarExclusoes() {
    try {
      const bruto = store().getItem(CHAVE_EXCLUSOES);
      if (!bruto) return {};
      const obj = JSON.parse(bruto);
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function salvarExclusoes(mapa) {
    try {
      store().setItem(CHAVE_EXCLUSOES, JSON.stringify(mapa || {}));
      return true;
    } catch (e) {
      console.warn('Não foi possível salvar exclusões locais:', e);
      return false;
    }
  }

  function carregarDesconhecidos() {
    try { return JSON.parse(store().getItem(CHAVE_DESCONHECIDOS) || 'null'); } catch (_) { return null; }
  }

  /** Estruturas internas de sincronização necessárias ao backup completo. */
  function lerAuxiliares() {
    return {
      pendentes: carregarPendentes(),
      exclusoesLocais: carregarExclusoes(),
      usosMapbox: lerUsosMapbox(),
      preferencias: { modoUI: carregarModoUI() },
      desconhecidos: carregarDesconhecidos()
    };
  }

  /** Persiste auxiliares restaurados (pendentes + exclusões + contadores). NÃO publica nada. */
  function gravarAuxiliares(aux) {
    if (!aux) return;
    if (aux.pendentes) salvarPendentes(aux.pendentes);
    if (aux.exclusoesLocais) salvarExclusoes(aux.exclusoesLocais);
    if (aux.usosMapbox) salvarUsosMapbox(aux.usosMapbox);
    if (aux.desconhecidos) {
      try { store().setItem(CHAVE_DESCONHECIDOS, JSON.stringify(aux.desconhecidos)); } catch (_) {}
    }
  }

  /** Mescla oficiais + locais + pendentes + exclusões (delegado ao core). */
  function mesclarCatalogo(oficiais, locais, pendentes) {
    const r = Core.aplicarCatalogoOficial(
      { oficinas: (Array.isArray(locais) ? locais : []), rotas: [] },
      oficiais,
      { pendentes: pendentes || {}, exclusoesLocais: carregarExclusoes() }
    );
    return r.estado.oficinas;
  }

  function lerUsosMapbox() {
    try {
      const bruto = store().getItem(CHAVE_USOS_MAPBOX);
      if (!bruto) return { total: 0, porMes: {}, ultimoUso: null };
      const d = JSON.parse(bruto);
      return {
        total: Number(d.total) || 0,
        porMes: d.porMes && typeof d.porMes === 'object' ? d.porMes : {},
        ultimoUso: d.ultimoUso || null
      };
    } catch (_) {
      return { total: 0, porMes: {}, ultimoUso: null };
    }
  }

  function salvarUsosMapbox(dados) {
    try {
      store().setItem(CHAVE_USOS_MAPBOX, JSON.stringify(dados));
    } catch (e) {
      console.warn('Não foi possível salvar usos Mapbox:', e);
    }
  }

  function carregarModoUI() {
    try {
      const salvo = store().getItem(CHAVE_MODO_UI);
      if (salvo === 'desktop' || salvo === 'mobile') return salvo;
    } catch (_) {}
    return 'mobile';
  }

  function salvarModoUI(modo) {
    try {
      store().setItem(CHAVE_MODO_UI, modo === 'desktop' ? 'desktop' : 'mobile');
    } catch (e) {
      console.warn('Não foi possível salvar modo UI:', e);
    }
  }

  global.LocalStorageService = {
    CHAVE_STORAGE,
    CHAVE_PENDENTES,
    CHAVE_EXCLUSOES,
    gerarUUID,
    normalizarOficina,
    carregarEstado,
    salvarEstado,
    carregarPendentes,
    salvarPendentes,
    marcarPendente,
    limparPendente,
    listarPendentes,
    carregarExclusoes,
    salvarExclusoes,
    lerAuxiliares,
    gravarAuxiliares,
    mesclarCatalogo,
    lerUsosMapbox,
    salvarUsosMapbox,
    carregarModoUI,
    salvarModoUI
  };
  if (typeof module === 'object' && module.exports) module.exports = global.LocalStorageService;
})(typeof window !== 'undefined' ? window : globalThis);
