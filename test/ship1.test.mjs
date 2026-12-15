// 2.22: ship 1 always finishes. A box lost in the water or left on the quay never stops her sailing
// full, ship_1_complete and first_ship_done fire every time, and the first minutes pay off loudly:
// first_lock (seconds since the first input), LOCK xN, a hurry pulse under 20 s, ship_1_departure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, injectDriver, findPlaywright } from './helpers/browser.mjs';

const skip = findPlaywright() ? false : 'Playwright not installed';
let game = null;
test.before(async () => {
  if (!skip) game = await startGame();
});
test.after(async () => {
  if (game) await game.close();
});

/** Load ship 1 box by box; the first box goes `first` ('water' | 'quay' | 'slot'). */
async function playShip1(page, first) {
  return page.evaluate((first) => {
    const N = window.__nsc;
    const s = Q.s();
    N.app.warming = true;
    const done = [];
    s.on('shipDone', (e) => done.push({ n: e.n, complete: e.complete, placed: e.placed, quota: e.quota }));
    Q.press('Space');
    N.sim(2);
    for (let k = 0; k < 8 && s.shipIndex === 0 && s.phase === 'play'; k++) {
      let g = 0;
      while (!(s.lanes[0].truck && s.lanes[0].truck.parked && s.lanes[0].truck.cargo) && g++ < 300 && s.phase === 'play') N.sim(0.1);
      if (s.phase !== 'play') break;
      const p = s.lanes[0].truck.cargo.mesh.getWorldPosition(new N.THREE.Vector3());
      Q.hoistTo(7);
      Q.goto(p.x, p.z, 0.08);
      Q.lowerUntil((s) => s.grab && s.grab.ready);
      Q.press('Space');
      N.sim(0.3);
      Q.hoistTo(6);
      if (!s.rig.carry) continue;
      if (k === 0 && first === 'quay') {
        Q.goto(p.x - 6, p.z + 4, 0.3);
        Q.press('Space');
        N.sim(6);
        continue;
      }
      if (k === 0 && first === 'water') {
        Q.goto(s.ship.origin.x + s.ship.halfBeam + 3.5, 0, 0.3);
        Q.press('Space');
        N.sim(6);
        continue;
      }
      const slot = s.guideSlot.clone();
      Q.goto(slot.x, slot.z, 0.2);
      Q.lowerUntil((s) => !s.rig.carry || (s.seat && s.seat.seated), 12);
      if (s.rig.carry) Q.press('Space');
      N.sim(3);
    }
    let g = 0;
    while (s.shipIndex === 0 && g++ < 300) N.sim(0.2);
    const log = N.app.analytics.log;
    return {
      done,
      ev: log.map((e) => e.name).filter((n) => /^(ship_1_|first_ship_done|first_lock|shift_fail)/.test(n)),
      lock: (log.find((e) => e.name === 'first_lock') || {}).p,
    };
  }, first);
}

for (const first of ['water', 'quay']) {
  test(`ship 1 sails full after its first box goes ${first === 'water' ? 'into the water' : 'down on the quay'}`, { skip, timeout: 300000 }, async () => {
    const page = await game.open({ width: 1280, height: 720, ramp: true });
    try {
      await injectDriver(page);
      // (a real key: the first input the funnel counts from)
      await page.keyboard.press('ArrowLeft');
      const r = await playShip1(page, first);
      assert.equal(r.done.length, 1, JSON.stringify(r));
      assert.equal(r.done[0].complete, true, JSON.stringify(r));
      assert.equal(r.done[0].placed, r.done[0].quota);
      assert.equal(r.done[0].quota, 3);
      for (const n of ['first_lock', 'ship_1_complete', 'ship_1_departure', 'first_ship_done']) assert.ok(r.ev.includes(n), n + ': ' + JSON.stringify(r.ev));
      assert.ok(!r.ev.includes('shift_fail'), JSON.stringify(r.ev));
      assert.ok(typeof r.lock.sec_since_first_input === 'number' && r.lock.sec_since_first_input >= 0 && r.lock.sec_since_first_input < 60, JSON.stringify(r.lock));
      assert.deepEqual(page.errors, []);
    } finally {
      await page.context().close().catch(() => {});
    }
  });
}

test('the first minute: LOCK xN pops, the clock and the next unlock in view, a hurry pulse under 20 s', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 390, height: 844, mobile: true, viewport: { width: 390, height: 844 }, ramp: true });
  try {
    await injectDriver(page);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = Q.s();
      N.app.warming = true;
      Q.press('Space');
      N.sim(6);
      const out = {};
      out.pop = (document.querySelector('#lockpop') || {}).textContent || '';
      const bar = document.querySelector('#earlybar');
      out.bar = bar ? bar.textContent : '';
      const rb = bar && bar.getBoundingClientRect();
      out.inView = !!rb && rb.left >= 0 && rb.right <= innerWidth && rb.top >= 0;
      out.hurry0 = document.body.classList.contains('hurry');
      s.time = 15;
      N.sim(0.2);
      out.hurry1 = document.body.classList.contains('hurry') && bar.classList.contains('hurry');
      return out;
    });
    assert.match(r.pop, /LOCKED!/);
    assert.match(r.bar, /\d:\d\d.*SPEED BONUS.*NEXT: FREE/);
    assert.ok(r.inView);
    assert.equal(r.hurry0, false);
    assert.equal(r.hurry1, true);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});
