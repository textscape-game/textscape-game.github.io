'use strict';
// Everything on screen is a text character drawn on one canvas. Characters are pre-drawn
// into a cache (one small canvas per character + color) and stamped with drawImage.
// Two fonts (Options > Font): 'plain', the system's monospace font, and 'block', the pixel
// letters with a 3D side from js/font.js.
G.Render = (function () {
  const CFG = G.CFG, C = CFG.CELL, K = CFG.COLORS;
  const COLS = CFG.VIEW_COLS, ROWS = CFG.SCREEN_ROWS, VTOP = CFG.VIEW_TOP;
  let canvas, ctx, dpr = 1, cw = 8, ch = 14, fontPx = 12;
  const cache = new Map();
  let font = 'plain';   // the font the cache was drawn with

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

  // a character's picture upside down
  function turned(g) {
    const c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = g.width; c.height = g.height;
    x.translate(0, g.height); x.scale(1, -1);
    x.drawImage(g, 0, 0);
    return c;
  }

  // One character in one color, cw x ch pixels (times scale: the editor's zoom). color can be
  // '#top>#bottom': from the first to the second down the letter (painted once, like any other).
  let ink = null;   // while this is a color, everything is drawn in it (a patch run's bug)
  let flipY = 0;    // while drawing a world upside down: screen y is this minus y (see glyphPx)
  function glyph(chr, color, scale, over) {
    if (ink) color = ink;
    const s = scale || 1;
    const key = chr + '\u0001' + color + (s === 1 ? '' : '\u0001' + s) + (over ? '\u0002' : '');
    let g = cache.get(key);
    if (!g && over) cache.set(key, g = turned(glyph(chr, color, scale)));
    if (!g) {
      if (cache.size > 4000) cache.clear();
      const w = Math.max(1, Math.round(cw * s)), h = Math.max(1, Math.round(ch * s));
      g = document.createElement('canvas');
      g.width = w; g.height = h;
      const gx = g.getContext('2d'), [first, last] = color.split('>');
      if (!(font === 'block' && G.BlockFont && G.BlockFont.draw(gx, chr, first, w, h))) {
        gx.font = 'bold ' + (fontPx * s).toFixed(2) + 'px ' + CFG.FONT;
        gx.textAlign = 'center';
        gx.textBaseline = 'middle';
        gx.fillStyle = first;
        gx.fillText(chr, w / 2, h / 2 + h * 0.03);
      }
      if (last) {
        const fade = gx.createLinearGradient(0, h * 0.38, 0, h * 0.88);
        for (let i = 0; i <= 4; i++) fade.addColorStop(i / 4, G.mixColor(first, last, i / 4));
        gx.globalCompositeOperation = 'source-atop';   // (only where the letter is)
        gx.fillStyle = fade;
        gx.fillRect(0, 0, w, h);
      }
      cache.set(key, g);
    }
    return g;
  }

  // Draw one character with its cell's top-left at device pixel (px, py).
  // sx/sy scale the glyph around its bottom-center (squash & stretch). kx slants it like italic
  // text around the same point: the top moves sideways by kx times the height, the bottom stays.
  function glyphPx(chr, color, px, py, alpha, sx, sy, kx) {
    if (chr === ' ' || alpha <= 0) return;
    const plain = !kx && (!sx || (sx === 1 && sy === 1)), g = glyph(chr, color, 1, plain && !!flipY);
    if (alpha != null && alpha < 1) ctx.globalAlpha = alpha;
    if (kx) {
      const w = cw * (sx || 1), h = ch * (sy || 1);
      ctx.save();
      ctx.translate(Math.round(px + cw / 2), Math.round(py + ch));
      ctx.transform(1, 0, -kx, 1, 0, 0);
      ctx.drawImage(g, -w / 2, -h, w, h);
      ctx.restore();
    } else if (plain) {
      if (flipY) {   // (a ready-made upside-down picture: turning each one while drawing is slow)
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(g, Math.round(px), flipY - Math.round(py) - ch);
        ctx.setTransform(1, 0, 0, -1, 0, flipY);
      } else ctx.drawImage(g, Math.round(px), Math.round(py));
    } else {
      const w = cw * sx, h = ch * sy;
      ctx.drawImage(g, Math.round(px + (cw - w) / 2), Math.round(py + ch - h), Math.round(w), Math.round(h));
    }
    if (alpha != null && alpha < 1) ctx.globalAlpha = 1;
  }

  // a scaled character with its top-left at device pixel (px, py) (the editor's zoomed view)
  function glyphAt(chr, color, px, py, scale, alpha) {
    if (chr === ' ' || alpha <= 0) return;
    if (alpha != null && alpha < 1) ctx.globalAlpha = alpha;
    ctx.drawImage(glyph(chr, color, scale), Math.round(px), Math.round(py));
    if (alpha != null && alpha < 1) ctx.globalAlpha = 1;
  }

  function clear() {
    // a new font (Options, or an imported settings file): draw every character again
    const f = G.Settings && G.Settings.font === 'block' ? 'block' : 'plain';
    if (f !== font) { font = f; cache.clear(); }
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
  // A screen's title, centered: its letters blend from the primary to the secondary color, like the logo.
  function titleCenter(row, str) {
    str = String(str);
    const col = Math.floor((COLS - str.length) / 2), a = K.accent, b = K.accent2;
    const lo = str.search(/\S/), hi = str.replace(/\s+$/, '').length - 1;   // the first and last letter
    for (let i = 0; i < str.length; i++) {
      if (str[i] === ' ') continue;
      glyphPx(str[i], G.mixColor(a, b, hi > lo ? (i - lo) / (hi - lo) : 0), (col + i) * cw, row * ch);
    }
  }
  // the same as a caption on a box's border: on a solid background
  function caption(row, str) {
    fillCells(Math.floor((COLS - str.length) / 2), row, str.length, 1, K.bg);
    titleCenter(row, str);
  }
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
    if (py < -4 * ch || py > canvas.height + 4 * ch) return;   // (a tower's far parts)
    glyphPx(chr, color, px, py, alpha, sx, sy, kx);
  }
  const view = { cell, a: 1 };

  function isWallAt(grid, w, h, x, y) {
    if (x < 0 || y < 0 || x >= w || y >= h) return true;
    return grid[y][x] === '#';
  }

  // [glyph, color] for a tile character at (cx, cy), or null for empty. Walls show '#' only on
  // their edges; inside they are a faint, fixed scatter of ':' and '.'.
  function tileLook(grid, w, h, cx, cy, t) {
    if (t === '#') {
      const exposed = !isWallAt(grid, w, h, cx - 1, cy) || !isWallAt(grid, w, h, cx + 1, cy) ||
        !isWallAt(grid, w, h, cx, cy - 1) || !isWallAt(grid, w, h, cx, cy + 1);
      if (exposed) return ['#', K.wall];
      const r = G.hash2(cx, cy);
      return [r < 0.22 ? ':' : r < 0.5 ? '.' : ' ', K.wallInner];
    }
    const d = t !== ' ' && G.TILES[t];
    return d ? [d.glyph || t, d.color] : null;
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

  // (flip: upside down, a patch run's bug)
  function clipView(flip) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, VTOP * ch, canvas.width, CFG.VIEW_ROWS * ch);
    ctx.clip();
    if (flip) { ctx.translate(0, (2 * VTOP + CFG.VIEW_ROWS) * ch); ctx.scale(1, -1); }
  }
  // Darkness over the play area but for a circle, r cells wide to each side, around world (wx, wy);
  // a: how dark (1 = nothing is seen outside it); flip: the view is upside down (the circle isn't: call
  // it inside clipView(), after setView). The circle is painted once and then stamped, like the
  // characters: a gradient over the whole screen in every frame is far too slow.
  let hole = null;   // { key, c: its canvas }
  function drawDark(wx, wy, r, a, flip) {
    if (!(a > 0)) return;
    const R1 = Math.max(1, Math.round(r * cw)), key = R1 + K.bg;
    if (!hole || hole.key !== key) {
      const c = document.createElement('canvas'), x = c.getContext('2d');
      c.width = c.height = 2 * R1;
      const g = x.createRadialGradient(R1, R1, R1 * 0.55, R1, R1, R1);
      g.addColorStop(0, G.bgA(0)); g.addColorStop(1, G.bgA(1));
      x.fillStyle = g;
      x.fillRect(0, 0, 2 * R1, 2 * R1);
      hole = { key, c };
    }
    const p = toPx(wx, wy), W = canvas.width, top = VTOP * ch, end = top + CFG.VIEW_ROWS * ch;
    const x0 = Math.round(p[0]) - R1, y0 = Math.round(flip ? top + end - p[1] : p[1]) - R1, x1 = x0 + 2 * R1, y1 = y0 + 2 * R1;
    const ya = G.clamp(y0, top, end), yb = G.clamp(y1, top, end), xa = G.clamp(x0, 0, W), xb = G.clamp(x1, 0, W);
    ctx.globalAlpha = Math.min(1, a);
    ctx.fillStyle = K.bg;
    ctx.fillRect(0, top, W, ya - top);        // above, below, left and right of the circle's square
    ctx.fillRect(0, yb, W, end - yb);
    ctx.fillRect(0, ya, xa, yb - ya);
    ctx.fillRect(xb, ya, W - xb, yb - ya);
    if (xb > xa && yb > ya) ctx.drawImage(hole.c, xa - x0, ya - y0, xb - xa, yb - ya, xa, ya, xb - xa, yb - ya);
    ctx.globalAlpha = 1;
  }

  // Faint arrows drifting out of the room's exits.
  function drawExits(room, time) {
    const EX = K.exit;
    const free = (wx, wy) => {
      const t = G.Level.tile(room, Math.floor(wx / C), Math.floor(wy / C));
      return !'#%D=ABcC_'.includes(t);
    };
    const hid = room.def && room.def.secret;                       // a hidden way out gets no arrows
    for (const e of room.exits || []) {
      for (let i = e.a; i <= e.b; i++) {
        if (hid && hid.edge === e.side && i >= hid.from && i <= hid.to) continue;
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

  // Small text (s times the size, e.g. 0.6 for name tags), centered on world x = wx, with its
  // cell's top at world y = wy. parts: [[text, color], ...]
  function label(wx, wy, parts, alpha, s) {
    const step = cw * s, n = parts.reduce((k, q) => k + q[0].length, 0);
    const [px, py] = toPx(wx, wy);
    let x = px - n * step / 2 - cw * (1 - s) / 2;
    for (const [t, c] of parts) for (const chr of t) { glyphPx(chr, c, x, py, alpha, s, s); x += step; }
  }

  // ---------- cosmetics on the @ (js/cosmetics.js) ----------
  // look: a 'look' cosmetic; (bx, by): the device pixel of the @'s bottom middle; color: its color.
  // o: { sx, sy, kx: the @'s squash, stretch and slant; facing: 1 or -1; alpha; size: 1 in a
  // level (bigger in the Cosmetics screen's preview); t: seconds, for animated ones; who, clock, x, y:
  // whose it is, the exact time and where the @ is, for the ones with physics (js/sway.js) }
  const MIRRORED = { '(': ')', ')': '(', '<': '>', '>': '<', '/': '\\', '\\': '/', '[': ']', ']': '[' };
  function lookPx(look, bx, by, color, o) {
    if (!look) return;
    const size = o.size || 1;
    const m = look.mirror && o.facing < 0 ? -1 : 1;
    const put = (q) => {
      if (!q || typeof q.ch !== 'string' || !q.ch) return;
      // (free: something left behind in the room: it doesn't squash, stretch or lean with the @)
      const al = q.a == null ? o.alpha : q.a * (o.alpha == null ? 1 : o.alpha);
      const sx = (!q.free && o.sx) || 1, sy = (!q.free && o.sy) || 1, kx = (!q.free && o.kx) || 0;
      const qc = q.color ? (q.fade ? q.color + '>' + color : q.color) : color;
      const chr = (m < 0 && MIRRORED[q.ch]) || q.ch;   // (else a hat made of / and \ stands on its head)
      const s = (q.s || 1) * size;
      let dx = (q.x || 0) * m * (cw / C) * size * sx;
      const dy = (q.y || 0) * (ch / C) * size * sy;
      dx -= kx * dy;   // the @'s slant: parts higher up move further sideways, as its letter does
      const k = kx + (q.k || 0) * m;
      if (q.r) {       // turned (q.r degrees, clockwise) around its middle, then slanted like the others
        const w = cw * s * sx, h = ch * s * sy;
        ctx.save();
        if (al != null && al < 1) ctx.globalAlpha = al;
        // (moved, slanted and turned in one call: the wings do this 26 times a frame)
        const turn = q.r * m * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
        ctx.transform(cos - k * sin, sin, -sin - k * cos, cos, Math.round(bx + dx), Math.round(by + dy));
        ctx.drawImage(glyph(chr, qc), -w / 2, -h / 2, w, h);
        ctx.restore();
        return;
      }
      // glyphPx scales and slants around the cell's bottom middle: put the part's middle at (bx + dx, by + dy)
      glyphPx(chr, qc, bx + dx - cw / 2, by + dy + ch * s * sy / 2 - ch, al, s * sx, s * sy, k);
    };
    try {
      for (const q of look.parts || []) put(q);
      if (look.draw) look.draw(put, o.t || 0, G.Sway.body(look, o));
    } catch (e) { G.Cosmetics.report('look ' + look.id, e); }   // a broken one shows partly or not at all
  }
  // the same at a world position (the @'s bottom middle)
  function drawLook(look, wx, wy, color, o) {
    const [px, py] = toPx(wx, wy);
    o.x = wx; o.y = wy;
    lookPx(look, px, py, color, o);
  }

  // Other players (multiplayer): a dimmer @ with a small name tag above it. The @ has the color
  // theirs has right now (q.look: e.g. their secondary color after a dash; red flashes when
  // tired); the name tag keeps their primary color. Their cosmetic (q.cos: they send it, js/net.js)
  // is in their secondary color, their primary once the @ shows the secondary one.
  // How solid they look: Options > Display > Other players (G.Settings.othersAlpha, 0.8 by default);
  // the name tag a bit fainter than the @, as before (0.65 at 0.8).
  function drawOthers(list, a) {
    const tick = performance.now() / 1000;
    const al = G.clamp(G.Settings && typeof G.Settings.othersAlpha === 'number' ? G.Settings.othersAlpha : 0.8, 0.1, 1);
    for (const q of list) {
      if (q.dead) continue;           // like your own @: the death burst shows instead
      const x = q.drawX(a), y = q.drawY(a);
      const look = q.tired && G.tiredFlash(tick) ? K.playerTired : (q.look || q.color);
      const me = () => cell(x + 3 - C / 2, y + 7 - C, '@', look, al, q.sx || 1, q.sy || 1, q.lean || 0);
      const cos = q.cos && q.cos.s && G.Cosmetics.get(q.cos.a, 'look');
      if (!cos || !cos.behind) me();
      if (cos) {
        const color = G.Cosmetics.lookColor(!!q.look && q.look === q.cos.s, q.color, q.cos.s);
        G.Render.drawLook(cos, x + 3, y + 7, color, { sx: q.sx, sy: q.sy, kx: q.lean, facing: q.facing, alpha: al, t: tick, who: q });   // (through G.Render: tests watch it)
        if (cos.behind) me();
      }
      const top = cos ? G.Cosmetics.top(cos) : 0;
      label(x + 3, y - 1.5 - C - top, [[q.name.slice(0, 12), q.color]], al * 0.8125, 0.6);
            if (G.Party) G.Party.drawEmote(q.id, x + 3, y - 1.5 - 1.8 * C - top, al);
    }
  }

  // o: { room, camX, camY, ox, oy, player, world, fx, time, alpha, exits, others, hidePlayer,
  //   clock: the time to the frame, between two steps, and who: the same object for every player
  //   that is you (both for js/sway.js),
  //   flip: upside down, ink: everything in this color, under(a), over(a): draw more in the room
  //   (with cell, label...), behind the players and in front of everything }
  const OWN = { u: 1, '{': 1, '}': 1, c: 1, C: 1 };   // wind, cursor blocks: drawn by their objects
  const SIGN_SIZE = 0.85;   // a letter's size in a room's signs (lv.py checks their fit with it)
  function drawWorld(o) {
    const room = o.room;
    const a = o.alpha == null ? 1 : o.alpha;
    clipView(o.flip);
    flipY = o.flip ? (2 * VTOP + CFG.VIEW_ROWS) * ch : 0;
    ink = o.ink || null;
    setView(o.camX, o.camY, o.ox, o.oy);
    drawBackground(room, o.time || 0);
    if (o.exits) drawExits(room, o.time || 0);
    const [x0, x1, y0, y1] = visibleRange(room.w, room.h);
    for (let cy = y0; cy <= y1; cy++) {
      const row = room.grid[cy];
      for (let cx = x0; cx <= x1; cx++) {
        const t = row[cx];
        if (t === ' ' || t === '%' || t === 'A' || t === 'B' || OWN[t]) continue;   // (objects draw these)
        const look = tileLook(room.grid, room.w, room.h, cx, cy, t);
        if (t === '=' && room.lockOf) look[1] = G.keyColor(room.lockOf[cy * room.w + cx]);
        if (look) cell(cx * C, cy * C, look[0], look[1], ink && look[1] === K.wallInner ? 0.3 : 1);
      }
    }
    view.a = a;
    for (const ob of room.objects) ob.render(view);
    // text written in the room itself (level 10's steps): signs: [[column, row, text], ...], from that column on
    const signs = room.def && room.def.signs;
    if (signs && (G.Settings || G.DEFAULT_SETTINGS).showHints) {
      for (const [x, y, text] of signs) label((x + text.length * SIGN_SIZE / 2) * C, y * C, [[text, K.signText]], 0.95, SIGN_SIZE);
    }
    if (o.under) o.under(a);
    if (o.others && o.others.length) drawOthers(o.others, a);
    const p = o.player;
    if (p && p.state !== 'dead' && !o.hidePlayer) {
      const px = p.drawX ? p.drawX(a) : p.x, py = p.drawY ? p.drawY(a) : p.y;
      const lean = p.drawLean ? p.drawLean(a) : 0;
      const worn = G.Cosmetics.equipped('look'), me = () => cell(px + p.w / 2 - C / 2, py + p.h - C, '@', p.color(o.world), 1, p.sx, p.sy, lean);
      if (!worn || !worn.behind) me();
      // your cosmetic (Cosmetics > On your @): the secondary color, the primary once the dash is used up
      const St = G.Settings || G.DEFAULT_SETTINGS;
      const color = G.Cosmetics.lookColor(p.dashes <= 0, St.color, St.dashColor);
      G.Render.drawLook(worn, px + p.w / 2, py + p.h, color, { sx: p.sx, sy: p.sy, kx: lean, facing: p.facing, t: o.time || 0, who: o.who || p, clock: o.clock });
      if (worn && worn.behind) me();
    }
    if (o.fx) {
      for (const q of o.fx.list) {
        const al = q.fade ? Math.max(0, q.life / q.max) : 1;
        const qx = q.px + (q.x - q.px) * a, qy = q.py + (q.y - q.py) * a;
        cell(qx - C / 2, qy - C / 2, q.ch, q.color, q.trail ? al * 0.6 : al, q.sx, q.sy);
      }
    }
    if (o.over) o.over(a);
    ink = null; flipY = 0;
    ctx.restore();
  }

  // ---------- level editor ----------
  // The editor's view: map cell (cx, cy) is drawn zoom times the normal size; camX/camY is the
  // map cell (fractions allowed) at the view's top-left. The view is rows VTOP..VTOP+VIEW_ROWS.
  function editorCellPx(cx, cy, camX, camY, zoom) {
    return [(cx - camX) * cw * zoom, VTOP * ch + (cy - camY) * ch * zoom];
  }
  // Below this zoom letters can't be read: the map is drawn as colored blocks instead.
  const BLOCK_MAP_BELOW = 0.5;
  let mapCache = { grid: null, ver: -1, canvas: null, theme: null };
  // the color of wind of force f (0: the normal one): the weaker the dimmer, the stronger the whiter
  function windColor(f) {
    const n = G.CFG.OBJ.WIND_FORCE; f = f || n;
    return f <= n ? G.mixColor(K.bg, K.wind, 0.4 + 0.6 * f / n) : G.mixColor(K.wind, '#ffffff', (f - n) / (9 - n));
  }
  const isWind = (t) => t === 'u' || t === '{' || t === '}';
  // the color of a tile in the editor; n: its number (the portal's link, the wind's force, the key's group)
  const editorColor = (t, n) => (t === 'O' ? G.portalColor(n) : isWind(t) ? windColor(n) : t === 'k' || t === '=' ? G.keyColor(n) : G.TILES[t].color);
  // the whole room at one pixel per cell, in its tiles' colors (redrawn only when ver changes, or
  // the theme: the spawn and the crystals have the player's colors)
  function blockMap(grid, ver, nums) {
    const theme = G.theme();
    if (mapCache.grid === grid && mapCache.ver === ver && mapCache.theme === theme) return mapCache.canvas;
    const h = grid.length, w = h ? grid[0].length : 0;
    const c = mapCache.canvas || document.createElement('canvas');
    c.width = Math.max(1, w); c.height = Math.max(1, h);
    const g = c.getContext('2d');
    const img = g.createImageData(c.width, c.height), d = img.data;
    const rgb = {};
    const toRgb = (hex) => rgb[hex] || (rgb[hex] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const t = grid[y][x];
        let col = K.bg;
        if (t === '#') col = tileLook(grid, w, h, x, y, t)[0] === '#' ? K.wall : K.wallInner;
        else if (t !== ' ' && G.TILES[t]) col = editorColor(t, nums[y][x]);
        const [r, gg, b] = toRgb(col), i = (y * w + x) * 4;
        d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    mapCache = { grid, ver, canvas: c, theme };
    return c;
  }
  // nums: the numbers of the cells, as big as grid (0: none)
  function drawEditorGrid(grid, camX, camY, zoom, ver, nums) {
    const h = grid.length, w = h ? grid[0].length : 0;
    const z = zoom || 1, zw = cw * z, zh = ch * z;
    clipView();
    // outside the room: darker, with an outline around the room
    ctx.fillStyle = K.editorOutside;
    ctx.fillRect(0, VTOP * ch, canvas.width, CFG.VIEW_ROWS * ch);
    const [ox, oy] = editorCellPx(0, 0, camX, camY, z);
    ctx.fillStyle = K.bg;
    ctx.fillRect(Math.round(ox), Math.round(oy), Math.round(w * zw), Math.round(h * zh));
    if (z < BLOCK_MAP_BELOW) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(blockMap(grid, ver, nums), Math.round(ox), Math.round(oy), Math.round(w * zw), Math.round(h * zh));
      ctx.imageSmoothingEnabled = true;
    } else {
      const x0 = Math.max(0, Math.floor(camX)), x1 = Math.min(w - 1, Math.floor(camX + COLS / z));
      const y0 = Math.max(0, Math.floor(camY)), y1 = Math.min(h - 1, Math.floor(camY + CFG.VIEW_ROWS / z));
      const nudges = G.GLYPH_NUDGE;
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          const t = grid[cy][cx];
          const look = t === ' ' ? ['.', K.editorDot] : tileLook(grid, w, h, cx, cy, t);
          if (!look) continue;
          if (isWind(t)) {   // on a light ground, lighter with the force: an area of wind is seen as one
            const f = nums[cy][cx] || G.CFG.OBJ.WIND_FORCE, px = Math.round(ox + cx * zw), py = Math.round(oy + cy * zh);
            ctx.globalAlpha = 0.03 * f;
            ctx.fillStyle = K.wind;
            ctx.fillRect(px, py, Math.round(ox + (cx + 1) * zw) - px, Math.round(oy + (cy + 1) * zh) - py);
            ctx.globalAlpha = 1;
          }
          if (G.Level.numMax(t)) look[1] = editorColor(t, nums[cy][cx]);
          const n = nudges[look[0]];
          glyphAt(look[0], look[1], ox + cx * zw + (n ? n[0] * zw : 0), oy + cy * zh + (n ? n[1] * zh : 0), z);
        }
      }
    }
    ctx.strokeStyle = K.editorEdge;
    ctx.lineWidth = Math.max(1, Math.round(dpr));
    ctx.strokeRect(Math.round(ox) - 0.5, Math.round(oy) - 0.5, Math.round(w * zw) + 1, Math.round(h * zh) + 1);
    ctx.restore();
  }

  // Death/respawn wipe: columns of characters sweep across the play area, in dark shades of the
  // primary and secondary colors.
  function drawWipe(t, time) {
    const cols = COLS, rows = CFG.VIEW_ROWS, wipe = K.wipe;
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
        glyphPx(chars[Math.floor(hv * chars.length)], wipe[(c + r) % wipe.length], c * cw, (VTOP + r) * ch);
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
    const p = eventPos(e);
    return { col: Math.floor(p.col), row: Math.floor(p.row) };
  }
  // The same, with fractions (where inside the cell), for the editor's zoomed view.
  function eventPos(e) {
    const r = canvas.getBoundingClientRect();
    return { col: (e.clientX - r.left) / r.width * COLS, row: (e.clientY - r.top) / r.height * ROWS };
  }

  return {
    init, resize, clear, glyphPx, glyphAt, text, textCenter, textRight, titleCenter, caption, fillCells, box, label, lookPx, drawLook,
    setView, cell, drawWorld, drawEditorGrid, editorCellPx, BLOCK_MAP_BELOW, windColor, clipView, drawDark, drawWipe, debugRect,
    eventCell, eventPos, tileLook,
    get canvas() { return canvas; }, get ctx() { return ctx; },
    get cw() { return cw; }, get ch() { return ch; },
    ux, uy,
    viewW: () => COLS * cw, viewH: () => CFG.VIEW_ROWS * ch,
  };
})();
