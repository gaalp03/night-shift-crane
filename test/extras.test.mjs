// 2.19: night contracts, ON FIRE streaks, FINAL RUSH and the ghost of the best Rush run, the Daily
// Rush, and commendations earned as you play (Node for the rules, headless Chromium for the game).
import test from 'node:test';
import assert from 'node:assert/strict';
import { contractsFor, contractProgress, CONTRACTS, dailyRushSeed, recordDailyRush, FIRE, RUSH } from '../src/game/variety.js';
import { AWARDS } from '../src/game/awards.js';
import { startGame, freshRun, findPlaywright } from './helpers/browser.mjs';

// ---------------------------------------------------------------- rules (Node)

test('contracts: three different offers a night, harder and better paid as the nights go on', () => {
  for (let n = 2; n < 20; n++) {
    const o = contractsFor(n);
    assert.equal(o.length, 3);
    assert.equal(new Set(o.map((c) => c.id)).size, 3, 'distinct on night ' + n);
    for (const c of o) assert.ok(c.text && c.cash > 0 && c.n >= 1 && c.night === n);
  }
  const ids = new Set();
  for (let n = 2; n < 8; n++) for (const c of contractsFor(n)) ids.add(c.id);
  assert.equal(ids.size, CONTRACTS.length, 'every kind comes round');
  const p2 = contractsFor(2).find((c) => c.id !== 'clean');
  const p12 = contractsFor(12).find((c) => c.id === p2.id) || contractsFor(14).find((c) => c.id === p2.id);
  assert.ok(p12.cash > p2.cash && p12.n >= p2.n, 'later nights ask more and pay more');
});

test('contract progress: counted from the night’s tally; "lose nothing" breaks on the first loss and is judged at 06:00', () => {
  const c = { id: 'perfects', key: 'perfect', n: 10 };
  assert.deepEqual(contractProgress(c, { perfect: 4 }), { v: 4, n: 10, k: 0.4, done: false, failed: false });
  assert.equal(contractProgress(c, { perfect: 12 }).done, true);
  const clean = { id: 'clean', key: 'clean', n: 1, end: true };
  assert.equal(contractProgress(clean, { lost: 0 }).failed, false);
  assert.equal(contractProgress(clean, { lost: 0 }).done, false, 'judged at 06:00, not before');
  assert.equal(contractProgress(clean, { lost: 1 }).failed, true);
});

test('Daily Rush: one seed per UTC day; today’s best resets at midnight; the run of days counts on', () => {
  assert.equal(dailyRushSeed('2026-12-04'), dailyRushSeed('2026-12-04'));
  assert.notEqual(dailyRushSeed('2026-12-04'), dailyRushSeed('2026-12-05'));
  const d = {};
  let r = recordDailyRush(d, '2026-12-04', 3000, '2026-12-03');
  assert.deepEqual(r, { best: 3000, newBest: true, streak: 1 });
  r = recordDailyRush(d, '2026-12-04', 2000, '2026-12-03');
  assert.deepEqual(r, { best: 3000, newBest: false, streak: 1 });
  r = recordDailyRush(d, '2026-12-05', 1000, '2026-12-04');
  assert.deepEqual(r, { best: 1000, newBest: true, streak: 2 });
  r = recordDailyRush(d, '2026-12-07', 500, '2026-12-06');
  assert.equal(r.streak, 1, 'a missed day starts again');
  assert.equal(d.dailyRush.bestStreak, 2);
});

test('commendations for the new things: Rush medals, the Daily Rush, bullion, storm nights, contracts, ON FIRE, the medal cabinet', () => {
  for (const id of ['rushmedal', 'rushgold', 'rushplat', 'dailyrush', 'bullion', 'stormnight', 'contractor', 'onfire', 'cabinet']) assert.ok(AWARDS.find((a) => a.id === id), id);
  assert.equal(new Set(AWARDS.map((a) => a.id)).size, AWARDS.length, 'ids unique');
});

// ---------------------------------------------------------------- the game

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

