'use strict';
// Multiplayer. One player hosts a game and gets a short code; friends join with the code (or an
// invite link), or pick it from the list of public games. A game is either
//  - a room on the online server (server.py, hosted on Render): 4-character codes, public or
//    private; or
//  - peer-to-peer (js/p2p.js): the host's own browser is the room. 5-character codes, joined by
//    code or link only. The host picks it on the Host row (it's never switched to by itself);
//    with no online server it is the only kind.
// Every game runs its own physics and only shares where its player is, so other players are
// "ghosts": you see them in your room but can't touch them.
G.Net = (function () {
  const CFG = G.CFG, K = CFG.COLORS;
  const PROTOCOL = 2;               // must match server.py
  const SEND_EVERY = 0.05;          // 20 position updates per second
  const DELAY = 0.1;                // draw others 0.1 s in the past, so there is always an update to blend toward
  const GIVE_UP = 90;               // seconds of trying: a sleeping free server can take a minute to wake up
  const RETRY_EVERY = 2;
  const SLOW = 3;                   // an attempt still waiting after this long: the server is probably waking up
  const FAST = 4;                   // a check on the server that fails sooner was refused or blocked (a sleeping server is slow)...
  const FAST_FAILS = 3;             // ...and this many in a row: it can't be reached from here
  const LEVEL_TIMEOUT = 6;
  const MAX_LEVEL_CHARS = 500000;   // server.py drops (and disconnects) anything over 512 KB
  const LIST_EVERY = 4;             // refresh the public games list this often, while the screen is open
  const KEEP_AWAKE = 240;           // in a game: poke the server now and then so it never dozes off
  // Others' effects (dust, dash, death), sent along with 'st': kind -> how many numbers follow.
  // u = dust (x, y, count, direction), b = dash burst (x, y, dx, dy), t = dash trail (x, y, sx, sy), x = death (x, y),
  // r = respawn (x, y). (Older games skip the kinds they don't know.)
  const FX_ARGS = new Map([['u', 4], ['b', 4], ['t', 4], ['x', 2], ['r', 2]]);
  const FX_MAX = 24;                // effects in one update (and queued per player)
  const NOPE = {
    'no-room': (code) => (official() || mode !== 'p2p' ? 'There is no game with the code ' + code + '. Check the code?'
      : 'No local copy hosts ' + code + ". Games on the website can't be joined from here."),
    full: () => 'That game is full.',
    busy: () => (mode === 'p2p' ? 'Could not start a game right now. Try again.'
      : many() ? capital(serverName()) + ' is full right now. Try again in a bit' + (want && want.host ? ', or pick another server.' : '.')
        : 'The server is full right now. Try again in a bit' + (offerP2P() ? ', or host peer-to-peer.' : '.')),
    old: () => (mode === 'p2p' ? 'The host has a different version of the game. Reload the page, both of you.'
      : many() ? capital(serverName()) + ' runs another version of the game. Reload the page, or pick another server.'
        : 'The server runs a newer version of the game. Reload the page.'),
    blocked: () => 'Found the game, but could not connect to its host. This network may block peer-to-peer games.',
    slow: () => 'Too many wrong codes from here. Wait a minute and try again.',
    kicked: () => 'The host removed you from that game.',
    admin: () => 'An admin removed you from that game.',
    closed: () => 'An admin closed that game.',
  };

  // status: off | connecting | on | reconnecting (dropped out of a game, getting back in)
  let ws = null, status = 'off', myId = 0, error = '';
  let mode = 'server';              // how this game connects: 'server' or 'p2p' (then ws is a G.P2P link)
  let want = null;                  // what we are trying to do: { host: true, public } or { code }
  let room = null;                  // the game we are in: { code, public, name, p2p }
  // What was started in one game must not go on in the next (js/passes.js, js/admin.js), and players' numbers
  // are good for one connection only (peer-to-peer, the next host deals them again).
  let session = 0;                  // goes up when a game is left or another one begun; a connection that comes back keeps it
  let link = 0;                     // goes up with every connection
  let tryStart = 0, tryAt = 0, awakeT = 0;
  let attempt = 0, fails = 0;       // fails: quick failures in a row (see probeServer)
  const probe = { busy: false, at: 0, next: 0 };
  const players = new Map();        // id -> remote player
  // Players you muted: you don't see their chat, their ghost or their finishes, and they can't
  // fetch your level. Only on your side, and only until the connection starts over (ids change).
  const muted = new Set();
  function forgetPlayers() { players.clear(); muted.clear(); }
  const feed = [];                  // recent messages: { text, color, t }
  // Every message the feed showed (chat, finishes, joins...), whole: { text, color }. The chat box
  // shows it, to scroll back through. Only in memory: gone when the page reloads, never sent or saved.
  const log = [];
  const LOG_MAX = 100, LOG_ROWS = 12, LOG_W = 47;   // messages kept; lines shown; line width
  let chatOpen = false, logScroll = 0, logWheel = 0;  // logScroll: lines up from the newest
  const received = new Map();       // levels other players sent us: netKey -> level
  const games = { list: [], max: 16, state: 'idle', busy: false, at: -1e9, started: 0, gen: 0 };   // public games
  let sendT = 0, lastSent = '', lastSentT = 0, pendingGo = null, cfg = null;
  let lastK = '', lastKT = 0;       // your cosmetics, as last sent (they go with 'st' now and then: myCos())
  let fxOut = [], replaying = false;  // your effects waiting to go out; true while drawing someone else's
  let hostName = null;              // peer-to-peer: who hosts the game (to notice when that changes)

  const now = () => performance.now() / 1000;
  const cleanText = (s, n) => G.toAscii(s).slice(0, n);
  const cleanName = (s) => cleanText(s, 12).trim();
  const cleanColor = (c) => G.hexColor(c) || '#e8e8e8';
  const cleanCode = (s) => {
    const c = String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return c.length >= 4 && c.length <= 8 ? c : '';
  };

  // ---------- where the server is ----------
  // ?server=... in the page address, else the site the page came from if that site is a Textscape
  // server (server.py on this computer or at school), else one of CFG.NET_SERVERS (the game on GitHub
  // Pages: the one the player picked on the Server row). With none of them, games go peer-to-peer.
  // Only the website (G.officialSite) uses CFG.NET_SERVERS: a local copy, which may have been edited,
  // plays only with other local copies (and those servers refuse other pages anyway: ORIGINS).
  const official = () => G.officialSite();
  // Peer-to-peer games are found by name on the public matchmaker: local copies use their own names,
  // so they never find the website's games, and the website's never find theirs.
  const p2pPrefix = () => 'textscape-' + (official() ? '' : 'local-') + 'v' + PROTOCOL + '-';
  const fromSite = /^https?:$/.test(location.protocol);
  let siteServer = null;            // does the page's own site run server.py? null: not known yet
  const siteAsked = performance.now();
  // Connect only once that's known (it takes milliseconds; give up waiting after 3 s), so an
  // invite link opened from server.py's own page joins that server, not one of CFG.NET_SERVERS.
  const siteKnown = () => !fromSite || siteServer !== null || !!G.devParam('server') || performance.now() - siteAsked > 3000;
  // Is it a Textscape server? Asked through /rooms (the public games list, JSON), never /health:
  // the EasyPrivacy list (on by default in uBlock Origin) blocks ||onrender.com/health, so for its
  // users /health always fails, and a sleeping Render looked "blocked or down" to them.
  const ALIVE = '/rooms';
  const isServer = (r) => (r.ok ? r.text() : Promise.resolve('')).then((t) => {
    try { const j = JSON.parse(t); return !!j && Array.isArray(j.rooms); } catch (e) { return false; }
  });
  if (fromSite) {
    try {
      fetch(location.origin + ALIVE, { cache: 'no-store' }).then(isServer)
        .then((yes) => { siteServer = yes; }, () => { siteServer = false; });
    } catch (e) { siteServer = false; }
  }
  // The website's online servers: [{ id, name, url }] (none on a local copy).
  function servers() {
    if (!official()) return [];
    return (Array.isArray(CFG.NET_SERVERS) ? CFG.NET_SERVERS : [])
      .filter((s) => s && typeof s.id === 'string' && typeof s.url === 'string' && s.url.trim());
  }
  // The ones the Server row picks from: none when ?server= or the page's own server.py decides.
  const choices = () => (G.devParam('server') || (fromSite && siteServer === true) ? [] : servers());
  const many = () => choices().length > 1;
  function picked() {
    const l = servers();
    return l.find((s) => s.id === conf().srv) || l[0] || null;
  }
  let cur = null;                   // the website's server this game (or this try) is on; null when off
  // where to connect: an http(s) address, or '' for none
  function server() {
    let s = G.devParam('server');   // (testing only: see G.devParam)
    const net = status !== 'off' && cur ? cur : picked();
    // (until the site's own check has answered, siteServer is null: then CFG.NET_SERVERS go first)
    s = String(s || (fromSite && siteServer === true ? location.origin : '') || (net ? net.url : '') ||
      (fromSite && siteServer === null ? location.origin : '')).trim().replace(/\/+$/, '');
    if (!s) return '';
    if (!/^[a-z]+:\/\//i.test(s)) s = (/^(localhost|127\.|10\.|192\.168\.)/.test(s) ? 'http://' : 'https://') + s;
    return s.replace(/^ws(s?):/i, 'http$1:');
  }
  // the server's name for messages: its own name when there is a choice
  function serverName() {
    const s = status !== 'off' && cur ? cur : picked();
    return many() && s ? s.name : 'the online server';
  }
  const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const wsUrl = (base) => base.replace(/^http/i, 'ws') + '/ws';
  function poke() {                 // any request wakes a sleeping server and keeps it up
    const base = server();
    if (!base) return;
    try { fetch(base + ALIVE, { mode: 'no-cors', cache: 'no-store' }).catch(() => {}); } catch (e) { /* ignore */ }
  }

  // ---------- settings: name, what kind of game Host makes (your color is in Options) ----------
  function conf() {
    if (!cfg) {
      const s = G.Store.get('net', {}) || {};
      cfg = {
        name: cleanName(s.name) || 'player' + Math.floor(10 + Math.random() * 90), public: s.public === true, p2p: s.p2p === true,
        // the picked server's id ('': the first). Stored as 'server': the first 1.9 push (06ccd12) stored
        // 'srv' after every online game, when Render was the only server, so that one is ignored
        // (players get the new first one).
        srv: typeof s.server === 'string' ? s.server.slice(0, 20) : '',
      };
      saveConf();             // keep the random name from now on
    }
    return cfg;
  }
  function saveConf() { G.Store.set('net', { name: cfg.name, public: cfg.public, p2p: cfg.p2p, server: cfg.srv }); }
  G.Store.holds(() => { cfg = null; });
  // The Server row: pick another of the website's servers (by id, or d = +1 / -1 to step).
  function pickServer(to) {
    const l = choices();
    if (!l.length) return;
    const i = Math.max(0, l.indexOf(picked()));
    const s = typeof to === 'number' ? l[(i + to + l.length) % l.length] : l.find((x) => x.id === to);
    if (!s || s.id === conf().srv) return;
    conf().srv = s.id; saveConf();
    resetGames();             // the public games list is that server's
  }
  // Host makes a 'private' or 'public' game on the online server, or a 'p2p' one (peer-to-peer).
  // With no online server, every game is peer-to-peer whatever this says.
  const HOST_KINDS = ['private', 'public', 'p2p'];
  function hostKind() { const c = conf(); return c.p2p ? 'p2p' : c.public ? 'public' : 'private'; }
  function setHostKind(k) {
    if (!HOST_KINDS.includes(k)) return;
    const c = conf();
    c.public = k === 'public'; c.p2p = k === 'p2p';
    saveConf();
  }
  function myColor() { return G.hexColor(G.Settings && G.Settings.color) || K.player; }
  function sendLook() { send({ t: 'hello', v: PROTOCOL, name: conf().name, color: myColor() }); }
  function setName(n) {
    n = cleanName(n);
    if (!/[A-Za-z0-9]/.test(n)) return false;
    conf().name = n; saveConf();
    if (status === 'on') sendLook();
    return true;
  }
  function lookChanged() { if (status === 'on') sendLook(); }    // Options changed your color

  // ---------- connection ----------
  const p2pOk = () => !!(G.P2P && G.P2P.supported);
  function host(pub, p2p) { begin({ host: true, public: !!pub, p2p: !!p2p }); }
  // on: the id of the website's server the game is on (from an invite link), if known
  function join(code, on) {
    const c = cleanCode(code);
    if (!c) { error = 'A room code is 4 or 5 letters or digits, like KQ7X.'; return false; }
    if (room && room.code === c && status !== 'off') return true;   // already there
    begin({ code: c, on: typeof on === 'string' ? on : '' });
    return true;
  }
  function begin(w) {
    stop('');                       // leave whatever game we were in
    // Hosting: peer-to-peer if the host picked it or there is no online server, else on the
    // server. Joining: the code's length says which kind of game it is.
    const p2pCode = !!(w.code && G.P2P && G.P2P.isCode(w.code));
    if (w.code && !p2pCode && !server()) {
      error = official() ? 'Codes with 4 characters are games on the online server, and there is none here. Peer-to-peer codes have 5.'
        : "This local copy has no online server, and it can't join games on the website.";
      return;
    }
    mode = (w.host ? w.p2p || !server() : p2pCode) ? 'p2p' : 'server';
    if (mode === 'p2p' && !p2pOk()) { error = 'This browser cannot do peer-to-peer games.'; return; }
    want = w;
    if (mode === 'server') {
      // Host on the picked server. Join there too (or where the invite link says), and if the
      // game isn't there, look on the website's other servers (nextServer).
      const l = choices();
      cur = (w.on && l.find((s) => s.id === w.on)) || picked();
      w.left = w.code ? l.filter((s) => s !== cur) : [];
    }
    status = 'connecting'; tryStart = now(); tryAt = 0;
    newAttempt();
    openSocket();
  }
  // Joining by code, and the game wasn't on this server (or it can't be reached): try the next of
  // the website's servers. False when there is none left.
  function nextServer() {
    if (mode !== 'server' || status !== 'connecting' || !want || !want.code || !want.left || !want.left.length) return false;
    if (!choices().length) return false;   // (?server= or the page's own server decides: no others)
    const s = ws;
    ws = null;
    if (s) { try { s.close(); } catch (e) { /* ignore */ } }
    cur = want.left.shift();
    tryStart = now(); tryAt = 0;
    newAttempt();
    openSocket();
    return true;
  }
  function newAttempt() { attempt++; fails = 0; probe.busy = false; probe.next = 0; }
  function openSocket() {
    let sock;
    if (mode === 'p2p') sock = G.P2P.open(p2pWhat());
    else if (!siteKnown()) { tryAt = now() + 0.05; return; }   // tick() tries again in a moment
    else {
      try { sock = new WebSocket(wsUrl(server())); } catch (e) { stop('That server address does not look right: ' + server()); return; }
    }
    ws = sock;
    sock.onopen = () => { if (ws === sock) send(helloMsg()); };
    sock.onmessage = (e) => { if (ws === sock && typeof e.data === 'string') onMessage(e.data); };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null; myId = 0; forgetPlayers(); pendingGo = null;
      if (status === 'on') {        // dropped out of a game: get back into the same one
        status = 'reconnecting'; tryStart = now(); tryAt = now() + 1;
        say(sock.hostLeft ? 'the host left - carrying on without them...' : 'lost the connection - reconnecting...', K.warn);
      } else if (status !== 'off') {
        tryAt = now() + RETRY_EVERY;   // not through yet: try again (the server may still be waking up)
        if (mode === 'p2p') {          // a few times in a row the matchmaker couldn't be reached: stop
          fails = sock.unreachable ? fails + 1 : 0;
          if (status === 'connecting' && fails >= FAST_FAILS) unreachable();
        }
      }
    };
  }
  // While getting through to the online server, ask now and then whether it answers at all. A
  // sleeping free server is slow to answer; refused or blocked fails fast, and a few of those in a
  // row mean it can't be reached from here. (The WebSocket can't tell: browsers hold back retries
  // of one that failed.)
  function probeServer() {
    const a = attempt, t0 = now();
    probe.busy = true; probe.at = t0;
    let p;
    try { p = fetch(server() + ALIVE, { cache: 'no-store' }).then(isServer); } catch (e) { p = Promise.reject(e); }
    // anything but our server's "ok" (an error page, a school filter, nothing at all) counts as a failure
    p.then((ok) => { if (a === attempt) fails = ok ? 0 : fails + 1; },
      () => { if (a === attempt) fails = now() - t0 < FAST ? fails + 1 : 0; })
      .finally(() => {
        if (a !== attempt) return;
        probe.busy = false; probe.next = now() + RETRY_EVERY;
        if (status === 'connecting' && mode === 'server' && fails >= FAST_FAILS && !nextServer()) unreachable();
      });
  }
  // what a peer-to-peer link should do (see G.P2P.open)
  function p2pWhat() {
    if (room) return { code: room.code, remake: true, rname: room.name };
    if (want && want.host) return { host: true, name: conf().name };
    return { code: want ? want.code : '' };
  }
  // Hosting on the online server, and it can't take the game? Then the message suggests peer-to-peer.
  // (It never switches by itself: the host picks peer-to-peer on the Host row.)
  const offerP2P = () => mode === 'server' && status === 'connecting' && !!(want && want.host) && p2pOk();
  function unreachable() {
    const nm = serverName();
    stop(mode === 'p2p' ? 'Could not reach the peer-to-peer matchmaker. This network may block it.'
      : offerP2P() && many() ? "Can't reach " + nm + ': blocked or down. Pick another server, or host peer-to-peer.'
        : offerP2P() ? "Can't reach the online server (blocked or down). Host peer-to-peer instead: left/right on Host."
          : 'Could not reach ' + nm + '. This network may block it, or it is down.');
  }
  function helloMsg() {
    const m = { t: 'hello', v: PROTOCOL, name: conf().name, color: myColor() };
    // getting back in: if the server restarted in between, this opens the room again under the same code
    if (room) return Object.assign(m, { room: room.code, remake: true, public: room.public, rname: room.name });
    if (want && want.host) return Object.assign(m, { create: true, public: want.public });
    return Object.assign(m, { room: want ? want.code : '' });
  }
  // Online server: say goodbye before closing. The server then lets go of us at once; the close
  // alone can reach it late (on Render, seconds later), keeping an empty game listed meanwhile.
  function bye(s) {
    if (s && mode === 'server' && s.readyState === 1) { try { s.send('{"t":"bye"}'); } catch (e) { /* closing */ } }
  }
  window.addEventListener('pagehide', () => bye(ws));   // closing the tab, or going to another page
  // stop everything; msg (if any) is shown as the reason
  function stop(msg) {
    const s = ws;
    ws = null;
    bye(s);
    if (s) { try { s.close(); } catch (e) { /* ignore */ } }
    status = 'off'; myId = 0; forgetPlayers(); pendingGo = null; want = null; room = null; hostName = null; cur = null;
    error = msg || '';
    session++;
    if (G.Passes) G.Passes.left();
    if (G.Hammer) G.Hammer.left();
  }
  function leave() {
    const was = status === 'on' || status === 'reconnecting';
    stop('');
    if (was) say('left the game', K.textDim);
  }
  // -> false: it didn't go out (no connection, or it is closing)
  function send(o) {
    if (!ws || ws.readyState !== 1) return false;
    try { ws.send(JSON.stringify(o)); return true; } catch (e) { return false; /* closing */ }
  }

  function onMessage(raw) {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'welcome': {
        // A peer-to-peer host is a stranger's browser: it may not say that this is another game than the one
        // we asked for (testers' and admins' papers are signed for the game we think we're in: js/passes.js),
        // nor change its mind later.
        if (status === 'on') break;
        const asked = room ? room.code : want && want.code;
        if (asked && cleanCode(m.room) !== asked) { stop('That host answered for another game. Not joined.'); break; }
        const again = !!room;
        myId = m.id | 0; status = 'on'; error = ''; forgetPlayers(); want = null; link++;
        room = { code: cleanCode(m.room), public: m.public === true, name: cleanText(m.name, 24) || 'a game', p2p: mode === 'p2p' };
        room.host = room.p2p ? 1 : m.host | 0;   // who may kick (0: a server from before 2.0.1, nobody can)
        for (const p of Array.isArray(m.players) ? m.players : []) addPlayer(p);
        if (again) { if (G.Passes) G.Passes.linked(); if (G.Hammer) G.Hammer.left(); }
        const n = players.size;
        // peer-to-peer: the host always has id 1. A different host after getting back in = the game moved.
        const h = room.p2p ? (myId === 1 ? conf().name : (players.get(1) || {}).name || '') : '';
        if (again && h && hostName && h !== hostName) say(myId === 1 ? 'you are hosting the game now' : h + ' is hosting the game now', K.good);
        else if (again) say('reconnected', K.good);
        else if (!n) say('hosting a ' + kind() + ' game - code ' + room.code, K.good);
        else say('joined ' + room.name + ' - ' + n + (n > 1 ? ' others' : ' other') + ' here', K.good);
        lastSent = ''; lastK = ''; awakeT = now(); hostName = h;
        if (mode === 'server' && cur && many() && choices().includes(cur)) pickServer(cur.id);   // the Server row: where the game is
        break;
      }
      case 'nope': {
        if (m.why === 'no-room' && nextServer()) break;   // joining: maybe it's on another of the servers
        const code = want && want.code ? want.code : room ? room.code : '';
        const was = status === 'reconnecting', kicked = status === 'on' && m.why === 'kicked';
        stop((NOPE[m.why] || (() => 'The server said no (' + cleanText(m.why, 20) + ').'))(code));
        if (was) say('could not get back into the game', K.warn);
        if (kicked) say('the host removed you from the game', K.warn);
        break;
      }
      case 'join': { const p = addPlayer(m); if (p) say(p.name + ' joined', K.good); lastK = ''; if (G.Passes) G.Passes.greet(); break; }   // (they get your cosmetics at once)
      case 'leave': {
        const p = players.get(m.id);
        if (p) { say(p.name + (m.why === 'kicked' ? ' was kicked' : ' left'), K.textDim); players.delete(m.id); muted.delete(m.id); }
        break;
      }
      case 'host': {                // (online server) the host left: someone else is it now
        if (!room || room.p2p) break;
        room.host = m.id | 0;
        const p = players.get(room.host);
        if (room.host === myId || p) say(p ? p.name + ' is hosting the game now' : 'you are hosting the game now', K.good);
        break;
      }
      case 'name': {
        const p = players.get(m.id);
        if (p) { p.name = cleanName(m.name) || p.name; p.color = cleanColor(m.color); }
        if (p && room && room.p2p && p.id === 1) hostName = p.name;
        break;
      }
      case 'st': onState(m); break;
      case 'ev': if (!muted.has(m.id) || m.k === 'game') onEvent(m); break;   // (a party game breaks without everyone's touches)
      case 'chat': {
        const p = players.get(m.id);
        if (p && !muted.has(m.id)) say(p.name + ': ' + cleanText(m.m, 100), p.color, 10);
        break;
      }
      case 'lvreq': if (!muted.has(m.id)) onLevelRequest(m); break;
      case 'lvdata': onLevelData(m); break;
      // an admin's message to every game (online servers check who sent it; a peer-to-peer host can't)
      case 'adm': if (mode === 'server' && typeof m.say === 'string' && G.Passes) G.Passes.bigText(m.say, 'admin'); break;
    }
  }

  // ---------- the public games list (fetched while the Multiplayer screen is open) ----------
  function refreshGames(force) {
    const base = server();
    if (!base || games.busy || (!force && now() - games.at < LIST_EVERY)) return;
    games.busy = true; games.started = now();
    const gen = games.gen;            // (another server picked meanwhile: this answer is old news)
    let ctl = null;
    try { ctl = new AbortController(); } catch (e) { /* old browser: no timeout */ }
    const timer = setTimeout(() => { if (ctl) ctl.abort(); }, (GIVE_UP - 10) * 1000);
    fetch(base + '/rooms', { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
      .then((j) => {
        if (gen !== games.gen) return;
        games.list = (Array.isArray(j && j.rooms) ? j.rooms : []).slice(0, 40)
          .map((g) => ({ code: cleanCode(g && g.code), name: cleanText(g && g.name, 24) || 'a game', n: (g && g.n) | 0 }))
          .filter((g) => g.code);
        games.max = (j.max | 0) || 16;
        games.state = 'ok';
      })
      .catch(() => { if (gen === games.gen) { games.state = 'err'; games.list = []; } })
      .finally(() => { clearTimeout(timer); if (gen === games.gen) { games.busy = false; games.at = now(); } });
  }
  // another server was picked: forget the list (the Multiplayer screen fetches the new one)
  function resetGames() {
    games.gen++;
    Object.assign(games, { list: [], state: 'idle', busy: false, at: -1e9 });
  }
  function gamesText() {
    if (!server()) return '';
    if (games.state === 'ok') return games.list.length ? '' : 'no public games right now';
    if (games.busy && now() - games.started > SLOW) return 'waking up the server (up to a minute)...';
    if (games.state === 'err' && !games.busy) return 'could not reach the server - trying again...';
    return 'looking for public games...';
  }

  // ---------- invite links: the page address plus ?room=CODE ----------
  function inviteLink() {
    if (!room || !/^https?:$/.test(location.protocol)) return '';   // opened from a file: no link to share
    let keep = '';                  // testing options travel along, where they count at all (this computer)
    for (const k of ['server', 'signal']) if (G.devParam(k)) keep += '&' + k + '=' + encodeURIComponent(G.devParam(k));
    // which of the website's servers the game is on (on= only picks from CFG.NET_SERVERS, so it's safe)
    if (!room.p2p && cur && choices().includes(cur)) keep += '&on=' + encodeURIComponent(cur.id);
    return location.origin + location.pathname + '?room=' + room.code + keep;
  }
  function copyInvite() {
    const link = inviteLink();
    if (!link) return;
    const show = () => G.UI.showModal('Send this link to your friends (it is selected: Ctrl+C / Cmd+C copies it).', link);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(link).then(() => say('invite link copied', K.good), show);
        return;
      }
    } catch (e) { /* fall through */ }
    show();
  }

  // ---------- other players ----------
  function addPlayer(p) {
    const id = p.id | 0;
    if (!id || id === myId) return null;
    let r = players.get(id);
    if (!r) {
      r = {
        id, name: '', color: '', lv: null, ln: '', r: 0, rn: '', snaps: [], rx: null, ry: null, dead: false, deaths: 0,
        sx: 1, sy: 1, lean: 0,      // squash, stretch and slant, like your own @
        look: null, tired: false,   // their @'s color right now (null: their primary color), low stamina
        cos: null, facing: 1,       // their cosmetics ({a, d, t, u, r, s}: G.Cosmetics.fromWire), the way they face
        dash: [0, 0],               // the direction of their last dash (for its trail)
        fxq: [],                    // their effects, played when the ghost gets there: { t, k, a: [numbers] }
        grants: null,               // what a signed pass says they are (js/passes.js): ['tester']
        known: false, noticeT: -99, // level notices: not for their first update; at most one per 3 s
        drawX() { return this.rx; }, drawY() { return this.ry; },
      };
      players.set(id, r);
    }
    r.name = cleanName(p.name) || r.name || 'player' + id;
    r.color = cleanColor(p.color || r.color);
    return r;
  }
  function onState(m) {
    const p = players.get(m.id) || addPlayer({ id: m.id });
    if (!p) return;
    const lv = typeof m.lv === 'string' ? m.lv.slice(0, 80) : null;
    const rm = m.r | 0;
    // they started a level (their first update after joining only says where they are)
    if (p.known && lv && lv !== p.lv && !muted.has(p.id) && now() - p.noticeT > 3) {
      p.noticeT = now();
      const mine = inLevel() && G.Play.state.netKey === lv;
      say(p.name + (mine ? ' joined your level' : ' is playing ' + (hiddenLevel(lv) ? 'somewhere secret' : cleanText(m.ln, 26) || 'a level')), mine ? K.good : K.textDim);
    }
    p.known = true;
    if (p.lv !== lv || p.r !== rm) { p.snaps = []; p.rx = null; p.fxq = []; }
    p.lv = lv; p.r = rm;
    p.ln = cleanText(m.ln, 40); p.rn = cleanText(m.rn, 40);
    p.deaths = m.d | 0;
    if (m.k !== undefined) { const c = G.Cosmetics.fromWire(m.k, p.grants); if (c) p.cos = c; }   // their cosmetics (a bad one: ignored)
    if (lv && typeof m.x === 'number' && typeof m.y === 'number' && isFinite(m.x) && isFinite(m.y)) {
      const dead = m.s === 'x';
      const last = p.snaps[p.snaps.length - 1];
      // a respawn is a jump, not a slide: don't blend across it
      if (last && ((last.dead && !dead) || Math.hypot(m.x - last.x, m.y - last.y) > 40)) p.snaps = [];
      const q = Array.isArray(m.q) ? m.q : [];
      p.snaps.push({
        t: now(), x: m.x, y: m.y, dead, sx: num(q[0], 1, 0.2, 3), sy: num(q[1], 1, 0.2, 3), lean: num(q[2], 0, -1, 1),
        c: G.hexColor(m.c), w: m.w === 1,   // their @'s color (missing: the primary one), tired
        f: m.f === -1 ? -1 : 1,             // facing left (for one-sided cosmetics)
      });
      if (p.snaps.length > 12) p.snaps.shift();
      for (const e of cleanFx(m.fx)) { e.t = now(); p.fxq.push(e); }
      if (p.fxq.length > FX_MAX * 2) p.fxq.splice(0, p.fxq.length - FX_MAX * 2);
    }
  }
  const num = (v, d, lo, hi) => (typeof v === 'number' && isFinite(v) ? G.clamp(v, lo, hi) : d);
  // effects from another player: known kinds only, each with its count of finite numbers
  function cleanFx(list) {
    const out = [];
    if (!Array.isArray(list)) return out;
    for (const e of list.slice(0, FX_MAX)) {
      const n = Array.isArray(e) && typeof e[0] === 'string' ? FX_ARGS.get(e[0]) : 0;
      if (!n) continue;
      const a = e.slice(1, n + 1);
      if (a.length !== n || !a.every(v => typeof v === 'number' && isFinite(v))) continue;
      out.push({ k: e[0], a: a.map(v => G.clamp(v, -1e5, 1e5)) });
    }
    return out;
  }
  // Play p's effects that are due (time t), if you can see them: same level and room, in play.
  function playFx(p, t) {
    let n = 0;
    while (n < p.fxq.length && p.fxq[n].t <= t) n++;
    if (!n) return;
    const due = p.fxq.splice(0, n);
    const S = G.Play.state, fx = S.fx;
    if (G.Game.scene !== 'play' || !inLevel() || !fx || p.lv !== S.netKey || p.r !== S.roomIndex || muted.has(p.id)) return;
    replaying = true;               // (so these don't count as your own effects)
    const look = p.look || p.color;  // (their @'s color then: e.g. the secondary one in a dash)
    const cos = p.cos || {};
    const col = { look, primary: p.color, secondary: cos.s || look };
    const who = { cos, col };        // their cosmetics, not yours
    const unit = (v) => G.clamp(v, -1, 1);
    try {
      for (const { k, a } of due) {
        if (k === 'u') fx.dust(a[0], a[1], Math.round(G.clamp(a[2], 1, 8)), G.clamp(a[3], -2, 2), who);
        else if (k === 'b') { p.dash = [unit(a[2]), unit(a[3])]; fx.dashBurst(a[0], a[1], p.dash[0], p.dash[1], look, who); }
        else if (k === 't') fx.trail({ x: a[0], y: a[1] + CFG.CELL / 2, w: 0, h: 0, sx: G.clamp(a[2], 0.2, 3), sy: G.clamp(a[3], 0.2, 3), dashDirX: p.dash[0], dashDirY: p.dash[1] }, look, who);
        else if (k === 'x') fx.death(a[0], a[1], col, cos.d);
        else if (k === 'r') fx.spawn(a[0], a[1], col, cos.r);
      }
    } finally { replaying = false; }
  }
  // where p was at time t (seconds), blended between the updates around it
  function place(p, t) {
    const s = p.snaps;
    if (!s.length) { p.rx = null; return; }
    let i = s.length - 1;
    while (i > 0 && s[i].t > t) i--;
    const a = s[i], b = s[i + 1];
    p.dead = a.dead; p.look = a.c; p.tired = a.w; p.facing = a.f || 1;
    if (!b || t <= a.t) { p.rx = a.x; p.ry = a.y; p.sx = a.sx; p.sy = a.sy; p.lean = a.lean; return; }
    const k = Math.min(1, (t - a.t) / (b.t - a.t || 1));
    p.rx = a.x + (b.x - a.x) * k; p.ry = a.y + (b.y - a.y) * k;
    p.sx = a.sx + (b.sx - a.sx) * k; p.sy = a.sy + (b.sy - a.sy) * k; p.lean = a.lean + (b.lean - a.lean) * k;
  }
  function othersIn(key, rm) {
    if (status !== 'on' || !key) return null;
    const out = [];
    for (const p of players.values()) if (p.lv === key && p.r === rm && p.rx != null && !muted.has(p.id)) out.push(p);
    return out;
  }
  function mute(p) {
    if (!players.has(p.id)) return;
    if (muted.delete(p.id)) say('unmuted ' + p.name, K.textDim);
    else { muted.add(p.id); say('muted ' + p.name + ": you won't see their chat or ghost", K.textDim); }
  }
  const isMuted = (p) => muted.has(p.id);
  // out of the game, for a reason in NOPE (an admin's kick where no server can do it: js/passes.js)
  function sentOut(why) { stop(NOPE[why]()); say('an admin removed you from the game', K.warn); }
  // The host can take a player out of the game. The room (server.py, p2p.js) checks who asks.
  const iHost = () => status === 'on' && !!room && room.host > 0 && room.host === myId;
  function kick(p) { if (iHost()) send({ t: 'kick', to: p.id }); }

  // ---------- what we send ----------
  // Levels are matched by content: the game's own by their id (b: main ones, x: mirrored, u: community
  // ones), a tower by its seed (t:), a chase (s:), a room being practiced (p:),
  // a party game's arena (g:), a patch run by its seed (q:),
  // others by a hash of their maps (and the cells' numbers),
  // so two players with the same custom level see each other in it.
  function levelKey(level, key) {
    if (key && /^[buxdtpsgq]:/.test(key)) return key;
    const s = JSON.stringify((level.rooms || []).map(r => (r.nums ? [r.map, r.nums] : r.map)));
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 'h:' + (h >>> 0).toString(36) + s.length.toString(36);
  }
  // in a level right now? (the pause menu and the screens opened from it count)
  function inLevel() {
    const S = G.Play.state, sc = G.Game.scene, cur = G.Game.current;
    if (!S.room || !S.player || !S.netKey || S.done) return false;
    return sc === 'play' || sc === 'pause' || !!(cur && cur.back === 'pause');
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  function myState() {
    if (!inLevel()) { fxOut = []; return { t: 'st', lv: null }; }
    const S = G.Play.state, p = S.player;
    const st = {
      t: 'st', lv: S.netKey, ln: S.level.name, r: S.roomIndex, rn: S.room.name || '',
      x: Math.round(p.exactX * 10) / 10, y: Math.round(p.exactY * 10) / 10,
      s: p.state === 'dead' ? 'x' : p.state[0], d: S.run.deaths,
    };
    if (p.sx !== 1 || p.sy !== 1 || p.lean !== 0) st.q = [r2(p.sx), r2(p.sy), r2(p.lean)];   // squash, stretch, slant
    // your @'s color when it isn't the primary one (after a dash: the secondary color; two dashes:
    // pink), and w when tired: their game flashes it red. (Older games ignore both.)
    const look = p.baseColor(S.world);
    if (look !== myColor()) st.c = look;
    if (p.tired) st.w = 1;
    if (p.facing < 0) st.f = -1;   // facing left (one-sided cosmetics)
    if (fxOut.length) { st.fx = fxOut; fxOut = []; }
    return st;
  }
  // G.Particles calls this for your own effects (dust, dash burst, dash trail, death): they go out
  // with the next update, so the others see them on your ghost.
  function recordFx(kind) {
    if (replaying || status !== 'on' || !inLevel()) return;
    if (fxOut.length >= FX_MAX) fxOut.shift();
    const e = [kind];
    for (let i = 1; i < arguments.length; i++) e.push(r2(+arguments[i] || 0));
    fxOut.push(e);
  }

  function tick(dt) {
    for (let i = feed.length - 1; i >= 0; i--) { feed[i].t -= dt; if (feed[i].t <= 0) feed.splice(i, 1); }
    const t = now();
    if (status === 'connecting' || status === 'reconnecting') {
      if (t - tryStart > GIVE_UP) {
        if (nextServer()) return;
        const was = status === 'reconnecting';
        const nm = serverName();
        stop(was ? 'Lost the connection to the game.'
          : mode === 'p2p' ? 'Could not connect. Check the internet connection, or try again later.'
            : offerP2P() && many() ? capital(nm) + ' is not answering. Try again later, or pick another server.'
              : offerP2P() ? 'The online server is not answering. Try again later, or host peer-to-peer.'
                : 'Could not reach ' + nm + '. Check the internet connection, or try again later.');
        if (was) say('could not get back into the game', K.warn);
        return;
      }
      if (status === 'connecting' && mode === 'server' && !probe.busy && t >= probe.next && siteKnown()) probeServer();
      if (status !== 'off' && !ws && t >= tryAt) openSocket();
      return;
    }
    if (status !== 'on') return;
    if (t - awakeT > KEEP_AWAKE) { awakeT = t; if (mode === 'server') poke(); }
    if (pendingGo && t - pendingGo.t > LEVEL_TIMEOUT) {
      say('no answer from ' + pendingGo.name + ' about their level', K.warn);
      dropAsk();
    }
    for (const p of players.values()) { place(p, t - DELAY); if (p.fxq.length) playFx(p, t - DELAY); }
    if (G.Passes) G.Passes.tick();
    sendT -= dt;
    if (sendT > 0) return;
    sendT = SEND_EVERY;
    const st = myState(), str = JSON.stringify(st);
    // your cosmetics (k: G.Cosmetics.wire()) go along at once when they change (or someone joined),
    // then once a second, so players who come later get them too; older games ignore them
    const k = st.lv ? JSON.stringify(G.Cosmetics.wire()) : '';
    const kNew = !!k && k !== lastK, kDue = !!k && (kNew || t - lastKT >= 1);
    if (str !== lastSent || kNew || t - lastSentT > 1) {      // standing still: only a heartbeat
      lastSent = str; lastSentT = t;
      if (kDue) { st.k = JSON.parse(k); lastK = k; lastKT = t; }
      if (ws && ws.readyState === 1) ws.send(kDue ? JSON.stringify(st) : str);
    }
  }

  // ---------- events, chat, following a friend ----------
  function event(e) { return status === 'on' && send(Object.assign({ t: 'ev' }, e)); }   // (false: it didn't go out)
  function onEvent(m) {
    const p = players.get(m.id);
    if (!p) return;
    if (m.k === 'pass' || m.k === 'order') { if (G.Passes) G.Passes.onEvent(m, p); return; }   // signed: js/passes.js
    if (m.k === 'swing') { G.Hammer.onEvent(m, p); return; }   // the Ban Hammer: js/hammer.js
    if (m.k !== 'finish') { if (G.Party) G.Party.onEvent(m, p); return; }   // emotes, races (js/party.js)
    say(p.name + ' finished ' + (hiddenLevel(p.lv) ? 'something secret' : cleanText(m.ln, 26)) + ' in ' + G.fmtTime(+m.time) + (m.assisted ? ' (assist)' : ''), p.color, 8);
  }
  function chatPrompt() {
    if (status !== 'on' || G.UI.asking()) return;
    chatOpen = true; logScroll = 0; logWheel = 0;
    G.UI.ask('Say:', '', 100, (line) => {
      chatOpen = false;
      if (!line || status !== 'on') return;
      send({ t: 'chat', m: line });
      say(conf().name + ': ' + line, myColor(), 10);
    }, 'send', { key: logKey, wheel: logWheelBy, draw: drawLog });
  }
  // ---------- the history above the chat box: scrolled with the arrows, Page Up/Down, Home/End, the wheel ----------
  // one message as lines LOG_W wide; the lines after the first are indented, as in the feed
  function msgLines(text) {
    const l = G.UI.wrap(text, LOG_W);
    return l.length < 2 ? l : [l[0], ...G.UI.wrap(l.slice(1).join(' '), LOG_W - 2).map(x => '  ' + x)];
  }
  function logLines() {
    const out = [];
    for (const m of log) for (const t of msgLines(m.text)) out.push({ text: t, color: m.color });
    return out;
  }
  const logMax = () => Math.max(0, logLines().length - LOG_ROWS);
  function logBy(d) { logScroll = G.clamp(logScroll + d, 0, logMax()); }
  function logKey(ev) {
    const page = LOG_ROWS - 1;
    const d = { ArrowUp: 1, ArrowDown: -1, PageUp: page, PageDown: -page, Home: 1e6, End: -1e6 }[ev.code];
    if (!d) return false;
    logBy(d);
    return true;
  }
  function logWheelBy(px) {   // 33 px a line (a mouse notch: 3 lines); up goes back in time
    logWheel = Math.sign(logWheel) === Math.sign(px) ? logWheel + px : px;
    const n = Math.trunc(logWheel / 33);
    if (n) { logBy(-n); logWheel -= n * 33; }
  }
  // above the chat box (its top row is boxRow), as wide as it; grows up to LOG_ROWS lines
  function drawLog(boxRow) {
    const lines = logLines();
    if (!lines.length) return;
    const R = G.Render, n = Math.min(LOG_ROWS, lines.length), w = CFG.VIEW_COLS - 4;
    logScroll = G.clamp(logScroll, 0, lines.length - n);
    const top = boxRow - n - 2, first = lines.length - n - logScroll;
    R.box(2, top, w, n + 2, K.textDim);
    for (let i = 0; i < n; i++) R.text(4, top + 1 + i, lines[first + i].text, lines[first + i].color);
    if (first > 0) R.text(w, top + 1, '^', K.textDim);
    if (logScroll > 0) R.text(w, top + n, 'v', K.textDim);
    const cap = lines.length > n ? ' chat   Up/Down scroll ' : ' chat ';
    R.fillCells(4, top, cap.length, 1, K.bg);
    R.text(4, top, cap, K.textDim);
  }
  function where(p) {
    if (!p.lv) return 'in the menus';
    if (hiddenLevel(p.lv)) return 'somewhere secret';
    return (p.ln || 'a level') + ' - ' + (p.rn || 'room ' + (p.r + 1));
  }
  // (The Gauntlet's name isn't given away to someone who hasn't found it)
  const hiddenLevel = (lv) => { const l = G.Levels.byKey(lv); return G.Levels.isSecret(l) && !G.Levels.gauntletVisible(); };
  function play(level, key, netKey, rm) {
    G.Game.setScene('play', { level, key, netKey, startRoom: G.clamp(rm, 0, level.rooms.length - 1) });
  }
  // a level somebody made (an h: key), if it's here: in your own list, or sent to you before
  function customLevel(lv) {
    const mine = G.Custom.list().find(l => levelKey(l, 'c:' + l.id) === lv);
    if (mine) return { level: mine, key: 'c:' + mine.id };
    return received.has(lv) ? { level: received.get(lv), key: 'm:' + lv } : null;
  }
  // Ask p for the level they're in. done (a race): called with { level, key }, or null when it
  // doesn't come; without it you go there (the Multiplayer screen).
  function askFor(p, lv, done) {
    dropAsk();
    pendingGo = { from: p.id, name: p.name, lv, r: p.r, t: now(), done };
    send({ t: 'lvreq', to: p.id, lv });
  }
  function dropAsk() {
    const go = pendingGo;
    pendingGo = null;
    if (go && go.done) go.done(null);
  }
  // Start playing in the level and room where player p is.
  function goTo(p) {
    if (!p.lv) { say(p.name + ' is in the menus right now', K.textDim); return; }
    const own = G.Levels.byKey(p.lv);
    if (own) {
      if (!G.Levels.allowed(own)) { say(p.name + " is in a level you haven't unlocked", K.warn); return; }
      return play(own, p.lv, p.lv, p.r);
    }
    if (/^p:/.test(p.lv)) { say(p.name + ' is practicing one room', K.textDim); return; }
    if (/^g:/.test(p.lv)) { say(p.name + ' is in a party game: join the next round', K.textDim); return; }
    if (/^[tq]:/.test(p.lv)) { say(p.name + ' is in ' + ({ t: 'a tower', q: 'a patch run' })[p.lv[0]] + ': start it from the title screen', K.textDim); return; }
    // (d: a daily challenge, up to 2.0)
    if (/^[bxsd]:/.test(p.lv)) { say(p.name + ' is in a level this version of the game does not have', K.warn); return; }
    const have = customLevel(p.lv);
    if (have) return play(have.level, have.key, p.lv, p.r);
    askFor(p, p.lv);
    say('asking ' + p.name + ' for their level...', K.textDim);
  }
  function onLevelRequest(m) {
    // (one answer per player every half second: a flood of requests must not make us flood the room)
    const p = players.get(m.id);
    if (!p || now() - (p.askedAt || -9) < 0.5) return;
    p.askedAt = now();
    const S = G.Play.state;
    const reply = { t: 'lvdata', to: m.id | 0, lv: m.lv };
    // the main levels are in everyone's game: never sent (that would skip their locks)
    if (typeof m.lv !== 'string' || /^[bxdtpsgq]:/.test(m.lv)) { reply.err = 'not a shared level'; send(reply); return; }
    if (!S.level || S.netKey !== m.lv) { reply.err = 'they moved on'; send(reply); return; }
    reply.level = {
      name: S.level.name,
      rooms: S.level.rooms.map(r => Object.assign({ name: r.name || '', map: r.map },
        r.bottomExit ? { bottomExit: true } : {}, Array.isArray(r.hint) ? { hint: r.hint } : {}, Array.isArray(r.nums) ? { nums: r.nums } : {})),
    };
    const str = JSON.stringify(reply);
    if (str.length > MAX_LEVEL_CHARS) { send({ t: 'lvdata', to: reply.to, lv: m.lv, err: 'level too big to share' }); return; }
    if (ws && ws.readyState === 1) ws.send(str);
  }
  function onLevelData(m) {
    if (!pendingGo || pendingGo.from !== m.id || m.lv !== pendingGo.lv) return;
    const go = pendingGo;
    pendingGo = null;
    const level = openLevel(m, go);
    if (go.done) { go.done(level && { level, key: 'm:' + go.lv }); return; }
    if (!level) return;
    // still waiting on the Multiplayer screen? then go; otherwise don't yank them out of what they're doing
    if (G.Game.scene !== 'multi') { say(go.name + "'s level arrived. Choose them again to go.", K.good); return; }
    play(level, 'm:' + go.lv, go.lv, go.r);
    say('playing ' + go.name + "'s level. Pause > Edit saves a copy.", K.good, 8);
  }
  // the level in an answer, checked and kept; or null, and the player is told why
  function openLevel(m, go) {
    if (m.err || !m.level) { say(go.name + ' could not send it: ' + cleanText(m.err || 'no data', 30), K.warn); return null; }
    let level;
    try { level = G.Editor.sanitize(m.level); } catch (e) { say('their level could not be loaded: ' + e.message, K.warn); return null; }
    const v = G.Level.validateLevel(level);
    if (v.errors.length) { say('their level has a problem: ' + v.errors[0], K.warn); return null; }
    level.name = cleanText(level.name, 28) + ' (shared)';
    received.set(go.lv, level);
    if (received.size > 8) received.delete(received.keys().next().value);
    return level;
  }

  // ---------- drawing ----------
  function say(text, color, secs) {
    text = cleanText(text, 200);
    if (!text) return;
    log.push({ text, color: color || K.text });
    if (log.length > LOG_MAX) log.shift();
    if (chatOpen && logScroll > 0) logScroll += msgLines(text).length;   // scrolled back: the view stays put
    const W = 52;
    while (text) {
      let cut = text.length <= W ? text.length : text.lastIndexOf(' ', W);
      if (cut <= 0) cut = Math.min(W, text.length);
      feed.push({ text: text.slice(0, cut), color: color || K.text, t: secs || 6 });
      const rest = text.slice(cut).trimStart();
      text = rest ? '  ' + rest : '';
    }
    while (feed.length > 6) feed.shift();
  }
  function drawFeed(col, row, max) {
    const R = G.Render;
    const list = max ? feed.slice(-max) : feed;
    list.forEach((f, i) => {
      const a = G.clamp(f.t / 0.6, 0, 1);
      R.fillCells(col, row + i, f.text.length + 2, 1, G.bgA(0.75 * a));
      R.text(col + 1, row + i, f.text, f.color, a);
    });
  }
  // in a level: messages on the left, a small tag at the bottom right (room code, players, chat key)
  function drawHud() {
    const R = G.Render;
    if (!chatOpen) drawFeed(0, CFG.VIEW_TOP + 4);   // (with the chat box open, its history shows them)
    if (status !== 'on' && status !== 'reconnecting') return;
    const chat = G.Binds.get().chat.length ? '  ' + G.Binds.first('chat') + ' chat' : '';
    const tag = status === 'on' ? room.code + '  ' + (players.size + 1) + ' online' + chat : 'reconnecting...';
    const row = CFG.VIEW_TOP + CFG.VIEW_ROWS - 1;
    R.fillCells(CFG.VIEW_COLS - tag.length - 2, row, tag.length + 2, 1, G.bgA(0.7));
    R.textRight(CFG.VIEW_COLS - 1, row, tag, status === 'on' ? K.good : K.warn, 0.8);
  }
  const kind = () => (room.p2p ? 'peer-to-peer' : room.public ? 'public' : 'private');
  function statusText() {
    const t = Math.floor(now() - tryStart);
    if (status === 'on') return 'in ' + room.name + ' (' + kind() + (iHost() ? ', you host' : '') + ') - ' + (players.size + 1) + ' here';
    if (status === 'reconnecting') return 'connection lost - reconnecting... ' + t + 's';
    if (status === 'connecting') {
      const secs = t >= SLOW ? ' ' + t + 's' : '';
      if (mode === 'p2p') return ((ws && ws.phase) || 'connecting') + '...' + secs;
      // the server is slow to answer: a free server that was asleep takes about a minute
      return probe.busy && now() - probe.at >= SLOW ? 'waking up the server (up to a minute)...' + secs : 'connecting...' + secs;
    }
    return 'not in a game';
  }

  return {
    conf, setName, hostKind, setHostKind, p2pOk, lookChanged, myColor, host, join, leave, tick, othersIn, levelKey,
    event, chatPrompt, goTo, customLevel, askFor, where, say, drawFeed, drawHud, statusText, mute, isMuted, iHost, kick, sentOut, recordFx,
    isHost: (p) => !!(room && room.host && p && p.id === room.host),   // (peer-to-peer: the host always has id 1)
    server, refreshGames, gamesText, inviteLink, copyInvite, official, p2pPrefix,
    servers, choices, picked, pickServer, serverName,
    current: () => (status !== 'off' && cur ? cur : picked()),   // the server in use, else the picked one
    protocol: PROTOCOL,
    get mode() { return mode; },
    get connected() { return status === 'on'; },
    get inGame() { return status === 'on' || status === 'reconnecting'; },
    get status() { return status; },
    get error() { return error; },
    get room() { return room; },
    get games() { return games.list; },
    get gamesMax() { return games.max; },
    get players() { return Array.from(players.values()); },
    player: (id) => players.get(id) || null,
    get id() { return myId; },
    get session() { return session; },
    get link() { return link; },
    get feed() { return feed.map(f => f.text); },
    get log() { return log.map(m => m.text); },
  };
})();

