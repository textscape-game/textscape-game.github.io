'use strict';
// Cosmetics and the achievements that unlock them. This is the one file to add to:
//  - a new achievement: an entry in G.ACHIEVEMENTS;
//  - a new cosmetic: an entry in G.COSMETICS, its `unlock` naming the achievement.
// The rest picks them up by itself: the Cosmetics screen (js/ui.js), saving the choice and the
// unlocks (and the saves file), drawing them, and showing them to other players online (js/net.js).
// Ids are short (at most 20 characters) and never change once released: saves and other players'
// games know cosmetics by their id.

// ---------- achievements ----------
// { id, name, desc, check(c), count(c) (optional) }
//  - check(c): true once it's earned. What c has (see ctx() below):
//      c.best(key)        the best time on that level in seconds, or null
//      c.under(key, secs) a best time under secs seconds
//      c.cleared(key)     finished at least once (assists or not)
//      c.keys()           every level key with progress
//      c.main             the main levels (G.TEST_LEVELS)
//    Level keys: 'b:<id>' a main level ('b:l01'; 'b:gauntlet' the secret one), 'u:<id>' a community
//    level, 'c:<id>' a level in your editor's list, 'm:<key>' a level sent to you in a multiplayer
//    game. A best time means a run without assists, started in the first room.
//  - count(c): [done, total], shown on the Cosmetics screen while it's locked ("3/20").
//  - secret: true: how to get it isn't told until The Gauntlet has been found ("Locked: a secret.").
// Earned achievements stay earned (textscape.unlocks), even if the progress behind them is reset.
G.ACHIEVEMENTS = [
  { id: 'explorer', name: 'Explorer', desc: 'Beat a custom level without assists.',   // (community levels count too)
    check: (c) => c.keys().some(k => /^[cmu]:/.test(k) && c.best(k) != null) },
  { id: 'graduate', name: 'Graduate', desc: 'Beat every main level without assists.',
    check: (c) => c.main.length > 0 && c.main.every(l => c.best(G.Levels.key(l)) != null),
    count: (c) => [c.main.filter(l => c.best(G.Levels.key(l)) != null).length, c.main.length] },
  { id: 'gauntlet', name: 'Champion', desc: 'Beat The Gauntlet without assists.', secret: true,
    check: (c) => c.best('b:gauntlet') != null },
  // A time goal (an idea: a target time for each main level):
  // { id: 'quick1', name: 'Quick', desc: 'Beat level 1 in under 10 seconds.',
  //   check: (c) => c.under('b:l01', 10) },
];

