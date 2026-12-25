'use strict';
// Peer-to-peer games: how multiplayer works when there is no online server, or it can't be
// reached. The host's own browser is the room: it does what server.py does for one game (numbers
// the players, passes their messages on), and the other players connect straight to it over
// WebRTC. A free public matchmaker (PeerJS's, CFG.P2P_SIGNAL) only introduces them: it carries a
// few setup messages, never names, chat or positions. Nobody needs an account or a server.
//
// G.P2P.open(what) returns an object shaped like the WebSocket to server.py (readyState, send,
// close, onopen / onmessage / onclose) that speaks the same messages, so net.js treats both alike.
//   what: { host: true, name }           start a new game under a fresh 5-character code
//         { code }                       join that game
//         { code, remake: true, rname }  get back into a game after losing it: take over as its
//                                        host if nobody hosts it any more, else join whoever does
// Extra fields on the returned object: phase (what it is doing, for the screen), unreachable
// (the matchmaker could not be reached), hostLeft (the host left on purpose).
G.P2P = (function () {
  const CFG = G.CFG;
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // as server.py: no 0/O, 1/I
  const CODE_LEN = 5;               // online-server codes have 4: the length says which kind a code is
  const LOWER = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const MAX_PER_ROOM = 16, MAX_PENDING = 8;
  const MAX_FRAME = 512 * 1024, MAX_SMALL = 4096, MAX_BACKLOG = 2 * 1024 * 1024;   // as server.py
  const RATE = 60, BURST = 120;     // messages a second per player, and the slack on top (as server.py)
  const PIECE = 16000;              // long messages (shared levels) are sent in pieces this big
  const RELAYED = new Set(['st', 'ev', 'chat', 'lvreq', 'lvdata']);
  const DEFAULT_COLOR = '#e8e8e8';
  const BYE = '{"t":"bye"}';        // the host is leaving on purpose
  // seconds
  const T_SIGNAL = 10;              // to get through to the matchmaker
  const T_ANSWER = 10;              // for the host to answer
  const T_LINK = 20;                // for the connection itself, once answered
  const T_HELLO = 20;               // for a new player to say hello
  const T_DOWN = 10;                // a connection stuck "disconnected" this long is given up on
  const BEAT = 5;                   // the matchmaker drops connections it doesn't hear from
  // the matchmaker only passes on setup messages shaped like those of the PeerJS library
  const UA = navigator.userAgent || '';
  const BROWSER = /firefox/i.test(UA) ? 'firefox' : /chrome|chromium|crios|edg/i.test(UA) ? 'chrome' : /safari/i.test(UA) ? 'safari' : 'Unsupported';

  const supported = typeof RTCPeerConnection === 'function' && typeof WebSocket === 'function' &&
    !!(window.crypto && crypto.getRandomValues);
  const now = () => performance.now() / 1000;
  const cleanText = (s, n) => String(s == null ? '' : s).replace(/[^\x20-\x7e]/g, '').trim().slice(0, n);
  const cleanColor = (c) => (/^#[0-9a-f]{6}$/i.test(String(c)) ? String(c).toLowerCase() : DEFAULT_COLOR);
  function rand(n, chars) {
    const a = new Uint32Array(n);
    crypto.getRandomValues(a);
    let s = '';
    for (let i = 0; i < n; i++) s += chars[a[i] % chars.length];
    return s;
  }
  const newCode = () => rand(CODE_LEN, CODE_CHARS);
  const signalUrl = () => G.devParam('signal') || CFG.P2P_SIGNAL;   // ?signal= is for testing only
  const newPc = () => new RTCPeerConnection({ iceServers: CFG.P2P_ICE || [] });
  const closePc = (pc) => { try { pc.close(); } catch (e) { /* ignore */ } };
  const cand = (c) => (c.toJSON ? c.toJSON() : { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex });
  // ICE candidates can arrive before the other side's description is set: keep them until then
  function flush(p) {
    if (!p.ready) return;
    for (const c of p.queue.splice(0)) p.pc.addIceCandidate(c).catch(() => {});
  }

  // ---------- the matchmaker: one connection to it, registered under the name id ----------
  // on: { open(), message(m), fail(why) }; why: 'taken' (someone else has that name),
  // 'unreachable' (never got through) or 'lost' (it dropped later).
  function Signal(id, token, on) {
    let ws = null, beat = 0, timer = 0, ok = false, over = false;
    const self = {
      send(type, dst, payload) {
        if (!over && ws && ws.readyState === 1) { try { ws.send(JSON.stringify({ type, dst, payload })); } catch (e) { /* closing */ } }
      },
      close() {
        if (over) return;
        over = true; clearInterval(beat); clearTimeout(timer);
        if (ws) { try { ws.close(); } catch (e) { /* ignore */ } }
      },
    };
    const fail = (why) => { if (!over) { self.close(); on.fail(why); } };
    const url = signalUrl();
    try {
      ws = new WebSocket(url + (url.includes('?') ? '&' : '?') + 'id=' + encodeURIComponent(id) + '&token=' + token);
    } catch (e) { setTimeout(() => fail('unreachable'), 0); return self; }
    timer = setTimeout(() => fail('unreachable'), T_SIGNAL * 1000);
    ws.onmessage = (e) => {
      if (over || typeof e.data !== 'string') return;
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'OPEN' && !ok) {
        ok = true; clearTimeout(timer);
        beat = setInterval(() => self.send('HEARTBEAT'), BEAT * 1000);
        on.open();
      } else if (m.type === 'ID-TAKEN') fail('taken');
      else if (m.type === 'ERROR') fail(ok ? 'lost' : 'unreachable');
      else if (ok) on.message(m);
    };
    ws.onclose = () => fail(ok ? 'lost' : 'unreachable');
    return self;
  }

  // ---------- a data channel carrying whole messages of any size ----------
  // Long ones go in pieces: '>' + piece for all but the last, '.' + piece for the last.
  // on: { message(text), close(), frame() (optional: false = too many, hang up) }
  function Pipe(dc, on) {
    let buf = '', shut = false;
    function kill() {
      if (shut) return;
      shut = true; buf = '';
      try { dc.close(); } catch (e) { /* ignore */ }
      on.close();
    }
    dc.onmessage = (e) => {
      if (shut || typeof e.data !== 'string') return;
      if (on.frame && !on.frame()) { kill(); return; }
      const d = e.data;
      if (d[0] === '>') {
        buf += d.slice(1);
        if (buf.length > MAX_FRAME) kill();
        return;
      }
      let msg = d;
      if (d[0] === '.') { msg = buf + d.slice(1); buf = ''; }
      if (msg.length > MAX_FRAME) { kill(); return; }
      on.message(msg);
    };
    dc.onclose = kill;
    return {
      send(s) {
        if (shut || dc.readyState !== 'open') return;
        if (dc.bufferedAmount + s.length > MAX_BACKLOG) { kill(); return; }   // they stopped taking anything in
        try {
          if (s.length <= PIECE && s[0] !== '>' && s[0] !== '.') { dc.send(s); return; }
          for (let i = 0; i < s.length; i += PIECE) dc.send((i + PIECE < s.length ? '>' : '.') + s.slice(i, i + PIECE));
        } catch (e) { kill(); }
      },
      close: kill,
    };
  }

  // ---------- one game: hosting it, or connected to its host ----------
  function open(what) {
    const L = { readyState: 0, onopen: null, onmessage: null, onclose: null, phase: '', unreachable: false, hostLeft: false };
    // our names on the matchmaker (it's shared with other apps): 'textscape-v2-' on the website,
    // 'textscape-local-v2-' on local copies, so the two never find each other (net.js p2pPrefix)
    const PREFIX = G.Net.p2pPrefix();
    const token = rand(16, LOWER);
    const timers = new Set();
    let over = false, sig = null;
    let room = null;                // hosting: { code, name, members: Map id -> member, nextId }
    let me = null;                  // hosting: our own player, as a member of the room
    const peers = new Map();        // hosting: matchmaker name -> { pc, cid, ready, queue, member }
    let guest = null;               // joining: { pc, cid, ready, queue, answered, pipe }

    function later(secs, fn) {
      const t = setTimeout(() => { timers.delete(t); if (!over) fn(); }, secs * 1000);
      timers.add(t);
    }
    const fire = (fn) => Promise.resolve().then(fn);   // never from inside a call into us
    function toUs(text) { fire(() => { if (L.onmessage) L.onmessage({ data: text }); }); }
    function up() {
      if (over || L.readyState === 1) return;
      L.readyState = 1; L.phase = '';
      fire(() => { if (L.onopen) L.onopen(); });
    }
    // Give up. why: shown the way server.py refuses (a 'nope'), unless we are only reconnecting:
    // then net.js just tries again.
    function end(why) {
      if (over) return;
      if (why && !what.remake) toUs(JSON.stringify({ t: 'nope', why }));
      shut(false);
    }
    function shut(bye) {
      if (over) return;
      over = true; L.readyState = 3;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      if (sig) sig.close();
      if (guest) { if (guest.pipe) guest.pipe.close(); closePc(guest.pc); }
      for (const p of peers.values()) {
        if (p.member && bye) {          // say goodbye first, so they know to carry on without us
          p.member.pipe.send(BYE);
          p.member.pipe.close();
          setTimeout(() => closePc(p.pc), 1000);
        } else closePc(p.pc);
      }
      peers.clear();
      fire(() => { if (L.onclose) L.onclose({}); });
    }
    L.send = (text) => {
      if (over || L.readyState !== 1) return;
      if (room) handle(me, String(text));
      else if (guest && guest.pipe) guest.pipe.send(String(text));
    };
    L.close = () => shut(true);

    function watch(pc, dead) {
      let down = false;
      const check = () => {
        const s = pc.connectionState || pc.iceConnectionState;
        if (s === 'failed' || s === 'closed') dead();
        else if (s === 'disconnected') {
          if (!down) {
            down = true;
            later(T_DOWN, () => {
              down = false;
              if ((pc.connectionState || pc.iceConnectionState) === 'disconnected') dead();
            });
          }
        }
      };
      pc.onconnectionstatechange = check;
      pc.oniceconnectionstatechange = check;
    }

    // ----- hosting -----
    // Register with the matchmaker as the code's host. A new game takes another code when that
    // one is in use; when reconnecting, a taken code means someone already took over: join them.
    function claim(code, retries) {
      L.phase = what.remake ? 'reconnecting' : 'starting a peer-to-peer game';
      sig = Signal(PREFIX + code, token, {
        open() {
          room = { code, name: cleanText(what.rname, 24) || (cleanText(what.name, 12) + "'s game").slice(0, 24), members: new Map(), nextId: 1 };
          me = { local: true, id: 0, name: '', color: DEFAULT_COLOR, inRoom: false, send: toUs };
          up();
        },
        message: hostSignal,
        fail(why) {
          if (room) lostSignal(code, why);
          else if (why !== 'taken') { L.unreachable = true; end(''); }
          else if (retries > 0) claim(newCode(), retries - 1);
          else if (what.remake) join();
          else end('busy');
        },
      });
    }
    // Lost the matchmaker while hosting. The game goes on (its players are connected straight to
    // us), but newcomers couldn't find it, so get back on.
    function lostSignal(code, why) {
      if (why === 'taken') { shut(true); return; }   // someone else has taken the game over: go and join them
      later(3, () => {
        sig = Signal(PREFIX + code, token, { open() {}, message: hostSignal, fail: (w) => lostSignal(code, w) });
      });
    }
    function hostSignal(m) {
      const src = typeof m.src === 'string' ? m.src : '';
      if (!src.startsWith(PREFIX)) return;
      const p = m.payload || {};
      const peer = peers.get(src);
      if (m.type === 'OFFER' && p.sdp && typeof p.sdp.sdp === 'string' && typeof p.connectionId === 'string') {
        if (peer && peer.cid === p.connectionId) return;
        if (peer) dropPeer(src, peer);       // they started over
        let pending = 0;
        for (const q of peers.values()) if (!q.member) pending++;
        if (pending < MAX_PENDING) acceptOffer(src, p);
      } else if (m.type === 'CANDIDATE' && peer && peer.cid === p.connectionId && p.candidate) {
        peer.queue.push(p.candidate);
        flush(peer);
      }
    }
    function acceptOffer(src, p) {
      const pc = newPc();
      const peer = { pc, cid: p.connectionId, ready: false, queue: [], member: null };
      peers.set(src, peer);
      pc.onicecandidate = (e) => {
        if (e.candidate && sig) sig.send('CANDIDATE', src, { candidate: cand(e.candidate), type: 'data', connectionId: peer.cid });
      };
      watch(pc, () => dropPeer(src, peer));
      pc.ondatachannel = (e) => {
        const dc = e.channel;
        if (dc.readyState === 'open') addGuest(src, peer, dc);
        else dc.onopen = () => addGuest(src, peer, dc);
      };
      pc.setRemoteDescription({ type: 'offer', sdp: p.sdp.sdp })
        .then(() => { peer.ready = true; flush(peer); return pc.createAnswer(); })
        .then((a) => pc.setLocalDescription(a))
        .then(() => { if (sig) sig.send('ANSWER', src, { sdp: { type: 'answer', sdp: pc.localDescription.sdp }, type: 'data', connectionId: peer.cid }); })
        .catch(() => dropPeer(src, peer));
      later(T_ANSWER + T_LINK, () => { if (!peer.member) dropPeer(src, peer); });
    }
    function addGuest(src, peer, dc) {
      if (over || peer.member || peers.get(src) !== peer) return;
      const m = peer.member = {
        id: 0, name: 'player', color: DEFAULT_COLOR, inRoom: false, gone: false, tokens: BURST, at: now(), pipe: null,
        drop: () => dropPeer(src, peer),
      };
      m.pipe = Pipe(dc, {
        frame() {                       // rate limit, as server.py
          const t = now();
          m.tokens = Math.min(BURST, m.tokens + (t - m.at) * RATE);
          m.at = t;
          return --m.tokens >= 0;
        },
        message: (text) => handle(m, text),
        close: m.drop,
      });
      m.send = (text) => m.pipe.send(text);
      later(T_HELLO, () => { if (!m.inRoom) m.drop(); });
    }
    function dropPeer(src, peer) {
      if (over) return;                 // closing everything anyway (see shut)
      if (peers.get(src) === peer) peers.delete(src);
      const m = peer.member;
      if (m && !m.gone) {
        m.gone = true;
        m.pipe.close();
        if (!over) leaveRoom(m);
      }
      closePc(peer.pc);
    }

    // What server.py does for its rooms, for this one game.
    const info = (m) => ({ id: m.id, name: m.name, color: m.color });
    function cast(obj, except) {
      const text = JSON.stringify(obj);
      for (const o of room.members.values()) if (o !== except) o.send(text);
    }
    function hello(m, msg) {
      m.name = cleanText(msg.name, 12) || m.name;
      m.color = cleanColor(msg.color);
      if (m.inRoom) { cast(Object.assign({ t: 'name' }, info(m)), m); return; }
      let why = '';
      if (msg.v !== G.Net.protocol) why = 'old';
      else if (!m.local && room.members.size >= MAX_PER_ROOM) why = 'full';
      if (why) { refuse(m, why); return; }
      m.id = room.nextId++;
      const others = Array.from(room.members.values(), info);
      room.members.set(m.id, m);
      m.inRoom = true;
      m.send(JSON.stringify({ t: 'welcome', v: G.Net.protocol, id: m.id, room: room.code, public: false, name: room.name, players: others }));
      cast(Object.assign({ t: 'join' }, info(m)), m);
    }
    function handle(m, text) {
      let msg;
      try { msg = JSON.parse(text); } catch (e) { return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      const t = msg.t;
      if (m.kicked) return;             // (the connection closes in a moment: no hello lets them back in)
      if (t === 'hello') { hello(m, msg); return; }
      if (t === 'kick') { if (m.local) kick(msg.to); return; }   // only the host, whose browser this is
      if (!m.inRoom || !RELAYED.has(t)) return;
      if (t !== 'lvdata' && text.length > MAX_SMALL) return;
      if (t === 'chat') {
        const line = cleanText(msg.m, 100);
        if (!line) return;
        msg = { t: 'chat', m: line };
      }
      msg.id = m.id;
      const to = msg.to;
      delete msg.to;
      if (to == null) { cast(msg, m); return; }
      const target = Number.isInteger(to) ? room.members.get(to) : null;
      if (target) target.send(JSON.stringify(msg));
    }
    function leaveRoom(m, why) {
      if (!m.inRoom) return;
      m.inRoom = false;
      room.members.delete(m.id);
      cast(why ? { t: 'leave', id: m.id, why } : { t: 'leave', id: m.id });
    }
    function kick(to) {
      const m = Number.isInteger(to) ? room.members.get(to) : null;
      if (!m || m.local) return;
      m.kicked = true;
      leaveRoom(m, 'kicked');
      refuse(m, 'kicked');
    }
    function refuse(m, why) {
      m.send(JSON.stringify({ t: 'nope', why }));
      later(0.5, () => { if (m.drop) m.drop(); });   // let the answer get there first
    }

    // ----- joining -----
    function join() {
      L.phase = 'looking for the game';
      const hostId = PREFIX + what.code;
      sig = Signal(PREFIX + 'g-' + rand(12, LOWER), token, {
        open: () => offer(hostId),
        message: (m) => guestSignal(hostId, m),
        // couldn't get through, or it dropped mid-way, or our random name clashed: net.js tries again
        fail(why) {
          if (why === 'unreachable') L.unreachable = true;
          end('');
        },
      });
    }
    function offer(hostId) {
      const cid = 'dc_' + rand(10, LOWER);
      const pc = newPc();
      const g = guest = { pc, cid, ready: false, queue: [], answered: false, pipe: null };
      const dc = pc.createDataChannel('textscape', { ordered: true });
      pc.onicecandidate = (e) => {
        if (e.candidate && sig) sig.send('CANDIDATE', hostId, { candidate: cand(e.candidate), type: 'data', connectionId: cid });
      };
      watch(pc, () => { if (L.readyState === 1) shut(false); else end(g.answered ? 'blocked' : 'no-room'); });
      dc.onopen = () => {
        if (over) return;
        g.pipe = Pipe(dc, {
          message: (text) => { if (text === BYE) L.hostLeft = true; else toUs(text); },
          close: () => shut(false),
        });
        sig.close();                    // connected: the matchmaker isn't needed any more
        sig = null;
        up();
      };
      pc.createOffer()
        .then((o) => pc.setLocalDescription(o))
        .then(() => {
          if (sig) sig.send('OFFER', hostId, { sdp: { type: 'offer', sdp: pc.localDescription.sdp }, type: 'data', connectionId: cid,
            label: cid, reliable: true, serialization: 'json', browser: BROWSER });
        })
        .catch(() => end('blocked'));
      later(T_ANSWER, () => { if (!g.answered) end('no-room'); });
    }
    function guestSignal(hostId, m) {
      const g = guest;
      if (!g || m.src !== hostId) return;
      if (m.type === 'EXPIRE') { if (!g.answered) end('no-room'); return; }   // nobody has that code
      const p = m.payload || {};
      if (p.connectionId !== g.cid) return;
      if (m.type === 'ANSWER' && !g.answered && p.sdp && typeof p.sdp.sdp === 'string') {
        g.answered = true;
        L.phase = 'connecting to the host';
        g.pc.setRemoteDescription({ type: 'answer', sdp: p.sdp.sdp })
          .then(() => { g.ready = true; flush(g); })
          .catch(() => end('blocked'));
        later(T_LINK, () => { if (L.readyState !== 1) end('blocked'); });
      } else if (m.type === 'CANDIDATE' && p.candidate) {
        g.queue.push(p.candidate);
        flush(g);
      }
    }

    if (what.host) claim(newCode(), 5);
    else if (what.remake) claim(what.code, 0);
    else join();
    return L;
  }

  const isCode = (c) => typeof c === 'string' && c.length === CODE_LEN;
  return { open, supported, isCode, CODE_LEN };
})();
