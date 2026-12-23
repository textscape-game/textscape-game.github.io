'use strict';
// The daily challenge: two short runs a day (daily: rooms of levels 1-10, hard: 11-20), worked out
// from the player's own date alone, so they are the same for everyone, with a twist that changes the
// look or the rules, never the rooms. The last 7 days stay open. Nothing punishes a missed day.
G.Daily = (function () {
  const CFG = G.CFG, K = CFG.COLORS, COLS = CFG.VIEW_COLS;
  const KINDS = ['daily', 'hard'];
  const NAMES = { daily: 'Daily', hard: 'Daily hard' };
  const FROM = { daily: 'levels 1-10', hard: 'levels 11-20' };
  const MEDALS = ['bronze', 'silver', 'gold'];
  const ROOMS = 3, OPEN = 7;        // rooms in a run; days a challenge can be played (its own is the first)
  const LIVES = 3;
  const GOLD = 1.35, SILVER = 2;    // medal times: this many times the test player's time
  const FIRST = '2026-01-01', MAX_DAYS = 2000;
  const SITE = 'https://textscape-game.github.io/';

  // slow: how much more time the medals give
  const TWISTS = {
    mirror: { name: 'mirrored', text: 'mirrored: the rooms are turned left to right', slow: 1 },
    dark: { name: 'lights out', text: 'lights out: you only see a circle around you', slow: 1.25 },
    flash: { name: 'flashbulb', text: 'flashbulb: it is dark, a dash lights up the room', slow: 1.25 },
    flip: { name: 'upside down', text: 'upside down: the picture is turned, the keys are not', slow: 1.15 },
    ink: { name: 'ink', text: 'ink: everything is in one color', slow: 1.05 },
    lives: { name: 'three lives', text: 'three lives: the third death ends the run', slow: 1 },
  };
  const IDS = Object.keys(TWISTS);
  // Pairs that never come together: they couldn't be read, or (few lives in the dark) would be unfair.
  const NOT_WITH = { dark: ['flash', 'ink', 'lives'], flash: ['dark', 'ink', 'lives'] };
  const fits = (a, b) => a !== b && !(NOT_WITH[a] || []).includes(b) && !(NOT_WITH[b] || []).includes(a);

  // ---------- dates ('2026-12-23'), counted as whole days ----------
  const DAY = 864e5;
  const num = (date) => Math.round(Date.parse(date + 'T00:00:00Z') / DAY);
  const dateOf = (n) => new Date(n * DAY).toISOString().slice(0, 10);
  function valid(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) return false;
    const n = num(date);
    return isFinite(n) && dateOf(n) === date && date >= FIRST;   // (no February 30th)
  }
  const weekday = (n) => (((n + 4) % 7) + 7) % 7;   // 0 = Sunday

  // ---------- which rooms, which twist ----------
  function shuffle(list, r) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  // the rooms a kind picks from: { lv: index of the level, room: index in it }
  function pool(kind) {
    const out = [], from = kind === 'hard' ? 10 : 0;
    G.TEST_LEVELS.slice(from, from + 10).forEach((l, i) => {
      const lv = from + i;
      if (lv === 9) return;                          // (level 10 explains things with demos and signs)
      l.rooms.forEach((def, room) => { if (!(lv === 19 && room === 2) && !def.secret) out.push({ lv, room }); });   // (20-3: the sealed door)
    });
    return out;
  }
  // One round: every room at most once, dealt out in threes from different levels, a day each.
  function deal(kind, round) {
    const all = pool(kind), days = Math.floor(all.length / ROOMS), r = G.rng('daily rooms ' + kind + ' ' + round);
    for (let go = 0; ; go++) {
      const left = shuffle(all, r), out = [];
      while (out.length < days) {
        const three = [];
        while (three.length < ROOMS) {
          const i = left.findIndex(q => go > 200 || !three.some(o => o.lv === q.lv));
          if (i < 0) break;
          three.push(left.splice(i, 1)[0]);
        }
        if (three.length < ROOMS) break;             // (only rooms of the same level left: deal again)
        out.push(three.sort((a, b) => a.lv - b.lv));
      }
      if (out.length === days) return out;
    }
  }
  const same = (a, b) => a.some(q => b.some(o => o.lv === q.lv && o.room === q.room));
  function roomsOf(n, kind) {
    const days = Math.floor(pool(kind).length / ROOMS), round = Math.floor(n / days);
    const list = deal(kind, round), last = deal(kind, round - 1)[days - 1];
    // Where two rounds meet: a first day like the day before it changes places with a later one. The last
    // day of a round never moves, so this needs the round before only as it was dealt.
    if (same(list[0], last)) {
      const i = list.findIndex((q, j) => j > 0 && j < days - 1 && !same(q, last));
      if (i > 0) [list[0], list[i]] = [list[i], list[0]];
    }
    return list[n - round * days];
  }
  // a day's main twist, before looking at its rooms: all of them in turn, never the same two days running
  function mainTwist(n) {
    const len = IDS.length, round = Math.floor(n / len);
    const order = (q) => shuffle(IDS, G.rng('daily twists ' + q));
    const list = order(round);
    if (list[0] === order(round - 1)[len - 1]) [list[0], list[1]] = [list[1], list[0]];
    return list[n - round * len];
  }
  // The day's twists, the same for both kinds: one, or two on Saturday and Sunday.
  function twistsOf(n) {
    const r = G.rng('daily twist ' + dateOf(n));
    const mirrors = KINDS.every(k => roomsOf(n, k).every(q => G.Levels.canMirror(G.TEST_LEVELS[q.lv], q.room)));
    const near = [mainTwist(n - 1), mainTwist(n + 1)];
    const others = shuffle(IDS.filter(t => mirrors || t !== 'mirror'), r).sort((a, b) => near.includes(a) - near.includes(b));
    let one = mainTwist(n);
    if (one === 'mirror' && !mirrors) one = others[0];
    const day = weekday(n);
    if (day !== 0 && day !== 6) return [one];
    return [one, others.find(t => fits(one, t))];
  }

  // The challenge of a day: { date, kind, key, twists: [ids], rooms: [{ lv, room }], level, gold, silver }
  // (gold, silver: seconds, or null while the test player's times aren't known). null: not a date.
  function make(date, kind) {
    if (!valid(date) || !KINDS.includes(kind)) return null;
    const n = num(date), twists = twistsOf(n), rooms = roomsOf(n, kind), flip = twists.includes('mirror');
    const defs = rooms.map(q => G.Level.bare(G.TEST_LEVELS[q.lv].rooms[q.room], flip));
    defs[0].hint = twists.map(t => TWISTS[t].text);
    let secs = 0;
    for (const q of rooms) {
      const s = G.Medals && G.Medals.secs ? G.Medals.secs(G.TEST_LEVELS[q.lv].id, q.room) : null;
      secs = secs != null && s > 0 ? secs + s : null;
    }
    const slow = twists.reduce((m, t) => m * TWISTS[t].slow, 1);
    return {
      date, kind, key: 'd:' + date + ':' + kind, twists, rooms, level: { name: NAMES[kind] + ' ' + date, rooms: defs },
      gold: secs ? secs * GOLD * slow : null, silver: secs ? secs * SILVER * slow : null,
    };
  }
  const medalFor = (c, time) => (c.gold && time <= c.gold ? 'gold' : c.silver && time <= c.silver ? 'silver' : 'bronze');
  const twistNames = (c) => c.twists.map(t => TWISTS[t].name).join(' + ');

  // ---------- records: { '2026-12-23': { daily: { time, deaths, medal }, hard: {...} } } ----------
  let days = null, sum = null;
  function cleanRun(q) {
    if (!q || typeof q !== 'object' || typeof q.time !== 'number' || !(q.time > 0 && q.time < 1e6)) return null;
    return {
      time: q.time, deaths: Number.isInteger(q.deaths) ? G.clamp(q.deaths, 0, 99999) : 0,
      medal: MEDALS.includes(q.medal) ? q.medal : 'bronze',
    };
  }
  // what is usable of saved or imported records, the newest MAX_DAYS days
  function clean(raw, until) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const dates = Object.keys(raw).filter(d => valid(d) && (!until || d <= until)).sort().slice(-MAX_DAYS);
    for (const d of dates) {
      const day = {};
      for (const k of KINDS) { const q = raw[d] && cleanRun(raw[d][k]); if (q) day[k] = q; }
      if (Object.keys(day).length) out[d] = day;
    }
    return out;
  }
  const all = () => days || (days = clean(G.Store.get('daily', {})));
  function keep() { days = clean(days); sum = null; G.Store.set('daily', days); }
  const bestOf = (date, kind) => (all()[date] && all()[date][kind]) || null;
  // the faster run stays, with the better medal of the two; true if anything changed
  function put(date, kind, run) {
    const old = bestOf(date, kind);
    const medal = old && MEDALS.indexOf(old.medal) > MEDALS.indexOf(run.medal) ? old.medal : run.medal;
    const next = Object.assign({}, old && old.time <= run.time ? old : run, { medal });
    if (old && old.time === next.time && old.medal === medal) return false;
    const day = all()[date] || (all()[date] = {});
    day[kind] = next;
    return true;
  }
  G.SaveFile.addRecords('daily', {
    all: () => JSON.parse(JSON.stringify(all())),
    merge(raw) {
      const got = clean(raw, dateOf(num(G.today()) + 1));   // (tomorrow: a save from a place further east)
      let any = false;
      for (const d in got) for (const k in got[d]) if (put(d, k, got[d][k])) any = true;
      if (any) keep();
      return any;
    },
    reset() { days = {}; keep(); },
  });

  // days: different days finished, streak: days in a row up to today (or yesterday: today isn't over),
  // hard: days with the hard one finished, gold: gold medals
  function summary() {
    const today = G.today();
    if (sum && sum.today === today) return sum.out;
    const out = { days: 0, streak: 0, hard: 0, gold: 0 }, list = all();
    for (const d in list) {
      out.days++;
      if (list[d].hard) out.hard++;
      for (const k of KINDS) if (list[d][k] && list[d][k].medal === 'gold') out.gold++;
    }
    let n = num(today);
    if (!list[today]) n--;
    while (list[dateOf(n)]) { out.streak++; n--; }
    sum = { today, out };
    return out;
  }

  // ---------- the run ----------
  // The light: lights out is a circle around you. Flashbulb is a smaller one, and a dash (or coming
  // into a room) lights up everything: on within a moment, then slowly out again, 1.2 s in all.
  const LIGHT = { dark: { r: 13, a: 0.94 }, flash: { r: 9, a: 0.96 } };
  const FLASH = 1.2, FLASH_IN = 0.08, FLASH_FULL = 0.35;
  function start(c) {
    const has = (t) => c.twists.includes(t);
    let glow = 0, since = FLASH, dashes = 0;
    const dark = { r: 0, a: 0 }, seen = { flip: has('flip'), ink: null, dark: null };
    const mode = {
      challenge: c, noProgress: true, leaveLabel: 'Back to Daily',
      again: has('lives') ? 'Retry (uses a life)' : undefined,
      leave: () => G.Game.setScene('daily', { date: c.date, kind: c.kind }),
      room() { since = 0; },
      update(S, dt) {
        if (S.run.dashes !== dashes) { dashes = S.run.dashes; since = 0; }
        since += dt;
        glow = since < FLASH_FULL ? Math.min(1, glow + dt / FLASH_IN) : Math.max(0, glow - dt / (FLASH - FLASH_FULL));
      },
      view() {
        const light = has('dark') ? LIGHT.dark : has('flash') ? LIGHT.flash : null;
        seen.ink = has('ink') ? K.accent : null;
        if (light) { dark.r = light.r; dark.a = light.a * (has('flash') ? 1 - glow : 1); seen.dark = dark; }
        return seen;
      },
      hud(S) {
        const left = NAMES[c.kind] + '  room ' + (S.roomIndex + 1) + '/' + c.rooms.length;
        return { left: has('lives') ? left + '  ' + '<3 '.repeat(Math.max(0, LIVES - S.run.deaths)).trim() : left };
      },
      respawn(S) {
        if (!has('lives') || S.run.deaths < LIVES) return false;
        G.Play.quit(); G.Stats.flush();
        G.Game.setScene('dailydone', { c, lost: true, time: S.run.time, deaths: S.run.deaths, room: S.roomIndex + 1 });
        return true;
      },
      finish(S, res) {
        const out = { c, time: res.time, deaths: res.deaths, assisted: res.assisted, medal: null, newBest: false };
        if (!res.assisted) {   // (the day it was started for, also after midnight)
          const old = bestOf(c.date, c.kind);
          out.medal = medalFor(c, res.time);
          out.newBest = !old || res.time < old.time;
          if (put(c.date, c.kind, { time: res.time, deaths: res.deaths, medal: out.medal })) keep();
        }
        G.Stats.flush();
        G.Cosmetics.check();
        if (G.Net) G.Net.event({ k: 'finish', ln: res.name, time: res.time, deaths: res.deaths, assisted: res.assisted });
        G.Game.setScene('dailydone', out);
        return true;
      },
    };
    G.Game.setScene('play', { level: c.level, key: c.key, netKey: c.key, mode });
  }

  // ---------- the screen ----------
  const R = () => G.Render, I = () => G.Input.state;
  const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const daysAgo = (b) => (b === 0 ? 'today' : b === 1 ? 'yesterday' : b + ' days ago');
  const scene = {
    // arg: { date, kind } to choose (after a run)
    enter(arg) {
      this.today = G.today(); this.t = 0;
      const back = valid(arg.date) ? num(this.today) - num(arg.date) : 0;
      this.back = back >= 0 && back < OPEN ? back : 0;
      this.menu = new G.Menu(KINDS.map(kind => ({ label: NAMES[kind], action: () => start(this.day[kind]) })));
      this.menu.sel = arg.kind === 'hard' ? 1 : 0;
      this.show();
    },
    show() {
      const date = dateOf(num(this.today) - this.back);
      this.date = date;
      this.day = { daily: make(date, 'daily'), hard: make(date, 'hard') };
    },
    update() {
      const inp = I();
      if (inp.hit.back) { G.Game.setScene('title'); return; }
      this.t += CFG.DT;
      if (this.t > 1) { this.t = 0; if (G.today() !== this.today) this.enter({ kind: KINDS[this.menu.sel] }); }   // (midnight)
      const d = (inp.rep.mLeft ? 1 : 0) - (inp.rep.mRight ? 1 : 0);
      if (d) {
        const to = G.clamp(this.back + d, 0, OPEN - 1);
        if (to !== this.back) { this.back = to; this.show(); }
      }
      this.menu.update();
    },
    draw() {
      const r = R(), n = num(this.date), s = summary();
      r.titleCenter(1, 'DAILY CHALLENGE');
      const when = daysAgo(this.back) + ', ' + WEEK[weekday(n)] + ' ' + this.date;
      r.textCenter(3, (this.back < OPEN - 1 ? '<  ' : '   ') + when + (this.back ? '  >' : '   '), K.text);
      // the twist
      const c = this.day.daily;
      r.box(1, 5, COLS - 2, 3 + c.twists.length);
      r.caption(5, ' ' + (c.twists.length > 1 ? 'TWISTS' : 'TWIST') + ' ');
      r.textCenter(6, twistNames(c), K.accent);
      c.twists.forEach((t, i) => r.textCenter(7 + i, TWISTS[t].text.split(': ')[1], K.text));
      // the two challenges
      KINDS.forEach((kind, i) => {
        const row = 11 + i * 3, on = this.menu.sel === i, best = bestOf(this.date, kind), q = this.day[kind];
        if (on) r.text(2, row, '>', K.accent);
        r.text(4, row, NAMES[kind], on ? K.accent : K.text);
        r.text(16, row, ROOMS + ' rooms from ' + FROM[kind], K.textDim);
        r.text(16, row + 1, best ? 'best ' + G.fmtTime(best.time) : 'not finished yet', best ? K.text : K.textDim);
        if (best) r.text(31, row + 1, 'o ' + best.medal, K[best.medal]);
        const next = !best || best.medal === 'gold' ? null : best.medal === 'bronze' && q.silver ? ['silver', q.silver] : q.gold ? ['gold', q.gold] : null;
        if (next) r.text(41, row + 1, 'next ' + G.fmtTime(next[1]), K[next[0]]);
      });
      // the open days: which are finished (one mark for each challenge)
      for (let b = OPEN - 1; b >= 0; b--) {
        const m = num(this.today) - b, col = 8 + (OPEN - 1 - b) * 6, on = b === this.back;
        r.text(col, 17, WEEK[weekday(m)], on ? K.accent : K.textDim);
        KINDS.forEach((k, i) => { const q = bestOf(dateOf(m), k); r.text(col + i * 2, 18, q ? 'o' : '.', q ? K[q.medal] : K.textDim); });
      }
      r.textCenter(20, 'days played ' + s.days + '   days in a row ' + s.streak, K.text);
      if (G.assistActive()) r.textCenter(21, 'assists are on: nothing will be recorded', K.warn);
      else r.textCenter(21, 'each day stays open for ' + OPEN + ' days', K.textDim);
      r.textCenter(CFG.SCREEN_ROWS - 1, 'left/right another day   Enter start   Esc back', K.textDim);
    },
  };

  // ---------- after a run ----------
  function resultText(o) {
    const n = o.deaths, c = o.c;
    return [
      'Textscape ' + NAMES[c.kind].toLowerCase() + ' ' + c.date,
      'twist: ' + twistNames(c),
      'time ' + G.fmtTime(o.time) + (o.medal ? '  o ' + o.medal : '  (with assists)'),
      n ? 'deaths ' + 'x'.repeat(Math.min(n, 10)) + (n > 10 ? '+' + (n - 10) : '') : 'no deaths',
      SITE,
    ].join('\n');
  }
  // arg: { c, time, deaths, then finished: medal, newBest, assisted; out of lives: lost, room }
  const done = {
    enter(res) {
      this.res = res; this.t = 0; this.msg = '';
      const c = res.c, back = { label: 'Back', action: () => G.Game.setScene('daily', { date: c.date, kind: c.kind }) };
      const again = { label: res.lost ? 'Try again' : 'Play again', action: () => start(make(c.date, c.kind)) };
      this.menu = new G.Menu(res.lost ? [again, back] : [{ label: 'Copy result', action: () => this.copy() }, again, back]);
    },
    copy() {
      const text = resultText(this.res), res = this.res;
      const ask = () => { if (G.Game.scene === 'dailydone' && this.res === res) G.UI.showModal('Copy this text (Ctrl+C):', text); };
      try {
        navigator.clipboard.writeText(text).then(() => { this.msg = 'Copied. Paste it to your friends.'; }, ask);
      } catch (e) { ask(); }   // (no clipboard on this page)
    },
    update() {
      this.t += CFG.DT;
      if (this.t < 0.4) return;   // (keys still held from the run)
      if (I().hit.back) { this.menu.items[this.menu.items.length - 1].action(); return; }
      this.menu.update();
    },
    draw() {
      const r = R(), o = this.res, c = o.c, best = bestOf(c.date, c.kind);
      r.box(7, 2, COLS - 14, 19);
      r.textCenter(4, o.lost ? 'OUT OF LIVES' : NAMES[c.kind].toUpperCase() + ' COMPLETE', o.lost ? K.warn : K.good);
      r.textCenter(5, NAMES[c.kind] + ' ' + c.date, K.text);
      r.textCenter(6, twistNames(c), K.accent);
      const line = (row, a, b, color) => { r.text(12, row, a, K.textDim); r.text(22, row, b, color || K.text); };
      if (o.lost) {
        line(8, 'reached', 'room ' + o.room + '/' + c.rooms.length);
        line(9, 'time', G.fmtTime(o.time));
        r.textCenter(12, 'Nothing is lost.', K.text);
        r.textCenter(13, 'Start over as often as you like.', K.textDim);
      } else {
        line(8, 'time', G.fmtTime(o.time) + (o.newBest ? '  new best!' : ''));
        line(9, 'best', best ? G.fmtTime(best.time) : '--');
        line(10, 'deaths', String(o.deaths));
        if (o.medal) line(11, 'medal', 'o ' + o.medal, K[o.medal]);
        const next = o.medal === 'bronze' && c.silver ? ['silver', c.silver] : o.medal === 'silver' ? ['gold', c.gold] : null;
        if (next) r.text(22, 12, next[0] + ' under ' + G.fmtTime(next[1]), K.textDim);
        if (o.assisted) r.textCenter(13, 'assist used: nothing recorded', K.warn);
      }
      this.menu.draw(15, 12);
      if (this.msg) r.textCenter(19, this.msg, K.good);
    },
  };

  G.Game.register('daily', scene);
  G.Game.register('dailydone', done);
  return { make, summary, start, best: bestOf, fits, resultText, TWISTS, OPEN };
})();
