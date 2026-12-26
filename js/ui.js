'use strict';
// Menus and screens: title, level select, options/assist, pause, stats. Also the copy-text modal.
(function () {
  const CFG = G.CFG, K = CFG.COLORS, COLS = CFG.VIEW_COLS, ROWS = CFG.SCREEN_ROWS;
  const R = () => G.Render;
  const I = () => G.Input.state;

  // ---------- modal (plain HTML, for copying text) ----------
  G.UI = {
    modalOpen: false,
    showModal(message, textValue) {
      const m = document.getElementById('modal');
      document.getElementById('modalMsg').textContent = message;
      document.getElementById('modalClose').style.color = K.accent;   // the primary color, like the menus
      const ta = document.getElementById('modalText');
      ta.value = textValue;
      m.hidden = false;
      this.modalOpen = true;
      setTimeout(() => { ta.focus(); ta.select(); }, 0);
    },
    closeModal() {
      document.getElementById('modal').hidden = true;
      this.modalOpen = false;
      G.Input.clear();
    },
    // Save text as a .json file (it goes to the browser's downloads; works from a file page too).
    download(name, text) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    },
    // Let the player choose a .json file; fn(text, fileName) gets what's in it.
    pickFile(fn) {
      const inp = document.getElementById('importFile');
      inp.value = '';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (f) f.text().then((text) => fn(text, f.name));
      };
      inp.click();
    },
    // Open a website in a new tab. If the browser blocks that, show the address to copy.
    openLink(url) {
      let w = null;
      try { w = window.open(url, '_blank'); } catch (e) { /* blocked */ }
      if (w) { try { w.opener = null; } catch (e) { /* ignore */ } } else this.showModal('Could not open a new tab. The address:', url);
    },
    // how far a wheel event moved, in pixels (some browsers count in lines or pages)
    wheelPx: (e) => e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 600 : 1),
  };
  window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('modalClose').addEventListener('click', () => G.UI.closeModal());
    window.addEventListener('keydown', (e) => { if (G.UI.modalOpen && e.key === 'Escape') { e.preventDefault(); G.UI.closeModal(); } });
  });

  // ---------- one-line text box (chat, server address, name), drawn in the game's font ----------
  // The game keeps running underneath; while the box is open every key goes to it.
  // opts (optional, e.g. the chat's history): { key(ev): true if it used the key, wheel(px), draw(row):
  // draws above the box, whose top row is row }
  let entry = null;   // { label, value, max, done, ok, opts }
  G.UI.ask = function (label, value, max, done, ok, opts) {
    if (entry) closeEntry(false);
    // held: the key that opened the box (e.g. the chat key) may still be down; its auto-repeat
    // must not type into the box
    entry = { label, value: G.toAscii(value).slice(0, max || 40), max: max || 40, done, ok: ok || 'OK', held: true, opts: opts || {} };
    G.Input.startText(entryKey);
  };
  G.UI.asking = () => !!entry;
  function closeEntry(accept) {
    const e = entry;
    entry = null;
    G.Input.stopText();
    if (e && e.done) e.done(accept ? e.value.trim() : null);
  }
  function entryKey(ev) {
    if (!entry) return;
    if (ev.paste != null) { entryInsert(ev.paste); return; }
    if (ev.repeat && entry.held) return;
    entry.held = false;
    if (entry.opts.key && entry.opts.key(ev)) return;
    if (ev.key === 'Enter' || ev.key === 'Escape') {
      if (!ev.repeat) closeEntry(ev.key === 'Enter');   // a held Enter must not send at once
      return;
    }
    if (ev.key === 'Backspace') {
      entry.value = ev.ctrlKey ? entry.value.replace(/\S*\s*$/, '') : entry.value.slice(0, -1);
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) return;   // Ctrl+V arrives as a paste event
    if (ev.key && ev.key.length === 1) entryInsert(ev.key);
  }
  function entryInsert(s) { entry.value = (entry.value + G.toAscii(s)).slice(0, entry.max); }
  G.UI.drawOverlay = function () {
    drawPopup();
    if (G.Party) G.Party.draw();   // a race's invitation
    if (!entry) return;
    const r = R(), row = ROWS - 5, w = COLS - 4;
    if (entry.opts.draw) entry.opts.draw(row);
    r.box(2, row, w, 3, K.accent);
    const label = entry.label + ' ';
    const room = w - 4 - label.length - 1;
    const v = entry.value.length > room ? entry.value.slice(entry.value.length - room) : entry.value;
    r.text(4, row + 1, label, K.textDim);
    r.text(4 + label.length, row + 1, v, K.text);
    if (Math.floor(performance.now() / 400) % 2 === 0) r.text(4 + label.length + v.length, row + 1, '_', K.accent);
    const help = ' Enter ' + entry.ok + '   Esc cancel ';
    const col = 2 + w - 2 - help.length;
    r.fillCells(col, row + 2, help.length, 1, K.bg);
    r.text(col, row + 2, help, K.textDim);
  };
  // the mouse wheel goes to a box with opts.wheel (the chat's history)
  window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('screen').addEventListener('wheel', (e) => {
      if (!entry || !entry.opts.wheel) return;
      e.preventDefault();
      entry.opts.wheel(G.UI.wheelPx(e));
    }, { passive: false });
  });

  // ---------- generic menu ----------
  class Menu {
    constructor(items) { this.items = items; this.sel = 0; this.skip(1); }
    skip(d) {
      const n = this.items.length;
      for (let i = 0; i < n && this.items[this.sel] && this.items[this.sel].header; i++) this.sel = (this.sel + d + n) % n;
    }
    move(d) {
      const n = this.items.length;
      if (!n) return;
      this.sel = (this.sel + d + n) % n;
      this.skip(d);
    }
    update() {
      const inp = I();
      if (inp.rep.mUp) this.move(-1);
      if (inp.rep.mDown) this.move(1);
      const it = this.items[this.sel];
      if (!it) return;
      if (it.change && (inp.rep.mLeft || inp.rep.mRight)) it.change(inp.rep.mRight ? 1 : -1);
      else if (inp.hit.confirm) { if (it.action) it.action(); else if (it.change) it.change(1); }
    }
    // centered list
    draw(row, width) {
      this.items.forEach((it, i) => {
        const val = it.value ? it.value() : null;
        let label = it.label;
        // values changed with left/right get arrows; values edited with Enter (it.plain) don't
        if (val != null) label = label.padEnd(width - 10) + (it.plain ? '  ' + val : '< ' + String(val).padEnd(5) + '>');
        const sel = i === this.sel;
        const col = Math.floor((COLS - width) / 2);
        if (it.header) { R().text(col, row + i, label, K.textDim); return; }
        R().text(col - 2, row + i, sel ? '>' : ' ', K.accent);
        R().text(col, row + i, label, sel ? K.accent : (it.dim ? K.textDim : K.text));
        if (it.swatch) R().text(col + label.length + 2, row + i, '@', it.swatch());
      });
    }
  }
  G.Menu = Menu;

  // A menu whose rows can be groups that open and close (Options). tree: rows, where a group is
  // { group: 'Name', note, items: [rows] }. open: a Set of the open groups' names (the caller keeps
  // it, so groups stay open the next time). On a group, Enter or right opens it, Enter or left
  // closes it. A row's dim may be a function. Shows `rows` lines at a time, scrolling to keep the
  // chosen row in view.
  class GroupMenu extends Menu {
    constructor(tree, open) {
      super([]);
      this.tree = tree; this.open = open; this.scroll = 0;
      for (const g of tree) {
        if (!g.group) continue;
        if (g.label == null) g.label = g.group;
        for (const it of g.items) it.inGroup = g;
      }
      this.rebuild();
    }
    rebuild() {
      const cur = this.items[this.sel];
      this.items = [];
      for (const it of this.tree) {
        this.items.push(it);
        if (it.group && this.open.has(it.group)) this.items.push(...it.items);
      }
      this.sel = Math.max(0, this.items.indexOf(cur));
    }
    setOpen(g, on) {
      if (on) this.open.add(g.group); else this.open.delete(g.group);
      this.rebuild();
    }
    update() {
      const inp = I(), it = this.items[this.sel];
      if (it && it.group && !inp.rep.mUp && !inp.rep.mDown) {
        const isOpen = this.open.has(it.group);
        if (inp.rep.mRight || (inp.hit.confirm && !isOpen)) this.setOpen(it, true);
        else if (inp.rep.mLeft || (inp.hit.confirm && isOpen)) this.setOpen(it, false);
        return;
      }
      super.update();
    }
    // rows from screen row `row`, `rows` of them; group names at col, their rows 2 further in,
    // values at valCol
    draw(row, rows, col, valCol) {
      const n = this.items.length;
      if (this.sel < this.scroll) this.scroll = this.sel;
      if (this.sel >= this.scroll + rows) this.scroll = this.sel - rows + 1;
      this.scroll = G.clamp(this.scroll, 0, Math.max(0, n - rows));
      for (let i = 0; i < rows && this.scroll + i < n; i++) {
        const it = this.items[this.scroll + i], y = row + i, sel = this.scroll + i === this.sel;
        R().text(col - 2, y, sel ? '>' : ' ', K.accent);
        if (it.group) {   // a group's name, in the secondary color
          R().text(col, y, (this.open.has(it.group) ? '- ' : '+ ') + it.group, K.accent2);
          continue;
        }
        const dim = typeof it.dim === 'function' ? it.dim() : it.dim;
        const color = sel ? K.accent : (dim ? K.textDim : K.text);
        R().text(it.inGroup ? col + 2 : col, y, it.label, color);
        const val = it.value ? String(it.value()) : null;
        if (val == null) continue;
        // values changed with left/right get arrows; values edited with Enter (it.plain) don't
        const v = it.plain ? val : '< ' + val + ' >';
        R().text(valCol, y, v, color);
        if (it.swatch) R().text(valCol + v.length + 2, y, '@', it.swatch());
      }
      // more above / below
      const edge = valCol + 17;
      if (this.scroll > 0) R().text(edge, row, '^', K.textDim);
      if (this.scroll + rows < n) R().text(edge, row + rows - 1, 'v', K.textDim);
    }
  }
  G.GroupMenu = GroupMenu;

  // ---------- big title text ----------
  // The logo's letters are made of small '#'s, closer together than the text grid and each on a
  // tile of its own shade, so every stroke reads as one solid line.
  const FONT5 = {
    T: ['#####', '  #  ', '  #  ', '  #  ', '  #  '],
    E: ['#####', '#    ', '#### ', '#    ', '#####'],
    X: ['#   #', ' # # ', '  #  ', ' # # ', '#   #'],
    S: [' ####', '#    ', ' ### ', '    #', '#### '],
    C: [' ####', '#    ', '#    ', '#    ', ' ####'],
    A: [' ### ', '#   #', '#####', '#   #', '#   #'],
    P: ['#### ', '#   #', '#### ', '#    ', '#    '],
    ' ': [' ', ' ', ' ', ' ', ' '],
  };
  function bigText(str) {
    const rows = ['', '', '', '', ''];
    for (const c of str) {
      const g = FONT5[c] || FONT5[' '];
      for (let i = 0; i < 5; i++) rows[i] += g[i] + ' ';
    }
    return rows.map(r => r.replace(/\s+$/, ''));
  }
  const LOGO = bigText(CFG.TITLE);
  const LOGO_W = Math.max(...LOGO.map(r => r.length));
  const LOGO_DOTS = [];   // [x, y] of every '#'
  LOGO.forEach((line, y) => { for (let x = 0; x < line.length; x++) if (line[x] !== ' ') LOGO_DOTS.push([x, y]); });

  let logoTheme = null, logoColors = null;   // worked out again when your colors change
  function logoPalette() {
    const th = G.theme();
    if (th !== logoTheme) {
      logoTheme = th;
      // top to bottom: the primary color blending into the secondary one
      const face = LOGO.map((_, y) => G.mixColor(th.accent, th.accent2, y / (LOGO.length - 1)));
      const lit = face.map(c => G.mixColor(c, '#ffffff', 0.65));
      logoColors = {
        face, lit, under: face.map(c => G.mixColor(K.bg, c, 0.38)), underLit: lit.map(c => G.mixColor(K.bg, c, 0.45)),
        shadow: G.mixColor(K.bg, th.accent, 0.2),
      };
    }
    return logoColors;
  }

  // row: its top (it is under 3 rows tall); t: seconds
  function drawLogo(row, t) {
    const r = R(), ctx = r.ctx, cw = r.cw, ch = r.ch, col = logoPalette();
    const w = Math.max(2, Math.round(cw * 0.75)), h = Math.max(3, Math.round(ch * 0.57));   // one '#' and its tile
    const x0 = Math.floor((COLS * cw - LOGO_W * w) / 2), y0 = row * ch;
    const sx = Math.max(1, Math.round(cw * 0.22)), sy = Math.max(1, Math.round(ch * 0.15));
    const band = (t * 9) % (LOGO_W + 70) - 8;   // a slow shine that sweeps across now and then
    ctx.fillStyle = col.shadow;
    for (const [x, y] of LOGO_DOTS) ctx.fillRect(x0 + x * w + sx, y0 + y * h + sy, w, h);
    for (const [x, y] of LOGO_DOTS) {
      const shine = Math.abs(x + y * 0.8 - band) < 2;
      ctx.fillStyle = (shine ? col.underLit : col.under)[y];
      ctx.fillRect(x0 + x * w, y0 + y * h, w, h);
      r.glyphPx('#', (shine ? col.lit : col.face)[y], x0 + x * w + (w - cw) / 2, y0 + y * h + (h - ch) / 2);
    }
  }

  // a medal as a small colored letter, for the level's best time (js/ghost.js)
  const medalOf = (key) => (G.Medals ? G.Medals.of(key, G.Progress.get(key).best) : null);
  function levelInfo(key, level) {
    const pr = G.Progress.get(key);
    const total = G.Level.countCollectibles(level);
    let s = pr.best != null ? G.fmtTime(pr.best) : (pr.cleared ? 'cleared ' : '--:--.--');
    if (total) s += '  *' + G.Level.countCollected(level, pr) + '/' + total;
    else s += '      ';
    return s;
  }

  // ---------- title ----------
  // The logo, the menu on the left, a little room that plays itself on the right, and your progress
  // below.
  const MENU_ROWS = [6, 7, 8, 9, 11, 12, 13, 15, 16, 17];   // the menu items' rows, in groups
  const BAR = { col: 2, w: 19 };                     // behind the chosen one
  const FRAME = { col: 22, row: 5, w: 32, h: 13 };   // the scene is inside its border: 30 x 11 cells
  // the scene: its room, and the keys that play it (js/demo.js)
  const SCENE_ROOM = { map: [
    '                              ',
    '                              ',
    '                          *   ',
    '                              ',
    '                            ##',
    '                    +       ##',
    '                            ##',
    '                            ##',
    ' @                        T ##',
    '#######    #######    ########',
    '#######^^^^#######^^^^########',
  ] };
  const SCENE_DEMO = { loop: 60, keys: [
    [70, ''],
    [24, 'R'], [20, 'Rj'], [18, 'R'], [48, ''],                  // over the first spikes
    [12, 'R'], [12, 'Rj'], [1, 'Rx'], [9, 'R'], [46, ''],        // jump and dash over the next, through the crystal
    [16, 'R'], [16, ''], [1, 'Rx'], [20, 'R'],                   // the spring, the collectible, and out
  ] };
  const FADE = 18;   // frames the scene takes to fade in and out
  const sceneView = { room: null, player: null, world: null, fx: null, camX: 0, camY: 0, ox: 0, oy: 0, time: 0, alpha: 1, hidePlayer: false };

  // a few faint dots that drift slowly past behind everything
  const DOTS = [];
  for (let i = 0; i < 56; i++) {
    DOTS.push({
      x: G.hash2(i, 11) * COLS, row: Math.floor(G.hash2(i, 23) * (FRAME.row + FRAME.h)), speed: 0.08 + 0.25 * G.hash2(i, 37),
      ch: ['.', '.', "'", '`'][i % 4], phase: G.hash2(i, 41) * 6.28,
    });
  }
  function drawDots(t) {
    const r = R();
    for (const d of DOTS) {
      const x = ((d.x - t * d.speed) % COLS + COLS) % COLS;
      if (x < BAR.col + BAR.w && d.row >= MENU_ROWS[0] && d.row <= MENU_ROWS[MENU_ROWS.length - 1]) continue;   // (not in the menu)
      r.glyphPx(d.ch, K.bgDot, x * r.cw, d.row * r.ch, 0.45 + 0.3 * Math.sin(t * 0.9 + d.phase));
    }
  }

  // your progress as one line: [[text, color], ...]. (The main levels only.)
  function progressLine() {
    const s = G.Levels.secret(), all = G.ACHIEVEMENTS || [];
    const got = all.filter(a => G.Cosmetics.earned(a.id)).length;
    if (!s.beaten && !s.stars && !got) return [['new here? press Enter to play', K.accent]];
    return [
      ['beaten ', K.textDim], [s.beaten + '/' + s.levels, K.accent],
      ['     * ', K.collectible], [s.stars + '/' + s.allStars, K.accent],
      ['     achievements ', K.textDim], [got + '/' + all.length, K.accent],
    ];
  }

  const title = {
    enter() {
      this.t = 0;
      this.bar = null;    // the highlight's row, as it slides
      this.info = null;   // the progress line (worked out once per visit)
      if (this.demo) this.demo.restart();
      this.menu = new Menu([
        { label: 'Play', action: () => G.Game.setScene('select', { mode: 'play' }) },
        { label: 'Endless climb', action: () => G.Game.setScene('climb') },
        { label: 'Patch run', action: () => G.Game.setScene('patch') },
        { label: 'Multiplayer', action: () => G.Game.setScene('multi', { back: 'title' }) },
        { label: 'Level editor', action: () => G.Game.setScene('select', { mode: 'edit' }) },
        { label: 'Cosmetics', action: () => G.Game.setScene('cosmetics', { back: 'title' }) },
        { label: 'Achievements', action: () => G.Game.setScene('achievements', { back: 'title' }) },
        { label: 'Options & assist', action: () => G.Game.setScene('options', { back: 'title' }) },
        { label: "What's new", action: () => G.Game.setScene('news', { back: 'title' }) },
        { label: 'Feedback', action: () => G.Game.setScene('feedback') },
      ]);
    },
    // the player of the live scene (made when first needed)
    scene() {
      if (!this.demo && G.Demo) this.demo = G.Demo.runner(SCENE_ROOM, SCENE_DEMO, { fx: true });
      return this.demo;
    },
    update() {
      if (G.Move.ready) { G.Game.setScene('move'); return; }   // saves from the old address: ask first
      if (G.Share.ready) { G.Game.setScene('shared'); return; }   // a link to a level (js/share.js)
      if (!G.News.checked && !G.Move.busy && !G.Share.busy) {   // (once per page load)
        G.News.checked = true;
        if (G.News.unseen()) { G.Game.setScene('news', { back: 'title' }); return; }
      }
      this.t += CFG.DT;
      const demo = this.scene();
      if (demo) demo.update();
      if (G.Seasons) G.Seasons.titleUpdate(CFG.DT, I().events);   // snow, bats, hidden codes (js/seasons.js)
      if (G.Game.current !== title) return;
      this.menu.update();
      const to = MENU_ROWS[this.menu.sel];
      this.bar = this.bar == null ? to : this.bar + (to - this.bar) * Math.min(1, CFG.DT * 22);
    },
    // (also drawn behind the What's new box and the saves question, when update may not have run)
    draw() {
      const t = this.t || 0;
      drawDots(t);
      drawLogo(1, t);
      this.drawScene(t);
      if (this.menu) this.drawMenu();
      this.drawFooter();
      if (G.Seasons) G.Seasons.drawTitle(R(), t);
    },
    drawMenu() {
      const r = R(), sel = this.menu.sel;
      const y = Math.round((this.bar == null ? MENU_ROWS[sel] : this.bar) * r.ch);
      r.ctx.fillStyle = K.paletteSel;
      r.ctx.fillRect(BAR.col * r.cw, y, BAR.w * r.cw, r.ch);
      r.ctx.fillStyle = K.accent;
      r.ctx.fillRect(BAR.col * r.cw, y, Math.max(2, Math.round(r.cw * 0.2)), r.ch);
      this.menu.items.forEach((it, i) => {
        const row = MENU_ROWS[i], on = i === sel;
        if (on) r.text(BAR.col, row, '>', K.accent);
        r.text(BAR.col + 2, row, i ? it.label : it.label.toUpperCase(), on ? K.accent : K.text);
      });
    },
    drawScene(t) {
      const r = R(), ctx = r.ctx;
      r.box(FRAME.col, FRAME.row, FRAME.w, FRAME.h, K.box);
      const demo = this.scene();
      if (!demo) return;
      const col = FRAME.col + 1, row = FRAME.row + 1, w = FRAME.w - 2, h = FRAME.h - 2;
      const v = sceneView;
      v.room = demo.room; v.player = demo.player; v.world = demo.world; v.fx = demo.fx;
      v.ox = col * r.cw; v.oy = (row - CFG.VIEW_TOP) * r.ch;
      v.time = t; v.hidePlayer = !!demo.gone;
      v.alpha = demo.blend(G.Game.scene === 'title' ? G.Game.alpha : 1);
      v.clock = t + (G.Game.scene === 'title' ? G.Game.alpha : 1) * CFG.DT;
      ctx.save();
      ctx.beginPath(); ctx.rect(col * r.cw, row * r.ch, w * r.cw, h * r.ch); ctx.clip();
      r.drawWorld(v);   // (the room as a level shows it, with your colors and what you wear)
      ctx.restore();
      const dark = 1 - Math.min(demo.loops ? demo.frame : FADE, demo.endAt - demo.frame) / FADE;
      if (dark > 0) r.fillCells(col, row, w, h, G.bgA(Math.min(1, dark)));
    },
    drawFooter() {
      const r = R();
      const line = this.info || (this.info = progressLine());
      let col = Math.floor((COLS - line.reduce((n, q) => n + q[0].length, 0)) / 2);
      for (const [s, c] of line) { r.text(col, 19, s, c); col += s.length; }
      if (G.Net && G.Net.connected) r.textCenter(20, G.Net.statusText().slice(0, COLS), K.good);
      r.textCenter(21, 'arrows + ' + G.Binds.first('jump') + ' / Enter to choose', K.textDim);
      if (G.builtinProblems && G.builtinProblems.length) {
        r.text(0, 0, ('! ' + G.builtinProblems.length + ' level problem(s): ' + G.builtinProblems[0]).slice(0, COLS), K.error);
      }
      // the bottom line: why saves may be missing
      if (!G.Store.available()) r.textCenter(ROWS - 1, 'storage unavailable: progress will not be saved', K.warn);
      else if (G.Store.failed()) r.textCenter(ROWS - 1, 'could not save: browser storage is full or blocked', K.warn);
      else if (G.devLocal()) r.textCenter(ROWS - 1, 'local copy: saves here are separate from the website', K.textDim);
    },
  };

  // ---------- level select (mode: play | edit) ----------
  // Playing: pages, switched with left/right: the main levels 10 at a time (and The Gauntlet once it
  // has been found), Community, Your levels. Editing: one list.
  // arg: { mode, page (0-based), at: a level's key to select, next: true (or the next one to beat) }
  const COPY_NOTE = 'Editing a copy. The original level is unchanged.';
  function pageList() {
    const L = G.Levels, start = (lv, key) => G.Game.setScene('play', { level: lv, key, startRoom: 0 });
    const main = G.TEST_LEVELS, pages = [];
    const foot = () => { const s = L.secret(); return 'beaten ' + s.beaten + '/' + s.levels + '   * ' + s.stars + '/' + s.allStars; };
    const row = (lv) => {
      const open = L.allowed(lv), i = main.indexOf(lv), key = L.key(lv);
      return open
        ? { label: L.title(lv), key, info: () => levelInfo(key, lv), action: () => start(lv, key) }
        : { label: L.title(lv), key, dim: true, info: () => 'locked', action: () => select.flash('Beat ' + main[i - 1].name + ' without assists first.') };
    };
    for (let a = 0; a < main.length; a += L.PAGE) {
      const part = main.slice(a, a + L.PAGE), last = a + L.PAGE >= main.length;
      pages.push({ name: 'Levels ' + (a + 1) + '-' + (a + part.length), foot, items: () => {
        const out = part.map(row);
        if (last && L.gauntletVisible()) out.push({ header: true, label: '' }, row(G.SECRET_LEVEL));
        return out;
      } });
    }
    // the same levels turned left to right: each opens once the normal one is beaten
    const turned = (lv) => {
      const m = L.mirrorOf(lv), key = L.mirrorKey(lv);
      return L.allowed(m)
        ? { label: L.title(m), key, info: () => levelInfo(key, m), action: () => start(m, key) }
        : { label: L.title(m), key, dim: true, info: () => 'locked', action: () => select.flash('Beat the normal ' + lv.name + ' without assists first.') };
    };
    for (let a = 0; a < main.length; a += L.PAGE) {
      const part = main.slice(a, a + L.PAGE), last = a + L.PAGE >= main.length;
      pages.push({ name: 'Mirror ' + (a + 1) + '-' + (a + part.length), items: () => {
        const out = part.map(turned);
        if (last && G.SECRET_LEVEL && L.beaten(G.SECRET_LEVEL)) out.push({ header: true, label: '' }, turned(G.SECRET_LEVEL));
        return out;
      } });
    }
    // chases and the like (js/levels/chase.js), under a heading for each `group`
    if ((G.CHASE_LEVELS || []).length) pages.push({ name: 'Extras', items: () => {
      const out = [];
      let group = null;
      for (const lv of G.CHASE_LEVELS) {
        const key = L.chaseKey(lv), g = lv.group || 'chase';
        if (g !== group) { if (group) out.push({ header: true, label: '' }); out.push({ header: true, label: g }); group = g; }
        out.push(L.allowed(lv) ? { label: lv.name, key, info: () => levelInfo(key, lv), action: () => start(lv, key) }
          : { label: lv.name, key, dim: true, info: () => 'locked', action: () => select.flash('Beat ' + L.extraAfter(lv).name + ' without assists first.') });
      }
      return out;
    } });
    pages.push({ name: 'Community', items: () => {
      const list = G.COMMUNITY_LEVELS || [];
      if (!list.length) return [{ header: true, label: 'No community levels yet.' }];
      return list.map((lv) => ({ label: lv.name + (lv.author ? '  by ' + lv.author : ''), key: L.communityKey(lv), info: () => levelInfo(L.communityKey(lv), lv), action: () => start(lv, L.communityKey(lv)) }));
    } });
    pages.push({ name: 'Your levels', items: () => {
      const list = G.Custom.list();
      if (!list.length) return [{ header: true, label: 'Nothing here yet: make one in the level editor.' }];
      return list.map((lv) => ({ label: lv.name, id: lv.id, key: 'c:' + lv.id, info: () => levelInfo('c:' + lv.id, lv), action: () => select.playCustom(lv) }));
    } });
    return pages;
  }

  const select = {
    enter(arg) {
      this.mode = arg.mode || this.mode || 'play';
      this.msg = ''; this.msgT = 0; this.delArm = null;
      this.pages = this.mode === 'play' ? pageList() : [];
      this.page = 0;
      if (this.mode === 'play') {
        const next = G.Levels.next();
        let at = arg.at || null;
        if (next && (!at || (arg.next && G.Levels.byKey(at) && at.startsWith('b:')))) at = G.Levels.key(next);
        if (arg.page != null) { this.page = G.clamp(arg.page, 0, this.pages.length - 1); at = null; }
        else {
          const i = this.pages.findIndex(p => p.items().some(it => it.key && it.key === at));
          if (i >= 0) this.page = i; else at = null;
        }
        this.build(at);
      } else this.build(arg.selectId);
    },
    // selectId: a custom level's id or any level's key
    build(selectId) {
      const items = [];
      const custom = G.Custom.list();
      if (this.mode === 'play') {
        items.push(...this.pages[this.page].items());
      } else {
        items.push({ label: '[+] new empty level', action: () => { const l = G.Custom.create(null, 'Level ' + (G.Custom.list().length + 1)); G.Game.setScene('editor', { levelId: l.id, roomIdx: 0 }); } });
        if (custom.length) {
          items.push({ header: true, label: '' });
          items.push({ header: true, label: 'your levels   (Enter edit, P play, Del delete)' });
          custom.forEach((lv) => items.push({
            label: lv.name, id: lv.id, info: () => lv.rooms.length + (lv.rooms.length === 1 ? ' room ' : ' rooms'),
            action: () => G.Game.setScene('editor', { levelId: lv.id, roomIdx: 0 }),
          }));
        }
        // copies only of levels you can already play
        const own = G.TEST_LEVELS.concat(G.SECRET_LEVEL || []).filter(lv => G.Levels.allowed(lv)).concat(G.COMMUNITY_LEVELS || []);
        items.push({ header: true, label: '' });
        items.push({ header: true, label: "edit a copy of one of the game's levels" });
        own.forEach((lv) => items.push({
          label: 'copy: ' + lv.name, dim: true,
          action: () => { const l = G.Custom.create(lv, lv.name + ' (copy)'); G.Game.setScene('editor', { levelId: l.id, roomIdx: 0, msg: COPY_NOTE }); },
        }));
      }
      this.menu = new Menu(items);
      if (selectId) {
        const i = items.findIndex(it => it.id === selectId || it.key === selectId);
        if (i >= 0) this.menu.sel = i;
      }
      this.scroll = 0;
    },
    turn(d) {
      this.page = (this.page + d + this.pages.length) % this.pages.length;
      this.delArm = null; this.msgT = 0;
      this.build();
    },
    playCustom(lv) {
      const v = G.Level.validateLevel(lv);
      if (v.errors.length) { this.flash(v.errors[0]); return; }
      G.Game.setScene('play', { level: lv, key: 'c:' + lv.id, startRoom: 0 });
    },
    flash(m) { this.msg = m; this.msgT = 3; },
    update() {
      const inp = I();
      if (this.msgT > 0) this.msgT -= CFG.DT;
      if (inp.hit.back) { G.Game.setScene('title'); return; }
      const it = this.menu.items[this.menu.sel];
      for (const ev of inp.events) {
        if (ev.code === 'Delete' && it && it.id) {
          if (this.delArm === it.id) {
            G.Custom.remove(it.id);
            this.delArm = null;
            this.build();
            this.flash('Level deleted.');
            return;
          }
          this.delArm = it.id;
          this.flash('Press Delete again to delete "' + it.label + '".');
        } else if (ev.code === 'KeyP' && it && it.id && this.mode === 'edit') {
          this.playCustom(G.Custom.get(it.id));
          return;
        } else if (ev.code !== 'Delete') {
          this.delArm = null;
        }
      }
      if (this.mode === 'play' && (inp.rep.mLeft || inp.rep.mRight)) { this.turn(inp.rep.mRight ? 1 : -1); return; }
      this.menu.update();
    },
    draw() {
      const play = this.mode === 'play';
      R().titleCenter(1, play ? 'CHOOSE A LEVEL' : 'LEVEL EDITOR');
      const top = play ? 6 : 3, visible = play ? 13 : 18, items = this.menu.items;
      if (play) {
        const pg = this.pages[this.page], w = 19, col = Math.floor((COLS - w) / 2);   // (the arrows stay put)
        R().text(col - 3, 3, '<', K.accent); R().text(col + w + 2, 3, '>', K.accent);
        R().textCenter(3, pg.name, K.accent2);
        this.pages.forEach((q, i) => R().text(Math.floor(COLS / 2) - this.pages.length + i * 2, 4, i === this.page ? 'o' : '.', i === this.page ? K.accent : K.textDim));
        if (pg.foot) R().textCenter(ROWS - 4, pg.foot(), K.textDim);
      }
      if (this.menu.sel < this.scroll) this.scroll = this.menu.sel;
      if (this.menu.sel >= this.scroll + visible) this.scroll = this.menu.sel - visible + 1;
      if (this.menu.sel <= 1) this.scroll = 0;
      for (let i = 0; i < visible && i + this.scroll < items.length; i++) {
        const idx = i + this.scroll, it = items[idx], row = top + i, sel = idx === this.menu.sel;
        if (it.header) { R().text(3, row, it.label, K.textDim); continue; }
        R().text(3, row, sel ? '>' : ' ', K.accent);
        const info = it.info ? it.info() : '';
        const name = it.label.length > 32 ? it.label.slice(0, 31) + '~' : it.label;
        R().text(5, row, name, sel ? K.accent : (it.dim ? K.textDim : K.text));
        if (info) R().textRight(COLS - 3, row, info, sel ? K.text : K.textDim);
        const medal = play && it.key ? medalOf(it.key) : null;
        if (medal) R().text(COLS - 5 - info.length, row, 'o', K[medal]);
      }
      if (this.scroll > 0) R().text(COLS - 3, top, '^', K.textDim);
      if (this.scroll + visible < items.length) R().text(COLS - 3, top + visible - 1, 'v', K.textDim);
      const hint = this.msgT > 0 ? this.msg : (play ? 'Enter play   left/right page   Esc back' : 'Enter edit   Esc back');
      R().textCenter(ROWS - 2, hint.slice(0, COLS), this.msgT > 0 ? K.warn : K.textDim);
    },
  };

  // ---------- options & assist ----------
  // Groups that open and close: Customization, Display, Assist, Saves, Cloud saves. They stay open between visits
  // to this screen (until the page is reloaded).
  const onOff = (v) => (v ? 'on' : 'off');
  const openGroups = new Set();
  const CLOUD_GROUP = 'Cloud saves & Discord login';
  const options = {
    enter(arg) {
      this.back = arg.back || 'title';
      this.resetArm = false;
      const S = () => G.Settings;
      const save = () => G.saveSettings();
      const toggle = (label, key, note) => ({ label, note, value: () => onOff(S()[key]), change: () => { S()[key] = !S()[key]; save(); } });
      const spots = Object.keys(G.COUNTER_SPOTS);
      this.menu = new GroupMenu([
        { label: 'Controls (change keys)', action: () => G.Game.setScene('controls', { back: this.back }) },
        { group: 'Customization', items: [
          // (the primary and secondary color are on the Cosmetics screen)
          // (the whole screen redraws in the new font at once: G.Render notices the change)
          { label: 'Font', note: "The block font isn't hitbox-accurate.", value: () => S().font, change: (d) => { const f = G.FONTS; S().font = f[(f.indexOf(S().font) + d + f.length) % f.length]; save(); } },
          // (a playtester's idea; not an assist: it only saves pressing grab)
          toggle('Hold jump to grab', 'jumpGrab', 'Holding jump in the air also holds grab.'),
        ] },
        { group: 'Display', items: [
          toggle('Show timer', 'showTimer'),
          toggle('Show room hints', 'showHints'),
          toggle('Show controls bar', 'showBar', 'The bottom line in a level: the keys you play with.'),
          toggle('Show exit arrows', 'showExits'),
          toggle('Screen shake', 'screenShake'),
          { label: 'Ghost', note: 'Your best run of the level plays along.', value: () => G.GHOSTS[S().ghost],
            change: (d) => { const g = Object.keys(G.GHOSTS); S().ghost = g[(g.indexOf(S().ghost) + d + g.length) % g.length]; save(); } },
          { label: 'Room times', note: 'In each new room: how far ahead or behind you are.', value: () => G.ROOM_TIMES[S().roomTimes],
            change: (d) => { const g = Object.keys(G.ROOM_TIMES); S().roomTimes = g[(g.indexOf(S().roomTimes) + d + g.length) % g.length]; save(); } },
          toggle('Dash/grab counter', 'counter', 'How many dashes and grab jumps you have left.'),
          { label: 'Counter position', note: 'Above you: for a moment after a dash or grab jump.', dim: () => !S().counter,
            value: () => G.COUNTER_SPOTS[S().counterAt],
            change: (d) => { S().counterAt = spots[(spots.indexOf(S().counterAt) + d + spots.length) % spots.length]; save(); } },
          { label: 'Other players', note: 'Online: how solid other players look.',
            value: () => Math.round(S().othersAlpha * 100) + '%',
            change: (d) => { S().othersAlpha = G.clamp(Math.round((S().othersAlpha + d * 0.1) * 10) / 10, 0.1, 1); save(); } },
        ] },
        { group: 'Assist', note: 'Runs using these are marked: no best time.', items: [
          { label: 'Game speed', value: () => Math.round(S().speed * 100) + '%', change: (d) => { S().speed = G.clamp(Math.round((S().speed + d * 0.1) * 10) / 10, 0.5, 1); save(); } },
          toggle('Infinite stamina', 'infStamina'),
          { label: 'Air dashes', value: () => (S().airDashes === 0 ? 'inf' : String(S().airDashes)), change: (d) => { const o = [1, 2, 0]; S().airDashes = o[(o.indexOf(S().airDashes) + (d > 0 ? 1 : 2)) % 3]; save(); } },
          toggle('Invincibility', 'invincible'),
        ] },
        { group: 'Saves', items: [
          { label: 'Export saves', note: 'Settings, keys, progress and your levels, in one file.', action: () => this.exportSaves() },
          { label: 'Import saves', note: 'Adds levels and progress. It never deletes any.', action: () => this.importSaves() },
          { label: 'Reset progress', action: () => {
            if (this.resetArm) { G.Progress.reset(); G.SaveFile.resetRecords(); this.resetArm = false; this.msg = 'Progress reset.'; }
            else { this.resetArm = true; this.msg = 'Choose again to erase best times and collectibles.'; }
          } },
        ] },
        ...(G.CFG.CLOUD || G.Cloud.available() ? [{ group: CLOUD_GROUP, items: this.cloudItems() }] : []),   // (switched off: not there)
        // (the self-test comes back here, to Options opened from wherever this one was)
        { label: 'Run self-test', action: () => G.Game.setScene('selftest', { back: 'options', optionsBack: this.back }) },
        { label: 'Back', action: () => this.leaveTo() },
      ], openGroups);
      this.msg = '';
      this.confirm = '';
      G.Cloud.calm();
      this.cloudSeen = G.Cloud.version;
      if (arg.cloud) {             // back from logging in with Discord
        const g = this.menu.tree.find(x => x.group === CLOUD_GROUP);
        this.menu.setOpen(g, true);
        this.menu.sel = this.menu.items.indexOf(g);
        this.cloudDo(G.Cloud.finishLogin());
      } else if (openGroups.has(CLOUD_GROUP)) G.Cloud.refresh();
    },
    // ----- cloud saves (js/cloud.js) -----
    // The rows depend on whether you're logged in: G.Cloud.version goes up when they need to be made again.
    cloudItems() {
      const C = G.Cloud, about = { label: 'What is kept online?', note: 'Opens a short page.', action: () => G.UI.openLink('privacy.html') };
      if (!C.available()) return [{ label: 'Only on the website', dim: true, note: 'Cloud saves work on textscape-game.github.io.', action() {} }];
      const run = (fn) => () => this.cloudDo(fn());
      // a row that deletes or replaces something: Enter twice
      const twice = (label, warn, fn, note) => ({ label, note, action: () => {
        if (this.confirm === label) { this.confirm = ''; this.cloudDo(fn()); } else { this.confirm = label; this.msg = warn; }
      } });
      if (!C.loggedIn) {
        return [
          { label: 'Log in with Discord', note: 'Optional: keeps a copy of your saves online.', action: () => {
            if (this.back === 'pause' || (G.Net && G.Net.inGame)) { this.msg = 'This leaves the page: log in from the title screen.'; return; }
            this.cloudDo(C.login());
          } },
          { label: 'Enter a link code', note: 'Made on a computer that is logged in.', action: () => G.UI.ask('Link code:', '', 12, (v) => { if (v) this.cloudDo(C.pair(v)); }) },
          about,
        ];
      }
      const save = C.save, has = !!(save && save.at);
      const out = [
        { label: 'Upload saves', note: has ? 'Online now: ' + C.when(save.at) + '. This replaces it.' : 'Nothing is online yet.', action: run(() => C.upload()) },
        { label: 'Download saves', dim: !has, note: has ? 'From ' + C.when(save.at) + '. It never deletes anything here.' : 'Nothing is online yet.', action: run(() => C.download()) },
      ];
      if (save && save.before) out.push({ label: 'Download the one before', note: 'From ' + C.when(save.before) + '. It never deletes anything here.', action: run(() => C.download(true)) });
      if (has) out.push(twice('Remove online saves', 'Choose again to remove your saves from the server.', () => C.removeSave(), 'The saves on this computer stay.'));
      out.push({ label: 'Link code lasts', note: 'How long the next link code can be used.', value: () => C.CODE_FOR[C.codeFor],
        change: (d) => { const k = Object.keys(C.CODE_FOR); C.codeFor = k[(k.indexOf(C.codeFor) + d + k.length) % k.length]; } });
      if (C.has('admin')) out.push({ label: 'With admin powers', note: 'Off: that computer gets your saves, no powers.', value: () => onOff(C.codeAdmin), change: () => { C.codeAdmin = !C.codeAdmin; } });
      out.push(
        { label: 'Make a link code', note: 'Logs in another computer once, without Discord.', action: run(() => C.makeCode()) },
        { label: 'Log out', note: 'Your saves stay, here and online.', action: run(() => C.logout()) },
        twice('Delete my cloud account', 'Choose again to delete everything the server has.', () => C.deleteAccount(), 'The saves on this computer stay.'),
        about);
      return out;
    },
    // p: what G.Cloud is doing; it ends with a line for the player
    cloudDo(p) {
      this.msg = 'One moment...';
      const mine = this.cloudJob = {};
      p.then((text) => { if (this.cloudJob === mine) this.msg = text; });
    },
    cloudRows() {
      this.cloudSeen = G.Cloud.version;
      const m = this.menu, g = m.tree.find(x => x.group === CLOUD_GROUP), cur = m.items[m.sel];
      if (!g) return;
      g.items = this.cloudItems();
      for (const it of g.items) it.inGroup = g;
      // stay on the same row, or on the group's name when that row is gone
      const now = cur && cur.inGroup === g ? g.items.find(x => x.label === cur.label) || g : cur;
      m.rebuild();
      m.sel = Math.max(0, m.items.indexOf(now));
    },
    leaveTo() {
      G.Game.setScene(this.back === 'pause' ? 'pause' : 'title');
    },
    // the saves file (G.SaveFile): this screen and Controls, your multiplayer name, progress, levels
    exportSaves() {
      G.UI.download(G.SaveFile.NAME, G.SaveFile.text());
      this.msg = 'Saved ' + G.SaveFile.NAME + ' (see your downloads).';
    },
    importSaves() {
      G.UI.pickFile((text) => {
        try {
          this.msg = G.SaveFile.describe(G.SaveFile.apply(text));
        } catch (e) {
          this.msg = 'Not loaded: ' + e.message + '.';
        }
      });
    },
    update() {
      if (I().hit.back) { this.leaveTo(); return; }
      if (this.cloudSeen !== G.Cloud.version) this.cloudRows();
      const before = this.menu.sel, open = openGroups.has(CLOUD_GROUP);
      this.menu.update();
      if (this.menu.sel !== before) { this.resetArm = false; this.confirm = ''; this.msg = ''; G.Cloud.calm(); }   // (the new row's note shows)
      if (!open && openGroups.has(CLOUD_GROUP)) G.Cloud.refresh();   // (what's online, for the rows' notes)
    },
    draw() {
      if (this.back === 'pause') { G.Play.draw(); R().box(6, 0, COLS - 12, ROWS); }
      // the title is a caption on the top row (over the box's border when opened from pause); the
      // rows go from row 2 to 21 (scrolling when the open groups make more), then the message line
      R().caption(0, ' OPTIONS & ASSIST ');
      this.menu.draw(2, ROWS - 4, 10, 31);
      const cf = G.Binds.conflicts(), row = ROWS - 2, it = this.menu.items[this.menu.sel];
      if (this.msg) R().textCenter(row, this.msg.slice(0, COLS - 2), K.warn);
      else if (it && it.note) R().textCenter(row, it.note, K.warn);   // e.g. the Font row's note
      else if (it && it.group) R().textCenter(row, this.menu.open.has(it.group) ? 'Enter or left: close   Esc back' : 'Enter or right: open   Esc back', K.textDim);
      else if (cf.list.length || cf.unbound.length) R().textCenter(row, '! key conflict: see Controls', K.warn);
      else R().textCenter(row, 'left/right change   Esc back', K.textDim);
    },
  };

  // ---------- pause ----------
  const pause = {
    enter() {
      const st = G.Play.state, mode = st.mode;   // (the climb, a patch run, a race: G.Play's modes)
      const items = [
        { label: 'Resume', action: () => G.Game.setScene('play', { resume: true }) },
        { label: (mode && mode.again) || 'Retry room', action: () => { G.Game.setScene('play', { resume: true }); G.Play.retryRoom(); } },
        { label: 'Options & assist', action: () => G.Game.setScene('options', { back: 'pause' }) },
        { label: 'Cosmetics', action: () => G.Game.setScene('cosmetics', { back: 'pause' }) },
        { label: 'Achievements', action: () => G.Game.setScene('achievements', { back: 'pause' }) },
        { label: 'Multiplayer', action: () => G.Game.setScene('multi', { back: 'pause' }) },
        ...(G.Cloud.has('admin') ? [{ label: 'Admin panel', action: () => G.Game.setScene('admin', { back: 'pause' }) }] : []),
        { label: 'Edit this level', edit: true, action: () => {
          const key = st.key;
          G.Play.quit();
          if (key.startsWith('c:')) {
            G.Game.setScene('editor', { levelId: key.slice(2), roomIdx: st.roomIndex });
          } else {
            const l = G.Custom.create(st.level, st.level.name + ' (copy)');
            G.Game.setScene('editor', { levelId: l.id, roomIdx: st.roomIndex, msg: COPY_NOTE });
          }
        } },
        { label: (mode && mode.leaveLabel) || 'Quit to level select', action: () => {
          G.Play.quit();
          if (mode && mode.leave) mode.leave(st); else G.Game.setScene('select', { mode: 'play', at: st.key });
        } },
      ];
      if (mode && (mode.noRetry || (mode.busy && mode.busy(st)))) items.splice(1, 1);   // (busy: the patch run's cards)
      if (mode || /^s:/.test(st.key)) items.splice(items.findIndex(i => i.edit), 1);   // (a copy of a chase would have no static)
      if (!mode) {
        // (it ends the run: asked first once you are past the room you started in)
        const it = { label: 'Practice this room', action: () => {
          if (st.roomIndex !== st.spawnRoom && !it.sure) { it.sure = true; it.label = 'Ends this run: sure?'; return; }
          const key = st.key;
          G.Splits.practice({ level: st.level, key, room: st.roomIndex, leave: () => G.Game.setScene('select', { mode: 'play', at: key }) });
        } };
        items.splice(2, 0, it);
      }
      if (G.Party && G.Party.canInvite()) items.splice(2, 0, { label: 'Invite to a game', action: () => G.Game.setScene('race', { back: 'pause' }) });
      this.menu = new Menu(items);
    },
    update() {
      if (I().hit.pause) { G.Game.setScene('play', { resume: true }); return; }
      if (G.Admin.key({ back: 'pause' })) return;
      this.menu.update();
    },
    draw() {
      G.Play.draw();
      R().box(15, 6, 26, this.menu.items.length + 4);
      R().titleCenter(7, 'PAUSED');
      this.menu.draw(9, 20);
    },
  };

  // ---------- cosmetics (js/cosmetics.js) ----------
  // Your two colors, the cosmetics you wear and the shop, with a preview that plays the chosen row's
  // effect in a loop. Left/right go through every cosmetic of a slot, the ones you don't have too: one
  // shows in the preview but is never worn (leaving the row goes back to the one you wear). Only
  // Enter, and then Enter again, buys: browsing never spends anything.
  // a hex color typed into the text box; empty puts the default back (scene.msg: what went wrong)
  const colorItem = (scene, label, key, note) => ({
    label, note, plain: true, value: () => G.Settings[key], swatch: () => G.Settings[key],
    action: () => G.UI.ask('Hex color (empty = default):', G.Settings[key], 7, (v) => {
      if (v == null) return;
      const c = v === '' ? G.DEFAULT_SETTINGS[key] : G.hexColor(v);
      if (!c) { scene.msg = '"' + v + '" is not a hex color. Try something like #ff8800.'; return; }
      // (the whole theme follows at once: K.accent and K.accent2 read the settings)
      G.Settings[key] = c; G.saveSettings(); scene.msg = '';
      if (G.Net) G.Net.lookChanged();   // others see the new color (the secondary goes with your cosmetics)
    }),
  });
  const PV = { col: 37, row: 2, w: 18, h: 14 };   // the preview box
  const PV_SIZE = 3, PV_FX = 1.5;                 // the @'s size in it, the death effect's
  const PV_MOVE = 2;                              // both, for the effects that need room to move
  const SWAP = 1.5;                               // seconds in each of the two colors
  // the preview's loops, in seconds: [how long one turn takes]
  const LOOP = { look: 3, death: 1.6, trail: 1.2, spawn: 1.6, dust: 1.1 };
  const DEAD_FOR = 0.9, DASH = 0.2, DASH_X = 24, HOP = 0.45, HOP_UP = 20, GONE = 0.4;   // (X, UP: world units)
  // a look that moves (js/sway.js) shows how: a hop, then a dash to the other side, there and back
  const LOOK_X = 7, LOOK_HOP = 0.8, LOOK_DASH = 2, LOOK_UP = 13;
  const cosmetics = {
    enter(arg) {
      this.back = arg.back || 'title';
      this.msg = ''; this.say = null; this.buyArm = null; this.t = 0;
      this.fx = new G.Particles();
      this.restart();
      this.browse = {};   // per slot: the one shown, when it isn't the one worn
      const slotItem = (label, slot) => ({
        label, slot, value: () => this.shown(slot).name,
        dim: () => !G.Cosmetics.owned(this.shown(slot)),
        change: (d) => {
          const l = G.Cosmetics.shown(slot), i = l.indexOf(this.shown(slot));
          const c = l[(i + d + l.length) % l.length];
          this.browse[slot] = c;
          G.Cosmetics.equip(slot, c.id);   // (only when it's yours)
          this.cancel();
          this.restart();   // play it now
        },
        action: () => this.buy(slot),
      });
      this.menu = new Menu([
        colorItem(this, 'Primary color', 'color', 'Your @ (others see it online), menus and titles.'),
        colorItem(this, 'Secondary color', 'dashColor', 'Your @ after a dash, crystals, titles, cosmetics.'),
        { header: true, label: '' },
        slotItem('On your @', 'look'),
        slotItem('Death effect', 'death'),
        slotItem('Dash trail', 'trail'),
        slotItem('Respawn effect', 'spawn'),
        slotItem('Dust', 'dust'),
        { header: true, label: '' },
        { label: 'Back', action: () => this.leaveTo() },
      ]);
    },
    shown(slot) { return this.browse[slot] || G.Cosmetics.equipped(slot); },
    leaveTo() { G.Game.setScene(this.back === 'pause' ? 'pause' : 'title'); },
    item() { return this.menu.items[this.menu.sel]; },
    cancel() { this.buyArm = null; this.say = null; this.msg = ''; },
    restart() { this.fx.clear(); this.loopT = 0; this.dir = 1; },
    // Enter on a shop item you don't have: the first asks, the second buys (and wears it)
    buy(slot) {
      const C = G.Cosmetics, c = this.shown(slot), price = C.price(c);
      if (!price || C.owned(c)) return;
      // (not price - balance: after Reset progress you can have spent more than you have now)
      const spent = Object.keys(C.bought()).reduce((n, id) => n + C.price(id), 0);
      const short = price + spent - C.income();
      if (short > 0) { this.buyArm = null; this.say = ['Not enough: you need ' + short + ' more *.', K.warn]; return; }
      if (this.buyArm !== c.id) { this.buyArm = c.id; this.say = ['Buy for ' + price + ' *? Enter again', K.accent]; return; }
      this.buyArm = null;
      if (!C.buy(c.id)) return;
      C.equip(slot, c.id);
      this.say = ['Bought! You wear it now.', K.good];
      if (G.Net) G.Net.lookChanged();
    },
    update() {
      if (I().hit.back) { this.leaveTo(); return; }
      const before = this.menu.sel;
      this.menu.update();
      if (G.Game.current !== cosmetics) return;
      if (this.menu.sel !== before) { this.browse = {}; this.cancel(); this.restart(); }
      this.t += CFG.DT;
      const it = this.item(), slot = it && it.slot;
      if (LOOP[slot]) this.animate(slot);
      if ((!LOOP[slot] || slot === 'look') && this.fx.list.length) this.fx.clear();   // (looks have no particles)
      this.fx.update(CFG.DT);
    },
    // one step of the chosen effect's loop: what happens at which moment
    animate(slot) {
      const t0 = this.loopT, t = t0 + CFG.DT, at = (s) => t0 <= s && t > s;
      const col = this.colors(), fx = this.fx;
      const who = { cos: { t: this.shown('trail').id, u: this.shown('dust').id }, col };
      if (slot === 'death') {
        if (at(0)) { fx.clear(); G.Cosmetics.death(fx, 0, 0, col, this.shown('death').id); }
      } else if (slot === 'trail') {
        if (at(0)) fx.dashBurst(-DASH_X * this.dir, 0, this.dir, 0, col.look, who);
        // (every 0.035 s of the dash, as in a level)
        if (t0 < DASH && (at(0) || Math.floor(t / 0.035) !== Math.floor(t0 / 0.035))) {
          fx.trail({ x: this.dashX(t), y: CFG.CELL / 2, w: 0, h: 0, sx: 1, sy: 1, dashDirX: this.dir, dashDirY: 0 }, col.look, who);
        }
      } else if (slot === 'spawn') {
        if (at(GONE)) G.Cosmetics.spawn(fx, 0, 0, col, this.shown('spawn').id);
      } else if (slot === 'dust') {
        if (at(0)) fx.dust(0, CFG.CELL / 2, 4, 0, who);      // taking off
        if (at(HOP)) fx.dust(0, CFG.CELL / 2, 5, 0, who);    // landing
      }
      this.loopT = t;
      if (t >= LOOP[slot]) { this.loopT = 0; this.dir = -this.dir; }   // (the next dash goes back)
    },
    dashX(t) { return this.dir * DASH_X * (2 * Math.min(1, t / DASH) - 1); },
    // the preview's colors right now: it shows the normal and the after-dash look in turn
    dashed() { return Math.floor(this.t / SWAP) % 2 === 1; },
    colors() {
      const S = G.Settings;
      return { look: this.dashed() ? S.dashColor : S.color, primary: S.color, secondary: S.dashColor };
    },
    draw() {
      if (this.back === 'pause') { G.Play.draw(); R().box(0, 0, COLS, ROWS); }
      R().caption(0, ' COSMETICS ');
      // the rows, from row 2; values in a column (names cut to 13, the preview has them whole)
      this.menu.items.forEach((it, i) => {
        if (it.header) return;
        const y = 2 + i, sel = i === this.menu.sel;
        const dim = typeof it.dim === 'function' ? it.dim() : it.dim;
        const color = sel ? K.accent : (dim ? K.textDim : K.text);
        R().text(1, y, sel ? '>' : ' ', K.accent);
        R().text(3, y, it.label, color);
        if (!it.value) return;
        const v = String(it.value()).slice(0, 13), s = it.plain ? v : '< ' + v + ' >';
        R().text(19, y, s, color);
        if (it.swatch) R().text(19 + s.length + 1, y, '@', it.swatch());
      });
      // what you have to spend
      R().text(3, 15, 'Balance', K.textDim);
      R().text(19, 15, '* ' + G.Cosmetics.balance(), K.accent);
      this.drawPreview();
      // what the chosen cosmetic is, and how to get it
      const it = this.item(), slot = it && it.slot;
      let hint = 'Enter choose   Esc back';
      if (slot) {
        const C = G.Cosmetics, c = this.shown(slot), l = C.shown(slot), have = C.owned(c);
        const n = ' ' + (l.indexOf(c) + 1) + '/' + l.length + ' ';   // on the box's border
        R().fillCells(PV.col + PV.w - 2 - n.length, PV.row, n.length, 1, K.bg);
        R().text(PV.col + PV.w - 2 - n.length, PV.row, n, K.textDim);
        R().textCenter(17, (c.name + ': ' + c.desc).slice(0, COLS), K.text);
        G.UI.wrap(C.howTo(c), COLS - 4).slice(0, 2).forEach((s, i) => R().textCenter(18 + i, s, have ? K.good : K.warn));
        if (this.say) R().textCenter(20, this.say[0], this.say[1]);
        hint = !have && C.price(c) ? 'left/right look   Enter buy   Esc back' : 'left/right look through them   Esc back';
      }
      const row = ROWS - 2;
      if (this.msg) R().textCenter(row, this.msg.slice(0, COLS - 2), K.warn);
      else if (it && it.note) R().textCenter(row, it.note, K.warn);
      else R().textCenter(row, hint, K.textDim);
    },
    // The @ and the chosen row's effect, inside the box. Positions are world units around the middle
    // of the @ standing on the floor, as the effects take them.
    drawPreview() {
      R().box(PV.col, PV.row, PV.w, PV.h);
      const cw = R().cw, ch = R().ch, S = G.Settings, dashed = this.dashed(), ctx = R().ctx;
      const bx = (PV.col + PV.w / 2) * cw, by = (PV.row + PV.h - 4) * ch;   // the @'s bottom middle
      const it = this.item(), slot = it && it.slot, moving = slot === 'trail' || slot === 'spawn' || slot === 'dust';
      const g = moving ? PV_MOVE : PV_SIZE, k = slot === 'death' ? PV_FX : PV_MOVE;
      const ux = cw / CFG.CELL * k, uy = ch / CFG.CELL * k, cy = by - ch * g / 2;
      for (let c = PV.col + 2; c < PV.col + PV.w - 2; c++) R().glyphPx('#', K.wall, c * cw, by);   // a floor
      const cap = dashed ? 'after a dash' : 'normal';
      R().text(Math.floor(PV.col + (PV.w - cap.length) / 2), PV.row + PV.h - 2, cap, K.textDim);
      ctx.save();
      ctx.beginPath(); ctx.rect((PV.col + 1) * cw, (PV.row + 1) * ch, (PV.w - 2) * cw, (PV.h - 2) * ch); ctx.clip();
      const t = this.loopT;
      let x = 0, up = 0, gone = false;
      if (slot === 'death') gone = t < DEAD_FOR;
      else if (slot === 'spawn') gone = t < GONE;
      else if (slot === 'trail') x = this.dashX(t);
      else if (slot === 'dust' && t < HOP) up = HOP_UP * Math.sin(Math.PI * t / HOP);
      else if (slot === 'look' && this.shown('look').draw) {
        const u = G.clamp((t - LOOK_HOP) / HOP, 0, 1), d = G.clamp((t - LOOK_DASH) / 0.12, 0, 1);
        up = LOOK_UP * 4 * u * (1 - u); x = this.dir * LOOK_X * (2 * d - 1);
      }
      if (!gone) {
        const px = bx + x * ux, py = by - up * uy;
        const l = this.shown('look'), me = () => R().glyphPx('@', dashed ? S.dashColor : S.color, px - cw / 2, py - ch, 1, g, g);   // (scaled around its bottom middle)
        if (!l.behind) me();
        R().lookPx(l, px, py, G.Cosmetics.lookColor(dashed, S.color, S.dashColor), { size: g, t: this.t, who: this, x, y: -up, facing: slot === 'trail' || slot === 'look' ? this.dir : 1 });
        if (l.behind) me();
      }
      for (const q of this.fx.list) {
        const al = q.fade ? Math.max(0, q.life / q.max) : 1;
        R().glyphPx(q.ch, q.color, bx + q.x * ux - cw / 2, cy + q.y * uy + ch * k / 2 - ch,
          q.trail ? al * 0.6 : al, k * (q.sx || 1), k * (q.sy || 1));
      }
      ctx.restore();
    },
  };

  // ---------- achievements (js/achievements.js) ----------
  // Every achievement, in a list that scrolls like What's new (below): earned or not, how to get it,
  // how far you are, and what it gives. Hidden and secret ones say no more than their name and desc
  // do (js/achievements.js).
  const rewardItem = (a) => G.COSMETICS.find(c => c.unlock === a.id) || null;
  function achievementLines() {
    const C = G.Cosmetics, lines = [], W = 44;
    for (const a of G.ACHIEVEMENTS) {
      const got = C.earned(a.id), item = rewardItem(a);
      // (what a hidden one gives would hint at what it is)
      const reward = a.hidden && !got ? '???' : a.stars ? a.stars + ' *' : item ? item.name : '';
      const head = [[0, got ? '[x]' : '[ ]', got ? K.good : K.textDim], [4, a.name, got ? K.good : K.text]];
      const p = got ? null : C.progress(a);
      if (p) head.push([19, p[0] + '/' + p[1] + (a.id === 'time5h' ? ' min' : ''), K.textDim]);
      head.push([W - reward.length, reward, got ? K.textDim : K.accent2]);
      lines.push(head);
      for (const l of wrap(a.desc, W - 4)) lines.push([[4, l, got ? K.text : K.textDim]]);
    }
    return lines;
  }

  // ---------- the popup when an achievement is earned, over any screen ----------
  // One after another on the bottom row (in a level that's the keys bar: the play area, the timer
  // and the counter stay free). It takes no input. More than two at once are one line.
  const POPUP_TIME = 3;
  let popup = null;   // { list: [achievement], until }
  let popups = [];    // the lists still to show
  G.UI.clock = () => performance.now() / 1000;   // (tests put their own here)
  function pollPopups() {
    const got = G.Cosmetics.takeNew();
    if (got.length > 2) popups.push(got);
    else for (const a of got) popups.push([a]);
  }
  function popupText(list) {
    if (list.length > 1) return list.length + ' achievements earned. See Achievements.';
    const a = list[0], item = rewardItem(a);
    return 'Achievement: ' + a.name + (a.stars ? '  +' + a.stars + ' *' : item ? '  new: ' + item.name : '');
  }
  function drawPopup() {
    pollPopups();
    const now = G.UI.clock();
    if (popup && now >= popup.until) popup = null;
    if (!popup && popups.length) popup = { list: popups.shift(), until: now + POPUP_TIME };
    if (!popup) return;
    R().fillCells(0, ROWS - 1, COLS, 1, K.bg);
    R().textCenter(ROWS - 1, popupText(popup.list).slice(0, COLS), K.good);
  }
  // every achievement not yet shown to the end, taken off the popup: for a screen that names them
  // itself (stats)
  G.UI.takePopups = () => {
    pollPopups();
    const all = (popup ? popup.list : []).concat(...popups);
    popup = null; popups = [];
    return all;
  };

  // ---------- stats ----------
  // the lines about what this run earned: the achievements, then what they gave
  function earnedLines(res) {
    const got = G.UI.takePopups();   // (said here, so no popup says it at the same time)
    for (const c of res.unlocked || []) {
      const a = G.Cosmetics.achievement(c.unlock);
      if (a && !got.includes(a)) got.push(a);
    }
    if (!got.length) return [];
    const W = 34, two = (s, short) => { const l = wrap(s, W); return l.length <= 2 ? l : [short]; };
    const lines = two((got.length === 1 ? 'Achievement: ' : 'Achievements: ') + got.map(a => a.name).join(', '),
      got.length + ' achievements earned.');
    const items = got.map(rewardItem).filter(Boolean).map(c => c.name);
    const stars = got.reduce((n, a) => n + (a.stars || 0), 0);
    const many = items.length + ' new cosmetics';
    if (items.length && stars) lines.push(...two('New: ' + items.join(', ') + ' and +' + stars + ' *', many + ' and +' + stars + ' *!'));
    else if (items.length) {
      const s = 'New: ' + items.join(', ') + '! Equip in Cosmetics.';
      lines.push(...(s.length <= W ? [s] : two('New: ' + items.join(', ') + '.', many + '! See Cosmetics.')));
    } else if (stars) lines.push('+' + stars + ' * to spend in Cosmetics.');
    return lines;
  }
  // Left/right: the time of every room (res.rooms, js/splits.js); Enter there practices the chosen one.
  const SHOWN = 12;   // rooms on the list at once
  const stats = {
    // at: the room to choose on the list (back from practicing it)
    enter(arg) {
      this.res = arg.back || arg; this.t = 0;
      this.list = arg.at != null; this.sel = arg.at || 0;
      if (!arg.back) this.earned = earnedLines(arg);
    },
    update() {
      const inp = I(), r = this.res, n = (r.rooms || []).length;
      this.t += CFG.DT;
      if (n && (inp.rep.mLeft || inp.rep.mRight)) { this.list = !this.list; return; }
      if (this.list) {
        if (inp.rep.mUp) this.sel = (this.sel + n - 1) % n;
        if (inp.rep.mDown) this.sel = (this.sel + 1) % n;
        if (inp.hit.back) this.list = false;
        else if (this.t > 0.4 && inp.hit.confirm) this.practice(this.sel);
      } else if (this.t > 0.4 && (inp.hit.confirm || inp.hit.back)) G.Game.setScene('select', { mode: 'play', at: r.key, next: true });
    },
    practice(at) {
      const r = this.res;
      G.Splits.practice({ level: r.level, key: r.key, room: r.rooms[at].room, leave: () => G.Game.setScene('stats', { back: r, at }) });
    },
    drawList() {
      const list = this.res.rooms, h = Math.min(SHOWN, list.length), top = G.clamp(this.sel - Math.floor(SHOWN / 2), 0, list.length - h);
      const lost = (q) => (q.gold == null ? 0 : q.time - q.gold), most = Math.max(...list.map(lost));
      const golds = list.some(q => q.gold != null), bests = list.some(q => q.best != null);
      R().box(2, 3, COLS - 4, h + 8);
      R().textCenter(4, 'ROOM TIMES', K.good);
      R().textCenter(5, this.res.name, K.text);
      const head = [[32, 'time'], golds && [42, 'gold'], bests && [52, this.res.newBest ? 'old best' : 'best run']].filter(Boolean);
      for (const [x, s] of head) R().textRight(x, 7, s, K.textDim);
      for (let i = 0; i < h; i++) {
        const q = list[top + i], y = 8 + i, on = top + i === this.sel;
        if (on) R().text(4, y, '>', K.accent);
        R().text(6, y, (String(q.room + 1).padStart(2) + ' ' + q.name).slice(0, 17), on ? K.accent : K.text);
        // under gold in gold; the room that costs the most time in red (the warning color looks like gold)
        R().textRight(32, y, G.fmtTime(q.time), q.gold != null && q.time < q.gold ? K.gold : golds && most > 0 && lost(q) === most ? K.spike : K.text);
        if (golds) R().textRight(42, y, G.fmtTime(q.gold), K.textDim);
        if (bests) R().textRight(52, y, G.fmtTime(q.best), K.textDim);
      }
      R().textCenter(9 + h, 'Enter practice this room   < > back', K.textDim);
    },
    draw() {
      if (this.list) { this.drawList(); return; }
      const r = this.res;
      const note = r.chaos ? "an admin's effects were on: nothing recorded" : r.assisted ? 'assist used: nothing recorded' : r.midStart ? 'started mid-level: best time not recorded' : '';
      const y = note ? 17 : 16, end = this.earned.length ? y + this.earned.length : 17;   // (end: the last row's)
      R().box(10, 3, COLS - 20, end - 1);
      R().textCenter(5, 'LEVEL COMPLETE', K.good);
      R().textCenter(6, r.name, K.text);
      const lines = [
        ['time', G.fmtTime(r.time) + (r.newBest ? '  new best!' : '')],
        ['best', r.best != null ? G.fmtTime(r.best) : '--'],
        ['deaths', String(r.deaths)],
      ];
      const medal = G.Medals && !note ? G.Medals.of(r.key, r.time) : null, next = G.Medals ? G.Medals.next(r.key, r.best) : null;
      if (r.total) lines.push(['collected', r.got + '/' + r.total + '  (' + r.everGot + ' ever)']);
      lines.forEach(([a, b], i) => { R().text(13, 8 + i * 2, a, K.textDim); R().text(25, 8 + i * 2, b.slice(0, 19), K.text); });
      if (medal) R().text(COLS - 14 - medal.length, 10, 'o ' + medal, K[medal]);
      if (next) R().text(25, 11, next.medal + ' under ' + G.fmtTime(next.time), K.textDim);   // { medal, time }
      if (r.opened) R().textCenter(15, 'Unlocked: ' + r.opened, K.good);
      if (note) R().textCenter(16, note, K.warn);
      this.earned.forEach((s, i) => R().textCenter(y + i, s, K.good));
      R().textCenter(end, 'Enter continue' + (r.rooms ? '   < > room times' : ''), K.textDim);
    },
  };

  // ---------- what's new (the changelog in js/changelog.js) ----------
  // A popup over the title screen the first time someone opens the game after an update (when the
  // top version in the changelog hasn't been seen in this browser), and any time from Title >
  // What's new. People playing for the very first time don't get the popup.
  G.News = {
    checked: false,   // the title screen has considered the popup on this page load
    // the changelog, checked (it's written by hand): entries need a version; text becomes ASCII
    list() {
      const raw = Array.isArray(G.CHANGELOG) ? G.CHANGELOG : [];
      const str = (v) => (typeof v === 'string' || typeof v === 'number' ? G.toAscii(String(v)).trim() : '');
      return raw.filter(e => e && str(e.version)).map(e => ({
        version: str(e.version), date: str(e.date), title: str(e.title),
        changes: (Array.isArray(e.changes) ? e.changes : []).map(str).filter(Boolean),
      }));
    },
    latest() { const l = this.list(); return l.length ? l[0].version : null; },
    unseen() {
      const v = this.latest();
      if (v == null || G.Store.get('seenVersion', null) === v) return false;
      if (G.Store.fresh) { this.markSeen(); return false; }   // a first visit: nothing is new to them
      return true;
    },
    markSeen() { const v = this.latest(); if (v != null) G.Store.set('seenVersion', v); },
  };

  // The popup: a box with the updates, newest first, scrolled with the arrows (and W/S), Page
  // Up/Down, Home/End, the mouse wheel or a click on the scroll bar.
  const NB = { col: 3, row: 1, w: COLS - 6, h: ROWS - 2 };   // the box
  const NT = { col: 5, w: 44, row: 3, rows: 18 };             // the text inside it
  const N_BAR = NB.col + NB.w - 3;                              // the scroll bar's column
  const LINE_PX = 33;                                           // wheel movement per line (a notch: 3 lines)

  // word-wrap one line of text to a width (a word longer than that is cut)
  function wrap(text, width) {
    const out = [];
    let cur = '';
    for (let word of text.split(/\s+/).filter(Boolean)) {
      while (word.length > width) {
        if (cur) { out.push(cur); cur = ''; }
        out.push(word.slice(0, width)); word = word.slice(width);
      }
      if (!cur) cur = word;
      else if (cur.length + 1 + word.length <= width) cur += ' ' + word;
      else { out.push(cur); cur = word; }
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  }
  G.UI.wrap = wrap;   // (the chat's history uses it too)
  // the changelog as screen lines; each line is a list of [column offset, text, color]
  function newsLines() {
    const lines = [], list = G.News.list();
    if (!list.length) lines.push([[0, 'No updates listed yet.', K.textDim]]);
    list.forEach((e, i) => {
      if (i) lines.push([]);
      const head = 'v' + e.version;
      const first = [[0, head, K.accent]];
      if (e.date) first.push([head.length + 2, e.date, K.textDim]);
      if (i === 0) first.push([NT.w - 6, 'latest', K.good]);
      lines.push(first);
      if (e.title) for (const l of wrap(e.title, NT.w)) lines.push([[0, l, K.warn]]);
      if (!e.changes.length) lines.push([[0, 'No notes for this update.', K.textDim]]);
      for (const c of e.changes) {
        wrap(c, NT.w - 2).forEach((l, j) => lines.push(j ? [[2, l, K.text]] : [[0, '-', K.textDim], [2, l, K.text]]));
      }
    });
    return lines;
  }
  const news = {
    enter(arg) {
      this.back = arg.back || 'title';
      this.lines = newsLines();
      this.scroll = 0;
      this.wheel = 0;
      G.News.markSeen();
    },
    maxScroll() { return Math.max(0, this.lines.length - NT.rows); },
    scrollBy(d) { this.scroll = G.clamp(this.scroll + d, 0, this.maxScroll()); },
    close() { G.Game.setScene(this.back); },
    update() {
      const inp = I();
      if (inp.hit.back || inp.hit.confirm) { this.close(); return; }
      let d = 0;
      if (inp.rep.mUp) d--;
      if (inp.rep.mDown) d++;
      for (const ev of inp.events) {
        if (ev.code === 'PageUp') d -= NT.rows - 1;
        else if (ev.code === 'PageDown') d += NT.rows - 1;
        else if (ev.code === 'Home') d = -1e6;
        else if (ev.code === 'End') d = 1e6;
      }
      if (d) this.scrollBy(d);
    },
    // where the scroll bar's thumb is: its first row and length
    thumb() {
      const n = this.lines.length, len = Math.max(1, Math.round(NT.rows * NT.rows / n));
      const max = this.maxScroll();
      return { top: NT.row + (max ? Math.round((NT.rows - len) * this.scroll / max) : 0), len };
    },
    wheelBy(px) {
      this.wheel = Math.sign(this.wheel) === Math.sign(px) ? this.wheel + px : px;
      const n = Math.trunc(this.wheel / LINE_PX);
      if (n) { this.scrollBy(n); this.wheel -= n * LINE_PX; }
    },
    click(cell) {
      const inside = cell.col >= NB.col && cell.col < NB.col + NB.w && cell.row >= NB.row && cell.row < NB.row + NB.h;
      if (!inside) { this.close(); return; }
      if (cell.col >= N_BAR - 1 && cell.col <= N_BAR + 1 && cell.row >= NT.row && cell.row < NT.row + NT.rows && this.maxScroll()) {
        const t = this.thumb();
        if (cell.row < t.top) this.scrollBy(-(NT.rows - 1));
        else if (cell.row >= t.top + t.len) this.scrollBy(NT.rows - 1);
      }
    },
    draw() {
      if (this.back === 'title' && title.menu) {   // the title screen, dimmed, around the box
        title.draw();
        R().fillCells(0, 0, COLS, ROWS, G.bgA(0.85));
      }
      this.drawList(" WHAT'S NEW ");
    },
    drawList(name) {
      R().box(NB.col, NB.row, NB.w, NB.h, K.accent);
      R().caption(NB.row, name);
      for (let i = 0; i < NT.rows; i++) {
        const line = this.lines[this.scroll + i];
        if (line) for (const [dx, t, c] of line) R().text(NT.col + dx, NT.row + i, t, c);
      }
      const scrolls = this.maxScroll() > 0;
      if (scrolls) {
        const t = this.thumb();
        for (let i = 0; i < NT.rows; i++) {
          const on = NT.row + i >= t.top && NT.row + i < t.top + t.len;
          R().text(N_BAR, NT.row + i, on ? '#' : '|', on ? K.accent : K.wallInner);
        }
      }
      const foot = scrolls ? ' arrows/wheel scroll   Enter close ' : ' Enter close ';
      const fr = NB.row + NB.h - 1;
      R().fillCells(Math.floor((COLS - foot.length) / 2), fr, foot.length, 1, K.bg);
      R().textCenter(fr, foot, K.textDim);
    },
  };
  // the achievements list is the same box: the same keys, wheel and clicks
  const achievements = Object.assign({}, news, {
    enter(arg) {
      this.back = arg.back || 'title';
      this.lines = achievementLines();
      this.total = G.ACHIEVEMENTS.filter(a => G.Cosmetics.earned(a.id)).length + '/' + G.ACHIEVEMENTS.length;
      this.scroll = 0;
      this.wheel = 0;
    },
    draw() {
      if (this.back === 'pause') { G.Play.draw(); R().fillCells(0, 0, COLS, ROWS, G.bgA(0.85)); }
      this.drawList(' ACHIEVEMENTS ');
      R().textCenter(NB.row + 1, this.total + ' earned', K.accent);
    },
  });
  window.addEventListener('DOMContentLoaded', () => {
    const cv = document.getElementById('screen');
    const list = () => (G.Game.scene === 'news' ? news : G.Game.scene === 'achievements' ? achievements : null);
    cv.addEventListener('wheel', (e) => {
      if (!list()) return;
      e.preventDefault();
      list().wheelBy(G.UI.wheelPx(e));
    }, { passive: false });
    cv.addEventListener('mousedown', (e) => {
      if (!list() || e.button !== 0) return;
      list().click(R().eventCell(e));
    });
  });

  // ---------- saves from the old address (G.Move, version 1.8): asked once, over the title ----------
  const MB = { col: 6, row: 4, w: COLS - 12, h: 15 };   // the box; text from column 8, 40 wide
  const move = {
    enter() { this.lines = G.Move.summary(); this.msg = ''; this.msgColor = K.good; this.t = 0; },
    update() {
      const inp = I();
      this.t += CFG.DT;
      if (this.msg) {             // after the answer: any key (or a few seconds) goes on
        if (this.t > 4 || (this.t > 0.2 && (inp.hit.confirm || inp.hit.back))) G.Game.setScene('title');
        return;
      }
      if (inp.hit.confirm) {
        try {
          const got = G.Move.answer(true) || {};
          this.msg = G.SaveFile.describe(got);
          this.msgColor = got.problem ? K.warn : K.good;
        } catch (e) {
          this.msg = 'Could not bring them: ' + e.message + '.';
          this.msgColor = K.warn;
        }
        this.t = 0;
      } else if (inp.hit.back) {
        G.Move.answer(false);
        G.Game.setScene('title');
      }
    },
    draw() {
      if (title.menu) {           // the title screen, dimmed, around the box
        title.draw();
        R().fillCells(0, 0, COLS, ROWS, G.bgA(0.85));
      }
      R().box(MB.col, MB.row, MB.w, MB.h, K.accent);
      R().caption(MB.row, ' YOUR SAVES ');
      const x = MB.col + 2;
      R().text(x, MB.row + 2, 'Textscape has a new address:', K.text);
      R().text(x, MB.row + 3, 'textscape-game.github.io', K.accent);
      R().text(x, MB.row + 5, 'Bring your saves from the old address?', K.text);
      this.lines.slice(0, 3).forEach((l, i) => {
        R().text(x + 2, MB.row + 7 + i, '-', K.textDim);
        R().text(x + 4, MB.row + 7 + i, l, K.text);
      });
      const fr = MB.row + MB.h - 2;
      if (this.msg) {
        wrap(this.msg, MB.w - 4).slice(0, 2).forEach((l, i) => R().text(x, fr - 2 + i, l, this.msgColor));
        R().text(x, fr, 'Enter continue', K.textDim);
      } else {
        R().text(x, fr, 'Enter bring them', K.accent);
        R().text(x + 20, fr, 'Esc no thanks', K.textDim);
      }
    },
  };

  // ---------- feedback: the game's Discord and GitHub (CFG.LINKS) ----------
  const FB = { col: 10, row: 7, w: 36, h: 10 };
  const feedback = {
    enter() {
      const L = CFG.LINKS, items = [];
      if (L.discord) items.push({ label: 'Discord', info: 'ideas, bugs, people to play with', action: () => G.UI.openLink(L.discord) });
      if (L.github) items.push({ label: 'GitHub', info: 'report a problem', action: () => G.UI.openLink(L.github) });
      items.push({ label: 'Back', info: '', action: () => G.Game.setScene('title') });
      this.menu = new Menu(items);
    },
    update() {
      if (I().hit.back) { G.Game.setScene('title'); return; }
      this.menu.update();
    },
    draw() {
      const r = R(), it = this.menu.items[this.menu.sel];
      if (title.menu) {           // the title screen, dimmed, around the box
        title.draw();
        r.fillCells(0, 0, COLS, ROWS, G.bgA(0.85));
      }
      r.box(FB.col, FB.row, FB.w, FB.h, K.accent);
      r.caption(FB.row, ' FEEDBACK ');
      this.menu.draw(FB.row + 2, 10);
      r.textCenter(FB.row + 6, it.info, K.text);
      r.textCenter(FB.row + 8, it.info ? 'Enter opens a new tab' : 'Enter / Esc back', K.textDim);
    },
  };

  // ---------- phones: the game needs a keyboard ----------
  // A plain HTML box over the game, when touch is all this device has. mm: window.matchMedia (tests
  // put in another one). A key press closes it: there is a keyboard after all.
  G.UI.phoneCheck = function (mm) {
    const is = (q) => { try { return !!mm.call(window, q).matches; } catch (e) { return false; } };
    if (!is('(pointer: coarse)') || is('(any-pointer: fine)')) return false;
    const box = document.getElementById('phone'), copy = document.getElementById('phoneCopy');
    const close = () => { box.hidden = true; window.removeEventListener('keydown', close); };
    document.getElementById('phoneLink').textContent = location.href.length > 80 ? location.host || 'textscape-game.github.io' : location.href;
    document.getElementById('phoneGo').onclick = close;
    copy.textContent = 'Copy link';
    copy.onclick = () => {
      const done = () => { copy.textContent = 'Copied'; }, no = () => { copy.textContent = 'Could not copy'; };
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(location.href).then(done, no); else no();
    };
    window.addEventListener('keydown', close);
    box.hidden = false;
    return true;
  };

  G.Game.register('title', title);
  G.Game.register('feedback', feedback);
  G.Game.register('news', news);
  G.Game.register('achievements', achievements);
  G.Game.register('move', move);
  G.Game.register('select', select);
  G.Game.register('options', options);
  G.Game.register('pause', pause);
  G.Game.register('stats', stats);
  G.Game.register('cosmetics', cosmetics);
})();