// ---------- cosmetics ----------
// { id, slot, name, desc, unlock, ... }
//  - unlock: the id of the achievement that unlocks it (null: everyone has it).
//  - slot 'look': something on your @. Its colors: your secondary color, and the primary once your
//    dash is used up (when the @ itself turns secondary), so it stands out from the @.
//      parts: [{ ch, x, y, s, k }]: a character and where its middle goes, in world units from
//        the @'s bottom middle (x to the right, y up is negative; the @'s cell is 8 x 8 units, so
//        y = -8 is the top of its cell, and the letter itself reaches to about y = -6.5);
//        s: its size (1 = a normal character, 0.5 = half); k: a slant like italic text (0.3 leans
//        right, -0.3 left); r: turned around its middle, in degrees clockwise (180: upside down);
//        color (optional): a fixed color instead.
//        Parts move with the @: they squash, stretch and lean with it.
//      mirror: true flips it to the side the @ faces (for one-sided things: x and k change sign).
//      draw(put, t) (optional, for anything fancier): called every frame; put(part) draws one part
//        as above; t: seconds, for animation. Give `top` too (world units it reaches above the
//        @'s cell), so other players' name tags make room.
//  - slot 'death': burst(fx, x, y, col): the particles where you die. fx.add({ x, y, vx, vy, g,
//      drag, life, ch or chars, color }) adds one (js/particles.js); col = { primary, secondary,
//      look } (look: the @'s color at that moment).
// The first one of each slot is the default (unlocked for everyone).
G.COSMETICS = [
  { id: 'none', slot: 'look', name: 'Nothing', desc: 'Just your @.', unlock: null, parts: [] },
  { id: 'ears', slot: 'look', name: 'Ears', desc: 'Two little cat ears.', unlock: 'explorer',   // (V upside down: points up)
    parts: [{ ch: 'V', x: -2.3, y: -7.3, s: 0.5, k: -0.25, r: 180 }, { ch: 'V', x: 2.3, y: -7.3, s: 0.5, k: 0.25, r: 180 }] },
  { id: 'crown', slot: 'look', name: 'Crown', desc: 'For the one who beat The Gauntlet.', unlock: 'gauntlet',
    parts: [{ ch: 'W', x: 0, y: -8.2, s: 0.75 }] },

  { id: 'classic', slot: 'death', name: 'Classic', desc: 'A burst of @s.', unlock: null,
    burst(fx, x, y, col) {
      const n = 14;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        fx.add({ x, y, vx: Math.cos(a) * 140, vy: Math.sin(a) * 140, drag: 3.5, life: 0.55, chars: ['@', 'O', 'o', '*', '+', '.'], color: col.look });
      }
      for (let i = 0; i < 8; i++) {
        const a = Math.random() * Math.PI * 2, s = 30 + Math.random() * 50;
        fx.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 2, life: 0.5 + Math.random() * 0.3, chars: ['x', '+', '.'], color: '#ffffff' });
      }
    } },
  { id: 'shatter', slot: 'death', name: 'Shatter', desc: 'Your @ breaks into tumbling shards.', unlock: 'graduate',
    burst(fx, x, y, col) {
      const spin = ['/', '-', '\\', '|'];
      for (let i = 0; i < 12; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6, s = 70 + Math.random() * 90;   // mostly up
        const r = i % 4, chars = [];
        for (let j = 0; j < 8; j++) chars.push(spin[(r + j * (i % 2 ? 1 : 3)) % 4]);       // half turn each way
        fx.add({ x: x + (Math.random() - 0.5) * 6, y: y + (Math.random() - 0.5) * 6, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
          g: 420, drag: 0.8, life: 0.75 + Math.random() * 0.35, chars, color: i % 2 ? col.primary : col.secondary });
      }
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * Math.PI * 2, s = 40 + Math.random() * 40;
        fx.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 3, life: 0.35 + Math.random() * 0.2, ch: '.', color: '#ffffff' });
      }
    } },
];

