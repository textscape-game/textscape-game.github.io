'use strict';
// localStorage wrapper. Falls back to memory (no saving) if storage is unavailable.
// Saves belong to this browser and this site only: the website, a copy opened from a file and a
// local server each have their own. Updates to the game don't touch them.
G.Store = (function () {
  const mem = {};
  let ok = false, failed = false;
  try {
    const k = '__textscape_test';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    ok = true;
  } catch (e) { ok = false; }

  // fresh: nothing of the game's was saved here before this visit (someone playing for the first
  // time; they don't get the "what's new" popup). Checked before anything below writes.
  let fresh = true;
  if (ok) {
    try {
      const LS = window.localStorage;
      for (let i = 0; i < LS.length && fresh; i++) {
        const k = LS.key(i) || '';
        if (k.startsWith(G.CFG.STORE_PREFIX) || k.startsWith(G.CFG.OLD_STORE_PREFIX)) fresh = false;
      }
    } catch (e) { /* blocked: treat as fresh */ }
  }

  // The game used to be called Glyph Dash: copy its saves (progress, levels, keys...) once.
  if (ok) {
    try {
      const LS = window.localStorage, NEW = G.CFG.STORE_PREFIX, OLD = G.CFG.OLD_STORE_PREFIX;
      if (LS.getItem(NEW + 'migrated') == null) {
        for (let i = 0; i < LS.length; i++) {
          const k = LS.key(i);
          if (k && k.startsWith(OLD) && LS.getItem(NEW + k.slice(OLD.length)) == null) LS.setItem(NEW + k.slice(OLD.length), LS.getItem(k));
        }
        LS.setItem(NEW + 'migrated', '1');
      }
    } catch (e) { /* quota or blocked: start fresh */ }
  }

  function key(k) { return G.CFG.STORE_PREFIX + k; }
  function get(k, def) {
    let raw = mem[key(k)];
    if (ok) { try { raw = window.localStorage.getItem(key(k)); } catch (e) { /* ignore */ } }
    if (raw == null) return def;
    try { return JSON.parse(raw); } catch (e) { return def; }
  }
  function set(k, val) {
    const raw = JSON.stringify(val);
    mem[key(k)] = raw;
    if (ok) {
      try { window.localStorage.setItem(key(k), raw); failed = false; } catch (e) { failed = true; /* full or blocked */ }
    }
  }
  return {
    get, set,
    available: () => ok,
    failed: () => failed,   // the last save didn't go through (the title screen says so)
    get fresh() { return fresh; },
  };
})();

// ---------- settings (Options & assist) ----------
// G.Settings is one object for the whole session. Screens change it in place, so everything that
// holds it (a level being played, its player) sees a change at once.
// Saved or imported data -> clean settings: every value is checked, anything missing or wrong
// comes from base, and unknown keys are dropped.
G.cleanSettings = function (raw, base) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = Object.assign({}, base);
  for (const k in G.DEFAULT_SETTINGS) {
    if (typeof G.DEFAULT_SETTINGS[k] === 'boolean' && typeof r[k] === 'boolean') out[k] = r[k];
  }
  if (typeof r.speed === 'number' && isFinite(r.speed)) out.speed = G.clamp(Math.round(r.speed * 10) / 10, 0.5, 1);
  if (typeof r.othersAlpha === 'number' && isFinite(r.othersAlpha)) out.othersAlpha = G.clamp(Math.round(r.othersAlpha * 10) / 10, 0.1, 1);
  if ([0, 1, 2].includes(r.airDashes)) out.airDashes = r.airDashes;
  if (G.FONTS.includes(r.font)) out.font = r.font;
  if (typeof r.ghost === 'string' && Object.prototype.hasOwnProperty.call(G.GHOSTS, r.ghost)) out.ghost = r.ghost;
  if (typeof r.roomTimes === 'string' && Object.prototype.hasOwnProperty.call(G.ROOM_TIMES, r.roomTimes)) out.roomTimes = r.roomTimes;
  else if (r.ghost === 'off') out.roomTimes = 'off';   // (settings from before 2.0, when no ghost also meant no times)
  if (typeof r.counterAt === 'string' && Object.prototype.hasOwnProperty.call(G.COUNTER_SPOTS, r.counterAt)) out.counterAt = r.counterAt;
  for (const k of ['color', 'dashColor']) out[k] = G.hexColor(r[k]) || base[k];
  // cosmetics: ids (whether it's known and unlocked is checked where it's used: G.Cosmetics.equipped)
  for (const k of ['look', 'deathFx', 'trailFx', 'spawnFx', 'dustFx']) if (typeof r[k] === 'string' && /^[a-z0-9_-]{1,20}$/i.test(r[k])) out[k] = r[k];
  return out;
};
G.loadSettings = function () { G.Settings = G.cleanSettings(G.Store.get('settings', {}), G.DEFAULT_SETTINGS); };
G.saveSettings = function () { G.Store.set('settings', G.Settings); };

