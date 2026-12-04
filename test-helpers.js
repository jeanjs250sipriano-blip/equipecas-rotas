/**
 * test-helpers.js — utilitários de teste (Node, sem dependências).
 * - mini runner;
 * - localStorage falso;
 * - Firestore falso com transações otimistas (retry quando um documento lido muda antes do commit).
 *   ⚠ É um MOCK: não substitui testes no Firebase Emulator / projeto real.
 */
'use strict';
const assert = require('assert');

function criarSuite(nome) {
  const resultados = [];
  console.log('\n=== ' + nome + ' ===');
  return {
    async t(titulo, fn) {
      try { await fn(); resultados.push({ titulo, ok: true }); console.log('  OK   ' + titulo); }
      catch (e) { resultados.push({ titulo, ok: false, erro: e }); console.log('  FAIL ' + titulo + '\n       ' + (e && e.message)); }
    },
    finalizar() {
      const falhas = resultados.filter((r) => !r.ok).length;
      console.log('--- ' + nome + ': ' + (resultados.length - falhas) + '/' + resultados.length + ' aprovados' + (falhas ? ' | ' + falhas + ' FALHA(S)' : ''));
      process.exitCode = falhas ? 1 : 0;
      return { total: resultados.length, falhas };
    }
  };
}

class FakeStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
  snapshot() { return JSON.stringify(Array.from(this.m.entries())); }
}

/** Carrega local-storage.js real com um localStorage falso (cada chamada = "dispositivo" isolado). */
function carregarLocalStorageService(storage) {
  const caminho = require.resolve('./local-storage.js');
  delete require.cache[caminho];
  const anterior = globalThis.localStorage;
  globalThis.localStorage = storage;
  globalThis.EquipecasCore = require('./core.js');
  const svc = require('./local-storage.js');
  return svc;
}

/* ------------------------------------------------------------ Firestore falso */
class FakeFirestore {
  /** opcoes: { regras: função(op,col,id,dadosFinais,{auth,existe}), auth: {uid,email}|null } — simula regras do Firestore. */
  constructor(opcoes) { this.docs = new Map(); this.ver = new Map(); this.seq = 0; this.antesDoCommit = null; this.tentativasTx = 0; this.opcoes = opcoes || {}; }
  setAuth(auth) { this.opcoes.auth = auth; }
  _negar() { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; }
  _regra(op, col, id, dados) {
    if (!this.opcoes.regras) return;
    if (!this.opcoes.regras(op, col, id, dados, { auth: this.opcoes.auth || null, existe: (c, i) => this.docs.has(c + '/' + i), atual: (c, i) => this.docs.get(c + '/' + i) })) this._negar();
  }
  /** Escrita: as regras veem o documento FINAL (merge/update inclusos), como no Firestore real. */
  _escrever(tipo, col, id, d, o) {
    if (!this.opcoes.regras) return;
    const path = col + '/' + id; const existe = this.docs.has(path);
    const final = (o && o.merge && existe) ? Object.assign({}, this.docs.get(path), d) : d;
    this._regra(existe ? 'update' : 'create', col, id, final);
  }
  _bump(p) { this.ver.set(p, (this.ver.get(p) || 0) + 1); }
  collection(nome) {
    const db = this;
    return {
      doc(id) { return db._ref(nome, id || ('auto' + String(++db.seq).padStart(17, '0'))); },
      async get() { db._regra('list', nome, null, null); return db._query(nome); },
      async add(d) { const r = db._ref(nome, 'auto' + String(++db.seq).padStart(17, '0')); await r.set(d); return r; },
      where(campo, op, v) {
        const f = (d) => d[campo] === v;
        return { get: async () => { db._regra('list', nome, null, null); return db._query(nome, f); }, limit: () => ({ get: async () => { db._regra('list', nome, null, null); return db._query(nome, f); } }) };
      }
    };
  }
  _ref(col, id) {
    const db = this; const path = col + '/' + id;
    return {
      id, path, col,
      async get() { db._regra('get', col, id, null); return db._snap(path, id); },
      async set(d, o) { db._escrever('set', col, id, d, o); db._set(path, d, o); },
      async update(d) { db._escrever('update', col, id, d, { merge: true }); if (!db.docs.has(path)) { const e = new Error('not-found'); e.code = 'not-found'; throw e; } db._set(path, d, { merge: true }); },
      async delete() { db._regra('delete', col, id, null); db.docs.delete(path); db._bump(path); }
    };
  }
  _snap(path, id) {
    const d = this.docs.get(path);
    return { exists: d !== undefined, id, data: () => (d ? JSON.parse(JSON.stringify(d)) : undefined) };
  }
  _set(path, d, o) {
    const base = (o && o.merge && this.docs.get(path)) ? this.docs.get(path) : {};
    this.docs.set(path, Object.assign({}, base, JSON.parse(JSON.stringify(d))));
    this._bump(path);
  }
  _query(col, filtro) {
    const docs = [];
    this.docs.forEach((d, p) => {
      if (p.startsWith(col + '/') && (!filtro || filtro(d))) docs.push({ id: p.slice(col.length + 1), data: () => JSON.parse(JSON.stringify(d)), ref: this._ref(col, p.slice(col.length + 1)) });
    });
    return { docs, empty: docs.length === 0, size: docs.length, forEach: (f) => docs.forEach(f) };
  }
  async runTransaction(fn) {
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      this.tentativasTx++;
      const lidos = new Map(); const escritas = [];
      const tx = {
        get: async (ref) => { this._regra('get', ref.col, ref.id, null); lidos.set(ref.path, this.ver.get(ref.path) || 0); return this._snap(ref.path, ref.id); },
        set: (ref, d, o) => { escritas.push(['set', ref, d, o]); },
        delete: (ref) => { escritas.push(['del', ref]); }
      };
      const r = await fn(tx);
      if (this.antesDoCommit) { const h = this.antesDoCommit; this.antesDoCommit = null; await h(); } // injeta escrita concorrente
      let conflito = false;
      lidos.forEach((v, p) => { if ((this.ver.get(p) || 0) !== v) conflito = true; });
      if (conflito) continue;                       // Firestore real também reexecuta
      escritas.forEach((e) => { if (e[0] === 'set') this._escrever('set', e[1].col, e[1].id, e[2], e[3]); else this._regra('delete', e[1].col, e[1].id, null); });
      escritas.forEach((e) => { if (e[0] === 'set') this._set(e[1].path, e[2], e[3]); else { this.docs.delete(e[1].path); this._bump(e[1].path); } });
      return r;
    }
    throw new Error('transação excedeu tentativas');
  }
  /** Semeia documento oficial diretamente (como se existisse no servidor). */
  semear(id, dados) { this._set('oficinas_oficiais/' + id, dados); }
  oficial(id) { return this.docs.get('oficinas_oficiais/' + id); }
}
const FieldValue = { serverTimestamp: () => 'TS' };

