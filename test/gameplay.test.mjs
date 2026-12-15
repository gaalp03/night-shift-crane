// Gameplay tests in a real (headless) browser: fixed-step physics and fail-forward. Needs Playwright
// (npm i -D playwright && npx playwright install chromium); skipped with a note when it is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, injectDriver, freshRun, findPlaywright } from './helpers/browser.mjs';

const skip = findPlaywright() ? false : 'Playwright not installed (npm i -D playwright && npx playwright install chromium)';
let game = null;
let page = null;

test.before(async () => {
  if (skip) return;
  game = await startGame();
  page = await game.open({ width: 640, height: 360 });
});
test.after(async () => {
  if (game) await game.close();
});

test('fixed step: the same scripted input gives the same landing at 30, 60 and 144 Hz', { skip, timeout: 300000 }, async () => {
  const run = (hz) =>
    page.evaluate(async (hz) => {
      const N = window.__nsc;
      // the page's own frame loop is held: only this script advances the game (no real-time frames
      // slipping in between the run's start and its inputs)
      N.app.warming = true;
      Object.assign(N.save.data.flags, { coach: 4, played: true, hud: 3, rookie: 5 });
      N.app.setMouseMode(false);
      N.app.setTouchMode(false, true);
      if (N.app.session) N.app.session.phase = 'over';
      N.app.weather.wind.x = N.app.weather.wind.z = 0; // (gusts are random: still air for the test)
      await N.app.startEndless(true, true, 4242);
      const s = N.app.session;
      const inp = N.input;
      const dt = 1 / hz;
      const frame = () => N.sim(dt, dt);
      // every phase lasts a whole number of frames at 30, 60 and 144 Hz alike (multiples of 1/6 s),
      // so each rate feeds the fixed 1/60 s physics exactly the same input on exactly the same steps
      const hold = (sec) => {
        const n = Math.round(sec * hz);
        for (let i = 0; i < n; i++) frame();
      };
      const box = s.rig.carry;
      const ship = s.ship;
      // (wind gusts are random and frame-driven weather: the test isolates the crane's own physics)
      s.windScale = 0;
      let cell = null;
      for (let r = ship.rows - 1; r >= 0 && !cell; r--) for (let b = ship.bays - 1; b >= 0 && !cell; b--) if (s._zoneOk(box, r, b) && !s._ruleProblem(box, r, b) && ship.height(r, b) === 0) cell = { r, b };
      const w = ship.localToWorld(ship.cellLocal(cell.r, cell.b, 0));
      inp.keys.add('KeyE');
      hold(1);
      inp.keys.delete('KeyE');
      s.setTarget(w.x, w.z, false);
      hold(5);
      inp.keys.add('KeyQ');
      hold(4); // (lowering past the deck just stops paying out: the box sits down)
      inp.keys.delete('KeyQ');
      hold(1);
      const spr = s.rig.sprPos.toArray();
      const seated = !!(s.seat && s.seat.seated);
      inp.fire('lock');
      frame();
      const at = { state: box.state, cell: box.cell ? [box.cell.r, box.cell.b, box.cell.t] : null, grade: box.grade, seated };
      hold(3);
      const later = { state: box.state, cell: box.cell ? [box.cell.r, box.cell.b, box.cell.t] : null, grade: box.grade, seated };
      N.app.warming = false;
      return { spr, at, later };
    }, hz);
  const r30 = await run(30);
  const r60 = await run(60);
  const r144 = await run(144);
  assert.ok(r60.at.seated, 'the script seats the box before releasing it');
  for (const [hz, r] of [
    [30, r30],
    [144, r144],
  ]) {
    assert.equal(r.at.state, 'locked', `${hz} Hz: the box locks`);
    assert.deepEqual(r.at.cell, r60.at.cell, `${hz} Hz: same cell as 60 Hz`);
    assert.equal(r.at.grade, r60.at.grade, `${hz} Hz: same grade as 60 Hz`);
    const d = Math.hypot(r.spr[0] - r60.spr[0], r.spr[1] - r60.spr[1], r.spr[2] - r60.spr[2]);
    // (the landing itself — cell, grade, lock — is identical; the spreader may differ by a few mm,
    // depending on the scenario's first box, far below anything the grading or the eye can tell)
    assert.ok(d < 0.01, `${hz} Hz: spreader within 1 cm of 60 Hz at release (${(d * 1000).toFixed(3)} mm)`);
  }
  for (const r of [r30, r60, r144]) assert.deepEqual(r.later, r.at, 'the result does not change after the release');
});