// Options > Export / Import saves: everything the game keeps in this browser, in one JSON file:
// options, key bindings, multiplayer name and host choice, best times and collectibles, earned
// achievements, lifetime counts, bought cosmetics, and your levels. It's how to move saves to another browser or computer (or between the website and a copy
// opened from a file), and a backup in case the browser clears its site data.
// Importing never deletes anything: settings are replaced, progress keeps the better of the two,
// levels are added (a level that is already here with other contents comes in as a copy).
// Settings files from before 2026-12-13 (kind 'settings': no progress, no levels) still import.
G.SaveFile = (function () {
  const MARK = { game: 'textscape', kind: 'saves', version: 1 };
  const OLD_KIND = 'settings';
  const MOVE_KIND = 'move';         // saves from the game's old address (G.Move below)
  const NAME = 'textscape-saves.json';
  const MAX_LEVELS = 500;
  // Records other files keep (daily challenge, climb, ghosts...): name -> { all(): what goes in the
  // file, merge(raw): joins a file's part with what's here and returns true if anything came in (the
  // file isn't trusted: check everything), reset(): Options > Reset progress }
  const records = new Map();
  const addRecords = (name, r) => { records.set(name, r); };
  // Saves brought from the old address: { game, kind: 'move', version, store: { settings, binds, net,
  // progress, custom } }, the values that address kept, as they were stored. Turned into a saves file.
  function fromMove(d) {
    const s = d.store && typeof d.store === 'object' ? d.store : {};
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : undefined);
    const net = obj(s.net);
    return Object.assign({}, MARK, {
      settings: obj(s.settings), keys: obj(s.binds), progress: obj(s.progress),
      levels: Array.isArray(s.custom) ? s.custom : undefined,
      multiplayer: net ? { name: net.name, host: net.p2p === true ? 'p2p' : net.public === true ? 'public' : 'private' } : undefined,
    });
  }
  function build() {
    const out = Object.assign({}, MARK, { settings: Object.assign({}, G.Settings), keys: G.Binds.get() });
    if (G.Net) out.multiplayer = { name: G.Net.conf().name, host: G.Net.hostKind() };
    out.progress = G.Progress.all();
    out.unlocks = G.Cosmetics.all();   // earned achievements: { id: when }
    out.stats = G.Stats.all();         // lifetime counts
    out.bought = G.Cosmetics.bought(); // cosmetics from the shop: { id: when }
    for (const [name, r] of records) out[name] = r.all();
    out.levels = G.Custom.list();
    return out;
  }
  // Use a file's text. Sections the file doesn't have stay as they are; bad values are replaced by
  // the current ones. Throws an Error (with a message for the player) if it isn't a Textscape file.
  // Returns what came in: { settings, progress, levels: { added, copies, same, bad } }.
  function apply(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new Error('that file is not JSON'); }
    if (d && typeof d === 'object' && d.game === MARK.game && d.kind === MOVE_KIND) d = fromMove(d);
    if (!d || typeof d !== 'object' || d.game !== MARK.game || (d.kind !== MARK.kind && d.kind !== OLD_KIND)) {
      throw new Error('that is not a Textscape saves file');
    }
    const got = { settings: false, progress: 0, levels: null };
    if (d.settings && typeof d.settings === 'object') {
      got.settings = true;
      const color = G.Settings.color;
      Object.assign(G.Settings, G.cleanSettings(d.settings, G.Settings));
      G.saveSettings();
      if (G.Net && G.Settings.color !== color) G.Net.lookChanged();   // others see the new color
    }
    if (d.keys && typeof d.keys === 'object') G.Binds.replace(d.keys);
    const mp = d.multiplayer;
    if (G.Net && mp && typeof mp === 'object') {
      if (typeof mp.name === 'string') G.Net.setName(mp.name);       // (ignored if it isn't a usable name)
      if (typeof mp.host === 'string') G.Net.setHostKind(mp.host);
    }
    if (d.progress && typeof d.progress === 'object' && !Array.isArray(d.progress)) {
      for (const k of Object.keys(d.progress).slice(0, 5000)) if (G.Progress.merge(k, d.progress[k])) got.progress++;
    }
    if (Array.isArray(d.levels)) got.levels = importLevels(d.levels.slice(0, MAX_LEVELS));
    // counts, purchases and earned achievements (and any the import earns): they count as progress
    // in the message. (Each takes only what it knows: the file isn't trusted.)
    const before = Object.keys(G.Cosmetics.all()).length;
    const grew = G.Stats.merge(d.stats);
    G.Cosmetics.merge(d.unlocks);
    const paid = G.Cosmetics.mergeBought(d.bought);
    for (const [name, r] of records) if (d[name] != null && r.merge(d[name])) got.progress++;
    G.Cosmetics.check();
    if ((grew || paid || Object.keys(G.Cosmetics.all()).length > before) && !got.progress) got.progress = 1;
    return got;
  }
  // A level keeps its id when that id is free here, so its best times and collectibles still match.
  function importLevels(list) {
    const n = { added: 0, copies: 0, same: 0, bad: 0 };
    const body = (l) => JSON.stringify({ name: l.name, rooms: l.rooms });
    for (const raw of list) {
      let clean;
      try { clean = G.Editor.sanitize(raw); } catch (e) { n.bad++; continue; }
      const id = raw && typeof raw.id === 'string' && /^[a-z0-9_-]{1,40}$/i.test(raw.id) ? raw.id : null;
      const here = id && G.Custom.get(id);
      if (here) {
        let same = false;
        try { same = body(G.Editor.sanitize(here)) === body(clean); } catch (e) { /* a broken level here: keep both */ }
        if (same) { n.same++; continue; }
        G.Custom.create(clean, clean.name.slice(0, 31) + ' (backup)');
        n.copies++;
      } else if (id) {
        G.Custom.put({ id, name: clean.name, rooms: clean.rooms });
        n.added++;
      } else {
        G.Custom.create(clean, clean.name);
        n.added++;
      }
    }
    return n;
  }
  // For the Options message line (54 characters): "Loaded settings, progress, 3 levels (1 as a copy)."
  function describe(got) {
    const parts = [];
    if (got.settings) parts.push('settings');
    if (got.progress) parts.push('progress');
    const L = got.levels || { added: 0, copies: 0, same: 0, bad: 0 };
    const n = L.added + L.copies;
    if (n) parts.push(n + (n === 1 ? ' level' : ' levels') + (L.copies ? (L.copies === 1 ? ' (1 as a copy)' : ' (' + L.copies + ' as copies)') : ''));
    let msg = parts.length ? 'Loaded ' + parts.join(', ') + '.' : 'Nothing new in that file.';
    if (L.same && !n) msg += ' Its levels are here already.';
    if (L.bad) msg += ' Skipped ' + L.bad + ' broken.';
    return msg;
  }
  return { NAME, build, apply, describe, addRecords, resetRecords: () => { for (const r of records.values()) r.reset(); }, text: () => JSON.stringify(build(), null, 2) };
})();

