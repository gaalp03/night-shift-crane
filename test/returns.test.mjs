// 2.23: daily return hooks. A login streak that pays each new local day (a 7-day loop, day 7 big,
// a missed day starts over), "while you were away" earnings, one rotating daily goal; all in the
// save (so the Data Module cloud copy carries them), none of it in a new player's first session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, findPlaywright } from './helpers/browser.mjs';
import { loginVisit, pendingReward, claimReward, streakReward, tomorrowReward, goalForDay, dailyGoal, bumpDailyGoal, dayBefore, DAILY_GOALS } from '../src/game/returns.js';

const UP = [
  { id: 'sway', name: 'Anti-Sway Damper', costs: [1, 2, 3, 4] },
  { id: 'trolley', name: 'Drive Motors', costs: [1, 2, 3, 4] },
  { id: 'magnet', name: 'Magnet Assist', costs: [1, 2, 3] },
];

test('the streak: day after day it climbs, day 7 is big, then it loops; a missed day starts over', () => {
  const d = { money: 0, upgrades: {}, stats: {}, login: { last: '2026-12-01', streak: 1, best: 1 } };
  const days = ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
  const got = [];
  for (const k of days) {
    const v = loginVisit(d, false, k);
    got.push(v.day);
    assert.equal(loginVisit(d, false, k), null, 'once a day');
    const r = claimReward(d, UP);
    assert.equal(r.cash, streakReward(v.streak).cash);
    if (v.day === 7) assert.deepEqual(r.upgrade, { id: 'sway', name: 'Anti-Sway Damper', level: 1 });
    else assert.equal(r.upgrade, null);
  }
  assert.deepEqual(got, [2, 3, 4, 5, 6, 7, 1]);
  assert.ok(streakReward(7).cash >= 4 * streakReward(1).cash, 'day 7 is the big one');
  assert.equal(d.login.streak, 8);
  // two days away: day 1 again
  const v = loginVisit(d, false, '2026-12-10');
  assert.equal(v.day, 1);
  assert.equal(d.login.streak, 1);
  assert.equal(d.login.best, 8);
  assert.equal(tomorrowReward(d).day, 2);
  assert.equal(dayBefore('2026-03-01'), '2026-02-28');
  assert.equal(dayBefore('2027-01-01'), '2026-12-31');
});

test('a reward waits until it is claimed (a reload never loses it, nor pays it twice); the first session pays nothing', () => {
  const d = { money: 10, upgrades: {}, stats: {}, login: { last: '2026-12-01', streak: 3 } };
  loginVisit(d, false, '2026-12-02');
  const copy = JSON.parse(JSON.stringify(d));
  assert.equal(pendingReward(copy).day, 4, 'still pending after a reload');
  assert.equal(loginVisit(copy, false, '2026-12-02'), null);
  const r = claimReward(copy, UP);
  assert.equal(copy.money, 10 + r.cash);
  assert.equal(claimReward(copy, UP), null, 'only once');
  const n = { money: 0, upgrades: {}, stats: {}, login: { last: '', streak: 0 } };
  assert.equal(loginVisit(n, true, '2026-12-02'), null, 'a new player: no card on the first day');
  assert.equal(pendingReward(n), null);
  assert.equal(n.login.streak, 1);
  assert.equal(loginVisit(n, false, '2026-12-03').day, 2, 'the next day: the card, day 2');
});

test('the daily goal: one a day, rotating; it counts only its own stat, pays once, a new day starts fresh', () => {
  const ids = new Set();
  for (let i = 1; i <= 7; i++) ids.add(goalForDay(`2026-12-0${i}`).id);
  assert.equal(ids.size, DAILY_GOALS.length, 'a week shows every goal');
  const d = {};
  const k = '2026-12-02';
  const g = dailyGoal(d, k).goal;
  assert.equal(bumpDailyGoal(d, g.stat === 'locks' ? 'ships' : 'locks', 99, k), null, 'other stats do not count');
  let done = null;
  for (let i = 0; i < 200 && !done; i++) done = bumpDailyGoal(d, g.stat, g.max ? i + 1 : 1, k);
  assert.equal(done.id, g.id);
  assert.equal(bumpDailyGoal(d, g.stat, 5, k), null, 'pays once');
  assert.equal(dailyGoal(d, k).done, true);
  assert.equal(dailyGoal(d, '2026-12-03').done, false, 'tomorrow: a new goal');
});

const skip = findPlaywright() ? false : 'Playwright not installed';
let game = null;
test.before(async () => {
  if (!skip) game = await startGame();
});
test.after(async () => {
  if (game) await game.close();
});

/** A player who played yesterday (day `streak`), last seen `hrs` ago. */
const returning = (streak, hrs, gap = 1) => [
  ([streak, hrs, gap]) => {
    if (sessionStorage.getItem('nsc-test-seeded')) return;
    sessionStorage.setItem('nsc-test-seeded', '1');
    const p = (n) => String(n).padStart(2, '0');
    const y = new Date(Date.now() - gap * 864e5);
    const key = `${y.getFullYear()}-${p(y.getMonth() + 1)}-${p(y.getDate())}`;
    localStorage.setItem(
      'night-shift-crane.save.v1',
      JSON.stringify({ v: 2, money: 100, lastSeen: Date.now() - hrs * 3600e3, install: key, flags: { played: true, hud: 3, coach: 4, rookie: 5, keysIntro: true, introSeen: true }, stats: { placed: 30, ships: 3 }, login: { last: key, streak, best: streak } })
    );
  },
  [streak, hrs, gap],
];

