'use strict';
// Keyboard input. Key events are collected between simulation steps; step() turns them
// into per-action state: held (down now), hit (pressed since last step), rep (pressed or auto-repeat).
// Actions come from the player's key bindings (G.Binds, see CFG.DEFAULT_BINDS) plus fixed keys.
G.Input = (function () {
  const heldCodes = new Set();
  const downQ = new Set(), repQ = new Set();
  let pending = [];
  let capture = null;            // callback while the Controls screen waits for a key
  let textFn = null;             // callback while a text box (chat, name...) is open: gets every key
  let actions = {};              // action -> [KeyboardEvent.code]
  const state = { held: {}, hit: {}, rep: {}, events: [] };
  const CTRL_PREVENT = new Set(['KeyZ', 'KeyY', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  // "Shift" in a binding means either Shift key, etc.
  const PSEUDO = {
    Shift: ['ShiftLeft', 'ShiftRight'], Ctrl: ['ControlLeft', 'ControlRight'],
    Alt: ['AltLeft', 'AltRight'], Meta: ['MetaLeft', 'MetaRight'],
  };
  const GENERIC = { ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl',
    AltLeft: 'Alt', AltRight: 'Alt', MetaLeft: 'Meta', MetaRight: 'Meta' };

  // Key labels as printed on this keyboard (learned from key presses), so a QWERTZ or AZERTY
  // keyboard shows its own letters. Bindings themselves use physical key positions.
  const labels = Object.assign({}, G.Store.get('keylabels', {}));
  let labelsDirty = false;
  try {
    if (navigator.keyboard && navigator.keyboard.getLayoutMap) {
      navigator.keyboard.getLayoutMap().then((m) => {
        m.forEach((v, k) => { if (v && v.length === 1 && v.trim()) labels[k] = v.toUpperCase(); });
      }).catch(() => {});
    }
  } catch (e) { /* not available */ }

  function modalOpen() { return !!(G.UI && G.UI.modalOpen); }

  function learnLabel(e) {
    if (!e.key || e.key.length !== 1 || !e.key.trim()) return;
    // with Shift/AltGr held the key types something else (Shift+1 = !, AltGr+V = @)
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!/^(Key|Digit|Bracket|Semicolon|Quote|Comma|Period|Slash|Backslash|Minus|Equal|Backquote|IntlBackslash)/.test(e.code)) return;
    const l = e.key.toUpperCase();
    if (labels[e.code] !== l) { labels[e.code] = l; labelsDirty = true; }
  }

  function onKeyDown(e) {
    if (modalOpen()) return;
    if (textFn) {
      // typing: keep Ctrl+V/C/X (paste etc.) and F5/F12 working, block the rest
      const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (!ctrl && !/^F([2-9]|1[0-2])$/.test(e.code)) e.preventDefault();
      textFn(e);
      return;
    }
    learnLabel(e);
    if (capture) {
      e.preventDefault();
      if (e.repeat) return;
      const cb = capture;
      capture = null;
      cb(GENERIC[e.code] || e.code, e);
      clear();
      return;
    }
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.altKey) {
      if (CTRL_PREVENT.has(e.code)) e.preventDefault();
    } else if (!e.altKey || e.ctrlKey) {
      // keep F5 / F11 / F12 etc. working; block scrolling, quick-find, F1 help...
      if (!/^F([2-9]|1[0-2])$/.test(e.code)) e.preventDefault();
    }
    if (!e.repeat) { heldCodes.add(e.code); downQ.add(e.code); }
    repQ.add(e.code);
    pending.push({ key: e.key, code: e.code, ctrl: ctrl && !e.altKey, shift: e.shiftKey, alt: e.altKey, repeat: e.repeat });
  }
  function onKeyUp(e) { heldCodes.delete(e.code); }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clear);
  window.addEventListener('paste', (e) => {
    if (!textFn || modalOpen()) return;
    const t = e.clipboardData && e.clipboardData.getData('text');
    if (t) { e.preventDefault(); textFn({ paste: t }); }
  });

  // binding codes -> real key codes ('Shift' -> ShiftLeft and ShiftRight)
  function expand(codes) {
    const out = [];
    for (const c of codes || []) out.push(...(PSEUDO[c] || [c]));
    return out;
  }

  // binds: { left: [...], right: [...], ..., retry: [...] }
  function setBinds(binds) {
    const CFG = G.CFG, M = CFG.MENU_KEYS;
    actions = {};
    for (const a in CFG.DEFAULT_BINDS) actions[a] = expand(binds[a]);
    for (const a in CFG.FIXED_KEYS) actions[a] = expand(CFG.FIXED_KEYS[a]);
    actions.mUp = [...M.mUp, ...actions.up];
    actions.mDown = [...M.mDown, ...actions.down];
    actions.mLeft = [...M.mLeft, ...actions.left];
    actions.mRight = [...M.mRight, ...actions.right];
    actions.confirm = [...M.confirm, ...actions.jump];
    actions.back = [...M.back];
  }

  function step() {
    for (const a in actions) {
      let h = false, d = false, r = false;
      for (const c of actions[a]) {
        if (heldCodes.has(c)) h = true;
        if (downQ.has(c)) d = true;
        if (repQ.has(c)) r = true;
      }
      state.held[a] = h; state.hit[a] = d; state.rep[a] = r;
    }
    state.events = pending;
    pending = [];
    downQ.clear(); repQ.clear();
    if (labelsDirty) { labelsDirty = false; G.Store.set('keylabels', labels); }
  }

  function clear() {
    heldCodes.clear(); downQ.clear(); repQ.clear(); pending = [];
  }

  // Wait for the next key press and hand its code to fn (used by the Controls screen).
  function captureNext(fn) { capture = fn; clear(); }
  function cancelCapture() { capture = null; }
  // Send every key press to fn (a KeyboardEvent, or { paste: text }) until stopText().
  function startText(fn) { textFn = fn; clear(); }
  function stopText() { textFn = null; clear(); }

  const NAMES = {
    ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down',
    Space: 'Space', Escape: 'Esc', Enter: 'Enter', NumpadEnter: 'NumEnter', Backspace: 'Bksp',
    Tab: 'Tab', CapsLock: 'Caps', ContextMenu: 'Menu', Insert: 'Ins', Delete: 'Del',
    Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
    BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.',
    Slash: '/', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', IntlBackslash: '<>',
  };
  // Short display name for a binding code.
  function keyName(code) {
    if (!code) return '';
    if (labels[code]) return labels[code];
    if (NAMES[code]) return NAMES[code];
    let m;
    if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
    if ((m = /^Digit(\d)$/.exec(code))) return m[1];
    if ((m = /^Numpad(.+)$/.exec(code))) return 'Num' + m[1].slice(0, 5);
    return code.slice(0, 8);
  }

  // Is this physical key held right now? (the editor: Space + drag moves the view)
  const isDown = (code) => heldCodes.has(code);

  return {
    step, state, clear, expand, setBinds, captureNext, cancelCapture, startText, stopText, keyName, isDown,
    get capturing() { return !!capture; },
    get typing() { return !!textFn; },
  };
})();

