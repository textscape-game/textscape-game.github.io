'use strict';
// localStorage wrapper. Falls back to memory (no saving) if storage is unavailable.
G.Store = (function () {
  const mem = {};
  let ok = false;
  try {
    const k = '__textscape_test';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    ok = true;
  } catch (e) { ok = false; }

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
    if (ok) { try { window.localStorage.setItem(key(k), raw); } catch (e) { /* quota or blocked */ } }
  }
  return { get, set, available: () => ok };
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
  for (const k of ['color', 'dashColor']) out[k] = G.hexColor(r[k]) || base[k];
  return out;
};
G.loadSettings = function () { G.Settings = G.cleanSettings(G.Store.get('settings', {}), G.DEFAULT_SETTINGS); };
G.saveSettings = function () { G.Store.set('settings', G.Settings); };

// Options > Export / Import settings: your options, key bindings, multiplayer name and host choice
// in one JSON file, to take them to another browser or computer. Progress and levels are not in it
// (levels have their own export in the editor).
G.SettingsFile = (function () {
  const MARK = { game: 'textscape', kind: 'settings', version: 1 };
  const NAME = 'textscape-settings.json';
  function build() {
    const out = Object.assign({}, MARK, { settings: Object.assign({}, G.Settings), keys: G.Binds.get() });
    if (G.Net) out.multiplayer = { name: G.Net.conf().name, host: G.Net.hostKind() };
    return out;
  }
  // Use the settings in a file's text. Sections the file doesn't have stay as they are; bad values
  // are replaced by the current ones. Throws an Error (with a message for the player) if it isn't one.
  function apply(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new Error('that file is not JSON'); }
    if (!d || typeof d !== 'object' || d.game !== MARK.game || d.kind !== MARK.kind) {
      throw new Error('that is not a Textscape settings file');
    }
    if (d.settings && typeof d.settings === 'object') {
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
  }
  return { NAME, build, apply, text: () => JSON.stringify(build(), null, 2) };
})();

// Per-level progress: { [levelKey]: { best, collected: [ids], cleared } }
G.Progress = (function () {
  let cache = null;
  function all() { if (!cache) cache = G.Store.get('progress', {}) || {}; return cache; }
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
  return { get, update, reset };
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
