// Every control is shown at the moment it is needed, with the key or button of the device in use
// (keyboard, touch pad, gamepad): MOVE, LOWER, GRAB, HOIST, DROP — until the player has used it; the
// view and the horn once, at a calm moment. (headless Chromium)
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, injectDriver, freshRun, findPlaywright } from './helpers/browser.mjs';

const skip = findPlaywright() ? false : 'Playwright not installed (npm i -D playwright && npx playwright install chromium)';
let game = null;

test.before(async () => {
  if (!skip) game = await startGame();
});
test.after(async () => {
  if (game) await game.close();
});

/** Walk one box from the truck to its slot by hand, reading the coach at each moment. */
const walk = (scheme) => {
  const N = window.__nsc;
  const s = Q.s();
  const A = N.app;
  A.warming = true;
  const f = N.save.data.flags;
  delete f.usedAll;
  f.used = {};
  f.coach = 2; // (past the first box; the hoist is the player's from here)
  N.save.data.stats.placed = 0; // (a new player: a veteran's save counts the basics as known)
  if (scheme === 'gamepad') N.input.lastDevice = 'gamepad';
  const read = () => {
    A.coach.update(s, 0);
    const el = document.querySelector('#coach .coachpill');
    return { word: el ? el.textContent.replace(/\s+/g, ' ').trim() : '', html: el ? el.innerHTML : '', hand: document.querySelector('.ghand.on.tap') ? 'tap' : '' };
  };
  // drop the hanging first box without counting it, then wait for the next on the truck
  Q.press('Space');
  N.sim(1.5);
  f.used = {};
  let g = 0;
  while (!(s.lanes[0].truck && s.lanes[0].truck.parked && s.lanes[0].truck.cargo) && g++ < 200) N.sim(0.1);
  const out = {};
  // sitting low, far from the box: hoist first
  Q.lowerUntil((s) => s.altitude < 1.5 || s.rig.rope > 18);
  out.hoist = read();
  Q.hoistTo(7);
  f.used = {};
  out.move = read();
  const p = s.lanes[0].truck.cargo.mesh.getWorldPosition(new N.THREE.Vector3());
  Q.goto(p.x, p.z, 0.08);
  out.lower = read();
  Q.lowerUntil((s) => s.grab && s.grab.ready);
  out.grab = read();
  // the player grabs it (counted), then carries it over and down to its slot
  Q.press('Space');
  N.sim(0.3);
  Q.hoistTo(6);
  const slot = s.guideSlot.clone();
  // (no snap assist here: it would set the box down by itself, and the DROP moment is the point)
  const keep = s.shipIndex;
  s.shipIndex = 5;
  Q.goto(slot.x, slot.z, 0.05);
  Q.lowerUntil((s) => s.seat && s.seat.seated);
  N.sim(0.3);
  out.drop = read();
  s.shipIndex = keep;
  // a control used twice is known: no more hint for it
  A.coach.onUse('drop', A.coach.scheme());
  A.coach.onUse('drop', A.coach.scheme());
  out.dropKnown = read();
  out.scheme = A.coach.scheme();
  return out;
};

test('keyboard: MOVE (WASD and arrows), LOWER (Q), GRAB (SPACE), HOIST (E), DROP (SPACE) — each when it is needed, until known', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720 });
  try {
    await freshRun(page, 21);
    await injectDriver(page);
    const r = await page.evaluate(walk, 'keys');
    assert.equal(r.scheme, 'keys');
    assert.match(r.move.word, /W\s*A\s*S\s*D.*←.*→.*↑.*↓.*MOVE/, 'move: ' + r.move.word);
    assert.match(r.lower.word, /Q\s*LOWER/, 'lower with Q (the down arrow is the gantry): ' + r.lower.word);
    assert.ok(!/↓/.test(r.lower.word), 'no arrow on LOWER');
    assert.match(r.grab.word, /SPACE\s*GRAB/, 'grab: ' + r.grab.word);
    assert.match(r.hoist.word, /E\s*HOIST/, 'hoist: ' + r.hoist.word);
    assert.match(r.drop.word, /SPACE\s*DROP/, 'drop: ' + r.drop.word);
    assert.ok(!/DROP/.test(r.dropKnown.word), 'known: no more DROP hint: ' + r.dropKnown.word);
    // the full key strip and the intro card name every control
    const bar = await page.evaluate(() => document.querySelector('.controls-hint').textContent.replace(/\s+/g, ' '));
    for (const w of ['move', 'hoist', 'lower', 'grab · drop', 'view', 'horn']) assert.ok(bar.includes(w), 'key strip: ' + w + ' in ' + bar);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close();
  }
});

