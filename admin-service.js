/**
 * admin-service.js
 * Fluxo administrativo no frontend (plano gratuito Spark — sem Cloud Functions).
 *
 * SEM login: a senha operacional "3003" (abaixo) é só uma trava contra toques acidentais — está no código
 * público, NÃO é segurança. O Firestore valida formato e impede apagar documentos (regras.txt).
 */

(function (global) {
  'use strict';

  /** Trava operacional (não é autenticação segura). */
  const SENHA_ADMIN_OPERACIONAL = '3003';

  let _callbackAposSenha = null;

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
  }

  /** Confere a senha operacional e executa a ação pedida. */
  function validarSenhaAdmin() {
    const input = document.getElementById('inputSenhaAdmin');
    const valor = input ? String(input.value || '').trim() : '';
    if (!valor) {
      alert('Informe a senha administrativa.');
      return;
    }
    if (valor !== SENHA_ADMIN_OPERACIONAL) {
      alert('Senha incorreta.');
      if (input) { input.value = ''; input.focus(); }
      return;
    }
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
    const m = document.getElementById('modalAdmin');
    if (m) m.classList.remove('oculto');
    if (typeof atualizarPainelUsosMapbox === 'function') {
      atualizarPainelUsosMapbox();
    }
  }

  function fecharModalAdmin() {
    const m = document.getElementById('modalAdmin');
    if (m) m.classList.add('oculto');
  }

  /* ------------------------------------- operações administrativas ------------------------------------- */

  function comLogin(fn) {      // sem login: só executa (a senha 3003 já foi conferida na interface)
    return Promise.resolve().then(fn);
  }

  /**
   * Publica por MESCLAGEM (core.prepararPublicacao → ops). O 1º parâmetro (senha) é mantido por
   * compatibilidade e ignorado: não há login: a senha 3003 é conferida na interface.
   */
  function publicarComSenha(_senha, ops, opcoes) {
    return comLogin(function () { return global.FirebaseService.publicarOficinas(ops, opcoes); });
  }

  function excluirOficialComSenha(_senha, id) {
    return comLogin(function () { return global.FirebaseService.excluirOficinaOficial(id); });
  }

  /** Cópia do catálogo oficial (leitura pública — não exige login). */
  function backupOficialComSenha(_senha) {
    if (!global.FirebaseService) return Promise.reject(new Error('FirebaseService não carregado'));
    return global.FirebaseService.gerarBackupOficial();
  }

  function listarPendentesAdmin() { return comLogin(function () { return global.FirebaseService.listarPendentes(); }); }
  function aprovarPendenteAdmin(id, opcoes) { return comLogin(function () { return global.FirebaseService.aprovarPendente(id, opcoes); }); }
  function descartarPendenteAdmin(id) { return comLogin(function () { return global.FirebaseService.descartarPendente(id); }); }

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
    SENHA_ADMIN_OPERACIONAL,
    abrirModalSenha,
    fecharModalSenha,
    validarSenhaAdmin,
    exigirSenhaAdmin,
    abrirModalAdmin,
    fecharModalAdmin,
    publicarComSenha,
    excluirOficialComSenha,
    backupOficialComSenha,
    listarPendentesAdmin,
    aprovarPendenteAdmin,
    descartarPendenteAdmin,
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
