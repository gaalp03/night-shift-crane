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
    if (m.type === 'heavy' || m.type === 'fragile' || m.type === 'long' || m.type === 'reefer' || m.type === 'hazmat') has.add(m.type);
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
