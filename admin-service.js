/**
 * admin-service.js
 * Fluxo de autorização administrativa no frontend.
 *
 * A senha NUNCA é armazenada no código.
 * A validação real ocorre nas Cloud Functions.
 * Aqui só coletamos a senha digitada pelo administrador e a enviamos
 * de forma transitória na chamada ao backend.
 */

(function (global) {
  'use strict';

  let _callbackAposSenha = null;
  let _senhaTemporaria = null;

  function abrirModalSenha(callback) {
    _callbackAposSenha = typeof callback === 'function' ? callback : null;
    const input = document.getElementById('inputSenhaAdmin');
    if (input) input.value = '';
    const modal = document.getElementById('modalSenha');
    if (modal) modal.classList.remove('oculto');
    setTimeout(function () {
      if (input) input.focus();
    }, 50);
  }

  function fecharModalSenha() {
    const modal = document.getElementById('modalSenha');
    if (modal) modal.classList.add('oculto');
    _callbackAposSenha = null;
    _senhaTemporaria = null;
  }

  /**
   * Validação local apenas para UX: se o usuário digitou algo,
   * executa o callback passando a senha digitada.
   * A autenticação real é feita no servidor.
   */
  function validarSenhaAdmin() {
    const input = document.getElementById('inputSenhaAdmin');
    const valor = input ? input.value : '';
    if (!valor || !valor.trim()) {
      alert('Informe a senha administrativa.');
      return;
    }
    _senhaTemporaria = valor;
    const cb = _callbackAposSenha;
    _callbackAposSenha = null;
    const modal = document.getElementById('modalSenha');
    if (modal) modal.classList.add('oculto');
    if (cb) {
      try {
        cb(valor);
      } catch (e) {
        console.error(e);
      }
    } else {
      abrirModalAdmin();
    }
  }

  function exigirSenhaAdmin(acao) {
    abrirModalSenha(acao);
  }

  function abrirModalAdmin() {
    const modal = document.getElementById('modalAdmin');
    if (modal) modal.classList.remove('oculto');
    if (typeof atualizarPainelUsosMapbox === 'function') {
      try { atualizarPainelUsosMapbox(); } catch (_) {}
    }
  }

  function fecharModalAdmin() {
    const modal = document.getElementById('modalAdmin');
    if (modal) modal.classList.add('oculto');
  }

  /**
   * Publica oficinas selecionadas (merge) via Cloud Function.
   * @param {string} senha
   * @param {Array} listaOficinas - registros a publicar
   */
  function publicarComSenha(senha, listaOficinas) {
    if (!global.FirebaseService) {
      return Promise.reject(new Error('FirebaseService não carregado'));
    }
    // Remove fotos e campos locais antes de enviar
    const limpas = (listaOficinas || []).map(function (o) {
      return {
        id: o.uuid || o.id,
        uuid: o.uuid || null,
        idNumerico: typeof o.id === 'number' ? o.id : (o.idNumerico != null ? o.idNumerico : null),
        nome: o.nome,
        endereco: o.endereco || null,
        cidade: o.cidade || null,
        estado: o.estado || null,
        telefone: o.telefone || null,
        mapsLink: o.mapsLink || '',
        lat: o.lat != null ? +o.lat : null,
        lng: o.lng != null ? +o.lng : null,
        verificada: !!o.verificada,
        deletada: false,
        _operacao: o._operacao || (o.origem === 'pendente' || o.oficialId ? 'atualizar' : 'criar'),
        _oficialId: o._oficialId || o.oficialId || o.uuid || null
      };
    });
    return global.FirebaseService.publicarOficinas(senha, limpas);
  }

  function excluirOficialComSenha(senha, id) {
    if (!global.FirebaseService) {
      return Promise.reject(new Error('FirebaseService não carregado'));
    }
    return global.FirebaseService.excluirOficinaOficial(senha, id);
  }

  function backupOficialComSenha(senha) {
    if (!global.FirebaseService) {
      return Promise.reject(new Error('FirebaseService não carregado'));
    }
    return global.FirebaseService.gerarBackupOficial(senha);
  }

  /**
   * Detecta possíveis duplicatas por nome/endereço normalizados.
   */
  function detectarDuplicatas(candidatos, existentes) {
    function norm(s) {
      return (s || '')
        .toString()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
    function tel(t) { return String(t || '').replace(/\D/g, ''); }
    function chave(o) {
      return norm(o.nome) + '|' + norm(o.endereco) + '|' + norm(o.cidade) + '|' + norm(o.estado);
    }
    const mapaExist = new Map();
    const porUuid = new Map();
    const porTel = new Map();
    (existentes || []).forEach(function (o) {
      mapaExist.set(chave(o), o);
      if (o.uuid) porUuid.set(String(o.uuid), o);
      const t = tel(o.telefone);
      if (t.length >= 8) porTel.set(t, o);
    });
    const novas = [];
    const possiveis = [];
    (candidatos || []).forEach(function (c) {
      if (c.uuid && porUuid.has(String(c.uuid))) {
        possiveis.push({ candidato: c, existente: porUuid.get(String(c.uuid)), similaridade: 'uuid' });
        return;
      }
      if (c.oficialId && porUuid.has(String(c.oficialId))) {
        possiveis.push({ candidato: c, existente: porUuid.get(String(c.oficialId)), similaridade: 'oficialId' });
        return;
      }
      const k = chave(c);
      if (mapaExist.has(k)) {
        possiveis.push({ candidato: c, existente: mapaExist.get(k), similaridade: 'chave' });
        return;
      }
      const t = tel(c.telefone);
      if (t.length >= 8 && porTel.has(t)) {
        possiveis.push({ candidato: c, existente: porTel.get(t), similaridade: 'telefone' });
        return;
      }
      let similar = null;
      mapaExist.forEach(function (ex) {
        if (similar) return;
        const nomeC = norm(c.nome);
        const nomeE = norm(ex.nome);
        if (nomeC && nomeE && nomeC === nomeE) similar = ex;
      });
      if (similar) {
        possiveis.push({ candidato: c, existente: similar, similaridade: 'nome' });
      } else {
        novas.push(c);
      }
    });
    return { novas: novas, possiveis: possiveis };
  }

  global.AdminService = {
    abrirModalSenha,
    fecharModalSenha,
    validarSenhaAdmin,
    exigirSenhaAdmin,
    abrirModalAdmin,
    fecharModalAdmin,
    publicarComSenha,
    excluirOficialComSenha,
    backupOficialComSenha,
    detectarDuplicatas
  };

  // Compatibilidade com handlers onclick do HTML original
  global.abrirModalSenha = function (cb) { AdminService.abrirModalSenha(cb); };
  global.fecharModalSenha = function () { AdminService.fecharModalSenha(); };
  global.validarSenhaAdmin = function () { AdminService.validarSenhaAdmin(); };
  global.exigirSenhaAdmin = function (acao) { AdminService.exigirSenhaAdmin(acao); };
  global.abrirModalAdmin = function () { AdminService.abrirModalAdmin(); };
  global.fecharModalAdmin = function () { AdminService.fecharModalAdmin(); };
})(window);
