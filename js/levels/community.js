'use strict';
// Community levels: levels made by players, shipped with the game (level select > Community).
// To add one: open it in the level editor, press C (copy as JS) and paste it at the end of this
// file, then fill in the two fields the editor can't know:
//   id       short and fixed (a-z, 0-9, -), never changed once released: best times are kept under it
//   author   the name to show next to it ('' for none)
// The rest is the usual format (see js/levels/main.js): name, rooms: [{ name, hint, bottomExit, map }].
// Example:
//   G.COMMUNITY_LEVELS.push({ id: 'spiral', name: 'Spiral', author: 'Ana', rooms: [ ... ] });
G.COMMUNITY_LEVELS = [];