G.Cosmetics = (function () {
  const SLOTS = { look: 'look', death: 'deathFx' };   // slot -> its setting (G.Settings)
  let unlocks = null;                                 // achievement id -> when (ms), as stored
  const byId = () => new Map(G.COSMETICS.map(c => [c.id, c]));

  function stored() {
    if (!unlocks) {
      const u = G.Store.get('unlocks', {});
      unlocks = u && typeof u === 'object' && !Array.isArray(u) ? u : {};
    }
    return unlocks;
  }
  // what achievements look at: progress, read only
  function ctx() {
    const all = G.Progress.all();
    const best = (k) => { const p = all[k]; return p && typeof p.best === 'number' && isFinite(p.best) ? p.best : null; };
    return {
      best, cleared: (k) => !!(all[k] && all[k].cleared),
      under: (k, secs) => { const b = best(k); return b != null && b < secs; },
      keys: () => Object.keys(all), main: G.TEST_LEVELS || [],
    };
  }
  const achievement = (id) => G.ACHIEVEMENTS.find(a => a.id === id) || null;
  const earned = (id) => Object.prototype.hasOwnProperty.call(stored(), id);
  function get(id, slot) {
    const c = byId().get(id);
    return c && (!slot || c.slot === slot) ? c : null;
  }
  const list = (slot) => G.COSMETICS.filter(c => c.slot === slot);
  const fallback = (slot) => list(slot)[0] || null;
  function unlocked(c) {
    if (typeof c === 'string') c = get(c);
    return !!c && (!c.unlock || earned(c.unlock));
  }
  // Every achievement not earned yet is checked; new ones are kept. Returns the cosmetics they
  // unlocked (the stats screen names them). Called at boot, after a finished level and an import.
  function check() {
    const c = ctx(), got = [];
    for (const a of G.ACHIEVEMENTS) {
      if (earned(a.id)) continue;
      let ok = false;
      try { ok = !!a.check(c); } catch (e) { console.error('[achievement ' + a.id + ']', e); }
      if (ok) { stored()[a.id] = Date.now(); got.push(a.id); }
    }
    if (got.length) G.Store.set('unlocks', stored());
    return G.COSMETICS.filter(x => x.unlock && got.includes(x.unlock));
  }
  // unlocks from a saves file: known achievements only. Returns how many were new.
  function merge(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
    let n = 0;
    for (const id of Object.keys(raw).slice(0, 200)) {
      if (!achievement(id) || earned(id)) continue;
      const t = raw[id];
      stored()[id] = typeof t === 'number' && isFinite(t) ? t : Date.now();
      n++;
    }
    if (n) G.Store.set('unlocks', stored());
    return n;
  }
  // the one you wear: your choice if it's known and unlocked, else the slot's default
  function equipped(slot) {
    const c = get(G.Settings && G.Settings[SLOTS[slot]], slot);
    return c && unlocked(c) ? c : fallback(slot);
  }
  function equip(slot, id) {
    const c = get(id, slot);
    if (!c || !unlocked(c)) return false;
    G.Settings[SLOTS[slot]] = c.id;
    G.saveSettings();
    return true;
  }
  // For the Cosmetics screen: how to get it. "Unlocked", or "Locked: Beat every main level ... (3/8)"
  function howTo(c) {
    if (unlocked(c)) return c.unlock ? 'Unlocked: ' + achievement(c.unlock).desc : '';
    const a = achievement(c.unlock);
    if (!a || (a.secret && !G.Levels.gauntletVisible())) return a ? 'Locked: a secret.' : 'Locked.';
    let n = '';
    try { if (a.count) { const [d, t] = a.count(ctx()); n = ' (' + d + '/' + t + ')'; } } catch (e) { /* no count */ }
    return 'Locked: ' + a.desc.replace(/\.$/, '') + n + '.';
  }
  // a cosmetic's color on the @: the secondary color, the primary once the dash is used up
  const lookColor = (dashed, primary, secondary) => (dashed ? primary : secondary);
  // how far a look reaches above the @'s cell, in world units (other players' name tags move up)
  function top(look) {
    if (!look) return 0;
    if (typeof look.top === 'number') return look.top;
    let t = 0;
    for (const q of look.parts || []) t = Math.max(t, -(q.y || 0) + (q.s || 1) * G.CFG.CELL / 2 - G.CFG.CELL);
    return t;
  }
  // Death effect `id` (unknown: the default) at (x, y) in fx. col: { primary, secondary, look }
  function death(fx, x, y, col, id) {
    const c = get(id, 'death') || fallback('death');
    try { c.burst(fx, x, y, col); } catch (e) { console.error('[death effect ' + c.id + ']', e); }
  }
  // what other players get (in 'st', js/net.js): your look, your death effect, your secondary color
  function wire() {
    return { a: equipped('look').id, d: equipped('death').id, s: G.hexColor(G.Settings.dashColor) || G.CFG.COLORS.playerNoDash };
  }
  // ...and what we make of theirs: ids this page doesn't know show as nothing / the default
  function fromWire(k) {
    if (!k || typeof k !== 'object' || Array.isArray(k)) return null;
    const id = (v, slot) => (typeof v === 'string' && v.length <= 20 && get(v, slot) ? v : null);
    return { a: id(k.a, 'look'), d: id(k.d, 'death'), s: G.hexColor(k.s) };
  }
  return {
    get, list, unlocked, earned, check, merge, equipped, equip, howTo, lookColor, top, death, wire, fromWire,
    achievement, all: () => Object.assign({}, stored()),
    forget() { unlocks = {}; G.Store.set('unlocks', unlocks); },   // (tests)
  };
})();
