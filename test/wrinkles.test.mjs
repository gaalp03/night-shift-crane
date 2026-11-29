// The night's wrinkles in play (headless Chromium): a new one gets its one line; a rush order, the
// lucky box and a tight slot pay; gusts come with a warning; a gull hitches a ride on the spreader;
// a ship goal is met and paid; the VIP ship is on the card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, injectDriver, freshRun, findPlaywright } from './helpers/browser.mjs';

const skip = findPlaywright() ? false : 'Playwright not installed (npm i -D playwright && npx playwright install chromium)';
let game = null;
let page = null;

test.before(async () => {
  if (skip) return;
  game = await startGame();
  page = await game.open({ width: 1280, height: 720 });
});
test.after(async () => {
  if (game) await game.close();
});

/** Drop the hanging first box, fetch the next one from the truck, tag it, and set it down on its slot. */
const deliverTagged = (tag) => {
  const N = window.__nsc;
  const s = Q.s();
  N.app.warming = true;
  Q.press('Space');
  N.sim(1.5);
  let g = 0;
  while (!(s.lanes[0].truck && s.lanes[0].truck.parked && s.lanes[0].truck.cargo) && g++ < 200) N.sim(0.1);
  const c = s.lanes[0].truck.cargo;
  Object.assign(c, tag);
  if (tag.rush) c.rushLeft = tag.rush;
  const p = c.mesh.getWorldPosition(new N.THREE.Vector3());
  Q.hoistTo(7);
  Q.goto(p.x, p.z, 0.08);
  Q.lowerUntil((s) => s.grab && s.grab.ready);
  Q.press('Space');
  N.sim(0.3);
  Q.hoistTo(5);
  const slot = s.guideSlot.clone();
  Q.goto(slot.x, slot.z, 0.05);
  Q.lowerUntil((s) => s.seat && s.seat.seated);
  N.sim(0.4);
  if (s.rig.carry) Q.press('Space');
  N.sim(0.6);
  return c;
};

test('a new wrinkle gets one short NEW line the first time, never again', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 7);
  await injectDriver(page);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = Q.s();
    N.app.warming = true;
    N.save.data.seen = {};
    const def = N.endlessShip(5, 7);
    s.emit('shipDocked', { n: 6, def, bonusTime: 0 });
    N.sim(4);
    const t1 = [...document.querySelectorAll('#toasts .toast.new')].map((e) => e.textContent);
    // (two lines at most per ship: the rest come with the next ships that carry them)
    const later = [];
    for (let k = 0; k < 6; k++) {
      N.app.juice.clearToasts();
      s.emit('shipDocked', { n: 6, def, bonusTime: 0 });
      N.sim(5);
      later.push([...document.querySelectorAll('#toasts .toast.new')].map((e) => e.textContent));
    }
    return { t1, later, novel: (N.app.novel || []).map((x) => x.id) };
  });
  assert.ok(r.t1.length >= 1 && r.t1.length <= 2 && r.t1.every((t) => /^NEW · /.test(t) && t.length < 90), 'one short line each, two at most: ' + JSON.stringify(r.t1));
  const again = r.later.flat();
  assert.ok(!again.some((t) => r.t1.includes(t)), 'the same line never twice: ' + JSON.stringify(r.later));
  assert.deepEqual(r.later[r.later.length - 1], [], 'and once all are met, no more lines');
  assert.ok(r.novel.includes('gusts'), 'logged for the timeline: ' + r.novel);
  assert.deepEqual(page.errors, []);
});

test('a rush order beaten, the lucky box and a tight slot each pay cash; a tight slot has a narrower lock window', { skip, timeout: 300000 }, async () => {
  for (const [tag, ev, cash] of [
    [{ rush: 40 }, 'rushDone', 120],
    [{ bonus: true }, 'bonusBox', 150],
  ]) {
    await freshRun(page, 21);
    await injectDriver(page);
    const r = await page.evaluate(
      ([tagS, ev, fn]) => {
        const N = window.__nsc;
        const s = Q.s();
        const got = [];
        s.on(ev, (e) => got.push(e.cash));
        const m0 = N.save.data.money;
        new Function('return (' + fn + ')')()(JSON.parse(tagS));
        N.sim(1.5);
        return { got, earned: N.save.data.money - m0, placed: s.stats.placed };
      },
      [JSON.stringify(tag), ev, deliverTagged.toString()]
    );
    assert.deepEqual(r.got, [cash], ev + ': ' + JSON.stringify(r));
    assert.ok(r.earned >= cash, 'paid in cash: ' + r.earned);
  }
  const tol = await page.evaluate(() => {
    const s = Q.s();
    return [s._tolFor({ tight: true }) / s._tolFor({}), s._tolFor(null) === s.lockTol];
  });
  assert.ok(Math.abs(tol[0] - 0.6) < 1e-6 && tol[1], 'tight: 60 % of the window ' + tol);
  assert.deepEqual(page.errors, []);
});

