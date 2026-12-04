// Overtime keeps changing as the night goes on: a new wrinkle every ship or two for the first dozen
// ships (each introduced by one short line, never a tutorial), a goal per ship that is not always
// "load them all", and small surprises inside a round (a lucky box, a rare event, a VIP ship).
// Pure data + functions: endlessShip() calls decorate(); the session and main read the flags.

/** Every kind of wrinkle, with the one line that introduces it the first time it turns up. */
export const NOVELTIES = {
  heavy: 'Heavy box — deck slots only, set it down gently',
  check: 'Spot check — hold it still on the scale before you ship it',
  fragile: 'Fragile — touch down soft or it breaks',
  long: 'Forty-footer — it needs two level slots side by side',
  reefer: 'Reefer — get it aboard before it warms up',
  storm: 'Storm ship — double pay, but two boxes lost and she sails',
  goal: 'Ship goals — every ship sets its own challenge, with its own pay',
  gusts: 'Gusts — watch for the warning and steer under the swing',
  bonus: 'Lucky box — the gold one pays extra',
  rush: 'Rush order — get the red-tagged box aboard before its clock runs out',
  gull: 'A gull hitched a ride on your spreader',
  vip: 'VIP ship — triple bonus if she leaves full',
  tight: 'Tight slot — a narrow target, double pay for a clean landing',
  hazmat: 'Hazmat — keep it gentle, keep it apart',
  tug: 'Tug wake — the ship rocks, hold your load steady',
  fog: 'Fog bank — trust the guide lights',
  swell: 'Swell — the deck rises and falls, time your set-down',
  power: 'Power dip — the floodlights flicker, the guides stay on',
  inspector: 'Customs inspector — a surprise spot check on the next box',
  bullion: 'Bullion — it pays in full only for a PERFECT or GREAT landing',
};

/** When each wrinkle is guaranteed to appear first (0-based ship of the night). */
export const SCHEDULE = [
  { n: 1, add: ['heavy', 'check'] },
  { n: 2, add: ['fragile', 'goal'] },
  { n: 3, add: ['long', 'reefer'] },
  { n: 4, add: ['storm'] },
  { n: 5, add: ['gusts', 'bonus'] },
  { n: 6, add: ['rush', 'gull'] },
  { n: 7, add: ['vip'] },
  { n: 8, add: ['tight', 'tug'] },
  // (ship 10 is a storm ship: no fog or swell on her, so the inspector comes aboard there)
  { n: 9, add: ['hazmat', 'inspector'] },
  { n: 10, add: ['fog', 'power'] },
  { n: 11, add: ['swell'] },
];

/** Ship goals: what this ship asks of you besides getting the boxes aboard. */
export const GOALS = {
  load: { text: (g) => `Load all ${g.n}`, end: true },
  precision: { text: (g) => `${g.n} PERFECT landings` },
  speed: { text: (g) => `Full with ${g.n} s to spare`, end: true },
  combo: { text: (g) => `A x${g.n} combo` },
  steady: { text: (g) => `${g.n} zero-sway locks` },
  clean: { text: () => 'Nothing lost, nothing sloppy', end: true },
};
const GOAL_ORDER = ['load', 'load', 'precision', 'speed', 'load', 'combo', 'steady', 'load', 'clean'];
export const RARE = ['gull', 'tug', 'power', 'inspector'];
export const CASH = { rush: 120, bonus: 150, tight: 100, vipMul: 3 };
/** The wrinkles a ship can carry once they have been met (rare events are picked separately). */
const POOL = ['gusts', 'rush', 'tight', 'fog', 'swell', 'bonus'];

function goalFor(kind, n, quota) {
  const k = n < 6 ? 0 : n < 12 ? 1 : 2;
  const target = { load: quota, precision: [2, 3, 3][k], speed: [15, 20, 25][k], combo: [3, 4, 5][k], steady: [2, 3, 3][k], clean: 1 }[kind];
  const reward = { load: 0, precision: 120, speed: 140, combo: 140, steady: 130, clean: 110 }[kind] + k * 40;
  const nn = kind === 'precision' || kind === 'steady' ? Math.min(target, quota) : target;
  return { kind, n: nn, reward, text: GOALS[kind].text({ n: nn }) };
}

