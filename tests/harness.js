// Loads the real app code from index.html into a sandbox (no browser, no network)
// so the tests check exactly the code that gets deployed.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function stub() {
  // An object that tolerates anything: any property, any call, any assignment.
  const f = function () { return stub(); };
  return new Proxy(f, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;            // not a promise
      if (k === 'length') return 0;
      if (k === 'style' || k === 'dataset' || k === 'classList') return t[k] || (t[k] = stub());
      if (k in t) return t[k];
      return stub();
    },
    set(t, k, v) { t[k] = v; return true; },
    apply() { return stub(); },
    construct() { return stub(); },
  });
}

function makeStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k), clear: () => m.clear(), key: i => [...m.keys()][i] || null, get length() { return m.size; } };
}

function loadApp(opts = {}) {
  const today = opts.today || '2026-11-26';
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const RealDate = Date;
  const fixedNow = new RealDate(today + 'T10:00:00+02:00').getTime();
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(fixedNow); else super(...a); }
    static now() { return fixedNow; }
  }
  const noop = () => {};
  const document = stub();
  const sandbox = {
    console: opts.quiet === false ? console : { log: noop, warn: noop, error: noop, info: noop, debug: noop },
    Date: FakeDate, Math, JSON, Intl, Promise, Map, Set, WeakMap, Array, Object, String, Number, Boolean, RegExp, Error,
    TypeError, Symbol, Proxy, Reflect, parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop, requestAnimationFrame: noop,
    fetch: () => new Promise(() => {}),                 // network never answers
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    navigator: { onLine: false, userAgent: 'test', serviceWorker: undefined },
    location: { href: 'https://test/', hostname: 'test', search: '', hash: '', reload: noop },
    document, history: stub(), screen: stub(), performance: { now: () => 0 },
    crypto: require('crypto').webcrypto, TextEncoder, TextDecoder, AbortController, URL, URLSearchParams,
    atob: s => Buffer.from(s, 'base64').toString('binary'), btoa: s => Buffer.from(s, 'binary').toString('base64'),
    alert: noop, confirm: () => true, prompt: () => null, matchMedia: () => stub(), getComputedStyle: () => stub(),
    addEventListener: noop, removeEventListener: noop, Notification: undefined, IntersectionObserver: function () { return stub(); },
    MutationObserver: function () { return stub(); }, ResizeObserver: function () { return stub(); },
    Blob: function () { return stub(); }, FileReader: function () { return stub(); }, Image: function () { return stub(); },
  };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const errors = [];
  scripts.forEach((code, i) => {
    try { vm.runInContext(code, ctx, { filename: `index.html#script${i}` }); }
    catch (e) { errors.push(`script ${i}: ${e.message}`); }
  });
  const run = code => vm.runInContext(code, ctx);
  return { ctx, run, errors };
}

module.exports = { loadApp };
