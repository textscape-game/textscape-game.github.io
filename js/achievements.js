'use strict';
// Achievements, and the lifetime counts some of them look at. Cosmetics are in
// js/cosmetics-items.js, and the engine for both is js/cosmetics.js.

// ---------- time targets (seconds) ----------
// quickN: level N; marathon: all main levels' best times together. Set from the solver's sloppy
// player (it needs about 14, 12, 50, 26 and 35 s, and 8.5 minutes for all), plus a margin.
const TIMES = { quick1: 18, quick5: 16, quick10: 55, quick15: 36, quick20: 50, marathon: 660 };
const NODASH_LEVEL = 8;   // (checked with the solver: every room of it works without a dash; level 9's last room doesn't)

// ---------- achievements ----------
// { id, name, desc, check(c), count(c)?, stars?, hidden?, secret? }
//  - stars: collectibles it pays, to spend in the shop. One without stars unlocks a cosmetic instead
//    (the item in js/cosmetics-items.js names it in `unlock`). Every achievement gives one of the two.
//  - check(c): true once it's earned. What c has (see ctx() in js/cosmetics.js):
//      c.best(key)        the best time on that level in seconds, or null
//      c.under(key, secs) a best time under secs seconds
//      c.cleared(key)     finished at least once (assists or not)
//      c.keys()           every level key with progress
//      c.main             the main levels (G.TEST_LEVELS)
//      c.stat(name)       a lifetime count (G.Stats below)
//      c.flawless()       how many main levels were beaten without dying
//      c.stars()          collectibles found in the main levels; c.allStars(): how many there are
//      c.sum()            the main levels' best times together, or null while one is missing
//      c.together         another player is in your room right now
//      c.mirrored()       how many mirrored main levels have a best time
//      c.medal(key)       'gold', 'silver', 'bronze' or null, for your best time there
//      c.worn(), c.slots  how many cosmetic slots have something other than their default; how many there are
//      c.climb, c.party, c.seasons, c.medals   the modes' own summaries ({} while there is
//        none): G.Climb.summary(), G.Party..., G.Seasons..., G.Medals.counts()
//      c.games, c.patch   the same for G.Games ({ played, wins }) and G.Patch ({ best, bestDay, days, all, runs, bugs })
//      c.run              null unless something in a run caused this check (never in the editor):
//        { index (the main level, 0-19, or -1), clean (no assists, started in room 1), finished,
//          time, deaths, dashes, jumps, got, total (collectibles: this run, the level), roomDeaths,
//          still (seconds without input or movement), sinceSpawn (on a death: seconds since you
//          came back from the last one, else null) }
//    Level keys: 'b:<id>' a main level ('b:l01'; 'b:gauntlet' the secret one), 'u:<id>' a community
//    level, 'c:<id>' a level in your editor's list, 'm:<key>' a level sent to you in a multiplayer
//    game. A best time means a run without assists, started in the first room.
//  - count(c): [done, total], shown while it's locked ("3/20").
//  - secret: true: how to get it isn't told until The Gauntlet has been found ("Locked: a secret.").
//  - hidden: true: name and desc read "???" until it's earned.
// Earned achievements stay earned (textscape.unlocks), even if the progress behind them is reset.
// Ids never change once released (at most 20 characters).
G.ACHIEVEMENTS = (function () {
  const key = (c, n) => (c.main[n - 1] ? G.Levels.key(c.main[n - 1]) : '');
  const beaten = (c) => c.main.filter(l => c.best(G.Levels.key(l)) != null).length;
  const upTo = (n, total) => [Math.min(Math.floor(n), total), total];
  const time = (t) => (t >= 120 && t % 60 === 0 ? t / 60 + ' minutes' : t + ' seconds');
  const done = (c) => !!(c.run && c.run.clean && c.run.finished);   // a whole level, the real way
  const deathless = (c) => done(c) && c.run.deaths === 0;
  const full = (c) => deathless(c) && c.run.total > 0 && c.run.got >= c.run.total;
  const quick = (id, name, n, stars) => ({
    id, name, stars, desc: 'Beat level ' + n + ' in under ' + time(TIMES[id]) + '.',
    check: (c) => c.under(key(c, n), TIMES[id]),
  });
  const total = (id, name, desc, stat, goal, extra) => Object.assign({
    id, name, desc, check: (c) => c.stat(stat) >= goal, count: (c) => upTo(c.stat(stat), goal),
  }, extra);

  // a number from a mode's summary, 0 when it's missing
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
  const reach = (id, name, desc, get, goal, extra) => Object.assign({
    id, name, desc, check: (c) => num(get(c)) >= goal,
  }, goal > 1 ? { count: (c) => upTo(num(get(c)), goal) } : null, extra);
  const goldLevels = (c) => c.main.filter(l => c.medal(G.Levels.key(l)) === 'gold').length;
  const golds = (c) => num(c.medals.gold);
  // Beating a level from the Extras page, and beating it without dying. Its name is looked up when it's
  // read: that list loads later.
  const extraName = (level, called) => ((G.CHASE_LEVELS || []).find(l => l.id === level) || { name: called }).name;
  const extra = (id, name, level, called, more) => Object.assign({
    id, name, check: (c) => c.best('s:' + level) != null,
    get desc() { return 'Beat ' + extraName(level, called) + ' without assists.'; },
  }, more);
  const extraClean = (id, name, level, called) => ({
    id, name, check: (c) => deathless(c) && G.Play.state.key === 's:' + level,
    get desc() { return 'Beat ' + extraName(level, called) + ' without dying.'; },
  });
  // hidden codes there are to find
  const codes = () => num(G.Seasons && G.Seasons.CODES) || Infinity;

  return [
    { id: 'hello', name: 'Hello World', desc: 'Beat level 1 without assists.', stars: 1,
      check: (c) => c.best(key(c, 1)) != null },
    { id: 'half', name: 'Halfway', desc: 'Beat 10 main levels without assists.', stars: 2,
      check: (c) => beaten(c) >= 10, count: (c) => upTo(beaten(c), 10) },
    { id: 'graduate', name: 'Graduate', desc: 'Beat every main level without assists.',
      check: (c) => c.main.length > 0 && beaten(c) === c.main.length,
      count: (c) => [beaten(c), c.main.length] },
    { id: 'explorer', name: 'Explorer', desc: 'Beat a custom level without assists.',   // (community levels count too)
      check: (c) => c.keys().some(k => /^[cmu]:/.test(k) && c.best(k) != null) },
    { id: 'gauntlet', name: 'Champion', desc: 'Beat The Gauntlet without assists.', secret: true,
      check: (c) => c.best('b:gauntlet') != null },

    { id: 'star1', name: 'Shiny', desc: 'Find a collectible.', stars: 1,
      check: (c) => c.stars() >= 1 },
    { id: 'star20', name: 'Magpie', desc: 'Find 20 collectibles.',
      check: (c) => c.stars() >= 20, count: (c) => upTo(c.stars(), 20) },
    { id: 'starall', name: 'Hoarder', desc: 'Find every collectible.',
      check: (c) => c.allStars() > 0 && c.stars() >= c.allStars(), count: (c) => [c.stars(), c.allStars()] },

    { id: 'nodeath1', name: 'Untouched', desc: 'Beat any level from 11 to 20 without dying.', stars: 3,
      check: (c) => deathless(c) && c.run.index >= 10 },
    { id: 'flawless', name: 'Flawless', desc: 'Beat 10 different main levels without dying.',
      check: (c) => c.flawless() >= 10, count: (c) => upTo(c.flawless(), 10) },
    { id: 'onelife', name: 'One Life', desc: 'Beat level 20 without dying.',
      check: (c) => deathless(c) && c.run.index === 19 },
    { id: 'nodash', name: 'Grounded', desc: 'Beat level ' + NODASH_LEVEL + ' without dashing.',
      check: (c) => done(c) && c.run.index === NODASH_LEVEL - 1 && c.run.dashes === 0 },
    { id: 'perfect', name: 'Perfect', desc: 'Every collectible of a main level in one run, without dying.', stars: 2,
      check: (c) => full(c) && c.run.index >= 0 },
    { id: 'sweep', name: 'Clean Sweep', desc: 'The same on any level from 11 to 20.', stars: 3,
      check: (c) => full(c) && c.run.index >= 10 },

    quick('quick1', 'Quick', 1, 1),
    quick('quick5', 'Swift', 5, 2),
    quick('quick10', 'Speedy', 10, 2),
    quick('quick15', 'Rapid', 15, 3),
    quick('quick20', 'Blazing', 20, 4),
    { id: 'marathon', name: 'Marathon', desc: 'Best times of all main levels under ' + time(TIMES.marathon) + ' in total.',
      check: (c) => c.sum() != null && c.sum() < TIMES.marathon },

    total('deaths100', 'Learning', 'Die 100 times.', 'deaths', 100, { stars: 1 }),
    total('deaths1000', 'Persistent', 'Die 1000 times.', 'deaths', 1000),
    total('dash1000', 'Dasher', 'Dash 1000 times.', 'dashes', 1000),
    total('jump10000', 'Bouncy', 'Jump 10000 times.', 'jumps', 10000, { stars: 3 }),
    total('spring250', 'Springy', 'Use 250 springs.', 'springs', 250, { stars: 2 }),
    total('crystal500', 'Crystal Clear', 'Use 500 crystals.', 'crystals', 500, { stars: 2 }),
    { id: 'time5h', name: 'Regular', desc: 'Play for 5 hours.', stars: 2,
      check: (c) => c.stat('time') >= 5 * 3600, count: (c) => upTo(c.stat('time') / 60, 300) },   // (in minutes)

    // ---- the modes of 1.11 ----
    // (the patch run's run of the day; up to 2.0 the daily challenge. Days played, never days in a row: a
    // missed day costs nothing. A day counts from 5 rooms on: DAY_COUNTS in js/patch.js)
    reach('daily1', 'Today', 'Clear 5 rooms in the run of the day.', (c) => c.patch.days, 1, { stars: 1 }),
    reach('daily5', 'Good Habit', 'Clear 5 rooms in the run of the day on 5 days.', (c) => c.patch.days, 5, { stars: 3 }),
    reach('daily15', 'Old Friend', 'Clear 5 rooms in the run of the day on 15 days.', (c) => c.patch.days, 15),
    reach('daily30', 'Daily Bread', 'Clear 5 rooms in the run of the day on 30 days.', (c) => c.patch.days, 30),
    reach('dailyhard', 'Hard Day', 'Clear 15 rooms in one run of the day.', (c) => c.patch.bestDay, 15),
    reach('gold1', 'Golden', 'Get a gold medal.', golds, 1, { stars: 2 }),
    reach('gold10', 'Gold Rush', 'Get 10 gold medals.', golds, 10),
    // (1.11 had 'silverall' here, silver or gold: never use that id again)
    { id: 'goldall', name: 'Solid Gold', desc: 'Get a gold medal on every main level.',
      check: (c) => c.main.length > 0 && goldLevels(c) === c.main.length, count: (c) => [goldLevels(c), c.main.length] },
    reach('mirror1', 'Backwards', 'Beat a mirrored level without assists.', (c) => c.mirrored(), 1, { stars: 2 }),
    reach('mirror10', 'Ambidextrous', 'Beat 10 mirrored levels without assists.', (c) => c.mirrored(), 10),
    reach('climb50', 'Going Up', 'Climb 50 cells in the endless climb.', (c) => c.climb.best, 50, { stars: 2 }),
    reach('climb150', 'Thin Air', 'Climb 150 cells in the endless climb.', (c) => c.climb.best, 150),
    reach('climb300', 'Summit', 'Climb 300 cells in the endless climb.', (c) => c.climb.best, 300),
    reach('towerday', 'Tower Guard', 'Climb in the tower of the day.', (c) => c.climb.bestDay, 1, { stars: 2 }),
    reach('race1', 'On Your Marks', 'Finish a race with other players.', (c) => c.party.races, 1, { stars: 2 }),
    reach('racewin', 'First Place', 'Win a race.', (c) => c.party.wins, 1),
    reach('emotes20', 'Talkative', 'Use 20 emotes.', (c) => c.party.emotes, 20, { stars: 1 }),

    // ---- the modes of 2.0 ----
    extra('signal', 'Good Reception', 's01', 'Signal Lost', { stars: 2 }),
    extra('blocks', 'Typesetter', 's05', 'Moving Type'),
    extraClean('signalclean', 'Clear Signal', 's01', 'Signal Lost'),
    extraClean('blocksclean', 'No Typos', 's05', 'Moving Type'),
    // (2.0 had the bosses here: G.RETIRED below)
    // (2.0 had 'patch10' and 'patch20' here: never use those ids again)
    reach('patch25', 'Stable Build', 'Clear 25 rooms in one patch run.', (c) => c.patch.best, 25, { stars: 3 }),
    { id: 'patchall', name: 'Fully Patched', desc: 'Clear every room in one random patch run.',
      check: (c) => num(c.patch.all) > 0 && num(c.patch.best) >= c.patch.all, count: (c) => upTo(num(c.patch.best), num(c.patch.all)) },
    reach('bugs5', "It's a Feature", 'Survive 5 bugs in patch runs.', (c) => c.patch.bugs, 5),
    reach('bugs15', 'Debugger', 'Survive 15 bugs in patch runs.', (c) => c.patch.bugs, 15),
    reach('games1', 'Player Two', 'Play a party game with other players.', (c) => c.games.played, 1, { stars: 1 }),
    reach('gameswin', 'Good Game', 'Win a party game.', (c) => c.games.wins, 1, { stars: 2 }),
    reach('games10', 'Party Animal', 'Play 10 party games.', (c) => c.games.played, 10),
    // (once is enough, any year)
    { id: 'winter', name: 'Snowed In', desc: 'See the title screen between December 1 and January 6.', check: (c) => c.seasons.winter === true },
    { id: 'halloween', name: 'Spooky', desc: 'See the title screen between October 20 and November 1.', check: (c) => c.seasons.halloween === true },
    { id: 'newyear', name: 'Happy New Year', desc: 'See the title screen on December 31 or January 1.', check: (c) => c.seasons.newyear === true },
    { id: 'birthday', name: 'Birthday', desc: "See the title screen on December 11, Textscape's birthday.", check: (c) => c.seasons.birthday === true },

    { id: 'together', name: 'Together', desc: 'Be in a room with another player.',
      check: (c) => c.together },
    { id: 'afk', name: 'Zzz', desc: 'Stand still for a minute.', hidden: true,
      check: (c) => !!c.run && c.run.still >= 60 },
    { id: 'stuck', name: 'Stubborn', desc: 'Die 50 times in one room in one run.', hidden: true, stars: 2,
      check: (c) => !!c.run && c.run.roomDeaths >= 50 },
    { id: 'oops', name: 'Oops', desc: 'Die within a second of coming back.', hidden: true, stars: 1,
      check: (c) => !!c.run && c.run.sinceSpawn != null && c.run.sinceSpawn <= 1 },
    { id: 'thirteen', name: 'Unlucky', desc: 'Finish a level with exactly 13 deaths.', hidden: true, stars: 1,
      check: (c) => done(c) && c.run.deaths === 13 },
    { id: 'scenic', name: 'Scenic Route', desc: 'Take 10 minutes or more for level 1.', hidden: true, stars: 1,
      check: (c) => done(c) && c.run.index === 0 && c.run.time >= 600 },
    { id: 'dressed', name: 'Overdressed', desc: 'Wear something in every cosmetics slot.', hidden: true, stars: 2,
      check: (c) => c.worn() === c.slots },
    { id: 'code1', name: 'Typist', desc: 'Type a hidden word on the title screen.', hidden: true, stars: 1,
      check: (c) => num(c.seasons.codes) >= 1 },
    { id: 'codesall', name: 'Touch Typist', desc: 'Type every hidden word on the title screen.', hidden: true,
      check: (c) => num(c.seasons.codes) >= codes() },
  ];
})();

