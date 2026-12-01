/**
 * local-storage.js
 * Persistência local do dispositivo (rotas, oficinas locais, pendências, fotos).
 * Nunca sincroniza rotas com a nuvem.
 */

(function (global) {
  'use strict';

  const CHAVE_STORAGE = 'motorista_expedicao_dados_v1';
  const CHAVE_PENDENTES = 'equipecas_alteracoes_pendentes_v1';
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

  /**
   * Normaliza um registro de oficina para o formato interno.
   * Preserva id numérico antigo ou uuid.
   */
  function normalizarOficina(o) {
    if (!o || typeof o !== 'object') return null;
    const nome = (o.nome || o.name || '').toString().trim();
    if (!nome) return null;
    return {
      id: o.id != null ? o.id : gerarUUID(),
      uuid: o.uuid || (typeof o.id === 'string' && o.id.length > 8 ? o.id : null),
      nome,
      endereco: o.endereco || null,
      cidade: o.cidade || null,
      estado: o.estado || null,
      telefone: o.telefone || null,
      mapsLink: o.mapsLink || o.maps_link || '',
      lat: o.lat != null ? +o.lat : (o.latitude != null ? +o.latitude : null),
      lng: o.lng != null ? +o.lng : (o.longitude != null ? +o.longitude : null),
      verificada: !!o.verificada,
      fotoDataUrl: o.fotoDataUrl || null,
      deletada: !!o.deletada,
      // origem: 'oficial' | 'local' | 'pendente'
      origem: o.origem || (o._oficial ? 'oficial' : 'local'),
      // se for alteração local de uma oficial, guarda o id oficial
      oficialId: o.oficialId || null,
      atualizadoEm: o.atualizadoEm || null
    };
  }

  function carregarEstado() {
    try {
      const bruto = localStorage.getItem(CHAVE_STORAGE);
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
        localStorage.setItem(CHAVE_STORAGE, JSON.stringify(semFotos));
        console.warn('Backup local sem fotos (tamanho excedido).');
      } else {
        localStorage.setItem(CHAVE_STORAGE, bruto);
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
        localStorage.setItem(CHAVE_STORAGE, JSON.stringify(semFotos));
      } catch (e2) {
        console.error('Falha crítica ao salvar estado local:', e2);
      }
    }
  }

  /** Alterações pendentes (edição local de oficina oficial). */
  function carregarPendentes() {
    try {
      const bruto = localStorage.getItem(CHAVE_PENDENTES);
      if (!bruto) return {};
      const obj = JSON.parse(bruto);
      return obj && typeof obj === 'object' ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function salvarPendentes(mapa) {
    try {
      localStorage.setItem(CHAVE_PENDENTES, JSON.stringify(mapa || {}));
    } catch (e) {
      console.warn('Não foi possível salvar alterações pendentes:', e);
    }
  }

  function marcarPendente(oficialId, dadosLocais) {
    const mapa = carregarPendentes();
    mapa[String(oficialId)] = {
      ...dadosLocais,
      oficialId: oficialId,
      marcadoEm: new Date().toISOString()
    };
    salvarPendentes(mapa);
  }

  function limparPendente(oficialId) {
    const mapa = carregarPendentes();
    delete mapa[String(oficialId)];
    salvarPendentes(mapa);
  }

  function listarPendentes() {
    return carregarPendentes();
  }

  /** Mescla oficinas oficiais + locais + overlays pendentes. */
  function mesclarCatalogo(oficiais, locais, pendentes) {
    const mapa = new Map();
    const listaOficiais = Array.isArray(oficiais) ? oficiais : [];
    const listaLocais = Array.isArray(locais) ? locais : [];
    const pend = pendentes || {};

    listaOficiais.forEach(function (o) {
      const n = normalizarOficina(o);
      if (!n) return;
      n.origem = 'oficial';
      const chave = String(n.uuid || n.id);
      // aplica overlay pendente se existir
      if (pend[chave] || pend[String(n.id)]) {
        const p = pend[chave] || pend[String(n.id)];
        Object.assign(n, {
          nome: p.nome != null ? p.nome : n.nome,
          endereco: p.endereco !== undefined ? p.endereco : n.endereco,
          cidade: p.cidade !== undefined ? p.cidade : n.cidade,
          estado: p.estado !== undefined ? p.estado : n.estado,
          telefone: p.telefone !== undefined ? p.telefone : n.telefone,
          mapsLink: p.mapsLink !== undefined ? p.mapsLink : n.mapsLink,
          lat: p.lat !== undefined ? p.lat : n.lat,
          lng: p.lng !== undefined ? p.lng : n.lng,
          verificada: p.verificada !== undefined ? p.verificada : n.verificada,
          fotoDataUrl: p.fotoDataUrl !== undefined ? p.fotoDataUrl : n.fotoDataUrl,
          origem: 'pendente',
          oficialId: n.uuid || n.id
        });
      }
      mapa.set(chave, n);
    });

    listaLocais.forEach(function (o) {
      const n = normalizarOficina(o);
      if (!n) return;
      if (n.origem === 'oficial' || n.origem === 'pendente') return;
      n.origem = 'local';
      const chave = String(n.uuid || n.id);
      if (!mapa.has(chave)) {
        mapa.set(chave, n);
      }
    });

    return Array.from(mapa.values());
  }

  function lerUsosMapbox() {
    try {
      const bruto = localStorage.getItem(CHAVE_USOS_MAPBOX);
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
      localStorage.setItem(CHAVE_USOS_MAPBOX, JSON.stringify(dados));
    } catch (e) {
      console.warn('Não foi possível salvar usos Mapbox:', e);
    }
  }

  function carregarModoUI() {
    try {
      const salvo = localStorage.getItem(CHAVE_MODO_UI);
      if (salvo === 'desktop' || salvo === 'mobile') return salvo;
    } catch (_) {}
    return 'mobile';
  }

  function salvarModoUI(modo) {
    try {
      localStorage.setItem(CHAVE_MODO_UI, modo === 'desktop' ? 'desktop' : 'mobile');
    } catch (e) {
      console.warn('Não foi possível salvar modo UI:', e);
    }
  }

  global.LocalStorageService = {
    CHAVE_STORAGE,
    CHAVE_PENDENTES,
    gerarUUID,
    normalizarOficina,
    carregarEstado,
    salvarEstado,
    carregarPendentes,
    salvarPendentes,
    marcarPendente,
    limparPendente,
    listarPendentes,
    mesclarCatalogo,
    lerUsosMapbox,
    salvarUsosMapbox,
    carregarModoUI,
    salvarModoUI
  };
})(window);
