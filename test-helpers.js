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
  constructor() { this.docs = new Map(); this.ver = new Map(); this.seq = 0; this.antesDoCommit = null; this.tentativasTx = 0; }
  _bump(p) { this.ver.set(p, (this.ver.get(p) || 0) + 1); }
  collection(nome) {
    const db = this;
    return {
      doc(id) { return db._ref(nome, id || ('auto' + String(++db.seq).padStart(17, '0'))); },
      async get() { return db._query(nome); },
      async add(d) { const r = db._ref(nome, 'auto' + String(++db.seq).padStart(17, '0')); await r.set(d); return r; },
      where(campo, op, v) { return { limit: () => ({ get: async () => db._query(nome, (d) => d[campo] === v) }) }; }
    };
  }
  _ref(col, id) {
    const db = this; const path = col + '/' + id;
    return {
      id, path, col,
      async get() { return db._snap(path, id); },
      async set(d, o) { db._set(path, d, o); },
      async delete() { db.docs.delete(path); db._bump(path); }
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
        get: async (ref) => { lidos.set(ref.path, this.ver.get(ref.path) || 0); return this._snap(ref.path, ref.id); },
        set: (ref, d, o) => { escritas.push(['set', ref, d, o]); },
        delete: (ref) => { escritas.push(['del', ref]); }
      };
      const r = await fn(tx);
      if (this.antesDoCommit) { const h = this.antesDoCommit; this.antesDoCommit = null; await h(); } // injeta escrita concorrente
      let conflito = false;
      lidos.forEach((v, p) => { if ((this.ver.get(p) || 0) !== v) conflito = true; });
      if (conflito) continue;                       // Firestore real também reexecuta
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

module.exports = { assert, criarSuite, FakeStorage, FakeFirestore, FieldValue, carregarLocalStorageService };