/** The box that becomes bullion: a plain one if there is one, else any light box with no papers to check. */
function bullionPick(man) {
  const ok = (m) => !m.check && !m.black && !m.discharge && !m.hot && m.type !== 'long' && m.type !== 'heavy' && m.type !== 'hazmat' && m.type !== 'bullion';
  return man.find((m) => ok(m) && m.type === 'std' && !m.rush && !m.tight) || man.find((m) => ok(m) && !m.rush && !m.tight) || man.find(ok) || null;
}

/**
 * Add the night's variety to an Overtime ship definition (called by endlessShip, after the
 * manifest is final). `rng` is the ship's own generator, so a seed always plays the same.
 */
export function decorate(def, n, rng) {
  const due = new Set();
  for (const s of SCHEDULE) if (s.n === n) s.add.forEach((a) => due.add(a));
  const met = new Set();
  for (const s of SCHEDULE) if (s.n < n) s.add.forEach((a) => met.add(a));
  const storm = !!def.storm;
  const feats = new Set();
  // after the first dozen ships, one or two of the wrinkles already met, mixed at random
  if (n >= 12) {
    const can = POOL.filter((p) => met.has(p));
    const k = rng.chance(0.45) ? 2 : 1;
    for (let i = 0; i < k && can.length; i++) feats.add(can.splice(rng.int(0, can.length - 1), 1)[0]);
  } else if (n > 5) {
    // in between the scheduled firsts, an old one now and then keeps the mix moving
    const can = POOL.filter((p) => met.has(p) && !due.has(p));
    if (can.length && rng.chance(0.4)) feats.add(rng.pick(can));
  }
  for (const d of due) if (POOL.includes(d)) feats.add(d);
  // (a storm ship is hard enough: no fog bank or swell on top of her)
  if (storm) {
    feats.delete('fog');
    feats.delete('swell');
  }
  const man = def.manifest;
  // (a plain box takes the tag; failing that, any single box that is not already special)
  const free = (m) => !m.check && !m.black && !m.hot && !m.rush && !m.bonus && !m.tight && !m.discharge && m.type !== 'long';
  const plain = () => {
    const p = man.filter((m) => m.type === 'std' && free(m));
    return p.length ? p : man.filter(free);
  };
  if (feats.has('rush')) {
    const p = plain();
    const m = p.length ? p[p.length - 1] : null;
    if (m) m.rush = 34 + (def.ship.bays > 2 ? 4 : 0);
    else feats.delete('rush');
  }
  if (feats.has('tight')) {
    const p = plain();
    if (p.length) p[0].tight = true;
    else feats.delete('tight');
  }
  if (feats.has('bonus') || (n > 5 && rng.chance(0.28))) {
    const p = plain();
    if (p.length) {
      p[rng.int(0, p.length - 1)].bonus = true;
      feats.add('bonus');
    }
  }
  // from the second night's worth of ships, the odd bullion box
  if (n >= 12 && !storm && rng.chance(0.3)) {
    const p = bullionPick(man);
    if (p) p.type = 'bullion';
  }
  // the cargo types on their first-appearance ship, guaranteed
  for (const t of ['reefer', 'hazmat'])
    if (due.has(t) && !man.some((m) => m.type === t)) {
      // (a plain box becomes one; failing that, any light box — never a heavy one, it holds a deck slot)
      let p = man.filter((m) => m.type === 'std' && free(m));
      if (!p.length) p = man.filter((m) => free(m) && m.type !== 'heavy' && m.type !== 'reefer' && m.type !== 'hazmat');
      if (!p.length) p = man.filter((m) => free(m) && m.type !== 'heavy');
      if (p.length) p[p.length - 1].type = t;
    }
  // weather wrinkles ride on the ship's own weather
  const w = { ...def.weather };
  if (feats.has('fog')) w.fog = Math.max(w.fog || 0, 0.042);
  if (feats.has('swell')) {
    w.sea = Math.max(w.sea || 0, 1.05);
    w.wind = Math.min(w.wind == null ? 0.6 : w.wind, 0.7);
  }
  if (feats.has('gusts')) w.gusts = Math.max(w.gusts || 0, 0.6);
  def.weather = w;
  def.gusts = feats.has('gusts');
  def.fogBank = feats.has('fog');
  def.swell = feats.has('swell');
  // the VIP ship: her first call is scheduled, then one in ten (never a storm ship)
  def.vip = !storm && (due.has('vip') || (n > 8 && rng.chance(0.1)));
  if (def.vip) {
    def.name = 'VIP ship';
    def.ship = { ...def.ship, style: 8 };
  }
  // a rare event somewhere in the round: the first of each kind on schedule, then by chance
  const rareDue = RARE.find((r) => due.has(r));
  const rareCan = RARE.filter((r) => met.has(r));
  const rare = rareDue || (n > 6 && rareCan.length && rng.chance(0.35) ? rng.pick(rareCan) : null);
  def.rare = rare ? { kind: rare, at: Math.round(rng.range(14, 30)) } : null;
  // the ship's goal: the first ones are simply "load her", then it turns
  const kind = storm || def.vip ? 'load' : n < GOAL_ORDER.length ? GOAL_ORDER[n] : rng.pick(['precision', 'speed', 'combo', 'steady', 'clean']);
  def.goal = goalFor(kind, n, def.quota);
  // what is on this ship that a newcomer may not have met (main shows the lines it has not shown)
  const has = new Set([...feats]);
  for (const m of man) {
    if (m.type === 'heavy' || m.type === 'fragile' || m.type === 'long' || m.type === 'reefer' || m.type === 'hazmat' || m.type === 'bullion') has.add(m.type);
    if (m.check) has.add('check');
  }
  if (storm) has.add('storm');
  if (def.vip) has.add('vip');
  if (def.goal.kind !== 'load') has.add('goal');
  def.features = [...has];
  return def;
}

