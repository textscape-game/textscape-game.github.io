'use strict';
// All tuning lives here. Units: one character cell = CELL x CELL physics units
// (cells are square for physics, drawn ASPECT times taller than wide on screen).
window.G = window.G || {};

G.CFG = {
  TITLE: 'TEXTSCAPE',
  STORE_PREFIX: 'textscape.',
  OLD_STORE_PREFIX: 'glyphdash.',   // the game's old name: saves under it are copied over once

  // Online servers for multiplayer (server.py), used only by the game on its website (OFFICIAL_SITES).
  // With more than one, players pick one on the Multiplayer screen (the Server row); the first is the
  // default. A game is on one server: players meet only there (Join with a code looks on all of them,
  // and invite links say which). id: short and fixed (saved choices and invite links use it);
  // name: what the Server row shows (20 characters at most).
  // Every server here must run server.py with the same ORIGINS as render.yaml (server-setup.md).
  // A page served by server.py itself (e.g. http://localhost:7878) uses that server instead.
  // Empty list: no online server, games go peer-to-peer.
  // A ?server=... in the address of a local page overrides this (handy for testing).
  NET_SERVERS: [
    { id: 'si', name: 'Europe (SI)', url: 'https://textscape.orangenet.cc' },   // a friend's server (1.9)
    { id: 'render', name: 'Render (US)', url: 'https://textscape.onrender.com' },
  ],
  // The game's website. Only pages from it play with everyone: they use NET_SERVERS and the public
  // peer-to-peer games. Any other copy (opened from a file, from localhost, or a fork put online
  // somewhere else) plays only with other such copies, so an edited copy can't join the real games.
  // The online server checks it too: ORIGINS in render.yaml must name the same sites.
  // The first is the address since version 1.8; the second is the old one, kept for players who
  // still have a tab open there (it now only forwards here, bringing their saves along).
  OFFICIAL_SITES: ['https://textscape-game.github.io', 'https://mladiburneraccount.github.io'],
  // The server that keeps cloud saves and logs players in with Discord (js/cloud.js, cloud.py): one of
  // NET_SERVERS, started with --cloud. Only the website uses it. Empty: all of it is off and hidden (no
  // login, no cloud saves, no special looks, no admin panel).
  CLOUD: 'https://textscape.orangenet.cc',
  // Its public key: browsers check testers' and admins' signed papers with it (js/passes.js), online
  // servers an admin's orders (server.py reads it here). From https://...orangenet.cc/cloud/status. Empty:
  // no special looks for others to see and no admin powers.
  CLOUD_KEY: 'oh9IWyd2yAueehrzofx5aQRpephReUuurSgXTGttA32ASt8jHKnnGwDK32eKuTInZipJ5-5b3gxD_q61vLBF9RqiFqW2Y0NR6uNA9AxQKDLZTU8gKRPSEzhBxH84fg2FXMHpJE9Jnz5GIZ_LYUJaCVL4lXVGxMSq8oi8dcwcEKqADT7jyHvX4QbzRILAMWcb8iTpDa66R7nDG3OQKpsBdjcIKavA_XzNfz2wBZUQWH_zfD6g12dnhRji3hSe_JwuFuXfPTY6YL3DRYXfGwSc3FDchWfMTEJ4lS3LZ3M6vj2wTYMi_97qa9SFfmZ8ieig-N9PfNUoPSjeA1ca8Q3F3Q',
  // Where moved saves may come from (#move=..., see G.Move in storage.js).
  OLD_SITE: 'https://mladiburneraccount.github.io',

  // Where Title > Feedback leads. An empty one isn't offered. (The Discord invite must never expire.)
  LINKS: {
    discord: 'https://discord.gg/vYZuenbZzv',
    github: 'https://github.com/textscape-game/textscape-game.github.io/issues',
  },

  // Peer-to-peer games (js/p2p.js): picked on the Multiplayer screen's Host row, and the only
  // kind of game when there is no online server.
  // A free public matchmaker (PeerJS's, no account) introduces the players; the game then goes
  // straight between their browsers. The STUN servers help them find a way through home routers.
  // There is no relay (TURN) server, so on very strict networks peer-to-peer may not connect.
  // A ?signal=... in the page address overrides the matchmaker (testing).
  P2P_SIGNAL: 'wss://0.peerjs.com/peerjs?key=peerjs',
  P2P_ICE: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }],

  CELL: 8,
  ASPECT: 1.75,          // on-screen cell height / width (monospace character shape)
  VIEW_COLS: 56,         // visible play area, in cells
  VIEW_ROWS: 22,
  SCREEN_ROWS: 24,       // row 0 = HUD, rows 1..22 = play area, row 23 = hints
  VIEW_TOP: 1,

  DT: 1 / 60,            // fixed simulation step
  MAX_STEPS: 5,          // max catch-up steps per frame

  FONT: 'Consolas, "Cascadia Mono", Menlo, "DejaVu Sans Mono", "Liberation Mono", "Courier New", monospace',

  // Player physics (units per second, seconds)
  P: {
    W: 6, H: 7,                       // hitbox, a bit smaller than one cell
    // Running is near-instant: full speed in 2 frames, turning around in 3.
    // Speed above MAX_RUN (from dashes, super jumps) still bleeds off slowly (RUN_REDUCE).
    MAX_RUN: 90, RUN_ACCEL: 2700, TURN_MULT: 2, RUN_REDUCE: 400, AIR_MULT: 0.8,
    GRAVITY: 900, HALF_GRAV_THRESHOLD: 40,
    MAX_FALL: 160, FAST_MAX_FALL: 240, FAST_FALL_ACCEL: 300,
    JUMP_SPEED: 125, JUMP_H_BOOST: 40, VAR_JUMP_TIME: 0.14,
    COYOTE_TIME: 0.1, JUMP_BUFFER: 0.1, DASH_BUFFER: 0.08,
    WALL_SLIDE_START: 20, WALL_SLIDE_TIME: 1.2,
    WALL_JUMP_CHECK: 3, WALL_JUMP_H: 130, WALL_JUMP_FORCE_TIME: 0.16,
    // for a moment after a wall jump, braking and steering back to that wall are slow
    // (so holding toward one wall and mashing jump does not climb it)
    WALL_TURN_TIME: 0.3, WALL_TURN_ACCEL: 650,
    // Grabbing a wall holds you in place (no climbing up); down slides, jump hops up (costs stamina).
    CLIMB_CHECK: 2, CLIMB_DOWN_SPEED: 80, CLIMB_ACCEL: 900, CLIMB_GRAB_Y_MULT: 0.2,
    STAMINA_MAX: 110, CLIMB_STILL_COST: 10, CLIMB_JUMP_COST: 27.5, STAMINA_LOW: 20,
    CLIMB_JUMP_BOOST_TIME: 0.2,
    CLIMB_HOP_X: 100, CLIMB_HOP_Y: 120, CLIMB_HOP_FORCE_TIME: 0.2,
    DASH_SPEED: 240, DASH_TIME: 0.15, END_DASH_SPEED: 160, END_DASH_UP_MULT: 0.75,
    // (no freeze at the start of a dash since 2026-12-12: just the shake, so the timer is the same with shake on or off)
    DASH_COOLDOWN: 0.2, DASH_REFILL_COOLDOWN: 0.1,
    SLIDE_MULT: 1.2,
    SUPER_JUMP_H: 260, HYPER_X_MULT: 1.25, HYPER_Y_MULT: 0.5,
    SUPER_WALL_JUMP_H: 170, SUPER_WALL_JUMP_SPEED: 160, SUPER_WALL_JUMP_VAR_TIME: 0.25,
    CORNER_CORRECT: 4, DASH_CORNER_CORRECT: 4,
    SPRING_SPEED: 185, SPRING_VAR_TIME: 0.2,
    // side springs: thrown sideways and a bit up; steering is locked that way for SIDE_SPRING_LOCK s
    SIDE_SPRING_H: 220, SIDE_SPRING_V: 110, SIDE_SPRING_LOCK: 0.18, SIDE_SPRING_VAR_TIME: 0.1,
    DEATH_TIME: 0.55,
    // A death square's (X) hitbox is this much smaller than its cell on every side, so grazing its
    // edge is forgiven (spikes likewise only hurt in their half of the cell).
    DEATH_SQUARE_INSET: 2,
    // Look only, no effect on physics: the @ slants toward where it's moving, like italic text
    // (the feet stay put, the top shifts). LEAN_MAX is the slant at full run speed (top moves
    // 0.16 of the glyph's height); LEAN_RATE is how quickly it follows (higher = snappier).
    LEAN_MAX: 0.16, LEAN_RATE: 22,
  },

  OBJ: {
    CRYSTAL_RESPAWN: 2.5,
    CRUMBLE_SHAKE: 0.45,
    CRUMBLE_GONE: 2.0,     // seconds until a broken crumble block is solid again
    CRUMBLE_REFORM: 0.7,   // the last part of that: its pieces fly back together (look only)
    COLLECT_SECURE: 0.12,
    MOVER_SPEED: 60,       // moving platforms, units a second
    MOVER_WAIT: 0.25,      // their stop at each end of the track
    LIFT_TIME: 0.1,        // a jump this soon after riding one still gets its speed
    SWITCH_FLASH: 0.12,    // switch blocks light up this long when they swap (look only)
    // The text blocks (portals O, wind u { }, cursor blocks c C):
    PORTAL_SLIDE: 6,       // a wall where you come out of a portal: up to this many units beside it
    WIND_FORCE: 5,         // wind has a force from 1 to 9; the speeds here are those of this one, the others in proportion
    WIND_UP: 80,           // rising in wind, units a second (8 = one cell; you run at 90)
    WIND_LIFT: 500,        // how quickly it gets you to that speed (units/s per second)...
    WIND_CATCH: 1200,      // ...and how quickly it stops a fall into it (more than WIND_LIFT, so you settle on top)
    WIND_HOVER: 3,         // it reaches this far above its top cell: you float there
    WIND_SIDE: 55,         // wind to a side carries you this fast, running and all
    CURSOR_TIME: 1.3,      // cursor blocks: solid this long, then open this long
    CURSOR_WARN: 0.35,     // the last part of each: they flicker (look only)
  },

  // The dash / grab-jump counter in its 'above you' spot: how long it shows after a dash or a grab
  // jump (seconds), the last part of that fading out.
  COUNTER_SHOW: 1.0, COUNTER_FADE: 0.3,

  COLORS: {
    bg: '#0b0d12',
    bgDot: '#3a4458',
    wall: '#8d97ab',
    wallInner: '#3a4252',
    spike: '#ff4d5e',
    platform: '#c48a52',
    crumble: '#e8893a',
    crumbleShake: '#ffc080',
    crumbleGone: '#4a3524',
    spring: '#ffd84d',
    collectible: '#ffcc33',
    collectibleGhost: '#7a6a35',
    exit: '#63d3c8',
    checkpoint: '#7dffb0',     // a checkpoint flag once touched (and in the editor)
    checkpointOff: '#5b7480',  // ...before
    door: '#ffcc33',           // the sealed door of level 20
    key: '#ff8fc2',            // keys and the doors they open: group 1...
    keys: ['#5a9bff', '#5fd97a', '#ff9d4d', '#a77bff', '#ffe14d', '#3fae9a', '#b07f4a', '#f4f6fb'],   // ...and groups 2 to 9 (G.keyColor)
    mover: '#35b89a',          // moving platforms
    moverTrack: '#2a6b5d',     // ...and the dotted line they run on
    switchA: '#4f9cff',        // switch blocks
    switchB: '#b6e655',
    // each pair of portals its own (G.portalColor; after the last one they are made up)
    portals: ['#f27bff', '#7fb2ff', '#ffab6b', '#5fd97a', '#ffe98a', '#9a6bff', '#b9e02f', '#ffc4e1', '#4f74ff', '#a9743c', '#f4f6fb', '#3fae9a'],
    wind: '#a9c4dc',
    cursor: '#f1f4fb',         // cursor blocks
    signText: '#b9c4da',       // text written in a room (level 10's explanations)
    player: '#5ff1ff',
    playerNoDash: '#8a6cc9',
    playerTwoDash: '#ff7bd5',
    playerTired: '#ff4d5e',
    dust: '#7a8296',
    text: '#d7dce6',
    textDim: '#6b7385',
    warn: '#ffcc33',
    error: '#ff4d5e',
    good: '#5cf08a',
    box: '#5a6478',
    gold: '#ffcc33', silver: '#c3ccda', bronze: '#c98a55',   // medals
    editorDot: '#1c212c',
    editorHover: 'rgba(255,255,255,0.08)',
    editorOutside: '#06070a',   // around the room when the editor is zoomed out
    editorEdge: '#2c3342',      // the room's outline in the editor
    // The accents follow the character's two colors (Options: Primary / Secondary color), so these
    // are worked out from the settings each time they're read (G.theme, below).
    get accent() { return G.theme().accent; },          // the primary color: menus, boxes, titles
    get accent2() { return G.theme().accent2; },        // the secondary color: titles blend into it
    get wipe() { return G.theme().wipe; },              // the death wipe's characters
    get paletteSel() { return G.theme().paletteSel; },  // behind the editor's chosen brush
    get crystal() { return G.theme().accent2; },        // dash crystals: the secondary color
    get crystalOff() { return G.theme().crystalOff; },  // ...a dark one while it grows back
  },

  // Default key bindings (KeyboardEvent.code values), changeable in Options > Controls.
  // 'Shift', 'Ctrl' and 'Alt' match the key on either side of the keyboard.
  DEFAULT_BINDS: {
    left: ['ArrowLeft', 'KeyA'],
    right: ['ArrowRight', 'KeyD'],
    up: ['ArrowUp', 'KeyW'],
    down: ['ArrowDown', 'KeyS'],
    jump: ['KeyC', 'Space', 'KeyJ'],
    dash: ['KeyX', 'KeyK'],
    grab: ['KeyZ', 'KeyL', 'Shift'],
    retry: ['KeyR'],
    chat: ['KeyT', 'Enter'],   // only does something while in an online game
    // Only for admins (js/admin.js), on a page of their own; nobody else sees them:
    admin: ['KeyP'],           // the admin panel
    hammer: ['KeyH'], hammerdo: ['KeyB'], who: ['KeyG'],
    move1: ['Digit7'], move2: ['Digit8'], move3: ['Digit9'], move4: ['Digit0'],
  },
  BIND_SLOTS: 3,
  // Keys that cannot be rebound.
  FIXED_KEYS: {
    pause: ['Escape'],
    debug: ['F1'],
    prevRoom: ['BracketLeft'],
    nextRoom: ['BracketRight'],
  },
  // Menus always accept these, plus the matching bound keys (confirm also takes the jump keys).
  MENU_KEYS: {
    mUp: ['ArrowUp'], mDown: ['ArrowDown'], mLeft: ['ArrowLeft'], mRight: ['ArrowRight'],
    confirm: ['Enter', 'NumpadEnter'],
    back: ['Escape', 'Backspace'],
  },
};

