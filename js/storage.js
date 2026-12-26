'use strict';
// localStorage wrapper. Falls back to memory (no saving) if storage is unavailable.
// Saves belong to this browser and this site only: the website, a copy opened from a file and a
// local server each have their own. Updates to the game don't touch them.
// A text's sum: tells whether two are the same without keeping them (not a secret). '1abc.4f': hash, length.
G.textSum = function (s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + '.' + s.length.toString(36);
};

G.Store = (function () {
  const mem = {};
  let LS = null;       // the browser's storage, if it can be read
  let ok = false;      // it also takes what is written (a full one can only be read)
  function probe(initial = false) {
    try {
      if (!LS) {
        const storage = window.localStorage;
        storage.getItem('');
        // If reads were blocked at boot we never loaded the player's previous
        // data. Don't write over it when access returns. A reload will read it.
        if (!initial) {
          for (let i = 0; i < storage.length; i++) {
            const name = storage.key(i) || '';
            if (name.startsWith(G.CFG.STORE_PREFIX) || name.startsWith(G.CFG.OLD_STORE_PREFIX)) return;
          }
        }
        LS = storage;
      }
      const k = '__textscape_test';
      LS.setItem(k, '1');
      LS.removeItem(k);
      ok = true;
    } catch (e) { /* full or blocked */ }
  }
  probe(true);

  // fresh: nothing of the game's was saved here before this visit (someone playing for the first
  // time; they don't get the "what's new" popup). Checked before anything below writes.
  let fresh = true;
  if (LS) {
    try {
      for (let i = 0; i < LS.length && fresh; i++) {
        const k = LS.key(i) || '';
        if (k.startsWith(G.CFG.STORE_PREFIX) || k.startsWith(G.CFG.OLD_STORE_PREFIX)) fresh = false;
      }
    } catch (e) { /* blocked: treat as fresh */ }
  }

  // The game used to be called Glyph Dash: copy its saves (progress, levels, keys...) once.
  if (ok) {
    try {
      const NEW = G.CFG.STORE_PREFIX, OLD = G.CFG.OLD_STORE_PREFIX;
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
  // The keys whose newest value the browser didn't take (full, or blocked since): only in memory. Each stays
  // here until that very key is written, so a save that works never hides another one that didn't.
  const unsaved = new Set();
  // A visit-only import has to be retried as a whole, including later edits to its keys.
  // Keep the original disk values too, so another tab's changes aren't overwritten.
  const pending = new Map();             // key -> { old, value }
  const onDisk = (k) => { try { return LS ? LS.getItem(key(k)) : null; } catch (e) { return null; } };
  // v: the text to keep (null: the key goes) -> true when that is what the storage holds now
  function put(k, v) {
    try {
      if (v === null) LS.removeItem(key(k)); else { LS.setItem(key(k), v); ok = true; }
      return true;
    } catch (e) { return !!LS && onDisk(k) === v; }
  }
  const wanted = (k) => { const v = mem[key(k)]; return v === undefined ? null : v; };
  // the ones that get shorter first: so there is always room for the rest
  const byGrowth = (keys, to) => {
    const grows = new Map(keys.map(k => [k, (to(k) || '').length - (onDisk(k) || '').length]));
    return keys.sort((a, b) => grows.get(a) - grows.get(b));
  };
  function write(k) {
    const v = wanted(k), e = undo && undo[k];
    if (e && owed.has(k)) {                 // an old value on its way back (see below)
      if (before(e, onDisk(k)) === undefined) {   // ...but another window has saved something since: that is newer
        delete mem[key(k)]; unsaved.delete(k); owed.delete(k); reread();
        return true;
      }
    } else if (e && v !== null && G.textSum(v) === e[0]) {
      // The very text the import had left there, and now it is really meant: the note must not take it back.
      const rest = Object.assign({}, undo);
      delete rest[k];
      if (!putNote(rest)) { unsaved.add(k); return false; }
    }
    if (put(k, v)) { unsaved.delete(k); owed.delete(k); } else unsaved.add(k);
    return !unsaved.has(k);
  }
  function retryWrites() {
    for (const k of byGrowth(Array.from(unsaved), wanted)) write(k);
    if (undo && !Object.keys(undo).some(k => unsaved.has(k))) putNote({});   // (all settled)
  }
  function retry() {
    retryWrites();
    // A different tab may have started an import since this page loaded.
    if (!pending.size || !ok || unsaved.size || undo || onDisk(UNDO) !== null) return;
    for (const [k, item] of pending) if (onDisk(k) !== item.old) return;
    const failed = saveBatch(pending.keys(), k => pending.get(k).value);
    if (failed) { restore(failed); return; }
    for (const [k, item] of pending) mem[key(k)] = item.value;
    pending.clear();
  }
  function get(k, def) {
    let raw = mem[key(k)];
    if (!(stage && stage.has(k))) {
      if (pending.has(k)) raw = pending.get(k).value;
      else if (LS && !unsaved.has(k)) { try { raw = LS.getItem(key(k)); } catch (e) { /* ignore */ } }
    }
    if (raw == null) return def;
    try { return JSON.parse(raw); } catch (e) { return def; }
  }
  // true: it is really kept. (It is in memory in any case, for this visit.)
  function set(k, val) {
    if (!stage && !LS) probe();
    if (!stage && pending.has(k)) {
      pending.get(k).value = JSON.stringify(val);
      if (LS && !ok) probe();
      retry();
      return !pending.has(k);
    }
    if (stage && !stage.has(k)) stage.set(k, mem[key(k)]);
    mem[key(k)] = JSON.stringify(val);
    if (stage) return true;                 // (commit() sees whether it can be kept)
    owed.delete(k);
    const done = write(k);
    if (done && (unsaved.size || undo || pending.size)) retry();
    return done;
  }

  // ---------- all or nothing (an import: G.SaveFile) ----------
  // From begin() on, set() only fills the memory. commit() writes it all, and the browser can stop taking things
  // after any of the writes (or the page can be closed). So a note goes first, under the key UNDO: how to get from what
  // the import writes back to what was there, for every key it changes. The import counts from the moment
  // the note is removed. A note that is still there at a page load means: put it back.
  //   { key: [sum of the import's text, sum of the old one, letters the same at the start, at the end, the old ones
  //   between] }, or only the first when the key wasn't there
  // A key is put back only while it holds exactly what the import wrote: anything else was saved later.
  // The note is a few hundred letters. When the import doesn't fit with them, they go to this tab's own storage
  // (sessionStorage has room of its own): that outlives a page load, but not the tab. Without any note nothing is written.
  const UNDO = 'undo';
  let stage = null;                      // key -> what mem held at begin() (null: no import going on)
  let undo = null;                       // the note, as it is in the storage
  let tabNote = false;                   // sessionStorage is optional unless it holds a recovery note
  const owed = new Set();                // unsaved keys whose old value still has to go back
  const holders = [];                    // what the modules do to read their part again: they keep it in memory
  function noteOf(old, now) {
    if (old === null) return [G.textSum(now)];
    const most = Math.min(old.length, now.length);
    let a = 0, z = 0;
    while (a < most && old[a] === now[a]) a++;
    while (z < most - a && old[old.length - 1 - z] === now[now.length - 1 - z]) z++;
    return [G.textSum(now), G.textSum(old), a, z, old.slice(a, old.length - z)];
  }
  // note: {}: away with it. inTab: only in the tab's own storage -> whether that worked
  function putNote(note, inTab) {
    const text = Object.keys(note).length ? JSON.stringify(note) : null;
    let done = !(text && inTab) && put(UNDO, text);
    try {
      if (text && !done) {
        window.sessionStorage.setItem(key(UNDO), text);
        tabNote = true; done = true;
      } else if (tabNote) {
        window.sessionStorage.removeItem(key(UNDO));
        tabNote = false;
      }
    } catch (e) { done = false; }
    if (done) undo = text && note;
    return done;
  }
  const readNote = (text) => { try { const n = JSON.parse(text); return n && typeof n === 'object' && !Array.isArray(n) ? n : {}; } catch (e) { return {}; } };
  // the old text (null: the key wasn't there); undefined: this isn't what the import wrote
  function before(e, now) {
    if (!Array.isArray(e) || now === null || G.textSum(now) !== e[0]) return undefined;
    if (e.length === 1) return null;
    const old = now.slice(0, e[2]) + e[4] + now.slice(now.length - e[3]);
    return G.textSum(old) === e[1] ? old : undefined;
  }
  function begin() {
    if (!ok) probe();
    if (!undo && recover()) tellAll();   // (another window's import stopped halfway)
    retry();
    stage = new Map();
  }
  const tellAll = () => { for (const fn of holders) fn(); };
  // The memory as it was at begin().
  function forget() {
    for (const [k, v] of stage || []) if (v === undefined) delete mem[key(k)]; else mem[key(k)] = v;
    stage = null;
  }
  function rollback() { forget(); tellAll(); }
  // -> 'saved', or 'visit' (this browser keeps nothing: it counts for this visit), or, with everything in the game as
  // it was at begin(): 'full' (nothing in the storage has changed either), 'torn' (something there has, and it
  // couldn't be put back yet: retry() does that, or the next page load)
  function commit() {
    if (!ok && !undo) {
      for (const k of stage.keys()) {
        const old = pending.has(k) ? pending.get(k).old : onDisk(k);
        pending.set(k, { old, value: wanted(k) });
        unsaved.delete(k);
      }
      forget();
      return 'visit';
    }
    if (unsaved.size || undo || pending.size) { rollback(); return undo ? 'torn' : 'full'; }
    const failed = saveBatch(stage.keys(), wanted);
    if (!failed) { stage = null; return 'saved'; }
    forget();
    restore(failed);
    tellAll();
    return owed.size ? 'torn' : 'full';
  }
  // Both the first attempt and a retry use the same recovery note. On failure
  // return the old values for any writes the browser wouldn't let us undo.
  function saveBatch(names, value) {
    const keys = byGrowth(Array.from(names).filter(k => onDisk(k) !== value(k)), value), old = new Map(), note = {};
    if (!keys.length) return null;
    for (const k of keys) { old.set(k, onDisk(k)); note[k] = noteOf(old.get(k), value(k)); }
    for (const inTab of [false, true]) {
      if (!putNote(note, inTab)) continue;
      // (looked at once more before the note goes)
      if (keys.every(k => put(k, value(k))) && keys.every(k => onDisk(k) === value(k)) && putNote({})) return null;
      for (const k of byGrowth(keys, q => old.get(q))) if (onDisk(k) !== old.get(k) && !put(k, old.get(k))) owed.add(k);
      if (owed.size || !putNote({})) break;
    }
    return old;
  }
  function restore(old) {
    for (const k of owed) { mem[key(k)] = old.get(k); unsaved.add(k); }
    if (owed.size) retryWrites();
  }
  // The modules read their part again, after whatever is running now.
  let asked = false;
  function reread() {
    if (asked) return;
    asked = true;
    Promise.resolve().then(() => { asked = false; tellAll(); });
  }
  // At the page load: a note from an import that didn't get to its end (true: there was one). Where the storage still
  // takes nothing, the old values are at least in memory: that is what the game sees.
  function recover() {
    if (!LS) return false;
    let mine = null;
    try { mine = window.sessionStorage.getItem(key(UNDO)); } catch (e) { /* blocked */ }
    tabNote = mine !== null;
    const text = onDisk(UNDO);
    if (text === null && mine === null) return false;
    undo = Object.assign(readNote(mine), readNote(text));
    for (const k of Object.keys(undo)) {
      const v = before(undo[k], onDisk(k));
      if (v === undefined) continue;
      mem[key(k)] = v; unsaved.add(k); owed.add(k);
    }
    retry();
    return true;
  }
  recover();
  return {
    get, set, begin, commit, rollback,
    holds: (fn) => { holders.push(fn); },   // fn: forget what you keep in memory, it is read again
    available: () => ok,
    pending: k => pending.has(k),
    failed: () => ok && (unsaved.size > 0 || pending.size > 0),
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
G.Store.holds(() => { if (G.Settings) Object.assign(G.Settings, G.cleanSettings(G.Store.get('settings', {}), G.DEFAULT_SETTINGS)); });

// Options > Export / Import saves: everything the game keeps in this browser, in one JSON file:
// options, key bindings, multiplayer name and host choice, best times and collectibles, earned
// achievements, lifetime counts, bought cosmetics, and your levels. It's how to move saves to another browser or computer (or between the website and a copy
// opened from a file), and a backup in case the browser clears its site data.
// Importing never deletes anything: settings are replaced, progress keeps the better of the two,
// levels are added (a level that is already here with other contents comes in as a copy).
// It is all or nothing: when the browser can't keep a part of it (its storage is full), nothing comes in and
// everything here stays as it was. Only what is over a limit may be left out: ghosts, or more levels or progress than
// one import takes. Where storage is blocked altogether, it counts for this visit. The message says which
// (describe), and only a whole import has no got.problem: the cloud save counts as seen only then.
// Settings files from before 2026-12-13 (kind 'settings': no progress, no levels) still import.
G.SaveFile = (function () {
  const MARK = { game: 'textscape', kind: 'saves', version: 1 };
  const OLD_KIND = 'settings';
  const MOVE_KIND = 'move';         // saves from the game's old address (G.Move below)
  const NAME = 'textscape-saves.json';
  const MAX_LEVELS = 500, MAX_PROGRESS = 5000;   // new levels, and levels with progress, in one import
  const PROBLEM = {                 // (54 letters at most; n: got.left)
    full: () => 'Not loaded: browser storage is full. Nothing changed.',
    torn: () => 'Not loaded: the browser\'s storage stopped halfway.',
    blocked: () => 'Loaded only for this visit: storage is blocked.',
    levels: (n) => 'Loaded, but not ' + n + ' of the levels: load it again.',
    progress: () => 'Loaded, but not all of the progress: it is too much.',
    noghosts: () => 'Loaded, but not the ghosts: browser storage is full.',
    ghosts: (n) => 'Loaded, but ' + n + (n === 1 ? ' ghost' : ' ghosts') + ' did not fit: too many ghosts.',
  };
  // Records other files keep (the climb, patch runs, ghosts...): name -> { all(): what goes in the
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
  // Returns what came in: { settings, progress, levels: { added, copies, same, bad, left }, problem, left }; problem: ''
  // (all of it is saved), 'full' (nothing came in), 'torn' (the same, but the storage isn't as it was yet: G.Store),
  // 'blocked' (only for this visit), or what isn't all there: 'levels', 'progress', 'noghosts', 'ghosts' (left: how many)
  function apply(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new Error('that file is not JSON'); }
    if (d && typeof d === 'object' && d.game === MARK.game && d.kind === MOVE_KIND) d = fromMove(d);
    if (!d || typeof d !== 'object' || d.game !== MARK.game || (d.kind !== MARK.kind && d.kind !== OLD_KIND)) {
      throw new Error('that is not a Textscape saves file');
    }
    const S = G.Store, ghosts = records.get('ghosts');
    if (G.Net) G.Net.conf();       // (what these two still have to write belongs to how it was before)
    G.Stats.flush();
    S.begin();
    const withGhosts = ghosts && d.ghosts != null;
    let got, g = { came: 0, left: 0, full: false };
    try {
      got = merge(d);
      // When nothing can be saved yet the ghosts belong to the same temporary batch.
      if (withGhosts && !S.available()) g = ghosts.bring(d.ghosts);
    } catch (e) { S.rollback(); looks(); throw e; }
    const how = S.commit();
    if (how === 'full' || how === 'torn') { looks(); return { settings: false, progress: 0, levels: null, problem: how }; }
    // The ghosts last, on their own: when only they don't fit, the rest is kept.
    if (withGhosts && how === 'saved') try { g = ghosts.bring(d.ghosts); } catch (e) { console.error('[saves] ghosts', e); g.full = true; }
    if (g.came) got.progress++;
    if (how === 'visit') got.problem = 'blocked';
    else if (got.levels && got.levels.left) { got.problem = 'levels'; got.left = got.levels.left; }
    else if (!got.problem && g.full) got.problem = 'noghosts';
    else if (!got.problem && g.left) { got.problem = 'ghosts'; got.left = g.left; }
    return got;
  }
  const looks = () => { if (G.Net) G.Net.lookChanged(); };   // (the others may have seen the file's name and color already)
  function merge(d) {
    const got = { settings: false, progress: 0, levels: null, problem: '' };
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
      const keys = Object.keys(d.progress);
      for (const k of keys.slice(0, MAX_PROGRESS)) if (G.Progress.merge(k, d.progress[k])) got.progress++;
      if (keys.length > MAX_PROGRESS) got.problem = 'progress';
    }
    if (Array.isArray(d.levels)) got.levels = importLevels(d.levels);
    // counts, purchases and earned achievements (and any the import earns): they count as progress
    // in the message. (Each takes only what it knows: the file isn't trusted.)
    const before = Object.keys(G.Cosmetics.all()).length;
    const grew = G.Stats.merge(d.stats);
    G.Cosmetics.merge(d.unlocks);
    const paid = G.Cosmetics.mergeBought(d.bought);
    for (const [name, r] of records) if (name !== 'ghosts' && d[name] != null && r.merge(d[name])) got.progress++;
    G.Cosmetics.check();
    if ((grew || paid || Object.keys(G.Cosmetics.all()).length > before) && !got.progress) got.progress = 1;
    return got;
  }
  // A level keeps its id when that id is free here, so its best times and collectibles still match.
  // (left: over the limit. The same file again brings the next ones: those that are here already don't count.)
  function importLevels(list) {
    const n = { added: 0, copies: 0, same: 0, bad: 0, left: 0 };
    const body = (l) => JSON.stringify({ name: l.name, rooms: l.rooms });
    // Copies and levels without an id get fresh ids. On a retry, match their saved
    // name and contents, once per copy, before counting against the batch limit.
    const existing = new Map(), sourceIds = new Set(list.map(l => l && l.id));
    for (const l of G.Custom.list()) {
      if (!l || sourceIds.has(l.id)) continue;   // already accounts for its own entry
      if (!existing.has(l.name)) existing.set(l.name, []);
      existing.get(l.name).push(l);
    }
    function alreadyCopied(name, rooms) {
      const candidates = existing.get(name);
      if (!candidates || !candidates.length) return false;
      const expected = body({ name, rooms });
      const i = candidates.findIndex(l => {
        try { return body(G.Editor.sanitize(l)) === expected; } catch (e) { return false; }
      });
      if (i < 0) return false;
      candidates.splice(i, 1);
      return true;
    }
    for (const raw of list) {
      let clean;
      try { clean = G.Editor.sanitize(raw); } catch (e) { n.bad++; continue; }
      const id = raw && typeof raw.id === 'string' && /^[a-z0-9_-]{1,40}$/i.test(raw.id) ? raw.id : null;
      const here = id && G.Custom.get(id);
      if (here) {
        let same = false;
        try { same = body(G.Editor.sanitize(here)) === body(clean); } catch (e) { /* a broken level here: keep both */ }
        if (same) { n.same++; continue; }
      }
      const name = here ? clean.name.slice(0, 31) + ' (backup)' : clean.name;
      if ((here || !id) && alreadyCopied(name, clean.rooms)) { n.same++; continue; }
      if (n.added + n.copies >= MAX_LEVELS) { n.left++; continue; }
      if (here) {
        G.Custom.create(clean, name);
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
    if (got.problem) return PROBLEM[got.problem](got.left);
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
    hash = G.textSum(s);
    if (seenList().includes(hash)) { dropHash(); return; }   // asked about these already
    state = 'busy';
    decode(s).then((d) => {
      if (summary(d).length) { data = d; state = 'ready'; } else { state = 'done'; remember(); dropHash(); }
    }, () => { state = 'none'; dropHash(); });
  }
  // The player's answer. Yes: the saves come in (returns what came in, for G.SaveFile.describe). When they
  // couldn't be kept, they aren't remembered as asked about: the next page load asks again.
  function answer(yes) {
    const d = data;
    data = null; state = 'done';
    const got = yes && d ? G.SaveFile.apply(JSON.stringify(d)) : null;
    if (!got || !got.problem) { remember(); dropHash(); }
    return got;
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
  G.Store.holds(() => { cache = null; });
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
  G.Store.holds(() => { cache = null; });
  function get(id) { return list().find(l => l.id === id) || null; }
  function put(level) {
    const l = list();
    const i = l.findIndex(x => x.id === level.id);
    if (i >= 0) l[i] = level; else l.push(level);
    persist();
  }
  function remove(id) { cache = list().filter(l => l.id !== id); persist(); }
  function newId() {
    const base = 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    let id = base;
    for (let i = 1; get(id); i++) id = base + '-' + i;
    return id;
  }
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