/** Everything that can be new on a ship, in the order the lines are shown (most important first). */
export function newOn(def, seen) {
  const order = Object.keys(NOVELTIES);
  return (def.features || []).filter((f) => !seen[f] && NOVELTIES[f] && !RARE.includes(f)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

/** Progress of a ship goal from the session's per-ship tally. */
export function goalProgress(goal, tally, ctx = {}) {
  if (!goal) return null;
  const v = { load: ctx.placed || 0, precision: tally.perfect, speed: ctx.complete ? Math.floor(ctx.timeLeft || 0) : 0, combo: tally.combo, steady: tally.steady, clean: tally.bad ? 0 : 1 }[goal.kind] || 0;
  return { v: Math.min(goal.n, v), n: goal.n, k: Math.min(1, v / Math.max(1, goal.n)) };
}

/**
 * Ship liveries that start calling at Pier Seven as the port's reputation grows (lifetime ships
 * worked); `style` indexes the hull colours in world/ship.js. A VIP ship always wears the gold one.
 */
export const LIVERIES = [
  { at: 3, style: 5, name: 'Teal Star Line' },
  { at: 7, style: 6, name: 'Crimson Line' },
  { at: 12, style: 7, name: 'Arctic Line' },
  { at: 20, style: 9, name: 'Midnight Line' },
];
export const VIP_STYLE = 8;

/** The weekly series' prize (weekly.js): a rare livery, in the mix once won. */
export const RARE_LIVERY = { id: 'livery_aurora', style: 10, name: 'Aurora Line' };

/** The hull style for ship `n` of a run, given the lifetime ships worked (null: keep the default). */
export function liveryFor(ships, n, vip, unlocks = {}) {
  if (vip) return VIP_STYLE;
  const open = LIVERIES.filter((l) => ships >= l.at);
  if (unlocks[RARE_LIVERY.id]) open.push(RARE_LIVERY);
  if (!open.length) return null;
  // half the ships wear one of the liveries already unlocked, the rest the old house colours
  const k = (n * 7 + 3) % (open.length * 2);
  return k < open.length ? open[k].style : null;
}

/** What a wrinkle is called in a sentence ("tomorrow: a fog bank and a VIP ship"). */
export const NAMES = {
  heavy: 'heavy boxes',
  check: 'spot checks',
  fragile: 'fragile boxes',
  long: 'forty-footers',
  reefer: 'reefers',
  storm: 'a storm ship',
  goal: 'ship goals',
  gusts: 'gusts',
  bonus: 'a lucky box',
  rush: 'a rush order',
  gull: 'a hitch-hiking gull',
  vip: 'a VIP ship',
  tight: 'a tight slot',
  hazmat: 'hazmat',
  tug: 'a tug wake',
  fog: 'a fog bank',
  swell: 'a swell',
  power: 'a power dip',
  inspector: 'a customs inspector',
  bullion: 'a bullion box',
};
// (what can be promised for the next night: wrinkles a ship can simply be given)
const PROMISABLE = ['gusts', 'bonus', 'rush', 'vip', 'tight', 'fog', 'swell', 'gull', 'tug', 'power', 'inspector'];

/**
 * The next night's headline: the first wrinkles in the schedule this player has not met yet (or,
 * once they have met them all, two at random) — they are then given to the night's first ships.
 */
export function nextWrinkles(seen, k = 2, rnd = Math.random) {
  const order = SCHEDULE.flatMap((s) => s.add).filter((f) => PROMISABLE.includes(f));
  const fresh = order.filter((f) => !seen[f]);
  if (fresh.length) return fresh.slice(0, k);
  const pool = PROMISABLE.slice();
  const out = [];
  while (out.length < k && pool.length) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  return out;
}

/** "a fog bank and a VIP ship" */
export function sayWrinkles(ids) {
  const w = ids.map((i) => NAMES[i] || i);
  return w.length <= 1 ? w.join('') : w.slice(0, -1).join(', ') + ' and ' + w[w.length - 1];
}

/** Give a ship one wrinkle (a promised one). False when this ship cannot take it (e.g. VIP on a storm ship). */
export function addFeature(def, id, rnd = Math.random) {
  const man = def.manifest || [];
  const free = (m) => !m.check && !m.black && !m.hot && !m.rush && !m.bonus && !m.tight && !m.discharge && m.type !== 'long';
  const pick = () => man.filter((m) => m.type === 'std' && free(m)).pop() || man.filter(free).pop();
  const w = (def.weather = { ...def.weather });
  if (id === 'fog' || id === 'swell') {
    if (def.storm) return false;
    if (id === 'fog') w.fog = Math.max(w.fog || 0, 0.042);
    else {
      w.sea = Math.max(w.sea || 0, 1.05);
      w.wind = Math.min(w.wind == null ? 0.6 : w.wind, 0.7);
    }
    def[id === 'fog' ? 'fogBank' : 'swell'] = true;
  } else if (id === 'gusts') {
    w.gusts = Math.max(w.gusts || 0, 0.6);
    def.gusts = true;
  } else if (id === 'rush' || id === 'bonus' || id === 'tight') {
    const m = pick();
    if (!m) return false;
    if (id === 'rush') m.rush = 34;
    else m[id] = true;
  } else if (id === 'vip') {
    if (def.storm) return false;
    def.vip = true;
    def.name = 'VIP ship';
    def.ship = { ...def.ship, style: VIP_STYLE };
    if (def.goal) def.goal = { kind: 'load', n: def.quota, reward: 0, text: `Load all ${def.quota}` };
  } else if (RARE.includes(id)) {
    def.rare = { kind: id, at: Math.round(14 + rnd() * 8) };
  } else return false;
  def.features = [...new Set([...(def.features || []), id])];
  return true;
}


/**
 * Special nights: every other night from the third, a night with a theme — the whole night is stormy,
 * foggy, full of VIPs, of bullion or of rush orders — and it pays more. Announced at the 06:00 before.
 */
export const NIGHT_MODS = {
  storm: { id: 'storm', name: 'STORM NIGHT', line: 'gusts all night, heavy weather', pay: 1.5, icon: 'bolt' },
  fog: { id: 'fog', name: 'FOG NIGHT', line: 'a fog bank on every ship', pay: 1.3, icon: 'fog' },
  vip: { id: 'vip', name: 'VIP NIGHT', line: 'every third ship a VIP', pay: 1.25, icon: 'star' },
  bullion: { id: 'bullion', name: 'BULLION NIGHT', line: 'a bullion box on every ship', pay: 1.25, icon: 'coin' },
  rush: { id: 'rush', name: 'RUSH NIGHT', line: 'a rush order on every ship', pay: 1.3, icon: 'clock' },
};
const NIGHT_ORDER = ['storm', 'bullion', 'fog', 'rush', 'vip'];

/** The theme of night `night` (1-based), or null for an ordinary night. */
export function nightMod(night) {
  if (!night || night < 3 || night % 2 === 0) return null;
  return NIGHT_MODS[NIGHT_ORDER[((night - 3) / 2) % NIGHT_ORDER.length]];
}

/** Dress a ship for the night's theme (`k`: her place in the night, 1-based). */
export function applyNight(def, mod, k = 1) {
  if (!def || !mod) return def;
  def.nightMod = mod.id;
  const w = (def.weather = { ...def.weather });
  const free = (m) => !m.check && !m.black && !m.hot && !m.rush && !m.bonus && !m.tight && !m.discharge && m.type !== 'long';
  if (mod.id === 'storm') {
    w.rain = Math.max(w.rain || 0, 0.85);
    w.wind = Math.max(w.wind || 0, 1.2);
    w.gusts = Math.max(w.gusts || 0, 0.8);
    w.sea = Math.max(w.sea || 0, 0.6);
    w.storm = Math.max(w.storm || 0, 0.5);
    def.gusts = true;
  } else if (mod.id === 'fog') addFeature(def, 'fog');
  else if (mod.id === 'vip' && k % 3 === 2) addFeature(def, 'vip');
  else if (mod.id === 'bullion') {
    const m = bullionPick(def.manifest || []);
    if (m) m.type = 'bullion';
    def.features = [...new Set([...(def.features || []), 'bullion'])];
  } else if (mod.id === 'rush') addFeature(def, 'rush');
  return def;
}

/** A night's medal against the best night before it (none for the very first night on the books). */
export function nightMedal(takings, prevBest) {
  if (!prevBest || takings <= 0) return null;
  if (takings > prevBest) return { id: 'gold', name: 'GOLD', text: 'beat your best night' };
  if (takings >= prevBest * 0.85) return { id: 'silver', name: 'SILVER', text: 'within 15% of your best' };
  if (takings >= prevBest * 0.65) return { id: 'bronze', name: 'BRONZE', text: 'within 35% of your best' };
  return null;
}

// ---------------------------------------------------------------- Rush Hour

/** Rush Hour: three minutes on the clock, quick three-box ships, every full ship +RUSH_BONUS s. */
export const RUSH = { time: 180, perShip: 3, bonus: 12, medals: [{ id: 'bronze', name: 'BRONZE', at: 2500 }, { id: 'silver', name: 'SILVER', at: 5000 }, { id: 'gold', name: 'GOLD', at: 8500 }, { id: 'platinum', name: 'PLATINUM', at: 12000 }] };

/** The medal a Rush Hour score earns (null below bronze). */
export function rushMedal(score) {
  let m = null;
  for (const x of RUSH.medals) if (score >= x.at) m = x;
  return m;
}

/** Make an Overtime ship a Rush Hour ship: three boxes, no wrinkles but the odd lucky box. */
export function rushShip(def) {
  if (!def) return def;
  const keep = (def.manifest || []).filter((m) => !m.black && !m.check && m.type !== 'long' && m.type !== 'hazmat').slice(0, RUSH.perShip);
  while (keep.length < RUSH.perShip && def.manifest[keep.length]) keep.push({ ...def.manifest[keep.length], type: 'std', check: false, black: false });
  for (const m of keep) {
    m.rush = 0;
    m.tight = false;
    if (m.type === 'heavy' && keep.indexOf(m) > 0) m.type = 'std';
  }
  def.manifest = keep;
  def.quota = keep.length;
  def.preload = (def.preload || []).filter((p) => !p.discharge).slice(0, 2);
  def.rushHour = true;
  def.rare = null;
  def.gusts = false;
  def.vip = false;
  def.storm = false;
  def.swell = false;
  def.fogBank = false;
  def.goal = { kind: 'load', n: keep.length, reward: 0, text: `Load all ${keep.length}` };
  def.roundTime = RUSH.time;
  def.name = 'Rush Hour';
  def.features = [];
  return def;
}

/** The last seconds of a Rush Hour run score double. */
RUSH.final = 20;

/** A combo this long sets the crane ON FIRE: every box pays a quarter more until a landing breaks it. */
export const FIRE = { at: 5, mul: 1.25 };

// ---------------------------------------------------------------- night contracts

/**
 * A contract for a whole night, picked from three on the 06:00 report (the first is taken if none is
 * tapped). `key` names the night's tally it counts; `end`: judged at 06:00.
 */
export const CONTRACTS = [
  { id: 'perfects', icon: 'star', text: (n) => `${n} PERFECT landings`, base: 10, step: 1, cash: 500, key: 'perfect' },
  { id: 'boxes', icon: 'box', text: (n) => `Load ${n} boxes`, base: 26, step: 2, cash: 450, key: 'placed' },
  { id: 'full', icon: 'check', text: (n) => `${n} full ships`, base: 5, step: 0.25, cash: 500, key: 'full' },
  { id: 'combo', icon: 'bolt', text: (n) => `Reach a ${n}-box combo`, base: 6, step: 0.3, cash: 550, key: 'combo' },
  { id: 'clean', icon: 'shield', text: () => 'Lose nothing all night', base: 1, step: 0, cash: 650, key: 'clean', end: true },
  { id: 'fire', icon: 'flame', text: (n) => `Go ON FIRE ${n} time${n > 1 ? 's' : ''}`, base: 2, step: 0.2, cash: 500, key: 'fires' },
];

/** The three contracts offered for night `night` (same for everyone on that night number). */
export function contractsFor(night) {
  const k = Math.max(0, Math.min(10, (night || 1) - 1));
  const L = CONTRACTS.length;
  const start = ((night || 1) * 5) % L;
  return [0, 2, 4].map((o) => {
    const c = CONTRACTS[(start + o) % L];
    const n = Math.max(1, Math.round(c.base + c.step * k));
    return { id: c.id, icon: c.icon, n, cash: c.cash + 40 * k, text: c.text(n), key: c.key, end: !!c.end, night };
  });
}

/** Progress on a contract from the night's tally { perfect, placed, full, combo, lost, fires }: { v, n, k, done, failed }. */
export function contractProgress(c, t) {
  if (!c || !t) return null;
  if (c.key === 'clean') {
    const failed = (t.lost || 0) > 0;
    return { v: failed ? 0 : 1, n: 1, k: failed ? 0 : 0.5, done: false, failed };
  }
  const v = Math.min(c.n, t[c.key] || 0);
  return { v, n: c.n, k: v / c.n, done: v >= c.n, failed: false };
}

/** Today's Daily Rush seed (the same ships for everyone on a UTC day). */
export function dailyRushSeed(key) {
  let h = 2166136261;
  for (const ch of 'rush:' + key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h % 1e9;
}

/** Record a Daily Rush run: today's best, runs and the run of days played. Returns { best, newBest, streak }. */
export function recordDailyRush(data, key, score, prevKey) {
  const R = (data.dailyRush = data.dailyRush || { date: '', best: 0, runs: 0, streak: 0, bestStreak: 0 });
  if (R.date !== key) {
    R.streak = R.date && R.date === prevKey ? (R.streak || 0) + 1 : 1;
    R.bestStreak = Math.max(R.bestStreak || 0, R.streak);
    R.date = key;
    R.best = 0;
    R.runs = 0;
    R.trace = null;
  }
  R.runs++;
  const newBest = score > R.best;
  if (newBest) R.best = score;
  return { best: R.best, newBest, streak: R.streak };
}
