'use strict';
// Medals for best times (G.Medals), and ghosts (G.Ghosts): your best run of a level plays along as a
// see-through @. A ghost is where the player was, 20 times a second.

// ---------- medals ----------
// Bronze: beaten (any best time). Silver and gold: under a time worked out from the test player's.
// Only the game's own levels have medals: not the Extras (keys 's:...'), not the players' levels.
G.Medals = (function () {
  // The test player's seconds in each room: id: [room 1, room 2, ...]. Filled in from the solver's routes.
  // (A level that isn't here, or with another number of rooms, has only bronze.)
  const SECS = {
    gauntlet: [7.5, 9.0, 21],
    l01b: [5.2, 4.2, 4.7],
    l02b: [6, 12.5, 17],
    l03b: [4.7, 14.5, 16],
    l04b: [3.5, 5.3, 5.8],
    l05b: [4.5, 4.8, 3.7],
    l06b: [6.3, 3, 8.9],
    l07b: [3.7, 4.1, 6.5],
    l08b: [6.3, 11.2, 9.5],
    l09b: [9.0, 5, 13.2],
    l10b: [5.7, 11.5, 14],
    l11b: [5.0, 7.8, 7.7],
    l12b: [9.8, 4.3, 5.7],
    l13b: [6.7, 4.4, 3.7],
    l14b: [6.5, 5.2, 10.1],
    l15b: [8.0, 11.2],
    l16b: [8.3, 12.0, 9.1],
    l17b: [6.8, 9.0, 6.9],
    l18b: [5.3, 10.0],
    l19b: [25.1, 14.5],
    l20b: [5.2, 7.3, 14.8],
  };
  const GOLD = 1.35, SILVER = 2;
  const RANK = { bronze: 1, silver: 2, gold: 3 };
  const good = (s) => typeof s === 'number' && isFinite(s) && s > 0;
  const table = (id) => (typeof id === 'string' && Object.prototype.hasOwnProperty.call(SECS, id) && Array.isArray(SECS[id]) ? SECS[id] : null);
  const secs = (id, room) => { const t = table(id); return t && good(t[room]) ? t[room] : null; };
  // the test player's seconds in each room of that level, or null
  function times(key) {
    const lv = /^[bx]:/.test(key) ? G.Levels.byKey(key) : null;
    if (!lv) return null;
    const base = lv.of || lv, t = table(base.id);
    if (!t || t.length !== base.rooms.length || !t.every(good)) return null;
    return lv.of ? t.filter((s, i) => G.Levels.canMirror(base, i)) : t;   // (a mirrored level: without the rooms it leaves out)
  }
  // each room's part of the gold time, or null
  const golds = (key) => { const t = times(key); return t && t.map(s => s * GOLD); };
  // { gold, silver } in seconds, or null
  function targets(key) {
    const t = times(key);
    if (!t) return null;
    const sum = t.reduce((n, s) => n + s, 0);
    const tenth = (s) => Math.round(s * 10) / 10;
    return sum > 0 ? { gold: tenth(sum * GOLD), silver: tenth(sum * SILVER) } : null;
  }
  function of(key, seconds) {
    if (!good(seconds) || !/^[bx]:/.test(key)) return null;
    const t = targets(key);
    return t && seconds < t.gold ? 'gold' : t && seconds < t.silver ? 'silver' : 'bronze';
  }
  // the next medal worth trying for, or null (gold already, or a level with only bronze)
  function next(key, best) {
    const t = targets(key), have = RANK[of(key, best)] || 0;
    if (!t || have >= RANK.gold) return null;
    return have >= RANK.silver ? { medal: 'gold', time: t.gold } : { medal: 'silver', time: t.silver };
  }
  // main levels and mirrored ones, each once, at its best medal
  function counts() {
    const n = { bronze: 0, silver: 0, gold: 0 };
    for (const lv of G.TEST_LEVELS || []) for (const key of [G.Levels.key(lv), G.Levels.mirrorKey(lv)]) {
      const m = of(key, G.Progress.get(key).best);
      if (m) n[m]++;
    }
    return n;
  }
  return { of, next, counts, secs, golds, targets, SECS };
})();

