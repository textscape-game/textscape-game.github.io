'use strict';
// The admin panel ("admin abuse"): from the pause menu, the Multiplayer screen or with its key (P), for whoever is
// logged in with the Owner role on Textscape's Discord server (G.Cloud.has('admin')). What it does needs the cloud
// server's signature each time, so hiding the panel isn't what protects it.
//   This game      who, how strong and how long; big letters. Any game you are in, also peer-to-peer
//   Moves          what can be done to players: the list is js/moves.js. Left/right puts one on a key (7-0)
//   Effects        for the whole game, until they are off: js/passes.js
//   Everyone       one line of text in every game on the online servers
//   Public games   on the online servers: join, kick, close. Private games are nobody's business
(function () {
  const CFG = G.CFG, K = CFG.COLORS, COLS = CFG.VIEW_COLS, ROWS = CFG.SCREEN_ROWS;
  const R = () => G.Render, N = G.Net, P = G.Passes;
  const GRAVITY = [['very low', 0.25], ['low', 0.5], ['normal', 1], ['high', 1.6]];
  const SPEED = [0.5, 0.75, 1, 1.25, 1.5];
  const LIST_EVERY = 10;                 // seconds between looks at the public games
  const HERE = 'This game', MOVES = 'Moves', EFFECTS = 'Effects for everyone in this game', ALL = 'Everyone online', GAMES = 'Public games';
  const open = new Set([HERE, MOVES]);

  // ---------- moves: what the panel and the keys do to players ----------
  const DIRS = [['up', 90], ['up right', 45], ['right', 0], ['down right', -45], ['down', -90], ['down left', -135], ['left', 180], ['up left', 135], ['random', null]];
  const FORCES = [['weak', 0.8], ['normal', 1.5], ['strong', 2.3], ['very strong', 3.2], ['absurd', 4]];
  const TIMES = [3, 5, 10, 20, 30, 60, 120, 300, 600];
  const KEYS = ['move1', 'move2', 'move3', 'move4'], SLOTS = ['launch', 'freeze', 'moonshot', 'judgement'];
  // (kill is always the first: a new game starts with it, so nobody is kicked by accident)
  const HAMMER = G.Moves.LIST.filter(m => m.hammer).sort((a, b) => (b.id === 'kill') - (a.id === 'kill'));
  // Who the moves are for: 'others', 'all', 'near' (the nearest in my room), a player's number, or 'gone': the one
  // who was chosen left. 'gone' is nobody, and stays nobody until I choose again: a choice of one player never turns
  // into a group by itself. chosen: that very player, not just the number (another game deals the same ones).
  let who = 'others', chosen = null, lost = null;     // chosen: { p, session, link }; lost: why it is 'gone', a line for me
  let session = -1;                                   // the game the choices are for
  const set = {
    dir: 0, force: 1, time: 2, hammer: 0, game: '',
    get who() { look(); return who; },
    set who(v) {
      const p = typeof v === 'number' ? N.player(v) : null;
      session = N.session; lost = null;
      chosen = p && { p, session: N.session, link: N.link };
      who = typeof v === 'number' && !p ? 'gone' : v;
      if (who === 'gone') lost = 'Choose who the moves are for (' + G.Binds.first('who') + ').';
    },
  };
  // Is it still the same game, and is the one I chose still in it?
  function look() {
    if (chosen && N.player(chosen.p.id) !== chosen.p) {
      const why = N.session !== chosen.session ? 'This is another game.' : N.link !== chosen.link || !N.connected ? 'The connection was lost.' : chosen.p.name + ' left.';
      who = 'gone'; chosen = null;
      lost = why + ' Choose who again (' + G.Binds.first('who') + ').';
      if (N.connected && G.Cloud.has('admin')) N.say(lost, K.warn);
    }
    if (!N.connected || session === N.session) return;
    session = N.session; set.hammer = 0;             // (a new game: nobody is kicked by accident)
    if (who === 'all') who = 'others';
  }
  let slots = null;                      // the moves on the keys
  function keyed() {
    if (!slots) {
      const s = G.Store.get('adminmoves', null);
      slots = KEYS.map((k, i) => (Array.isArray(s) ? (G.Moves.get(s[i]) ? s[i] : '') : SLOTS[i]));
    }
    return slots;
  }
  let turning = '', others = null;       // the move whose key is being picked, and the keys without it
  function giveKey(id, d) {              // the next key for this move (none, then the four) -> a line for me
    const s = keyed(), at = s.indexOf(id), to = (at + 1 + d + KEYS.length + 1) % (KEYS.length + 1) - 1;
    if (turning !== id) { turning = id; others = s.map(q => (q === id ? '' : q)); }
    slots = others.slice();              // (a key it only passed goes back to the move that had it)
    const had = to >= 0 && G.Moves.get(slots[to]);
    if (to >= 0) slots[to] = id;
    G.Store.set('adminmoves', slots);
    return had ? 'That key was for ' + had.name + '.' : '';
  }
  function whoName() {
    const w = set.who;
    return w === 'others' ? 'everyone else' : w === 'all' ? 'everyone' : w === 'near' ? 'the nearest' : w === 'gone' ? 'nobody' : chosen.p.name;
  }
  function nextWho(d) {
    const w = set.who, l = ['others', 'all', 'near'].concat(N.players.map(p => p.id));
    set.who = w === 'gone' ? 'near' : l[(l.indexOf(w) + d + l.length) % l.length];      // (after 'gone' never straight to a group)
  }
  // -> { ids: players' numbers, all: everyone in the game, me too } or { no: why there is nobody }
  function targets(move) {
    const w = set.who, all = N.players.map(p => p.id), some = (ids, no) => (ids.length ? { ids } : { no });
    if (w === 'gone') return { no: lost };
    if (w === 'near') {
      const S = G.Play.state, p = S.live ? S.player : null, l = (p && N.othersIn(S.netKey, S.roomIndex)) || [];
      const far = (q) => Math.hypot(q.rx + p.w / 2 - p.cx, q.ry + p.h / 2 - p.cy);
      return some(l.filter(q => !q.dead).sort((a, b) => far(a) - far(b)).slice(0, 1).map(q => q.id), 'Nobody else is in this room.');
    }
    if (w === 'all' && !move.do.some(b => b[0] === 'kick' || b[0] === 'bring')) return { ids: [N.id].concat(all), all: true };
    return some(w === 'others' || w === 'all' ? all : [w], 'Nobody else is here.');
  }
  // Do it to them (what targets() says). -> a promise of a line for me; it fails with a line too (sorry). "done" is
  // only said when it was: the order went out, the server has kicked them.
  async function perform(move, to, deg) {
    const S = G.Play.state, p = S.live ? S.player : null, dir = DIRS[set.dir][1];
    if (to.no) return to.no;
    if (!p && move.do.some(b => b[0] === 'bring')) return 'Only while you are in a level.';
    let blocks = G.Moves.fill(move, {
      dir: deg != null ? deg : dir != null ? dir : Math.round(Math.random() * 360), force: FORCES[set.force][1], time: TIMES[set.time],
      x: p ? Math.round(p.x) : 0, y: p ? Math.round(p.y) : 0,
    });
    // in a public game of an online server the server itself removes them: an edited page can't stay
    const kick = blocks.find(b => b[0] === 'kick'), jobs = [];
    if (kick && N.connected && N.mode !== 'p2p' && N.room.public) {
      blocks = blocks.filter(b => b !== kick);
      jobs.push(kickThere(to.ids, kick[1].after || 0));
    }
    if (blocks.length) jobs.push(P.order(Object.assign({ move: blocks }, to.all ? {} : { to: to.ids.slice(0, 16) })));
    const lines = await Promise.all(jobs);
    return lines.find(l => typeof l === 'string') || move.name + ': done.';
  }
  // Out of this public game, in so many seconds. Each of them has a ticket (js/passes.js): whoever left, or a game I
  // am no longer in, is let be. -> undefined, or a line when only some of them are out
  async function kickThere(ids, wait) {
    const here = { name: 'this server', url: N.server() }, code = N.room.code, tickets = ids.map(id => P.ticket([id]));
    if (wait) await new Promise(r => setTimeout(r, wait * 1000));
    const all = await Promise.allSettled(tickets.map(t => command(here, { kick: code, id: t.to[0].id }, () => P.still(t))));
    const bad = all.filter(r => r.status === 'rejected');
    if (bad.length === all.length) throw bad[0].reason;
    if (bad.length) return 'Kicked ' + (all.length - bad.length) + ' of ' + all.length + '. ' + sorry(bad[0].reason, here);
  }
  const tell = (promise) => promise.then((t) => { if (!/done\.$/.test(t)) N.say(t, K.warn); }, (e) => N.say(sorry(e), K.warn));
  const act = () => HAMMER[set.hammer % HAMMER.length];
  const nextAct = (d) => { set.hammer = (set.hammer + d + HAMMER.length) % HAMMER.length; };
  // The keys, on every step of a level (js/game.js).
  function play(S) {
    G.Hammer.update(S);
    if (!G.Cloud.has('admin') || !N.connected || S.fromEditor) return;
    look();
    set.game = N.room.code;
    const hit = G.Input.state.hit;
    if (S.mode && S.mode.busy && S.mode.busy(S)) return;      // (the mode reads the keys itself)
    if (hit.who) nextWho(1);
    if (hit.hammerdo) nextAct(1);
    if (hit.hammer && S.player.state !== 'dead') {
      const move = act(), t = P.ticket();                 // (what it does, and where, is settled when it is swung)
      G.Hammer.swing(S, (under, dir) => {
        if (under.length) tell((async () => { P.still(t); return perform(move, { ids: under.map(q => q.id) }, dir > 0 ? 40 : 140); })());   // (launched ahead)
      });
    }
    KEYS.forEach((k, i) => {
      const m = hit[k] && G.Moves.get(keyed()[i]);
      if (m) tell(perform(m, targets(m)));
    });
  }
  // what the hammer does and who the moves are for, at the bottom left of a level
  function drawKeys(S, r) {
    if (!G.Cloud.has('admin') || !N.connected || S.fromEditor) return;
    const b = G.Binds, m = act(), hot = m.do.some(q => q[0] === 'kick');
    const parts = [[b.first('hammer') + ' ', K.accent], [hot ? m.name.toUpperCase() : m.name.toLowerCase(), hot ? K.error : K.text],
      ['  ' + b.first('who') + ' ', K.accent], [whoName().slice(0, 13), set.who === 'gone' ? K.error : K.text]];
    let col = 1;
    const row = CFG.VIEW_TOP + CFG.VIEW_ROWS - (G.Settings.counter && G.Settings.counterAt === 'bl' ? 2 : 1);
    r.fillCells(0, row, parts.reduce((n, q) => n + q[0].length, 2), 1, G.bgA(0.7));
    for (const [t, c] of parts) { r.text(col, row, t, c); col += t.length; }
  }
  G.Play.plugins.push({ screen: drawKeys });

  // The online servers: { name, url }. (A test page has only the one from ?server=.)
  const servers = () => (N.choices().length ? N.choices() : N.server() ? [{ name: 'this server', url: N.server() }] : []);
  const WHY = {
    what: 'The cloud server needs an update for this.', signature: 'That server has another key: orders are refused.', place: "That server doesn't take admin orders.",
    late: 'Too late: is the clock of a server wrong?', game: 'That game is gone, or private now.', player: 'They are gone already.',
  };

  class Refused extends Error {}
  async function fetchJson(url, o) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(url, Object.assign({ cache: 'no-store', signal: ctl.signal }, o)), d = await r.json();
      if (r.ok) return d;
      throw new Refused(Object.prototype.hasOwnProperty.call(WHY, d.err) ? WHY[d.err] : 'That server said no.');
    } finally { clearTimeout(t); }
  }
  // one order for one online server. still: throws when it is too late for it, asked before it is signed and before it goes out
  async function command(server, what, still) {
    if (still) still();
    const paper = await G.Cloud.paper('/order', { server: new URL(server.url).origin, do: what });
    if (still) still();
    return fetchJson(server.url.replace(/\/+$/, '') + '/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ s: paper.s, g: paper.g }) });
  }
  const sorry = (e, server) => (e instanceof Refused || e instanceof P.Stale ? e.message : e && e.why === 'what' ? WHY.what : G.Cloud.why(e) || (server ? "Can't reach " + server.name + '.' : 'That did not work.'));

  const scene = {
    enter(arg) {
      this.back = arg.back || 'title'; this.multiBack = arg.multiBack || 'title';
      this.quick = !!arg.quick;          // opened with the key while playing: back into the level, not to the pause menu
      this.msg = ''; this.confirm = ''; this.t = 0;
      this.games = this.games || []; this.gamesT = -1e9; this.loading = false;
      this.chosen = null;                // the public game that is open: { code, url, players: [[id, name]] or null }
      this.lost = null;                  // (what was said about the player who left)
      this.menu = new G.GroupMenu([
        { group: HERE, items: this.hereRows() },
        { group: MOVES, items: this.moveRows() },
        { group: EFFECTS, items: this.effectRows() },
        { group: ALL, items: this.allRows() },
        { group: GAMES, items: this.gameRows() },
        { label: 'Admin keys...', action: () => G.Game.setScene('controls', { back: this.back, page: 'admin', ret: ['admin', { back: this.back, multiBack: this.multiBack, quick: this.quick }] }) },
        { label: 'Back', action: () => this.leaveTo() },
      ], open);
    },
    leaveTo() {
      if (this.quick) G.Game.setScene('play', { resume: true });
      else G.Game.setScene(this.back, this.back === 'multi' ? { back: this.multiBack } : {});
    },
    say(text) { this.msg = text; },
    // p: a promise; it ends with a line, or with what went wrong
    job(p, server) {
      this.msg = 'One moment...';
      const mine = this.now = {};
      Promise.resolve(p).then(t => t, e => sorry(e, server)).then((t) => { if (this.now === mine) this.msg = t || ''; });
    },
    twice(label, warn, go) {
      return () => { if (this.confirm === label) { this.confirm = ''; go(); } else { this.confirm = label; this.msg = warn; } };
    },

    // ----- this game -----
    need(fn) { return (d) => { if (N.connected) fn(d); else this.say('Host or join a game first.'); }; },
    hereRows() {
      const dim = () => !N.connected, need = (fn) => this.need(fn), key = (a) => G.Binds.first(a);
      return [
        { label: 'Who', dim, note: 'Who the moves are for. Key while playing: ' + key('who'), value: whoName, change: need(nextWho) },
        { label: 'Direction', dim, note: 'Of a launch.', value: () => DIRS[set.dir][0], change: need((d) => { set.dir = (set.dir + d + DIRS.length) % DIRS.length; }) },
        { label: 'Force', dim, note: 'Of a launch.', value: () => FORCES[set.force][0], change: need((d) => { set.force = G.clamp(set.force + d, 0, FORCES.length - 1); }) },
        { label: 'Time', dim, note: 'How long freeze, reverse and invincible last.', value: () => G.Moves.secs(TIMES[set.time]), change: need((d) => { set.time = G.clamp(set.time + d, 0, TIMES.length - 1); }) },
        { label: 'Ban Hammer', dim, note: 'What it does to who it hits. Swing: ' + key('hammer') + ', next: ' + key('hammerdo'), value: () => act().name.toLowerCase(), change: need(nextAct) },
        { label: 'Big letters...', dim, note: 'On the screen of everyone in this game.', action: need(() => this.write('Big letters:', (v) => P.order({ text: v }).then(() => 'Sent.'))) },
        { label: 'All effects off', dim, note: 'Also ends what lasts: freezes, reversed keys...', action: need(() => this.job(P.off())) },
      ];
    },
    moveRows() {
      return G.Moves.LIST.map(m => ({
        label: m.name, dim: () => !N.connected, note: m.note, move: m,
        value: () => { const i = keyed().indexOf(m.id); return i < 0 ? 'no key' : 'key ' + (G.Binds.first(KEYS[i])); },
        change: (d) => this.say(giveKey(m.id, d)),
        action: this.need(() => this.job(perform(m, targets(m)))),
      }));
    },
    // ----- effects for everyone in this game -----
    effectRows() {
      const dim = () => !N.connected, need = (fn) => this.need(fn);
      const step = (list, at, d) => list[G.clamp(at + d, 0, list.length - 1)];
      const flag = (label, name, note) => ({ label, note, dim, value: () => (P.want[name] ? 'on' : 'off'), change: need(() => P.set(name, !P.want[name])) });
      const gravity = () => GRAVITY.findIndex(g => g[1] === (P.want.gravity || 1)), speed = () => SPEED.indexOf(P.want.speed || 1);
      return [
        { label: 'Gravity', dim, note: 'For everyone in the game you are in.', value: () => GRAVITY[gravity()][0], change: need((d) => P.set('gravity', step(GRAVITY, gravity(), d)[1])) },
        { label: 'Speed', dim, note: 'For everyone in the game you are in.', value: () => Math.round(SPEED[speed()] * 100) + '%', change: need((d) => P.set('speed', step(SPEED, speed(), d))) },
        flag('Infinite dashes', 'dashes'), flag('Infinite stamina', 'stamina'), flag('Nobody dies', 'invincible'),
      ];
    },
    write(question, send) { G.UI.ask(question, '', 60, (v) => { if (v && v.trim()) this.job(send(v.trim())); }, 'send'); },

    // ----- everyone -----
    allRows() {
      return [{ label: 'Message to everyone...', note: 'In big letters, in every game on the online servers.', action: () => this.write('To every game:', (v) => this.tellAll(v)) }];
    },
    async tellAll(text) {
      let games = 0, sent = 0, bad = '';
      await Promise.all(servers().map(s => command(s, { say: text }).then((d) => { games += d.games | 0; sent++; }, (e) => { bad = bad || (e instanceof Refused || G.Cloud.why(e) ? sorry(e, s) : 'No answer: ' + s.name + '.'); })));
      return (sent ? 'Sent to ' + games + (games === 1 ? ' game. ' : ' games. ') : '') + bad;
    },

    // ----- public games -----
    gameRows() {
      const out = [];
      for (const g of this.games) {
        const on = this.chosen && this.chosen.code === g.code && this.chosen.url === g.server.url;
        out.push({ label: (on ? 'v ' : '  ') + g.name.slice(0, 17), key: g.code, plain: true, value: () => g.n + ', ' + g.server.name.slice(0, 14), note: on ? 'Enter: close this list.' : 'Enter: who is in it, join, kick, close.', action: () => this.choose(on ? null : g) });
        if (!on) continue;
        out.push({ label: '    Join', key: g.code + ' join', action: () => this.join(g) });
        for (const [id, name] of this.chosen.players || []) {
          out.push({ label: '    Kick ' + name, key: g.code + ' ' + id, action: this.twice('kick ' + id, 'Again: kick ' + name + '. They can\'t come back.', () => this.job(command(g.server, { kick: g.code, id }).then(() => { this.look(g); return 'Kicked ' + name + '.'; }), g.server)) });
        }
        out.push({ label: '    Close this game', key: g.code + ' close', action: this.twice('close ' + g.code, 'Again: everyone in it is sent out.', () => this.job(command(g.server, { close: g.code }).then(() => { this.chosen = null; this.gamesT = -1e9; return 'Closed.'; }), g.server)) });
      }
      if (!out.length) out.push({ label: servers().length ? 'none right now' : 'no online server here', dim: true, action() {} });
      return out;
    },
    refresh() {
      if (this.loading || this.t - this.gamesT < LIST_EVERY) return;
      this.loading = true; this.gamesT = this.t;
      Promise.all(servers().map(server => fetchJson(server.url.replace(/\/+$/, '') + '/rooms').then(d => (Array.isArray(d.rooms) ? d.rooms : []).map(g => (
        { server, code: String(g.code).slice(0, 8), name: G.toAscii(g.name).slice(0, 24) || 'a game', n: g.n | 0 })), () => []))).then((l) => {
        this.loading = false;
        this.games = [].concat(...l).sort((a, b) => b.n - a.n);
        this.rebuild();
      });
    },
    choose(g) {
      this.chosen = g ? { code: g.code, url: g.server.url, players: null } : null;
      this.rebuild();
      if (g) this.look(g);
    },
    look(g) {
      const c = this.chosen;
      this.gamesT = -1e9;
      command(g.server, { who: g.code }).then((d) => {
        if (this.chosen !== c || !c) return;
        c.players = (Array.isArray(d.players) ? d.players : []).map(([id, name]) => [id | 0, G.toAscii(name).slice(0, 12)]);
        this.rebuild();
      }, (e) => { if (this.chosen === c) this.msg = sorry(e, g.server); });
    },
    join(g) {
      if (N.inGame) { this.say('Leave the game you are in first.'); return; }
      G.Game.setScene('multi', { back: 'title', join: g.code, on: g.server.id || '' });
    },
    rebuild() {
      const m = this.menu, g = m.tree.find(x => x.group === GAMES), cur = m.items[m.sel];
      g.items = this.gameRows();
      for (const it of g.items) it.inGroup = g;
      const now = cur && cur.inGroup === g ? g.items.find(x => x.key && x.key === cur.key) || g : cur;   // (stay on the same row)
      m.rebuild();
      m.sel = Math.max(0, m.items.indexOf(now));
    },

    update() {
      this.t += CFG.DT;
      if (G.UI.asking()) return;
      if (G.Input.state.hit.back || G.Input.state.hit.admin) { this.leaveTo(); return; }   // (its key closes it too)
      if (!G.Cloud.has('admin')) { this.leaveTo(); return; }       // (the login ended)
      const before = this.menu.sel;
      this.menu.update();
      if (G.Game.current !== scene) return;
      if (this.menu.sel !== before) { this.confirm = ''; this.msg = ''; }
      if (set.who !== 'gone') this.lost = null; else if (N.connected && this.lost !== lost) { this.lost = lost; this.say(lost); }
      if (open.has(GAMES)) this.refresh();
    },
    draw() {
      const r = R();
      if (this.back === 'pause') { G.Play.draw(); r.box(6, 0, COLS - 12, ROWS); }
      r.caption(0, ' ADMIN PANEL ');
      this.menu.draw(2, ROWS - 5, 10, 31);
      const row = ROWS - 2, it = this.menu.items[this.menu.sel], on = P.describe(P.want);
      if (on) r.textCenter(row - 1, ('on: ' + on).slice(0, COLS - 14), K.good);
      if (P.failing) r.textCenter(row, "The cloud server didn't answer. Trying again...", K.warn);
      else if (this.msg) r.textCenter(row, this.msg.slice(0, COLS - 2), K.warn);
      else r.textCenter(row, (it && it.note) || (it && it.group ? 'Enter or right: open   Esc back' : 'left/right change   Esc back'), it && it.note ? K.warn : K.textDim);
    },
  };
  G.Game.register('admin', scene);
  // The panel's key, asked by the level, the pause menu and the Multiplayer screen. arg: for enter(), above.
  G.Admin = {
    play, HAMMER, set,
    key(arg) {
      if (!G.Input.state.hit.admin || !G.Cloud.has('admin')) return false;
      G.Game.setScene('admin', arg);
      return true;
    },
  };
})();