/**
 * Simula regras.txt em JS. As LISTAS DE CAMPOS e o UID são lidos do próprio arquivo de regras
 * (para o teste quebrar se o arquivo mudar); tipos/limites espelham as funções do arquivo.
 * ⚠ É uma SIMULAÇÃO: não substitui o Firebase Emulator / regras publicadas.
 */
function regrasSimuladas(textoRegras) {
  const listas = []; const re = /hasOnly\(\[([^\]]*)\]\)/g; let m;
  while ((m = re.exec(textoRegras))) listas.push(m[1].split(',').map((x) => x.trim().replace(/['"]/g, '')));
  const hasAll = /hasAll\(\[([^\]]*)\]\)/.exec(textoRegras)[1].split(',').map((x) => x.trim().replace(/['"]/g, ''));
  const [camposPendente, camposOficialCriar, camposLapide, camposPendenteUpdate] = listas;
  const statusOk = /status in \[([^\]]*)\]/.exec(textoRegras)[1].split(',').map((x) => x.trim().replace(/['"]/g, ''));
  const ehTxt = (d, k, max) => !(k in d) || d[k] == null || (typeof d[k] === 'string' && d[k].length <= max);
  const ehNum = (d, k, lo, hi) => !(k in d) || d[k] == null || (typeof d[k] === 'number' && d[k] >= lo && d[k] <= hi);
  const comuns = (d) => typeof d.nome === 'string' && d.nome.length > 0 && d.nome.length <= 200 && ehTxt(d, 'endereco', 300) && ehTxt(d, 'cidade', 120) &&
    ehTxt(d, 'estado', 60) && ehTxt(d, 'telefone', 40) && ehTxt(d, 'mapsLink', 500) && ehNum(d, 'lat', -90, 90) && ehNum(d, 'lng', -180, 180) && (!('verificada' in d) || typeof d.verificada === 'boolean');
  const oficialValida = (d) => comuns(d) && (!('versao' in d) || Number.isInteger(d.versao)) && (!('deletada' in d) || typeof d.deletada === 'boolean');
  const soEstas = (d, lista) => Object.keys(d).every((k) => lista.indexOf(k) >= 0);
  const pendenteValida = (d, id) => soEstas(d, camposPendente) && hasAll.every((k) => k in d) && id.length >= 16 && id.length <= 64 && d.idUnico === id &&
    d.status === 'aguardando' && d.enviadoEm === 'TS' && comuns(d) && ehTxt(d, 'dispositivo', 64) && ehTxt(d, 'appVersion', 20);
  return function (op, col, id, d, ctx) {
    const leitura = op === 'get' || op === 'list';
    if (col === 'oficinas_oficiais') {
      if (leitura) return true;
      const lapide = ctx.existe('oficinas_excluidas', id);
      if (op === 'create') return oficialValida(d) && soEstas(d, camposOficialCriar) && !lapide;
      if (op === 'update') { const atual = ctx.atual(col, id) || {}; return oficialValida(d) && (d.versao ?? 0) === ((atual.versao ?? 0) + 1) && !lapide; }
      return false;                                              // delete: ninguém apaga
    }
    if (col === 'oficinas_excluidas') return leitura ? true : (op === 'create' && soEstas(d, camposLapide) && d.excluidaEm === 'TS' && ehTxt(d, 'nome', 200));
    if (col === 'oficinas_pendentes') {
      if (leitura) return true;
      if (op === 'create') return pendenteValida(d, id);
      if (op === 'update') {
        const atual = ctx.atual(col, id) || {};
        const mudou = Object.keys(Object.assign({}, d, atual)).filter((k) => JSON.stringify(d[k]) !== JSON.stringify(atual[k]));
        return mudou.every((k) => camposPendenteUpdate.indexOf(k) >= 0) && statusOk.indexOf(d.status) >= 0;
      }
      return false;
    }
    return false;                                                // demais coleções
  };
}

module.exports = { assert, criarSuite, FakeStorage, FakeFirestore, FieldValue, carregarLocalStorageService, regrasSimuladas };
