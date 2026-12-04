/**
 * admin-service.js
 * Fluxo administrativo no frontend (plano gratuito Spark — sem Cloud Functions).
 *
 * DUAS camadas, com papéis diferentes:
 *  1) SENHA OPERACIONAL "3003" (abaixo): só uma trava contra toques acidentais de funcionários.
 *     Está no código público → NÃO é segurança.
 *  2) LOGIN do administrador no Firebase Authentication (e-mail + senha da conta criada no console):
 *     é ele que o FIRESTORE exige (regras) para publicar, aprovar, excluir e ler a fila de pendentes.
 *     O login fica salvo no aparelho do administrador; as credenciais NÃO estão no código.
 */

(function (global) {
  'use strict';

  /** Trava operacional (não é autenticação segura). */
  const SENHA_ADMIN_OPERACIONAL = '3003';
  const CHAVE_EMAIL_ADMIN = 'equipecas_admin_email_v1';

  let _callbackAposSenha = null;
  let _loginPendente = null;   // { resolve, reject }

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

  /* ----------------------------- login do administrador (Firebase Auth) ----------------------------- */

  function traduzirErroAuth(err) {
    const c = String((err && err.code) || '').replace('auth/', '');
    const mapa = {
      'invalid-credential': 'E-mail ou senha do administrador incorretos.',
      'wrong-password': 'Senha do administrador incorreta.',
      'user-not-found': 'Não existe conta com esse e-mail no Firebase Authentication.',
      'invalid-email': 'E-mail inválido.',
      'too-many-requests': 'Muitas tentativas. Aguarde alguns minutos.',
      'network-request-failed': 'Sem conexão com a internet.',
      'operation-not-allowed': 'O login por e-mail/senha não está ativado no Firebase (Authentication → Método de login).',
      'unauthorized-domain': 'Este site não está nos “Domínios autorizados” do Firebase Authentication.',
      'user-disabled': 'Esta conta está desativada.'
    };
    return (mapa[c] || ('Falha no login (' + (c || 'erro') + ').'));
  }

  function abrirLoginAdmin() {
    const email = document.getElementById('inputLoginEmail');
    const pass = document.getElementById('inputLoginSenha');
    const msg = document.getElementById('msgLoginAdmin');
    try { if (email) email.value = global.localStorage.getItem(CHAVE_EMAIL_ADMIN) || ''; } catch (_) {}
    if (pass) pass.value = '';
    if (msg) msg.textContent = '';
    const modal = document.getElementById('modalLoginAdmin');
    if (modal) modal.classList.remove('oculto');
    setTimeout(function () { const alvo = (email && email.value) ? pass : email; if (alvo) alvo.focus(); }, 60);
  }

  function fecharLoginAdmin() {
    const modal = document.getElementById('modalLoginAdmin');
    if (modal) modal.classList.add('oculto');
    if (_loginPendente) {
      const p = _loginPendente; _loginPendente = null;
      const e = new Error('Login do administrador cancelado.'); e.code = 'cancelado';
      p.reject(e);
    }
  }

  function enviarLoginAdmin() {
    const email = document.getElementById('inputLoginEmail');
    const pass = document.getElementById('inputLoginSenha');
    const msg = document.getElementById('msgLoginAdmin');
    const e = email ? String(email.value || '').trim() : '';
    const p = pass ? String(pass.value || '') : '';
    if (!e || !p) { if (msg) msg.textContent = 'Informe o e-mail e a senha do administrador.'; return; }
    if (msg) msg.textContent = 'Entrando...';
    global.FirebaseService.loginAdmin(e, p).then(function (usuario) {
      try { global.localStorage.setItem(CHAVE_EMAIL_ADMIN, e); } catch (_) {}
      const modal = document.getElementById('modalLoginAdmin');
      if (modal) modal.classList.add('oculto');
      if (pass) pass.value = '';
      const pend = _loginPendente; _loginPendente = null;
      if (pend) pend.resolve(usuario);
    }).catch(function (err) {
      if (msg) msg.textContent = traduzirErroAuth(err);
    });
  }

  /**
   * Garante que existe um administrador logado no Firebase Authentication.
   * Se já houver sessão salva neste aparelho, segue direto; senão abre o cartão de login.
   */
  function garantirLoginAdmin() {
    if (!global.FirebaseService) return Promise.reject(new Error('FirebaseService não carregado'));
    return global.FirebaseService.aguardarAuth().then(function () {
      if (global.FirebaseService.ehAdminLogado()) return global.FirebaseService.usuarioAtual();
      return new Promise(function (resolve, reject) {
        _loginPendente = { resolve: resolve, reject: reject };
        abrirLoginAdmin();
      });
    });
  }

  function sairAdmin() {
    return global.FirebaseService ? global.FirebaseService.logoutAdmin() : Promise.resolve();
  }

  /* ------------------------------------- operações administrativas ------------------------------------- */

  function comLogin(fn) {
    return garantirLoginAdmin().then(fn);
  }

  /**
   * Publica por MESCLAGEM (core.prepararPublicacao → ops). O 1º parâmetro (senha) é mantido por
   * compatibilidade e ignorado: a autorização é o login do administrador no Firebase + regras.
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
    abrirLoginAdmin,
    fecharLoginAdmin,
    enviarLoginAdmin,
    garantirLoginAdmin,
    sairAdmin,
    traduzirErroAuth,
    publicarComSenha,
    excluirOficialComSenha,
    backupOficialComSenha,
    listarPendentesAdmin,
    aprovarPendenteAdmin,
    descartarPendenteAdmin,
    detectarDuplicatas
  };
  global.abrirLoginAdmin = abrirLoginAdmin;
  global.fecharLoginAdmin = fecharLoginAdmin;
  global.enviarLoginAdmin = enviarLoginAdmin;


  // Compatibilidade com handlers onclick do HTML original
  global.abrirModalSenha = function (cb) { AdminService.abrirModalSenha(cb); };
  global.fecharModalSenha = function () { AdminService.fecharModalSenha(); };
  global.validarSenhaAdmin = function () { AdminService.validarSenhaAdmin(); };
  global.exigirSenhaAdmin = function (acao) { AdminService.exigirSenhaAdmin(acao); };
  global.abrirModalAdmin = function () { AdminService.abrirModalAdmin(); };
  global.fecharModalAdmin = function () { AdminService.fecharModalAdmin(); };
})(window);
