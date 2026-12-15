// 2.21: the first three ships of a night are the on-ramp. Ship 1 is three plain boxes and cannot be
// lost (its clock waits), ships 2-3 have time to spare and one free extension, a box let go near its
// marked slot lands there; the first two ships ever each hand over a free upgrade.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, injectDriver, findPlaywright } from './helpers/browser.mjs';
import { endlessShip } from '../src/game/levels.js';

const skip = findPlaywright() ? false : 'Playwright not installed';
let game = null;
test.before(async () => {
  if (!skip) game = await startGame();
});
test.after(async () => {
  if (game) await game.close();
});

test('the ramp: ship 1 is three plain boxes, ships 2-3 four with time to spare, the real night from ship 4', () => {
  for (const seed of [1, 7, 42, 999, 123456]) {
    const s1 = endlessShip(0, seed);
    assert.equal(s1.manifest.length, 3);
    assert.ok(s1.manifest.every((m) => m.type === 'std' && !m.check && !m.discharge), JSON.stringify(s1.manifest));
    assert.equal(s1.preload.length, 0);
    assert.ok(s1.roundTime >= 150);
    for (const n of [1, 2]) {
      const d = endlessShip(n, seed);
      assert.equal(d.manifest.length, 4);
      assert.ok(d.manifest.every((m) => !m.check && !m.discharge && m.type !== 'long' && m.type !== 'hazmat'), JSON.stringify(d.manifest));
      assert.ok(d.roundTime >= 100, 'ship ' + (n + 1) + ': ' + d.roundTime);
      assert.ok(d.preload.every((p) => !p.discharge));
    }
    const s4 = endlessShip(3, seed);
    assert.ok(s4.roundTime < endlessShip(2, seed).roundTime);
  }
});

test('ship 1 cannot fail: a 75 s clock that waits three times, then she sails (and counts); ship 2 gets extra time once, then sails', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, ramp: true });
  try {
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      const out = {};
      N.app.warming = true;
      N.sim(0.5);
      out.t0 = s.timeTotal;
      for (let i = 0; i < 3; i++) {
        s.time = 0.05;
        N.sim(1);
      }
      out.s1 = { phase: s.phase, ship: s.shipIndex, time: s.time };
      // (after its extensions ship 1 sails anyway, and it still counts: ship_1_complete)
      s.time = 0.05;
      N.sim(1);
      out.s1end = { phase: s.phase, ev: N.app.analytics.log.map((e) => e.name).filter((n) => /ship_1|first_ship/.test(n)) };
      let g = 0;
      while ((s.shipIndex !== 1 || s.phase !== 'play') && g++ < 600) N.sim(0.1);
      s.time = 0.05;
      N.sim(1);
      out.s2a = { ship: s.shipIndex, phase: s.phase, time: s.time };
      s.time = 0.05;
      N.sim(1);
      out.s2b = { ship: s.shipIndex, phase: s.phase };
      return out;
    });
    assert.equal(r.s1.ship, 0);
    assert.equal(r.s1.phase, 'play');
    assert.equal(r.t0, 75, 'ship 1 has a short clock');
    assert.ok(r.s1.time > 20, 'ship 1 waits: ' + r.s1.time);
    assert.equal(r.s1end.phase, 'swap');
    assert.deepEqual(r.s1end.ev, ['ship_1_complete', 'ship_1_departure', 'first_ship_done']);
    assert.equal(r.s2a.ship, 1);
    assert.ok(r.s2a.time > 30, 'ship 2: extra time ' + r.s2a.time);
    assert.ok(r.s2b.phase !== 'play' || r.s2b.ship !== 1, 'then she sails: ' + JSON.stringify(r.s2b));
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});

