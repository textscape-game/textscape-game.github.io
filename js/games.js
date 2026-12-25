'use strict';
// Party games online: Tag, Infection and Crown, for 2 to 16 players in a small closed arena
// (G.ARENAS, js/levels/arenas.js). Inviting works like a race's (js/party.js), which starts the round here.
//
// One engine for all three: a touch passes something on (being "it", the infection, the crown). Whoever
// touches decides that it happened, since they see the others a moment late, and tells everyone. One
// player's game is the referee: whoever invited, and when they leave the one with the lowest number. It
// says what counts. Messages (G.Net.event: they can be lost, late, doubled or made up), { k: 'game', a,
// g: the round's id, ... }:
//   touch { who, n }   I touched this player (0: the crown in its place); n: how often it was passed on by then
//                      (never a field called `to`: the server sends those to one player only)
//   drop { n }         I died with the crown on
//   as                 my assists are on: I can't win
//   out                I gave up
//   state { c, n, h, w, left, who, last, prot, over, s: [[id, seconds, flags], ...] }   the referee's word on
//                      everything: after each change, and every 2 seconds. c only goes up. A message we
//                      can't read completely changes nothing, and one that comes twice changes nothing more.
//                      h: 0, or with 2 players in Infection which half it is (1, 2); w: what's left of the countdown
G.Games = (function () {
  const CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS, COLS = CFG.VIEW_COLS;

  // ---------- the numbers to tune (seconds, unless it says something else) ----------
  const T = {
    ROUND: 120,        // how long a round is
    HALF: 60,          // Infection with 2 players: each one runs away once, for this long at most
    COUNT: 3,          // the countdown
    PROTECT: 2,        // Tag: no tagging back for this long. Crown: nobody can take it from you for this long
    TOUCH: 2,          // how much bigger the box around an @ is for touches (an @ is 6 x 7, a cell 8)
    // Everyone runs equally fast, so whoever has to catch somebody has more dashes in the air: "it", the
    // infected (while they are fewer), and everyone without the crown while somebody wears it. 1: no help
    CATCHER_DASHES: 2,
    ASLEEP: 2,         // no news from a player for this long (a hidden tab): they can't be touched
    KEEP: 5,           // "it" and the crown leave a sleeping player after this long
    AWAY_MAX: 15,      // asleep for longer than this in all: placed after everyone who played
    ELSEWHERE: 8,      // not in the arena for this long: out
    REPEAT: 2,         // the referee repeats the state this often
    REF_GONE: 4,       // the referee sleeps for this long: somebody else takes over
    REF_QUIET: 4.5,    // nothing from the referee for this long: another player's word counts too
    RESYNC: 2.5,       // back from a hidden tab: listen for this long before being the referee again
    PEND: 1.2,         // a touch of mine shows this long without the referee's word on it...
    RETRY: 0.35,       // ...and is told again this often
    TIME_UP: 1.6,      // "TIME!" stays this long before the results
    FEW: 4,            // a random arena for up to this many players has at most SMALL cells,
    SMALL: 3000,       // for more of them at least BIG (width x height)
    BIG: 2500,
  };
  const KINDS = {
    tag: { name: 'Tag', line: 'one is "it". Touch someone to pass it on', most: false },
    infection: { name: 'Infection', line: 'a touch infects for good. Stay free the longest', most: true },
    crown: { name: 'Crown', line: 'wear the crown the longest. A touch steals it', most: true },
  };
  const MAX = 16, INF = 1, OUT = 2, AWAY = 4, AS = 8;   // (the flags in a state)
  const N = () => G.Net, R = () => G.Render, S = () => G.Play.state;

  let clock = 0;
  let g = null;            // the round I'm in, or the last one (its results stay on the screen)
  let back = null;         // where I was before the first of these rounds
  let lastFirst = 0;       // who began with it the last time (somebody else is next)
  const rules = {};        // the settings the round runs with

  // ---------- arenas ----------
  const pair = (a) => Array.isArray(a) && Number.isInteger(a[0]) && Number.isInteger(a[1]);
  const arenas = () => (Array.isArray(G.ARENAS) ? G.ARENAS : []).filter(a => a && typeof a.id === 'string' && Array.isArray(a.map)
    && Array.isArray(a.spawns) && a.spawns.length && a.spawns.every(pair) && pair(a.crown));
  // a random one that fits n players; not: the id of the last one
  function random(n, not) {
    const all = arenas(), size = (a) => a.map.length * a.map[0].length;
    const fit = all.filter(a => (n <= T.FEW ? size(a) <= T.SMALL : size(a) >= T.BIG)), from = fit.length ? fit : all;
    return pick(from.length > 1 ? from.filter(a => a.id !== not) : from) || null;
  }
  // what an invitation's 'g:<kind>:<arena id>' is about (js/party.js: about)
  function about(lv) {
    const m = /^g:([a-z]{2,12}):([A-Za-z0-9_-]{1,20})$/.exec(lv);
    if (!m) return null;
    const kind = Object.prototype.hasOwnProperty.call(KINDS, m[1]) ? m[1] : null, arena = arenas().find(a => a.id === m[2]);
    if (!kind) return { game: m[1], name: 'a new game', cant: "this version of the game doesn't have it" };
    return { game: kind, arena, name: KINDS[kind].name + (arena ? ': ' + arena.name : ''), cant: arena ? '' : "this version doesn't have that arena" };
  }

  // ---------- records ----------
  const FIELDS = ['played', 'wins'];
  function clean(raw) {
    const r = raw && typeof raw === 'object' ? raw : {}, out = {};
    for (const f of FIELDS) out[f] = Number.isInteger(r[f]) && r[f] > 0 && r[f] <= 1e6 ? r[f] : 0;
    return out;
  }
  const summary = () => clean(G.Store.get('games', {}));
  G.SaveFile.addRecords('games', {
    all: summary,
    merge(raw) {
      const a = summary(), b = clean(raw);
      if (!FIELDS.some(f => b[f] > a[f])) return false;
      for (const f of FIELDS) a[f] = Math.max(a[f], b[f]);
      G.Store.set('games', a);
      return true;
    },
    reset() { G.Store.set('games', clean()); },
  });

  // ---------- a round ----------
  const list = () => [...g.ps.values()];
  const inRound = () => list().filter(q => !q.out);
  const infected = () => inRound().filter(q => q.inf);
  const free = () => inRound().filter(q => !q.inf);
  const nameOf = (q) => (q === g.me ? 'you' : q.muted ? 'someone' : q.name.slice(0, 12));
  const quiet = (q) => (q === g.me ? 0 : clock - q.seen);
  const awake = (q) => !q.out && quiet(q) < T.ASLEEP;
  const away = (q) => q.away || q.slept > T.AWAY_MAX;
  const isRef = () => g.ref === g.me.id;
  const holder = (q) => (g.kind === 'infection' ? q.inf : g.who === q.id);   // has what the game is about
  const send = (a, more) => N().event(Object.assign({ k: 'game', a, g: g.id }, more));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  // is there a round I still play in (its last moments too)
  const playing = () => !!g && !g.shown;
  const inPlay = () => playing() && S().live && S().run === g.run;

  // o: { id, kind, arena, ids: who plays, ref: who invited }
  function start(o) {
    if (playing()) drop();
    const place = whereNow();
    if (place !== 'same') back = place;
    const me = { id: N().id, name: N().conf().name || 'you', color: N().myColor() };
    const ps = [me].concat(N().players.filter(p => o.ids.includes(p.id) && p.id !== me.id)
      .map(p => ({ id: p.id, name: String(p.name), color: p.color, muted: N().isMuted(p) }))).slice(0, MAX);
    if (ps.length < 2) { N().say('nobody is left to play with', K.textDim); return false; }
    ps.sort((a, b) => a.id - b.id);
    for (const q of ps) Object.assign(q, { secs: 0, inf: false, out: false, away: false, assisted: false, slept: 0, seen: clock, snap: null, p: null, c: 0 });
    g = {
      id: o.id, kind: o.kind, arena: o.arena, key: 'g:' + o.arena.id + ':' + o.id, ps: new Map(ps.map(q => [q.id, q])), me,
      ref: o.ref, inviter: o.ref, prevRef: 0, heard: clock, resync: 0, on: true,
      two: o.kind === 'infection' && ps.length === 2, half: 0, wait: T.COUNT, left: 0, n: 0, c: 0, who: 0, last: 0, prot: 0,
      cut: false, pend: new Map(), burst: [], sent: -99, answered: -99, asSent: -99, first: null,
      over: false, endAt: 0, shown: false, result: null, run: null, word: null, news: null,
    };
    g.left = g.two ? T.HALF : T.ROUND;
    g.first = places(ps, o.arena);
    if (isRef()) begin(null);
    const at = g.first.get(me.id);
    G.Game.setScene('play', {
      level: { name: o.arena.name, rooms: [Object.assign({ name: '', map: o.arena.map }, o.arena.nums ? { nums: o.arena.nums } : {})] }, key: g.key, netKey: g.key, startRoom: 0,
      spawnAt: { cx: at[0], cy: at[1] }, mode,
    });
    g.run = S().run;
    return true;
  }
  // who starts where: everyone as far from the others (and from the crown) as it gets
  function places(ps, arena) {
    const left = arena.spawns.slice(), taken = [arena.crown], out = new Map();
    for (const q of ps) {
      if (!left.length) left.push(...arena.spawns);
      const near = (s) => Math.min(...taken.map(t => Math.hypot(t[0] - s[0], t[1] - s[1])));
      const s = left.reduce((a, b) => (near(b) > near(a) ? b : a));
      left.splice(left.indexOf(s), 1); taken.push(s); out.set(q.id, s);
    }
    return out;
  }
  // the referee says who begins with it (first: only this one can)
  function begin(first) {
    const all = inRound(), q = first || pick(all.length > 1 ? all.filter(p => p.id !== lastFirst) : all);
    if (g.kind === 'tag') g.who = q.id;
    if (g.kind === 'infection') for (const p of g.ps.values()) p.inf = p === q;
    lastFirst = q.id;
    g.begun = true;
    announce();
  }

  // ---------- the referee ----------
  // the state goes out now, and once more soon after (messages get lost)
  function announce() {
    g.burst = g.over ? [clock + 0.4, clock + 0.9, clock + 1.4] : [clock + 0.5];
    tell();
  }
  function tell() {
    const r1 = (v) => Math.round(v * 10) / 10;
    g.sent = g.heard = clock;
    send('state', {
      c: ++g.c, n: g.n, h: g.two ? g.half + 1 : 0, w: r1(g.wait), left: r1(g.left), who: g.who, last: g.last, prot: r1(g.prot), over: g.over,
      s: list().map(q => [q.id, r1(q.secs), (q.inf ? INF : 0) + (q.out ? OUT : 0) + (away(q) ? AWAY : 0) + (q.assisted ? AS : 0)]),
    });
  }
  // by touched `to`: "it" and the infection go to the one who was touched, the crown to whoever touched
  // (to 0: it lay in its place; by 0: it's back there)
  function pass(by, to) {
    const was = snap();
    if (g.kind === 'infection') g.ps.get(to).inf = true;
    else { [g.who, g.last] = g.kind === 'crown' ? [by, to] : [to, by]; g.prot = g.who ? T.PROTECT : 0; }
    g.n++;
    notice(was, by);
  }
  // may `by` pass it to `to` right now? (n: how often it was passed on when it happened)
  function allowed(by, to, n) {
    const a = g.ps.get(by), b = g.ps.get(to);
    if (g.over || g.wait > 0 || !a || a.out || by === to) return false;
    if (g.kind === 'infection') return a.inf && !!b && !b.out && !b.inf;
    if (n !== g.n) return false;
    if (g.kind === 'tag') return g.who === by && !!b && !b.out && !(g.prot > 0 && to === g.last);
    return to === g.who && g.who !== by && !(to && g.prot > 0);
  }
  // where a player is: [x, y] of their box, or null (not in the arena, dead)
  function boxOf(q) {
    if (q === g.me) { const p = S().player; return inPlay() && p && p.state !== 'dead' ? [p.x, p.y] : null; }
    const p = q.p;
    return p && p.lv === g.key && p.rx != null && !p.dead ? [p.rx, p.ry] : null;
  }
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) / C;
  const crownAt = () => [g.arena.crown[0] * C + 1, g.arena.crown[1] * C + 1];

  function onTouch(q, m) {
    if (!isRef() || g.over) return;
    const to = m.who, b = g.ps.get(to);   // (not where they are here: lag, a portal or a dash would make true touches fail)
    if (allowed(q.id, to, m.n) && awake(q) && (!b || awake(b))) { pass(q.id, to); announce(); }
    else answer();
  }
  // "that doesn't count": the state again, so they see it too
  function answer() { if (clock - g.answered > 0.3) { g.answered = clock; tell(); } }

  function referee(dt) {
    if (clock < g.resync) return;
    const was = snap();
    let changed = false;
    for (const q of g.ps.values()) {
      if (q === g.me || q.out) continue;
      if (!q.p || (q.p.lv !== g.key && quiet(q) > T.ELSEWHERE)) { q.out = true; changed = true; }
    }
    const all = inRound();
    if (all.length < 2) { finish(true); return; }
    if (!g.begun) { begin(null); return; }   // (the referee before me never said who starts)
    const h = g.ps.get(g.who);
    if (h && (h.out || quiet(h) > T.KEEP)) {
      const next = all.filter(q => q !== h && awake(q));
      if (g.kind === 'crown') { g.who = 0; g.last = 0; g.prot = 0; g.n++; changed = true; }
      else if (next.length) { g.who = pick(next).id; g.last = 0; g.prot = 0; g.n++; changed = true; }
    } else if (h && g.kind === 'crown' && h !== g.me && h.p && h.p.dead && h.p.lv === g.key) { g.who = 0; g.last = 0; g.prot = 0; g.n++; changed = true; }
    if (g.kind === 'infection') {
      const runs = free();
      if (!infected().some(awake) && runs.filter(awake).length > 1) { pick(runs.filter(awake)).inf = true; g.n++; changed = true; }
      else if (g.two) {
        const [q] = runs, o = q && all.find(p => p !== q);
        if (g.half === 0 && (!q || g.left <= 0)) { swap(); announce(); notice(was, 0); return; }
        // (in the second half it's over as soon as the second one has lasted longer)
        if (g.half === 1 && (!q || q.secs > o.secs + 0.1)) { finish(); return; }
      } else if (!runs.some(q => !away(q))) { finish(); return; }
    }
    if (g.left <= 0) { finish(); return; }
    if (changed) { notice(was, 0); announce(); return; }
    if (g.burst.length && clock >= g.burst[0]) { g.burst.shift(); tell(); }
    else if (clock - g.sent >= (g.wait > 0 ? 0.6 : T.REPEAT)) tell();
  }
  // Infection with two players: the second half, the other way round
  function swap() {
    const runner = inRound().sort((a, b) => a.secs - b.secs)[0];   // (who was infected first: free for 0 s so far)
    for (const q of inRound()) q.inf = q !== runner;
    g.half = 1; g.left = T.HALF; g.wait = T.COUNT; g.n++;
  }

  // who is the referee? The one who was, as long as they are there
  function checkRef() {
    const r = g.ps.get(g.ref);
    if (r === g.me || (r && !r.out && r.p && quiet(r) < T.REF_GONE)) return;
    const next = inRound().filter(q => q.id !== g.ref && (q === g.me || (q.p && q.p.lv === g.key && awake(q)))).sort((a, b) => a.id - b.id)[0];
    if (!next) return;
    g.prevRef = g.ref; g.ref = next.id; g.heard = clock;
    if (isRef()) announce();
  }

  // ---------- messages ----------
  const int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
  const num = (v, a, b) => typeof v === 'number' && v >= a && v <= b;
  function onEvent(m, p) {
    if (!m || typeof m !== 'object' || !p || !g || g.over || g.shown || typeof m.g !== 'string' || m.g !== g.id) return;
    const q = g.ps.get(p.id);
    if (!q || q === g.me) return;
    if (m.a === 'state') { onState(m, q); return; }
    if (q.out) return;
    if (m.a === 'touch') { if (int(m.who, 0, 1e9) && int(m.n, 0, 1e9)) onTouch(q, m); }
    else if (m.a === 'drop') {
      if (isRef() && g.kind === 'crown' && g.who === q.id && m.n === g.n) { pass(0, 0); announce(); }
    } else if (m.a === 'as') q.assisted = true;
    else if (m.a === 'out') { q.out = true; if (isRef()) g.sent = -99; }
  }
  function readState(m) {
    const id = (v) => v === 0 || g.ps.has(v);
    if (!int(m.c, 1, 1e6) || !int(m.n, 0, g.n + 1000) || !int(m.h, 0, g.kind === 'infection' ? 2 : 0) || !num(m.w, 0, T.COUNT) || !num(m.left, 0, m.h ? T.HALF : T.ROUND)
      || !id(m.who) || !id(m.last) || !num(m.prot, 0, T.PROTECT) || typeof m.over !== 'boolean' || !Array.isArray(m.s) || m.s.length > MAX) return null;
    if (g.kind === 'infection' && m.who !== 0) return null;
    const seen = new Map();
    for (const e of m.s) {
      if (!Array.isArray(e) || e.length !== 3 || !int(e[0], 1, 1e9) || !num(e[1], 0, T.ROUND + 5) || !int(e[2], 0, 15) || seen.has(e[0])) return null;
      seen.set(e[0], e);   // (somebody I never saw may be on it)
    }
    if (g.kind === 'tag' && !m.who) return null;
    return seen.has(g.me.id) ? seen : null;
  }
  function onState(m, q) {
    // whose word counts: the referee's; anyone's while the referee is silent, or after I was away myself;
    // and the one I took over from, if they are there after all
    const theirs = !q.out && (q.id === g.ref || g.cut || clock - g.heard > T.REF_QUIET || (isRef() ? clock < g.resync || q.id === g.prevRef : clock < g.resync));
    if (!theirs) return;
    const s = readState(m);
    if (!s || m.c <= q.c) return;
    if (isRef()) g.prevRef = g.me.id;
    const was = snap(), young = (id) => { const t = g.pend.get(id); return t && clock - t.at < T.PEND ? t : null; };
    g.ref = q.id; q.c = m.c; g.heard = clock; g.resync = 0; g.begun = true;
    g.two = m.h > 0;
    const half = g.two ? m.h - 1 : 0;
    for (const [id, e] of s) {
      const o = g.ps.get(id);
      if (!o) continue;
      o.secs = e[1]; o.away = !!(e[2] & AWAY); o.out = !!(e[2] & OUT);
      if (o !== g.me) o.assisted = !!(e[2] & AS);
      const inf = g.kind === 'infection' && !!(e[2] & INF);
      if (inf || half !== g.half) g.pend.delete(id);
      o.inf = inf || (half === g.half && !!young(id));   // (a touch of mine that's still on its way to them)
    }
    let mine = false;
    if (g.kind !== 'infection') for (const [id, t] of [...g.pend]) if (m.n > t.n || !young(id)) g.pend.delete(id); else mine = true;
    if (!mine) { g.who = m.who; g.last = m.last; g.prot = m.prot; g.n = m.n; }
    g.left = m.left; g.half = half;
    if (Math.abs(g.wait - m.w) > 0.3) g.wait = m.w;
    notice(was, g.last);
    if (g.me.out && !m.over) { lost('the round goes on without you'); return; }
    if (m.over) end();
  }

  // ---------- every step (G.Party calls it, in every scene; missed: seconds my tab was hidden) ----------
  function update(dt, missed) {
    clock += dt + missed;
    if (g && g.shown && G.Game.scene === 'play' && !S().live && S().run === g.run) goBack();   // (through a hole in the arena)
    if (!g || g.shown) return;
    if (g.over) { if (isRef() && g.burst.length && clock >= g.burst[0]) { g.burst.shift(); tell(); } show(); return; }
    if (!N().inGame) { lost('you left the game'); return; }
    if (!inPlay()) { drop(); return; }       // (another run began, or a menu was opened without giving up)
    const on = N().status === 'on';
    if (on && N().id !== g.me.id) { lost('the round goes on without you'); return; }
    if (missed > 0 || on !== g.on) {
      g.on = on; g.me.slept += missed;
      if (missed > T.ASLEEP || !on) g.resync = clock + T.RESYNC;
      for (const q of g.ps.values()) q.seen = clock;
    }
    const now = on ? N().players : [];
    let best = 99;
    for (const q of g.ps.values()) {
      if (q === g.me) continue;
      q.p = now.find(p => p.id === q.id) || null;
      const s = q.p && q.p.lv === g.key && q.p.snaps ? q.p.snaps[q.p.snaps.length - 1] : null;
      if (g.wait > 0 || !on || (s && s !== q.snap)) q.seen = clock;
      q.snap = s;
      if (q.p) { q.muted = N().isMuted(q.p); if (!q.muted) { q.name = String(q.p.name); q.color = q.p.color; } }
      if (!q.out) best = Math.min(best, quiet(q));
    }
    // nobody can be heard: maybe it's me who is cut off. When they are back, I listen first
    if (best > 3 && best < 99) g.cut = true;
    else if (g.cut) { g.cut = false; g.resync = clock + T.RESYNC; }
    if (missed > 0) g.left = Math.max(0, g.left - missed);
    if (G.Play.ownAssist(S().run) && (!g.me.assisted || clock - g.asSent > 4)) { g.me.assisted = true; g.asSent = clock; send('as'); }

    if (g.wait > 0) {
      g.wait = Math.max(0, g.wait - dt);
      S().hold = g.wait;
      if (!g.wait) g.goAt = clock;
    } else {
      g.left = Math.max(0, g.left - dt); g.prot = Math.max(0, g.prot - dt);
      for (const q of g.ps.values()) {
        if (q.out) continue;
        const sleeps = !awake(q);
        if (sleeps && q !== g.me) q.slept += dt;
        if (g.kind === 'tag' ? g.who === q.id : !sleeps && (g.kind === 'crown' ? g.who === q.id : !q.inf)) q.secs += dt;
      }
      touches();
    }
    if (on) {
      checkRef();
      if (isRef()) referee(dt);
      else if (g.left <= 0 && clock - g.heard > T.REF_QUIET) end();   // (nobody says that it's over)
    }
  }
  // do I touch somebody I can pass it to (or the crown)?
  function touches() {
    const at = boxOf(g.me), me = g.me.id;
    if (at && (g.kind === 'crown' ? g.who !== me : holder(g.me))) {
      for (const q of [0, ...g.ps.values()]) {
        const id = q ? q.id : 0, box = q ? q !== g.me && awake(q) && boxOf(q) : g.kind === 'crown' && !g.who && crownAt();
        if (!box || g.pend.has(id) || !allowed(me, id, g.n)) continue;
        if (Math.abs(at[0] - box[0]) >= CFG.P.W + T.TOUCH || Math.abs(at[1] - box[1]) >= CFG.P.H + T.TOUCH) continue;
        const n = g.n;
        pass(me, id);
        if (isRef()) announce();
        else { g.n = n; g.pend.set(id, { n, at: clock, next: clock + T.RETRY }); send('touch', { who: id, n }); }
        if (g.kind !== 'infection') break;
      }
    }
    // the referee hasn't said yes: told again (it may have been lost)
    for (const [id, t] of g.pend) {
      if (clock - t.at > T.PEND * 2) g.pend.delete(id);
      else if (clock >= t.next && clock - t.at < T.PEND) { t.next += T.RETRY; send('touch', { who: id, n: t.n }); }
    }
  }

  // ---------- the end ----------
  // the places: who played to the end (with assists: after them), who was away, who left
  function standings() {
    const most = KINDS[g.kind].most, group = (q) => (q.out ? 3 : away(q) ? 2 : q.assisted ? 1 : 0);
    const all = list().map(q => ({ q, group: group(q), t: Math.round(q.secs * 10) / 10, place: 0 }))
      .sort((a, b) => a.group - b.group || (most ? b.t - a.t : a.t - b.t) || a.q.id - b.q.id);
    all.forEach((e, i) => { const o = all[i - 1]; e.place = e.group ? 0 : o && o.t === e.t ? o.place : i + 1; });
    return all;
  }
  // the referee ends it (alone: everyone else has left, so nobody wins)
  function finish(alone) {
    g.over = true;
    announce();
    g.over = false;
    end(alone);
  }
  function end(alone) {
    if (g.over) return;
    g.over = true; g.endAt = clock; g.pend.clear();
    const all = standings(), top = all[0];
    g.alone = !!alone || inRound().length < 2;
    g.winners = g.alone || top.group || (g.kind === 'crown' && !top.t) ? [] : all.filter(e => e.place === 1).map(e => e.q);
    g.result = all;
    shout(g.winners.includes(g.me) ? 'YOU WON!' : 'TIME!', g.winners.includes(g.me) ? K.good : K.text);
    if (g.me.assisted || g.me.out || g.alone) return;
    const r = summary();
    r.played = Math.min(r.played + 1, 1e6);
    if (g.winners.includes(g.me)) r.wins = Math.min(r.wins + 1, 1e6);
    G.Store.set('games', r);
    G.Cosmetics.check();
  }
  // the results, a moment after the end
  function show() {
    const sc = G.Game.scene;
    if (clock - g.endAt < T.TIME_UP || G.UI.asking() || G.UI.modalOpen) return;
    if (!S().live || S().run !== g.run) { g.shown = true; return; }   // (you went somewhere else)
    if (sc !== 'play' && sc !== 'pause' && !(G.Game.current && G.Game.current.back === 'pause')) return;
    g.shown = true;
    G.Play.quit();
    G.Game.setScene('gameend');
  }
  // out of the round without having given up
  function lost(why) {
    N().say(why, K.warn);
    const mine = inPlay();
    g.shown = true;
    if (mine) { G.Play.quit(); goBack(); }
  }
  // I gave up (or something else began)
  function drop() {
    if (!playing()) return;
    if (!g.over) send('out');
    g.shown = true;
  }

  // ---------- where you were ----------
  function whereNow() {
    const s = S(), sc = G.Game.scene;
    if (sc === 'gameend' || (s.live && /^g:/.test(s.key)) || (sc === 'race' && G.Game.current.back === 'games')) return 'same';
    if (sc === 'editor' || (s.live && s.fromEditor)) return { scene: 'editor', arg: { resume: true } };
    if (s.live && s.room && !s.mode) return { scene: 'play', arg: { level: s.level, key: s.key, netKey: s.netKey, startRoom: s.roomIndex } };
    return null;
  }
  function goBack() {
    const b = back;
    back = null;
    if (b) G.Game.setScene(b.scene, b.arg);
    else G.Game.setScene(N().inGame ? 'multi' : 'title', { back: 'title' });
  }

  // ---------- the mode (js/game.js: G.Play) ----------
  const mode = {
    noProgress: true, noRetry: true, leaveLabel: 'Give up the game',
    start(s) { s.hold = T.COUNT; },
    settings() {
      Object.assign(rules, G.Settings);
      if (g && rules.airDashes === 1 && catcher()) rules.airDashes = T.CATCHER_DASHES;
      return rules;
    },
    update(s) {
      const p = s.player, max = p.maxDashes(s.world);
      if (p.dashes > max && max > 0) p.dashes = max;   // (passed it on: the extra dash goes with it)
    },
    death() { if (g && !g.over && g.kind === 'crown' && g.who === g.me.id) { const n = g.n; pass(0, 0); if (isRef()) announce(); else { g.n = n; g.pend.set(0, { n, at: clock, next: Infinity }); send('drop', { n }); } } },
    // back at the start place that's furthest from danger
    respawn(s) { if (g) { const c = safest(); s.spawnAt = { cx: c[0], cy: c[1] }; } },
    retry: () => true,                                  // (it would be a way to escape)
    finish: () => true,                                 // (arenas are closed: this gives up)
    stop(s) { if (g && s.run === g.run) drop(); },
    leave() { goBack(); },
    hud() {
      if (!g) return {};
      const s = Math.ceil(g.left);
      return { left: KINDS[g.kind].name + ': ' + g.arena.name, right: (g.two ? 'round ' + (g.half + 1) + '/2   ' : '') + 'time left ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') };
    },
    over(s, r, a) { if (g) drawMarks(s, r, a); },
    screen(s, r) { if (g) drawScreen(s, r); },
  };
  function catcher() {
    if (g.kind === 'tag') return g.who === g.me.id;
    if (g.kind === 'crown') return g.who !== 0 && g.who !== g.me.id;
    return g.me.inf && infected().length <= free().length;
  }
  // who I should stay away from
  function dangers() {
    const others = inRound().filter(q => q !== g.me);
    if (g.kind === 'crown') return g.who && g.who !== g.me.id ? [boxOf(g.ps.get(g.who))].filter(Boolean) : [crownAt()];
    const d = others.filter(q => holder(q) !== holder(g.me));
    return d.map(boxOf).filter(Boolean);
  }
  function safest() {
    const d = dangers(), at = g.arena.spawns, far = (s) => Math.min(...d.map(b => dist(b, [s[0] * C + 1, s[1] * C + 1])));
    return d.length ? at.reduce((a, b) => (far(b) > far(a) ? b : a)) : pick(at);
  }
  // everyone back to where they started (between the two halves)
  function moveTo(s, c) {
    const p = s.player, pos = G.Level.spawnPos(s.room, c[0], c[1]);
    s.spawnAt = { cx: c[0], cy: c[1] };
    if (p.state === 'dead') return;
    Object.assign(p, { x: pos.x, y: pos.y, remX: 0, remY: 0, vx: 0, vy: 0, state: 'normal', dashTimer: 0, lean: 0, forceMoveTimer: 0, varJumpTimer: 0 });
    p.savePrev();
    s.camX = s.prevCamX = camAt(p.x, s.room.pw, COLS * C); s.camY = s.prevCamY = camAt(p.y, s.room.ph, CFG.VIEW_ROWS * C);
  }
  const camAt = (v, size, view) => (size <= view ? (size - view) / 2 : G.clamp(v + 3 - view / 2, 0, size - view));

  // ---------- what just happened, in words ----------
  const shout = (text, color, sub) => { g.word = { text, color, sub: sub || '', at: clock }; };
  const news = (text, color) => { g.news = { text, color, at: clock }; };
  const snap = () => ({ who: g.who, half: g.half, inf: new Set(infected().map(q => q.id)), n: g.begun });
  function notice(was, by) {
    if (g.half !== was.half && g.run) {
      S().hold = g.wait;
      moveTo(S(), g.first.get(g.me.id));
      g.pend.clear();
      shout('SWAP!', K.warn);
      return;
    }
    const q = g.ps.get(g.who), me = g.me;
    if (g.kind === 'infection') {
      const fresh = infected().filter(p => !was.inf.has(p.id)), left = free().length;
      if (!was.n || !fresh.length || g.wait > 0) return;
      if (fresh.includes(me)) shout('INFECTED', K.spike, g.two ? '' : 'now touch the others');
      else news((by === me.id ? 'you got ' + nameOf(fresh[0]) : nameOf(fresh[0]) + ' is infected') + (g.two ? '' : ', ' + left + ' free'), by === me.id ? K.good : K.spike);
      if (left === 1 && free()[0] === me && !g.two && !fresh.includes(me)) shout('LAST ONE!', K.good);
      return;
    }
    if (g.who === was.who || (!was.n && g.kind === 'tag')) return;
    if (g.kind === 'tag') {
      if (q === me) shout("YOU'RE IT", K.spike, 'touch someone');
      else {
        if (was.who === me.id) shout('FREE!', K.good, 'run');
        news(nameOf(q) + ' is it', K.spike);
      }
    } else if (q === me) shout('CROWN!', K.gold, 'keep it');
    else if (was.who === me.id) shout(q ? 'STOLEN' : 'DROPPED', K.spike, q ? nameOf(q) + ' has it' : '');
    else news(q ? nameOf(q) + ' has the crown' : 'the crown is back in its place', K.gold);
  }

  // ---------- drawing ----------
  const MARK = { tag: 'IT', infection: 'x_x' };
  const markColor = () => (g.kind === 'crown' ? K.gold : K.spike);
  // a ring of small characters around an @, each changing now and then
  function ring(r, x, y, color, id, a) {
    const chars = g.kind === 'infection' ? '%&*#' : g.kind === 'crown' ? '.*+.' : '!*x!';
    for (let i = 0; i < 7; i++) {
      const w = i / 7 * Math.PI * 2 + clock * 1.4, h = G.hash2(i * 7 + id, Math.floor(clock * 5 + i * 0.37));
      r.label(x + Math.cos(w) * C * 0.95, y - C / 2 + Math.sin(w) * C * 0.95, [[chars[Math.floor(h * 4)], color]], (0.6 + 0.4 * h) * a, 0.6);
    }
  }
  function crown(r, x, y, size, a) { r.label(x, y, [['W', K.gold]], a, size); r.label(x, y - C * 0.42 * size, [['...', K.gold]], a * 0.9, size * 0.55); }
  // (js/party.js: an emote goes above the mark)
  const marked = (id) => !!g && !g.shown && (g.ps.has(id) ? holder(g.ps.get(id)) : !id && holder(g.me));
  function mark(r, q, x, y, top, a) {      // x, y: the middle of the @
    ring(r, x, y, markColor(), q.id, a);
    if (g.kind === 'crown') crown(r, x, y - C * 1.05 - top, 1.15, a);
    else r.label(x, y - C * 1.35 - top, [[MARK[g.kind], markColor()]], a, g.kind === 'tag' ? 1.1 : 0.85);
  }
  function drawMarks(s, r, a) {
    if (g.kind === 'crown' && !g.who) {
      const at = crownAt(), y = at[1] + 3 + Math.sin(clock * 3) * 1.2;
      crown(r, at[0] + 3, y - C / 2, 1.5, 1);
      ring(r, at[0] + 3, y, K.gold, 0, 0.8);
    }
    for (const q of g.ps.values()) {
      if (q === g.me || q.out || !q.p || !boxOf(q)) continue;
      const p = q.p, x = p.rx + 3, y = p.ry + 7, has = holder(q), al = quiet(q) > T.ASLEEP ? 0.4 : 1;
      if (has || q.muted) r.cell(x - C / 2, y - C, '@', has ? markColor() : K.textDim, al, p.sx || 1, p.sy || 1, p.lean || 0);
      if (q.muted) r.label(x, p.ry - 1.5 - C, [['someone', K.textDim]], 0.65, 0.6);   // (the game doesn't draw muted players)
      const cos = !q.muted && p.cos && p.cos.s ? G.Cosmetics.top(G.Cosmetics.get(p.cos.a, 'look')) || 0 : 0;
      if (has) mark(r, q, x, y - C / 2, C * 0.75 + cos, al);
      else if (g.kind === 'tag' && g.last === q.id && g.prot > 0 && holder(g.me)) r.label(x, y - C * 2.8, [['safe', K.textDim]], 0.9, 0.6);
    }
    const p = s.player;
    if (holder(g.me) && p && p.state !== 'dead') {
      mark(r, g.me, p.drawX(a) + p.w / 2, p.drawY(a) + p.h - C / 2, (G.Cosmetics.top(G.Cosmetics.equipped('look')) || 0) + C * 0.15, 1);
    }
  }
  // who (or what) the arrow points to: [x, y, color, text]
  function target() {
    const me = boxOf(g.me);
    if (!me) return null;
    if (g.kind === 'crown') {
      if (g.who === g.me.id) return null;
      const q = g.ps.get(g.who), at = q ? boxOf(q) : crownAt();
      return at && [at[0], at[1], K.gold, 'W'];
    }
    const mine = holder(g.me);
    let best = null, d = Infinity;
    for (const q of inRound()) {
      const at = q !== g.me && holder(q) !== mine && awake(q) && boxOf(q);
      if (at && dist(me, at) < d) { d = dist(me, at); best = [at[0], at[1], mine ? K.text : K.spike, mine ? '@' : g.kind === 'tag' ? 'IT' : '%@']; }
    }
    return best;
  }
  function drawArrow(s, r, below) {
    const t = target();
    if (!t) return;
    const V = CFG.VIEW_ROWS, x = (t[0] + 3 - s.camX) / C, y = (t[1] + 4 - s.camY) / C;
    if (x > 0 && x < COLS && y > 0 && y < V) return;
    const ax = G.clamp(x, 2, COLS - 2), dx = x - ax;
    let ay = G.clamp(y, 1.5, V - 3);
    if (ax > COLS - 20) ay = Math.max(ay, below + 1);
    const dy = y - G.clamp(y, 0, V), side = Math.abs(dx) > Math.abs(dy);
    const ch = side ? (dx < 0 ? '<' : '>') : dy < 0 ? '^' : 'v';
    r.setView(0, 0, 0, 0);
    const text = t[3], tx = side ? ax + (dx < 0 ? 1.4 + text.length / 2 : -1.4 - text.length / 2) : ax, ty = side ? ay : ay + (dy < 0 ? 1.2 : -1.2);
    r.label(ax * C, (ay - 0.5) * C, [[ch, t[2]]], 0.75 + 0.25 * Math.sin(clock * 5), 1.8);
    r.label(tx * C, (ty - 0.5) * C, [[text, t[2]]], 0.95, 1);
  }
  const secsText = (q) => (Math.floor(q.secs * 10) / 10).toFixed(1);
  function stateText(q) {
    if (q.out) return 'out';
    const has = holder(q);
    return (has ? (g.kind === 'tag' ? 'it ' : g.kind === 'crown' ? 'W ' : 'x ') : quiet(q) > T.ASLEEP ? 'away ' : '') + secsText(q);
  }
  function drawBoard(r) {
    const all = standings().map(e => e.q), list5 = all.slice(0, 5);
    if (!list5.includes(g.me)) list5[4] = g.me;
    const rows = list5.map(q => [nameOf(q).slice(0, 10), stateText(q) + (q.assisted ? ' (assist)' : ''), q]);
    const w = Math.max(...rows.map(q => q[0].length + q[1].length)) + 4;
    const row = CFG.VIEW_TOP + (G.Settings.counter && G.Settings.counterAt === 'tr' ? 1 : 0);
    r.fillCells(COLS - w, row, w, rows.length, G.bgA(0.88));
    rows.forEach(([name, text, q], i) => {
      r.text(COLS - w + 1, row + i, name, q.out || q.muted ? K.textDim : q.color);
      r.textRight(COLS - 1, row + i, text, !q.out && holder(q) ? markColor() : K.textDim);
    });
    return row - CFG.VIEW_TOP + rows.length;
  }
  function role() {
    if (!g.begun) return ['get ready', K.text];
    const q = g.ps.get(g.who), i = infected()[0];
    if (g.kind === 'crown') return ['get the crown and keep it', K.gold];
    if (g.kind === 'tag') return q === g.me ? ["you're it: touch someone", K.spike] : [(q ? nameOf(q) : 'someone') + ' is it: run', K.text];
    return g.me.inf ? ["you're infected: touch " + (g.two ? 'them' : 'the others'), K.spike] : [(i ? nameOf(i) : 'someone') + ' is infected: run', K.text];
  }
  function drawScreen(s, r) {
    const rows = drawBoard(r), mid = COLS * C / 2;
    if (!g.over && !(g.wait > 0)) drawArrow(s, r, rows);
    const line = (row, text, color, a) => { r.fillCells(Math.floor((COLS - text.length) / 2) - 1, row, text.length + 2, 1, G.bgA(0.8 * a)); r.textCenter(row, text, color, a); };
    const big = (text, color, a, size, y, back) => {
      const w = text.length * size + 1;
      if (back) r.fillCells((COLS - w) / 2, CFG.VIEW_TOP + y + 0.5 - size / 2, w, size, G.bgA(0.75 * a));
      r.setView(0, 0, 0, 0); r.label(mid, y * C, [[text, color]], a, size);
    };
    const since = clock - (g.goAt == null ? -9 : g.goAt);
    if (g.wait > 0) {
      const [text, color] = role();
      big(String(Math.ceil(g.wait)), K.accent, 1, 4, 6);
      line(CFG.VIEW_TOP + 11, text, color, 1);
      if (g.two) line(CFG.VIEW_TOP + 12, g.half ? 'last longer than they did' : 'then the other way round', K.textDim, 1);
      return;
    }
    const w = g.word, t = w ? clock - w.at : 9;
    if (w && (t < 1.5 || g.over)) {
      const a = g.over ? 1 : Math.min(1, (1.5 - t) / 0.4);
      big(w.text, w.color, a, 2, 4, true);
      if (w.sub) big(w.sub, K.text, a, 1, 5.5, true);
    } else if (since < 0.6) big('go', K.accent, 1 - since / 0.6, 4, 6);
    else if (g.left <= 5 && !g.over) big(String(Math.ceil(g.left)), K.warn, 0.8, 2.2, 4);
    const e = g.news, n = e ? clock - e.at : 9;
    if (e && n < 2.2 && !g.over) line(CFG.VIEW_TOP + rows, e.text, e.color, Math.min(1, (2.2 - n) / 0.4));
  }

  // ---------- the results ----------
  G.Game.register('gameend', {
    enter() { this.t = 0; },
    may() { return !!g && (g.inviter === g.me.id || !N().players.some(p => p.id === g.inviter)); },
    update() {
      this.t += CFG.DT;
      const hit = G.Input.state.hit;
      if (!g || hit.back) { goBack(); return; }
      if (this.t > 0.8 && hit.confirm && this.may()) G.Game.setScene('race', { back: 'games', again: g.kind });
    },
    draw() {
      const r = R(), all = g && g.result;
      if (!all) return;
      r.box(5, 0, COLS - 10, 23);
      r.titleCenter(1, KINDS[g.kind].name.toUpperCase() + ' RESULTS');
      r.textCenter(3, g.arena.name, K.textDim);
      r.textCenter(2, { tag: 'seconds as "it", the least wins', infection: 'seconds free, the most wins', crown: 'seconds with the crown' }[g.kind], K.textDim);
      all.forEach((e, i) => {
        const y = 4 + i, q = e.q, name = q.muted ? 'someone' : q.name.slice(0, 12), won = g.winners.includes(q);
        r.text(8, y, (e.place ? e.place + '.' : '-').padStart(3), K.textDim);
        r.text(12, y, name + (q === g.me ? ' (you)' : ''), q.out || q.muted ? K.textDim : q.color);
        r.textRight(COLS - 7, y, ({ 1: '(assist) ', 2: '(away) ', 3: '(left) ' }[e.group] || '') + e.t.toFixed(1), won ? K.good : e.group ? K.textDim : K.text);
      });
      const w = g.winners, you = w.includes(g.me);
      r.textCenter(20, g.alone ? 'Everyone else has left.' : !w.length ? 'Nobody won this time.'
        : you ? (w.length > 1 ? 'You won, with ' + (w.length - 1) + ' more!' : 'You won!')
          : w.length > 2 ? w.length + ' players won!' : w.map(q => (q.muted ? 'someone' : q.name.slice(0, 12))).join(' and ') + ' won!', w.length ? K.good : K.textDim);
      const inv = g.ps.get(g.inviter);
      r.textCenter(21, this.may() ? 'Enter again   Esc back' : (inv && !inv.muted ? inv.name.slice(0, 12) : 'someone') + ' can start another   Esc back', this.t > 0.8 ? K.accent : K.textDim);
    },
  });

  return { T, KINDS, arenas, random, about, start, playing, marked, update, onEvent, summary, goBack, get state() { return g; } };   // (state: tests)
})();
