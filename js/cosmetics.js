'use strict';
// The cosmetics engine: what you've earned, own and wear, the shop, and running the effects.
// Nothing to add here for a new item or achievement: items are in js/cosmetics-items.js
// (G.COSMETICS), achievements in js/achievements.js (G.ACHIEVEMENTS). Saving the choice (and the
// saves file), drawing and showing it to other players online pick them up by themselves.
// Items and checks are data that may be wrong: whatever throws is logged and left out, and never
// stops the game.
G.Cosmetics = (function () {
  const SLOTS = { look: 'look', death: 'deathFx', trail: 'trailFx', spawn: 'spawnFx', dust: 'dustFx' };   // slot -> its setting
  const WIRE = { look: 'a', death: 'd', trail: 't', dust: 'u', spawn: 'r' };   // slot -> its letter online
  let unlocks = null;     // achievement id -> when (ms), as stored
  let bought = null;      // item id -> when (ms), as stored
  let fresh = [];         // ids of achievements earned since takeNew()
  const reported = new Set();

  const map = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const stored = () => unlocks || (unlocks = map(G.Store.get('unlocks', {})));
  const purchases = () => bought || (bought = map(G.Store.get('bought', {})));
  G.Store.holds(() => { unlocks = bought = null; fresh = fresh.filter(id => has(stored(), id)); });
  const items = () => G.COSMETICS || [];
  const achievements = () => G.ACHIEVEMENTS || [];
  // once for each thing: an effect can run many times a second
  function report(what, e) {
    if (reported.has(what)) return;
    reported.add(what);
    console.error('[' + what + ']', e);
  }

  // what achievements look at, read only (see js/achievements.js). run: what the run that caused
  // the check is doing, or null.
  function ctx(run) {
    const all = G.Progress.all();
    const main = G.TEST_LEVELS || [];
    const best = (k) => { const p = all[k]; return p && typeof p.best === 'number' && isFinite(p.best) ? p.best : null; };
    let found = null;
    return {
      best, cleared: (k) => !!(all[k] && all[k].cleared),
      under: (k, secs) => { const b = best(k); return b != null && b < secs; },
      keys: () => Object.keys(all), main,
      stat: (name) => G.Stats.get(name),
      flawless: () => { const f = G.Stats.all().flawless; return main.filter(l => f[G.Levels.key(l)]).length; },
      stars: () => (found == null ? (found = main.reduce((n, l) => n + G.Level.countCollected(l, all[G.Levels.key(l)]), 0)) : found),
      allStars: () => main.reduce((n, l) => n + G.Level.countCollectibles(l), 0),
      sum: () => {
        const times = main.map(l => best(G.Levels.key(l)));
        return times.length && times.every(t => t != null) ? times.reduce((a, b) => a + b, 0) : null;
      },
      get together() { return together(); },
      // the modes' own summaries ({} while a module is missing or fails)
      get climb() { return summary('Climb'); },
      get party() { return summary('Party'); }, get seasons() { return summary('Seasons'); },
      get games() { return summary('Games'); },
      get patch() { return summary('Patch'); },
      get medals() { return summary('Medals', 'counts'); },
      medal: (k) => (G.Medals && G.Medals.of && best(k) != null ? G.Medals.of(k, best(k)) : null),
      mirrored: () => main.filter(l => best(G.Levels.mirrorKey(l)) != null).length,
      worn: () => Object.keys(SLOTS).filter(s => equipped(s) !== fallback(s)).length,
      slots: Object.keys(SLOTS).length,
      run: run || null,
    };
  }
  function summary(name, method) {
    try { return map(G[name] && G[name][method || 'summary'] && G[name][method || 'summary']()); } catch (e) { report('summary ' + name, e); return {}; }
  }
  // another player in the room you're in (in a level, or paused in it)
  function together() {
    const S = G.Play && G.Play.state, scene = G.Game && G.Game.scene;
    if (!G.Net || !S || !S.netKey || (scene !== 'play' && scene !== 'pause')) return false;
    const o = G.Net.othersIn(S.netKey, S.roomIndex);
    return !!(o && o.length);
  }

  const achievement = (id) => achievements().find(a => a.id === id) || null;
  const earned = (id) => has(stored(), id);
  const retired = G.RETIRED || {};   // achievements that are gone, and the stars they paid
  function get(id, slot) {
    return items().find(c => c.id === id && (!slot || c.slot === slot)) || null;
  }
  const list = (slot) => items().filter(c => c.slot === slot);
  // what the Cosmetics screen shows: an admin's things only to admins, a tester's while there is a login to get them
  const shown = (slot) => list(slot).filter(c => !c.grant || owned(c) || (c.grant === 'tester' && !!G.Cloud && G.Cloud.available()));
  const special = () => Object.keys(SLOTS).some(s => { const c = equipped(s); return !!c && !!c.grant; });
  const fallback = (slot) => list(slot)[0] || null;
  const item = (c) => (typeof c === 'string' ? get(c) : c) || null;

  // ---------- owning and the shop ----------
  // An item is free, earned (unlock: an achievement; was: a retired one that gave it), bought (price: collectibles)
  // or given (grant: 'tester' or 'admin', from the Discord login: js/cloud.js).
  function price(c) {
    const it = item(c);
    return it && it.price > 0 && isFinite(it.price) ? it.price : 0;
  }
  function owned(c) {
    const it = item(c);
    if (!it) return false;
    if (it.grant) return !!G.Cloud && G.Passes.allowed(it.grant, ['tester', 'admin'].filter(G.Cloud.has));
    return price(it) ? has(purchases(), it.id) : !it.unlock || earned(it.unlock) || (!!it.was && earned(it.was));
  }
  // Collectibles: what you found in the main levels (not custom ones: they could be made to order)
  // and what achievements paid. Never stored: the balance is this less what your items cost.
  function income() {
    let n = 0;
    try { n = ctx().stars(); } catch (e) { report('income', e); }
    for (const a of achievements()) if (a.stars > 0 && earned(a.id)) n += a.stars;
    for (const id in retired) if (earned(id)) n += retired[id];
    return n;
  }
  const spent = () => items().reduce((n, c) => (has(purchases(), c.id) ? n + price(c) : n), 0);
  const balance = () => Math.max(0, income() - spent());
  function buy(id) {
    const c = get(id);
    if (!c || !price(c) || owned(c) || price(c) > balance()) return false;
    purchases()[c.id] = Date.now();
    G.Store.set('bought', purchases());
    return true;
  }

  // ---------- earning ----------
  // Every achievement not earned yet is checked; new ones are kept. Returns the cosmetics they
  // unlocked. run: see js/achievements.js (left out at boot and after an import).
  function check(run) {
    const c = ctx(run), got = [];
    for (const a of achievements()) {
      if (earned(a.id)) continue;
      let ok = false;
      try { ok = !!a.check(c); } catch (e) { report('achievement ' + a.id, e); }
      if (ok) { stored()[a.id] = Date.now(); got.push(a.id); fresh.push(a.id); }
    }
    const won = items().filter(x => x.unlock && got.includes(x.unlock) && !(x.was && earned(x.was)));
    if (got.length) G.Store.set('unlocks', stored());
    return won;
  }
  // the achievements earned since the last call (also at boot), for the popup that names them
  function takeNew() {
    const out = fresh.map(achievement).filter(Boolean);
    fresh = [];
    return out;
  }
  // unlocks and purchases from a saves file: known ids only. Each returns how many were new.
  function mergeIds(raw, into, key, known) {
    let n = 0;
    for (const id of Object.keys(map(raw)).slice(0, 200)) {
      if (!known(id) || has(into, id)) continue;
      const t = raw[id];
      into[id] = typeof t === 'number' && isFinite(t) ? t : Date.now();
      n++;
    }
    if (n) G.Store.set(key, into);
    return n;
  }
  const merge = (raw) => mergeIds(raw, stored(), 'unlocks', (id) => !!achievement(id) || has(retired, id));
  const mergeBought = (raw) => mergeIds(raw, purchases(), 'bought', (id) => price(id) > 0);

  // ---------- wearing ----------
  // the one you wear: your choice if it's known and yours, else the slot's default
  function equipped(slot) {
    const c = get(G.Settings && G.Settings[SLOTS[slot]], slot);
    return c && owned(c) ? c : fallback(slot);
  }
  function equip(slot, id) {
    const c = get(id, slot);
    if (!c || !owned(c)) return false;
    G.Settings[SLOTS[slot]] = c.id;
    G.saveSettings();
    return true;
  }
  // how far you are with an achievement: [done, total], or null if it isn't counted
  function progress(a) {
    try { return a && a.count ? a.count(ctx()) : null; } catch (e) { report('count ' + a.id, e); return null; }
  }
  // How to get it: "Costs 2 *.", "Locked: Beat every main level ... (3/8).", or how it was got
  function howTo(c) {
    if (!c) return '';
    if (c.grant) return !owned(c) ? 'Given to testers on our Discord server.' : c.grant === 'tester' ? 'Yours. Thank you for testing!' : 'Yours, admin.';
    const p = price(c), a = c.unlock ? achievement(c.unlock) : null;
    if (owned(c)) return p ? 'Bought.' : !a ? '' : earned(a.id) ? 'Unlocked: ' + a.desc : 'Unlocked in 2.0.';
    if (p) return 'Costs ' + p + ' *.';
    if (!a) return 'Locked.';
    if (a.secret && !G.Levels.gauntletVisible()) return 'Locked: a secret.';
    if (a.hidden) return 'Locked: ???';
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
    try {
      for (const q of look.parts || []) t = Math.max(t, -(q.y || 0) + (q.s || 1) * G.CFG.CELL / 2 - G.CFG.CELL);
    } catch (e) { report('look ' + look.id, e); }
    return t;
  }

  // ---------- effects ----------
  // Each plays item `id` of its slot (unknown or missing: the default) and returns true if it drew.
  // false: nothing did (the item has no such effect, or it threw), so js/particles.js draws its own.
  // col: { primary, secondary, look } (look: the @'s color at that moment)
  function play(c, method, args) {
    if (!c || typeof c[method] !== 'function') return false;
    try { c[method](...args); return true; } catch (e) { report(c.slot + ' effect ' + c.id, e); return false; }
  }
  const pick = (slot, id) => get(id, slot) || fallback(slot);
  // How strong the items' effects are (the user found them distracting at full size). size: letters,
  // spread and speed alike, around where the effect starts, so shapes keep their form; life: how long
  // they stay. Deaths play as they are written, and so do the defaults (js/particles.js draws those).
  const CALM = { trail: { size: 0.7, life: 0.75 }, spawn: { size: 0.8, life: 1 }, dust: { size: 0.8, life: 1 } };
  function calm(fx, x, y, slot) {
    const { size: k, life } = CALM[slot];
    return {
      add(o) {
        const q = Object.assign({}, o);
        q.x = x + ((o.x || 0) - x) * k;
        q.y = y + ((o.y || 0) - y) * k - (1 - k) * G.CFG.CELL / 2;   // (a smaller letter keeps its bottom, not its middle)
        for (const v of ['vx', 'vy', 'g']) if (o[v]) q[v] = o[v] * k;
        q.sx = (o.sx || 1) * k; q.sy = (o.sy || 1) * k;
        if (o.life) q.life = o.life * life;
        fx.add(q);
      },
    };
  }
  function death(fx, x, y, col, id) {
    const c = pick('death', id);
    if (play(c, 'burst', [fx, x, y, col])) return true;
    const d = fallback('death');
    return d !== c && play(d, 'burst', [fx, x, y, col]);
  }
  const spawn = (fx, x, y, col, id) => play(pick('spawn', id), 'spawn', [calm(fx, x, y, 'spawn'), x, y, col]);
  const trail = (fx, p, col, i, id) => play(pick('trail', id), 'trail', [calm(fx, p.x, p.y, 'trail'), p, col, i]);
  const dashBurst = (fx, x, y, dx, dy, col, id) => play(pick('trail', id), 'burst', [calm(fx, x, y, 'trail'), x, y, dx, dy, col]);
  const dust = (fx, x, y, n, dirX, col, id) => play(pick('dust', id), 'puff', [calm(fx, x, y, 'dust'), x, y, n, dirX, col]);

  // ---------- online ----------
  // what other players get (in 'st', js/net.js): what you wear, and your secondary color
  function wire() {
    const out = {};
    for (const slot in WIRE) { const c = equipped(slot); if (c) out[WIRE[slot]] = c.id; }
    out.s = G.hexColor(G.Settings.dashColor) || G.CFG.COLORS.playerNoDash;
    return out;
  }
  // ...and what we make of theirs: ids this page doesn't know show as nothing / the default, and so do
  // special ones without a signed pass (grants: what theirs says, js/passes.js)
  function fromWire(k, grants) {
    if (!k || typeof k !== 'object' || Array.isArray(k)) return null;
    const out = { s: G.hexColor(k.s) };
    for (const slot in WIRE) {
      const v = k[WIRE[slot]], c = typeof v === 'string' && v.length <= 20 ? get(v, slot) : null;
      out[WIRE[slot]] = c && (!c.grant || G.Passes.allowed(c.grant, grants)) ? v : null;
    }
    return out;
  }
  return {
    get, list, shown, special, unlocked: owned, owned, earned, price, income, balance, buy,
    check, takeNew, merge, mergeBought, equipped, equip, howTo, lookColor, top,
    death, spawn, trail, dashBurst, dust, wire, fromWire, report, achievement, progress,
    all: () => Object.assign({}, stored()),
    bought: () => Object.assign({}, purchases()),
    forget() {   // (tests)
      unlocks = {}; bought = {}; fresh = [];
      G.Store.set('unlocks', unlocks); G.Store.set('bought', bought);
    },
  };
})();
