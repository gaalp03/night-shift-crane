// The weekly series (weekly.js): one task opens each day, missed days can be caught up, progress only
// counts on open tasks, all seven win the rare livery once; a new week starts fresh. Also the next
// night's headline (variety.js): the first wrinkles not yet met, given to the night's first ships.
import test from 'node:test';
import assert from 'node:assert/strict';
import { weekly, weeklyBump, WEEKLY_TASKS, WEEKLY_PRIZE } from '../src/game/weekly.js';
import { nextWrinkles, sayWrinkles, addFeature, liveryFor } from '../src/game/variety.js';
import { endlessShip } from '../src/game/levels.js';

const day = (d) => new Date(2026, 10, 30 + d, 21, 0); // Monday 30 Nov 2026 + d days

test('one task opens per day; progress counts only on open ones; catch-up later in the week', () => {
  const data = {};
  assert.deepEqual(weekly(data, day(0)).tasks.map((t) => t.open), [true, false, false, false, false, false, false]);
  assert.deepEqual(weeklyBump(data, 'perfect', 5, day(0)).completed, [], 'day 2 is not open on Monday');
  assert.equal(weekly(data, day(0)).tasks[1].v, 0);
  assert.equal(weeklyBump(data, 'ships', 3, day(0)).completed[0].id, 'ships');
  // Thursday: days 1-4 open, the missed ones still there
  const W = weekly(data, day(3));
  assert.deepEqual(W.tasks.map((t) => t.open), [true, true, true, true, false, false, false]);
  assert.equal(W.count, 1);
  assert.equal(W.current.id, 'perfect', 'the first open one not done');
  // a best value (combo) keeps the best, not a sum
  const d6 = day(6);
  weeklyBump(data, 'combo', 3, d6);
  weeklyBump(data, 'combo', 2, d6);
  assert.equal(weekly(data, d6).tasks.find((t) => t.id === 'combo').v, 3);
});

test('all seven by Sunday: the rare livery, once; a new week starts over', () => {
  const data = {};
  const sun = day(6);
  let prize = 0;
  for (const t of WEEKLY_TASKS) {
    const r = weeklyBump(data, t.id, t.n, sun);
    assert.equal(r.completed.length, 1, t.id);
    prize += r.prize ? 1 : 0;
  }
  assert.equal(prize, 1, 'won once');
  assert.ok(data.unlocks[WEEKLY_PRIZE.id]);
  assert.equal(weekly(data, sun).prize, true);
  assert.equal(liveryFor(0, 0, false, data.unlocks) !== undefined, true);
  const styles = new Set();
  for (let n = 0; n < 6; n++) styles.add(liveryFor(0, n, false, data.unlocks));
  assert.ok(styles.has(10), 'the Aurora Line sails once won');
  const next = weekly(data, day(7));
  assert.equal(next.count, 0, 'a new week');
  assert.equal(next.prize, false);
});

test('the next night’s headline: the first wrinkles not met yet, said plainly, and they fit a ship', () => {
  const ids = nextWrinkles({ heavy: true, check: true, fragile: true, goal: true, long: true, reefer: true, storm: true, gusts: true, bonus: true });
  assert.deepEqual(ids, ['rush', 'gull']);
  assert.equal(sayWrinkles(['fog', 'vip']), 'a fog bank and a VIP ship');
  const all = Object.fromEntries(['gusts', 'bonus', 'rush', 'vip', 'tight', 'fog', 'swell', 'gull', 'tug', 'power', 'inspector'].map((k) => [k, true]));
  assert.equal(nextWrinkles(all).length, 2, 'all met: two at random');
  for (const id of ['fog', 'vip', 'rush', 'tight', 'bonus', 'swell', 'gusts', 'gull', 'inspector']) {
    const d = endlessShip(1, 9);
    assert.ok(addFeature(d, id), id);
    assert.ok(d.features.includes(id), id + ' listed');
  }
  const storm = endlessShip(4, 9);
  assert.equal(addFeature(storm, 'vip'), false, 'no VIP on a storm ship');
});
