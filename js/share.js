'use strict';
// Sharing a level as a link: the whole level is in the address, after #level= (packed by G.Pack), so no
// server is needed. The editor makes one (S). Whoever opens it is asked first (scene 'shared' below).
//   G.Share.link(level)   a promise of the address, or an error with a message for the player
//   G.Share.start()       looks at the page's address (at boot, and when it changes)
// A link can come from anyone: what's in it is checked like a level received online.
G.Share = (function () {
  const CFG = G.CFG, K = CFG.COLORS;
  const HASH = '#level=';
  const MAX_LINK = 30000;           // letters after #level=
  const MAX_TEXT = 1500000;         // letters once unpacked
  const LONG = 2000;                // some chats cut messages longer than this
  let state = 'none';               // none | busy (unpacking) | ready (to ask)
  let level = null, error = '', turn = 0;

  // { name, rooms } as the editor exports it -> the address on the game's website
  async function link(lv) {
    const text = JSON.stringify(lv), s = text.length > MAX_TEXT ? null : await G.Pack.pack(text);
    if (!s || s.length > MAX_LINK) throw new Error('Too big for a link. E exports it as a file.');
    return CFG.OFFICIAL_SITES[0] + '/' + HASH + s;
  }

  async function read(s) {
    if (s.length > MAX_LINK) throw new Error('it is too long');
    let d;
    try { d = JSON.parse(await G.Pack.unpack(s, MAX_TEXT)); } catch (e) { throw new Error('the link is damaged or cut off'); }
    const lv = G.Editor.sanitize(d), v = G.Level.validateLevel(lv);
    if (v.errors.length) throw new Error(v.errors[0]);
    lv.name = G.toAscii(lv.name).trim().slice(0, 28) || 'a level';
    for (const r of lv.rooms) r.name = G.toAscii(r.name).trim();
    return lv;
  }

  function dropHash() {
    try { if (location.hash.startsWith(HASH)) history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
  }
  function start() {
    const h = String(location.hash || '');
    if (!h.startsWith(HASH)) return Promise.resolve();
    const now = ++turn;             // (another link opened meanwhile: only the last one counts)
    state = 'busy'; level = null; error = '';
    const end = (lv, e) => { if (now !== turn) return; level = lv; error = e; state = 'ready'; };
    return read(h.slice(HASH.length)).then((lv) => end(lv, ''), (e) => end(null, e.message));
  }
  window.addEventListener('hashchange', () => { start(); });
  function done() { state = 'none'; level = null; dropHash(); }

  // the same level in your own list, or null
  const mine = (lv) => { const k = G.Net.levelKey(lv, null); return G.Custom.list().find(l => G.Net.levelKey(l, null) === k) || null; };

  function play(lv) {
    const own = mine(lv), id = G.Net.levelKey(lv, null);
    G.Game.setScene('play', own ? { level: own, key: 'c:' + own.id, startRoom: 0 }
      : { level: Object.assign({}, lv, { name: lv.name + ' (shared)' }), key: 'm:' + id, netKey: id, startRoom: 0 });
  }
  function keep(lv) {
    const own = mine(lv) || G.Custom.create(lv, lv.name);
    G.Game.setScene('select', { mode: 'play', at: 'c:' + own.id });
    if (G.Store.failed() || !G.Store.available()) G.Game.current.flash('Not saved: browser storage is full or blocked.');
  }

  // ---------- the question, over the title screen ----------
  const B = { col: 8, row: 5, w: 40 };
  const scene = {
    enter() {
      this.lv = level; this.error = error; this.t = 0;
      const lv = level, had = !!lv && !!mine(lv);
      this.had = had;
      done();
      const title = () => G.Game.setScene('title');
      this.menu = new G.Menu(lv ? [
        { label: 'Play', action: () => play(lv) },
        { label: had ? 'Show it in your levels' : 'Keep it in your levels', action: () => keep(lv) },
        { label: 'No thanks', action: title },
      ] : [{ label: 'Continue', action: title }]);
    },
    update() {
      this.t += CFG.DT;
      if (state === 'ready') { this.enter(); return; }     // (another link)
      if (G.Input.state.hit.back) { G.Game.setScene('title'); return; }
      if (this.t > 0.2) this.menu.update();
    },
    draw() {
      const R = G.Render, lv = this.lv, x = B.col + 3;
      const n = lv ? lv.rooms.length : 0, stars = lv ? G.Level.countCollectibles(lv) : 0;
      const lines = lv ? [['Someone shared a level with you:', K.textDim], [lv.name, K.accent],
        [n + (n === 1 ? ' room' : ' rooms') + (stars ? ', ' + stars + ' *' : ''), K.text]].concat(this.had ? [['You have this one already.', K.textDim]] : [])
        : [["This level can't be opened:", K.warn]].concat(G.UI.wrap(this.error, B.w - 6).slice(0, 3).map(l => [l, K.text]));
      R.box(B.col, B.row, B.w, lines.length + this.menu.items.length + 5, K.accent);
      R.caption(B.row, ' SHARED LEVEL ');
      lines.forEach(([s, c], i) => R.text(x, B.row + 2 + i, s, c));
      this.menu.draw(B.row + 3 + lines.length, B.w - 10);
    },
  };
  G.Game.register('shared', scene);

  return {
    link, start, read, LONG,
    get busy() { return state === 'busy'; },
    get ready() { return state === 'ready'; },
  };
})();
