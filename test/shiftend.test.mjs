// The end of a night (headless Chromium): the report says tomorrow's reward and what is new on the
// next night (and those wrinkles then ride on its first ships); "one more ship" keeps the night going
// without a restart and pays overtime when she leaves full; the first minutes adapt (heavy box and its
// reward on ship 1, a struggling newcomer keeps the assist); the weekly series shows and pays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame, freshRun, findPlaywright } from './helpers/browser.mjs';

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

/** Sail eight ships (the clock runs out on each) up to 06:00. */
const toDawn = () => {
  const N = window.__nsc;
  const s = N.app.session;
  N.app.warming = true;
  for (let k = 0; k < 8; k++) {
    N.sim(s.time + 0.5);
    if (k < 7) {
      let g = 0;
      while (s.phase !== 'play' && g++ < 400) N.sim(0.1);
    }
  }
  N.sim(2);
};

test('06:00: tomorrow’s reward and the next night’s new wrinkles on the report; they ride on that night’s first ships', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 11);
  const r = await page.evaluate((fn) => {
    const N = window.__nsc;
    N.save.data.seen = { heavy: true, check: true, fragile: true, goal: true, long: true, reefer: true, storm: true, gusts: true, bonus: true };
    N.save.data.login = { last: new Date().toISOString().slice(0, 10), streak: 1 };
    new Function('return (' + fn + ')')()();
    const s = N.app.session;
    const card = document.querySelector('.shiftcard');
    const ids = N.save.data.promise.ids.slice();
    const NAMES = { gusts: 'gusts', bonus: 'a lucky box', rush: 'a rush order', gull: 'a hitch-hiking gull', vip: 'a VIP ship', tight: 'a tight slot', tug: 'a tug wake', fog: 'a fog bank', swell: 'a swell', power: 'a power dip', inspector: 'a customs inspector' };
    const out = { text: card ? card.textContent.replace(/\s+/g, ' ') : '', promise: ids, said: ids.map((i) => NAMES[i]).join(' and '), seenAtEnd: { ...N.save.data.seen }, weekly: !!(card && card.querySelector('.weeklyrow')), onemore: !!(card && card.querySelector('.onemore')) };
    // the next night: its 2nd and 3rd ships carry the promised wrinkles
    card.querySelector('.btn.primary').click();
    const feats = [];
    for (let k = 0; k < 3; k++) {
      let g = 0;
      while (s.phase !== 'play' && g++ < 400) N.sim(0.1);
      feats.push((s.level.features || []).slice());
      N.sim(s.time + 0.5);
    }
    out.feats = feats;
    out.left = N.save.data.promise.ids.slice();
    return out;
  }, toDawn.toString());
  assert.match(r.text, /TOMORROW · Day \d reward [^·]+ · (Weekly day \d: [A-Z]|A new daily challenge)/, 'tomorrow, concretely: ' + r.text);
  // (the night itself introduced some wrinkles: the headline names the first ones still not met)
  assert.equal(r.promise.length, 2);
  assert.ok(r.promise.every((p) => !r.seenAtEnd[p]), 'not met yet: ' + r.promise);
  assert.ok(r.text.includes('Next night: ' + r.said), 'what is new: ' + r.text);
  assert.ok(r.weekly && r.onemore, 'the weekly row and the one-more offer');
  assert.ok(r.feats[1].includes(r.promise[0]) && r.feats[2].includes(r.promise[1]), 'given to the night’s ships 2 and 3: ' + JSON.stringify(r.feats));
  assert.deepEqual(r.left, [], 'promise kept');
  assert.deepEqual(page.errors, []);
});

test('one more ship: no restart, the same night goes on one ship; full, she pays overtime; then the next night starts', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 12);
  const r = await page.evaluate((fn) => {
    const N = window.__nsc;
    new Function('return (' + fn + ')')()();
    const s = N.app.session;
    const night = N.save.data.night;
    const session = N.app.session;
    const btn = document.querySelector('.shiftcard .onemore');
    const label = btn.textContent;
    btn.click();
    let g = 0;
    while (s.phase !== 'play' && g++ < 400) N.sim(0.1);
    const docked = { phase: s.phase, sameSession: N.app.session === session, report: !!document.querySelector('.shiftcard:not(.out)') };
    // she leaves full
    const m0 = N.save.data.money;
    const quota = s.manifest.filter((m) => !m.black).length;
    s.delivered = s.shipBase + quota;
    s.time = 20;
    s._beginSwap();
    N.sim(1);
    const paid = N.save.data.money - m0;
    const card = document.querySelector('#shipcard .shipcard');
    const head = card ? card.querySelector('.t1').textContent : '';
    const banner = document.getElementById('bursts').textContent;
    g = 0;
    while (s.phase !== 'play' && g++ < 400) N.sim(0.1);
    return { label, docked, paid, head, banner, nightBefore: night, nightAfter: N.save.data.night, nightShips: s.stats.ships - N.app.nightStart.ships, dawn: N.app.harbor.dayTarget };
  }, toDawn.toString());
  assert.match(r.label, /One more ship · \+\$\d+/);
  assert.ok(r.docked.phase === 'play' && r.docked.sameSession && !r.docked.report, 'no restart: ' + JSON.stringify(r.docked));
  assert.match(r.head, /ONE MORE/);
  assert.match(r.banner, /OVERTIME PAID/);
  assert.ok(r.paid >= 150, 'overtime pay: ' + r.paid);
  assert.equal(r.nightAfter, r.nightBefore, 'still that night number (it was already counted)');
  assert.equal(r.nightShips, 0, 'the next night counts from zero');
  assert.equal(r.dawn, 0, 'night again');
  assert.deepEqual(page.errors, []);
});

