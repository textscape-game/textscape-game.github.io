'use strict';
// In-browser level editor. Edits custom levels (saved automatically to localStorage).
G.Editor = (function () {
  const CFG = G.CFG, K = CFG.COLORS, COLS = CFG.VIEW_COLS, VROWS = CFG.VIEW_ROWS, VTOP = CFG.VIEW_TOP;
  const MAX_W = 400, MAX_H = 200, MAX_CELLS = 600000;   // (cells: of all rooms of a level that comes from outside)
  // The view: camX/camY is the map cell (fractions allowed) at the view's top-left, and each map
  // cell is drawn zoom times its normal size. The camera may go MARGIN cells past the room's edges.
  const MAX_ZOOM = 2, ZOOM_STEP = Math.pow(2, 1 / 4), MARGIN = 3;
  const WHEEL_STEP = 50;   // wheel movement (pixels) per zoom step; a mouse notch is about 100
  const WIND = CFG.OBJ.WIND_FORCE, isWind = (ch) => ch === 'u' || ch === '{' || ch === '}';
  const isKey = (ch) => ch === 'k' || ch === '=', std = (ch) => G.Level.numStd(ch);   // (std: the number that isn't written down; 0: none, or a portal)
  const E = {
    level: null, ri: 0, camX: 0, camY: 0, zoom: 1, brush: '#',
    grid: null, nums: null,        // the room's cells, and their numbers (0: none): a portal's link, the wind's force, a key's or key door's group
    force: WIND,                   // the force the wind brushes paint with
    group: 1,                      // the group the key and key door brushes paint with
    hand: null,                    // the portal waiting to be linked: { cx, cy }
    undo: [], redo: [], msg: '', msgT: 0, msgErr: false,
    help: 0,                       // the help page that's open (1 is the first), or 0
    mouse: { col: -1, row: -1 },   // where the mouse is, in screen cells (with fractions)
    drag: null, delArm: 0,
    pick: null,                    // the tile group whose list is open (a number key picks from it), or null
    ver: 0,                        // goes up whenever the map changes (the zoomed-out map is redrawn then)
    wheel: 0,                      // small wheel movements (trackpads) add up here
  };
  const R = () => G.Render;

  // ---------- data ----------
  function room() { return E.level.rooms[E.ri]; }
  function roomW() { return E.grid[0] ? E.grid[0].length : 0; }
  function roomH() { return E.grid.length; }
  function loadGrid() {
    const map = room().map;
    let w = 0;
    for (const r of map) w = Math.max(w, r.length);
    E.grid = map.map(r => r.padEnd(w, ' ').split('').map(c => (G.isLegend(c) ? c : ' ')));
    E.nums = map.map(() => new Array(w).fill(0));
    for (const [k, n] of G.Level.readNums(room())) { const [x, y] = k.split(','); E.nums[y][x] = n; }
    E.hand = null;
    cleanLinks();
    E.ver++;
    clampCam();
  }
  function syncGrid() {
    room().map = E.grid.map(r => r.join(''));
    G.Level.setNums(room(), G.Level.writeNums(E.grid, (x, y) => E.nums[y][x]));
  }
  function save() {
    syncGrid(); G.Custom.put(E.level);
    if (room().nums && room().nums.length >= G.Level.MAX_NUMS) flash('Too many bits of wind with their own force: some are lost.', true);
  }
  function snapshot() { syncGrid(); return JSON.stringify({ rooms: E.level.rooms, ri: E.ri }); }
  function pushUndo() {
    E.undo.push(snapshot());
    if (E.undo.length > 150) E.undo.shift();
    E.redo.length = 0;
    lastArea = null;   // (the next change of a wind's force is a step of its own)
  }
  function restore(s) {
    const o = JSON.parse(s);
    E.level.rooms = o.rooms;
    E.ri = G.clamp(o.ri, 0, E.level.rooms.length - 1);
    loadGrid();
    save();
  }
  function undo() {
    if (!E.undo.length) return flash('Nothing to undo.');
    E.redo.push(snapshot());
    restore(E.undo.pop());
    flash('Undo.');
  }
  function redo() {
    if (!E.redo.length) return flash('Nothing to redo.');
    E.undo.push(snapshot());
    restore(E.redo.pop());
    flash('Redo.');
  }
  function flash(m, err) { E.msg = m; E.msgT = 3.5; E.msgErr = !!err; }

  // ---------- view: camera and zoom ----------
  // the zoom that shows the whole room, with MARGIN cells around it
  function fitZoom() { return Math.min(1, COLS / (roomW() + 2 * MARGIN), VROWS / (roomH() + 2 * MARGIN)); }
  // On each axis: a room smaller than the view is centered; a bigger one can be scrolled until
  // MARGIN cells past its edge.
  function clampCam() {
    E.zoom = G.clamp(E.zoom, fitZoom(), MAX_ZOOM);
    const axis = (cam, size, view) => (size + 2 * MARGIN <= view ? (size - view) / 2 : G.clamp(cam, -MARGIN, size - view + MARGIN));
    E.camX = axis(E.camX, roomW(), COLS / E.zoom);
    E.camY = axis(E.camY, roomH(), VROWS / E.zoom);
  }
  function mouseOnMap() {
    const m = E.mouse;
    return m.row >= VTOP && m.row < VTOP + VROWS && m.col >= 0 && m.col < COLS;
  }
  // Zoom to z, keeping the map point under the mouse (or the view's middle) where it is.
  function zoomTo(z) {
    const a = mouseOnMap() ? E.mouse : { col: COLS / 2, row: VTOP + VROWS / 2 };
    const wx = E.camX + a.col / E.zoom, wy = E.camY + (a.row - VTOP) / E.zoom;
    E.zoom = G.clamp(z, fitZoom(), MAX_ZOOM);
    E.camX = wx - a.col / E.zoom;
    E.camY = wy - (a.row - VTOP) / E.zoom;
    clampCam();
  }
  // one step in (dir 1) or out (-1); steps are 2^(n/4): 100%, 84%, 71%, 59%, 50%...
  function zoomStep(dir) {
    const n = Math.log2(E.zoom) * 4;
    zoomTo(Math.pow(2, (dir > 0 ? Math.floor(n + 1e-6) + 1 : Math.ceil(n - 1e-6) - 1) / 4));
  }
  // Z: the whole room, or back to 100% (on whole cells, like the screen grid)
  function zoomFitToggle() {
    if (Math.abs(E.zoom - fitZoom()) < 1e-6 && fitZoom() < 1) {
      zoomTo(1);
      E.camX = Math.round(E.camX); E.camY = Math.round(E.camY);
      clampCam();
    } else {
      zoomTo(fitZoom());
    }
  }

  // n: the cell's number (left out: none)
  function setCell(cx, cy, ch, n) {
    if (!(cy >= 0 && cy < roomH() && cx >= 0 && cx < roomW())) return;
    E.ver++;
    if (ch === '@') {
      for (const row of E.grid) for (let x = 0; x < row.length; x++) if (row[x] === '@') row[x] = ' ';
    }
    const linked = E.grid[cy][cx] === 'O' && E.nums[cy][cx];
    E.grid[cy][cx] = ch;
    E.nums[cy][cx] = n || 0;
    if (linked) cleanLinks();   // (its partner is alone now)
  }
  function line(x0, y0, x1, y1, ch, n) {
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    for (;;) {
      setCell(x0, y0, ch, n);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
  }
  function fillRect(a, b, ch, n) {
    const x0 = Math.min(a.cx, b.cx), x1 = Math.max(a.cx, b.cx), y0 = Math.min(a.cy, b.cy), y1 = Math.max(a.cy, b.cy);
    if (ch === '@') { setCell(b.cx, b.cy, '@'); return; }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setCell(x, y, ch, n);
  }
  const brushNum = (ch) => (isWind(ch) ? E.force : isKey(ch) ? E.group : 0);   // the number a brush paints
  function stepBrush(d) { if (isKey(E.brush)) E.group = G.clamp(E.group + d, 1, 9); else E.force = G.clamp(E.force + d, 1, 9); }

  // ---------- portals ----------
  // Two portals with the same number are linked. A link has always two: whatever takes one away
  // (painting over it, cutting the room) leaves the other without a number.
  function portals() {
    const out = [];
    E.grid.forEach((row, y) => { for (let x = row.indexOf('O'); x >= 0; x = row.indexOf('O', x + 1)) out.push({ cx: x, cy: y, n: E.nums[y][x] }); });
    return out;
  }
  function cleanLinks() {
    const count = {}, all = portals();
    for (const p of all) count[p.n] = (count[p.n] || 0) + 1;
    for (const p of all) if (p.n && count[p.n] !== 2) E.nums[p.cy][p.cx] = 0;
  }
  // the smallest number no link has (so the colors stay different), 0: all are used
  function freeLink(all) {
    const used = new Set(all.map(p => p.n)), max = G.Level.numMax('O');
    for (let n = 1; n <= max; n++) if (!used.has(n)) return n;
    return 0;
  }
  // links two portals; the ones they were linked to are left alone
  function link(a, b) {
    const na = E.nums[a.cy][a.cx], nb = E.nums[b.cy][b.cx], all = portals(), n = na || nb || freeLink(all);
    if (!n) return flash('No more links: ' + G.Level.numMax('O') + ' in a room is the most.', true);
    for (const p of all) if (p.n && (p.n === na || p.n === nb)) E.nums[p.cy][p.cx] = 0;
    E.nums[a.cy][a.cx] = E.nums[b.cy][b.cx] = n;
    E.ver++;
  }
  // the portal in hand, if it's still there and the portal brush too
  function inHand() {
    const h = E.hand;
    if (h && !(E.brush === 'O' && E.grid[h.cy] && E.grid[h.cy][h.cx] === 'O')) E.hand = null;
    return E.hand;
  }
  // the portal without a link that a new one at c would be linked to: the nearest
  function alone(c, all) {
    const d = (p) => Math.hypot(p.cx - c.cx, (p.cy - c.cy) * CFG.ASPECT);
    return all.filter(p => !p.n && !(p.cx === c.cx && p.cy === c.cy)).reduce((a, p) => (!a || d(p) < d(a) ? p : a), null);
  }
  // A click with the portal brush: on a portal, it's taken in hand, or linked to the one in hand;
  // anywhere else, a new one, linked to the one in hand or to one without a link.
  function clickPortal(c) {
    const h = inHand();
    if (E.grid[c.cy][c.cx] === 'O') {
      E.hand = h ? null : c;
      E.msgT = 0;
      if (h) linkHand(h, c);
      return;
    }
    pushUndo();
    const to = h || alone(c, portals());
    setCell(c.cx, c.cy, 'O');
    if (to) link(to, c);
    E.hand = null;
    save();
  }
  function linkHand(h, c) {
    const n = E.nums[h.cy][h.cx];
    if ((h.cx === c.cx && h.cy === c.cy) || (n && n === E.nums[c.cy][c.cx])) return;   // itself, or its partner: nothing to do
    if (!n && !E.nums[c.cy][c.cx] && !freeLink(portals())) { link(h, c); return; }   // (only says that there are no more)
    pushUndo();
    link(h, c);
    save();
  }

  // ---------- the numbers of wind, keys and key doors ----------
  // Marks the cells connected to (cx, cy) that are the same block with the same number, and lists
  // them (y * w + x) in cells from index at on; returns the end of that list.
  function flood(cx, cy, seen, cells, at) {
    const w = roomW(), h = roomH(), ch = E.grid[cy][cx], f = E.nums[cy][cx] || std(ch);
    let end = at;
    const add = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x] || E.grid[y][x] !== ch || (E.nums[y][x] || std(ch)) !== f) return;
      seen[y * w + x] = 1;
      cells[end++] = y * w + x;
    };
    add(cx, cy);
    for (let i = at; i < end; i++) {
      const x = cells[i] % w, y = (cells[i] - x) / w;
      add(x + 1, y); add(x - 1, y); add(x, y + 1); add(x, y - 1);
    }
    return end;
  }
  // every area of wind, keys or key doors: { ch, n: its number, size, cx, cy: its cell nearest to the middle } (worked out again when the map changes)
  let areas = { ver: -1, list: [] };
  function numAreas() {
    if (areas.ver === E.ver) return areas.list;
    const w = roomW(), list = [], seen = new Uint8Array(w * roomH()), cells = new Int32Array(w * roomH());
    let end = 0;
    E.grid.forEach((row, y) => {
      for (let x = 0; x < w; x++) {
        if (!std(row[x]) || seen[y * w + x]) continue;
        const from = end;
        let sx = 0, sy = 0, best = null, bd = Infinity;
        end = flood(x, y, seen, cells, from);
        for (let i = from; i < end; i++) { sx += cells[i] % w; sy += Math.floor(cells[i] / w); }
        sx /= end - from; sy /= end - from;
        for (let i = from; i < end; i++) {
          const cx = cells[i] % w, cy = Math.floor(cells[i] / w), d = Math.abs(cx - sx) + Math.abs(cy - sy);
          if (d < bd) { bd = d; best = { ch: row[x], n: E.nums[y][x] || std(row[x]), size: end - from, cx, cy }; }
        }
        list.push(best);
      }
    });
    areas = { ver: E.ver, list };
    return list;
  }
  // The keys , and . (d -1 or 1): the wind's force, or the group of a key or key door. With the mouse over one, that whole area; otherwise the brush.
  let lastArea = null;   // the area the keys changed last: kept while nothing else changes, so it doesn't grow into a neighbor of the same number
  function changeNum(d) {
    const c = E.drag ? null : mouseCell(), w = roomW();
    if (!c || !std(E.grid[c.cy][c.cx])) {
      if (std(E.brush)) stepBrush(d);
      else flash('Pick or point at wind, a key or a key door first.');
      return;
    }
    const at = c.cy * w + c.cx, again = lastArea && lastArea.ver === E.ver && lastArea.grid === E.grid && lastArea.cells.includes(at);
    let area = lastArea;
    if (!again) {
      const cells = new Int32Array(w * roomH());
      area = { grid: E.grid, ver: -1, cells: cells.slice(0, flood(c.cx, c.cy, new Uint8Array(cells.length), cells, 0)) };
    }
    const ch = E.grid[c.cy][c.cx], old = E.nums[c.cy][c.cx] || std(ch), f = G.clamp(old + d, 1, 9);
    if (f !== old) {
      if (!again) pushUndo();   // (a few presses on one area are one undo)
      for (const i of area.cells) E.nums[Math.floor(i / w)][i % w] = f;
      E.ver++;
      save();
      area.ver = E.ver; lastArea = area;
    }
    flash(isWind(ch) ? 'Force of this wind: ' + f + (f === WIND ? ' (normal)' : '') + '.' : ch === 'k' ? 'Key ' + f + ': for key doors ' + f + '.' : 'Key door ' + f + ': opens with key ' + f + '.');
  }

  // ---------- rooms ----------
  function switchRoom(i) {
    syncGrid();
    E.ri = G.clamp(i, 0, E.level.rooms.length - 1);
    E.camX = 0; E.camY = 0;
    loadGrid();
  }
  function newRoom() {
    pushUndo();
    E.level.rooms.splice(E.ri + 1, 0, G.Level.emptyRoomDef('room ' + (E.level.rooms.length + 1)));
    switchRoom(E.ri + 1);
    save();
    flash('Added room ' + (E.ri + 1) + '.');
  }
  function dupRoom() {
    pushUndo();
    const copy = JSON.parse(JSON.stringify(room()));
    copy.name = (copy.name || 'room') + ' copy';
    E.level.rooms.splice(E.ri + 1, 0, copy);
    switchRoom(E.ri + 1);
    save();
    flash('Duplicated room.');
  }
  function deleteRoom() {
    if (E.level.rooms.length <= 1) return flash('A level needs at least one room.', true);
    if (E.delArm > 0) {
      pushUndo();   // (this also saved the room's tiles)
      E.level.rooms.splice(E.ri, 1);
      E.delArm = 0;
      // not switchRoom(): it first saves the tiles on screen into the current room, which is now the
      // next one (its tiles would be lost), or none at all when the last room went (a crash)
      E.ri = Math.min(E.ri, E.level.rooms.length - 1);
      E.camX = 0; E.camY = 0;
      loadGrid();
      save();
      flash('Room deleted (Ctrl+Z to undo).');
    } else {
      E.delArm = 2;
      flash('Press Delete again to delete this room.', true);
    }
  }
  function moveRoom(d) {
    const j = E.ri + d;
    if (j < 0 || j >= E.level.rooms.length) return;
    pushUndo();
    const rs = E.level.rooms;
    [rs[E.ri], rs[j]] = [rs[j], rs[E.ri]];
    E.ri = j;
    loadGrid();
    save();
    flash('Moved room to position ' + (j + 1) + '.');
  }
  function resize(code, shift) {
    const w = roomW(), h = roomH();
    let changed = false;
    pushUndo();
    // (the numbers go with their cells)
    const both = (fn) => { fn(E.grid, ' '); fn(E.nums, 0); changed = true; };
    if (!shift) {
      if (code === 'ArrowRight' && w < MAX_W) both((g, v) => g.forEach(r => r.push(v)));
      if (code === 'ArrowLeft' && w > COLS) both((g) => g.forEach(r => r.pop()));
      if (code === 'ArrowDown' && h < MAX_H) both((g, v) => g.push(new Array(w).fill(v)));
      if (code === 'ArrowUp' && h > VROWS) both((g) => g.pop());
    } else {
      if (code === 'ArrowLeft' && w < MAX_W) both((g, v) => g.forEach(r => r.unshift(v)));
      if (code === 'ArrowRight' && w > COLS) both((g) => g.forEach(r => r.shift()));
      if (code === 'ArrowUp' && h < MAX_H) both((g, v) => g.unshift(new Array(w).fill(v)));
      if (code === 'ArrowDown' && h > VROWS) both((g) => g.shift());
    }
    if (!changed) { E.undo.pop(); return flash('Rooms are at least ' + COLS + 'x' + VROWS + ' (the screen size).', true); }
    E.hand = null;
    cleanLinks();   // (a portal may have been cut off)
    E.ver++;
    clampCam();
    save();
    flash('Room size ' + roomW() + 'x' + roomH() + '.');
  }

  // ---------- import / export ----------
  function plainLevel() {
    syncGrid();
    return {
      name: E.level.name,
      rooms: E.level.rooms.map(r => Object.assign({ name: r.name || '' }, r.bottomExit ? { bottomExit: true } : {},
        Array.isArray(r.hint) && r.hint.length ? { hint: r.hint.slice() } : {}, { map: r.map.slice() }, r.nums ? { nums: r.nums } : {})),
    };
  }
  function slug(s) { return (s || 'level').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'level'; }
  // JSON to read: indented, but each entry of nums on one line (never inside a text: there the quotes would be \")
  const pretty = (o) => JSON.stringify(o, null, 2).replace(/"nums": \[[\d\s,[\]]*\]/g, all => all.replace(/\[\s+\d+(?:,\s+\d+)*\s+\]/g, m => m.replace(/\s+/g, '').replace(/,/g, ', ')));
  function exportJson() {
    const name = slug(E.level.name) + '.json';
    G.UI.download(name, pretty(plainLevel()));
    flash('Exported ' + name + '.');
  }
  // Turn untrusted level data (an imported file, or a level shared in multiplayer) into a clean level.
  function sanitize(d) {
    if (!d || !Array.isArray(d.rooms) || !d.rooms.length) throw new Error('no rooms in file');
    if (d.rooms.length > 60) throw new Error('too many rooms');
    let cells = 0;
    const rooms = d.rooms.map((r, i) => {
      if (!r || !Array.isArray(r.map)) throw new Error('room ' + (i + 1) + ' has no map');
      if (r.map.length > MAX_H) throw new Error('room ' + (i + 1) + ' is too tall');
      const rows = r.map.map(x => String(x));
      const w = Math.max(COLS, ...rows.map(x => x.length));
      if (w > MAX_W) throw new Error('room ' + (i + 1) + ' is too wide');
      if ((cells += w * Math.max(VROWS, rows.length)) > MAX_CELLS) throw new Error('the level is too big');   // (short rows are filled up)
      while (rows.length < VROWS) rows.push('');
      if (rows.some(x => /[123_]/.test(x))) { const q = { map: rows, nums: r.nums }; G.Level.modern(q); rows.splice(0, rows.length, ...q.map); r = Object.assign({}, r, { nums: q.nums }); }
      const map = rows.map(x => x.padEnd(w, ' ').split('').map(c => (c === 'D' ? '#' : G.isLegend(c) ? c : ' ')).join(''));   // (D: the built-in levels' sealed door)
      const out = { name: G.toAscii(String(r.name || '')).slice(0, 40), map };
      G.Level.setNums(out, G.Level.cleanNums({ map, nums: r.nums }));
      if (r.bottomExit) out.bottomExit = true;
      if (Array.isArray(r.hint)) out.hint = r.hint.slice(0, 2).map(h => String(h).replace(/[^\x20-\x7e]/g, '').slice(0, 60));
      return out;
    });
    return { name: String(d.name || 'Imported level').slice(0, 40), rooms };
  }
  function importJson() {
    G.UI.pickFile((txt) => {
      try {
        const d = sanitize(JSON.parse(txt));
        const lvl = G.Custom.create(d, d.name);
        openLevel(lvl.id, 0);
        if (G.Store.failed() || !G.Store.available()) flash('Imported, but NOT saved: browser storage is full or blocked.', true);
        else flash('Imported "' + lvl.name + '" as a new level.');
      } catch (e) {
        flash('Import failed: ' + e.message, true);
      }
    });
  }
  function copyJs() {
    // as a community level (js/levels/community.js explains the fields)
    const lv = plainLevel(), id = slug(lv.name);
    const text = 'G.COMMUNITY_LEVELS.push(' + pretty(Object.assign({ id, author: '' }, lv)) + ');\n';
    const fallback = () => G.UI.showModal('Copy this text (Ctrl+C), then paste it at the end of js/levels/community.js:', text);
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => flash('Copied as JS. Paste it at the end of js/levels/community.js.'), fallback);
    } else {
      fallback();
    }
  }
  // the level as a link (js/share.js)
  function copyLink() {
    save();
    const v = G.Level.validateLevel(E.level);
    if (v.errors.length) return flash(v.errors[0], true);
    G.Share.link(plainLevel()).then((link) => {
      const show = () => G.UI.showModal('Send this link to your friends (it is selected: Ctrl+C / Cmd+C copies it).', link);
      const ok = () => flash(link.length > G.Share.LONG ? 'Copied. Long link: if a chat cuts it, press E (file).' : 'Link copied. Paste it to your friends.');
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(link).then(ok, show); else show();
    }).catch((e) => flash(e.message, true));
  }
  // ---------- playtest ----------
  function playtest(fromMouse) {
    save();
    let spawnAt = null;
    if (fromMouse) {
      const c = mouseCell();
      if (!c) return flash('Point the mouse at a cell first.', true);
      spawnAt = { cx: c.cx, cy: c.cy };
    } else {
      const v = G.Level.validateRoom(room(), 'this room');
      if (v.errors.length) return flash(v.errors[0], true);
    }
    G.Game.setScene('play', {
      level: JSON.parse(JSON.stringify(E.level)), key: 'c:' + E.level.id,
      startRoom: E.ri, fromEditor: true, spawnAt,
    });
  }
  function returnFromPlaytest(ri, msg) {
    G.Game.setScene('editor', { resume: true, roomIdx: ri, msg });
  }

  // ---------- scene ----------
  function openLevel(id, roomIdx) {
    const lvl = G.Custom.get(id);
    if (!lvl) { G.Game.setScene('select', { mode: 'edit' }); return false; }
    E.level = lvl;
    E.ri = G.clamp(roomIdx || 0, 0, lvl.rooms.length - 1);
    E.undo = []; E.redo = []; E.camX = 0; E.camY = 0; E.help = 0; E.pick = null;
    loadGrid();
    return true;
  }
  function enter(arg) {
    E.drag = null; E.hand = null;
    if (arg.levelId) { if (!openLevel(arg.levelId, arg.roomIdx)) return; }
    else if (arg.resume && E.level) { if (arg.roomIdx != null && arg.roomIdx !== E.ri) switchRoom(arg.roomIdx); }
    if (arg.msg) flash(arg.msg);
  }
  function leave() { if (E.level) save(); E.drag = null; }

  // the map cell under the mouse, or null
  function mouseCell() {
    if (!mouseOnMap()) return null;
    const cx = Math.floor(E.camX + E.mouse.col / E.zoom), cy = Math.floor(E.camY + (E.mouse.row - VTOP) / E.zoom);
    if (!(cx >= 0 && cy >= 0 && cx < roomW() && cy < roomH())) return null;
    return { cx, cy };
  }

  function handleKey(ev) {
    const k = ev.key, code = ev.code;
    // a tile group is open: its number picks a tile, Esc closes it, any other key closes it and
    // does what it always does (so another group's number opens that group)
    if (E.pick != null) {
      const g = G.TILE_GROUPS[E.pick], dg = /^Digit([1-9])$/.exec(code);
      E.pick = null;
      if (dg && !ev.ctrl && !ev.shift && g.tiles[+dg[1] - 1]) { E.brush = g.tiles[+dg[1] - 1]; return; }
      if (code === 'Escape') return;
    }
    if (ev.ctrl) {
      if (code === 'KeyZ') { if (ev.shift) redo(); else undo(); }
      else if (code === 'KeyY') redo();
      else if (code.startsWith('Arrow')) resize(code, ev.shift);
      return;
    }
    if (code !== 'Delete') E.delArm = 0;
    if (code === 'Space') return;    // held with a drag, it moves the view (X is the eraser)
    // (a 'B' without Shift is Caps Lock on the bottom-exit key, not the switch block; the digits open
    // groups, c copies as JS, { } move the room: those tiles are picked from their group, 6)
    if (k && k.length === 1 && G.PALETTE.includes(k) && !'123cC{}'.includes(k) && !(k === 'B' && !ev.shift)) { E.brush = k; return; }
    const dm = /^Digit([0-9])$/.exec(code);   // 1-6: open that tile group
    if (dm) { if (G.TILE_GROUPS[+dm[1] - 1]) E.pick = +dm[1] - 1; return; }
    // arrows move the view by whole cells on screen: more map cells when zoomed out
    const step = Math.max(1, Math.round((ev.shift ? 8 : 1) / E.zoom));
    switch (k) {
      case '[': switchRoom(E.ri - 1); return;
      case ']': switchRoom(E.ri + 1); return;
      case '{': moveRoom(-1); return;
      case '}': moveRoom(1); return;
      case '?': E.help = 1; return;
      case ',': changeNum(-1); return;
      case '.': changeNum(1); return;
    }
    switch (code) {
      case 'Escape':
        if (inHand()) { E.hand = null; return; }
        save();
        G.Game.setScene('select', { mode: 'edit', selectId: E.level.id });
        return;
      case 'ArrowLeft': E.camX -= step; clampCam(); return;
      case 'ArrowRight': E.camX += step; clampCam(); return;
      case 'ArrowUp': E.camY -= step; clampCam(); return;
      case 'ArrowDown': E.camY += step; clampCam(); return;
      case 'PageUp': if (ev.shift) moveRoom(-1); else switchRoom(E.ri - 1); return;
      case 'PageDown': if (ev.shift) moveRoom(1); else switchRoom(E.ri + 1); return;
      case 'KeyN': newRoom(); return;
      case 'KeyD': dupRoom(); return;
      case 'Delete': deleteRoom(); return;
      case 'KeyB':
        pushUndo();
        room().bottomExit = !room().bottomExit;
        save();
        flash('Bottom exit ' + (room().bottomExit ? 'on: falling out leads to the next room.' : 'off: falling out kills.'));
        return;
      case 'KeyP': playtest(ev.shift); return;
      case 'KeyX': E.brush = ' '; return;   // the eraser (the palette shows it as an x)
      case 'KeyZ': zoomFitToggle(); return;
      case 'KeyH': E.help = 1; return;
      case 'KeyE': exportJson(); return;
      case 'KeyI': importJson(); return;
      case 'KeyC': copyJs(); return;
      case 'KeyS': copyLink(); return;
      // names are typed into the game's text box (every key goes to it until Enter or Esc)
      case 'KeyR':
        G.UI.ask('Room name:', room().name || '', 40, (n) => {
          if (n != null) { pushUndo(); room().name = n; save(); }
        });
        return;
      case 'KeyL':
        G.UI.ask('Level name:', E.level.name, 40, (n) => {
          if (n) { E.level.name = n; save(); }
        });
        return;
    }
  }

  function update() {
    if (E.msgT > 0) E.msgT -= CFG.DT;
    if (E.delArm > 0) E.delArm -= CFG.DT;
    if (E.help) { helpKeys(G.Input.state); return; }
    for (const ev of G.Input.state.events) handleKey(ev);
  }
  // The help is open: left/right turn the page (the player's own keys or the arrows, as in the menus), any other key closes it.
  function helpKeys(inp) {
    if (inp.rep.mLeft || inp.rep.mRight) E.help = (E.help - 1 + (inp.rep.mRight ? 1 : -1) + HELP.length) % HELP.length + 1;
    else if (inp.events.some(ev => !ev.repeat)) E.help = 0;   // (not by H still held down)
  }

  // ---------- tile groups and the palette row ----------
  // The bottom row: the eraser, the groups' numbers, then the tiles of one group (the open one, or
  // the brush's) after its name, the brush's name and, for wind, keys and key doors, their number: <5>.
  const PAL_ROW = CFG.SCREEN_ROWS - 1, NAME_COL = 35, NUM_COL = 46, HELP_COL = COLS - 6;
  let lastGroup = 0;   // (the eraser is in no group: the last one stays)
  function palette() {
    const g = E.pick != null ? E.pick : G.TILE_GROUPS.findIndex(q => q.tiles.includes(E.brush));
    if (g >= 0) lastGroup = g;
    const gr = G.TILE_GROUPS[lastGroup], from = 15 + gr.name.length + 1;
    return {
      open: lastGroup, name: gr.name, nameCol: 15, end: from + gr.tiles.length * 2,
      groups: G.TILE_GROUPS.map((q, i) => ({ col: 3 + i * 2, g: i })),
      tiles: [{ col: 0, ch: ' ' }].concat(gr.tiles.map((ch, i) => ({ col: from + i * 2, ch }))),
    };
  }
  // where the open group's list is drawn: a box just above the palette row, by the group's number
  function pickBox() {
    const g = G.TILE_GROUPS[E.pick];
    const w = 10 + Math.max(...g.tiles.map(ch => G.TILES[ch].name.length)), h = g.tiles.length + 2;
    return { g, w, h, col: 2 + E.pick * 2, row: PAL_ROW - h };
  }

  // ---------- mouse ----------
  function onMouseDown(e) {
    if (G.Game.scene !== 'editor' || G.UI.modalOpen || G.UI.asking()) return;
    e.preventDefault();
    E.mouse = G.Render.eventPos(e);
    const col = Math.floor(E.mouse.col), row = Math.floor(E.mouse.row);
    if (E.help) {   // a click on another page's name turns to it, any other closes the help
      const p = row === 0 ? HELP.findIndex(t => col >= t.col && col < t.col + t.tab.length) + 1 : 0;
      E.help = p === E.help ? 0 : p;
      return;
    }
    // an open group: a click on one of its tiles picks it; any other click closes it
    const open = E.pick, pal = palette();
    if (open != null) {
      const b = pickBox(), i = row - b.row - 1;
      E.pick = null;
      if (col >= b.col && col < b.col + b.w && i >= 0 && i < b.g.tiles.length) { E.brush = b.g.tiles[i]; return; }
      if (row !== PAL_ROW) return;
    }
    if (row === PAL_ROW) {
      const t = pal.tiles.find(p => p.col === col), gr = pal.groups.find(p => p.col === col);
      if (t) E.brush = t.ch;
      else if (gr) E.pick = open === gr.g ? null : gr.g;
      else if (std(E.brush) && Math.abs(col - NUM_COL - 1) <= 2) stepBrush(Math.sign(col - NUM_COL - 1));
      else if (col >= HELP_COL) E.help = 1;
      return;
    }
    // middle drag, or Space held + left drag: move the view
    if (e.button === 1 || (e.button === 0 && G.Input.isDown('Space'))) {
      E.drag = { mode: 'pan', col: E.mouse.col, row: E.mouse.row, camX: E.camX, camY: E.camY };
      return;
    }
    const c = mouseCell();
    if (!c) return;
    if (e.button === 2 && inHand()) { E.hand = null; return; }
    const ch = e.button === 2 ? ' ' : E.brush, n = brushNum(ch);
    if (ch === 'O') {   // placed or linked by a click, never painted
      clickPortal(c);
      if (E.hand) E.drag = { mode: 'link' };
      return;
    }
    if (e.shiftKey) { E.drag = { mode: 'rect', start: c, ch, n }; return; }
    pushUndo();
    setCell(c.cx, c.cy, ch, n);
    E.drag = ch === '@' ? { mode: 'none' } : { mode: 'paint', last: c, ch, n };   // (one spawn per room: placed, not painted)
  }
  function onMouseMove(e) {
    if (G.Game.scene !== 'editor') return;
    E.mouse = G.Render.eventPos(e);
    const d = E.drag;
    if (!d) return;
    if (d.mode === 'pan') {
      E.camX = d.camX - (E.mouse.col - d.col) / E.zoom;
      E.camY = d.camY - (E.mouse.row - d.row) / E.zoom;
      clampCam();
    } else if (d.mode === 'paint') {
      const c = mouseCell();
      if (c) { line(d.last.cx, d.last.cy, c.cx, c.cy, d.ch, d.n); d.last = c; }
    }
  }
  function onMouseUp() {
    if (G.Game.scene !== 'editor') { E.drag = null; return; }
    const d = E.drag;
    E.drag = null;
    if (!d) return;
    if (d.mode === 'rect') {
      const c = mouseCell() || d.start;
      pushUndo();
      fillRect(d.start, c, d.ch, d.n);
      save();
    } else if (d.mode === 'link') {
      // dragged from one portal to another: linked too
      const c = mouseCell(), h = inHand();
      if (h && c && E.grid[c.cy][c.cx] === 'O' && !(c.cx === h.cx && c.cy === h.cy)) { E.hand = null; linkHand(h, c); }
    } else if (d.mode === 'paint' || d.mode === 'none') {
      save();
    }
  }
  // The wheel zooms around the mouse (Ctrl+wheel and a trackpad pinch too: the browser's own
  // zoom is blocked here). A mouse notch is one step; small trackpad movements add up first.
  function onWheel(e) {
    if (G.Game.scene !== 'editor') return;
    e.preventDefault();
    if (E.help || G.UI.modalOpen || G.UI.asking()) return;
    E.mouse = G.Render.eventPos(e);
    let dy = G.UI.wheelPx(e);
    if (!dy) return;
    if (Math.abs(dy) >= WHEEL_STEP) { E.wheel = 0; zoomStep(dy < 0 ? 1 : -1); return; }
    if (e.ctrlKey) dy *= 4;   // a pinch sends tiny steps
    E.wheel = Math.sign(E.wheel) === Math.sign(dy) ? E.wheel + dy : dy;
    if (Math.abs(E.wheel) >= WHEEL_STEP) { zoomStep(E.wheel < 0 ? 1 : -1); E.wheel = 0; }
  }
  window.addEventListener('DOMContentLoaded', () => {
    const cv = document.getElementById('screen');
    cv.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    cv.addEventListener('wheel', onWheel, { passive: false });
    cv.addEventListener('contextmenu', (e) => { if (G.Game.scene === 'editor') e.preventDefault(); });
  });

  // ---------- drawing ----------
  // how a brush looks in the palette (the eraser is an x)
  function brushLook(ch) {
    return ch === ' ' ? ['x', K.textDim] : [G.TILES[ch].glyph || ch, isWind(ch) && ch === E.brush ? R().windColor(E.force) : isKey(ch) && isKey(E.brush) ? G.keyColor(E.group) : G.TILES[ch].color];
  }
  // the color of the link that a click with the portal brush at c would make
  function nextLinkColor(c, all) {
    const h = inHand();
    return G.portalColor(h && E.nums[h.cy][h.cx] ? E.nums[h.cy][h.cx] : h || alone(c, all) ? freeLink(all) : 0);
  }
  const cellMid = (cx, cy) => R().editorCellPx(cx + 0.5, cy + 0.5, E.camX, E.camY, E.zoom);
  // a thin dotted line between two points on the canvas
  function dots(a, b, color) {
    const g = R().ctx, s = Math.max(2, Math.round(R().cw / 7));
    g.save();
    g.strokeStyle = color; g.lineWidth = s; g.globalAlpha = 0.75;
    g.setLineDash([s, s * 3]);
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    g.restore();
  }
  // a frame around a portal
  function frame(p, color) {
    const r = R(), [px, py] = r.editorCellPx(p.cx, p.cy, E.camX, E.camY, E.zoom), s = Math.max(2, Math.round(r.cw / 8));
    r.ctx.strokeStyle = color; r.ctx.lineWidth = s;
    r.ctx.strokeRect(Math.round(px) - s, Math.round(py) - s, Math.round(r.cw * E.zoom) + 2 * s, Math.round(r.ch * E.zoom) + 2 * s);
  }
  // What the numbers mean, on the map: lines between linked portals (with the portal brush all of
  // them, otherwise the one under the mouse), the force of each area of wind (with a wind brush all
  // of them, otherwise the ones that aren't normal), the group of keys and key doors (with their brushes, or the mouse over one). c: the cell under the mouse, all: the portals.
  function drawNums(c, all) {
    const r = R(), z = E.zoom, h = inHand(), over = c && E.grid[c.cy][c.cx] === 'O' ? E.nums[c.cy][c.cx] : 0, first = {};
    for (const p of all) {
      if (!p.n || (E.brush !== 'O' && p.n !== over)) continue;
      if (first[p.n]) dots(cellMid(first[p.n].cx, first[p.n].cy), cellMid(p.cx, p.cy), G.portalColor(p.n)); else first[p.n] = p;
    }
    if (h) {
      const col = c ? nextLinkColor(c, all) : G.portalColor(E.nums[h.cy][h.cx]);
      frame(h, col);
      if (mouseOnMap()) dots(cellMid(h.cx, h.cy), [E.mouse.col * r.cw, E.mouse.row * r.ch], col);
    }
    if (c && E.brush === 'O' && E.grid[c.cy][c.cx] === 'O') frame(c, h ? nextLinkColor(c, all) : K.text);
    const s = Math.max(z, 0.6), wide = r.cw * s, high = r.ch * s;   // (zoomed far out the numbers stay readable)
    const keys = isKey(E.brush) || (c && isKey(E.grid[c.cy][c.cx]));
    for (const a of numAreas()) {
      if (isKey(a.ch) ? !keys : isWind(E.brush) ? a.size * z * z < 1 : a.n === WIND || a.size * z * z < 3) continue;   // (not on areas it would cover)
      const [mx, my] = cellMid(a.cx + (a.size < 2 && isKey(a.ch) ? 1 : 0), a.cy);   // (beside a single key: it stays visible)
      r.ctx.fillStyle = K.bg;
      r.ctx.fillRect(Math.round(mx - wide / 2), Math.round(my - high / 2), Math.round(wide), Math.round(high));
      r.glyphAt(String(a.n), isKey(a.ch) ? G.keyColor(a.n) : K.text, mx - wide / 2, my - high / 2, s);
    }
  }
  // the problems of the room (worked out again when the map changes, but not in the middle of a stroke)
  let checked = { ver: -1, v: null };
  function problems() {
    if (checked.ver !== E.ver && !(checked.v && checked.grid === E.grid && E.drag && E.drag.mode === 'paint')) {
      const nums = G.Level.writeNums(E.grid, (x, y) => (isWind(E.grid[y][x]) ? 0 : E.nums[y][x]));
      checked = { ver: E.ver, grid: E.grid, v: G.Level.validateRoom({ map: E.grid.map(x => x.join('')), nums }, 'room') };
    }
    return checked.v;
  }
  function draw() {
    if (E.help) { drawHelp(); return; }
    const r = R(), z = E.zoom;
    r.drawEditorGrid(E.grid, E.camX, E.camY, z, E.ver, E.nums);
    // overlay: rectangle preview / hover, at the same zoom as the map
    const c = mouseCell();
    const zw = r.cw * z, zh = r.ch * z, letters = z >= r.BLOCK_MAP_BELOW;
    const all = portals();
    const drawCellOverlay = (cx, cy, ch, alpha) => {
      const [px, py] = r.editorCellPx(cx, cy, E.camX, E.camY, z);
      const look = ch !== ' ' ? brushLook(ch) : ['x', K.error];
      if (ch === 'O') look[1] = nextLinkColor({ cx, cy }, all);
      const a = ch !== ' ' ? alpha : alpha * 0.6;
      r.ctx.fillStyle = K.editorHover;
      r.ctx.fillRect(Math.round(px), Math.round(py), Math.round(zw), Math.round(zh));
      if (letters) { r.glyphAt(look[0], look[1], px, py, z, a); return; }
      r.ctx.globalAlpha = a;   // zoomed far out: a colored block, like the map
      r.ctx.fillStyle = look[1];
      r.ctx.fillRect(Math.round(px), Math.round(py), Math.max(1, Math.round(zw)), Math.max(1, Math.round(zh)));
      r.ctx.globalAlpha = 1;
    };
    r.clipView();
    drawNums(c, all);
    if (E.drag && E.drag.mode === 'rect' && c) {
      // (only the cells that are on screen)
      const a = E.drag.start;
      const vx0 = Math.floor(E.camX), vx1 = Math.ceil(E.camX + COLS / z), vy0 = Math.floor(E.camY), vy1 = Math.ceil(E.camY + VROWS / z);
      for (let y = Math.max(vy0, Math.min(a.cy, c.cy)); y <= Math.min(vy1, Math.max(a.cy, c.cy)); y++)
        for (let x = Math.max(vx0, Math.min(a.cx, c.cx)); x <= Math.min(vx1, Math.max(a.cx, c.cx)); x++) drawCellOverlay(x, y, E.drag.ch, 0.6);
    } else if (c && !(E.brush === 'O' && E.grid[c.cy][c.cx] === 'O')) {
      drawCellOverlay(c.cx, c.cy, E.brush, 0.6);
    }
    r.ctx.restore();

    drawTop(c);
    drawPalette();
    if (E.pick != null) drawPick();
  }

  const cut = (s, n) => (s.length > n ? s.slice(0, Math.max(0, n - 2)) + '..' : s);
  // The top row: a message, or the level and the room on the left, on the right what's wrong with
  // the room, or the cell under the mouse, the room's size and the zoom (when it isn't 100%).
  function drawTop(c) {
    const r = R();
    if (E.msgT > 0) { r.text(0, 0, cut(E.msg, COLS), E.msgErr ? K.error : K.warn); return; }
    if (inHand()) { r.text(0, 0, 'Click a portal to link it, or an empty cell. Esc: stop', K.accent); return; }
    const v = problems(), problem = v.errors[0] || v.warnings[0], zoom = Math.abs(E.zoom - 1) > 1e-6 ? '  ' + Math.round(E.zoom * 100) + '%' : '';
    const pos = (c ? c.cx + ',' + c.cy : '') + (problem ? zoom : '');
    const right = problem ? '! ' + cut(problem.replace(/^room: /, ''), 30) : roomW() + 'x' + roomH() + zoom;
    r.textRight(COLS, 0, right, problem ? (v.errors.length ? K.error : K.warn) : K.textDim);
    r.textRight(COLS - right.length - 2, 0, pos, K.textDim);
    // (7: the longest position, so nothing jumps when the mouse leaves the map; the level's name only if there's room)
    const free = COLS - right.length - (problem ? zoom.length : 0) - 11, name = E.ri + 1 + '/' + E.level.rooms.length + ' ' + (room().name || '') + (room().bottomExit ? ', open bottom' : '');
    const space = free - Math.min(name.length, 12) - 2, lv = space < 8 ? '' : cut(E.level.name, Math.max(8, free - name.length - 2)) + '  ';
    r.text(0, 0, lv, K.textDim);
    r.text(lv.length, 0, cut(name, free - lv.length), K.text);
  }

  function drawPalette() {
    const r = R(), y = PAL_ROW, p = palette(), on = Math.floor(E.mouse.row) === y ? Math.floor(E.mouse.col) : -1;
    r.fillCells(0, y, COLS, 1, '#10131a');
    r.fillCells(3 + p.open * 2 - 0.5, y, 2, 1, '#2a3242');   // the open group's number, and its tiles
    r.fillCells(p.nameCol - 0.5, y, p.end - p.nameCol, 1, '#1a202c');
    for (const g of p.groups) r.text(g.col, y, String(g.g + 1), g.g === p.open ? K.accent : K.textDim);
    r.text(p.nameCol, y, p.name, K.textDim);
    for (const t of p.tiles) {
      if (t.ch === E.brush) r.fillCells(t.col - 0.5, y, 2, 1, K.paletteSel);
      const look = brushLook(t.ch);
      r.glyphPx(look[0], look[1], t.col * r.cw, y * r.ch);
    }
    // the brush's name; with the mouse on another tile or group, that one's
    const t = p.tiles.find(q => q.col === on), g = p.groups.find(q => q.col === on);
    r.text(NAME_COL, y, t ? G.TILES[t.ch].name : g ? G.TILE_GROUPS[g.g].name : G.TILES[E.brush].name, (t && t.ch !== E.brush) || g ? K.accent : K.text);
    if (std(E.brush) && !g && (!t || t.ch === E.brush)) {
      const n = brushNum(E.brush);
      r.text(NUM_COL, y, '<', n > 1 ? K.accent : K.textDim);
      r.text(NUM_COL + 1, y, String(n), K.text);
      r.text(NUM_COL + 2, y, '>', n < 9 ? K.accent : K.textDim);
    }
    r.textRight(COLS, y, 'H help', K.accent);
  }

  // The open tile group: its tiles numbered, the brush in use highlighted.
  function drawPick() {
    const r = R(), b = pickBox();
    r.box(b.col, b.row, b.w, b.h, K.accent);
    const title = ' ' + (E.pick + 1) + ' ' + b.g.name + ' ';
    r.fillCells(b.col + 2, b.row, title.length, 1, K.bg);
    r.text(b.col + 2, b.row, title, K.accent);
    b.g.tiles.forEach((ch, i) => {
      const y = b.row + 1 + i, sel = ch === E.brush, look = brushLook(ch);
      if (sel) r.fillCells(b.col + 1, y, b.w - 2, 1, K.paletteSel);
      r.text(b.col + 2, y, String(i + 1), K.accent);
      r.glyphPx(look[0], look[1], (b.col + 5) * r.cw, y * r.ch);
      r.text(b.col + 8, y, G.TILES[ch].name, sel ? K.accent : K.text);
    });
  }

  // The help (H): pages of rows. A text is a heading, [key, what it does] an entry, ['', text] goes on
  // with the one above, null is an empty row. On the pages about blocks (blocks: true) the key is the
  // block's map character, or a few of them, and their name.
  const HELP = [
    { tab: ' draw ', rows: [
      'Drawing',
      ['left drag', 'draw with the block you picked'],
      ['right drag', 'erase'],
      ['shift + drag', 'fill a whole box'],
      ['ctrl + Z / Y', 'undo / redo'],
      null,
      'Picking a block',
      ['1 - 6', 'open a group, then press the number'],
      ['', 'of the block you want from its list'],
      ['click', 'or pick one in the bottom row'],
      ['# % ^ ...', 'or type its sign'],
      ['X', 'the eraser'],
      null,
      'Looking around',
      ['arrows', 'move the view (with shift: faster)'],
      ['space + drag', 'the same by mouse (or middle drag)'],
      ['wheel', 'zoom in and out'],
      ['Z', 'see the whole room, again: 100%'],
    ] },
    { tab: ' blocks ', blocks: true, rows: [
      ['@', 'spawn', 'you start here: one in every room'],
      ['F', 'checkpoint', 'touch it, and you respawn there'],
      null,
      ['#', 'wall', 'solid, and you can climb it'],
      ['-', 'platform', 'jump up through it, stand on top'],
      ['%', 'crumble', 'breaks under you, comes back later'],
      null,
      ['^v<>', 'spikes', 'deadly if you move into the points'],
      ['X', 'red square', 'kills you from every side'],
      null,
      ['+', 'crystal', 'gives you your dash back in the air'],
      ['T', 'spring', 'throws you up'],
      [')', 'spring rt', 'throws you right: wall on its left'],
      ['(', 'spring left', 'throws you left: wall on its right'],
      ['*', 'collect', 'an extra to find, not needed to win'],
    ] },
    { tab: ' gadgets ', blocks: true, rows: [
      ['~', 'moving box', 'draw a full box: it moves as one'],
      [':', 'track', 'its path: a straight line of these,'],
      ['', '', 'starting right next to the box'],
      ['k', 'key', 'opens the key doors of its color'],
      ['=', 'key door', 'needs every key of its color'],
      ['', '', ', and . change the color (1 to 9)'],
      ['AB', 'switch', 'every dash swaps which one is solid'],
      ['cC', 'cursor', 'solid and open in turns, on a timer'],
      ['', '', '(on: solid first, off: open first)'],
      null,
      ['O', 'portal', 'in through one, out of its partner'],
      ['', '', 'Place two and they are linked. To'],
      ['', '', 'link others: click one, then the'],
      ['', '', 'other. Same color = linked.'],
      null,
      ['u{}', 'wind', 'carries you up, left or right'],
      ['', '', ', and . make it weaker or stronger:'],
      ['', '', 'the wind under the mouse, or else'],
      ['', '', 'the wind you draw next'],
    ] },
    { tab: ' rooms ', rows: [
      'A level is a row of rooms, played in order',
      ['[ and ]', 'go to the room before / after'],
      ['{ and }', 'move this room earlier / later'],
      ['N', 'add an empty room after this one'],
      ['D', 'add a copy of this room'],
      ['R', 'rename this room'],
      ['Del twice', 'delete this room'],
      null,
      'Ways out',
      ['a gap', 'in the left, right or top edge leads'],
      ['', 'to the next room (the last: you win)'],
      ['B', 'open bottom: falling out leads on'],
      ['', 'too, instead of killing you'],
      null,
      'Size',
      ['ctrl + arrow', 'right / down: bigger, left / up:'],
      ['', 'smaller (one screen is the least)'],
      ['+ shift', 'the same at the left and top edge,'],
      ['', 'where left / up make it bigger'],
    ] },
    { tab: ' level ', rows: [
      'Trying it out',
      ['P', 'play this room from the @'],
      ['shift + P', 'play from where the mouse is'],
      ['Esc', 'stop playing, back to the editor'],
      ['!', 'at the top right: what is wrong with'],
      ['', 'the room, for example no @'],
      null,
      'Sharing',
      ['S', 'copy a link: whoever opens it can'],
      ['', 'play your level and keep it'],
      ['E', 'export: save the level as a file'],
      ['I', 'import: a file becomes a new level'],
      ['C', 'copy as code, for the game\'s files'],
      null,
      'The level',
      ['L', 'rename it'],
      ['Esc', 'back to the list'],
      ['', 'Everything you do saves by itself.'],
    ] },
  ];
  HELP.reduce((col, p) => { p.col = col; return col + p.tab.length + 1; }, 3);   // (where each page's name is in the top row)
  function drawHelp() {
    const r = R(), page = HELP[E.help - 1], turn = (a, arrow) => G.Binds.shown(a) || arrow;
    r.box(0, 0, COLS, CFG.SCREEN_ROWS);
    for (const p of HELP) {
      r.fillCells(p.col, 0, p.tab.length, 1, p === page ? K.paletteSel : K.bg);
      r.text(p.col, 0, p.tab, p === page ? K.accent : K.textDim);
    }
    page.rows.forEach((q, i) => {
      const y = 2 + i;
      if (!q) return;
      if (typeof q === 'string') { r.text(2, y, q, K.warn); return; }
      if (!page.blocks) { r.text(3, y, q[0], K.accent); r.text(17, y, q[1], K.text); return; }
      [...q[0]].forEach((ch, x) => { r.glyphPx(G.TILES[ch].glyph || ch, G.TILES[ch].color, (2 + x) * r.cw, y * r.ch); });
      r.text(7, y, q[1], K.accent); r.text(19, y, q[2], K.text);
    });
    r.textCenter(CFG.SCREEN_ROWS - 2, turn('left', 'Left') + ' / ' + turn('right', 'Right') + ' page   any other key: close', K.textDim);
  }

  return {
    enter, leave, update, draw, returnFromPlaytest, sanitize,
    get state() { return E; },   // (for the automated checks)
  };
})();

G.Game.register('editor', G.Editor);