// Key bindings: load, save, check for conflicts.
G.Binds = (function () {
  const CFG = G.CFG;
  const ACTIONS = Object.keys(CFG.DEFAULT_BINDS);
  const LABEL = { left: 'Left', right: 'Right', up: 'Up', down: 'Down', jump: 'Jump', dash: 'Dash', grab: 'Grab', retry: 'Retry room', chat: 'Chat',
    admin: 'Admin panel', hammer: 'Ban Hammer', hammerdo: 'What it does', who: 'Next target', move1: 'Move 1', move2: 'Move 2', move3: 'Move 3', move4: 'Move 4' };
  const ADMIN = ['admin', 'hammer', 'hammerdo', 'who', 'move1', 'move2', 'move3', 'move4'];
  const FIXED_LABEL = { pause: 'Pause', debug: 'Debug view', prevRoom: 'Room skip', nextRoom: 'Room skip' };
  // the ones this player can use: some are an admin's only (for others they clash with nothing)
  const usable = () => (G.Cloud && G.Cloud.has('admin') ? ACTIONS : PLAIN);
  const PLAIN = ACTIONS.filter(a => !ADMIN.includes(a));
  let binds = null;
  let used = null;   // the keys you used last (see noteKey): { move: slot, jump: code, dash: code, ... }

  function defaults() { return JSON.parse(JSON.stringify(CFG.DEFAULT_BINDS)); }
  // saved or imported bindings -> clean ones; actions missing from b keep base's keys (default: the defaults)
  function sanitize(b, base) {
    const out = base ? JSON.parse(JSON.stringify(base)) : defaults();
    if (b && typeof b === 'object') {
      for (const a of ACTIONS) {
        if (Array.isArray(b[a])) {
          out[a] = b[a].filter(c => typeof c === 'string' && c.length > 0 && c.length < 30).slice(0, CFG.BIND_SLOTS);
        }
      }
    }
    return out;
  }
  function load() { binds = sanitize(G.Store.get('binds', null)); G.Input.setBinds(binds); return binds; }
  function save() { G.Store.set('binds', binds); G.Input.setBinds(binds); }
  G.Store.holds(() => { if (binds) load(); });
  function get() { if (!binds) load(); return binds; }
  function set(action, slot, code) {
    const b = get();
    const list = b[action].slice();
    if (code == null) list.splice(slot, 1);
    else if (slot < list.length) list[slot] = code;
    else list.push(code);
    // the same key twice in one action is pointless
    b[action] = list.filter((c, i) => list.indexOf(c) === i).slice(0, CFG.BIND_SLOTS);
    save();
  }
  // all of them, or only these actions
  function reset(only) {
    if (only) { for (const a of only) get()[a] = defaults()[a]; save(); return; }
    binds = defaults(); save(); used = {}; G.Store.set('keysused', used);   // (and the keys you used)
  }
  function replace(b) { binds = sanitize(b, get()); save(); }   // a settings file was imported

  // Where else is this code used? Returns labels of the other actions / fixed keys.
  function usesOf(code, exceptAction) {
    const out = [];
    const mine = expandOne(code);
    const same = (c) => expandOne(c).some(x => mine.includes(x));
    for (const a of usable()) if (a !== exceptAction && get()[a].some(same)) out.push(LABEL[a]);
    for (const a in CFG.FIXED_KEYS) if (CFG.FIXED_KEYS[a].some(same) && !out.includes(FIXED_LABEL[a])) out.push(FIXED_LABEL[a]);
    return out;
  }
  const expandOne = (c) => G.Input.expand([c]);
  // All conflicts: [{ code, actions: [labels] }], plus actions left without any key.
  function conflicts() {
    const seen = new Map();
    const b = get(), mine = usable();
    for (const a of mine) {
      for (const c of b[a]) {
        for (const x of expandOne(c)) {
          if (!seen.has(x)) seen.set(x, { code: c, actions: [] });
          const e = seen.get(x);
          if (!e.actions.includes(LABEL[a])) e.actions.push(LABEL[a]);
        }
      }
    }
    for (const a in CFG.FIXED_KEYS) {
      for (const x of CFG.FIXED_KEYS[a]) {
        if (seen.has(x)) { const e = seen.get(x); if (!e.actions.includes(FIXED_LABEL[a])) e.actions.push(FIXED_LABEL[a]); }
      }
    }
    const list = [];
    const done = new Set();
    for (const e of seen.values()) {
      if (e.actions.length > 1 && !done.has(e.code)) { done.add(e.code); list.push(e); }
    }
    const unbound = mine.filter(a => b[a].length === 0).map(a => LABEL[a]);
    return { list, unbound };
  }
  // First key of an action, for hints ("C jump").
  function first(action) { const c = get()[action][0]; return c ? G.Input.keyName(c) : '?'; }

  // The keys you actually play with, for the bar at the bottom of a level: for each action, the key
  // you pressed for it last (G.Play notes every key press in a level). The four move keys go by
  // the slot of the left/right key you used last, so WASD players see WASD before ever pressing W.
  // Kept in the browser, so the next visit starts with them.
  const MOVES = ['up', 'left', 'down', 'right'];
  function usedKeys() {
    if (!used) {
      const raw = G.Store.get('keysused', {});
      used = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.assign({}, raw) : {};
    }
    return used;
  }
  function noteKey(code) {
    const b = get(), u = usedKeys();
    let changed = false;
    for (const a of usable()) {
      const i = b[a].findIndex(c => expandOne(c).includes(code));
      if (i < 0) continue;
      if (a === 'left' || a === 'right') { if (u.move !== i) { u.move = i; changed = true; } }
      else if (!MOVES.includes(a) && u[a] !== b[a][i]) { u[a] = b[a][i]; changed = true; }
    }
    if (changed) G.Store.set('keysused', u);
  }
  // the key to show for an action ('' if it has none): the one you use, while it's still bound to it
  function usedCode(action) {
    const list = get()[action], u = usedKeys();
    if (MOVES.includes(action)) return list[Number.isInteger(u.move) ? u.move : 0] || list[0] || '';
    return (list.includes(u[action]) ? u[action] : list[0]) || '';
  }
  function shown(action) { const c = usedCode(action); return c ? G.Input.keyName(c) : ''; }
  // the move keys as one word: 'arrows', or the four in the order up left down right ('WASD')
  function moveKeys() {
    const codes = MOVES.map(usedCode);
    if (codes.join() === 'ArrowUp,ArrowLeft,ArrowDown,ArrowRight') return 'arrows';
    if (codes.some(c => !c)) return '';
    return codes.map(G.Input.keyName).join(codes.every(c => G.Input.keyName(c).length === 1) ? '' : '/');
  }

  return { ACTIONS, PLAIN, ADMIN, LABEL, usable, load, save, get, set, reset, replace, usesOf, conflicts, first, defaults, sanitize, noteKey, shown, moveKeys };
})();