test('the first minutes: ship 1 is plain boxes, the first heavy box (ship 2) pays FIRST HEAVY; a struggling newcomer keeps the full assist; three clean landings and the basics are known', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 13);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    const A = N.app;
    A.warming = true;
    delete N.save.data.flags.firstHeavy;
    const last = s.level.manifest[s.level.manifest.length - 1].type;
    // the heavy box set down
    const m0 = N.save.data.money;
    s.emit('placed', { cargo: { type: 'heavy', mesh: s.ship.group }, grade: 'great', pts: 100 });
    N.sim(1);
    const heavy = { paid: N.save.data.money - m0, burst: document.getElementById('bursts').textContent };
    // struggling: a box lost on ship 2 keeps the full snap assist there and on ship 3
    s._firstLockDone = true;
    s.shipIndex = 2;
    const before = s.snapK();
    s.emit('strike', { cargo: null, reason: 'sea', strikes: 1, max: 3, again: true });
    const after = s.snapK();
    s.shipIndex = 3;
    const next = s.snapK();
    // quick: three clean landings on ship 1 and the basics count as known
    s.shipIndex = 0;
    delete N.save.data.flags.usedAll;
    N.save.data.flags.used = {};
    N.save.data.stats.placed = 0;
    for (let i = 0; i < 3; i++) s.emit('placed', { cargo: { type: 'std', mesh: s.ship.group }, grade: 'perfect', pts: 300 });
    const known = ['move', 'lower', 'grab', 'drop'].map((a) => A.coach.used('keys', a));
    return { last, heavy, before, after, next, known, remind: A.coach.remind };
  });
  assert.notEqual(r.last, 'heavy', 'the first ship is plain boxes');
  assert.ok(r.heavy.paid >= 100 && /FIRST HEAVY/.test(r.heavy.burst), 'its reward: ' + JSON.stringify(r.heavy));
  assert.equal(r.before, 0.6);
  assert.equal(r.after, 1, 'full assist kept on ship 3');
  assert.equal(r.next, 1, 'and on ship 4');
  assert.equal(r.remind, 4, 'hints come back sooner');
  assert.ok(r.known.every((n) => n >= 2), 'quick learner: basics known ' + r.known);
  assert.deepEqual(page.errors, []);
});

test('the weekly series: on the pause card; a task done pays and says so', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 14);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.app.warming = true;
    N.save.data.weekly = { key: '', prog: {}, done: {}, prize: false };
    const m0 = N.save.data.money;
    // day 1 (open every day of the week): fill 3 ships
    for (let i = 0; i < 3; i++) s.emit('shipDone', { n: i + 1, bonus: 0, complete: true, placed: 4, quota: 4, timeLeft: 10, streak: 1, streakMul: 1, storm: null, vip: null, goal: null });
    N.sim(0.5);
    const toast = document.getElementById('toasts').textContent;
    N.app.pause();
    const row = (document.querySelector('#screens .weeklyrow') || {}).textContent || '';
    N.app.resume();
    return { paid: N.save.data.money - m0, toast, row, done: N.save.data.weekly.done.ships };
  });
  assert.ok(r.done, 'day 1 done');
  assert.match(r.toast, /WEEKLY 1\/7 · Fill 3 ships · \+\$120/);
  assert.match(r.row, /WEEKLY 1\/7/);
  assert.match(r.row, /Aurora Line/);
  assert.deepEqual(page.errors, []);
});

test('the best night: tonight’s takings race it on the plate, a banner when it falls, kept at 06:00', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 15);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    const d = N.save.data;
    N.app.warming = false;
    d.stats.bestNight = 500;
    d.money = 0; // (no upgrade within reach: the record is the line to show)
    d.contract = null; // (nor a night contract, which would come first)
    if (!N.app.nightStart || N.app.nightStart.s !== s) N.app.nightStart = { s, ships: 0, placed: 0, perfect: 0, earned: d.stats.earned || 0 };
    N.app.nightStart.earned = d.stats.earned || 0;
    N.sim(0.3); // (the plate refreshes every 0.2 s)
    const plate = (document.querySelector('.hud-tl .goals') || {}).textContent || '';
    d.stats.earned = (d.stats.earned || 0) + 600;
    N.sim(0.2);
    const banner = document.getElementById('bursts').textContent;
    return { plate, banner };
  });
  assert.match(r.plate, /Best night \$\d+\/\$500/, 'the record to beat: ' + r.plate);
  assert.match(r.banner, /NIGHT RECORD BROKEN/);
  assert.deepEqual(page.errors, []);
});
