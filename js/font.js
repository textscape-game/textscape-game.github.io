'use strict';
// The "block" font (Options > Font): chunky pixel letters with a 3D side, drawn with rectangles,
// so it looks the same on every computer and needs no font file. G.Render calls draw() once per
// character and color and caches the result, like the plain font.
//
// Each letter is 5 blocks wide on a 9-row grid: rows 0-6 are capital height (row 6 is the
// baseline), rows 7-8 are for descenders (g j p q y , ;). '#' is a block; rows left out are empty.
G.BlockFont = (function () {
  const COLS = 7;         // blocks across one cell: 5 for the letter, 1 for its 3D side, 1 gap
  const DEPTH = 0.9;      // how far the side sticks out down and to the right, in blocks
  const SIDE_DARK = 0.6;  // how much darker the side is than the letter's face (0..1)
  const SHINE = 0.28;     // white along the top edge of the face (0 = none)

  const GLYPHS = {
    ' ': '',
    '!': '  #  |  #  |  #  |  #  |  #  |     |  #  ',
    '"': ' # # | # # | # # ',
    '#': ' # # | # # |#####| # # |#####| # # | # # ',
    '$': '  #  | ####|# #  | ### |  # #|#### |  #  ',
    '%': '##   |##  #|   # |  #  | #   |#  ##|   ##',
    '&': ' ##  |#  # |# #  | #   |# # #|#  # | ## #',
    "'": '  #  |  #  ',
    '(': '   # |  #  | #   | #   | #   |  #  |   # ',
    ')': ' #   |  #  |   # |   # |   # |  #  | #   ',
    '*': '     |  #  |# # #| ### |# # #|  #  ',
    '+': '     |  #  |  #  |#####|  #  |  #  ',
    ',': '     |     |     |     |     |  #  |  #  | #   ',
    '-': '     |     |     |#####',
    '.': '     |     |     |     |     |     |  #  ',
    '/': '    #|    #|   # |  #  | #   |#    |#    ',
    '0': ' ### |#   #|#  ##|# # #|##  #|#   #| ### ',
    '1': '  #  | ##  |  #  |  #  |  #  |  #  | ### ',
    '2': ' ### |#   #|    #|   # |  #  | #   |#####',
    '3': '#####|   # |  #  |   # |    #|#   #| ### ',
    '4': '   # |  ## | # # |#  # |#####|   # |   # ',
    '5': '#####|#    |#### |    #|    #|#   #| ### ',
    '6': '  ## | #   |#    |#### |#   #|#   #| ### ',
    '7': '#####|    #|   # |  #  | #   | #   | #   ',
    '8': ' ### |#   #|#   #| ### |#   #|#   #| ### ',
    '9': ' ### |#   #|#   #| ####|    #|   # | ##  ',
    ':': '     |     |  #  |     |     |  #  ',
    ';': '     |     |  #  |     |     |  #  |  #  | #   ',
    '<': '   # |  #  | #   |#    | #   |  #  |   # ',
    '=': '     |     |#####|     |#####',
    '>': ' #   |  #  |   # |    #|   # |  #  | #   ',
    '?': ' ### |#   #|    #|   # |  #  |     |  #  ',
    '@': ' ### |#   #|# ###|# # #|# ###|#    | ### ',
    'A': ' ### |#   #|#   #|#####|#   #|#   #|#   #',
    'B': '#### |#   #|#   #|#### |#   #|#   #|#### ',
    'C': ' ### |#   #|#    |#    |#    |#   #| ### ',
    'D': '###  |#  # |#   #|#   #|#   #|#  # |###  ',
    'E': '#####|#    |#    |#### |#    |#    |#####',
    'F': '#####|#    |#    |#### |#    |#    |#    ',
    'G': ' ### |#   #|#    |# ###|#   #|#   #| ####',
    'H': '#   #|#   #|#   #|#####|#   #|#   #|#   #',
    'I': ' ### |  #  |  #  |  #  |  #  |  #  | ### ',
    'J': '  ###|   # |   # |   # |   # |#  # | ##  ',
    'K': '#   #|#  # |# #  |##   |# #  |#  # |#   #',
    'L': '#    |#    |#    |#    |#    |#    |#####',
    'M': '#   #|## ##|# # #|# # #|#   #|#   #|#   #',
    'N': '#   #|#   #|##  #|# # #|#  ##|#   #|#   #',
    'O': ' ### |#   #|#   #|#   #|#   #|#   #| ### ',
    'P': '#### |#   #|#   #|#### |#    |#    |#    ',
    'Q': ' ### |#   #|#   #|#   #|# # #|#  # | ## #',
    'R': '#### |#   #|#   #|#### |# #  |#  # |#   #',
    'S': ' ####|#    |#    | ### |    #|    #|#### ',
    'T': '#####|  #  |  #  |  #  |  #  |  #  |  #  ',
    'U': '#   #|#   #|#   #|#   #|#   #|#   #| ### ',
    'V': '#   #|#   #|#   #|#   #|#   #| # # |  #  ',
    'W': '#   #|#   #|#   #|# # #|# # #|# # #| # # ',
    'X': '#   #|#   #| # # |  #  | # # |#   #|#   #',
    'Y': '#   #|#   #| # # |  #  |  #  |  #  |  #  ',
    'Z': '#####|    #|   # |  #  | #   |#    |#####',
    '[': ' ### | #   | #   | #   | #   | #   | ### ',
    '\\': '#    |#    | #   |  #  |   # |    #|    #',
    ']': ' ### |   # |   # |   # |   # |   # | ### ',
    '^': '  #  | # # |#   #',
    '_': '     |     |     |     |     |     |     |#####',
    '`': ' #   |  #  ',
    'a': '     |     | ### |    #| ####|#   #| ####',
    'b': '#    |#    |#### |#   #|#   #|#   #|#### ',
    'c': '     |     | ### |#    |#    |#   #| ### ',
    'd': '    #|    #| ####|#   #|#   #|#   #| ####',
    'e': '     |     | ### |#   #|#####|#    | ### ',
    'f': '  ## | #  #| #   |###  | #   | #   | #   ',
    'g': '     |     | ####|#   #|#   #|#   #| ####|    #| ### ',
    'h': '#    |#    |# ## |##  #|#   #|#   #|#   #',
    'i': '  #  |     | ##  |  #  |  #  |  #  | ### ',
    'j': '   # |     |  ## |   # |   # |   # |   # |#  # | ##  ',
    'k': '#    |#    |#  # |# #  |##   |# #  |#  # ',
    'l': ' ##  |  #  |  #  |  #  |  #  |  #  | ### ',
    'm': '     |     |## # |# # #|# # #|# # #|# # #',
    'n': '     |     |# ## |##  #|#   #|#   #|#   #',
    'o': '     |     | ### |#   #|#   #|#   #| ### ',
    'p': '     |     |#### |#   #|#   #|#   #|#### |#    |#    ',
    'q': '     |     | ####|#   #|#   #|#   #| ####|    #|    #',
    'r': '     |     |# ## |##  #|#    |#    |#    ',
    's': '     |     | ####|#    | ### |    #|#### ',
    't': ' #   | #   |###  | #   | #   | #  #|  ## ',
    'u': '     |     |#   #|#   #|#   #|#  ##| ## #',
    'v': '     |     |#   #|#   #|#   #| # # |  #  ',
    'w': '     |     |#   #|#   #|# # #|# # #| # # ',
    'x': '     |     |#   #| # # |  #  | # # |#   #',
    'y': '     |     |#   #|#   #|#   #|#   #| ####|    #| ### ',
    'z': '     |     |#####|   # |  #  | #   |#####',
    '{': '   ##|  #  |  #  | #   |  #  |  #  |   ##',
    '|': '  #  |  #  |  #  |  #  |  #  |  #  |  #  |  #  |  #  ',
    '}': '##   |  #  |  #  |   # |  #  |  #  |##   ',
    '~': '     |     | #   |# # #|   # ',
  };

  // character -> list of [column, row] blocks (worked out once per character)
  const parsed = {};
  function blocks(chr) {
    if (parsed[chr]) return parsed[chr];
    const out = [];
    GLYPHS[chr].split('|').forEach((line, r) => {
      for (let c = 0; c < 5; c++) if (line[c] === '#') out.push([c, r]);
    });
    parsed[chr] = out;
    return out;
  }
  const has = (chr) => Object.prototype.hasOwnProperty.call(GLYPHS, chr);

  // Paint chr in color into a w x h canvas context (one cell). Returns false for a character
  // this font doesn't have (the plain font is used for it then).
  function draw(gx, chr, color, w, h) {
    if (!has(chr)) return false;
    const list = blocks(chr);
    if (!list.length) return true;
    const bs = w / COLS;
    const left = (w - (5 + DEPTH) * bs) / 2;
    const top = h / 2 - 4 * bs;   // capitals sit just above the middle of the cell, like the plain font
    // block edges on whole pixels, so neighboring blocks join without seams
    const rect = (c, r) => {
      const x0 = Math.round(left + c * bs), y0 = Math.round(top + r * bs);
      return [x0, y0, Math.round(left + (c + 1) * bs) - x0, Math.round(top + (r + 1) * bs) - y0];
    };
    const on = new Set(list.map(([c, r]) => c + ',' + r));
    // 1. the side: the letter pushed down-right one pixel at a time, then darkened
    gx.fillStyle = color;
    const depth = Math.max(1, Math.round(DEPTH * bs));
    for (let k = 1; k <= depth; k++) {
      for (const [c, r] of list) { const q = rect(c, r); gx.fillRect(q[0] + k, q[1] + k, q[2], q[3]); }
    }
    gx.globalCompositeOperation = 'source-atop';
    gx.fillStyle = 'rgba(0,0,0,' + SIDE_DARK + ')';
    gx.fillRect(0, 0, w, h);
    gx.globalCompositeOperation = 'source-over';
    // 2. the face
    gx.fillStyle = color;
    for (const [c, r] of list) { const q = rect(c, r); gx.fillRect(q[0], q[1], q[2], q[3]); }
    // 3. a little light on the face's top edges
    if (SHINE > 0) {
      gx.fillStyle = 'rgba(255,255,255,' + SHINE + ')';
      const t = Math.max(1, Math.round(bs * 0.3));
      for (const [c, r] of list) {
        if (on.has(c + ',' + (r - 1))) continue;
        const q = rect(c, r);
        gx.fillRect(q[0], q[1], q[2], Math.min(t, q[3]));
      }
    }
    return true;
  }

  return { draw, has, GLYPHS };
})();