test('fail forward: a wrong bay pays a little (never zero), shows the way, and can be fixed at once', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 777);
  await page.waitForFunction(() => window.__nsc.app.mode === 'play', null, { timeout: 60000 });
  await injectDriver(page);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = Q.s();
    const ship = s.ship;
    const box = s.rig.carry;
    let wrong = null;
    for (let r = 0; r < ship.rows && !wrong; r++) for (let b = 0; b < ship.bays && !wrong; b++) if (!s._zoneOk(box, r, b) && ship.height(r, b) === 0) wrong = [r, b];
    if (!wrong) return { skip: true };
    const money0 = N.save.data.money;
    const ship0 = s.shipIndex;
    Q.hoistTo(6);
    const c = Q.cellWorld(wrong[0], wrong[1]);
    Q.goto(c[0], c[2], 0.1);
    Q.lowerUntil((s) => s.seat && s.seat.seated);
    N.sim(0.4);
    Q.press('Space');
    N.sim(1.5);
    const out = { misplaced: !!box.misplaced, counted: !!box.counted, paid: N.save.data.money - money0, hint: !!(N.app.coach.fix && N.app.coach.fix.cargo === box), pulse: s.guides.alert > 0, phase: s.phase, sameShip: s.shipIndex === ship0 };
    // retry straight away: lift it back out and set it where it belongs
    const p = box.mesh.getWorldPosition(new N.THREE.Vector3());
    Q.hoistTo(6);
    Q.goto(p.x, p.z, 0.08);
    Q.lowerUntil((s) => s.grab && s.grab.ready);
    Q.press('Space');
    N.sim(0.3);
    let right = null;
    for (let r = 0; r < ship.rows && !right; r++) for (let b = 0; b < ship.bays && !right; b++) if (s._zoneOk(box, r, b) && !s._ruleProblem(box, r, b)) right = [r, b];
    Q.hoistTo(7);
    const c2 = Q.cellWorld(right[0], right[1]);
    Q.goto(c2[0], c2[2], 0.1);
    Q.lowerUntil((s) => s.seat && s.seat.seated);
    N.sim(0.4);
    Q.press('Space');
    N.sim(1);
    out.fixed = !!box.counted && !box.misplaced;
    return out;
  });
  if (r.skip) return;
  assert.ok(r.misplaced && !r.counted, 'the wrong bay is flagged');
  assert.ok(r.paid > 0, `partial pay, not a silent zero (+$${r.paid})`);
  assert.ok(r.hint && r.pulse, 'an arrow shows the way and the right cells pulse');
  assert.ok(r.phase === 'play' && r.sameShip, 'no reset: same ship, still playing');
  assert.ok(r.fixed, 'moved to the right bay it counts');
});

test('fail forward: a box lost overboard is replaced on a later truck', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 31);
  await page.waitForFunction(() => window.__nsc.app.mode === 'play', null, { timeout: 60000 });
  await injectDriver(page);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = Q.s();
    const box = s.rig.carry;
    const len0 = s.manifest.length;
    Q.hoistTo(5);
    Q.goto(s.ship.origin.x + s.ship.halfBeam + 3.5, 0, 0.3);
    Q.press('Space');
    N.sim(8);
    return { lost: !!box.lost, grew: s.manifest.length - len0, phase: s.phase };
  });
  assert.ok(r.lost, 'the box went into the water');
  assert.equal(r.grew, 1, 'a replacement joins the manifest');
  assert.ok(r.phase === 'play' || r.phase === 'swap', 'the shift carries on');
});

