'use strict';
// Cloud saves: an optional login with Discord, and a copy of the saves file (G.SaveFile) on the server
// in CFG.CLOUD. Playing never needs it. The other side, and how the login is protected: cloud.py.
//
// Everything that asks the server returns a promise of one line for the player (54 characters at most).
// They never fail: what went wrong is the line. The rows that use it: Options > Cloud saves (js/ui.js).
G.Cloud = (function () {
  const KEY = 'cloud';                    // localStorage: { token, grants, ends, name, rev }. Never in a saves file
  const PROOF = 'textscape.cloudproof', DEV = 'textscape.clouddev';   // sessionStorage: a login on its way
  const MAX = 2 * 1024 * 1024;            // letters in a packed save (MAX_SAVE in cloud.py)
  const UNPACKED = 50000000;
  const CODE_FOR = { '10m': '10 minutes', '1h': '1 hour', '1d': '1 day', '1w': '1 week' };
  const WHY = {
    away: "Can't reach the cloud server. Try again later.",
    login: 'Your login has ended. Log in again.',
    slow: 'Too many requests. Wait a minute.',
    busy: 'The cloud server is busy. Try again in a moment.',
    big: 'Your saves are too big for the cloud. Use Export.',
    full: 'The cloud server is full. Use Export for now.',
    nothing: 'Nothing is online yet.',
    late: 'That took too long. Log in again.',
    cancelled: 'Login cancelled.',
    grants: 'Your login no longer allows that. Log in again.',
    nokey: 'The cloud server has no signing key.',
    short: 'A link code has 8 letters and digits.',
  };
  const FAILED = 'That did not work. Try again later.';

  let me = null;                          // the login, as stored (null: logged out)
  let save = null;                        // what's online: { rev, at, before } (null: not known)
  let ticket = '';                        // from the address, right after logging in
  let version = 0;                        // goes up when the rows in Options change
  let working = false;

  class No extends Error { constructor(why, d) { super(why); this.why = why; this.d = d || {}; } }

  // A local copy has no cloud saves, except in tests: ?cloud=URL.
  const base = () => (G.officialSite() ? G.CFG.CLOUD : G.devParam('cloud'));
  const available = () => !!base() && !!(window.crypto && crypto.subtle);

  function keep(d) {
    me = d;
    G.Store.set(KEY, d);
    version++;
  }
  function load() {
    const d = G.Store.get(KEY, null);
    me = d && typeof d === 'object' && typeof d.token === 'string' && d.ends * 1000 > Date.now() ? {
      token: d.token, ends: d.ends, name: typeof d.name === 'string' ? G.toAscii(d.name).slice(0, 16).trim() : '',
      grants: Array.isArray(d.grants) ? d.grants.filter(g => typeof g === 'string') : [],
      rev: Number.isInteger(d.rev) ? d.rev : 0,
    } : null;
  }
  function setSave(s) { save = s && typeof s === 'object' ? s : null; version++; }

  async function ask(method, path, body) {
    const head = {};
    if (me) head.Authorization = 'Bearer ' + me.token;
    if (body) head['Content-Type'] = 'application/json';
    let r, d;
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), path === '/save' || path === '/before' ? 60000 : 15000);
    try {
      r = await fetch(base() + '/cloud' + path, { method, headers: head, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: ctl.signal });
      d = await r.json();
    } catch (e) { throw new No('away'); } finally { clearTimeout(t); }
    if (r.ok) return d;
    if (r.status === 401) { keep(null); setSave(null); }
    throw new No(d && typeof d.err === 'string' ? d.err : 'failed', d);
  }
  // A signed paper (js/passes.js): -> { s, g }, or it fails (why() makes a line of that)
  const paper = (path, body) => (me && available() ? ask('POST', path, body) : Promise.reject(new No('login')));
  const why = (e) => (!(e instanceof No) ? '' : Object.prototype.hasOwnProperty.call(WHY, e.why) ? WHY[e.why] : FAILED);
  // One thing at a time; whatever happens, a line for the player comes out.
  async function run(job) {
    if (working) return 'Still busy with the last one.';
    working = true;
    try { return await job(); } catch (e) {
      if (!(e instanceof No)) { console.error('[cloud]', e); return FAILED; }
      return why(e);
    } finally { working = false; }
  }

  // "25 Dec 16:40" (with the year when it isn't this one)
  function when(secs) {
    const d = new Date(secs * 1000), two = (n) => String(n).padStart(2, '0');
    const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
    return d.getDate() + ' ' + month + ' ' + (d.getFullYear() === new Date().getFullYear() ? two(d.getHours()) + ':' + two(d.getMinutes()) : d.getFullYear());
  }

  // ---------- logging in ----------
  const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  // Leaves the page for Discord. The proof stays here: without it the ticket we come back with is worthless.
  const login = () => run(async () => {
    await ask('GET', '/status');          // (an older or sleeping server: say so here, not on an error page)
    const proof = b64(crypto.getRandomValues(new Uint8Array(32)));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(proof)));
    try { sessionStorage.setItem(PROOF, proof); } catch (e) { return 'This browser blocks storage: the login needs it.'; }
    if (G.devLocal()) sessionStorage.setItem(DEV, location.search);   // (tests: the options in the address)
    go(base() + '/cloud/login?c=' + b64(hash));
    return 'Opening Discord...';
  });
  let go = (url) => { location.href = url; };
  // At boot: did we just come back from Discord? (#cloud=TICKET, or #cloud=!WHY when it didn't work)
  function start() {
    load();
    const h = String(location.hash || '');
    if (!h.startsWith('#cloud=')) return false;
    ticket = h.slice(7);
    try {
      const search = location.search || (G.devLocal() && sessionStorage.getItem(DEV)) || '';
      history.replaceState(null, '', location.pathname + search);
    } catch (e) { /* ignore */ }
    return available();
  }
  const finishLogin = () => run(async () => {
    const t = ticket;
    let proof = '';
    ticket = '';
    try { proof = sessionStorage.getItem(PROOF) || ''; sessionStorage.removeItem(PROOF); } catch (e) { /* blocked */ }
    if (t[0] === '!') throw new No(t.slice(1));
    if (!proof) return 'That login was not started here. Log in again.';   // (a link somebody sent, or a reload)
    const d = await ask('POST', '/claim', { ticket: t, proof });
    entered(d);
    setSave(d.save);
    return 'Logged in' + (me.name ? ' as ' + me.name : '') + '.' + (save && save.at ? ' You have saves online.' : '');
  });
  function entered(d) {
    if (typeof d.token !== 'string' || !(d.ends > 0)) throw new No('failed');
    keep({ token: d.token, ends: d.ends, grants: d.grants, name: d.name || '', rev: 0 });
    load();
  }

  // ---------- link codes ----------
  const pair = (text) => run(async () => {
    const code = String(text).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 8) throw new No('short');
    try { entered(await ask('POST', '/pair', { code })); } catch (e) {
      if (e.why === 'code') return 'Wrong or used code. ' + (e.d.left === 1 ? '1 try' : e.d.left + ' tries') + ' left before a break.';
      if (e.why === 'wait') return 'Too many wrong codes. Wait ' + (e.d.secs > 90 ? Math.ceil(e.d.secs / 60) + ' minutes.' : e.d.secs + ' seconds.');
      throw e;
    }
    await fresh();
    return 'This computer is linked.' + (save && save.at ? ' You have saves online.' : '');
  });
  const makeCode = () => run(async () => {
    const d = await ask('POST', '/code', { for: C.codeFor, admin: C.codeAdmin && has('admin') });
    return 'Code ' + d.code.slice(0, 4) + '-' + d.code.slice(4) + ' works once, until ' + when(d.ends) + '.';
  });

  // ---------- saves ----------
  async function fresh() {
    const d = await ask('GET', '/me');
    if (String(d.grants) !== String(me.grants)) { keep(Object.assign({}, me, { grants: d.grants })); load(); }
    setSave(d.save);
  }
  // what's online, for the rows' notes; quietly (no line for the player)
  function refresh() { if (me && !working && available()) fresh().catch(() => {}); }

  let replace = 0;                        // the newer save the player was warned about
  const upload = () => run(async () => {
    const data = await G.Pack.pack(JSON.stringify(G.SaveFile.build()));
    if (data.length > MAX) throw new No('big');
    let s;
    try { s = await ask('PUT', '/save', { rev: replace || me.rev, data }); } catch (e) {
      if (e.why !== 'newer') throw e;
      replace = e.d.rev;                  // (choosing Upload again replaces that one, and only that one)
      refreshSoon();
      return "Another computer's save is online. Again: replace it.";
    }
    seen(s.rev);
    setSave(s);
    return 'Uploaded.';
  });
  const calm = () => { replace = 0; };    // (the player went on to something else: warn again next time)
  const refreshSoon = () => setTimeout(refresh, 0);
  function seen(rev) { replace = 0; keep(Object.assign({}, me, { rev })); }
  const download = (before) => run(async () => {
    const d = await ask('GET', before ? '/before' : '/save');
    const text = await G.Pack.unpack(String(d.data), UNPACKED);
    const got = G.SaveFile.apply(text);
    // Seen only when all of it is kept here: else the next upload has to ask before it replaces that one.
    if (!before && !got.problem) seen(d.rev);
    if (got.problem === 'full') return 'Not loaded: storage is full. Your saves stay online.';
    return G.SaveFile.describe(got).replace('in that file', 'there');
  });
  const removeSave = () => run(async () => {
    setSave(await ask('DELETE', '/save'));
    replace = 0;
    return 'Removed from the server. Your saves here stay.';
  });

  // ---------- leaving ----------
  function out() { keep(null); setSave(null); replace = 0; }
  const logout = () => run(async () => {
    try { await ask('POST', '/logout', {}); } catch (e) {
      // (the server can't be told: this computer forgets the login anyway)
      if (e.why !== 'login') { out(); return 'Logged out here, but the server could not be told.'; }
    }
    out();
    return 'Logged out.';
  });
  const deleteAccount = () => run(async () => {
    await ask('DELETE', '/account');
    out();
    return 'Deleted from the server. Your saves here stay.';
  });

  function has(grant) { return !!me && available() && me.grants.includes(grant) && me.ends * 1000 > Date.now(); }

  const C = {
    CODE_FOR, codeFor: '1d', codeAdmin: false,
    available, start, login, finishLogin, pair, makeCode, refresh, upload, download, removeSave, logout, deleteAccount, has, when, calm, paper, why,
    get loggedIn() { return !!me; },
    get save() { return save; },
    get version() { return version; },
    get busy() { return working; },
    set go(fn) { go = fn; },              // (tests: where the login would lead)
  };
  return C;
})();
