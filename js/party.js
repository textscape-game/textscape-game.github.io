'use strict';
// Multiplayer extras: emotes (keys 1-6), invitations and races (the party games themselves: js/games.js). Nothing here is known to the server: it all goes
// through G.Net.event, which reaches everyone else in the game. A message can be lost, come late or
// twice, or be made up by a changed copy of the game, so each one is checked, and a second one like
// it changes nothing.
//
// A race: someone in a level invites everyone (pause > Invite to a game), whoever says yes is in, up to
// 16 players. In a level the first one through wins, in a tower the highest. Message by message ({ k: 'race', a, race: its id, ... }):
//   inv { lv, ln }     an invitation: a level of the game (b: x: u:), a tower (t:<seed>) or a level
//                      somebody made (h:<hash>; ln: its name). Whoever joins and doesn't have that one
//                      gets it from the inviter first (G.Net.askFor), and only then says yes. Or a
//                      party game (g:<kind>:<arena>): the same up to go, then js/games.js takes over
//   yes, no            the answers (no after yes: stepped out again); everyone counts who is in
//   off                called off before the start
//   go { with: [ids] } from whoever invited: these players start now
//   at { v }           a racer is in room v / has climbed v cells (sent again now and then)
//   end { v, time, assisted }   finished, or the tower is over; out { v }: gave up
// No clocks are compared: everyone's own time since the start counts (pauses too), so lag gives nobody
// an advantage. The winner is settled a moment after the first finish, for finishes still on their way.
G.Party = (function () {
  const CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS, COLS = CFG.VIEW_COLS;
  const EMOTES = [[':)', 'good'], [':(', 'playerNoDash'], ['<3', 'error'], ['gg', 'warn'], ['?!', 'text'], ['zzz', 'textDim']];
  const EMOTE_TIME = 2, EMOTE_IN = 1;
  const EMOTE_OUT = 1.2;       // a bit slower than what is accepted, so uneven delays drop nothing
  const ASK = 20;              // seconds an invitation stays open
  const GRACE = 1.5;           // whoever invited waits this much longer, for answers on their way
  const NO_START = 15;         // joined, and the start never came
  const SETTLE = 1.5;          // after the first finish, before its winner is final
  const LAST = 300;            // seconds the others get after the first finish
  const AGAIN = 5;             // our own place in the race is sent again this often (messages get lost)
  const MAX_RACERS = 16, MAX_TIME = 36000, MAX_CELLS = 100000;
  const N = () => G.Net;
  const S = () => G.Play.state;
  const R = () => G.Render;

  let clock = 0, real = null;
  let own = null;              // my invitation: { id, lv, info, yes: Set, no: Set, until, now }
  let lastOwn = -99;
  let asks = [];               // invitations to me: { id, from, name, color, lv, info, until, cant }
  let joined = null;           // the one I said yes to, until it starts
  let toStart = null;          // the race that starts on the next step
  let race = null;             // the race I'm in, until it's over (its results stay in the screen)
  let results = null;          // a tower race that just ended: its results are shown on the next step
  let starting = false;        // the run that begins right now is the race's
  const open = new Map();      // every invitation still out: id -> { from, until, yes: Set } (one race at a time)
  const lastAsk = new Map();   // player -> when their last invitation came
  const emotes = new Map();    // player (0: me) -> { n, at }
  let hinted = false, onFor = 0;

  // ---------- records ----------
  const FIELDS = ['races', 'wins', 'emotes'];
  function clean(raw) {
    const r = raw && typeof raw === 'object' ? raw : {}, out = {};
    for (const f of FIELDS) out[f] = Number.isInteger(r[f]) && r[f] > 0 && r[f] <= 1e6 ? r[f] : 0;
    return out;
  }
  const summary = () => clean(G.Store.get('party', {}));
  function add(what) {
    const r = summary();
    for (const f of what) r[f] = Math.min(r[f] + 1, 1e6);
    G.Store.set('party', clean(r));
    G.Cosmetics.check();
  }
  G.SaveFile.addRecords('party', {
    all: summary,
    merge(raw) {
      const a = summary(), b = clean(raw);
      if (!FIELDS.some(f => b[f] > a[f])) return false;
      for (const f of FIELDS) a[f] = Math.max(a[f], b[f]);
      G.Store.set('party', a);
      return true;
    },
    reset() { G.Store.set('party', clean()); },
  });

  // ---------- emotes ----------
  function emoteKey(code) {
    const m = /^(?:Digit|Numpad)([1-6])$/.exec(code);
    return m && !G.Binds.usesOf(code).length ? +m[1] : 0;   // (a key the game itself uses stays that)
  }
  function showEmote(id, n) { emotes.set(id, { n, at: clock }); }
  function sendEmote(n) {
    const e = emotes.get(0);
    if (e && clock - e.at < EMOTE_OUT) return;
    showEmote(0, n);
    N().event({ k: 'emote', n });
    add(['emotes']);
  }
  function drawEmote(id, x, y, alpha) {
    const e = emotes.get(id), t = e ? clock - e.at : EMOTE_TIME;
    if (t >= EMOTE_TIME) return;
    const [text, color] = EMOTES[e.n - 1];
    if (G.Games && G.Games.marked(id)) y -= C * 1.1;   // (above the mark of whoever is it)
    const a = Math.min(1, t / 0.12, (EMOTE_TIME - t) / 0.6) * (alpha == null ? 1 : alpha);
    if (a > 0) R().label(x, y - C - 5 * t / EMOTE_TIME, [[text, K[color]]], a, 0.85);
  }
  function drawOwnEmote(s, a) {
    const p = s.player;
    if (!emotes.has(0) || !p || p.state === 'dead') return;
    let y = p.drawY(a) - 1.5 - G.Cosmetics.top(G.Cosmetics.equipped('look'));
    if (G.Settings.counter && G.Settings.counterAt === 'above' && p.countT > 0) y -= C;
    drawEmote(0, p.drawX(a) + p.w / 2, y, 1);
  }

  // ---------- what a race is on ----------
  // -> { tower, seed, level, game: a party game's kind, arena, key: what it's played under, name, locked, cant: why I can't join,
  //   need: it has to be sent first } or null (not something to race on)
  function about(lv, ln) {
    if (typeof lv !== 'string') return null;
    if (/^g:/.test(lv)) return G.Games ? G.Games.about(lv) : null;
    if (/^h:[a-z0-9]{2,20}$/.test(lv)) {
      const have = N().customLevel(lv);
      return Object.assign({ name: madeName(ln), cant: '', need: !have }, have);
    }
    if (/^t:[a-z0-9-]{1,20}$/.test(lv)) {
      return { tower: true, seed: lv.slice(2), name: 'a tower', cant: G.Climb && G.Climb.start ? '' : 'this version has no towers' };
    }
    if (!/^[bxu]:[A-Za-z0-9_-]{1,40}$/.test(lv)) return null;
    const level = G.Levels.byKey(lv);
    if (!level) return { name: 'another level', cant: "this version of the game doesn't have it" };
    if (G.Levels.isSecret(level) && !G.Levels.gauntletVisible()) return { name: 'a secret level', cant: "you haven't found it yet" };
    return { level, name: G.Levels.keyOf(level)[0] === 'u' ? level.name : G.Levels.title(level), locked: !G.Levels.allowed(level), cant: '' };
  }
  const madeName = (s) => G.toAscii(String(s == null ? '' : s).slice(0, 80)).trim().slice(0, 28) || 'their level';
  // what I can invite to from where I am: the level being played, or in a tower a new one (nobody knows it)
  function here() {
    const s = S();
    if (!s.live || s.fromEditor) return null;
    if (/^h:/.test(s.netKey)) return { lv: s.netKey, info: { level: s.level, key: s.key, name: madeName(s.level.name.replace(/ \(shared\)$/, '')), cant: '' } };
    const tower = /^t:/.test(s.key), lv = tower ? 't:r' + Math.floor(Math.random() * 1e9).toString(36) : s.key, info = about(lv);
    return info && !info.cant && (tower || info.level === s.level) ? { lv, info } : null;
  }

  const send = (a, id, more) => N().event(Object.assign({ k: 'race', a, race: id }, more));
  const others = () => N().players.filter(p => !N().isMuted(p));
  const racing = () => !!race && !race.over;
  const gaming = () => !!G.Games && G.Games.playing();
  function canStart() { return N().connected && others().length > 0 && !racing() && !gaming() && !own && !joined && !toStart && !open.size; }
  const canInvite = () => canStart() && S().live && !S().fromEditor;   // (the pause menu's entry)

  // ---------- inviting ----------
  function invite(at) {
    if (!canStart()) return "that doesn't work right now";
    if (clock - lastOwn < 4) return 'one moment...';
    const { lv, info } = at;
    const id = Array.from({ length: 8 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
    own = { id, lv, info, yes: new Set(), no: new Set(), until: clock + ASK + GRACE, now: false };
    lastOwn = clock;
    send('inv', id, /^h:/.test(lv) ? { lv, ln: info.name } : { lv });
    return '';
  }
  function callOff() {
    if (!own) return;
    send('off', own.id);
    own = null;
  }
  function checkOwn() {
    const list = others();
    for (const id of own.yes) if (!list.some(p => p.id === id)) own.yes.delete(id);
    if (!N().inGame || !list.length) { own = null; raceMsg('nobody else is here'); return; }
    const all = list.every(p => own.yes.has(p.id) || own.no.has(p.id));
    if (!all && clock < own.until && !(own.now && own.yes.size)) return;
    const o = own;
    if (!o.yes.size) { callOff(); raceMsg('nobody joined this time'); return; }
    own = null;
    const ids = [N().id].concat([...o.yes]).slice(0, MAX_RACERS);
    send('go', o.id, { with: ids });
    begin(o.id, o.lv, o.info, ids, N().id);
  }

  // ---------- being invited ----------
  function onInvite(m, p) {
    if (open.has(m.race) || clock - (lastAsk.has(p.id) ? lastAsk.get(p.id) : -99) < 3) return;
    const info = about(m.lv, m.ln);
    if (!info) return;
    lastAsk.set(p.id, clock);
    dropFrom(p.id);          // (one from each player)
    open.set(m.race, { from: p.id, until: clock + ASK + GRACE, yes: new Set() });
    if (own) {
      // both at the same moment: the one with the lower number stays, the same choice on both sides
      if (p.id > N().id) { open.delete(m.race); return; }
      if (own.yes.size) { send('no', m.race); return; }
      callOff();
      raceMsg(p.name + ' was a moment faster');
    }
    const busy = joined || toStart || gaming() || (racing() && race.me.state === 'run');
    if (busy || info.cant) send('no', m.race);
    if (busy) return;
    asks.push({ id: m.race, from: p.id, name: p.name, color: p.color, lv: m.lv, info, until: clock + (info.cant ? 6 : ASK) });
  }
  function dropFrom(id) {
    for (const [k, o] of open) if (o.from === id) open.delete(k);
    asks = asks.filter(q => q.from !== id);
  }
  function answer(yes) {
    if (joined) {
      if (yes) return;
      send('no', joined.id);
      joined = null;
      return;
    }
    const q = asks[0];
    if (!q || (yes && (q.info.cant || q.getting))) return;
    if (yes && q.info.need) { getLevel(q); return; }
    asks.shift();
    if (!q.info.cant) send(yes ? 'yes' : 'no', q.id);
    if (!yes) return;
    joined = q;
    q.until = clock + ASK + NO_START;
    for (const o of asks) if (!o.info.cant) send('no', o.id);
    asks = [];
  }
  // a level somebody made that isn't here: it is sent first, then I'm in
  function getLevel(q) {
    const p = others().find(o => o.id === q.from);
    if (!p) return;
    q.getting = true;
    N().askFor(p, q.lv, (got) => {
      q.getting = false;
      if (asks[0] !== q) return;     // (said no meanwhile, or it's over)
      if (got) { Object.assign(q.info, got, { need: false }); answer(true); return; }
      q.info.cant = 'the level did not arrive';
      q.until = Math.min(q.until, clock + 6);
      send('no', q.id);
    });
  }
  // Y and N as this keyboard prints them (on a Slovene one, Y is where Z is on an American one).
  // If the game itself uses one of them, 8 and 9 take their place.
  function answerKeys() {
    const at = (l) => ['Key' + l, 'KeyZ', 'KeyY'].find(c => G.Input.keyName(c) === l) || 'Key' + l;
    const y = at('Y'), n = at('N');
    return G.Binds.usesOf(y).length || G.Binds.usesOf(n).length ? ['Digit8', 'Digit9', '8', '9'] : [y, n, 'Y', 'N'];
  }

  const word = (q) => (q.info.game ? 'game' : 'race');
  function onRace(m, p) {
    if (typeof m.race !== 'string' || !/^[a-z0-9]{4,12}$/.test(m.race)) return;
    const id = m.race, a = m.a;
    if (a === 'inv') return onInvite(m, p);
    if (a === 'yes' || a === 'no') {
      const o = open.get(id);
      if (o && o.from !== p.id) { if (a === 'yes') o.yes.add(p.id); else o.yes.delete(p.id); }
      if (!own || own.id !== id) return;
      own.yes.delete(p.id); own.no.delete(p.id);
      if (a === 'no') own.no.add(p.id);
      else if (own.yes.size < MAX_RACERS - 1) own.yes.add(p.id);
      return;
    }
    if (a === 'off' || a === 'go') {
      const o = open.get(id);
      if (!o || o.from !== p.id) return;
      if (a === 'go' && !Array.isArray(m.with)) return;
      open.delete(id);
      asks = asks.filter(q => q.id !== id);
      if (!joined || joined.id !== id) return;
      const j = joined;
      joined = null;
      if (a === 'off') { N().say('the ' + word(j) + ' was called off', K.textDim); return; }
      const here = N().players, ids = [...new Set(m.with.slice(0, MAX_RACERS))].filter(i => i === N().id || here.some(q => q.id === i));
      if (!ids.includes(N().id)) { N().say('the ' + word(j) + ' started without you', K.warn); return; }
      if (!ids.includes(p.id)) ids.unshift(p.id);
      toStart = { id, lv: j.lv, info: j.info, ids: ids.slice(0, MAX_RACERS), from: p.id };
      return;
    }
    if (!race || race.over || race.id !== id) return;
    const q = race.racers.get(p.id);
    if (!q || q === race.me || q.state !== 'run') return;     // (the first ending counts)
    const max = race.info.tower ? MAX_CELLS : race.info.level.rooms.length - 1;
    const v = Number.isInteger(m.v) && m.v >= 0 && m.v <= max ? m.v : null;
    if (a === 'at' && v != null) q.v = Math.max(q.v, v);
    else if (a === 'out') q.state = 'out';
    else if (a === 'end') {
      if (typeof m.time !== 'number' || !(m.time > 0 && m.time <= MAX_TIME) || (race.info.tower && v == null)) return;
      if (race.info.tower) q.v = v;
      Object.assign(q, { state: 'end', time: m.time, assisted: !!m.assisted });
    }
  }
  function onEvent(m, p) {
    if (!m || typeof m !== 'object' || !p) return;
    if (m.k === 'race') onRace(m, p);
    else if (m.k === 'game') { if (G.Games) G.Games.onEvent(m, p); }
    else if (m.k === 'emote' && Number.isInteger(m.n) && m.n >= 1 && m.n <= EMOTES.length) {
      const e = emotes.get(p.id);
      if (!e || clock - e.at >= EMOTE_IN) showEmote(p.id, m.n);
    }
  }

  // ---------- the race ----------
  function begin(id, lv, info, ids, from) {
    if (info.game) {
      if (race && !race.over) giveUp();
      joined = null; asks = [];
      if (G.UI.modalOpen) G.UI.closeModal();
      if (G.Input.capturing) G.Input.cancelCapture();
      G.Games.start({ id, kind: info.game, arena: info.arena, ids, ref: from });
      return;
    }
    const me = { id: N().id, name: N().conf().name || 'you', color: N().myColor(), state: 'run', v: 0, time: 0, assisted: false };
    const racers = new Map([[me.id, me]]);
    for (const p of others()) if (ids.includes(p.id)) racers.set(p.id, { id: p.id, name: p.name, color: p.color, state: 'run', v: 0, time: 0, assisted: false });
    if (racers.size < 2) { N().say('nobody is left to race with', K.textDim); return; }
    race = { id, lv, info, racers, me, run: null, extra: 0, sent: clock, sentV: 0, first: null, firstAt: null, over: false, winner: null };
    joined = null; asks = [];
    if (G.UI.modalOpen) G.UI.closeModal();
    if (G.Input.capturing) G.Input.cancelCapture();
    starting = true;
    try {
      if (info.tower) G.Climb.start({ kind: 'race', seed: info.seed, hold: 3, onOver: towerOver(race) });
      else G.Game.setScene('play', { level: info.level, key: info.key || lv, netKey: lv, startRoom: 0, mode: levelMode(info) });
    } finally { starting = false; }
    if (!race.run) giveUp();
  }
  const levelMode = (info) => ({
    race: true, noProgress: info.locked, after: 'raceend', leaveLabel: 'Give up the race',
    start(s) { s.hold = 3; },
    leave(s) { G.Game.setScene('select', { mode: 'play', at: s.key }); },   // (the plugin's stop told the others)
  });
  const towerOver = (r) => (res) => {
    if (r === race && r.me.state === 'run') {
      r.me.v = G.clamp(Math.floor(+(res && res.cells) || 0), 0, MAX_CELLS);
      finish(+(res && res.time) || 0, G.Play.ownAssist(r.run));
    }
    results = r;   // (on the next step: this may come from the middle of a scene change)
  };
  function showResults() {
    const r = results;
    results = null;
    if (G.Game.scene !== 'play' || S().run !== r.run) return;   // (you went somewhere else)
    G.Play.quit();
    G.Game.setScene('raceend', { race: r });
  }
  function finish(time, assisted) {
    const me = race.me;
    Object.assign(me, { state: 'end', time: G.clamp(time + race.extra, 0.001, MAX_TIME), assisted: !!assisted });
    tell();
    if (!me.assisted) add(['races']);
  }
  function tell() {
    const me = race.me;
    race.sent = clock; race.sentV = me.v;
    send(me.state === 'end' ? 'end' : 'at', race.id, me.state === 'end' ? { v: me.v, time: me.time, assisted: me.assisted } : { v: me.v });
  }
  function giveUp() {
    if (!race) return;
    if (!race.over && race.me.state === 'run') send('out', race.id, { v: race.me.v });
    race.me.state = 'out';
    race = null;
  }
  const mine = (s) => !!race && race.run === s.run && race.me.state === 'run' && !race.over;

  // sorted: the winner, finished runs (with assists after the others), who is still running, who is out
  function order(r) {
    const tower = r.info.tower, rank = (q) => (q === r.winner ? -1 : q.state === 'end' ? (q.assisted ? 1 : 0) : q.state === 'run' ? 2 : 3);
    return [...r.racers.values()].sort((a, b) => rank(a) - rank(b)
      || (tower || a.state !== 'end' ? b.v - a.v : 0) || a.time - b.time || a.id - b.id);
  }
  function won(q) {
    race.winner = q;
    if (q === race.me) add(['wins']);
    if (G.Game.scene !== 'raceend') N().say((q === race.me ? 'you' : q.name) + ' won the race!', K.good, 8);
  }
  // missed: seconds this page stood still (a hidden tab)
  function checkRace(dt, missed) {
    const s = S(), me = race.me, list = [...race.racers.values()];
    // neither a pause nor a hidden tab stops the race's clock
    if (me.state === 'run') race.extra += missed + (G.Game.scene !== 'play' ? dt : 0);
    if (N().status === 'on' || !N().inGame) {   // (while reconnecting nobody is known)
      const now = N().inGame ? N().players : [];
      for (const q of list) if (q !== me && q.state === 'run' && !now.some(p => p.id === q.id)) q.state = 'out';
    }
    if (race.first == null && list.some(q => q.state === 'end')) race.first = clock;
    if (race.first != null && clock - race.first > LAST) for (const q of list) if (q.state === 'run') q.state = 'out';
    const running = list.some(q => q.state === 'run');
    if (!race.winner && !race.info.tower) {      // (a run with assists can't win)
      const top = list.filter(q => q.state === 'end' && !q.assisted).sort((a, b) => a.time - b.time || a.id - b.id)[0];
      if (top && race.firstAt == null) race.firstAt = clock;
      if (top && (!running || clock - race.firstAt >= SETTLE)) won(top);
    }
    if (running) {
      const wait = me.state === 'run' && me.v !== race.sentV ? (race.info.tower ? 1 : 0) : AGAIN;
      if (clock - race.sent >= wait) tell();
      return;
    }
    race.over = true;
    const top = order(race)[0];
    if (!race.winner && race.info.tower && top.state === 'end' && !top.assisted) won(top);
    if (!race.winner && G.Game.scene !== 'raceend') N().say('the race is over', K.good, 8);
  }

  // every run passes here (js/game.js: plugins); only the race's own is looked at
  G.Play.plugins.push({
    start(s) { if (starting && race) race.run = s.run; },
    room(s, i, fresh) {
      if (mine(s) && fresh && !race.info.tower) race.me.v = Math.max(race.me.v, i);
    },
    update(s) {
      const c = s.mode && s.mode.cells;   // (js/climb.js counts them)
      if (mine(s) && race.info.tower && Number.isInteger(c) && c > race.me.v) race.me.v = Math.min(MAX_CELLS, c);
    },
    done(s, res) { if (mine(s) && !race.info.tower) finish(res.time, G.Play.ownAssist(s.run)); },
    // (leaving a tower counts as falling: js/climb.js has told the height by now)
    stop(s) { if (mine(s)) giveUp(); },
    over(s, r, a) { drawOwnEmote(s, a); },
    screen(s) { if (race && race.run === s.run) drawRace(s); },
  });

  // ---------- every step, in every scene ----------
  function update(dt) {
    // (a hidden tab doesn't step: the time it missed counts for invitations)
    const now = performance.now() / 1000, gap = real == null ? 0 : now - real, missed = gap > 1 ? gap - dt : 0;
    real = now;
    clock += dt + missed;
    if (results) showResults();
    if (!N().inGame) {
      own = null; joined = null; toStart = null; asks = []; hinted = false; onFor = 0;
      open.clear(); lastAsk.clear(); emotes.clear();
      if (race && !race.over) checkRace(dt, missed);
      if (G.Games) G.Games.update(dt, missed);
      return;
    }
    for (const [id, e] of emotes) if (id && clock - e.at > EMOTE_TIME) emotes.delete(id);
    const here = N().players, isHere = (id) => N().status !== 'on' || here.some(p => p.id === id);
    for (const [id, o] of open) if (clock > o.until || !isHere(o.from)) open.delete(id);
    asks = asks.filter(q => clock < q.until && isHere(q.from));
    if (joined && (clock > joined.until || !isHere(joined.from))) { const w = word(joined); joined = null; N().say('the ' + w + ' did not start', K.textDim); }
    keys();
    if (own) checkOwn();
    if (toStart) { const t = toStart; toStart = null; begin(t.id, t.lv, t.info, t.ids, t.from); }
    if (race && !race.over) checkRace(dt, missed);
    if (G.Games) G.Games.update(dt, missed);
    if (!hinted && G.Game.scene === 'play' && N().connected && here.length) {
      onFor += dt;
      if (onFor > 2) { hinted = true; N().say('emotes, keys 1-6:  ' + EMOTES.map(e => e[0]).join('  '), K.textDim, 8); if (canInvite()) N().say('play with them:  Esc > Invite to a game', K.textDim, 8); }
    }
  }
  function keys() {
    if (!N().connected || G.UI.modalOpen || G.UI.asking()) return;
    const inp = G.Input.state, asked = asks.length || joined;
    const [y, n] = asked ? answerKeys() : [];
    for (const ev of inp.events.slice()) {
      if (ev.repeat || ev.ctrl || ev.alt) continue;
      if (asked && (ev.code === y || ev.code === n)) {
        inp.events.splice(inp.events.indexOf(ev), 1);   // (the editor must not type it too)
        answer(ev.code === y);
        break;
      }
      const s = S(), busy = s.mode && s.mode.busy && s.mode.busy(s);   // (the mode reads the number keys itself)
      const e = G.Game.scene === 'play' && s.live && !busy ? emoteKey(ev.code) : 0;
      if (e) sendEmote(e);
    }
  }

  // ---------- drawing ----------
  // the invitation, over whatever is on the screen
  function draw() {
    const q = joined || asks[0];
    if (!q) return;
    const r = R(), [, , y, n] = answerKeys(), left = Math.max(1, Math.ceil(q.until - clock));
    const o = open.get(q.id), more = o ? o.yes.size : 0;   // (besides whoever invited and me)
    const top = q.name.slice(0, 12) + (q.info.game ? (q === joined ? "'s game: " : ' invites you to ') : q === joined ? "'s race: " : ' invites you to race: ') + q.info.name;
    const low = q === joined ? "you're in" + (more ? ' with ' + (more + 1) + ' others' : '') + ', it starts soon   ' + n + ' step out'
      : q.info.cant ? q.info.cant + '   ' + n + ' close'
        : q.getting ? 'getting the level...   ' + n + ' never mind'
        : y + ' join   ' + n + ' not now   ' + left + 's' + (more ? '   ' + (more + 1) + ' in' : '') + (q.info.locked ? '   (unlocks nothing)' : '');
    r.box(0, 1, COLS, 4, K.accent);
    r.textCenter(2, top.slice(0, 52), K.text);
    r.textCenter(3, low.slice(0, 52), q.info.cant ? K.textDim : K.accent);
  }
  function result(r, q) {
    if (q.state === 'out') return 'out';
    if (r.info.tower) return q.v + ' up' + (q.state === 'run' ? '..' : '');
    return q.state === 'end' ? G.fmtTime(q.time) : 'room ' + (q.v + 1) + '/' + r.info.level.rooms.length;
  }
  function drawRace(s) {
    const r = R(), all = order(race), list = all.slice(0, 5);
    if (!list.includes(race.me)) list[4] = race.me;
    const rows = list.map(q => [(q === race.me ? 'you' : q.name.slice(0, 10)), result(race, q) + (q.assisted ? ' (assist)' : ''), q]);
    const w = Math.max(...rows.map(q => q[0].length + q[1].length)) + 4;
    const row = CFG.VIEW_TOP + (G.Settings.counter && G.Settings.counterAt === 'tr' ? 1 : 0);
    r.fillCells(COLS - w, row, w, rows.length, G.bgA(0.88));
    rows.forEach(([name, text, q], i) => {
      r.text(COLS - w + 1, row + i, name, q.state === 'out' ? K.textDim : q.color);
      r.textRight(COLS - 1, row + i, text, q.state === 'end' ? K.good : K.textDim);
    });
    if (race.me.state !== 'run') return;
    const n = s.hold > 0 ? String(Math.ceil(s.hold)) : s.run.time < 0.6 ? 'go' : '';
    if (!n) return;
    r.setView(0, 0, 0, 0);
    r.label(CFG.VIEW_COLS * C / 2, 8 * C, [[n, K.accent]], s.hold > 0 ? 1 : 1 - s.run.time / 0.6, 4);
  }

  // ---------- the inviter's screen: what to play, then who is in ----------
  // arg: { back: 'pause', 'multi' (multiBack: that screen's own back) or 'games' (a round's results),
  //   again: the kind of game to invite to right away }
  let msg = '';
  let arenaAt = 0;             // the arena chosen in the menu: 0 random, then G.Games.arenas()
  let lastArena = '';          // (random: not the same one twice in a row)
  function raceMsg(text) { msg = text; if (G.Game.scene !== 'race') N().say(text, K.textDim); }
  function gameOffer(kind) {
    const a = G.Games.arenas()[arenaAt - 1] || G.Games.random(others().length + 1, lastArena);
    if (!a) return null;
    lastArena = a.id;
    const lv = 'g:' + kind + ':' + a.id;
    return { lv, info: about(lv) };
  }
  G.Game.register('race', {
    enter(arg) {
      this.back = arg.back || 'pause'; this.multiBack = arg.multiBack;
      const at = here();
      this.rows = at ? [{ label: 'Race this level', line: at.info.tower ? 'a new tower, one life each: the highest wins' : 'the first one through wins: ' + at.info.name, offer: () => at }] : [];
      if (at && at.info.tower) this.rows[0].label = 'Race up a tower';
      if (G.Games && G.Games.arenas().length) for (const k in G.Games.KINDS) this.rows.push({ kind: k, label: G.Games.KINDS[k].name, line: G.Games.KINDS[k].line, offer: () => gameOffer(k) });
      this.sel = 0; this.row = null; msg = '';
      if (arg.again) this.ask(this.rows.find(q => q.kind === arg.again));
    },
    // row: what to invite to (kept: Enter sends it again)
    ask(row) {
      const at = row && row.offer();
      this.row = row || null;
      msg = at ? invite(at) : "that doesn't work right now";
    },
    leave() { callOff(); },     // (at the start there is nothing left to call off)
    out() {
      callOff();
      if (this.back === 'games') G.Games.goBack();
      else if (this.back === 'multi') G.Game.setScene('multi', { back: this.multiBack });
      else G.Game.setScene(S().live && S().room ? 'pause' : 'title');
    },
    update() {
      const inp = G.Input.state, n = this.rows.length;
      if (inp.hit.back) { this.out(); return; }
      if (own) { if (inp.hit.confirm) own.now = true; return; }
      if (this.row) { if (inp.hit.confirm) this.ask(this.row); return; }
      if (!n) return;
      if (inp.rep.mUp) this.sel = (this.sel + n - 1) % n;
      if (inp.rep.mDown) this.sel = (this.sel + 1) % n;
      const arenas = this.rows[this.sel].kind ? G.Games.arenas().length + 1 : 0;
      if (arenas && (inp.rep.mLeft || inp.rep.mRight)) arenaAt = (arenaAt + (inp.rep.mRight ? 1 : arenas - 1)) % arenas;
      else if (inp.hit.confirm) { this.ask(this.rows[this.sel]); if (!own) this.row = null; }
    },
    drawMenu(r) {
      const n = others().length;
      r.titleCenter(2, 'INVITE TO A GAME');
      r.textCenter(3, n ? n + (n > 1 ? ' others are' : ' other is') + ' here' : 'nobody else is here', K.textDim);
      this.rows.forEach((q, i) => {
        const on = i === this.sel, y = 5 + i * 3;
        r.text(3, y, on ? '>' : ' ', K.accent);
        r.text(5, y, q.label, on ? K.accent : K.text);
        r.text(5, y + 1, q.line.slice(0, 50), K.textDim);
      });
      const q = this.rows[this.sel];
      if (q && q.kind) {
        const a = G.Games.arenas()[arenaAt - 1];
        r.textCenter(18, 'arena  < ' + (a ? a.name.slice(0, 30) : 'random') + ' >', K.accent);
        r.textCenter(19, { tag: 'the least time as "it" wins', crown: 'the most time with the crown wins', infection: '2 players take turns, more play all at once' }[q.kind], K.textDim);
      }
      if (msg || !q) r.textCenter(20, msg || "that doesn't work right now", K.warn);
      r.textCenter(21, 'Enter invite' + (q && q.kind ? '   left/right arena' : '') + '   Esc back', K.accent);
    },
    draw() {
      const r = R();
      if (!own && !this.row) { this.drawMenu(r); return; }
      r.titleCenter(5, own && own.info.game ? 'GAME INVITATION' : this.row && this.row.kind ? 'GAME INVITATION' : 'RACE INVITATION');
      if (!own) {
        r.textCenter(11, msg, K.warn);
        r.textCenter(21, 'Enter invite again   Esc back', K.accent);
        return;
      }
      r.textCenter(7, own.info.name.slice(0, 48), K.text);
      r.textCenter(8, own.info.game ? G.Games.KINDS[own.info.game].line : own.info.tower ? 'one life each, the highest wins' : 'first one through the level wins', K.textDim);
      others().sort((a, b) => own.yes.has(b.id) - own.yes.has(a.id)).slice(0, 9).forEach((p, i) => {
        const yes = own.yes.has(p.id), no = own.no.has(p.id);
        r.text(16, 10 + i, p.name.slice(0, 12), p.color);
        r.text(31, 10 + i, yes ? 'joined' : no ? 'not now' : '...', yes ? K.good : K.textDim);
      });
      r.textCenter(20, (own.yes.size ? (own.yes.size + 1) + ' in, ' : '') + 'waiting for answers  ' + Math.max(0, Math.ceil(own.until - clock)) + 's', K.textDim);
      r.textCenter(21, (own.yes.size ? 'Enter start now   ' : '') + 'Esc call it off', K.accent);
    },
  });

  // ---------- the results ----------
  G.Game.register('raceend', {
    enter(res) { this.race = res.race || race; this.res = res; this.t = 0; },
    update() {
      this.t += CFG.DT;
      const inp = G.Input.state;
      if (this.race && !(this.t > 0.4 && (inp.hit.confirm || inp.hit.back))) return;
      G.Game.setScene('select', { mode: 'play', at: this.race && !this.race.info.tower ? this.race.info.key || this.race.lv : null });
    },
    draw() {
      const r = R(), q = this.race;
      if (!q) return;
      r.box(5, 0, COLS - 10, 23);
      r.titleCenter(1, q.over ? 'RACE RESULTS' : 'RACE');
      r.textCenter(2, q.info.name.slice(0, 42), K.textDim);
      const list = order(q);
      let place = 0;
      list.forEach((p, i) => {
        const y = 4 + i, wins = q.winner === p, x = 8;
        const no = p.state === 'end' && !p.assisted ? ++place + '.' : ' -';
        r.text(x, y, no.padStart(3), K.textDim);
        r.text(x + 4, y, p.name.slice(0, 12) + (p === q.me ? ' (you)' : ''), p.state === 'out' ? K.textDim : p.color);
        r.textRight(COLS - 7, y, result(q, p) + (p.assisted ? ' (assist)' : ''), wins ? K.good : p.state === 'end' ? K.text : K.textDim);
      });
      const wait = list.filter(p => p.state === 'run').map(p => p.name.slice(0, 12));
      const line = q.over || q.winner ? (q.winner ? (q.winner === q.me ? 'You won!' : q.winner.name.slice(0, 12) + ' won!') : 'Nobody won this time.')
        : 'waiting for ' + (wait.length > 2 ? wait.length + ' players' : wait.join(' and ')) + '...';
      if (list.length < 15 && (this.res.newBest || q.extra >= 1)) {
        r.textCenter(19, [this.res.newBest ? 'new best time!' : '', q.extra >= 1 ? 'with ' + G.fmtTime(q.extra) + ' paused' : ''].filter(Boolean).join('   '), K.textDim);
      }
      r.textCenter(20, line, q.over || q.winner ? K.good : K.textDim);
      r.textCenter(21, 'Enter continue', K.textDim);
    },
  });

  return { canStart, canInvite, onEvent, drawEmote, summary, update, draw };
})();
