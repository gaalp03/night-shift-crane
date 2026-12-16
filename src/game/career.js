// Ship classes (2.24): the career arc for minutes 3-10 and on. Every full ship counts; each new class
// calls at Pier Seven with bigger pay. The first two come quickly (a few minutes of play each), the
// rest stretch out. Pure functions over the save, so they are easy to test and survive any reload.

export const SHIP_CLASSES = [
  { id: 'feeder', name: 'Feeder', at: 0, pay: 1 },
  { id: 'coastal', name: 'Coastal', at: 3, pay: 1.15 },
  { id: 'panamax', name: 'Panamax', at: 7, pay: 1.3 },
  { id: 'postpanamax', name: 'Post-Panamax', at: 12, pay: 1.45 },
  { id: 'neopanamax', name: 'Neo-Panamax', at: 18, pay: 1.6 },
  { id: 'ulcv', name: 'Ultra Large', at: 26, pay: 1.8 },
  { id: 'megamax', name: 'Megamax', at: 36, pay: 2 },
];

/** Lifetime full ships (older saves start from the ships they have worked). */
export function fullShips(data) {
  const st = (data.stats = data.stats || {});
  if (st.fullShips == null) st.fullShips = st.ships || 0;
  return st.fullShips;
}

/** The class index for a count of full ships. */
export function classIndex(n) {
  let i = 0;
  while (i + 1 < SHIP_CLASSES.length && n >= SHIP_CLASSES[i + 1].at) i++;
  return i;
}

/** Where the career stands: { cls, next, n, k (progress to next, 0..1), left }. */
export function career(data) {
  const n = fullShips(data);
  const i = classIndex(n);
  const cls = SHIP_CLASSES[i];
  const next = SHIP_CLASSES[i + 1] || null;
  const k = next ? (n - cls.at) / (next.at - cls.at) : 1;
  return { i, cls, next, n, k: Math.max(0, Math.min(1, k)), left: next ? next.at - n : 0 };
}

/** A full ship: count it. Returns the new class when this one opened it, else null. */
export function countFullShip(data) {
  const before = classIndex(fullShips(data));
  data.stats.fullShips += 1;
  const after = classIndex(data.stats.fullShips);
  return after > before ? SHIP_CLASSES[after] : null;
}