test('ON FIRE: a five-box clean combo lights the crane orange and pays a quarter more; a broken combo puts it out', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 71);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.app.warming = true;
    let g = 0;
    while (!s.cargos.length && g++ < 100) N.sim(0.1);
    const c = s.cargos[0];
    const award = (combo) => {
      c.scored = false;
      s.combo = combo;
      s.carryT = 99;
      const s0 = s.score;
      s._award(c, 'perfect', { soft: false, pos: c.mesh.position.clone() });
      return s.score - s0;
    };
    const fires0 = N.save.data.stats.fires || 0;
    const plain = award(2); // → combo 3, no fire
    const lit = award(4); // → combo 5: ON FIRE
    N.sim(0.1);
    const out = {
      plain,
      lit,
      on: s.onFire,
      body: document.body.classList.contains('onfire'),
      lamp: N.app.crane.workLight.color.getHex(),
      burst: document.getElementById('bursts').textContent,
      badge: (document.querySelector('.hud-tr .combo') || {}).textContent || '',
      fires: (N.save.data.stats.fires || 0) - fires0,
    };
    s.combo = 0;
    N.sim(0.2);
    out.after = { on: s.onFire, body: document.body.classList.contains('onfire'), lamp: N.app.crane.workLight.color.getHex(), toast: document.getElementById('toasts').textContent };
    return out;
  });
  assert.ok(r.on && r.body, 'on fire: ' + JSON.stringify(r));
  assert.equal(r.lamp, 0xff7a30, 'the lamp burns orange');
  assert.match(r.burst, /ON FIRE/);
  assert.match(r.badge, /ON FIRE/);
  assert.equal(r.fires, 1);
  assert.ok(r.lit > r.plain * 1.25, 'more per box: ' + r.lit + ' vs ' + r.plain);
  assert.ok(!r.after.on && !r.after.body, 'out');
  assert.notEqual(r.after.lamp, 0xff7a30, 'the owned lamp is back');
  assert.match(r.after.toast, /Fire out/);
  assert.deepEqual(page.errors, []);
});

test('night contracts: the night’s contract on the plate, paid the moment it is met; 06:00 settles it and offers three for the next night (a tap picks one)', { skip, timeout: 300000 }, async () => {
  await page.evaluate(async () => {
    const N = window.__nsc;
    Object.assign(N.save.data.flags, { coach: 4, played: true, hud: 3, rookie: 5, usedAll: true });
    N.save.data.night = 3;
    N.save.data.contract = null;
    N.save.data.money = 0;
    N.save.data.stats.bestNight = 0;
    N.app.setTouchMode(false, true);
    if (N.app.session) N.app.session.phase = 'over';
    await N.app.startEndless(false, true, 81);
  });
  await page.waitForFunction(() => window.__nsc.app.mode === 'play' && window.__nsc.app.session && window.__nsc.app.session.endless, null, { timeout: 20000 });
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    const d = N.save.data;
    N.app.warming = true;
    N.sim(0.5);
    const c = { ...d.contract };
    const out = { c, plate: (document.querySelector('.hud-tl .goals') || {}).textContent || '' };
    // meet it
    const ns = N.app.nightStart;
    const m0 = d.money;
    const n0 = d.stats.contracts || 0;
    if (c.key === 'combo') ns.combo = c.n;
    else if (c.key === 'perfect') s.stats.perfect += c.n;
    else if (c.key === 'placed') s.stats.placed += c.n;
    else if (c.key === 'full') s.fullShips = (s.fullShips || 0) + c.n;
    else if (c.key === 'fires') s.stats.fires = (s.stats.fires || 0) + c.n;
    N.sim(0.5);
    out.banner = document.getElementById('bursts').textContent;
    out.paid = d.money - m0;
    out.count = (d.stats.contracts || 0) - n0;
    out.done = d.contract.done;
    // 06:00
    ns.ships = s.stats.ships - 7;
    s.time = 0.1;
    N.sim(0.6);
    const card = document.querySelector('.shiftcard');
    out.report = card ? card.textContent.replace(/\s+/g, ' ') : '';
    const chips = card ? [...card.querySelectorAll('.contracts .cchip')] : [];
    out.chips = chips.length;
    out.firstOn = chips[0] && chips[0].classList.contains('on');
    out.next0 = { ...d.contract };
    if (chips[2]) chips[2].click();
    out.picked = { ...d.contract };
    out.thirdOn = chips[2] && chips[2].classList.contains('on') && !chips[0].classList.contains('on');
    return out;
  });
  assert.equal(r.c.night, 3, 'a contract for tonight');
  assert.ok(!r.c.end, 'a contract met mid-night');
  assert.match(r.plate, /Contract/, 'on the plate: ' + r.plate);
  assert.match(r.banner, /CONTRACT DONE/);
  assert.equal(r.paid, r.c.cash);
  assert.equal(r.count, 1);
  assert.ok(r.done);
  assert.match(r.report, /Contract: .*\+\$\d/, 'settled on the report: ' + r.report);
  assert.match(r.report, /NIGHT 4 CONTRACT/);
  assert.equal(r.chips, 3);
  assert.ok(r.firstOn);
  assert.equal(r.next0.night, 4);
  assert.notEqual(r.picked.id, r.next0.id, 'a tap picks another');
  assert.ok(r.thirdOn);
  assert.deepEqual(page.errors, []);
});