test('coming back the next day: the streak reward and the away earnings on one non-blocking card; collected, they are saved and tracked', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, init: returning(2, 3) });
  try {
    await page.waitForFunction(() => document.querySelector('#strip .strip'), null, { timeout: 20000 });
    const before = await page.evaluate(() => ({ strip: document.querySelector('#strip').textContent, mode: window.__nsc.app.mode, money: window.__nsc.save.data.money }));
    assert.match(before.strip, /DAY 3/);
    assert.match(before.strip, /WHILE YOU WERE AWAY/);
    assert.match(before.strip, /TODAY/);
    assert.equal(before.mode, 'play', 'the game is running under the card');
    // a reload before collecting: the reward is still there
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#strip .strip'), null, { timeout: 20000 });
    const again = await page.evaluate(() => document.querySelector('#strip').textContent);
    assert.match(again, /DAY 3/, 'still waiting after a reload');
    await page.click('#strip .btn.primary');
    await page.waitForTimeout(600);
    const after = await page.evaluate(() => {
      const N = window.__nsc;
      return { money: N.save.data.money, pend: N.save.data.login.pend, streak: N.save.data.login.streak, ev: N.app.analytics.log.filter((e) => /daily_reward_claim|offline_earnings_claim/.test(e.name)).map((e) => [e.name, e.p.streak_day || e.p.amount]), stored: JSON.parse(localStorage.getItem('night-shift-crane.save.v1')).login };
    });
    assert.equal(after.pend, null);
    assert.equal(after.stored.pend, null, 'saved claimed');
    assert.equal(after.streak, 3);
    assert.ok(after.money > before.money + 100, `paid: ${before.money} -> ${after.money}`);
    assert.deepEqual(after.ev.map((e) => e[0]).sort(), ['daily_reward_claim', 'offline_earnings_claim']);
    assert.equal(after.ev.find((e) => e[0] === 'daily_reward_claim')[1], 3);
    await page.waitForTimeout(800);
    const chip = await page.evaluate(() => ({ goal: (document.querySelector('.dailychip') || {}).textContent || '', streak: (document.querySelector('.wallet .wstreak') || {}).textContent || '' }));
    assert.match(chip.goal, /\d+\/\d+|DONE/, 'today\'s goal in the HUD: ' + chip.goal);
    assert.equal(chip.streak, '3', 'the streak on the wallet');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});

test('a missed day starts over at day 1; a brand-new player sees no reward card', { skip, timeout: 300000 }, async () => {
  let page = await game.open({ width: 1280, height: 720, init: returning(5, 30, 2) });
  try {
    await page.waitForFunction(() => document.querySelector('#strip .strip'), null, { timeout: 20000 });
    const t = await page.evaluate(() => ({ strip: document.querySelector('#strip').textContent, streak: window.__nsc.save.data.login.streak }));
    assert.match(t.strip, /DAY 11234567/);
    assert.equal(t.streak, 1);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
  page = await game.open({ width: 390, height: 844, device: 'Pixel 5', viewport: { width: 390, height: 844 } });
  try {
    await page.waitForTimeout(3500);
    const n = await page.evaluate(() => ({ strip: !!document.querySelector('#strip .strip'), pend: window.__nsc.save.data.login.pend, streak: window.__nsc.save.data.login.streak }));
    assert.equal(n.strip, false);
    assert.equal(n.pend, null);
    assert.equal(n.streak, 1);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});

test('the daily goal pays out in play; the ship card says what tomorrow brings', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, init: returning(1, 0) });
  try {
    await page.waitForFunction(() => window.__nsc.app.mode === 'play' && window.__nsc.app.session, null, { timeout: 20000 });
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      N.app.warming = true;
      const G = N.save.data.dgoal;
      const k = G && G.id ? G : null;
      const money0 = N.save.data.money;
      // (whatever today's goal is, meet it)
      const c = s.cargos[0] || { mesh: new N.THREE.Object3D(), type: 'heavy' };
      for (let i = 0; i < 40; i++) {
        s.combo = 9;
        s.emit('placed', { cargo: { ...c, type: 'heavy', mesh: c.mesh }, pts: 10, grade: 'perfect' });
      }
      for (let i = 0; i < 6; i++) s.emit('shipDone', { n: i + 1, bonus: 0, complete: true, placed: 3, quota: 3, timeLeft: 0, streak: 1, streakMul: 1 });
      N.sim(3);
      const ev = N.app.analytics.log.filter((e) => e.name === 'daily_goal_complete');
      const card = (document.querySelector('.shipcard .tomorrowline, .shiftcard .tomorrowline') || {}).textContent || '';
      return { done: N.save.data.dgoal.done, ev: ev.length, paid: N.save.data.money - money0, card, had: !!k };
    });
    assert.equal(r.done, true);
    assert.equal(r.ev, 1, 'daily_goal_complete once');
    assert.ok(r.paid > 0);
    assert.match(r.card, /TOMORROW · .*Day \d reward/);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});
