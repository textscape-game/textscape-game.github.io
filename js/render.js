'use strict';
// Everything on screen is a text character drawn on one canvas. Characters are pre-drawn
// into a cache (one small canvas per character + color) and stamped with drawImage.
G.Render = (function () {
  const CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS;
  const COLS = CFG.VIEW_COLS, ROWS = CFG.SCREEN_ROWS, VTOP = CFG.VIEW_TOP;
  let canvas, ctx, dpr = 1, cw = 8, ch = 14, fontPx = 12;
  const cache = new Map();

  function init(c) {
    canvas = c;
    ctx = canvas.getContext('2d');
    resize();
    window.addEventListener('resize', resize);
  }

  function resize() {
    dpr = window.devicePixelRatio || 1;
    const W = Math.max(200, window.innerWidth - 8), H = Math.max(150, window.innerHeight - 8);
    const cssCw = Math.max(4, Math.min(W / COLS, H / (ROWS * CFG.ASPECT)));
    cw = Math.max(4, Math.floor(cssCw * dpr));
    ch = Math.round(cw * CFG.ASPECT);
    canvas.width = COLS * cw;
    canvas.height = ROWS * ch;
    canvas.style.width = (canvas.width / dpr) + 'px';
    canvas.style.height = (canvas.height / dpr) + 'px';
    ctx.font = 'bold 100px ' + CFG.FONT;
    const m = ctx.measureText('M').width / 100 || 0.6;
    fontPx = Math.min((cw * 1.0) / m, ch * 0.95);
    cache.clear();
  }

  function glyph(chr, color) {
    const key = chr + '\u0001' + color;
    let g = cache.get(key);
    if (!g) {
      if (cache.size > 4000) cache.clear();
      g = document.createElement('canvas');
      g.width = cw; g.height = ch;
      const gx = g.getContext('2d');
      gx.font = 'bold ' + fontPx.toFixed(2) + 'px ' + CFG.FONT;
      gx.textAlign = 'center';
      gx.textBaseline = 'middle';
      gx.fillStyle = color;
      gx.fillText(chr, cw / 2, ch / 2 + ch * 0.03);
      cache.set(key, g);
    }
    return g;
  }

  // Draw one character with its cell's top-left at device pixel (px, py).
  // sx/sy scale the glyph around its bottom-center (squash & stretch). kx slants it like italic
  // text around the same point: the top moves sideways by kx times the height, the bottom stays.
  function glyphPx(chr, color, px, py, alpha, sx, sy, kx) {
    if (chr === ' ' || alpha <= 0) return;
    const g = glyph(chr, color);
    if (alpha != null && alpha < 1) ctx.globalAlpha = alpha;
    if (kx) {
      const w = cw * (sx || 1), h = ch * (sy || 1);
      ctx.save();
      ctx.translate(Math.round(px + cw / 2), Math.round(py + ch));
      ctx.transform(1, 0, -kx, 1, 0, 0);
      ctx.drawImage(g, -w / 2, -h, w, h);
      ctx.restore();
    } else if (!sx || (sx === 1 && sy === 1)) {
      ctx.drawImage(g, Math.round(px), Math.round(py));
    } else {
      const w = cw * sx, h = ch * sy;
      ctx.drawImage(g, Math.round(px + (cw - w) / 2), Math.round(py + ch - h), Math.round(w), Math.round(h));
    }
    if (alpha != null && alpha < 1) ctx.globalAlpha = 1;
  }

  function clear() {
    ctx.fillStyle = K.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // ---------- screen-grid text (UI) ----------
  function text(col, row, str, color, alpha) {
    str = String(str);
    for (let i = 0; i < str.length; i++) glyphPx(str[i], color || K.text, (col + i) * cw, row * ch, alpha);
  }
  function textCenter(row, str, color, alpha) { text(Math.floor((COLS - String(str).length) / 2), row, str, color, alpha); }
  function textRight(endCol, row, str, color, alpha) { text(endCol - String(str).length, row, str, color, alpha); }
  function fillCells(col, row, w, h, color) {
    ctx.fillStyle = color || K.bg;
    ctx.fillRect(col * cw, row * ch, w * cw, h * ch);
  }
  function box(col, row, w, h, color) {
    fillCells(col, row, w, h, K.bg);
    const c = color || K.box;
    for (let x = 1; x < w - 1; x++) { glyphPx('-', c, (col + x) * cw, row * ch); glyphPx('-', c, (col + x) * cw, (row + h - 1) * ch); }
    for (let y = 1; y < h - 1; y++) { glyphPx('|', c, col * cw, (row + y) * ch); glyphPx('|', c, (col + w - 1) * cw, (row + y) * ch); }
    for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) glyphPx('+', c, (col + x) * cw, (row + y) * ch);
  }

  // ---------- world view ----------
  let vCamX = 0, vCamY = 0, vOx = 0, vOy = 0;
  const ux = () => cw / C, uy = () => ch / C;
  function setView(camX, camY, ox, oy) { vCamX = camX; vCamY = camY; vOx = ox || 0; vOy = (oy || 0) + VTOP * ch; }
  function toPx(wx, wy) { return [vOx + (wx - vCamX) * ux(), vOy + (wy - vCamY) * uy()]; }
  // world glyph: cell top-left at world (wx, wy)
  function cell(wx, wy, chr, color, alpha, sx, sy, kx) {
    const n = G.GLYPH_NUDGE[chr];
    let px = vOx + (wx - vCamX) * ux(), py = vOy + (wy - vCamY) * uy();
    if (n) { px += n[0] * cw; py += n[1] * ch; }
    glyphPx(chr, color, px, py, alpha, sx, sy, kx);
  }
  const view = { cell, a: 1 };

  function isWallAt(grid, w, h, x, y) {
    if (x < 0 || y < 0 || x >= w || y >= h) return true;
    return grid[y][x] === '#';
  }

  // Glyph and color for a tile character. raw = editor view (shows objects and spawn too).
  function tileLook(grid, w, h, cx, cy, t) {
    switch (t) {
      case '#': {
        const exposed = !isWallAt(grid, w, h, cx - 1, cy) || !isWallAt(grid, w, h, cx + 1, cy) ||
          !isWallAt(grid, w, h, cx, cy - 1) || !isWallAt(grid, w, h, cx, cy + 1);
        if (exposed) return ['#', K.wall];
        const r = G.hash2(cx, cy);
        return [r < 0.22 ? ':' : r < 0.5 ? '.' : ' ', K.wallInner];
      }
      case '^': case 'v': case '<': case '>': return [t, K.spike];
      case '-': return ['-', K.platform];
      case '%': return ['%', K.crumble];
      case '+': return ['+', K.crystal];
      case 'T': return ['T', K.spring];
      case '*': return ['*', K.collectible];
      case '@': return ['@', K.player];
      default: return null;
    }
  }

  // visible cell range for the current view
  function visibleRange(w, h) {
    const x0 = vCamX + (0 - vOx) / ux(), x1 = vCamX + (canvas.width - vOx) / ux();
    const y0 = vCamY + (VTOP * ch - vOy) / uy(), y1 = vCamY + ((VTOP + CFG.VIEW_ROWS) * ch - vOy) / uy();
    return [
      Math.max(0, Math.floor(x0 / C) - 1), Math.min(w - 1, Math.floor(x1 / C) + 1),
      Math.max(0, Math.floor(y0 / C) - 1), Math.min(h - 1, Math.floor(y1 / C) + 1),
    ];
  }

  function drawBackground(room, time) {
    const par = 0.3, bx = vCamX * par, by = vCamY * par;
    const gx0 = Math.floor(bx / C) - 1, gy0 = Math.floor(by / C) - 1;
    const cols = COLS + 3, rows = CFG.VIEW_ROWS + 3;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const gx = gx0 + c, gy = gy0 + r;
        const hv = G.hash2(gx * 7 + 3, gy * 13 + 5);
        if (hv > 0.045) continue;
        const px = vOx + (gx * C - bx) * ux(), py = vOy + (gy * C - by) * uy();
        const fwx = vCamX + (px - vOx) / ux() + C / 2, fwy = vCamY + (py - vOy) / uy() + C / 2;
        if (G.Level.tile(room, Math.floor(fwx / C), Math.floor(fwy / C)) !== ' ') continue;
        const a = 0.35 + 0.3 * Math.sin(time * 0.9 + hv * 1000);
        glyphPx(hv < 0.008 ? "'" : hv < 0.014 ? '`' : '.', K.bgDot, px, py, a);
      }
    }
  }

  function clipView() {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, VTOP * ch, canvas.width, CFG.VIEW_ROWS * ch);
    ctx.clip();
  }

  // Faint arrows drifting out of the room's exits.
  function drawExits(room, time) {
    const EX = K.exit;
    const free = (wx, wy) => {
      const t = G.Level.tile(room, Math.floor(wx / C), Math.floor(wy / C));
      return t !== '#' && t !== '%';
    };
    for (const e of room.exits || []) {
      for (let i = e.a; i <= e.b; i++) {
        for (let k = 0; k < 2; k++) {
          const ph = (time * 0.9 + k * 0.5 + i * 0.13) % 1;      // 0..1 along the way out
          const a = Math.sin(ph * Math.PI) * 0.55;
          const d = (ph * 2.2 - 1.6) * C;                          // from 1.6 cells inside to 0.6 outside
          let x, y, ch;                                            // arrow center (world units)
          if (e.side === 'right') { x = room.pw + d; y = (i + 0.5) * C; ch = '>'; }
          else if (e.side === 'left') { x = -d; y = (i + 0.5) * C; ch = '<'; }
          else if (e.side === 'top') { x = (i + 0.5) * C; y = -d; ch = '^'; }
          else { x = (i + 0.5) * C; y = room.ph + d; ch = 'v'; }
          if (free(x, y)) cell(x - C / 2, y - C / 2, ch, EX, a);
        }
      }
    }
  }

  // Other players (multiplayer): a dimmer @ with a small name tag above it.
  function drawOthers(list, a) {
    const S = 0.6, step = cw * S;
    for (const q of list) {
      if (q.dead) continue;           // like your own @: the death burst shows instead
      const x = q.drawX(a), y = q.drawY(a);
      cell(x + 3 - C / 2, y + 7 - C, '@', q.color, 0.8, q.sx || 1, q.sy || 1, q.lean || 0);
      const name = q.name.slice(0, 12);
      const [px, py] = toPx(x + 3, y - 1.5 - C);
      const left = px - name.length * step / 2 - cw * (1 - S) / 2;
      for (let i = 0; i < name.length; i++) glyphPx(name[i], q.color, left + i * step, py, 0.65, S, S);
    }
  }

  // o: { room, camX, camY, ox, oy, player, world, fx, time, alpha, exits, others, hidePlayer }
  function drawWorld(o) {
    const room = o.room;
    const a = o.alpha == null ? 1 : o.alpha;
    clipView();
    setView(o.camX, o.camY, o.ox, o.oy);
    drawBackground(room, o.time || 0);
    if (o.exits) drawExits(room, o.time || 0);
    const [x0, x1, y0, y1] = visibleRange(room.w, room.h);
    for (let cy = y0; cy <= y1; cy++) {
      const row = room.grid[cy];
      for (let cx = x0; cx <= x1; cx++) {
        const t = row[cx];
        if (t === ' ' || t === '%') continue;
        const look = tileLook(room.grid, room.w, room.h, cx, cy, t);
        if (look) cell(cx * C, cy * C, look[0], look[1]);
      }
    }
    view.a = a;
    for (const ob of room.objects) ob.render(view);
    if (o.others && o.others.length) drawOthers(o.others, a);
    const p = o.player;
    if (p && p.state !== 'dead' && !o.hidePlayer) {
      const px = p.drawX ? p.drawX(a) : p.x, py = p.drawY ? p.drawY(a) : p.y;
      cell(px + p.w / 2 - C / 2, py + p.h - C, '@', p.color(o.world), 1, p.sx, p.sy, p.drawLean ? p.drawLean(a) : 0);
    }
    if (o.fx) {
      for (const q of o.fx.list) {
        const al = q.fade ? Math.max(0, q.life / q.max) : 1;
        const qx = q.px + (q.x - q.px) * a, qy = q.py + (q.y - q.py) * a;
        cell(qx - C / 2, qy - C / 2, q.ch, q.color, q.trail ? al * 0.6 : al, q.sx, q.sy);
      }
    }
    ctx.restore();
  }

  // Editor: raw map grid (array of char arrays), camera in whole cells.
  function drawEditorGrid(grid, camCX, camCY, time) {
    const h = grid.length, w = h ? grid[0].length : 0;
    clipView();
    setView(camCX * C, camCY * C, 0, 0);
    const [x0, x1, y0, y1] = visibleRange(w, h);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const t = grid[cy][cx];
        if (t === ' ') { cell(cx * C, cy * C, '.', K.editorDot); continue; }
        const look = tileLook(grid, w, h, cx, cy, t);
        if (look) cell(cx * C, cy * C, look[0], look[1]);
      }
    }
    ctx.restore();
  }

  // Death/respawn wipe: columns of characters sweep across the play area.
  function drawWipe(t, time) {
    const cols = COLS, rows = CFG.VIEW_ROWS;
    const chars = '#%@*+=:';
    const frame = Math.floor(time * 20);
    for (let c = 0; c < cols; c++) {
      const j = G.hash2(c, 7) * 0.18;
      const pos = c / cols * 0.82 + j;
      const covered = t < 0.5 ? pos < t * 2 : pos > (t - 0.5) * 2;
      if (!covered) continue;
      fillCells(c, VTOP, 1, rows, K.bg);
      for (let r = 0; r < rows; r++) {
        const hv = G.hash2(c * 31 + r, frame + r);
        glyphPx(chars[Math.floor(hv * chars.length)], K.wipe[(c + r) % K.wipe.length], c * cw, (VTOP + r) * ch);
      }
    }
  }

  // Device-pixel rectangle outline for the debug view.
  function debugRect(wx, wy, w, h, color) {
    const [px, py] = toPx(wx, wy);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(px) + 0.5, Math.round(py) + 0.5, Math.round(w * ux()), Math.round(h * uy()));
  }

  // Convert a mouse event to screen grid cell.
  function eventCell(e) {
    const r = canvas.getBoundingClientRect();
    return {
      col: Math.floor((e.clientX - r.left) / r.width * COLS),
      row: Math.floor((e.clientY - r.top) / r.height * ROWS),
    };
  }

  return {
    init, resize, clear, glyphPx, text, textCenter, textRight, fillCells, box,
    setView, cell, drawWorld, drawEditorGrid, drawWipe, debugRect, eventCell, tileLook,
    get canvas() { return canvas; }, get ctx() { return ctx; },
    get cw() { return cw; }, get ch() { return ch; },
    ux, uy,
    viewW: () => COLS * cw, viewH: () => CFG.VIEW_ROWS * ch,
  };
})();