test('a new player: one line for the first action; two locks give a free upgrade, then ships 1 and 2 each another', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, ramp: true });
  try {
    await injectDriver(page);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      const d = N.save.data;
      const out = { hint: (document.querySelector('#jobline .j2.first') || {}).textContent || '' };
      N.app.warming = true;
      N.sim(0.5);
      const up0 = { ...d.upgrades };
      Q.press('Space');
      N.sim(1);
      out.hintGone = !!N.save.data.flags.firstDrop;
      out.next = (document.querySelector('#jobline .j3') || {}).textContent || '';
      // two boxes locked (the first one just went down): the first free upgrade, inside the first half minute
      out.after1lock = { ...d.upgrades };
      const c = s.cargos[0];
      s.emit('placed', { cargo: c, pts: 40, grade: 'good' });
      N.sim(2);
      out.after2locks = { ...d.upgrades };
      out.bar = (document.querySelector('#earlybar .eb-n') || {}).textContent || '';
      s._beginSwap({ timeout: true });
      N.sim(3);
      out.after1 = { ...d.upgrades };
      let g = 0;
      while ((s.shipIndex !== 1 || s.phase !== 'play') && g++ < 600) N.sim(0.1);
      s._beginSwap({ timeout: true });
      N.sim(4);
      out.after2 = { ...d.upgrades };
      out.up0 = up0;
      out.ev = N.app.analytics.log.filter((e) => e.name === 'upgrade_bought').map((e) => e.p.id);
      return out;
    });
    assert.match(r.hint, /SPACE.*box/);
    assert.ok(r.hintGone);
    assert.match(r.next, /Lock 2 boxes: free Magnet Assist/i);
    assert.equal((r.after1lock.magnet || 0) - (r.up0.magnet || 0), 0, JSON.stringify(r));
    assert.equal((r.after2locks.magnet || 0) - (r.up0.magnet || 0), 1, JSON.stringify(r));
    assert.match(r.bar, /NEXT: FREE DRIVE MOTORS/);
    assert.equal((r.after1.trolley || 0) - (r.up0.trolley || 0), 1, JSON.stringify(r));
    assert.equal((r.after2.sway || 0) - (r.up0.sway || 0), 1, JSON.stringify(r));
    assert.deepEqual(r.ev, ['magnet', 'trolley', 'sway']);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});

test('an early ship forgives: a box let go ~1.8 m off its marked slot (and 2 m up) lands in it, even with the snap assist off', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, ramp: true });
  try {
    await injectDriver(page);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = Q.s();
      N.app.warming = true;
      s.snapK = () => 0;
      Q.press('Space');
      N.sim(1.5);
      let g = 0;
      while (!(s.lanes[0].truck && s.lanes[0].truck.parked && s.lanes[0].truck.cargo) && g++ < 200) N.sim(0.1);
      const box = s.lanes[0].truck.cargo;
      const p = box.mesh.getWorldPosition(new N.THREE.Vector3());
      Q.hoistTo(7);
      Q.goto(p.x, p.z, 0.08);
      Q.lowerUntil((s) => s.grab && s.grab.ready);
      Q.press('Space');
      N.sim(0.3);
      Q.hoistTo(5);
      N.sim(0.5);
      if (!s.rig.carry) return { carry: false };
      s.rookieLeft = 0;
      s.refreshMods();
      s.mods = { ...s.mods, assist: 0 };
      const slot = s.guideSlot.clone();
      const cell = { ...s.guideCell };
      Q.goto(slot.x + 1.3, slot.z + 1.2, 0.15);
      N.sim(0.3);
      const V = new N.THREE.Vector3();
      Q.lowerUntil(() => s.rig.bottomWorld(V).y - (slot.y - s.rig.carry.hy) < 2, 20);
      const c = s.rig.carry;
      // (the marked slot is the legal one nearest the box: read it as the box is let go)
      Object.assign(cell, s.guideCell);
      const off = Math.hypot(s.rig.bottomWorld(V).x - slot.x, V.z - slot.z);
      Q.press('Space');
      N.sim(0.5);
      return { carry: true, off, state: c.state, cell: c.cell ? { r: c.cell.r, b: c.cell.b } : null, want: cell };
    });
    assert.ok(r.carry, 'got a box');
    assert.ok(r.off > 1.2, 'it was off the slot: ' + r.off);
    assert.equal(r.state, 'locked', JSON.stringify(r));
    assert.deepEqual(r.cell, r.want);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close().catch(() => {});
  }
});