// ---------- the Multiplayer screen ----------
(function () {
  const CFG = G.CFG, K = CFG.COLORS, COLS = CFG.VIEW_COLS, ROWS = CFG.SCREEN_ROWS;
  const N = G.Net;
  const R = () => G.Render;
  const COL_L = 8, COL_V = 27, TOP = 3, IP_ROW = 16, BACK_ROW = 17;
  // where the status lines and the list go: below 3 menu rows, 4 (with the Server row: then the
  // list shows 4 rows instead of 5) or 5 (an admin's)
  const LAYOUT = { 3: { status: 7, head: 10, top: 11, rows: 5 }, 4: { status: 8, head: 11, top: 12, rows: 4 }, 5: { status: 9, head: 12, top: 13, rows: 3 } };
  // what Host makes, as left/right on its row switches it (see G.Net.hostKind)
  const KINDS = ['private', 'public', 'p2p'], KIND_LABEL = { private: 'private', public: 'public', p2p: 'peer-to-peer' };

  const scene = {
    enter(arg) {
      this.back = arg.back || 'title';
      const ps = N.players;
      this.sel = N.inGame ? (ps.length ? 'p' + ps[0].id : 'back') : 'host';
      this.idx = 0; this.scroll = 0; this.msg = ''; this.msgT = 0; this.kickArm = 0;
      if (arg.join && !N.join(arg.join, arg.on)) this.flash(N.error);
      N.refreshGames(true);
    },
    leaveTo() {
      if (this.back === 'pause') G.Game.setScene('pause');
      else G.Game.setScene('title');
    },
    flash(m) { this.msg = m; this.msgT = 3.5; },
    items() {
      const st = N.status;
      const list = [{ key: 'name', label: 'Your name', action: () => this.editName() }];
      if (N.inGame) {
        if (N.inviteLink()) list.push({ key: 'invite', label: 'Copy invite link', action: () => N.copyInvite() });
        if (st === 'on' && G.Party && G.Party.canStart()) list.push({ key: 'game', label: 'Invite to a game', action: () => G.Game.setScene('race', { back: 'multi', multiBack: this.back }) });
        list.push({ key: 'leave', label: 'Leave this game', action: () => N.leave() });
        if (st === 'on') for (const p of N.players) list.push({ key: 'p' + p.id, player: p, action: () => N.goTo(p), change: () => N.mute(p) });
      } else {
        // which of the website's online servers (when it has more than one): left/right switches.
        // While connecting it shows the one being tried, and can't be changed.
        const ch = N.choices();
        if (ch.length > 1) {
          const busy = st === 'connecting';
          list.push({ key: 'srv', label: 'Server', toggle: N.current().name.slice(0, 20), width: Math.max(...ch.map(s => Math.min(20, s.name.length))),
            dim: busy || (N.hostKind() === 'p2p' && N.p2pOk()),   // (dim: locked, or Host makes peer-to-peer games)
            change: busy ? null : (d) => N.pickServer(d) });
        }
        if (st === 'connecting') list.push({ key: 'cancel', label: 'Cancel', action: () => N.leave() });
        else if (!N.server()) list.push({ key: 'host', label: 'Host a game', action: () => N.host(false) });   // peer-to-peer: code or link only
        else {
          // a private or public game on the online server, or a peer-to-peer one (if this browser can)
          const kinds = N.p2pOk() ? KINDS : KINDS.slice(0, 2);
          const i = Math.max(0, kinds.indexOf(N.hostKind())), k = kinds[i];
          list.push({ key: 'host', label: 'Host a game', toggle: KIND_LABEL[k],
            change: (d) => N.setHostKind(kinds[(i + d + kinds.length) % kinds.length]),
            action: () => N.host(k === 'public', k === 'p2p') });
        }
        list.push({ key: 'join', label: 'Join with a code', action: () => this.askCode() });
        for (const g of N.games) list.push({ key: 'g' + g.code, game: g, action: () => N.join(g.code) });
      }
      if (G.Cloud && G.Cloud.has('admin')) {
        const row = { key: 'admin', label: 'Admin panel', action: () => G.Game.setScene('admin', { back: 'multi', multiBack: this.back }) };
        const at = list.findIndex(it => it.player || it.game);
        list.splice(at < 0 ? list.length : at, 0, row);     // (with the other menu rows, above the list)
      }
      list.push({ key: 'back', label: 'Back', action: () => this.leaveTo() });
      return list;
    },
    editName() {
      G.UI.ask('Your name:', N.conf().name, 12, (v) => {
        if (v != null && !N.setName(v)) this.flash('A name needs at least one letter or digit.');
      });
    },
    askCode() {
      G.UI.ask('Room code:', '', 8, (v) => {
        if (v && !N.join(v)) this.flash(N.error);
      }, 'join');
    },
    update() {
      if (this.msgT > 0) this.msgT -= CFG.DT;
      if (!N.inGame) N.refreshGames();
      if (G.UI.asking()) return;
      const inp = G.Input.state;
      if (inp.hit.back) { this.leaveTo(); return; }
      // the chat key and an admin's, unless the same press also moves or chooses in this menu (e.g. Enter)
      if (!inp.hit.confirm && !inp.rep.mUp && !inp.rep.mDown && !inp.rep.mLeft && !inp.rep.mRight) {
        if (inp.hit.chat && N.connected) { N.chatPrompt(); return; }
        if (G.Admin.key({ back: 'multi', multiBack: this.back })) return;
      }
      const items = this.items();
      let i = items.findIndex(it => it.key === this.sel);
      if (i < 0) i = Math.min(this.idx, items.length - 1);   // that row went away (a player left, we joined...)
      if (inp.rep.mUp) i = (i + items.length - 1) % items.length;
      if (inp.rep.mDown) i = (i + 1) % items.length;
      const it = items[i];
      this.sel = it.key; this.idx = i;
      if (inp.rep.mUp || inp.rep.mDown || inp.rep.mLeft || inp.rep.mRight || inp.hit.confirm) this.kickArm = 0;
      if (it.player && N.iHost() && inp.events.some(e => e.code === 'Delete')) {   // the host: Delete twice kicks
        if (this.kickArm === it.player.id && this.msgT > 0) { this.kickArm = 0; this.msgT = 0; N.kick(it.player); return; }
        this.kickArm = it.player.id;
        this.flash('Press Delete again to kick ' + it.player.name + '.');
      }
      if (it.change && (inp.rep.mLeft || inp.rep.mRight)) it.change(inp.rep.mRight ? 1 : -1);
      else if (inp.hit.confirm) { if (it.action) it.action(); else if (it.change) it.change(1); }
    },
    // the scrolling list (players in the game, or public games): rows L.top .. L.top + L.rows - 1
    drawList(entries, drawRow) {
      const r = R(), L = this.lay, LIST_TOP = L.top, LIST_ROWS = L.rows;
      const si = entries.findIndex(it => it.key === this.sel);
      if (si >= 0) {
        if (si < this.scroll) this.scroll = si;
        if (si >= this.scroll + LIST_ROWS) this.scroll = si - LIST_ROWS + 1;
      }
      this.scroll = G.clamp(this.scroll, 0, Math.max(0, entries.length - LIST_ROWS));
      entries.slice(this.scroll, this.scroll + LIST_ROWS).forEach((it, i) => {
        const row = LIST_TOP + i, sel = this.sel === it.key;
        r.text(COL_L - 2, row, sel ? '>' : ' ', K.accent);
        drawRow(it, row, sel);
      });
      if (this.scroll > 0) r.text(COLS - 3, LIST_TOP, '^', K.textDim);
      if (this.scroll + LIST_ROWS < entries.length) r.text(COLS - 3, LIST_TOP + LIST_ROWS - 1, 'v', K.textDim);
    },
    draw() {
      const r = R(), c = N.conf(), st = N.status;
      if (this.back === 'pause') r.box(0, 0, COLS, ROWS);
      r.titleCenter(1, 'MULTIPLAYER');
      const items = this.items();
      const L = this.lay = LAYOUT[G.clamp(items.filter(it => !it.player && !it.game && it.key !== 'back').length, 3, 5)];
      let row = TOP;
      for (const it of items) {
        if (it.player || it.game) continue;
        const y = it.key === 'back' ? BACK_ROW : row++;
        const sel = this.sel === it.key;
        r.text(COL_L - 2, y, sel ? '>' : ' ', K.accent);
        r.text(COL_L, y, it.label, sel ? K.accent : it.dim ? K.textDim : K.text);
        if (it.key === 'name') {
          r.text(COL_V, y, c.name, K.text);
          r.text(COL_V + c.name.length + 2, y, '@', N.myColor());
        }
        if (it.toggle) r.text(COL_V, y, '< ' + it.toggle.padEnd(Math.max(12, it.width || 0)) + ' >', sel ? K.text : K.textDim);
      }

      // status: what is going on, or why it didn't work
      let lines, color;
      if (st === 'off') {
        lines = N.error ? [N.error] : N.server() ? ['Host a game, or join one with its code.']
          : ['Host a game, or join one with its code or link.', 'No online server here: games go peer-to-peer.'];
        // a local copy (not the website) never meets the website's players: say so
        if (!N.error && !N.official()) lines = [lines[0], 'Local copy: you can only play other local copies.'];
        color = N.error ? K.warn : K.textDim;
      } else {
        lines = [N.statusText()];
        color = st === 'on' ? K.good : st === 'reconnecting' ? K.warn : K.accent;
      }
      if (N.inGame && N.room) lines.push('friends join with the code ' + N.room.code);
      const wrapped = [].concat(...lines.map(l => G.UI.wrap(l, COLS - 4))).slice(0, 2);
      wrapped.forEach((l, i) => r.textCenter(L.status + i, l, i && N.inGame ? K.accent : color));

      if (N.inGame) {
        const ps = items.filter(it => it.player);
        r.text(4, L.head, st !== 'on' ? '' : ps.length ? 'in this game  (Enter: go where they are)' : 'nobody else here yet', K.textDim);
        this.drawList(ps, (it, y, sel) => {
          const p = it.player, mut = N.isMuted(p);
          r.text(COL_L, y, p.name, mut ? K.textDim : p.color);
          r.text(COL_L + 14, y, (mut ? '(muted)' : (N.isHost(p) ? '(host) ' : '') + N.where(p)).slice(0, COLS - COL_L - 17), sel ? K.text : K.textDim);
        });
      } else if (N.server()) {
        const gs = items.filter(it => it.game);
        const note = N.gamesText();
        const on = N.choices().length > 1 ? ' on ' + N.picked().name.slice(0, 20) : '';   // (each server has its own)
        r.text(4, L.head, 'public games' + on + (gs.length ? '  (Enter: join)' : ''), K.textDim);
        if (note && !gs.length) r.text(COL_L, L.top, note, K.textDim);
        this.drawList(gs, (it, y, sel) => {
          const g = it.game;
          r.text(COL_L, y, g.name, sel ? K.accent : K.text);
          r.text(COL_L + 26, y, g.code, K.textDim);
          r.textRight(COLS - 4, y, g.n + '/' + N.gamesMax, sel ? K.text : K.textDim);
        });
      }
      // peer-to-peer games connect the players' browsers directly, so they can see each other's
      // address: say so while peer-to-peer is what Host would make, and in a peer-to-peer game
      const p2pNext = !N.server() || (N.hostKind() === 'p2p' && N.p2pOk());
      if (st === 'off' ? p2pNext : N.mode === 'p2p') r.textCenter(IP_ROW, "peer-to-peer: players can see each other's IP address", K.textDim);
      N.drawFeed(2, 19, 2);
      if (this.msgT > 0) r.textCenter(21, this.msg.slice(0, COLS - 2), K.warn);
      const sel = items.find(it => it.key === this.sel);
      // the chat key, if one of them works here (Enter chooses in this menu)
      const ck = G.Binds.get().chat.filter(c => c !== 'Enter' && c !== 'NumpadEnter')[0];
      const chat = N.connected && ck ? '   ' + G.Input.keyName(ck) + ' chat' : '';
      r.textCenter(ROWS - 2, sel && sel.key === 'srv' && sel.change ? 'left/right pick a server   Esc back'
        : sel && sel.toggle ? 'Enter host   left/right private, public, p2p   Esc back'
        : sel && sel.player && N.iHost() ? 'Enter go  left/right mute  Del kick' + chat.slice(1) + '  Esc back'
        : sel && sel.player ? 'Enter go there   left/right mute' + chat + '   Esc back' : 'Enter choose' + chat + '   Esc back', K.textDim);
    },
  };

  G.Game.register('multi', scene);
  G.Multi = scene;
})();
