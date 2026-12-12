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
  };
  window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('modalClose').addEventListener('click', () => G.UI.closeModal());
    window.addEventListener('keydown', (e) => { if (G.UI.modalOpen && e.key === 'Escape') { e.preventDefault(); G.UI.closeModal(); } });
  });

  // ---------- one-line text box (chat, server address, name), drawn in the game's font ----------
  // The game keeps running underneath; while the box is open every key goes to it.
  let entry = null;   // { label, value, max, done, ok }
  G.UI.ask = function (label, value, max, done, ok) {
    if (entry) closeEntry(false);
    // held: the key that opened the box (e.g. the chat key) may still be down; its auto-repeat
    // must not type into the box
    entry = { label, value: G.toAscii(value).slice(0, max || 40), max: max || 40, done, ok: ok || 'OK', held: true };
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
    if (!entry) return;
    const r = R(), row = ROWS - 5, w = COLS - 4;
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

  // ---------- big title text ----------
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
  const LOGO_COLORS = ['#5ff1ff', '#62d6ff', '#7ab8ff', '#8f9bff', '#a682ff'];

  function drawLogo(row, t) {
    const w = Math.max(...LOGO.map(r => r.length));
    const col = Math.floor((COLS - w) / 2);
    const band = (t * 22) % (w + 40) - 10; // a shine that sweeps across now and then
    LOGO.forEach((line, y) => {
      for (let x = 0; x < line.length; x++) {
        if (line[x] === ' ') continue;
        const shine = Math.abs(x + y * 0.6 - band) < 1;
        R().glyphPx(shine ? '@' : '#', shine ? '#ffffff' : LOGO_COLORS[y], (col + x) * R().cw, (row + y) * R().ch);
      }
    });
  }

  function levelInfo(key, level) {
    const pr = G.Progress.get(key);
    const total = G.Level.countCollectibles(level);
    let s = pr.best != null ? G.fmtTime(pr.best) : (pr.cleared ? 'cleared ' : '--:--.--');
    if (total) s += '  *' + (pr.collected || []).length + '/' + total;
    else s += '      ';
    return s;
  }

  // ---------- title ----------
  const title = {
    enter() {
      this.t = 0;
      this.menu = new Menu([
        { label: 'Play', action: () => G.Game.setScene('select', { mode: 'play' }) },
        { label: 'Multiplayer', action: () => G.Game.setScene('multi', { back: 'title' }) },
        { label: 'Level editor', action: () => G.Game.setScene('select', { mode: 'edit' }) },
        { label: 'Options & assist', action: () => G.Game.setScene('options', { back: 'title' }) },
      ]);
    },
    update() { this.t += CFG.DT; this.menu.update(); },
    draw() {
      drawLogo(3, this.t);
      R().textCenter(9, 'an ASCII precision platformer', K.textDim);
      this.menu.draw(11, 18);
      if (G.Net && G.Net.connected) R().textCenter(16, G.Net.statusText(), K.good);
      // a tiny running @ along the bottom
      const x = (this.t * 9) % (COLS + 6) - 3;
      const bounce = Math.abs(Math.sin(this.t * 6)) * 0.6;
      const me = G.Settings.color || K.player;
      R().glyphPx('@', me, x * R().cw, (18 - bounce) * R().ch);
      for (let i = 1; i < 4; i++) R().glyphPx('@', me, (x - i * 0.8) * R().cw, (18 - bounce) * R().ch, 0.3 / i);
      for (let c = 0; c < COLS; c++) R().glyphPx(c % 7 === 3 ? '^' : '#', c % 7 === 3 ? K.spike : K.wallInner, c * R().cw, 19 * R().ch);
      R().textCenter(21, 'arrows + ' + G.Binds.first('jump') + ' / Enter to choose', K.textDim);
      if (G.builtinProblems && G.builtinProblems.length) {
        R().text(0, 0, ('! ' + G.builtinProblems.length + ' level problem(s): ' + G.builtinProblems[0]).slice(0, COLS), K.error);
      }
      if (!G.Store.available()) R().textCenter(ROWS - 1, 'storage unavailable: progress will not be saved', K.warn);
    },
  };

  // ---------- level select (mode: play | edit) ----------
  const select = {
    enter(arg) {
      this.mode = arg.mode || this.mode || 'play';
      this.msg = ''; this.msgT = 0; this.delArm = null;
      this.build(arg.selectId);
    },
    build(selectId) {
      const items = [];
      const custom = G.Custom.list();
      if (this.mode === 'play') {
        items.push({ header: true, label: 'test levels' });
        G.TEST_LEVELS.forEach((lv) => items.push({
          label: lv.name, info: () => levelInfo('b:' + lv.name, lv),
          action: () => G.Game.setScene('play', { level: lv, key: 'b:' + lv.name, startRoom: 0 }),
        }));
        if (custom.length) {
          items.push({ header: true, label: '' });
          items.push({ header: true, label: 'your levels' });
          custom.forEach((lv) => items.push({
            label: lv.name, id: lv.id, info: () => levelInfo('c:' + lv.id, lv),
            action: () => this.playCustom(lv),
          }));
        }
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
        items.push({ header: true, label: '' });
        items.push({ header: true, label: 'edit a copy of a test level' });
        G.TEST_LEVELS.forEach((lv) => items.push({
          label: 'copy: ' + lv.name, dim: true,
          action: () => { const l = G.Custom.create(lv, lv.name + ' (copy)'); G.Game.setScene('editor', { levelId: l.id, roomIdx: 0, msg: 'Editing a copy. The original test level is unchanged.' }); },
        }));
      }
      this.menu = new Menu(items);
      if (selectId) {
        const i = items.findIndex(it => it.id === selectId);
        if (i >= 0) this.menu.sel = i;
      }
      this.scroll = 0;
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
      this.menu.update();
    },
    draw() {
      R().textCenter(1, this.mode === 'play' ? 'CHOOSE A LEVEL' : 'LEVEL EDITOR', K.accent);
      const top = 3, visible = 18, items = this.menu.items;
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
      }
      if (this.scroll > 0) R().text(COLS - 3, top, '^', K.textDim);
      if (this.scroll + visible < items.length) R().text(COLS - 3, top + visible - 1, 'v', K.textDim);
      const hint = this.msgT > 0 ? this.msg : (this.mode === 'play' ? 'Enter play   Esc back' : 'Enter edit   Esc back');
      R().textCenter(ROWS - 2, hint.slice(0, COLS), this.msgT > 0 ? K.warn : K.textDim);
    },
  };

  // ---------- options & assist ----------
  const onOff = (v) => (v ? 'on' : 'off');
  const options = {
    enter(arg) {
      this.back = arg.back || 'title';
      this.resetArm = false;
      const S = () => G.Settings;
      const save = () => G.saveSettings();
      const toggle = (label, key) => ({ label, value: () => onOff(S()[key]), change: () => { S()[key] = !S()[key]; save(); } });
      // a hex color typed into the text box; empty puts the default back
      const colorItem = (label, key) => ({
        label, plain: true, value: () => S()[key], swatch: () => S()[key],
        action: () => G.UI.ask('Hex color (empty = default):', S()[key], 7, (v) => {
          if (v == null) return;
          const c = v === '' ? G.DEFAULT_SETTINGS[key] : G.hexColor(v);
          if (!c) { this.msg = '"' + v + '" is not a hex color. Try something like #ff8800.'; return; }
          S()[key] = c; save(); this.msg = '';
          if (G.Net) G.Net.lookChanged();
        }),
      });
      this.menu = new Menu([
        { label: 'Controls (change keys)', action: () => G.Game.setScene('controls', { back: this.back }) },
        { header: true, label: 'display' },
        colorItem('Color', 'color'),
        colorItem('Color after a dash', 'dashColor'),
        // (the whole screen redraws in the new font at once: G.Render notices the change)
        { label: 'Font', note: "The block font isn't hitbox-accurate.", value: () => S().font, change: (d) => { const f = G.FONTS; S().font = f[(f.indexOf(S().font) + d + f.length) % f.length]; save(); } },
        toggle('Show timer', 'showTimer'),
        toggle('Show control hints', 'showHints'),
        toggle('Show exit arrows', 'showExits'),
        toggle('Screen shake', 'screenShake'),
        { header: true, label: 'assist (runs using these are marked)' },
        { label: 'Game speed', value: () => Math.round(S().speed * 100) + '%', change: (d) => { S().speed = G.clamp(Math.round((S().speed + d * 0.1) * 10) / 10, 0.5, 1); save(); } },
        toggle('Infinite stamina', 'infStamina'),
        { label: 'Air dashes', value: () => (S().airDashes === 0 ? 'inf' : String(S().airDashes)), change: (d) => { const o = [1, 2, 0]; S().airDashes = o[(o.indexOf(S().airDashes) + (d > 0 ? 1 : 2)) % 3]; save(); } },
        toggle('Invincibility', 'invincible'),
        { header: true, label: '' },
        { label: 'Export settings', action: () => this.exportSettings() },
        { label: 'Import settings', action: () => this.importSettings() },
        // (the self-test comes back here, to Options opened from wherever this one was)
        { label: 'Run self-test', action: () => G.Game.setScene('selftest', { back: 'options', optionsBack: this.back }) },
        { label: 'Reset progress', action: () => {
          if (this.resetArm) { G.Progress.reset(); this.resetArm = false; this.msg = 'Progress reset.'; }
          else { this.resetArm = true; this.msg = 'Choose again to erase best times and collectibles.'; }
        } },
        { label: 'Back', action: () => this.leaveTo() },
      ]);
      this.msg = '';
    },
    leaveTo() {
      G.Game.setScene(this.back === 'pause' ? 'pause' : 'title');
    },
    // settings file: everything on this screen and in Controls, plus your multiplayer name
    exportSettings() {
      G.UI.download(G.SettingsFile.NAME, G.SettingsFile.text());
      this.msg = 'Saved ' + G.SettingsFile.NAME + ' (see your downloads).';
    },
    importSettings() {
      G.UI.pickFile((text, name) => {
        try {
          G.SettingsFile.apply(text);
          this.msg = 'Settings loaded from ' + name + '.';
        } catch (e) {
          this.msg = 'Not loaded: ' + e.message + '.';
        }
      });
    },
    update() {
      if (I().hit.back) { this.leaveTo(); return; }
      const before = this.menu.sel;
      this.menu.update();
      if (this.menu.sel !== before) this.resetArm = false;
    },
    draw() {
      if (this.back === 'pause') { G.Play.draw(); R().box(8, 0, COLS - 16, ROWS); }
      // the title is a caption on the top row (over the box's border when opened from pause),
      // so the 20 rows fit between it and the message line
      const title = ' OPTIONS & ASSIST ';
      R().fillCells(Math.floor((COLS - title.length) / 2), 0, title.length, 1, K.bg);
      R().textCenter(0, title, K.accent);
      this.menu.draw(2, 34);
      const cf = G.Binds.conflicts(), row = ROWS - 2, it = this.menu.items[this.menu.sel];
      if (this.msg) R().textCenter(row, this.msg.slice(0, COLS - 2), K.warn);
      else if (it && it.note) R().textCenter(row, it.note, K.warn);   // e.g. the Font row's note
      else if (cf.list.length || cf.unbound.length) R().textCenter(row, '! key conflict: see Controls', K.warn);
      else R().textCenter(row, 'left/right change   Esc back', K.textDim);
    },
  };

  // ---------- pause ----------
  const pause = {
    enter() {
      const st = G.Play.state;
      this.menu = new Menu([
        { label: 'Resume', action: () => G.Game.setScene('play', { resume: true }) },
        { label: 'Retry room', action: () => { G.Game.setScene('play', { resume: true }); G.Play.retryRoom(); } },
        { label: 'Options & assist', action: () => G.Game.setScene('options', { back: 'pause' }) },
        { label: 'Multiplayer', action: () => G.Game.setScene('multi', { back: 'pause' }) },
        { label: 'Edit this level', action: () => {
          const key = st.key;
          if (key.startsWith('c:')) {
            G.Game.setScene('editor', { levelId: key.slice(2), roomIdx: st.roomIndex });
          } else {
            const l = G.Custom.create(st.level, st.level.name + ' (copy)');
            G.Game.setScene('editor', { levelId: l.id, roomIdx: st.roomIndex, msg: 'Editing a copy. The original test level is unchanged.' });
          }
        } },
        { label: 'Quit to level select', action: () => G.Game.setScene('select', { mode: 'play' }) },
      ]);
    },
    update() {
      if (I().hit.pause) { G.Game.setScene('play', { resume: true }); return; }
      this.menu.update();
    },
    draw() {
      G.Play.draw();
      R().box(15, 6, 26, 11);
      R().textCenter(7, 'PAUSED', K.accent);
      this.menu.draw(9, 20);
    },
  };

  // ---------- stats ----------
  const stats = {
    enter(res) { this.res = res; this.t = 0; },
    update() {
      this.t += CFG.DT;
      if (this.t > 0.4 && (I().hit.confirm || I().hit.back)) G.Game.setScene('select', { mode: 'play' });
    },
    draw() {
      const r = this.res;
      R().box(10, 3, COLS - 20, 16);
      R().textCenter(5, 'LEVEL COMPLETE', K.good);
      R().textCenter(6, r.name, K.text);
      const lines = [
        ['time', G.fmtTime(r.time) + (r.newBest ? '  new best!' : '')],
        ['best', r.best != null ? G.fmtTime(r.best) : '--'],
        ['deaths', String(r.deaths)],
      ];
      if (r.total) lines.push(['collected', r.got + '/' + r.total + '  (' + r.everGot + ' ever)']);
      lines.forEach(([a, b], i) => { R().text(13, 8 + i * 2, a, K.textDim); R().text(27, 8 + i * 2, b.slice(0, 18), K.text); });
      if (r.assisted) R().textCenter(16, 'assist used: best time not recorded', K.warn);
      else if (r.midStart) R().textCenter(16, 'started mid-level: best time not recorded', K.warn);
      R().textCenter(17, 'Enter continue', K.textDim);
    },
  };

  G.Game.register('title', title);
  G.Game.register('select', select);
  G.Game.register('options', options);
  G.Game.register('pause', pause);
  G.Game.register('stats', stats);
})();