// Achievements that are gone (the bosses of 2.0) and the stars each paid: whoever has one keeps the
// stars, and the item that names it in `was`. Never use these ids again.
G.RETIRED = { bossback: 0, bosspen: 0, bossnull: 0, bossclean: 3 };

// Hidden ones read "???" until earned, and a secret's description until The Gauntlet is found, so
// no screen can give them away by accident.
for (const a of G.ACHIEVEMENTS) {
  if (!a.hidden && !a.secret) continue;
  const name = a.name, desc = a.desc;
  const known = () => {
    try { return G.Cosmetics.earned(a.id) || (!!a.secret && G.Levels.gauntletVisible()); } catch (e) { return false; }
  };
  if (a.hidden) Object.defineProperty(a, 'name', { enumerable: true, get: () => (known() ? name : '???') });
  Object.defineProperty(a, 'desc', { enumerable: true, get: () => (known() ? desc : a.hidden ? '???' : 'A secret.') });
}

// ---------- lifetime counts (textscape.stats) ----------
// Kept in memory; written when flush() is called (a death, a room change, a level's end, leaving to
// a menu, closing the page), never every frame. Editor playtests and assisted runs don't count:
// that's decided where they're counted (js/game.js).
G.Stats = (function () {
  const NAMES = ['deaths', 'dashes', 'jumps', 'springs', 'crystals', 'time'];
  const CAP = 1e9;
  const LEVEL = /^b:[a-z0-9_-]{1,40}$/i;
  let data = null, dirty = false;

  // stored or imported -> clean counts: anything wrong is 0 (imported saves aren't trusted)
  function clean(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = {};
    for (const n of NAMES) {
      const v = typeof r[n] === 'number' && isFinite(r[n]) && r[n] > 0 ? Math.min(r[n], CAP) : 0;
      out[n] = n === 'time' ? v : Math.floor(v);
    }
    out.flawless = {};
    const f = r.flawless && typeof r.flawless === 'object' && !Array.isArray(r.flawless) ? r.flawless : {};
    for (const k of Object.keys(f).slice(0, 200)) if (LEVEL.test(k) && f[k]) out.flawless[k] = 1;
    return out;
  }
  const load = () => data || (data = clean(G.Store.get('stats', {})));
  const copy = (d) => Object.assign({}, d, { flawless: Object.assign({}, d.flawless) });

  const get = (name) => (NAMES.includes(name) ? load()[name] : 0);
  function add(name, n) {
    const by = n === undefined ? 1 : n;
    if (!NAMES.includes(name) || !(by > 0) || !isFinite(by)) return;
    load()[name] = Math.min(CAP, data[name] + by);
    dirty = true;
  }
  function flush() {
    if (!dirty) return;
    dirty = false;
    G.Store.set('stats', load());
  }
  function markFlawless(key) {
    if (typeof key !== 'string' || !LEVEL.test(key) || load().flawless[key]) return;
    data.flawless[key] = 1;
    dirty = true;
  }
  // from a saves file: the larger of each count, the flawless levels joined. True if anything grew.
  function merge(raw) {
    const m = clean(raw), d = load();
    let grew = false;
    for (const n of NAMES) if (m[n] > d[n]) { d[n] = m[n]; grew = true; }
    for (const k in m.flawless) if (!d.flawless[k]) { d.flawless[k] = 1; grew = true; }
    if (grew) { dirty = true; flush(); }
    return grew;
  }
  window.addEventListener('pagehide', flush);
  G.Store.holds(() => { data = null; dirty = false; });
  return {
    get, add, flush, markFlawless, merge,
    all: () => copy(load()),
    forget() { data = clean({}); dirty = true; flush(); },   // (tests)
  };
})();
