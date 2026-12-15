'use strict';
// In-browser level editor. Edits custom levels (saved automatically to localStorage).
G.Editor = (function () {
  const CFG = G.CFG, K = CFG.COLORS, COLS = CFG.VIEW_COLS, VROWS = CFG.VIEW_ROWS, VTOP = CFG.VIEW_TOP;
  const MAX_W = 400, MAX_H = 200;
  // The view: camX/camY is the map cell (fractions allowed) at the view's top-left, and each map
  // cell is drawn zoom times its normal size. The camera may go MARGIN cells past the room's edges.
  const MAX_ZOOM = 2, ZOOM_STEP = Math.pow(2, 1 / 4), MARGIN = 3;
  const WHEEL_STEP = 50;   // wheel movement (pixels) per zoom step; a mouse notch is about 100
  const E = {
    level: null, ri: 0, grid: null, camX: 0, camY: 0, zoom: 1, brush: '#',
    undo: [], redo: [], msg: '', msgT: 0, msgErr: false, help: false,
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
    E.ver++;
    clampCam();
  }
  function syncGrid() { room().map = E.grid.map(r => r.join('')); }
  function save() { syncGrid(); G.Custom.put(E.level); }
  function snapshot() { syncGrid(); return JSON.stringify({ rooms: E.level.rooms, ri: E.ri }); }
  function pushUndo() {
    E.undo.push(snapshot());
    if (E.undo.length > 150) E.undo.shift();
    E.redo.length = 0;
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

  function setCell(cx, cy, ch) {
    if (!(cy >= 0 && cy < roomH() && cx >= 0 && cx < roomW())) return;
    E.ver++;
    if (ch === '@') {
      for (const row of E.grid) for (let x = 0; x < row.length; x++) if (row[x] === '@') row[x] = ' ';
    }
    E.grid[cy][cx] = ch;
  }
  function line(x0, y0, x1, y1, ch) {
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    for (;;) {
      setCell(x0, y0, ch);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
  }
  function fillRect(a, b, ch) {
    const x0 = Math.min(a.cx, b.cx), x1 = Math.max(a.cx, b.cx), y0 = Math.min(a.cy, b.cy), y1 = Math.max(a.cy, b.cy);
    if (ch === '@') { setCell(b.cx, b.cy, '@'); return; }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setCell(x, y, ch);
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
    const blankRow = (n) => new Array(n).fill(' ');
    let changed = false;
    pushUndo();
    if (!shift) {
      if (code === 'ArrowRight' && w < MAX_W) { E.grid.forEach(r => r.push(' ')); changed = true; }
      if (code === 'ArrowLeft' && w > COLS) { E.grid.forEach(r => r.pop()); changed = true; }
      if (code === 'ArrowDown' && h < MAX_H) { E.grid.push(blankRow(w)); changed = true; }
      if (code === 'ArrowUp' && h > VROWS) { E.grid.pop(); changed = true; }
    } else {
      if (code === 'ArrowLeft' && w < MAX_W) { E.grid.forEach(r => r.unshift(' ')); changed = true; }
      if (code === 'ArrowRight' && w > COLS) { E.grid.forEach(r => r.shift()); changed = true; }
      if (code === 'ArrowUp' && h < MAX_H) { E.grid.unshift(blankRow(w)); changed = true; }
      if (code === 'ArrowDown' && h > VROWS) { E.grid.shift(); changed = true; }
    }
    if (!changed) { E.undo.pop(); return flash('Rooms are at least ' + COLS + 'x' + VROWS + ' (the screen size).', true); }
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
        Array.isArray(r.hint) && r.hint.length ? { hint: r.hint.slice() } : {}, { map: r.map.slice() })),
    };
  }
  function slug(s) { return (s || 'level').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'level'; }
  function exportJson() {
    const name = slug(E.level.name) + '.json';
    G.UI.download(name, JSON.stringify(plainLevel(), null, 2));
    flash('Exported ' + name + '.');
  }
  // Turn untrusted level data (an imported file, or a level shared in multiplayer) into a clean level.
  function sanitize(d) {
    if (!d || !Array.isArray(d.rooms) || !d.rooms.length) throw new Error('no rooms in file');
    if (d.rooms.length > 60) throw new Error('too many rooms');
    const rooms = d.rooms.map((r, i) => {
      if (!r || !Array.isArray(r.map)) throw new Error('room ' + (i + 1) + ' has no map');
      if (r.map.length > MAX_H) throw new Error('room ' + (i + 1) + ' is too tall');
      const rows = r.map.map(x => String(x));
      const w = Math.max(COLS, ...rows.map(x => x.length));
      if (w > MAX_W) throw new Error('room ' + (i + 1) + ' is too wide');
      while (rows.length < VROWS) rows.push('');
      const map = rows.map(x => x.padEnd(w, ' ').split('').map(c => (c === 'D' ? '#' : G.isLegend(c) ? c : ' ')).join(''));   // (D: the built-in levels' sealed door)
      const out = { name: String(r.name || '').slice(0, 40), map };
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
        flash('Imported "' + lvl.name + '" as a new level.');
      } catch (e) {
        flash('Import failed: ' + e.message, true);
      }
    });
  }
  function copyJs() {
    // as a community level (js/levels/community.js explains the fields)
    const lv = plainLevel(), id = lv.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'level';
    const text = 'G.COMMUNITY_LEVELS.push(' + JSON.stringify(Object.assign({ id, author: '' }, lv), null, 2) + ');\n';
    const fallback = () => G.UI.showModal('Copy this text (Ctrl+C), then paste it at the end of js/levels/community.js:', text);
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => flash('Copied as JS. Paste it at the end of js/levels/community.js.'), fallback);
    } else {
      fallback();
    }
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
    E.undo = []; E.redo = []; E.camX = 0; E.camY = 0; E.help = false; E.pick = null;
    loadGrid();
    return true;
  }
  function enter(arg) {
    E.drag = null;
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
    if (E.help) { E.help = false; return; }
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
    if (k && k.length === 1 && G.PALETTE.includes(k)) { E.brush = k; return; }
    const dm = /^Digit([0-9])$/.exec(code);   // 1-4: open that tile group
    if (dm) { if (G.TILE_GROUPS[+dm[1] - 1]) E.pick = +dm[1] - 1; return; }
    // arrows move the view by whole cells on screen: more map cells when zoomed out
    const step = Math.max(1, Math.round((ev.shift ? 8 : 1) / E.zoom));
    switch (k) {
      case '[': switchRoom(E.ri - 1); return;
      case ']': switchRoom(E.ri + 1); return;
      case '{': moveRoom(-1); return;
      case '}': moveRoom(1); return;
      case '?': E.help = true; return;
    }
    switch (code) {
      case 'Escape': save(); G.Game.setScene('select', { mode: 'edit', selectId: E.level.id }); return;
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
      case 'KeyH': E.help = true; return;
      case 'KeyE': exportJson(); return;
      case 'KeyI': importJson(); return;
      case 'KeyC': copyJs(); return;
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
    for (const ev of G.Input.state.events) handleKey(ev);
  }

  // ---------- tile groups and the palette row ----------
  // The bottom row: the eraser, then each group's number followed by its tiles, two columns apart.
  const PAL = (function () {
    const tiles = [{ col: 1, ch: ' ' }], groups = [];
    let col = 3;
    G.TILE_GROUPS.forEach((g, gi) => {
      groups.push({ col, g: gi });
      col += 2;
      for (const ch of g.tiles) { tiles.push({ col, ch }); col += 2; }
    });
    return { tiles, groups, nameCol: col };   // the brush's name goes after the last tile
  })();
  const PAL_ROW = CFG.SCREEN_ROWS - 1;
  // where the open group's list is drawn: a box just above the palette row, by the group's number
  function pickBox() {
    const g = G.TILE_GROUPS[E.pick];
    const w = 10 + Math.max(...g.tiles.map(ch => G.TILES[ch].name.length)), h = g.tiles.length + 2;
    return { g, w, h, col: G.clamp(PAL.groups[E.pick].col - 1, 0, COLS - w), row: PAL_ROW - h };
  }

  // ---------- mouse ----------
  function onMouseDown(e) {
    if (G.Game.scene !== 'editor' || G.UI.modalOpen || G.UI.asking()) return;
    e.preventDefault();
    E.mouse = G.Render.eventPos(e);
    if (E.help) { E.help = false; return; }
    const col = Math.floor(E.mouse.col), row = Math.floor(E.mouse.row);
    // an open group: a click on one of its tiles picks it; any other click closes it
    const open = E.pick;
    if (open != null) {
      const b = pickBox(), i = row - b.row - 1;
      E.pick = null;
      if (col >= b.col && col < b.col + b.w && i >= 0 && i < b.g.tiles.length) { E.brush = b.g.tiles[i]; return; }
      if (row !== PAL_ROW) return;
    }
    if (row === PAL_ROW) {
      const t = PAL.tiles.find(p => p.col === col), gr = PAL.groups.find(p => p.col === col);
      if (t) E.brush = t.ch;
      else if (gr) E.pick = open === gr.g ? null : gr.g;
      else if (col >= COLS - 6) E.help = true;
      return;
    }
    // middle drag, or Space held + left drag: move the view
    if (e.button === 1 || (e.button === 0 && G.Input.isDown('Space'))) {
      E.drag = { mode: 'pan', col: E.mouse.col, row: E.mouse.row, camX: E.camX, camY: E.camY };
      return;
    }
    const c = mouseCell();
    if (!c) return;
    const ch = e.button === 2 ? ' ' : E.brush;
    if (e.shiftKey) { E.drag = { mode: 'rect', start: c, ch }; return; }
    pushUndo();
    setCell(c.cx, c.cy, ch);
    E.drag = { mode: 'paint', last: c, ch: ch === '@' ? ' ' : ch, first: ch };
    if (ch === '@') E.drag = { mode: 'none' };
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
      if (c) { line(d.last.cx, d.last.cy, c.cx, c.cy, d.first); d.last = c; }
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
      fillRect(d.start, c, d.ch);
      save();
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
    let dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 600 : 1);   // lines, pages -> pixels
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
  // how a brush looks in the palette and under the mouse (the eraser is an x)
  function brushLook(ch) {
    return ch === ' ' ? ['x', K.textDim] : [G.TILES[ch].glyph || ch, G.TILES[ch].color];
  }
  function draw() {
    const r = R(), z = E.zoom;
    r.drawEditorGrid(E.grid, E.camX, E.camY, z, E.ver);
    // overlay: rectangle preview / hover, at the same zoom as the map
    const c = mouseCell();
    const zw = r.cw * z, zh = r.ch * z, letters = z >= r.BLOCK_MAP_BELOW;
    const drawCellOverlay = (cx, cy, ch, alpha) => {
      const [px, py] = r.editorCellPx(cx, cy, E.camX, E.camY, z);
      const look = ch !== ' ' ? brushLook(ch) : ['x', K.error];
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
    if (E.drag && E.drag.mode === 'rect' && c) {
      // (only the cells that are on screen)
      const a = E.drag.start;
      const vx0 = Math.floor(E.camX), vx1 = Math.ceil(E.camX + COLS / z), vy0 = Math.floor(E.camY), vy1 = Math.ceil(E.camY + VROWS / z);
      for (let y = Math.max(vy0, Math.min(a.cy, c.cy)); y <= Math.min(vy1, Math.max(a.cy, c.cy)); y++)
        for (let x = Math.max(vx0, Math.min(a.cx, c.cx)); x <= Math.min(vx1, Math.max(a.cx, c.cx)); x++) drawCellOverlay(x, y, E.drag.ch, 0.6);
    } else if (c && !E.help) {
      drawCellOverlay(c.cx, c.cy, E.brush, 0.6);
    }
    r.ctx.restore();

    // status row
    const v = G.Level.validateRoom({ map: E.grid.map(x => x.join('')) }, 'room');
    let status = 'EDIT ' + E.level.name + ' | room ' + (E.ri + 1) + '/' + E.level.rooms.length +
      (room().name ? ' ' + room().name : '') + ' | ' + roomW() + 'x' + roomH();
    if (room().bottomExit) status += ' | bottom exit';
    if (c) status += ' | ' + c.cx + ',' + c.cy;
    if (E.msgT > 0) r.text(0, 0, E.msg.slice(0, COLS), E.msgErr ? K.error : K.warn);
    else {
      r.text(0, 0, status.slice(0, COLS), K.textDim);
      if (v.errors.length) {
        const e = '! ' + v.errors[0].replace(/^room: /, '');
        r.textRight(COLS, 0, e.slice(0, 24), K.error);
      }
    }
    // zoom, in the map's bottom-right corner (when it isn't 100%)
    if (Math.abs(z - 1) > 1e-6) {
      const zt = ' zoom ' + Math.round(z * 100) + '% ';
      r.fillCells(COLS - zt.length, VTOP + VROWS - 1, zt.length, 1, 'rgba(11,13,18,0.85)');
      r.textRight(COLS, VTOP + VROWS - 1, zt, K.textDim);
    }

    // palette row
    const pr = PAL_ROW;
    r.fillCells(0, pr, COLS, 1, '#10131a');
    for (const t of PAL.tiles) {
      if (t.ch === E.brush) r.fillCells(t.col, pr, 1, 1, K.paletteSel);
      const look = brushLook(t.ch);
      r.glyphPx(look[0], look[1], t.col * r.cw, pr * r.ch);
    }
    for (const g of PAL.groups) r.text(g.col, pr, String(g.g + 1), E.pick === g.g ? K.accent : K.textDim);
    r.text(PAL.nameCol, pr, G.TILES[E.brush].name.slice(0, 12), K.text);
    r.textRight(COLS, pr, 'H help', K.accent);
    if (E.pick != null) drawPick();

    if (E.help) drawHelp();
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

  // The help page (H): four groups in two columns, keys on the left of each column.
  // Each group is [title, [key, what it does]...].
  const HELP = [
    [['DRAW', [
      ['left drag', 'paint'], ['right drag', 'erase'], ['shift+drag', 'fill a box'],
      ['1-4', 'tile groups'], ['# % ^ ...', 'type a tile'], ['X', 'eraser'],
    ]], ['VIEW', [
      ['wheel', 'zoom in / out'], ['Z', 'fit room/100%'], ['arrows', 'move the view'],
      ['shift+arrow', 'move faster'], ['space+drag', 'move the view'], ['middle drag', 'move the view'],
    ]]],
    [['ROOMS', [
      ['[ ]', 'prev / next'], ['{ }', 'move room'], ['N', 'new room'], ['D', 'duplicate'],
      ['Del twice', 'delete room'], ['R', 'rename room'], ['B', 'bottom exit'], ['ctrl+arrow', 'resize room'],
    ]], ['LEVEL', [
      ['P', 'play from @'], ['shift+P', 'play at mouse'], ['L', 'rename level'], ['E / I', 'export/import'],
      ['C', 'copy as JS'], ['ctrl+Z / Y', 'undo / redo'], ['Esc', 'back to list'],
    ]]],
  ];
  const HELP_NOTES = [
    'ctrl+shift+arrows resize at the left or top edge.',
    'Exits: left, right, top edge. Bottom kills unless B.',
  ];
  function drawHelp() {
    const r = R();
    r.box(0, 0, COLS, CFG.SCREEN_ROWS);
    const title = ' LEVEL EDITOR HELP ';
    r.fillCells(Math.floor((COLS - title.length) / 2), 0, title.length, 1, K.bg);
    r.titleCenter(0, title);
    const COL = [[2, 11], [28, 12]];   // each column: where it starts, how wide its keys are
    let row = 2;
    for (const band of HELP) {
      band.forEach(([name, keys], i) => {
        const [x, kw] = COL[i];
        r.text(x, row, name, K.warn);
        keys.forEach(([k, what], j) => { r.text(x, row + 1 + j, k, K.accent); r.text(x + kw, row + 1 + j, what, K.text); });
      });
      row += 2 + Math.max(...band.map(g => g[1].length));
    }
    HELP_NOTES.forEach((l, i) => r.text(2, row + i, l, K.textDim));
    r.textCenter(CFG.SCREEN_ROWS - 2, 'any key or click: close', K.textDim);
  }

  return {
    enter, leave, update, draw, returnFromPlaytest, sanitize,
    get state() { return E; },   // (for the automated checks)
  };
})();

G.Game.register('editor', G.Editor);