test('no slot aboard: a carried box with nowhere to go is never a silent dead end (it goes back ashore)', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 4242);
  await page.waitForFunction(() => window.__nsc.app.mode === 'play', null, { timeout: 60000 });
  await injectDriver(page);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = Q.s();
    const box = s.rig.carry;
    if (!box) return { err: 'nothing on the hook' };
    // force the state: every cell aboard is full for this box
    const rule = s._ruleProblem.bind(s);
    s._ruleProblem = (c, r, b) => (c === box ? 'full' : rule(c, r, b));
    const quota0 = s.hud().quota;
    Q.hoistTo(6);
    N.sim(2);
    const coach = document.getElementById('coach').textContent;
    const toast = document.getElementById('toasts').textContent;
    const out = { coach, toast, flagged: s.noSlotCargo === box && !!box.returning, arrow: !!s.guideSlot, quota0 };
    // a collector comes to lane 2
    let g = 0;
    const l2 = s.lanes[1];
    while (!(l2.truck && l2.truck.parked && l2.truck.purpose === 'collect' && !l2.truck.cargo) && g++ < 600) N.sim(0.1);
    out.collector = !!(l2.truck && l2.truck.parked && l2.truck.purpose === 'collect');
    if (!out.collector) return out;
    out.arrowAtTruck = Math.hypot(s.guideSlot.x - l2.truck.bedCenter(box.hy, new N.THREE.Vector3()).x, s.guideSlot.z - l2.truck.bedCenter(box.hy, new N.THREE.Vector3()).z) < 0.5;
    // take it there and let go
    const bed = l2.truck.bedCenter(box.hy, new N.THREE.Vector3());
    Q.goto(bed.x, bed.z, 0.1);
    Q.lowerUntil((s) => s.seat && s.seat.seated);
    out.seatValid = !!(s.seat && s.seat.valid);
    out.coachAtTruck = document.getElementById('coach').textContent;
    // (let it settle on the bed before letting go, as a player would)
    for (let i = 0; i < 90 && !(s.seat && s.seat.seated && s.seat.valid); i++) N.sim(1 / 30);
    N.sim(0.3);
    Q.press('Space');
    N.sim(1);
    out.returned = !!box.returned && !!box.counted && !!(box.spec && box.spec.returned);
    out.free = s.rig.carry !== box;
    out.phase = s.phase;
    out.quota1 = s.hud().quota;
    out.stillFlagged = s.noSlotCargo === box;
    s._ruleProblem = rule;
    // and the shift carries on: the next box can be picked up
    N.sim(20);
    out.after = s.phase;
    return out;
  });
  assert.ok(!r.err, r.err);
  assert.ok(r.flagged, 'the box is flagged to go back ashore: ' + JSON.stringify(r));
  assert.match(r.coach, /RETURN/, 'the coach says what to do (not silent)');
  assert.match(r.toast, /No space aboard/, 'a toast explains why');
  assert.ok(r.arrow, 'an arrow points somewhere');
  assert.ok(r.collector, 'a collector truck parks in lane 2');
  assert.ok(r.arrowAtTruck, 'the arrow points at the collector bed');
  assert.ok(r.seatValid, 'the collector bed is a legal drop for it');
  assert.match(r.coachAtTruck, /DROP|RETURN/);
  assert.ok(r.returned, 'the truck takes it back: counted and off the list');
  assert.ok(r.free && !r.stillFlagged, 'the hook is free again');
  assert.equal(r.quota1, r.quota0 - 1, 'the returned box leaves the ship quota');
  assert.ok(r.phase === 'play' || r.phase === 'swap', 'still playing');
  assert.ok(r.after === 'play' || r.after === 'swap', 'the shift goes on');
});

test('mobile: the pre-hooked crate is not penalised while waiting for the first input', { skip, timeout: 300000 }, async () => {
  // (first launch on a phone: Manual from the first frame, the crate waiting on the hook)
  const m = await game.open({ mobile: true });
  const r = await m.evaluate(async () => {
    await new Promise((ok) => setTimeout(ok, 2500));
    const s = window.__nsc.app.session;
    const d = document.querySelector('#touch .tbtn.lock').getBoundingClientRect();
    return { rough: s.stats.rough, score: s.score, carry: !!s.rig.carry, toasts: document.getElementById('toasts').textContent, bursts: document.getElementById('bursts').textContent, drop: { bottom: d.bottom, cx: d.left + d.width / 2, W: innerWidth, H: innerHeight } };
  });
  assert.ok(r.drop.bottom > r.drop.H - 220 && r.drop.bottom <= r.drop.H, 'the grab / drop button sits on screen, at the bottom: ' + JSON.stringify(r.drop));
  assert.equal(r.rough, 0, 'no rough-handling penalty');
  assert.ok(r.score >= 0, 'no points taken');
  assert.ok(!/rough|BONG|CLANG|WHAM|KLONK|CRUNCH/i.test(r.toasts + r.bursts), 'no penalty toast or clang burst: ' + r.toasts + ' / ' + r.bursts);
  assert.ok(r.carry, 'the crate is still waiting on the hook');
  assert.deepEqual(m.errors, []);
  await m.context().close();
});

test('no page errors during the gameplay tests', { skip }, () => {
  assert.deepEqual(page.errors, []);
});

test('ship change: the next ship\'s first truck rolls in while she comes alongside (no idle wait)', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 2024);
  await page.waitForFunction(() => window.__nsc.app.mode === 'play', null, { timeout: 60000 });
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.app.warming = true;
    N.sim(25); // the next ship gets built while this one is worked
    const prebuilt = !!s._nextShip;
    N.sim(s.time + 0.3); // this one sails
    const old = new Set(s.trucks); // (her trucks leave; only a new one counts)
    let truck = false;
    let t = 0;
    while (s.phase === 'swap' && t < 12) {
      N.sim(0.25);
      t += 0.25;
      if (s.trucks.some((tr) => !old.has(tr) && tr.cargo)) truck = true;
    }
    N.app.warming = false;
    return { prebuilt, truck, swapLasted: t };
  });
  assert.ok(r.prebuilt, 'the next ship was prebuilt');
  assert.ok(r.truck, 'a truck with her first box arrives during the swap: ' + JSON.stringify(r));
});
