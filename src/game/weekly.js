// The weekly series: seven tasks, one more opening each day of the week (Monday to Sunday, the
// player's calendar). Missed days can be caught up later in the week; all seven by Sunday and a rare
// ship livery starts calling at Pier Seven. Progress only counts on the tasks already open.
import { weekKey } from './levels.js';

export const WEEKLY_TASKS = [
  { id: 'ships', text: 'Fill 3 ships', n: 3 },
  { id: 'perfect', text: 'Land 8 PERFECTs', n: 8 },
  { id: 'goals', text: 'Meet 3 ship goals', n: 3 },
  { id: 'rush', text: 'Beat 2 rush orders', n: 2 },
  { id: 'boxes', text: 'Load 30 boxes', n: 30 },
  { id: 'combo', text: 'Build a x5 combo', n: 5, max: true },
  { id: 'big', text: 'Send a VIP or storm ship off full', n: 1 },
];
export const WEEKLY_PRIZE = { id: 'livery_aurora', style: 10, name: 'Aurora Line livery' };
/** Cash for each task done (the livery is the real prize). */
export const WEEKLY_CASH = 120;

/** Monday = 0 … Sunday = 6. */
export function weekDay(d = new Date()) {
  return (d.getDay() + 6) % 7;
}

/** This week's state (a new week starts fresh). */
export function weekly(data, d = new Date()) {
  const key = weekKey(d);
  let W = data.weekly;
  if (!W || W.key !== key) W = data.weekly = { key, prog: {}, done: {}, prize: false };
  W.prog = W.prog || {};
  W.done = W.done || {};
  const today = weekDay(d);
  const tasks = WEEKLY_TASKS.map((t, i) => ({ ...t, i, day: i + 1, open: i <= today, v: Math.min(t.n, W.prog[t.id] || 0), done: !!W.done[t.id] }));
  return { W, today, tasks, count: tasks.filter((t) => t.done).length, current: tasks.find((t) => t.open && !t.done) || null, tomorrow: tasks[today + 1] || null, prize: !!W.prize };
}

/**
 * Count progress on one task (`max`: a best value, like a combo, instead of a running total).
 * Returns the tasks this completed and whether the whole series (and its livery) was just won.
 */
export function weeklyBump(data, id, amount = 1, d = new Date()) {
  const st = weekly(data, d);
  const t = st.tasks.find((x) => x.id === id);
  if (!t || !t.open || t.done || !(amount > 0)) return { completed: [], prize: false };
  const W = st.W;
  W.prog[id] = t.max ? Math.max(W.prog[id] || 0, amount) : (W.prog[id] || 0) + amount;
  const completed = [];
  if (W.prog[id] >= t.n) {
    W.done[id] = true;
    completed.push(t);
  }
  let prize = false;
  if (!W.prize && WEEKLY_TASKS.every((x) => W.done[x.id])) {
    W.prize = true;
    const u = (data.unlocks = data.unlocks || {});
    prize = !u[WEEKLY_PRIZE.id];
    u[WEEKLY_PRIZE.id] = true;
  }
  return { completed, prize };
}