// Text packed into an address: 'r.' + deflated base64 (- and _ instead of + and /), or 'j.' + plain base64
// in a browser that can't deflate. Used by G.Move and by links to levels (js/share.js).
G.Pack = (function () {
  async function pack(text) {
    let bytes = new TextEncoder().encode(text), kind = 'j';
    try {
      const small = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      bytes = new Uint8Array(await new Response(small).arrayBuffer()); kind = 'r';
    } catch (e) { /* an old browser */ }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return kind + '.' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // max: more bytes than this is an error (a small text can unpack to a huge one)
  async function unpack(s, max) {
    const m = /^([rj])\.([A-Za-z0-9_-]+)$/.exec(s);
    if (!m) throw new Error('not packed text');
    const b64 = m[2].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (m[1] === 'j') {
      if (bytes.length > max) throw new Error('too big');
      return new TextDecoder().decode(bytes);
    }
    const from = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
    for (let n = 0; ;) {
      const { done, value } = await from.read();
      if (done) break;
      n += value.length;
      if (n > max) { from.cancel().catch(() => {}); throw new Error('too big'); }
      parts.push(value);
    }
    return new Response(new Blob(parts)).text();
  }
  return { pack, unpack };
})();

// ---------- saves brought from the old address (version 1.8) ----------
// The game moved from mladiburneraccount.github.io/textscape/ to textscape-game.github.io. Saves
// belong to one address, so a small page left at the old one reads them there and forwards here
// with them in the address: #move=<tag>.<base64url>, tag 'r' = deflate-raw JSON, 'j' = plain JSON
// (a G.SaveFile 'move' kind). It counts only when the page came from CFG.OLD_SITE (the forwarding
// page sends its origin as the referrer): a link from any other site, or typed or pasted in with no
// referrer, is ignored. The title screen asks before anything comes in (scene 'move' in ui.js), and
// the same saves are never asked about twice.
G.Move = (function () {
  const MAX = 4000000;              // characters after #move= (more is not a real move)
  let state = 'none';               // none | busy (decoding) | ready (to ask) | done
  let data = null, hash = '';
  const oldSite = () => G.devParam('oldsite') || G.CFG.OLD_SITE;   // (?oldsite= only on local test pages)
  function fromOld(ref) {
    try { return !!ref && new URL(ref).origin === oldSite(); } catch (e) { return false; }
  }
  function hashOf(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36) + '.' + s.length.toString(36);
  }
  const seenList = () => { const l = G.Store.get('moveSeen', []); return Array.isArray(l) ? l : []; };
  async function decode(s) {
    const d = JSON.parse(await G.Pack.unpack(s, 50000000));
    if (!d || d.game !== 'textscape' || d.kind !== 'move' || !d.store || typeof d.store !== 'object') throw new Error('not saves');
    return d;
  }
  function dropHash() {
    try { if (/^#move=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
  }
  // What the saves hold, as lines for the question (empty: nothing worth asking about).
  function summary(d) {
    const s = ((d || data) && (d || data).store) || {};
    const out = [];
    if (s.settings || s.binds || s.net) out.push('your options, keys and name');
    const np = s.progress && typeof s.progress === 'object' ? Object.keys(s.progress).length : 0;
    if (np) out.push('progress in ' + np + (np === 1 ? ' level' : ' levels'));
    const nl = Array.isArray(s.custom) ? s.custom.length : 0;
    if (nl) out.push(nl + (nl === 1 ? ' level' : ' levels') + ' you made');
    return out;
  }
  function remember() {
    const l = seenList().filter(h => h !== hash);
    l.push(hash);
    G.Store.set('moveSeen', l.slice(-20));
  }
  // At boot: look at the address. ref: the referrer (tests pass one).
  function start(ref) {
    const h = String(location.hash || '');
    if (!h.startsWith('#move=')) return;
    const s = h.slice(6);
    if (!fromOld(ref === undefined ? document.referrer : ref) || s.length > MAX) { dropHash(); return; }
    hash = hashOf(s);
    if (seenList().includes(hash)) { dropHash(); return; }   // asked about these already
    state = 'busy';
    decode(s).then((d) => {
      if (summary(d).length) { data = d; state = 'ready'; } else { state = 'done'; remember(); dropHash(); }
    }, () => { state = 'none'; dropHash(); });
  }
  // The player's answer. Yes: the saves come in (returns what came in, for G.SaveFile.describe).
  function answer(yes) {
    const d = data;
    data = null; state = 'done';
    remember(); dropHash();
    return yes && d ? G.SaveFile.apply(JSON.stringify(d)) : null;
  }
  return {
    start, answer, summary, fromOld, decode,
    get busy() { return state === 'busy'; },
    get ready() { return state === 'ready'; },
  };
})();

// Per-level progress: { [levelKey]: { best, collected: [ids], cleared } }
G.Progress = (function () {
  let cache = null;
  function all() { if (!cache) cache = G.Store.get('progress', {}) || {}; return cache; }
  // Progress from a saves file, joined with what's here: the better best time, every collectible
  // either one has, cleared if either is. Returns true if it was usable.
  function merge(k, p) {
    if (typeof k !== 'string' || !/^[bcuxs]:/.test(k) || k.length > 80 || !p || typeof p !== 'object') return false;
    const best = typeof p.best === 'number' && isFinite(p.best) && p.best > 0 ? p.best : null;
    const ids = Array.isArray(p.collected) ? p.collected.filter(x => typeof x === 'string' && /^\d{1,3}:\d{1,4}:\d{1,4}$/.test(x)).slice(0, 1000) : [];
    const opened = p.opened === true && !!G.SECRET_LEVEL && k === G.Levels.key(G.SECRET_LEVEL);   // (The Gauntlet, found)
    if (best == null && !ids.length && p.cleared !== true && !opened) return false;
    update(k, (pr) => {
      if (best != null && (pr.best == null || best < pr.best)) pr.best = best;
      for (const id of ids) if (!pr.collected.includes(id)) pr.collected.push(id);
      if (p.cleared === true) pr.cleared = true;
      if (opened) pr.opened = true;
    });
    return true;
  }
  function get(k) {
    const p = all()[k];
    return p ? p : { best: null, collected: [], cleared: false };
  }
  function update(k, fn) {
    const a = all();
    const p = a[k] || { best: null, collected: [], cleared: false };
    fn(p);
    a[k] = p;
    G.Store.set('progress', a);
  }
  function reset() { cache = {}; G.Store.set('progress', cache); }
  return { get, update, reset, merge, all };
})();

// Custom levels made in the editor: [{ id, name, rooms: [{ name, map: [..], bottomExit, nums }] }]
G.Custom = (function () {
  let cache = null;
  function list() {
    if (cache) return cache;
    cache = G.Store.get('custom', []) || [];
    // (portals and bridges from before 2.0 was finished)
    let old = false;
    for (const l of Array.isArray(cache) ? cache : []) {
      try { for (const r of l.rooms) old = G.Level.modern(r) || old; } catch (e) { /* a broken level: left as it is */ }
    }
    if (old) persist();
    return cache;
  }
  function persist() { G.Store.set('custom', list()); }
  function get(id) { return list().find(l => l.id === id) || null; }
  function put(level) {
    const l = list();
    const i = l.findIndex(x => x.id === level.id);
    if (i >= 0) l[i] = level; else l.push(level);
    persist();
  }
  function remove(id) { cache = list().filter(l => l.id !== id); persist(); }
  function newId() { return 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); }
  // a copy of a built-in room: its sealed door is a wall, and there's no secret way out
  function plain(r) {
    delete r.secret; delete r.chase; delete r.boss;
    if (Array.isArray(r.map)) r.map = r.map.map(row => String(row).replace(/D/g, '#'));
    return r;
  }
  function create(base, name) {
    const level = {
      id: newId(),
      name: name || (base && base.name) || 'New level',
      rooms: base ? JSON.parse(JSON.stringify(base.rooms)).map(plain) : [G.Level.emptyRoomDef('room 1')],
    };
    put(level);
    return level;
  }
  return { list, get, put, remove, create };
})();
