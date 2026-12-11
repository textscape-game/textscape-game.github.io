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
  function remove(k) {
    delete mem[key(k)];
    if (ok) { try { window.localStorage.removeItem(key(k)); } catch (e) { /* ignore */ } }
  }
  return { get, set, remove, available: () => ok };
})();

G.saveSettings = function () { G.Store.set('settings', G.Settings); };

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
