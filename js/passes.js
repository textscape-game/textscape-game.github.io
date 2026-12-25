'use strict';
// Signed papers from the cloud server (cloud.py), checked by every player's own browser with the public
// key in CFG.CLOUD_KEY. So they work in every game, whoever runs it: an online server or a player
// (peer-to-peer). They travel as events (G.Net.event), which every room passes on:
//   { k: 'pass', s, g }    "player 5 in this game is a tester": others see your special look
//   { k: 'order', s, g }   what an admin does to this game (js/admin.js); s holds do, one of:
//        { on: { gravity, speed, dashes, stamina, invincible } }   the effects from now on ({}: none)
//        { launch: a player's number, 0 = everyone }               { text }: in big letters
// s: the paper's text (JSON), g: its signature. The text names the server, the game's code and the
// player's number, and the room stamps every message with the sender's number: a copied paper is worthless
// to anybody else. Its n only goes up, so an old order can't be brought back.
//
// Every browser applies the effects to its own player only. A run with effects counts as assisted (no best
// times), but not in races and party games: there everyone has the same (S.run.chaos, G.Play.ownAssist).
G.Passes = (function () {
  const CFG = G.CFG, K = CFG.COLORS;
  const N = () => G.Net, C = () => G.Cloud;
  const REPEAT = 4;                       // seconds: an admin's page says again what is on
  const SILENT = 15;                      // nothing from the admin for this long: their effects end
  const OLD = 86400;                      // seconds a paper is good for (generous: clocks can be wrong)
  const CHECKS = 10;                      // new papers looked at per player and second
  const TEXT_FOR = 6;                     // seconds a big text stays
  const RETRY = 20;                       // seconds, after the cloud server didn't answer
  const now = () => performance.now() / 1000;

  // ---------- checking a paper ----------
  const keyText = () => G.devParam('cloudkey') || CFG.CLOUD_KEY;   // (?cloudkey= only on local test pages)
  let key = null;                         // a promise of the key (null: there is none)
  function getKey() {
    if (!key) {
      key = !keyText() || !window.crypto || !crypto.subtle ? Promise.resolve(null)
        : crypto.subtle.importKey('jwk', { kty: 'RSA', n: keyText(), e: 'AQAB', alg: 'RS256', ext: true },
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']).catch((e) => { console.error('[passes] CLOUD_KEY', e); return null; });
    }
    return key;
  }
  const bytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  // -> what the paper says, or null if it isn't real
  async function check(s, g) {
    if (typeof s !== 'string' || s.length > 1000 || typeof g !== 'string' || !/^[A-Za-z0-9_-]{342}$/.test(g)) return null;
    try {
      const k = await getKey();
      if (!k || !await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, bytes(g), new TextEncoder().encode(s))) return null;
      const d = JSON.parse(s);
      return Math.abs(Date.now() / 1000 - d.at) < OLD ? d : null;
    } catch (e) { return null; }
  }

  // ---------- where I am ----------
  // the game as papers name it (null: not in one)
  function here() {
    const n = N();
    if (!n || !n.connected || !n.room) return null;
    let place = 'p2p';
    if (n.mode !== 'p2p') { try { place = new URL(n.server()).origin; } catch (e) { return null; } }
    return { place, room: n.room.code, id: n.id };
  }
  const same = (a, b) => !!a && !!b && a.place === b.place && a.room === b.room;

  // ---------- papers from others ----------
  function onEvent(m, p) {
    const t = now();
    if (m.k === 'order' && p.onPaper && m.s === p.onPaper) {   // said again: still on (or back, after a silence or a mute)
      const e = effects.get(p.id);
      if (Math.abs(Date.now() / 1000 - p.onAt) > OLD) return;
      if (e) e.seen = t; else if (describe(p.on)) effects.set(p.id, { on: p.on, n: p.onN, seen: t });
      return;
    }
    if (m.k === 'pass' && p.pass && m.s === p.pass) return;
    if (!(t - p.checkT < 1)) { p.checkT = t; p.checks = 0; }
    if (++p.checks > CHECKS) return;
    check(m.s, m.g).then((d) => {
      if (!d || !same(d, here()) || d.id !== p.id || N().player(p.id) !== p) return;
      if (d.k === 'pass' && m.k === 'pass' && Array.isArray(d.g)) { p.pass = m.s; p.grants = d.g; }
      else if (d.k === 'game' && m.k === 'order' && obey(d, p, p.name)) p.onPaper = m.s;
    });
  }

  // ---------- an admin's effects ----------
  const effects = new Map();              // the admin's number -> { on, n, seen }
  let flights = [];                       // launches still to happen to me: when they were ordered
  let big = null;                         // { lines, t: until when }
  // d: a real order from player p (me: an object of our own). True if it was about the effects.
  function obey(d, p, name) {
    const o = d.do || {};
    if (o.on && typeof o.on === 'object') {
      if (d.n <= (p.onN || 0)) return false;
      p.onN = d.n; p.on = o.on; p.onAt = d.at;
      const before = effects.get(d.id), was = before ? describe(before.on) : '', is = describe(o.on);
      if (is) effects.set(d.id, { on: o.on, n: d.n, seen: now() }); else effects.delete(d.id);
      if (is !== was) N().say(is ? name + ': ' + is : name + ' turned the effects off', K.accent2);
      return true;
    }
    if (d.n <= (p.onceN || 0)) return false;
    p.onceN = d.n;
    if (Number.isInteger(o.launch)) {
      if (o.launch === 0 || o.launch === N().id) flights.push(now());
      const q = N().player(o.launch);
      N().say(name + ' launched ' + (o.launch === 0 ? 'everyone' : o.launch === N().id ? 'you' : q ? q.name : 'someone'), K.accent2);
    } else if (typeof o.text === 'string') bigText(o.text, name);
    return false;
  }
  function describe(on) {
    const out = [];
    if (on.gravity > 0 && on.gravity !== 1) out.push(on.gravity < 0.4 ? 'very low gravity' : on.gravity < 1 ? 'low gravity' : 'high gravity');
    if (on.speed > 0 && on.speed !== 1) out.push('speed ' + Math.round(on.speed * 100) + '%');
    if (on.dashes) out.push('infinite dashes');
    if (on.stamina) out.push('infinite stamina');
    if (on.invincible) out.push('nobody dies');
    return out.join(', ');
  }
  // The effects on me right now (null: none). Several admins: the last word counts.
  function current() {
    if (!effects.size) return null;
    if (!N().connected) { effects.clear(); return null; }
    let best = null;
    for (const [id, e] of effects) {
      const gone = id !== N().id && (!N().player(id) || now() - e.seen > SILENT || N().isMuted({ id }));
      if (gone) { effects.delete(id); if (!effects.size) N().say('the effects are over', K.textDim); }
      else if (!best || e.n > best.n) best = e;
    }
    return best && best.on;
  }
  // G.Play asks on every step: base with the effects laid over it (js/game.js). Marks the run.
  const mix = {};
  function rules(base, S) {
    if (S.fromEditor) { flights = []; return base; }
    const p = S.player, t = now();
    if (flights.length) {
      const go = flights.some(at => t - at < 1.5);   // (not one that had to wait for the end of a wipe or a countdown)
      flights = [];
      if (go && N().connected && p.state !== 'dead') { p.launched(S.world); mark(S); }
    }
    const on = current();
    if (!on) return base;
    mark(S);
    Object.assign(mix, base);
    if (on.speed > 0) mix.speed = G.clamp(base.speed * on.speed, 0.3, 1.6);
    mix.gravity = on.gravity > 0 ? G.clamp(on.gravity, 0.2, 2) : 1;
    if (on.dashes) mix.airDashes = 0;
    if (on.stamina) mix.infStamina = true;
    if (on.invincible) mix.invincible = true;
    return mix;
  }
  function mark(S) { S.run.assisted = S.run.chaos = true; }

  // ---------- big letters ----------
  function bigText(text, from) {
    const t = G.toAscii(text).slice(0, 60).trim();
    if (!t) return;
    big = { lines: G.UI.wrap(t, Math.floor(CFG.VIEW_COLS / 2) - 2).slice(0, 4), t: now() + TEXT_FOR };
    N().say((from ? from + ': ' : '') + t, K.accent2, 10);
  }
  // over whatever is on the screen (js/game.js); every letter twice as big
  function draw() {
    if (!big) return;
    const left = big.t - now();
    if (left <= 0) { big = null; return; }
    const R = G.Render, a = Math.min(1, left / 0.5, (TEXT_FOR - left) / 0.15), top = CFG.VIEW_TOP + 5, n = big.lines.length;
    R.fillCells(0, top - 1, CFG.VIEW_COLS, n * 2 + 2, G.bgA(0.85 * a));
    big.lines.forEach((l, i) => {
      const x = (CFG.VIEW_COLS - l.length * 2) / 2;
      for (let j = 0; j < l.length; j++) {     // (glyphPx scales around the letter's bottom middle)
        R.glyphPx(l[j], K.accent2, (x + j * 2 + 0.5) * R.cw, (top + i * 2 + 1) * R.ch, a, 2, 2);
      }
    });
  }

  // ---------- mine: a pass for my special look ----------
  let pass = null, passT = -1e9, asking = false;   // pass: { at: here(), s, g }
  function wantPass(at) {
    if (pass && same(pass.at, at) && pass.at.id === at.id) return;
    if (asking || now() - passT < RETRY || !G.Cosmetics.special()) return;
    asking = true; passT = now();
    C().paper('/pass', at).then((d) => {
      asking = false;
      const h = here();
      if (!d || !h || !same(h, at) || h.id !== at.id) { passT = -1e9; return; }   // (another game by now: ask again)
      pass = { at, s: d.s, g: d.g };
      N().event({ k: 'pass', s: d.s, g: d.g });
    }, () => { asking = false; });
  }

  // ---------- mine: an admin's effects ----------
  let want = {}, told = '{}', toldAt = null, toldPaper = null, toldT = 0, sending = false, failT = -1e9;
  const self = {};                        // (obey() keeps the last order's number here)
  const idle = () => !Object.keys(want).length;
  // what the panel sets: { gravity: 0.5, ... }; a value that is off or normal is left out
  function set(name, v) {
    want = Object.assign({}, want);
    if (v === false || v === 1) delete want[name]; else want[name] = v;
  }
  const off = () => { want = {}; };
  // one order for this game -> a promise; fails with G.Cloud's error
  async function order(what) {
    const at = here();
    if (!at) return;
    const d = await C().paper('/order', Object.assign({ do: what }, at)), h = here();
    if (!h || !same(h, at) || h.id !== at.id) return;
    N().event({ k: 'order', s: d.s, g: d.g });
    const paper = JSON.parse(d.s);
    obey(paper, self, 'you');
    return { at, s: d.s, g: d.g };
  }
  function tellEffects(at) {
    const t = now(), text = JSON.stringify(want), moved = !!toldAt && toldAt.id !== at.id;
    // another game: nothing is on there. The same one with a new number (reconnected): say it again
    if (toldAt && !same(toldAt, at)) { want = {}; told = '{}'; toldAt = toldPaper = null; return; }
    if ((text !== told || (moved && !idle())) && !sending && t - failT > 3) {
      sending = true;
      if (moved) { self.onN = self.onceN = 0; }
      order({ on: want }).then((d) => {
        sending = false;
        if (d) { told = text; toldAt = d.at; toldPaper = d; toldT = now(); }
      }, () => { sending = false; failT = now(); });
    } else if (toldPaper && told !== '{}' && t - toldT > REPEAT) repeat();
  }
  function repeat() {
    toldT = now();
    N().event({ k: 'order', s: toldPaper.s, g: toldPaper.g });
  }

  // G.Net calls these: on every tick in a game, and when somebody joined
  function tick() {
    const at = here();
    if (!at || !C()) return;
    if (C().has('tester') || C().has('admin')) wantPass(at);
    if (C().has('admin')) tellEffects(at);
    else if (toldAt) { want = {}; told = '{}'; toldAt = toldPaper = null; effects.delete(at.id); }
  }
  function greet() {
    const at = here();
    if (!at) return;
    if (pass && same(pass.at, at) && pass.at.id === at.id) N().event({ k: 'pass', s: pass.s, g: pass.g });
    if (toldPaper && told !== '{}' && same(toldAt, at) && toldAt.id === at.id) repeat();
  }
  // may somebody with these grants wear this item? (An admin may wear what testers do.)
  const allowed = (grant, grants) => !!grants && (grants.includes(grant) || (grant === 'tester' && grants.includes('admin')));

  return {
    onEvent, tick, greet, rules, draw, bigText, set, off, order, allowed, check, current, describe,
    get want() { return want; },
    get failing() { return now() - failT < 3; },
  };
})();