G.DEFAULT_SETTINGS = {
  showTimer: true,
  showHints: true,    // a room's hint lines when you enter it
  showBar: true,      // the bottom line in a level: the keys you play with
  showExits: true,    // faint arrows at the room's exits
  screenShake: true,  // the screen shakes on dashes, deaths and springs
  counter: true,      // dashes and grab jumps left (Options > Display > Dash/grab counter)
  counterAt: 'tl',    // where: a corner of the play area (G.COUNTER_SPOTS) or 'above' you, for a moment
  othersAlpha: 0.8,   // Options > Display > Other players: how solid other players look online, 0.1 .. 1
  font: 'plain',      // 'plain' (the system's monospace font) or 'block' (js/font.js: pixel letters with a 3D edge)
  jumpGrab: false,    // Options > Hold jump to grab: in the air, holding jump holds grab too (not an assist)
  look: 'none',       // Cosmetics > On your @: a G.COSMETICS id (slot 'look'); locked or unknown ones show as none
  deathFx: 'classic', // Cosmetics > Death effect: a G.COSMETICS id (slot 'death')
  trailFx: 'echo',    // ...and the dash trail, respawn effect and jump/landing dust (slots 'trail',
  spawnFx: 'plain',   // 'spawn', 'dust')
  dustFx: 'puff',
  ghost: 'best',      // Options > Ghost: a G.GHOSTS value (js/ghost.js)
  roomTimes: 'best',  // Options > Room times: a G.ROOM_TIMES value (js/splits.js)
  speed: 1,           // game speed assist: 0.5 .. 1
  infStamina: false,
  airDashes: 1,       // 1, 2, or 0 = infinite
  invincible: false,
  // Options > Primary color / Secondary color (the keys keep their old names: saves, the saves
  // file and the multiplayer messages use them). Both also color the menus (G.theme).
  color: G.CFG.COLORS.player,           // primary: the @ (also how other players see you online)
  dashColor: G.CFG.COLORS.playerNoDash, // secondary: the @ once its dash is used up
};
G.FONTS = ['plain', 'block'];   // Options > Font
G.GHOSTS = { best: 'on', off: 'off' };   // Options > Ghost, and the names there
G.ROOM_TIMES = { off: 'off', best: 'best run', gold: 'gold' };   // Options > Room times: what the +/- compares with
// Options > Counter position: where the dash / grab-jump counter shows, and its name there
G.COUNTER_SPOTS = { tl: 'top left', tr: 'top right', bl: 'bottom left', br: 'bottom right', above: 'above you' };

