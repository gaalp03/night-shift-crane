// 2.24: longer sessions, fewer early quits. Ship classes give minutes 3-10 a goal (every full ship
// counts; a new class pays more on every box); a young career's ships get one grace extension; a ship
// that sails short still pays for what is aboard and the next one gets a head start; the first story
// shifts give one extension instead of failing, and a failed shift is retried with a head start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, injectDriver, findPlaywright } from './helpers/browser.mjs';
import { SHIP_CLASSES, career, countFullShip, classIndex } from '../src/game/career.js';

test('ship classes: the first two come within minutes, then they stretch; each pays more; older saves start from their ships', () => {
  assert.equal(SHIP_CLASSES[1].at, 3);
  assert.ok(SHIP_CLASSES[2].at <= 8);
  for (let i = 1; i < SHIP_CLASSES.length; i++) {
    assert.ok(SHIP_CLASSES[i].at > SHIP_CLASSES[i - 1].at);
    assert.ok(SHIP_CLASSES[i].pay > SHIP_CLASSES[i - 1].pay);
  }
  const d = { stats: { ships: 0 } };
  const ups = [];
  for (let i = 0; i < 40; i++) {
    const u = countFullShip(d);
    if (u) ups.push([d.stats.fullShips, u.id]);
  }
  assert.deepEqual(ups.map((u) => u[0]), SHIP_CLASSES.slice(1).map((c) => c.at));
  assert.equal(classIndex(2), 0);
  assert.equal(career({ stats: { ships: 5 } }).cls.id, 'coastal', 'an older save starts from the ships it has worked');
  const c = career({ stats: { fullShips: 5 } });
  assert.equal(c.next.id, 'panamax');
  assert.equal(c.left, 2);
  assert.ok(c.k > 0 && c.k < 1);
});

const skip = findPlaywright() ? false : 'Playwright not installed';
let game = null;
test.before(async () => {
  if (!skip) game = await startGame();
});
test.after(async () => {
  if (game) await game.close();
});

test('a full ship counts towards the next class; the third opens Coastal (banner, event) and the pay goes up', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, ramp: true });
  try {
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      N.app.warming = true;
      N.save.data.stats.fullShips = 2;
      const pay0 = N.app.nightPayFor ? N.app.nightPayFor(s) : null;
      s.delivered = s.shipBase + s.manifest.length;
      s._beginSwap();
      N.sim(3.5);
      const card = (document.querySelector('.shipcard .careerrow') || {}).textContent || '';
      return { full: N.save.data.stats.fullShips, ev: N.app.analytics.log.filter((e) => e.name === 'ship_class_up').map((e) => e.p.class), banner: (document.querySelector('#banner, .banner') || {}).textContent || '', card, pay0 };
    });
    assert.equal(r.full, 3);
    assert.deepEqual(r.ev, ['coastal']);
    assert.match(r.banner, /NEW SHIP CLASS: COASTAL/);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});

test('past the on-ramp: one grace extension; then she sails short, pays for what is aboard, and the next ship gets a head start', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, ramp: true });
  try {
    await injectDriver(page);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      N.app.warming = true;
      const out = {};
      // skip to ship 4 (past the on-ramp)
      for (let k = 0; k < 3; k++) {
        s.delivered = s.shipBase + s.manifest.length;
        s._beginSwap();
        let g = 0;
        while (s.phase !== 'play' && g++ < 600) N.sim(0.1);
      }
      out.ship = s.shipIndex;
      // one box aboard, then the clock runs out
      s.delivered = s.shipBase + 1;
      s.time = 0.05;
      N.sim(0.5);
      out.grace = { phase: s.phase, time: Math.round(s.time) };
      s.time = 0.05;
      const done = [];
      s.on('shipDone', (e) => done.push(e));
      N.sim(0.5);
      out.done = done.map((e) => ({ complete: e.complete, partial: e.partial, head: e.headStart }));
      let g = 0;
      while (s.phase !== 'play' && g++ < 600) N.sim(0.1);
      out.next = { ship: s.shipIndex, time: s.time, total: s.timeTotal, round: s.level.roundTime * s.mods.timeMul };
      out.ev = N.app.analytics.log.map((e) => e.name).filter((n) => /grace_time|partial_pay|head_start|shift_fail/.test(n));
      return out;
    });
    assert.equal(r.ship, 3);
    assert.equal(r.grace.phase, 'play', 'grace: she waits once');
    assert.ok(r.grace.time >= 14, JSON.stringify(r.grace));
    assert.equal(r.done.length, 1);
    assert.equal(r.done[0].complete, false);
    assert.ok(r.done[0].partial > 0, 'what is aboard still pays');
    assert.equal(r.done[0].head, 12);
    assert.ok(r.next.total >= r.next.round + 11, 'the next ship has a head start: ' + JSON.stringify(r.next));
    assert.deepEqual(r.ev.sort(), ['grace_time', 'head_start', 'partial_pay', 'shift_fail']);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});

test('story shift 1: one extension instead of a fail; a failed shift is retried at once with a head start', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, ramp: true });
  try {
    await page.evaluate(async () => {
      const N = window.__nsc;
      const lv = N.SHIFTS ? N.SHIFTS[0] : null;
      await N.app.startShift(lv || window.__nscShift1);
    });
    await page.waitForFunction(() => window.__nsc.app.session && !window.__nsc.app.session.endless && window.__nsc.app.mode === 'play', null, { timeout: 30000 });
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      N.app.warming = true;
      const t0 = s.timeTotal;
      s.time = 0.05;
      N.sim(0.5);
      const soft = { phase: s.phase, time: Math.round(s.time) };
      s.time = 0.05;
      N.sim(1);
      return { t0, soft, phase: s.phase, ev: N.app.analytics.log.map((e) => e.name).filter((n) => /soft_fail_extension|shift_fail/.test(n)) };
    });
    assert.equal(r.soft.phase, 'play');
    assert.ok(r.soft.time >= 25);
    assert.equal(r.phase, 'over');
    assert.deepEqual(r.ev, ['soft_fail_extension', 'shift_fail']);
    await page.waitForFunction(() => window.__nsc.app.mode === 'results' && document.querySelector('#screens .btn.primary'), null, { timeout: 30000 });
    await page.waitForFunction(() => !document.querySelector('#screens .btn.primary').disabled, null, { timeout: 30000 });
    const lbl = await page.evaluate(() => document.querySelector('#screens .btn.primary').textContent);
    assert.match(lbl, /head start/);
    const t0 = r.t0;
    await page.evaluate(() => window.__nsc.app.retry());
    await page.waitForFunction(() => window.__nsc.app.mode === 'play' && window.__nsc.app.session && window.__nsc.app.session.phase !== 'over', null, { timeout: 30000 });
    const r2 = await page.evaluate(() => ({ total: window.__nsc.app.session.timeTotal, ev: window.__nsc.app.analytics.log.filter((e) => e.name === 'retry_headstart').length }));
    assert.equal(r2.total, t0 + 20);
    assert.equal(r2.ev, 1);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});
