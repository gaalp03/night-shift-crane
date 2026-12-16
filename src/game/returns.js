// Daily return hooks (2.23): a login streak that pays each new calendar day (local time, a 7-day loop
// with a big day 7; a missed day starts over at day 1), and one small daily goal that rotates each day.
// Pure functions over the save data, so they are easy to test and survive any reload.
import { todayKey } from './levels.js';

/** What each day of the 7-day loop pays. Day 7: a big bundle (and a free upgrade level, if one is left). */
export const STREAK_REWARDS = [60, 90, 120, 160, 200, 260, 600];
export const STREAK_UPGRADE_ORDER = ['sway', 'trolley', 'magnet'];

/** The local date of the day before `key` (YYYY-MM-DD). */
export function dayBefore(key) {
  const [y, m, d] = key.split('-').map(Number);
  return todayKey(new Date(y, m - 1, d - 1));
}

/** Day 1..7 of the loop for a streak count. */
export function loopDay(streak) {
  return ((Math.max(1, streak) - 1) % 7) + 1;
}

/** The reward for a streak count: { day, cash, big }. */
export function streakReward(streak) {
  const day = loopDay(streak);
  return { day, cash: STREAK_REWARDS[day - 1], big: day === 7 };
}

/**
 * A visit: on a new calendar day the streak goes on (yesterday played) or starts over at 1, and that
 * day's reward is set aside as pending until it is claimed (so a reload never loses it). The very
 * first session sets up day 1 but its reward waits for the next day (a new player starts at the controls).
 * Returns { day, streak, cash, big, fresh } for a new day, else null.
 */
export function loginVisit(data, first, today = todayKey()) {
  const L = (data.login = data.login || { last: '', streak: 0, best: 0 });
  if (L.last === today) return null;
  L.streak = L.last && L.last === dayBefore(today) ? (L.streak || 0) + 1 : 1;
  L.last = today;
  L.best = Math.max(L.best || 0, L.streak);
  if (first) return null;
  const r = streakReward(L.streak);
  L.pend = { date: today, streak: L.streak, day: r.day, cash: r.cash, big: r.big };
  return { ...r, streak: L.streak, fresh: true };
}

/** The reward waiting to be claimed (from today's visit, or one a reload interrupted), or null. */
export function pendingReward(data) {
  const p = data.login && data.login.pend;
  return p && p.cash > 0 ? p : null;
}

/**
 * Claim the pending reward: the cash (and on day 7 a free upgrade level, the first one not maxed).
 * `upgrades` is the UPGRADES list (id + costs); `pay: false` leaves the cash to the caller. Returns { cash, day, streak, upgrade } or null.
 */
export function claimReward(data, upgrades = [], { pay = true } = {}) {
  const p = pendingReward(data);
  if (!p) return null;
  data.login.pend = null;
  data.login.claimed = p.date;
  if (pay) {
    data.money = (data.money || 0) + p.cash;
    data.stats = data.stats || {};
    data.stats.earned = (data.stats.earned || 0) + p.cash;
  }
  let upgrade = null;
  if (p.big) {
    for (const id of STREAK_UPGRADE_ORDER) {
      const u = upgrades.find((x) => x.id === id);
      const l = (data.upgrades && data.upgrades[id]) || 0;
      if (u && l < u.costs.length) {
        data.upgrades[id] = l + 1;
        upgrade = { id, name: u.name, level: l + 1 };
        break;
      }
    }
  }
  return { cash: p.cash, day: p.day, streak: p.streak, upgrade };
}

/** Tomorrow's reward, if the streak holds. */
export function tomorrowReward(data) {
  const s = (data.login && data.login.streak) || 0;
  return streakReward(s + 1);
}

// -------------------------------------------------------------------------- the daily goal

/** One a day, rotating; `stat` is what counts towards it. */
export const DAILY_GOALS = [
  { id: 'lock30', text: 'Lock 30 boxes', stat: 'locks', n: 30, reward: 300 },
  { id: 'ships3', text: 'Fill 3 ships', stat: 'ships', n: 3, reward: 300 },
  { id: 'perfect10', text: 'Land 10 PERFECTs', stat: 'perfect', n: 10, reward: 320 },
  { id: 'lock20', text: 'Lock 20 boxes', stat: 'locks', n: 20, reward: 220 },
  { id: 'combo5', text: 'Build a x5 combo', stat: 'combo', n: 5, reward: 280, max: true },
  { id: 'ships5', text: 'Fill 5 ships', stat: 'ships', n: 5, reward: 450 },
  { id: 'heavy4', text: 'Lock 4 heavy boxes', stat: 'heavy', n: 4, reward: 300 },
];

/** The goal for a day: the same for everyone on that date, a different one each day. */
export function goalForDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  const n = Math.round(Date.UTC(y, m - 1, d) / 864e5);
  return DAILY_GOALS[((n % DAILY_GOALS.length) + DAILY_GOALS.length) % DAILY_GOALS.length];
}

/** Today's goal state (a new day starts fresh): { goal, v, done, paid }. */
export function dailyGoal(data, today = todayKey()) {
  let G = data.dgoal;
  const goal = goalForDay(today);
  if (!G || G.date !== today || G.id !== goal.id) G = data.dgoal = { date: today, id: goal.id, v: 0, done: false };
  return { goal, v: Math.min(goal.n, G.v || 0), done: !!G.done, G };
}

/**
 * Count towards today's goal. Returns the goal when this completed it (its reward is paid by the
 * caller), else null.
 */
export function bumpDailyGoal(data, stat, amount = 1, today = todayKey()) {
  const st = dailyGoal(data, today);
  if (st.done || st.goal.stat !== stat || !(amount > 0)) return null;
  const G = st.G;
  G.v = st.goal.max ? Math.max(G.v || 0, amount) : (G.v || 0) + amount;
  if (G.v >= st.goal.n) {
    G.v = st.goal.n;
    G.done = true;
    return st.goal;
  }
  return null;
}
