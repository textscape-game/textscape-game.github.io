'use strict';
// Options > Controls: change the keys. Every action has up to CFG.BIND_SLOTS keys.
// A key used by two things is allowed (some people like that), but it is shown in red
// with a warning, so a clash never goes unnoticed. An admin's own keys are a second page of it
// (enter: { page: 'admin' }), opened from here and from the admin panel.
(function () {
  const CFG = G.CFG, K = CFG.COLORS, ROWS = CFG.SCREEN_ROWS;
  const R = () => G.Render;
  const SLOTS = CFG.BIND_SLOTS;
  let ACTIONS = G.Binds.PLAIN;           // the page's rows
  const FIXED = [['Pause / back', 'Esc'], ['Debug view', 'F1'], ['Room skip', '[ and ]']];
  const COL_NAME = 6, COL_KEY = 20, KEY_W = 10, TOP = 4;
  let MORE_ROW = -1, RESET_ROW = 0, BACK_ROW = 0;   // (MORE_ROW: to the admin's page, -1: not here)
  const screenRow = (r) => (r < ACTIONS.length ? TOP + r : BOTTOM + r - BACK_ROW);
  const BOTTOM = TOP + G.Binds.PLAIN.length + FIXED.length + 3;   // Back's row on the screen

  const scene = {
    enter(arg) {
      this.back = arg.back || 'title';
      this.page = arg.page === 'admin' ? 'admin' : '';
      this.ret = arg.ret || null;          // the admin's page: [scene, arg] to go back to (else the first page)
      ACTIONS = this.page ? G.Binds.ADMIN : G.Binds.PLAIN;
      MORE_ROW = !this.page && G.Binds.usable().includes('admin') ? ACTIONS.length : -1;
      RESET_ROW = ACTIONS.length + (MORE_ROW < 0 ? 0 : 1); BACK_ROW = RESET_ROW + 1;
      this.row = 0; this.slot = 0;
      this.waiting = null;
      this.t = 0;
      this.say('');
    },
    leave() { G.Input.cancelCapture(); this.waiting = null; },
    say(m, color) { this.msg = m; this.msgColor = color || K.textDim; },
    exit() {
      if (this.ret) G.Game.setScene(this.ret[0], this.ret[1]);
      else if (this.page) G.Game.setScene('controls', { back: this.back });
      else G.Game.setScene('options', { back: this.back });
    },

    startCapture() {
      const action = ACTIONS[this.row];
      const slot = Math.min(this.slot, G.Binds.get()[action].length);
      this.waiting = { action, slot };
      this.say('Press a key for ' + G.Binds.LABEL[action] + '...  (Bksp none, Esc cancel)', K.accent);
      G.Input.captureNext((code) => this.gotKey(code));
    },
    gotKey(code) {
      const w = this.waiting;
      this.waiting = null;
      if (!w) return;
      if (code === 'Escape') { this.say('Cancelled. (Esc always pauses and goes back.)'); return; }
      // Backspace (or Delete) while waiting: this slot gets no key at all
      if (code === 'Backspace' || code === 'Delete') { this.removeKey(w.action, w.slot); return; }
      const uses = G.Binds.usesOf(code, w.action);
      G.Binds.set(w.action, w.slot, code);
      this.slot = Math.min(w.slot, G.Binds.get()[w.action].length - 1);
      const name = G.Input.keyName(code);
      if (uses.length) {
        this.say('! ' + name + ' is also used for ' + uses.join(' and ') + '. Both will happen.', K.warn);
      } else {
        this.say(name + ' now does ' + G.Binds.LABEL[w.action] + '.', K.good);
      }
    },

    // take the key out of one slot of an action
    removeKey(action, slot) {
      const keys = G.Binds.get()[action];
      if (slot >= keys.length) { this.say('There is no key there to remove.'); return; }
      const name = G.Input.keyName(keys[slot]);
      G.Binds.set(action, slot, null);
      this.slot = Math.max(0, Math.min(slot, G.Binds.get()[action].length - 1));
      const left = G.Binds.get()[action].length;
      this.say(name + ' removed from ' + G.Binds.LABEL[action] + '.' + (left ? '' : ' It has no key now!'), left ? K.textDim : K.warn);
    },

    update() {
      this.t += CFG.DT;
      if (this.waiting) return;
      const inp = G.Input.state;
      for (const ev of inp.events) {
        if (ev.code === 'Escape') { this.exit(); return; }
        if ((ev.code === 'Delete' || ev.code === 'Backspace') && this.row < ACTIONS.length) {
          if (this.slot < G.Binds.get()[ACTIONS[this.row]].length) this.removeKey(ACTIONS[this.row], this.slot);
          return;
        }
      }
      const n = BACK_ROW + 1;
      if (inp.rep.mUp) this.row = (this.row + n - 1) % n;
      if (inp.rep.mDown) this.row = (this.row + 1) % n;
      if (this.row < ACTIONS.length) {
        const len = G.Binds.get()[ACTIONS[this.row]].length;
        const maxSlot = Math.min(SLOTS - 1, len);              // the first empty slot can be picked too
        if (inp.rep.mLeft) this.slot = Math.max(0, this.slot - 1);
        if (inp.rep.mRight) this.slot = Math.min(maxSlot, this.slot + 1);
        this.slot = Math.min(this.slot, maxSlot);
      }
      if (inp.hit.confirm) {
        if (this.row < ACTIONS.length) this.startCapture();
        else if (this.row === MORE_ROW) G.Game.setScene('controls', { back: this.back, page: 'admin' });
        else if (this.row === RESET_ROW) { G.Binds.reset(this.page ? ACTIONS : null); this.slot = 0; this.say((this.page ? 'These' : 'All') + ' keys are back to the defaults.', K.good); }
        else this.exit();
      }
    },

    draw() {
      const r = R();
      r.titleCenter(1, this.page ? 'ADMIN KEYS' : 'CONTROLS');
      r.text(COL_NAME, 3, 'action', K.textDim);
      for (let s = 0; s < SLOTS; s++) r.text(COL_KEY + s * KEY_W, 3, 'key ' + (s + 1), K.textDim);
      const binds = G.Binds.get();
      ACTIONS.forEach((a, i) => {
        const row = screenRow(i), sel = this.row === i;
        r.text(COL_NAME - 2, row, sel ? '>' : ' ', K.accent);
        r.text(COL_NAME, row, G.Binds.LABEL[a], sel ? K.accent : K.text);
        const keys = binds[a];
        for (let s = 0; s < SLOTS; s++) {
          const col = COL_KEY + s * KEY_W;
          const isSel = sel && this.slot === s;
          const code = keys[s];
          let label, color;
          if (this.waiting && this.waiting.action === a && this.waiting.slot === s) {
            label = Math.floor(this.t * 3) % 2 ? '...' : '';
            color = K.accent;
          } else if (code) {
            label = G.Input.keyName(code);
            color = G.Binds.usesOf(code, a).length ? K.error : K.text;
          } else {
            label = s === keys.length ? (isSel ? 'add' : '.') : '';
            color = K.textDim;
          }
          if (isSel && !this.waiting) {
            r.text(col - 1, row, '[', K.accent);
            r.text(col + Math.max(label.length, 1), row, ']', K.accent);
          }
          if (label) r.text(col, row, label.slice(0, KEY_W - 2), isSel && color === K.text ? K.accent : color);
        }
        if (keys.length === 0) r.text(COL_KEY + SLOTS * KEY_W - 2, row, '!', K.error);
      });
      if (this.page) r.text(COL_NAME, TOP + ACTIONS.length + 1, 'Only in online games. Moves: set in the panel.', K.textDim);
      else FIXED.forEach(([name, keys], i) => {
        const row = TOP + ACTIONS.length + 1 + i;
        r.text(COL_NAME, row, name, K.textDim);
        r.text(COL_KEY, row, keys + '  (fixed)', K.textDim);
      });
      [['Admin keys...', MORE_ROW], [this.page ? 'Reset these to defaults' : 'Reset all to defaults', RESET_ROW], ['Back', BACK_ROW]].forEach(([label, idx]) => {
        if (idx < 0) return;
        const row = screenRow(idx), sel = this.row === idx;
        r.text(COL_NAME - 2, row, sel ? '>' : ' ', K.accent);
        r.text(COL_NAME, row, label, sel ? K.accent : K.text);
      });

      // messages: the last action, then any standing conflicts
      if (this.msg) r.textCenter(ROWS - 4, this.msg.slice(0, CFG.VIEW_COLS), this.msgColor);
      const cf = G.Binds.conflicts();
      let warn = '';
      if (cf.list.length) {
        const c = cf.list[0];
        warn = '! conflict: ' + G.Input.keyName(c.code) + ' = ' + c.actions.join(' + ');
        if (cf.list.length > 1) warn += '  (+' + (cf.list.length - 1) + ' more)';
      } else if (cf.unbound.length) {
        warn = '! no key for ' + cf.unbound.join(', ');
      }
      if (warn) r.textCenter(ROWS - 3, warn.slice(0, CFG.VIEW_COLS), K.warn);
      r.textCenter(ROWS - 2, this.waiting ? 'press a key   Bksp none   Esc cancel' : 'Enter change   Del remove   arrows move   Esc back', K.textDim);
    },
  };

  G.Game.register('controls', scene);
  G.Controls = scene;
})();
