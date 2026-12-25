'use strict';
// The admin panel ("admin abuse"): from the pause menu, the Multiplayer screen or with its key (P), for whoever is
// logged in with the Owner role on Textscape's Discord server (G.Cloud.has('admin')). What it does needs the cloud
// server's signature each time, so hiding the panel isn't what protects it.
//   This game      effects, launches, big letters: js/passes.js. Any game you are in, also peer-to-peer
//   Everyone       one line of text in every game on the online servers
//   Public games   on the online servers: join, kick, close. Private games are nobody's business
(function () {
  const CFG = G.CFG, K = CFG.COLORS, COLS = CFG.VIEW_COLS, ROWS = CFG.SCREEN_ROWS;
  const R = () => G.Render, N = G.Net, P = G.Passes;
  const GRAVITY = [['very low', 0.25], ['low', 0.5], ['normal', 1], ['high', 1.6]];
  const SPEED = [0.5, 0.75, 1, 1.25, 1.5];
  const LIST_EVERY = 10;                 // seconds between looks at the public games
  const HERE = 'This game', ALL = 'Everyone online', GAMES = 'Public games';
  const open = new Set([HERE]);

  // The online servers: { name, url }. (A test page has only the one from ?server=.)
  const servers = () => (N.choices().length ? N.choices() : N.server() ? [{ name: 'this server', url: N.server() }] : []);
  const WHY = {
    signature: 'That server has another key: orders are refused.', place: "That server doesn't take admin orders.",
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
  // one order for one online server
  async function command(server, what) {
    const paper = await G.Cloud.paper('/order', { server: new URL(server.url).origin, do: what });
    return fetchJson(server.url.replace(/\/+$/, '') + '/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ s: paper.s, g: paper.g }) });
  }
  const sorry = (e, server) => (e instanceof Refused ? e.message : G.Cloud.why(e) || (server ? "Can't reach " + server.name + '.' : 'That did not work.'));

  const scene = {
    enter(arg) {
      this.back = arg.back || 'title'; this.multiBack = arg.multiBack || 'title';
      this.quick = !!arg.quick;          // opened with the key while playing: back into the level, not to the pause menu
      this.msg = ''; this.confirm = ''; this.t = 0;
      this.games = this.games || []; this.gamesT = -1e9; this.loading = false;
      this.chosen = null;                // the public game that is open: { code, url, players: [[id, name]] or null }
      this.target = 0;                   // who gets launched (0: everyone)
      this.menu = new G.GroupMenu([
        { group: HERE, items: this.hereRows() },
        { group: ALL, items: this.allRows() },
        { group: GAMES, items: this.gameRows() },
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
    hereRows() {
      const inGame = () => N.connected, dim = () => !inGame();
      const need = (fn) => (d) => { if (inGame()) fn(d); else this.say('Host or join a game first.'); };
      const step = (list, at, d) => list[G.clamp(at + d, 0, list.length - 1)];
      const flag = (label, name, note) => ({ label, note, dim, value: () => (P.want[name] ? 'on' : 'off'), change: need(() => P.set(name, !P.want[name])) });
      const gravity = () => GRAVITY.findIndex(g => g[1] === (P.want.gravity || 1)), speed = () => SPEED.indexOf(P.want.speed || 1);
      return [
        { label: 'Gravity', dim, note: 'For everyone in the game you are in.', value: () => GRAVITY[gravity()][0], change: need((d) => P.set('gravity', step(GRAVITY, gravity(), d)[1])) },
        { label: 'Speed', dim, note: 'For everyone in the game you are in.', value: () => Math.round(SPEED[speed()] * 100) + '%', change: need((d) => P.set('speed', step(SPEED, speed(), d))) },
        flag('Infinite dashes', 'dashes'), flag('Infinite stamina', 'stamina'), flag('Nobody dies', 'invincible'),
        { label: 'Launch', dim, note: 'left/right who, Enter: up they go.', value: () => this.targetName(),
          change: need((d) => { const l = this.targets(); this.target = l[(l.indexOf(this.target) + d + l.length) % l.length]; }),
          action: need(() => { this.targetName(); this.job(P.order({ launch: this.target }).then(() => 'Launched.')); }) },
        { label: 'Big letters...', dim, note: 'On the screen of everyone in this game.', action: need(() => this.write('Big letters:', (v) => P.order({ text: v }).then(() => 'Sent.'))) },
        { label: 'All effects off', dim, action: need(() => { P.off(); this.say('All off.'); }) },
      ];
    },
    targets() { return [0, N.id].concat(N.players.map(p => p.id)); },
    targetName() {
      if (!this.targets().includes(this.target)) this.target = 0;    // (they left)
      const p = N.player(this.target);
      return this.target === 0 ? 'everyone' : p ? p.name : 'yourself';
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
    key(arg) {
      if (!G.Input.state.hit.admin || !G.Cloud.has('admin')) return false;
      G.Game.setScene('admin', arg);
      return true;
    },
  };
})();