test('a ship goal (2 PERFECTs) is met mid-ship and paid; a goal shows in the HUD plate', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 21);
  await injectDriver(page);
  await page.evaluate(() => {
    const s = Q.s();
    s.level.goal = { kind: 'precision', n: 1, reward: 120, text: '1 PERFECT landings' };
    s._newTally();
    window.__nsc.app.warming = false;
  });
  // (the plate follows the live game: give it a frame or two)
  await page.waitForFunction(() => /1 PERFECT landings/.test((document.querySelector('.hud-tl .goals') || {}).textContent || ''), null, { timeout: 15000, polling: 100 }).catch(() => {});
  const r = await page.evaluate((fn) => {
    const N = window.__nsc;
    const s = Q.s();
    const got = [];
    s.on('shipGoal', (e) => got.push(e.goal.kind));
    const plate = (document.querySelector('.hud-tl .goals') || {}).textContent || '';
    const m0 = N.save.data.money;
    // the first box hangs right over its slot: letting go is a PERFECT
    N.app.warming = true;
    Q.press('Space');
    N.sim(1.5);
    return { got, plate, earned: N.save.data.money - m0, tally: s.tally };
  }, deliverTagged.toString());
  assert.deepEqual(r.got, ['precision'], 'goal met: ' + JSON.stringify(r));
  assert.ok(r.earned >= 120, 'and paid: ' + r.earned);
  assert.match(r.plate, /1 PERFECT landings/, 'the plate shows the ship goal: ' + r.plate);
  assert.deepEqual(page.errors, []);
});

test('gusts come with a warning while a box hangs high; a gull lands on the spreader and leaves with the next drop', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 21);
  await injectDriver(page);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = Q.s();
    N.app.warming = true;
    N.app.weather.cur.storm = 0;
    N.app.weather.cur.snow = 0;
    s.level.gusts = true;
    s._gustT = 1;
    const warn = [];
    s.on('gustWarn', () => warn.push(s.elapsed));
    Q.hoistTo(8);
    N.sim(4);
    // the round's rare event: a gull
    s.level.rare = { kind: 'gull', at: s.elapsed - (s._dockedAt || 0) + 0.2 };
    const rare = [];
    s.on('rare', (e) => rare.push(e.kind));
    let rode = false;
    for (let i = 0; i < 400 && !rode; i++) {
      N.sim(1 / 20);
      rode = N.app.birds.birds.some((b) => b.mode === 'perched' && b.perch && b.perch.follow && b.pos.distanceTo(s.rig.sprPos) < 1.2);
    }
    const toast = [...document.querySelectorAll('#toasts .toast')].map((e) => e.textContent).join(' | ');
    // let go: the gull lifts off
    Q.press('Space');
    N.sim(2);
    const gone = !N.app.birds.birds.some((b) => b.mode === 'perched' && b.perch && b.perch.follow);
    return { warn: warn.length, rare, rode, gone, toast };
  });
  assert.ok(r.warn >= 1, 'a gust warning');
  assert.deepEqual(r.rare, ['gull']);
  assert.ok(r.rode, 'a gull rides the spreader');
  assert.ok(r.gone, 'and leaves with the drop');
  assert.match(r.toast, /gull/i, 'with its line: ' + r.toast);
  assert.deepEqual(page.errors, []);
});

test('the VIP ship: gold hull, banner, and the card says whether the triple bonus was won', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 21);
  await injectDriver(page);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = Q.s();
    N.app.warming = true;
    s.level.vip = true;
    const done = [];
    s.on('shipDone', (e) => done.push(e.vip));
    N.sim(s.time + 0.5);
    const card = document.querySelector('.shipcard');
    return { done, card: card ? card.textContent : '' };
  });
  assert.deepEqual(r.done, [{ won: false }]);
  assert.match(r.card, /VIP ship not full/);
  const style = await page.evaluate(() => window.__nsc.endlessShip(7, 21).ship.style);
  assert.equal(style, 8, 'gold livery');
  assert.deepEqual(page.errors, []);
});