G.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
G.approach = (v, t, d) => (v < t ? Math.min(v + d, t) : Math.max(v - d, t));
G.lerp = (a, b, t) => a + (b - a) * t;
// a tired @ (low stamina) flashes red: true in the red half of each 0.2 s (t: the player's clock)
G.tiredFlash = (t) => Math.floor(t * 10) % 2 === 0;
// the color of the portals linked by number n (0: not linked). After the ones in the list: made up, never the
// red of danger
G.portalColor = (n) => {
  const K = G.CFG.COLORS, list = K.portals;
  if (!(n > 0)) return K.textDim;
  let c = list[n - 1];
  if (!c) {
    const hue = 25 + (n * 137.508) % 310, l = n % 2 ? 0.78 : 0.66, a = 0.75 * Math.min(l, 1 - l);
    const part = (k) => { const q = (k + hue / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(q - 3, 9 - q, 1)))).toString(16).padStart(2, '0'); };
    c = '#' + part(0) + part(8) + part(4);
  }
  return G.notYours(c);
};
// the color of the keys and key doors of group n (1 to 9; 0: 1)
G.keyColor = (n) => (n > 1 ? G.notYours(G.CFG.COLORS.keys[n - 2]) : G.CFG.COLORS.key);
// a color that is almost your own gets darker (or lighter, if it's dark): you stand out
G.notYours = (c) => {
  const K = G.CFG.COLORS, me = K.accent, off = (i) => parseInt(c.slice(i, i + 2), 16) - parseInt(me.slice(i, i + 2), 16);
  if (Math.hypot(off(1), off(3), off(5)) > 55) return c;
  return G.mixColor(c, G.luminance(c) > 0.2 ? K.bg : '#ffffff', 0.4);
};
G.hash2 = (x, y) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
// the same row of "random" numbers (0..1) for the same seed (a number or a text): r = G.rng('2026-12-23'); r()
G.rng = (seed) => {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {   // (mulberry32)
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
// the player's own date as '2026-12-23'; back: that many days earlier. (G.now: tests put another clock in)
G.now = () => new Date();
G.today = (back) => {
  const d = G.now();
  d.setHours(12, 0, 0, 0);          // (noon: a clock change can't skip a day)
  d.setDate(d.getDate() - (back || 0));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
G.fmtTime = (s) => {
  if (s == null || !isFinite(s)) return '--:--.--';
  const m = Math.floor(s / 60), sec = Math.floor(s % 60), cs = Math.floor((s * 100) % 100);
  return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
};
// Text typed by people (chat, names) is shown with the game's ASCII font: turn accented
// letters into plain ones (c with caron -> c) and drop anything else outside ASCII.
G.toAscii = (function () {
  const MARKS = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');
  // letters that do not split into base letter + accent (by code point: d-stroke, sharp s, ae, o-slash, l-stroke)
  const EXTRA = { 0x111: 'd', 0x110: 'D', 0xdf: 'ss', 0xe6: 'ae', 0xc6: 'AE', 0xf8: 'o', 0xd8: 'O', 0x142: 'l', 0x141: 'L' };
  return (s) => String(s == null ? '' : s)
    .replace(/\s/g, ' ')
    .normalize('NFD').replace(MARKS, '')
    .replace(/[^\x20-\x7e]/g, (c) => EXTRA[c.charCodeAt(0)] || '');
})();
// '#5FF', '5ff1ff', ' #5ff1ff ' -> '#5ff1ff'; anything else -> null
G.hexColor = (s) => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(s == null ? '' : s).trim());
  if (!m) return null;
  const h = m[1].toLowerCase();
  return '#' + (h.length === 3 ? h.replace(/./g, '$&$&') : h);
};

// ---------- the theme: the menus' colors, from the character's two colors ----------
(function () {
  // colors here are '#rrggbb'
  const rgb = (c) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  // a to b: t = 0 is a, 1 is b
  G.mixColor = (a, b, t) => {
    const x = rgb(a), y = rgb(b);
    return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
  };
  // how bright a color looks, 0..1 (relative luminance, as in the WCAG contrast rules)
  G.luminance = (c) => {
    const [r, g, b] = rgb(c).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // The color with just enough white mixed in to be readable as text on the background (contrast
  // 4.5 : 1, the usual rule for text). Most colors come back unchanged; very dark ones (navy,
  // black) get lighter, so a dark character color can't make the menus unreadable.
  G.readableColor = (c) => {
    const back = G.luminance(G.CFG.COLORS.bg) + 0.05, ok = (l) => (l + 0.05) / back >= 4.5;
    if (ok(G.luminance(c))) return c;
    let lo = 0, hi = 1;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (ok(G.luminance(G.mixColor(c, '#ffffff', mid)))) hi = mid; else lo = mid;
    }
    return G.mixColor(c, '#ffffff', hi);
  };
  // the background color, see-through: bgA(0.8) -> 'rgba(11,13,18,0.80)'
  G.bgA = (a) => 'rgba(' + rgb(G.CFG.COLORS.bg).join(',') + ',' + a.toFixed(2) + ')';

  // G.theme(): {accent, accent2, wipe, paletteSel, crystalOff}, worked out again only when the
  // colors change (the same object until then)
  let key = null, out = null;
  G.theme = function () {
    const S = G.Settings || G.DEFAULT_SETTINGS;
    if (S.color + ' ' + S.dashColor === key) return out;
    key = S.color + ' ' + S.dashColor;
    const K = G.CFG.COLORS;
    const a = G.readableColor(G.hexColor(S.color) || K.player);
    const b = G.readableColor(G.hexColor(S.dashColor) || K.playerNoDash);
    out = {
      accent: a,
      accent2: b,
      // five steps from the primary to the secondary color, each one dark (mostly background)
      wipe: [0.22, 0.3, 0.26, 0.32, 0.22].map((k, i) => G.mixColor(K.bg, G.mixColor(a, b, i / 4), k)),
      paletteSel: G.mixColor(K.bg, a, 0.23),
      crystalOff: G.mixColor(K.bg, b, 0.4),
    };
    return out;
  };
})();
G.assistActive = () => {
  const s = G.Settings || G.DEFAULT_SETTINGS;
  return s.speed < 1 || s.infStamina || s.airDashes !== 1 || s.invincible;
};
// A testing option from the page address (?server=, ?signal=), honored only on a page opened from
// a file or from this computer. On the public site a crafted link can't point the game elsewhere.
G.devLocal = (loc) => {
  loc = loc || location;
  return loc.protocol === 'file:' || /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(loc.hostname || '');
};
// Is this page the game's website (CFG.OFFICIAL_SITES)? Everything else is a "local copy" for
// multiplayer: it never connects to the website's games. (A file page's origin is "null".)
G.officialSite = (loc) => G.CFG.OFFICIAL_SITES.includes(String((loc || location).origin || ''));
G.devParam = (name, loc) => {
  loc = loc || location;
  if (!G.devLocal(loc)) return '';
  try { return new URLSearchParams(loc.search || '').get(name) || ''; } catch (e) { return ''; }
};
