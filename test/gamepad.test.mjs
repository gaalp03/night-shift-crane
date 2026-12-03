// A gamepad, every action (headless Chromium, a stand-in controller behind navigator.getGamepads):
// move (left stick and D-pad), hoist (RT), lower (LT), grab and drop (A), the camera cycle (Y), pause
// (Start), the menus (D-pad + A, B back), a ship card's buttons (RB), and the prompts switch to the
// gamepad's buttons the moment it is used.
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

/** A standard-mapping pad the page reads through navigator.getGamepads (window.__pad drives it). */
const PAD = () => {
  const btn = () => ({ pressed: false, touched: false, value: 0 });
  window.__pad = { id: 'Test pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn) };
  navigator.getGamepads = () => [window.__pad];
};

test('gamepad: every action works, and the prompts switch to its buttons', { skip, timeout: 300000 }, async () => {
  const page = await game.open({ width: 1280, height: 720, init: PAD });
  try {
    await freshRun(page, 21);
    await injectDriver(page);
    const r = await page.evaluate(() => {
      const N = window.__nsc;
      const A = N.app;
      const s = Q.s();
      const P = window.__pad;
      A.warming = true;
      const press = (i, v = 1) => (P.buttons[i] = { pressed: v > 0.5, touched: v > 0, value: v });
      const free = (i) => (P.buttons[i] = { pressed: false, touched: false, value: 0 });
      const tap = (i, sec = 0.1) => {
        press(i);
        N.sim(1 / 60);
        free(i);
        N.sim(sec);
      };
      const out = {};
      // move: the left stick, then the D-pad
      const x0 = s.rig.x;
      P.axes[0] = 1;
      N.sim(0.8);
      P.axes[0] = 0;
      N.sim(0.5);
      out.stick = s.rig.x - x0;
      out.device = N.input.lastDevice;
      const z0 = s.rig.z;
      press(13);
      N.sim(0.8);
      free(13);
      N.sim(0.5);
      out.dpad = s.rig.z - z0;
      // hoist and lower: the triggers (up in the clear first: the box hangs right over its slot)
      Q.hoistTo(8);
      N.sim(0.5);
      let r0 = s.rig.rope;
      press(7);
      N.sim(0.6);
      free(7);
      out.rt = r0 - s.rig.rope;
      r0 = s.rig.rope;
      press(6);
      N.sim(0.6);
      free(6);
      out.lt = s.rig.rope - r0;
      // A: drop the hanging box, then fetch the next and grab it, all with A
      Q.goto(s.guideSlot.x, s.guideSlot.z, 0.08);
      tap(0, 1.5);
      out.dropped = !s.rig.carry;
      let g = 0;
      while (!(s.lanes[0].truck && s.lanes[0].truck.parked && s.lanes[0].truck.cargo) && g++ < 200) N.sim(0.1);
      const p = s.lanes[0].truck.cargo.mesh.getWorldPosition(new N.THREE.Vector3());
      Q.hoistTo(7);
      Q.goto(p.x, p.z, 0.08);
      Q.lowerUntil((s) => s.grab && s.grab.ready);
      tap(0, 0.4);
      out.grabbed = !!s.rig.carry;
      // Y: the camera cycle
      const cams = [];
      for (let i = 0; i < 3; i++) {
        tap(3, 0.3);
        cams.push(A.cams.mode);
      }
      out.cams = cams;
      // the prompts
      A.warming = false;
      out.body = document.body.classList.contains('gamepad');
      return out;
    });
    assert.ok(r.stick > 0.5, 'left stick moves the trolley: ' + r.stick);
    assert.equal(r.device, 'gamepad');
    assert.ok(Math.abs(r.dpad) > 0.3, 'the D-pad moves the gantry: ' + r.dpad);
    assert.ok(r.rt > 0.3, 'RT hoists: ' + r.rt);
    assert.ok(r.lt > 0.3, 'LT lowers: ' + r.lt);
    assert.ok(r.dropped, 'A drops');
    assert.ok(r.grabbed, 'A grabs');
    assert.deepEqual(r.cams, ['cab', 'seat', 'chase'], 'Y cycles the camera, the seated cab view included');
    assert.ok(r.body, 'gamepad mode on');
    // the prompts are the gamepad's
    await page.waitForTimeout(400);
    const pr = await page.evaluate(() => {
      const vis = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && getComputedStyle(e).display !== 'none').map((e) => e.textContent.trim());
      return { strip: vis('.controls-hint .gp'), stripKb: vis('.controls-hint .kb'), status: vis('.status .actkey .gp') };
    });
    assert.ok(pr.strip.length >= 6 && pr.stripKb.length === 0, 'the key strip shows the gamepad: ' + JSON.stringify(pr));
    // Start pauses; the D-pad moves through the menu, B goes back to work, Start too
    const m = await page.evaluate(() => {
      const N = window.__nsc;
      const P = window.__pad;
      const A = N.app;
      const step = () => N.sim(1 / 60);
      const tap = (i) => {
        P.buttons[i] = { pressed: true, touched: true, value: 1 };
        step();
        P.buttons[i] = { pressed: false, touched: false, value: 0 };
        step();
      };
      const out = {};
      tap(9);
      out.paused = A.mode;
      out.help = (document.querySelector('#screens .screen') || {}).textContent || '';
      tap(13);
      out.focus = !!document.querySelector('#screens .padfocus');
      tap(1);
      out.afterB = A.mode;
      tap(9);
      out.paused2 = A.mode;
      tap(9);
      out.afterStart = A.mode;
      return out;
    });
    assert.equal(m.paused, 'paused', 'Start pauses');
    assert.match(m.help, /RT hoist · LT lower · A grab \/ drop/, 'the break menu explains the gamepad');
    assert.ok(m.focus, 'the D-pad moves through the menu');
    assert.equal(m.afterB, 'play', 'B goes back to work');
    assert.equal(m.paused2, 'paused');
    assert.equal(m.afterStart, 'play', 'Start resumes');
    // a ship card: RB presses its main button
    const c = await page.evaluate(() => {
      const N = window.__nsc;
      const s = N.app.session;
      const P = window.__pad;
      N.app.warming = true;
      N.sim(s.time + 0.5);
      const before = !!document.querySelector('#shipcard .shipcard:not(.out)');
      P.buttons[5] = { pressed: true, touched: true, value: 1 };
      N.sim(1 / 60);
      P.buttons[5] = { pressed: false, touched: false, value: 0 };
      N.sim(1 / 60);
      return { before, after: !!document.querySelector('#shipcard .shipcard:not(.out)'), hurried: s.swapRate > 1 };
    });
    assert.ok(c.before && !c.after && c.hurried, 'RB: Next on the ship card: ' + JSON.stringify(c));
    assert.deepEqual(page.errors, []);
  } finally {
    await page.context().close();
  }
});
