// Before Basic Launch: the opening box always lands (a wide catch around the slot it hung over, that
// box only), and the three launch numbers are tracked (first ship done, session length, D1 split by
// whether the player ever finished a ship).
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, injectDriver, findPlaywright } from './helpers/browser.mjs';

const skip = findPlaywright() ? false : 'Playwright not installed (npm i -D playwright && npx playwright install chromium)';
let game = null;

test.before(async () => {
  if (!skip) game = await startGame();
});
test.after(async () => {
  if (game) await game.close();
});

async function withPage(opts, fn) {
  const page = await game.open(opts);
  try {
    await fn(page);
  } finally {
    await page
      .context()
      .close()
      .catch(() => {});
  }
}

test('the opening box: carried 2.5 m off its slot and lifted 2 m, let go — it still lands in its slot, PERFECT; far away it falls like any box', { skip, timeout: 300000 }, async () => {
  await withPage({ width: 1280, height: 720 }, async (page) => {
    await injectDriver(page);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      N.app.warming = true;
      N.sim(0.5);
      const c = s.prehooked;
      const cell = { ...s._prehookCell };
      const out = { had: !!c };
      // off to the side and up
      const x0 = s.rig.x;
      const z0 = s.rig.z;
      Q.goto(x0 - 2.3, z0 + 0.9, 0.15);
      Q.hoistTo(s.rig.rope - 2);
      out.off = Math.hypot(s.rig.x - x0, s.rig.z - z0);
      let first = false;
      s.on('firstPerfect', () => (first = true));
      Q.press('Space');
      N.sim(0.5);
      out.state = c.state;
      out.cell = c.cell ? { r: c.cell.r, b: c.cell.b } : null;
      out.want = { r: cell.r, b: cell.b };
      out.grade = c.grade;
      out.first = first;
      out.perfect = s.stats.perfect;
      return out;
    });
    assert.ok(r.had, 'a box hangs at the start');
    assert.ok(r.off > 2, 'it was carried off its slot: ' + r.off.toFixed(2));
    assert.equal(r.state, 'locked');
    assert.deepEqual(r.cell, r.want, 'in the slot it hung over');
    assert.equal(r.grade, 'perfect');
    assert.ok(r.first, 'the first-box moment');
    assert.deepEqual(page.errors, []);
  });
  await withPage({ width: 1280, height: 720 }, async (page) => {
    await injectDriver(page);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      N.app.warming = true;
      N.sim(0.5);
      const c = s.prehooked;
      Q.goto(s.rig.x - 7, s.rig.z, 0.2);
      Q.press('Space');
      N.sim(0.3);
      return { state: c.state, opening: !!s._openingSeat };
    });
    assert.notEqual(r.state, 'locked', 'far from its slot it is not caught: ' + r.state);
    assert.deepEqual(page.errors, []);
  });
});

test('launch numbers: the first ship done is tracked once; loads, return days and the session end say whether the player ever finished a ship', { skip, timeout: 300000 }, async () => {
  await withPage({ width: 1280, height: 720 }, async (page) => {
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      const A = N.app.analytics;
      N.app.warming = true;
      N.sim(0.5);
      const loaded = A.log.find((e) => e.name === 'game_loaded');
      s.time = 0.1;
      N.sim(1);
      const done = A.log.filter((e) => e.name === 'first_ship_done');
      // the next ship: not tracked again
      let g = 0;
      while (s.phase !== 'play' && g++ < 400) N.sim(0.1);
      s.time = 0.1;
      N.sim(1);
      window.dispatchEvent(new Event('pagehide'));
      const end = A.log.find((e) => e.name === 'session_end');
      return { loaded: loaded && loaded.p, done: done.map((e) => e.p), again: A.log.filter((e) => e.name === 'first_ship_done').length, end: end && end.p };
    });
    assert.ok(r.loaded && r.loaded.ship1 === 0 && r.loaded.first === 1, 'a first load, no ship yet: ' + JSON.stringify(r.loaded));
    assert.equal(r.done.length, 1);
    assert.ok('complete' in r.done[0] && 'placed' in r.done[0] && 'quota' in r.done[0], JSON.stringify(r.done[0]));
    assert.equal(r.again, 1, 'once');
    assert.ok(r.end && r.end.ship1 === 1 && r.end.duration_s >= 0, 'session end with the split: ' + JSON.stringify(r.end));
    assert.deepEqual(page.errors, []);
  });
});
