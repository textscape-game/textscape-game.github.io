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
  if ([0, 1, 2].includes(r.airDashes)) out.airDashes = r.airDashes;
  if (G.FONTS.includes(r.font)) out.font = r.font;
  if (typeof r.counterAt === 'string' && Object.prototype.hasOwnProperty.call(G.COUNTER_SPOTS, r.counterAt)) out.counterAt = r.counterAt;
  for (const k of ['color', 'dashColor']) out[k] = G.hexColor(r[k]) || base[k];
  return out;
};
G.loadSettings = function () { G.Settings = G.cleanSettings(G.Store.get('settings', {}), G.DEFAULT_SETTINGS); };
G.saveSettings = function () { G.Store.set('settings', G.Settings); };

// Options > Export / Import saves: everything the game keeps in this browser, in one JSON file:
// options, key bindings, multiplayer name and host choice, best times and collectibles, and your
// levels. It's how to move saves to another browser or computer (or between the website and a copy
// opened from a file), and a backup in case the browser clears its site data.
// Importing never deletes anything: settings are replaced, progress keeps the better of the two,
// levels are added (a level that is already here with other contents comes in as a copy).
// Settings files from before 2026-12-13 (kind 'settings': no progress, no levels) still import.
G.SaveFile = (function () {
  const MARK = { game: 'textscape', kind: 'saves', version: 1 };
  const OLD_KIND = 'settings';
  const NAME = 'textscape-saves.json';
  const MAX_LEVELS = 500;
  function build() {
    const out = Object.assign({}, MARK, { settings: Object.assign({}, G.Settings), keys: G.Binds.get() });
    if (G.Net) out.multiplayer = { name: G.Net.conf().name, host: G.Net.hostKind() };
    out.progress = G.Progress.all();
    out.levels = G.Custom.list();
    return out;
  }
  // Use a file's text. Sections the file doesn't have stay as they are; bad values are replaced by
  // the current ones. Throws an Error (with a message for the player) if it isn't a Textscape file.
  // Returns what came in: { settings, progress, levels: { added, copies, same, bad } }.
  function apply(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new Error('that file is not JSON'); }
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
  return { NAME, build, apply, describe, text: () => JSON.stringify(build(), null, 2) };
})();

// Per-level progress: { [levelKey]: { best, collected: [ids], cleared } }
G.Progress = (function () {
  let cache = null;
  function all() { if (!cache) cache = G.Store.get('progress', {}) || {}; return cache; }
  // Progress from a saves file, joined with what's here: the better best time, every collectible
  // either one has, cleared if either is. Returns true if it was usable.
  function merge(k, p) {
    if (typeof k !== 'string' || !/^[bc]:/.test(k) || k.length > 80 || !p || typeof p !== 'object') return false;
    const best = typeof p.best === 'number' && isFinite(p.best) && p.best > 0 ? p.best : null;
    const ids = Array.isArray(p.collected) ? p.collected.filter(x => typeof x === 'string' && /^\d{1,3}:\d{1,4}:\d{1,4}$/.test(x)).slice(0, 1000) : [];
    if (best == null && !ids.length && p.cleared !== true) return false;
    update(k, (pr) => {
      if (best != null && (pr.best == null || best < pr.best)) pr.best = best;
      for (const id of ids) if (!pr.collected.includes(id)) pr.collected.push(id);
      if (p.cleared === true) pr.cleared = true;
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

// Custom levels made in the editor: [{ id, name, rooms: [{ name, map: [..], bottomExit }] }]
G.Custom = (function () {
  let cache = null;
  function list() { if (!cache) cache = G.Store.get('custom', []) || []; return cache; }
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
  function create(base, name) {
    const level = {
      id: newId(),
      name: name || (base && base.name) || 'New level',
      rooms: base ? JSON.parse(JSON.stringify(base.rooms)) : [G.Level.emptyRoomDef('room 1')],
    };
    put(level);
    return level;
  }
  return { list, get, put, remove, create };
})();
