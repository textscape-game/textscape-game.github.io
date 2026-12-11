'use strict';
// In-browser level editor. Edits custom levels (saved automatically to localStorage).
G.Editor = (function () {
  const CFG = G.CFG, K = CFG.COLORS, COLS = CFG.VIEW_COLS, VROWS = CFG.VIEW_ROWS, VTOP = CFG.VIEW_TOP;
  const MAX_W = 400, MAX_H = 200;
  const E = {
    level: null, ri: 0, grid: null, camX: 0, camY: 0, brush: '#',
    undo: [], redo: [], msg: '', msgT: 0, msgErr: false, help: false,
    mouse: { col: -1, row: -1 }, drag: null, delArm: 0, t: 0,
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

  function clampCam() {
    E.camX = G.clamp(E.camX, 0, Math.max(0, roomW() - COLS));
    E.camY = G.clamp(E.camY, 0, Math.max(0, roomH() - VROWS));
  }

  function setCell(cx, cy, ch) {
    if (!(cy >= 0 && cy < roomH() && cx >= 0 && cx < roomW())) return;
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
      pushUndo();
      E.level.rooms.splice(E.ri, 1);
      E.delArm = 0;
      switchRoom(Math.min(E.ri, E.level.rooms.length - 1));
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
    const text = JSON.stringify(plainLevel(), null, 2);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = slug(E.level.name) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    flash('Exported ' + a.download + '.');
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
      const map = rows.map(x => x.padEnd(w, ' ').split('').map(c => (G.isLegend(c) ? c : ' ')).join(''));
      const out = { name: String(r.name || '').slice(0, 40), map };
      if (r.bottomExit) out.bottomExit = true;
      if (Array.isArray(r.hint)) out.hint = r.hint.slice(0, 2).map(h => String(h).replace(/[^\x20-\x7e]/g, '').slice(0, 60));
      return out;
    });
    return { name: String(d.name || 'Imported level').slice(0, 40), rooms };
  }
  function importJson() {
    const inp = document.getElementById('importFile');
    inp.value = '';
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      f.text().then((txt) => {
        try {
          const d = sanitize(JSON.parse(txt));
          const lvl = G.Custom.create(d, d.name);
          openLevel(lvl.id, 0);
          flash('Imported "' + lvl.name + '" as a new level.');
        } catch (e) {
          flash('Import failed: ' + e.message, true);
        }
      });
    };
    inp.click();
  }
  function copyJs() {
    const text = 'G.TEST_LEVELS.push(' + JSON.stringify(plainLevel(), null, 2) + ');\n';
    const fallback = () => G.UI.showModal('Copy this text (Ctrl+C), then paste it at the end of js/levels/test.js:', text);
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => flash('Copied as JS. Paste it at the end of js/levels/test.js.'), fallback);
    } else {
      fallback();
    }
  }
  function ask(label, value) {
    const v = window.prompt(label, value || '');
    G.Input.clear();
    return v;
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
    E.undo = []; E.redo = []; E.camX = 0; E.camY = 0; E.help = false;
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

  function mouseCell() {
    const { col, row } = E.mouse;
    if (!(row >= VTOP && row < VTOP + VROWS && col >= 0 && col < COLS)) return null;
    const cx = col + E.camX, cy = row - VTOP + E.camY;
    if (!(cx < roomW() && cy < roomH())) return null;
    return { cx, cy };
  }

  function handleKey(ev) {
    if (E.help) { E.help = false; return; }
    const k = ev.key, code = ev.code;
    if (ev.ctrl) {
      if (code === 'KeyZ') { if (ev.shift) redo(); else undo(); }
      else if (code === 'KeyY') redo();
      else if (code.startsWith('Arrow')) resize(code, ev.shift);
      return;
    }
    if (code !== 'Delete') E.delArm = 0;
    if (k && k.length === 1 && G.PALETTE.includes(k)) { E.brush = k; return; }
    const dm = /^Digit([0-9])$/.exec(code);
    if (dm) { const n = dm[1] === '0' ? 10 : +dm[1]; if (G.PALETTE[n]) E.brush = G.PALETTE[n]; return; }
    const step = ev.shift ? 8 : 1;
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
      case 'KeyH': E.help = true; return;
      case 'KeyE': exportJson(); return;
      case 'KeyI': importJson(); return;
      case 'KeyC': copyJs(); return;
      case 'KeyR': {
        const n = ask('Room name:', room().name);
        if (n != null) { pushUndo(); room().name = n.slice(0, 40); save(); }
        return;
      }
      case 'KeyL': {
        const n = ask('Level name:', E.level.name);
        if (n != null && n.trim()) { E.level.name = n.trim().slice(0, 40); save(); }
        return;
      }
    }
  }

  function update() {
    E.t += CFG.DT;
    if (E.msgT > 0) E.msgT -= CFG.DT;
    if (E.delArm > 0) E.delArm -= CFG.DT;
    for (const ev of G.Input.state.events) handleKey(ev);
  }

  // ---------- mouse ----------
  function paletteIndexAt(col) {
    const i = Math.floor((col - 1) / 3);
    return col >= 1 && i >= 0 && i < G.PALETTE.length ? i : -1;
  }
  function onMouseDown(e) {
    if (G.Game.scene !== 'editor' || G.UI.modalOpen) return;
    e.preventDefault();
    E.mouse = G.Render.eventCell(e);
    if (E.help) { E.help = false; return; }
    if (E.mouse.row === CFG.SCREEN_ROWS - 1) {
      const i = paletteIndexAt(E.mouse.col);
      if (i >= 0) E.brush = G.PALETTE[i];
      else if (E.mouse.col >= COLS - 8) E.help = true;
      return;
    }
    const c = mouseCell();
    if (e.button === 1) { E.drag = { mode: 'pan', col: E.mouse.col, row: E.mouse.row, camX: E.camX, camY: E.camY }; return; }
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
    E.mouse = G.Render.eventCell(e);
    const d = E.drag;
    if (!d) return;
    if (d.mode === 'pan') {
      E.camX = d.camX - (E.mouse.col - d.col);
      E.camY = d.camY - (E.mouse.row - d.row);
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
  function onWheel(e) {
    if (G.Game.scene !== 'editor') return;
    e.preventDefault();
    const i = G.PALETTE.indexOf(E.brush), n = G.PALETTE.length;
    E.brush = G.PALETTE[(i + (e.deltaY > 0 ? 1 : -1) + n) % n];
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
  const NAMES = {
    ' ': 'eraser', '#': 'wall', '^': 'spike up', 'v': 'spike down', '<': 'spike left', '>': 'spike rt',
    '-': 'platform', '%': 'crumble', '+': 'crystal', 'T': 'spring', '*': 'collect', '@': 'spawn',
  };
  function brushLook(ch) {
    if (ch === '#') return ['#', K.wall];
    if (ch === ' ') return ['x', K.textDim];
    return R().tileLook([[ch]], 1, 1, 0, 0, ch) || [ch, K.text];
  }
  function draw() {
    const r = R();
    r.drawEditorGrid(E.grid, E.camX, E.camY, E.t);
    // overlay: rectangle preview / hover
    const c = mouseCell();
    const drawCellOverlay = (cx, cy, ch, alpha) => {
      const px = (cx - E.camX) * r.cw, py = (cy - E.camY + VTOP) * r.ch;
      if (px < 0 || py < VTOP * r.ch || px >= COLS * r.cw || py >= (VTOP + VROWS) * r.ch) return;
      r.ctx.fillStyle = K.editorHover;
      r.ctx.fillRect(px, py, r.cw, r.ch);
      if (ch !== ' ') {
        const look = brushLook(ch);
        r.glyphPx(look[0], look[1], px, py, alpha);
      } else {
        r.glyphPx('x', K.error, px, py, alpha * 0.6);
      }
    };
    if (E.drag && E.drag.mode === 'rect' && c) {
      const a = E.drag.start;
      for (let y = Math.min(a.cy, c.cy); y <= Math.max(a.cy, c.cy); y++)
        for (let x = Math.min(a.cx, c.cx); x <= Math.max(a.cx, c.cx); x++) drawCellOverlay(x, y, E.drag.ch, 0.6);
    } else if (c && !E.help) {
      drawCellOverlay(c.cx, c.cy, E.brush, 0.6);
    }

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
    if (roomW() > COLS || roomH() > VROWS) {
      const s = 'view ' + E.camX + ',' + E.camY;
      r.textRight(COLS, VTOP + VROWS - 1, s, K.textDim);
    }

    // palette row
    const pr = CFG.SCREEN_ROWS - 1;
    r.fillCells(0, pr, COLS, 1, '#10131a');
    G.PALETTE.forEach((ch, i) => {
      const col = 1 + i * 3, sel = ch === E.brush;
      if (sel) { r.glyphPx('[', K.accent, col * r.cw, pr * r.ch); r.glyphPx(']', K.accent, (col + 2) * r.cw, pr * r.ch); }
      const look = brushLook(ch);
      r.glyphPx(look[0], look[1], (col + 1) * r.cw, pr * r.ch);
    });
    const name = NAMES[E.brush] || (G.TILES[E.brush] && G.TILES[E.brush].name) || '';
    r.text(1 + G.PALETTE.length * 3 + 1, pr, name.slice(0, 10), K.text);
    r.textRight(COLS - 1, pr, 'H help', K.accent);

    if (E.help) drawHelp();
  }

  const HELP = [
    'LEVEL EDITOR',
    '',
    'left drag paint      right drag erase',
    'shift+drag fill a rectangle',
    'brush: click palette, wheel, 1-9 0, or type it',
    'arrows scroll (shift = fast), middle drag too',
    '',
    '[ ] switch room   { } move room   N new room',
    'D duplicate room  Del delete room (twice)',
    'R rename room     L rename level',
    'B bottom exit on/off  ctrl+Z undo  ctrl+Y redo',
    'ctrl+arrows       resize at right/bottom edge',
    'ctrl+shift+arrows resize at left/top edge',
    'P playtest from @   shift+P from mouse cell',
    'E export .json   I import .json   C copy as JS',
    '',
    'Leave a room by its left, right or top edge to',
    'reach the next room. Falling out the bottom kills',
    'unless bottom exit is on. Esc: back to the list',
  ];
  function drawHelp() {
    const r = R();
    const w = 52, h = HELP.length + 2, col = Math.floor((COLS - w) / 2), row = 1;
    r.box(col, row, w, h);
    HELP.forEach((l, i) => r.text(col + 2, row + 1 + i, l, i === 0 ? K.accent : K.text));
  }

  return { enter, leave, update, draw, returnFromPlaytest, sanitize };
})();

G.Game.register('editor', G.Editor);
