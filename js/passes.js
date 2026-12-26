'use strict';
// Signed papers from the cloud server (cloud.py), checked by every player's own browser with the public
// key in CFG.CLOUD_KEY. So they work in every game, whoever runs it: an online server or a player
// (peer-to-peer). They travel as events (G.Net.event), which every room passes on:
//   { k: 'pass', s, g }    "player 5 in this game is a tester": others see your special look
//   { k: 'order', s, g }   what an admin does to this game (js/admin.js); s holds do, one of:
//        { on: { gravity, speed, dashes, stamina, invincible } }   the effects from now on ({}: none)
//        { move: blocks, to: [players' numbers] }                  a move (js/moves.js); without to: everyone
//        { launch: a player's number, 0 = everyone }, { text }     from 2.1, before there were moves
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

  // ---------- what belongs to the game I'm in ----------
  // G.Net calls these. left(): I left the game, or am on my way into another one. Everything here is about that
  // game and its players' numbers, and in the next one the same numbers are other people.
  function left() {
    effects.clear(); todo = []; timed = [];
    ask = noPass(); self = {};
    close(GONE);
  }
  // linked(): the connection is back. The same game, but everybody's number may be new: what an admin did to me ends
  // (as when I leave), and the effects wait until that admin says them again, which comes at once (greet).
  function linked() {
    todo = []; timed = []; self = {};
    for (const e of effects.values()) { e.old = true; e.seen = now(); }
  }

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
  const effects = new Map();              // the admin's number -> { on, n, seen, old: said before the connection broke }
  let todo = [];                          // pending blocks: { from: admin, n: order number, name, at, b }
  let timed = [];                         // ...and those that last: { from, n, b, ends }
  const LATE = 1.5;                       // seconds a block can wait for its moment (a wipe, a countdown, a menu)
  let big = null;                         // { lines, t: until when }
  // d: a real order from player p (me: an object of our own). True if it was about the effects.
  function obey(d, p, name) {
    const o = d.do || {};
    if (o.on && typeof o.on === 'object') {
      // Verification can finish out of order. An older reset still cancels earlier moves,
      // even when a newer speed or gravity setting has already been applied.
      const is = describe(o.on);
      let some = false;
      if (!is && d.n > (p.offN || 0)) {
        p.offN = d.n;
        some = drop(d.id, d.n);
      }
      if (d.n <= (p.onN || 0)) return false;
      p.onN = d.n; p.on = o.on; p.onAt = d.at;
      const before = effects.get(d.id), was = before ? describe(before.on) : '';
      if (is) effects.set(d.id, { on: o.on, n: d.n, seen: now() }); else effects.delete(d.id);
      if (is !== was || some) N().say(is ? name + ': ' + is : name + ' turned the effects off', K.accent2);
      return true;
    }
    // (papers are checked side by side: a move from before "all off" can come out after it)
    if (d.n <= (p.onceN || 0) || (d.n < (p.offN || 0) && typeof o.text !== 'string')) return false;
    p.onceN = d.n;
    if (Array.isArray(o.move)) {
      const blocks = G.Moves.clean(o.move), to = Array.isArray(o.to) ? o.to : null, me = !to || to.includes(N().id), t = now();
      if (me) for (const b of blocks) todo.push({ from: d.id, n: d.n, name, at: t + b.after, b });
      if (todo.length > 40) todo.splice(0, todo.length - 40);
      const what = G.Moves.words(blocks), p1 = (id) => { const q = N().player(id); return id === N().id ? 'you' : q ? q.name : 'someone'; };
      if (what) N().say(name + ': ' + what + ' (' + (!to ? 'everyone' : to.length > 3 ? (me ? 'you and ' + (to.length - 1) + ' more' : to.length + ' players') : to.map(p1).join(', ')) + ')', K.accent2);
    } else if (Number.isInteger(o.launch)) {
      if (o.launch === 0 || o.launch === N().id) todo.push({ from: d.id, n: d.n, name, at: now(), b: { k: 'push', random: true } });
      const q = N().player(o.launch);
      N().say(name + ' launched ' + (o.launch === 0 ? 'everyone' : o.launch === N().id ? 'you' : q ? q.name : 'someone'), K.accent2);
    } else if (typeof o.text === 'string') bigText(o.text, name);
    return false;
  }
  function describe(on, one) {               // (one: for one player, not for the whole game)
    const out = [];
    if (on.gravity > 0 && on.gravity !== 1) out.push(on.gravity < 0.4 ? 'very low gravity' : on.gravity < 1 ? 'low gravity' : 'high gravity');
    if (on.speed > 0 && on.speed !== 1) out.push('speed ' + Math.round(on.speed * 100) + '%');
    if (on.dashes) out.push('infinite dashes');
    if (on.stamina) out.push('infinite stamina');
    if (on.invincible) out.push(one ? 'invincible' : 'nobody dies');
    return out.join(', ');
  }
  // The effects on me right now (null: none). Several admins: the last word counts.
  function current() {
    if (!effects.size || !N().connected) return null;
    let best = null;
    for (const [id, e] of effects) {
      const gone = e.old ? now() - e.seen > SILENT : id !== N().id && (!N().player(id) || now() - e.seen > SILENT || N().isMuted({ id }));
      if (gone) { effects.delete(id); if (!effects.size) N().say('the effects are over', K.textDim); }
      else if (!e.old && (!best || e.n > best.n)) best = e;
    }
    return best && best.on;
  }
  // Is this admin still here, and not muted? What they did to me ends with them.
  const holds = (id) => id === N().id || (!!N().player(id) && !N().isMuted({ id }));
  function drop(id, cutoff) {
    const n = todo.length + timed.length;
    const keep = q => q.from !== id || q.n > cutoff;
    todo = todo.filter(keep); timed = timed.filter(keep);
    return n > todo.length + timed.length;
  }
  // On every tick in a game, whatever is on the screen: the blocks that need no level.
  function run() {
    if (!todo.length && !timed.length) return;
    const t = now(), wait = [];
    timed = timed.filter(q => q.ends > t && holds(q.from));
    for (const q of todo) {
      if (!holds(q.from)) continue;
      if (q.at > t) { wait.push(q); continue; }
      const { b } = q;
      if (b.secs) timed.push({ from: q.from, n: q.n, b, ends: q.at + b.secs });
      else if (b.k === 'text') bigText(b.text, q.name);
      else if (b.k === 'kick') { if (q.from !== N().id) { todo = []; timed = []; N().sentOut('admin'); return; } }
      else if (t - q.at < LATE) wait.push(q);       // (the rest happens in the level: once())
    }
    todo = wait;
  }
  // One block, to my own player, now.
  function once(q, S) {
    const { b } = q, p = S.player, dead = p.state === 'dead';
    if (b.k === 'shake') { S.world.shake(b.amt, b.len); return; }
    if (dead) return;
    // (the run is marked when something really happens, and before it does: a death looks at the mark)
    if (b.k === 'push') { mark(S); if (b.random) p.launched(S.world); else p.launched(S.world, b.deg, b.force); }
    else if (b.k === 'die') { mark(S); G.Play.giveUp(); }
    else if (b.k === 'bring') {
      const who = N().player(q.from), x = Math.round(b.x), y = Math.round(b.y);
      if (!who || who.lv !== S.netKey || who.r !== S.roomIndex || x + p.w > S.room.pw || y + p.h > S.room.ph || G.Physics.solidRect(S.room, x, y, p.w, p.h)) return;
      mark(S);
      p.x = x; p.y = y; p.state = 'normal'; p.dashTimer = 0; p.slide = false;
      p.vx = p.vy = p.remX = p.remY = 0;
      p.savePrev();
      S.world.warp();                             // (the camera hurries after you)
    }
  }
  const lasting = (k) => timed.some(q => q.b.k === k && q.ends > now());
  // Do I hang in the air right now? (js/game.js: then my player gets no step.)
  const frozen = () => timed.length > 0 && lasting('freeze');
  // The keys as my player gets them: left and right swapped while an admin has me reversed.
  const swapped = { held: {}, hit: {}, rep: {}, events: [] };
  function keys(inp) {
    if (!timed.length || !lasting('reverse')) return inp;
    for (const what of ['held', 'hit', 'rep']) {
      Object.assign(swapped[what], inp[what]);
      swapped[what].left = inp[what].right; swapped[what].right = inp[what].left;
    }
    return swapped;
  }
  // G.Play asks on every step: base with the effects laid over it (js/game.js). Marks the run.
  const mix = {};
  function rules(base, S) {
    if (S.fromEditor || !N().connected) { todo = []; timed = []; return base; }
    if (todo.length && !(S.hold > 0) && !S.done) {
      const t = now(), go = todo.filter(q => q.at <= t && !q.b.secs && q.b.k !== 'text' && q.b.k !== 'kick' && holds(q.from));
      if (go.length) { todo = todo.filter(q => !go.includes(q)); for (const q of go) if (S.live) once(q, S); }
    }
    // (rules that change nothing are none; and nothing has happened yet while the run waits for its countdown)
    const on = current(), here = timed.filter(q => q.ends > now() && holds(q.from) && (q.b.k !== 'rules' || describe(q.b, true)));
    if ((on || here.length) && !(S.hold > 0)) mark(S);
    if (!on && !here.some(q => q.b.k === 'rules')) return base;
    Object.assign(mix, base);
    mix.gravity = 1;
    if (on) lay(on, base);
    for (const q of here) if (q.b.k === 'rules') lay(q.b, base);   // (one player's own over everybody's)
    return mix;
  }
  function lay(on, base) {
    if (on.speed > 0 && on.speed !== 1) mix.speed = G.clamp(base.speed * on.speed, 0.3, 1.6);
    if (on.gravity > 0 && on.gravity !== 1) mix.gravity = G.clamp(on.gravity, 0.2, 2);
    if (on.dashes) mix.airDashes = 0;
    if (on.stamina) mix.infStamina = true;
    if (on.invincible) mix.invincible = true;
  }
  function mark(S) { S.run.assisted = S.run.chaos = true; }

  // ---------- big letters ----------
  function bigText(text, from) {
    const t = G.toAscii(text).slice(0, 60).trim();
    if (!t) return;
    big = { lines: G.UI.wrap(t, Math.floor(CFG.VIEW_COLS / 2) - 2).slice(0, 4), t: now() + TEXT_FOR, session: N().session };
    N().say((from ? from + ': ' : '') + t, K.accent2, 10);
  }
  // over whatever is on the screen (js/game.js); every letter twice as big
  // what an admin has on me, with the time left: under the top line of a level
  function drawTimed() {
    const sc = G.Game.scene, S = G.Play.state;
    if (!timed.length || sc !== 'play' || S.fromEditor) return;
    const t = now(), out = [];
    for (const q of timed) {
      const left = q.ends - t, what = q.b.k === 'freeze' ? 'frozen' : q.b.k === 'reverse' ? 'left is right' : describe(q.b, true);
      if (left > 0 && what) out.push(what + ' ' + (left >= 60 ? Math.floor(left / 60) + ':' + String(Math.floor(left % 60)).padStart(2, '0') : Math.ceil(left)));
    }
    if (!out.length) return;
    const text = out.join('   ').slice(0, CFG.VIEW_COLS - 4), w = text.length + 2, col = Math.floor((CFG.VIEW_COLS - w) / 2);
    G.Render.fillCells(col, CFG.VIEW_TOP, w, 1, G.bgA(0.85));
    G.Render.text(col + 1, CFG.VIEW_TOP, text, K.accent2);
  }
  function draw() {
    drawTimed();
    if (!big) return;
    const left = big.t - now();
    if (left <= 0 || (N().connected && big.session !== N().session)) { big = null; return; }   // (words with a kick stay; the next game is another one)
    const R = G.Render, a = Math.min(1, left / 0.5, (TEXT_FOR - left) / 0.15), top = CFG.VIEW_TOP + 5, n = big.lines.length;
    R.fillCells(0, top - 1, CFG.VIEW_COLS, n * 2 + 2, G.bgA(0.85 * a));
    big.lines.forEach((l, i) => {
      const x = (CFG.VIEW_COLS - l.length * 2) / 2;
      for (let j = 0; j < l.length; j++) {     // (glyphPx scales around the letter's bottom middle)
        R.glyphPx(l[j], K.accent2, (x + j * 2 + 0.5) * R.cw, (top + i * 2 + 1) * R.ch, a, 2, 2);
      }
    });
  }

  // ---------- mine: a pass for my special look and the hammer ----------
  const noPass = () => ({ pass: null, t: -1e9, busy: false });   // pass: { at: here(), link, s, g }
  let ask = noPass();                     // (a new one in every game: an answer that comes late finds the old one)
  const passFor = (at) => (ask.pass && same(ask.pass.at, at) && ask.pass.at.id === at.id ? ask.pass : null);
  function showPass() { ask.pass.link = N().link; N().event({ k: 'pass', s: ask.pass.s, g: ask.pass.g }); }
  function wantPass(at) {
    if (passFor(at)) { if (ask.pass.link !== N().link) showPass(); return; }   // (reconnected with the same number: nobody has it now)
    if (ask.busy || now() - ask.t < RETRY || !(G.Cosmetics.special() || C().has('admin'))) return;   // (an admin's hammer needs it too)
    const a = ask;
    a.busy = true; a.t = now();
    C().paper('/pass', at).then((d) => {
      a.busy = false;
      if (a !== ask) return;                 // (another game by now)
      const h = here();
      if (!d || !h || !same(h, at) || h.id !== at.id) { a.t = -1e9; return; }   // (another number by now: ask again)
      a.pass = { at, s: d.s, g: d.g };
      showPass();
    }, () => { a.busy = false; });
  }

  // ---------- mine: orders, and which game they are for ----------
  // Signing takes a moment (or fifteen seconds), and I may be somewhere else by then. So an order gets a ticket when
  // it is asked for: this game, this connection, and the very players (not just their numbers). still() looks at it
  // again before the order is signed, and again before it is sent. A Stale one is thrown away, and I am told.
  class Stale extends Error {}            // its message is a line for me (54 letters at most)
  const GONE = 'Not done: that was for a game you left.';
  function ticket(to) {
    const at = here();
    if (!at) throw new Stale('Not done: you are in no game.');
    return { at, session: N().session, link: N().link, to: to ? to.map(id => ({ id, p: N().player(id), me: id === N().id })) : null };
  }
  // -> the numbers of those who are still here (null: everyone); throws a Stale
  function still(t) {
    const h = here();
    if (!h && N().session === t.session) throw new Stale('Not done: the connection was lost.');
    if (!h || N().session !== t.session || !same(h, t.at)) throw new Stale(GONE);
    if (N().link !== t.link || h.id !== t.at.id) throw new Stale('Not done: the connection was lost meanwhile.');
    if (!t.to) return null;
    const to = t.to.filter(q => q.me || (q.p && N().player(q.id) === q.p));
    if (!to.length) throw new Stale('Not done: ' + (t.to.length === 1 && t.to[0].p ? t.to[0].p.name : 'they') + ' left.');
    return to.map(q => q.id);
  }
  let self = {};                          // (obey() keeps the last order's number here)
  // The orders for this game, signed one after the other: they are numbered, and one that overtakes another would make
  // players skip it. jobs: { what, t: its ticket, yes, no }; the first one is being signed (busy). A new line in every game.
  const MANY = 4;                         // keys pressed faster than the server signs: more than this aren't taken
  const noLine = () => ({ jobs: [], busy: false, again: 0 });
  let line = noLine();
  // -> a promise; fails with a Stale or with G.Cloud's error
  function order(what) {
    return new Promise((yes, no) => {
      const t = ticket(what.to);
      if (stuck()) throw stuck();
      if (line.jobs.length >= MANY) throw new Stale('Not done: too many at once.');
      line.jobs.push({ what, t, yes, no });
      next();
    });
  }
  // "All off" is a job of its own (off: its promise). What was ordered before it ends with it; what comes later, a new
  // setting or a new freeze, waits behind it and can't take its place. When it doesn't get through, it stays the first
  // and is tried again, up to its time (until); what waited behind it is refused then, and so is what comes meanwhile
  // (stuck: why): it may not overtake it, nor happen much later.
  const TRY = 60, FINAL = ['login', 'grants', 'nokey', 'what'];   // seconds; what G.Cloud says when trying again is no use
  const stuck = () => (line.jobs.length ? line.jobs[0].failed : null);
  // -> a promise of a line for me, when the others have heard it; it always ends, and fails as order() does
  function off() {
    const m = mine, last = line.jobs[line.jobs.length - 1];
    m.want = {};
    if (last && last.off) return last.off;                // (nothing was ordered since: it is the same one)
    const j = { what: { on: {} }, until: now() + TRY };
    j.off = new Promise((yes, no) => { ticket(); j.yes = yes; j.no = no; line.jobs.push(j); })
      .then((d) => { heard(m, '{}', d); return 'All off.'; });
    next();
    return j.off;
  }
  // the first job, if it's time for it
  function next() {
    const l = line, j = l.jobs[0];
    if (!j || l.busy || now() < l.again) return;
    l.busy = true; j.failed = null;
    send(l, j).then((d) => { l.jobs.shift(); j.yes(d); }, (e) => {
      if (l !== line) return;                             // (close() has told them)
      if (!j.off || FINAL.includes(e.why) || now() >= j.until) { l.jobs.shift(); j.no(e); return; }
      const cut = e instanceof Stale;                     // (the connection: closing, or back already)
      j.failed = e; l.again = now() + (cut ? 1 : 3);
      if (!cut) mine.failT = now();
      for (const q of l.jobs.splice(1)) {
        if (!q.off) { q.no(e); continue; }
        const { yes, no } = j;                            // (a later "all off": this one is now both)
        j.yes = (d) => { yes(d); q.yes(d); }; j.no = (x) => { no(x); q.no(x); }; j.until = q.until;
      }
    }).then(() => { l.busy = false; if (l === line) next(); });
  }
  async function send(l, { what, t }) {
    t = t || ticket();                                    // ("all off" is for whoever is here when it goes out)
    const to = still(t), d = await C().paper('/order', Object.assign({ do: to ? Object.assign({}, what, { to }) : what }, t.at));
    still(t);
    if (l !== line) throw new Stale(GONE);
    if (N().event({ k: 'order', s: d.s, g: d.g }) === false) throw new Stale('Not done: the connection was lost.');
    obey(JSON.parse(d.s), self, 'you');
    return { at: t.at, link: t.link, s: d.s, g: d.g };
  }
  // My part in this game is over: whoever still waits for an order hears why.
  function close(why) {
    const l = line;
    mine = nothing(); line = noLine();
    for (const j of l.jobs) j.no(new Stale(why));
  }

  // ---------- mine: an admin's effects ----------
  // want: what the panel has on. told: what the others have heard (JSON), with paper, when and over which connection.
  // A new one in every game: nothing is on there.
  const nothing = () => ({ want: {}, told: '{}', paper: null, link: 0, t: 0, sending: false, failT: -1e9 });
  let mine = nothing();
  const idle = () => !Object.keys(mine.want).length;
  // what the panel sets: { gravity: 0.5, ... }; a value that is off or normal is left out
  function set(name, v) {
    mine.want = Object.assign({}, mine.want);
    if (v === false || v === 1) delete mine.want[name]; else mine.want[name] = v;
  }
  function heard(m, text, d) { m.told = text; m.paper = d; m.link = d.link; m.t = now(); }
  function tellEffects() {
    const m = mine, t = now(), text = JSON.stringify(m.want), moved = !!m.paper && m.link !== N().link;   // (reconnected: say it again)
    const due = text !== m.told ? !(idle() && line.jobs.some(j => j.off)) : moved && !idle();   // ("all off" on its way says it already)
    if (due && !m.sending && !stuck() && line.jobs.length < MANY && t - m.failT > 3) {
      m.sending = true;
      order({ on: m.want }).then((d) => { m.sending = false; heard(m, text, d); },
        (e) => { m.sending = false; if (!(e instanceof Stale)) m.failT = now(); });   // (Stale: the next tick knows better)
    } else if (telling() && t - m.t > REPEAT) repeat();
  }
  // (what I have turned off isn't said again, even while the cloud server is away: then it ends by itself, see SILENT)
  const telling = () => !!mine.paper && mine.told !== '{}' && !idle() && mine.link === N().link;
  function repeat() {
    mine.t = now();
    N().event({ k: 'order', s: mine.paper.s, g: mine.paper.g });
  }

  // G.Net calls these: on every tick in a game, and when somebody joined
  function tick() {
    const at = here();
    if (!at) { todo = []; timed = []; effects.clear(); return; }
    run();
    if (!here()) return;                  // (kicked)
    if (!C()) return;
    if (C().has('tester') || C().has('admin')) wantPass(at);
    if (C().has('admin')) { next(); tellEffects(); }
    else if (mine.paper || !idle() || line.jobs.length) { close('Not done: your login has ended.'); effects.delete(at.id); }
  }
  function greet() {
    const at = here();
    if (!at) return;
    if (passFor(at)) showPass();
    if (telling()) repeat();
  }
  // may somebody with these grants wear this item? (An admin may wear what testers do.)
  const allowed = (grant, grants) => !!grants && (grants.includes(grant) || (grant === 'tester' && grants.includes('admin')));

  return {
    onEvent, tick, greet, left, linked, rules, keys, frozen, draw, bigText, set, off, order, ticket, still, Stale, allowed, check, current, describe,
    get want() { return mine.want; },
    get timed() { return timed.map(q => q.b); },
    get failing() { return now() - mine.failT < 3; },
  };
})();