test('Daily Rush: from the pause menu, the same seed for everyone today; FINAL RUSH doubles the last seconds; the card keeps today’s best; next time a ghost races it', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 91);
  await page.evaluate(() => {
    const N = window.__nsc;
    N.save.data.stats.ships = 5;
    N.save.data.dailyRush = null;
    N.save.data.rush = null;
    N.app.pause();
    const b = document.querySelector('#screens .btn.rushbtn.daily');
    if (!b) throw new Error('no Daily Rush button');
    b.click();
  });
  await page.waitForFunction(() => window.__nsc.app.session && window.__nsc.app.session.rushHour && window.__nsc.app.mode === 'play', null, { timeout: 20000 });
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.app.warming = true;
    N.sim(0.3);
    const out = { daily: s.dailyRush, seed: s.seed, job: document.getElementById('jobline').textContent, banner: document.getElementById('bursts').textContent };
    let g = 0;
    while (!s.cargos.length && g++ < 100) N.sim(0.1);
    // the last seconds
    s.time = 21;
    N.sim(1.5);
    out.final = s._final;
    out.body = document.body.classList.contains('finalrush');
    out.finalBanner = document.getElementById('bursts').textContent;
    const c = s.cargos[0];
    c.scored = false;
    s.combo = 0;
    s._award(c, 'great', { soft: false, pos: c.mesh.position.clone() });
    N.sim(0.1);
    out.x2 = /×2/.test(document.getElementById('bursts').textContent);
    s.score = 3000;
    N.sim(s.time + 1);
    return out;
  });
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(r.daily, today);
  const { dailyRushSeed: seedFor } = await import('../src/game/variety.js');
  assert.equal(r.seed, seedFor(today), 'the same seed for everyone today');
  assert.match(r.job, /DAILY.RUSH/);
  assert.ok(r.final && r.body, 'FINAL RUSH');
  assert.match(r.finalBanner, /FINAL RUSH/);
  assert.ok(r.x2, 'a box scores double');
  await page.waitForFunction(() => document.querySelector('#screens .rushcard'), null, { timeout: 15000 });
  const c = await page.evaluate(() => {
    const N = window.__nsc;
    const card = document.querySelector('#screens .rushcard');
    return { text: card.textContent.replace(/\s+/g, ' '), daily: JSON.parse(JSON.stringify(N.save.data.dailyRush)), rushTrace: !!(N.save.data.rush && N.save.data.rush.trace && N.save.data.rush.trace.length), body: document.body.classList.contains('finalrush') };
  });
  assert.match(c.text, /Daily Rush/);
  assert.match(c.text, /Same ships for everyone today · 1 day in a row/);
  assert.equal(c.daily.best, 3000);
  assert.ok(c.daily.trace && c.daily.trace.length > 1, 'today’s ghost kept');
  assert.ok(c.rushTrace, 'the all-time ghost kept');
  assert.ok(!c.body, 'FINAL RUSH off after the run');
  // Again: the same Daily Rush, raced against today's ghost
  await page.evaluate(() => [...document.querySelectorAll('#screens .rushcard .btn')].find((b) => /Again/.test(b.textContent)).click());
  await page.waitForFunction(() => window.__nsc.app.session && window.__nsc.app.session.rushHour && window.__nsc.app.mode === 'play' && !document.querySelector('#screens .rushcard'), null, { timeout: 20000 });
  const g = await page.evaluate(() => {
    const N = window.__nsc;
    N.app.warming = true;
    N.sim(0.6);
    return { daily: N.app.session.dailyRush, plate: (document.querySelector('.hud-tl .goals') || {}).textContent || '' };
  });
  assert.ok(g.daily, 'still the Daily Rush');
  assert.match(g.plate, /Ghost.*(ahead of|behind) today’s best/, g.plate);
  assert.deepEqual(page.errors, []);
});

test('commendations come as you play: a ship done is enough to earn one (no clocking out needed)', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 95);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    const d = N.save.data;
    N.app.warming = true;
    d.awards = {};
    d.stats.placed = Math.max(1, d.stats.placed || 0);
    s.time = 0.1;
    N.sim(3.5);
    return { first: !!d.awards.first, toasts: document.getElementById('toasts').textContent };
  });
  assert.ok(r.first, 'First Lock recorded');
  assert.match(r.toasts, /Commendation earned — /);
  assert.deepEqual(page.errors, []);
});

test('FIRE and FINAL RUSH constants are sane', () => {
  assert.ok(FIRE.at >= 4 && FIRE.mul > 1 && FIRE.mul < 2);
  assert.ok(RUSH.final > 0 && RUSH.final < RUSH.time);
});