// ---------- ghosts ----------
// Kept as text: <time>.<level>.<unused>.<room>.<room>... The time is in ms (base 36), <level> a hash of
// the level's maps (a ghost of an edited level would run through walls), <unused> was a name,
// <room> = <when it was entered>,<positions>. Positions, in letters of ABC:
//   two letters      moved this far since the last one (each 1..63: -31..31 units)
//   0j + 3 + 3       is at this place now (x, y): the start, a respawn
//   0s + 2           stayed there this many times       0x + 2   the same, dead (not shown)
G.Ghosts = (function () {
  const CFG = G.CFG, K = CFG.COLORS, C = CFG.CELL;
  const RATE = 20, MAX_TIME = 600;                    // positions a second; longer runs aren't kept (s)
  const MAX_LEN = 40000, MAX_ALL = 1500000;           // letters in a ghost, in all of them
  const MAX_KEYS = 2000;                              // ghosts looked at in a saves file
  const ABC = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
  const VAL = new Map(Array.from(ABC, (c, i) => [c, i]));
  const FAR = 31, SHIFT = 1024, EDGE = 64;            // EDGE: how far out of its room a ghost can be
  const ALPHA = 0.35;

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }
  const isKey = (k) => typeof k === 'string' && /^[bxucs]:[\x20-\x7e]{1,78}$/.test(k);
  const levelOf = (key) => {
    const lv = !isKey(key) ? null : key.startsWith('c:') ? G.Custom.get(key.slice(2)) : G.Levels.byKey(key);
    return lv && Array.isArray(lv.rooms) && lv.rooms.length && lv.rooms.every(r => r && Array.isArray(r.map)) ? lv : null;
  };
  const print = (lv) => hash(lv.rooms.map(r => r.map.join('\n') + (r.nums ? JSON.stringify(r.nums) : '')).join('\n\n'));
  const digits = (n, len) => { let s = ''; for (; len > 0; len--) { s = ABC[n & 63] + s; n >>= 6; } return s; };

  // g: { t: ms, at: [ms each room was entered at], rooms: [{ x: [], y: [], f: [] }] }
  // f: 0 = moved here from the one before, 1 = jumped here (not blended), 2 = dead
  function encode(g, lv) {
    const body = (r) => {
      let s = '', px = 0, py = 0, run = 0, kind = '';
      const flush = () => { while (run > 0) { const n = Math.min(run, 4095); s += '0' + kind + digits(n, 2); run -= n; } };
      for (let i = 0; i < r.x.length; i++) {
        const dx = r.x[i] - px, dy = r.y[i] - py;
        if (i && (r.f[i] === 2 || (!r.f[i] && !dx && !dy))) {   // (where someone is dead doesn't matter)
          const k = r.f[i] === 2 ? 'x' : 's';
          if (k !== kind) { flush(); kind = k; }
          run++;
          continue;
        }
        flush(); kind = '';
        if (!i || r.f[i] || Math.abs(dx) > FAR || Math.abs(dy) > FAR) s += '0j' + digits(r.x[i] + SHIFT, 3) + digits(r.y[i] + SHIFT, 3);
        else s += ABC[dx + FAR + 1] + ABC[dy + FAR + 1];
        px = r.x[i]; py = r.y[i];
      }
      flush();
      return s;
    };
    return [g.t.toString(36), print(lv), ''].concat(g.rooms.map((r, i) => g.at[i].toString(36) + ',' + body(r))).join('.');
  }

  // That text -> g, or null when anything about it is wrong for this level. Trusts nothing.
  function decode(text, lv) {
    if (typeof text !== 'string' || text.length > MAX_LEN || !lv) return null;
    const p = text.split('.'), n = lv.rooms.length;
    if (p.length !== n + 3 || p[1] !== print(lv) || !/^[\w:~-]{0,36}$/.test(p[2])) return null;
    const int = (s) => (/^[0-9a-z]{1,6}$/.test(s) ? parseInt(s, 36) : NaN);
    const g = { t: int(p[0]), at: [], rooms: [] };
    if (!(g.t > 0 && g.t <= MAX_TIME * 1000)) return null;
    const parts = p.slice(3).map(s => s.split(','));
    if (!parts.every(q => q.length === 2)) return null;
    g.at = parts.map(q => int(q[0]));
    if (g.at[0] !== 0 || !g.at.every((t, i) => t >= 0 && t <= g.t && (!i || t >= g.at[i - 1]))) return null;
    for (let i = 0; i < n; i++) {
      const map = lv.rooms[i].map, took = ((i + 1 < n ? g.at[i + 1] : g.t) - g.at[i]) * RATE / 1000;
      const r = readRoom(parts[i][1], Math.max(...map.map(m => String(m).length)) * C, map.length * C, Math.floor(took) + 3);
      if (!r || r.x.length < took - 2) return null;
      g.rooms.push(r);
    }
    return g;
  }
  function readRoom(s, w, h, max) {
    const r = { x: [], y: [], f: [] };
    let x = 0, y = 0, i = 0;
    const num = (len) => { let v = 0; for (; len > 0; len--) { const d = VAL.get(s[i++]); if (d === undefined) return NaN; v = v * 64 + d; } return v; };
    const push = (f) => { r.x.push(x); r.y.push(y); r.f.push(f); };
    while (i < s.length) {
      if (s[i] !== '0') {
        const dx = num(1) - FAR - 1, dy = num(1) - FAR - 1;
        if (!r.x.length || !(dy >= -FAR) || dx !== dx) return null;   // (dx !== dx: not a number)
        x += dx; y += dy; push(0);
      } else {
        const kind = s[i + 1];
        i += 2;
        if (kind === 'j') { x = num(3) - SHIFT; y = num(3) - SHIFT; push(1); }
        else if ((kind === 's' || kind === 'x') && r.x.length) {
          const n = num(2);
          if (!(n > 0 && r.x.length + n <= max)) return null;
          for (let k = 0; k < n; k++) push(kind === 'x' ? 2 : 0);
        } else return null;
      }
      if (!(x >= -EDGE && x <= w + EDGE && y >= -EDGE && y <= h + EDGE) || r.x.length > max) return null;
    }
    return r.x.length ? r : null;
  }

  // ---------- keeping them ----------
  // { best: { key: text } }: read when first needed, each ghost when it's used
  let cache = null;
  let read = {};      // key -> { text, g }: the ones read already
  function store() {
    if (cache) return cache;
    const raw = G.Store.get('ghosts', null), from = raw && typeof raw === 'object' && raw.best;
    cache = { best: {} };
    if (from && typeof from === 'object') for (const key of Object.keys(from)) if (isKey(key) && typeof from[key] === 'string' && from[key].length <= MAX_LEN) cache.best[key] = from[key];
    return cache;
  }
  const stored = (key) => (Object.prototype.hasOwnProperty.call(store().best, key) ? store().best[key] : null);
  function get(key, lv) {
    const text = stored(key);
    if (!text) return null;
    lv = lv || levelOf(key);
    // (your own levels change in the editor: looked at again each time a run starts, see start)
    if (!read[key] || read[key].text !== text) read[key] = { text, g: decode(text, lv) };
    return read[key].g;
  }
  // the one that can go first: its level is gone, then a level of your own, then the oldest
  function dropOne() {
    const list = Object.keys(cache.best).map((key, i) => ({ key, i, p: !levelOf(key) ? 0 : key.startsWith('c:') ? 1 : 2 }));
    list.sort((a, b) => a.p - b.p || a.i - b.i);
    if (list.length < 2) return false;                // (never the last one)
    delete cache.best[list[0].key];
    return true;
  }
  const cost = (key, text) => key.length + text.length + 6;
  const size = () => Object.keys(cache.best).reduce((n, key) => n + cost(key, cache.best[key]), 0);
  function save() {
    while (size() > MAX_ALL && dropOne());
    let kept = G.Store.set('ghosts', cache);
    // the browser's storage is full: fewer ghosts, so your progress still fits
    for (let i = 0; i < 6 && !kept && G.Store.available() && !G.Store.pending('ghosts'); i++) {
      const half = size() / 2;
      while (size() > half && dropOne());
      if (i === 5) cache = { best: {} };
      kept = G.Store.set('ghosts', cache);
    }
  }
  function put(key, text) {
    const s = store().best;
    delete s[key];                                    // (the newest goes to the end)
    s[key] = text;
  }
  function reset() { cache = { best: {} }; read = {}; G.Store.set('ghosts', cache); }
  G.Store.holds(() => { cache = null; read = {}; });
  // From a saves file: the faster of the two, if it is for a level as it is here. Yours never make room for them (only a
  // new run of your own throws out old ones: save). -> { came: how many, left: how many are over the limit (MAX_ALL,
  // MAX_KEYS), full: the browser's storage has no room for them: then none come in }
  function bring(raw) {
    const got = { came: 0, left: 0, full: false }, from = raw && typeof raw === 'object' && raw.best;
    if (!from || typeof from !== 'object') return got;
    const keys = Object.keys(from), before = Object.assign({}, store().best);
    let all = size();
    got.left = Math.max(0, keys.length - MAX_KEYS);
    for (const key of keys.slice(0, MAX_KEYS)) {
      const lv = levelOf(key), g = lv && decode(from[key], lv);
      if (!g) continue;
      const had = stored(key), mine = decode(had, lv);
      if (mine && mine.t <= g.t) continue;
      const text = encode(g, lv), more = cost(key, text) - (had === null ? 0 : cost(key, had));   // (written again: nothing of the file's own text)
      if (more > 0 && all + more > MAX_ALL) { got.left++; continue; }
      put(key, text);
      all += more; got.came++;
    }
    if (!got.came || G.Store.set('ghosts', cache) || !G.Store.available()) return got;
    cache.best = before;
    G.Store.set('ghosts', cache);
    return { came: 0, left: 0, full: true };
  }
  const merge = (raw) => { const g = bring(raw); return g.full ? 'full' : g.came > 0; };   // (as the others' merge)
  const all = () => ({ best: Object.assign({}, store().best) });
  G.SaveFile.addRecords('ghosts', { all, merge, reset, bring });

  // ---------- recording and playing (looks at every run) ----------
  const fits = (S) => !S.fromEditor && !S.run.midStart && isKey(S.key) && !(S.mode && S.mode.noProgress);
  let run = null;     // { of: S.run, rec: what's recorded (null: not kept), from, cut }
  const mine = (S) => (run && run.of === S.run ? run : null);
  function sample(r, S, jumped) {
    const p = S.player, room = r.rec.rooms[r.rec.rooms.length - 1], n = room.x.length;
    const dead = p.state === 'dead';
    room.x.push(Math.round(p.x)); room.y.push(Math.round(p.y));
    room.f.push(dead ? 2 : jumped || !n || room.f[n - 1] === 2 ? 1 : 0);
  }
  // the ghost to show in this run, or null
  const shown = (S) => (mine(S) && G.Settings.ghost !== 'off' ? get(S.key, S.level) : null);
  // where ghost g is at time t (s) in room i: { x, y }, or null (another room, dead, finished)
  function place(g, i, t) {
    if (!g || !g.rooms[i]) return null;
    const ms = Math.max(0, t * 1000) + 0.001;
    if (ms < g.at[i] || ms >= (i + 1 < g.at.length ? g.at[i + 1] : g.t)) return null;
    const r = g.rooms[i], at = (ms - g.at[i]) * RATE / 1000, k = Math.min(Math.floor(at), r.x.length - 1);
    if (r.f[k] === 2) return null;
    const next = k + 1 < r.x.length && !r.f[k + 1] && Math.hypot(r.x[k + 1] - r.x[k], r.y[k + 1] - r.y[k]) < 48;
    const b = next ? k + 1 : k, q = Math.min(1, at - k);   // (a respawn or a portal is a jump, not a slide)
    return { x: r.x[k] + (r.x[b] - r.x[k]) * q, y: r.y[k] + (r.y[b] - r.y[k]) * q };
  }
  const plugin = {
    start(S) {
      run = null; read = {};
      if (fits(S)) run = { of: S.run, rec: { at: [], rooms: [] } };
    },
    room(S, i, fresh) {
      const r = mine(S);
      if (!r) return;
      if (r.rec && fresh) {
        if (i !== r.rec.rooms.length) r.rec = null;   // (skipped a room with [ or ])
        else {
          r.rec.at.push(Math.round(S.run.time * 1000)); r.rec.rooms.push({ x: [], y: [], f: [] });
          r.from = S.run.time;       // (sample times count from here)
          sample(r, S, true);
        }
      } else if (!fresh) r.cut = true;
    },
    update(S) {
      const r = mine(S);
      if (!r || !r.rec || S.done) return;
      if (S.run.time > MAX_TIME || S.run.assisted) { r.rec = null; return; }
      const room = r.rec.rooms[r.rec.rooms.length - 1];
      if (!room) return;
      if (S.run.time - r.from + 1e-6 >= room.x.length / RATE) { sample(r, S, r.cut); r.cut = false; }
    },
    done(S, res) {
      const r = mine(S);
      if (!r || !r.rec || res.assisted || res.midStart || res.time > MAX_TIME) return;
      const had = get(S.key, S.level), t = Math.round(res.time * 1000);
      if (!res.newBest && had && had.t <= t) return;   // (a best time from before there were ghosts has none)
      const text = encode({ t, at: r.rec.at, rooms: r.rec.rooms }, S.level);
      if (decode(text, S.level)) { put(S.key, text); save(); }
    },
    stop() { run = null; },
    under(S, R, a) {
      const g = shown(S);
      if (!g) return;
      const at = place(g, S.roomIndex, S.run.time - (S.done || S.hold > 0 ? 0 : CFG.DT * (1 - a)));
      if (!at) return;
      R.cell(at.x + S.player.w / 2 - C / 2, at.y + S.player.h - C, '@', K.text, ALPHA);
    },
  };
  G.Play.plugins.push(plugin);

  return {
    has: (key) => !!stored(key), get, encode, decode, place, shown, merge, reset, all,
  };
})();