test('touch pad: the same moments with the pad’s own buttons, the ghost hand tapping LOWER / GRAB / DROP', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ device: 'Pixel 5' });
  try {
    await page.evaluate(() => {
      const N = window.__nsc;
      N.save.data.settings.controls = 'manual';
    });
    await freshRun(page, 21);
    await page.evaluate(() => window.__nsc.app.setTouchMode(true, true));
    await injectDriver(page);
    const r = await page.evaluate(walk, 'pad');
    assert.equal(r.scheme, 'pad');
    for (const k of ['move', 'lower', 'grab', 'hoist', 'drop']) assert.match(r[k].word, new RegExp(k.toUpperCase()), k + ': ' + JSON.stringify(r[k]));
    for (const k of ['lower', 'grab', 'drop']) assert.equal(r[k].hand, 'tap', 'the hand taps the ' + k + ' button');
    assert.ok(/svg/.test(r.lower.html) && /svg/.test(r.grab.html), 'with the buttons’ icons');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close();
  }
});

test('gamepad: L stick, LT, A, RT, A — and its own card and key strip', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720 });
  try {
    await freshRun(page, 21);
    await injectDriver(page);
    const r = await page.evaluate(walk, 'gamepad');
    assert.equal(r.scheme, 'gamepad');
    assert.match(r.move.word, /L\s*MOVE/);
    assert.match(r.lower.word, /LT\s*LOWER/);
    assert.match(r.grab.word, /A\s*GRAB/);
    assert.match(r.hoist.word, /RT\s*HOIST/);
    assert.match(r.drop.word, /A\s*DROP/);
    await page.evaluate(() => {
      window.__nsc.input.lastDevice = 'gamepad';
      window.__nsc.app.warming = false;
    });
    await page.waitForFunction(() => document.body.classList.contains('gamepad') && document.querySelector('#keysintro.gamepad'), null, { timeout: 10000 });
    const card = await page.evaluate(() => document.querySelector('#keysintro').textContent.replace(/\s+/g, ' '));
    for (const w of ['MOVE', 'HOIST', 'LOWER', 'GRAB · DROP', 'VIEW', 'HORN']) assert.ok(card.includes(w), 'pad card: ' + w + ' in ' + card);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close();
  }
});

test('the view and the horn: shown once each at a calm moment after the first boxes, gone once used', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720 });
  try {
    await freshRun(page, 21);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      const A = N.app;
      A.warming = true;
      delete N.save.data.flags.usedAll;
      N.save.data.flags.used = { keys: { move: 9, lower: 9, hoist: 9, grab: 9, drop: 9 } };
      Q_free: {
        s.rig.detach && s.rig.carry && s.rig.detach();
      }
      s.stats.placed = 3;
      const read = () => {
        A.coach.update(s, 3);
        return (document.querySelector('#coach .coachpill') || {}).textContent || '';
      };
      const view = read();
      A.coach.onUse('camera', 'keys');
      N.sim(0.1);
      const horn = read();
      A.coach.onUse('horn', 'keys');
      const after = read();
      return { view, horn, after };
    });
    assert.match(r.view, /C\s*VIEW/, 'view: ' + r.view);
    assert.match(r.horn, /H\s*HORN/, 'horn: ' + r.horn);
    assert.ok(!/VIEW|HORN/.test(r.after), 'gone once used: ' + r.after);
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close();
  }
});

test('a veteran’s old save (no counts yet) is not taught the basics again; only one banner is ever on screen', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720 });
  try {
    await freshRun(page, 21);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const f = N.save.data.flags;
      delete f.usedAll;
      delete f.used;
      N.save.data.stats.placed = 140;
      const c = N.app.coach;
      const vet = ['move', 'lower', 'hoist', 'grab', 'drop'].map((a) => c.used('keys', a));
      const news = ['camera', 'horn'].map((a) => c.used('keys', a));
      N.app.juice.banner('ONE', 'first');
      N.app.juice.banner('TWO', 'second');
      return { vet, news, banners: document.querySelectorAll('#bursts .banner').length };
    });
    assert.ok(r.vet.every((n) => n >= 2), 'basics known: ' + r.vet);
    assert.deepEqual(r.news, [0, 0], 'view and horn still shown once');
    assert.equal(r.banners, 1, 'one banner at a time');
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close();
  }
});
