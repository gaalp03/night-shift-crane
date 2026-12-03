// 2.18: special nights, bullion, the Pay Contract and Storm Gear, the ghost of the best night and its
// medals, and Rush Hour (Node for the rules, headless Chromium for the game).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nightMod, applyNight, NIGHT_MODS, rushShip, rushMedal, RUSH, nightMedal } from '../src/game/variety.js';
import { endlessShip, upgradeMods, UPGRADES } from '../src/game/levels.js';
import { CARGO_TYPES } from '../src/config.js';
import { startGame, freshRun, findPlaywright } from './helpers/browser.mjs';

// ---------------------------------------------------------------- rules (Node)

test('special nights: every other night from night 3, in a fixed rotation; ordinary nights in between', () => {
  const ids = [];
  for (let n = 1; n <= 14; n++) ids.push(nightMod(n) ? nightMod(n).id : '-');
  assert.deepEqual(ids, ['-', '-', 'storm', '-', 'bullion', '-', 'fog', '-', 'rush', '-', 'vip', '-', 'storm', '-']);
  for (const m of Object.values(NIGHT_MODS)) assert.ok(m.pay > 1 && m.name && m.line, m.id);
});

test('special nights dress the ship: storm weather and gusts, a bullion box, a fog bank, a rush order, a VIP every third ship', () => {
  const st = applyNight(endlessShip(6, 7), NIGHT_MODS.storm, 1);
  assert.ok(st.weather.wind >= 1.2 && st.weather.rain >= 0.85 && st.gusts, 'storm');
  const bu = applyNight(endlessShip(6, 7), NIGHT_MODS.bullion, 1);
  assert.equal(bu.manifest.filter((m) => m.type === 'bullion').length >= 1, true, 'a bullion box');
  const fo = applyNight(endlessShip(6, 7), NIGHT_MODS.fog, 1);
  assert.ok((fo.features || []).includes('fog'), 'fog');
  const ru = applyNight(endlessShip(6, 7), NIGHT_MODS.rush, 1);
  assert.ok(ru.manifest.some((m) => m.rush > 0), 'a rush order');
  assert.ok(applyNight(endlessShip(6, 7), NIGHT_MODS.vip, 2).vip, 'VIP on the 2nd ship');
  assert.ok(!applyNight(endlessShip(7, 7), NIGHT_MODS.vip, 3).vip || endlessShip(7, 7).vip, 'not on the 3rd');
});

test('bullion: a heavy, valuable box; the odd one on late ships', () => {
  assert.ok(CARGO_TYPES.bullion.mass > 1.5 && CARGO_TYPES.bullion.value >= 300);
  let n = 0;
  for (let i = 12; i < 60; i++) if (endlessShip(i, 3).manifest.some((m) => m.type === 'bullion')) n++;
  assert.ok(n > 3, 'bullion on some late ships: ' + n);
  for (let i = 0; i < 10; i++) assert.ok(!endlessShip(i, 3).manifest.some((m) => m.type === 'bullion'), 'none on the first ships');
});

test('upgrades: Pay Contract raises pay 8% a level, Storm Gear cuts the wind 20% a level', () => {
  assert.ok(UPGRADES.find((u) => u.id === 'contract') && UPGRADES.find((u) => u.id === 'stormgear'));
  assert.equal(upgradeMods({}).payMul, 1);
  assert.equal(upgradeMods({}).windMul, 1);
  assert.ok(Math.abs(upgradeMods({ contract: 2 }).payMul - 1.16) < 1e-9);
  assert.ok(Math.abs(upgradeMods({ stormgear: 3 }).windMul - 0.4) < 1e-9);
});

test('Rush Hour rules: three-box ships, no wrinkles, medals by score; night medals against the best night', () => {
  const d = rushShip(endlessShip(5, 9));
  assert.equal(d.manifest.length, RUSH.perShip);
  assert.ok(d.rushHour && !d.storm && !d.vip && !d.rare);
  assert.ok(d.manifest.every((m) => !m.black && !m.check && !m.rush));
  assert.equal(rushMedal(RUSH.medals[0].at - 1), null);
  assert.equal(rushMedal(RUSH.medals[0].at).id, 'bronze');
  assert.equal(rushMedal(RUSH.medals[2].at + 1).id, 'gold');
  assert.equal(rushMedal(1e6).id, 'platinum');
  assert.equal(nightMedal(500, 0), null, 'no medal without a night to beat');
  assert.equal(nightMedal(1001, 1000).id, 'gold');
  assert.equal(nightMedal(900, 1000).id, 'silver');
  assert.equal(nightMedal(700, 1000).id, 'bronze');
  assert.equal(nightMedal(500, 1000), null);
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

test('Rush Hour: from the pause menu; one 3-minute clock, a full ship adds time, quick ships; TIME! then a medal card; Again or back to the night', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 21);
  await page.evaluate(() => {
    const N = window.__nsc;
    N.save.data.stats.ships = 5;
    N.save.data.rush = null;
    N.app.pause();
    const b = document.querySelector('#screens .btn.rushbtn');
    if (!b) throw new Error('no Rush Hour button');
    b.click();
  });
  await page.waitForFunction(() => window.__nsc.app.session && window.__nsc.app.session.rushHour && window.__nsc.app.mode === 'play', null, { timeout: 20000 });
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.app.warming = true;
    N.sim(0.3);
    const out = { t0: s.time, boxes: s.manifest.length, job: document.getElementById('jobline').textContent, plate: (document.querySelector('.hud-tl .goals') || {}).textContent || '' };
    // a full ship: +12 s, and the next one comes straight in
    const quota = s.manifest.filter((m) => !m.black).length;
    s.delivered = s.shipBase + quota;
    const before = s.time;
    s._beginSwap();
    out.bonus = s.time - before;
    out.swapRate = s.swapRate;
    N.sim(0.5);
    out.toast = document.getElementById('toasts') ? document.getElementById('toasts').textContent : '';
    out.card = !!document.querySelector('#shipcard .shipcard:not(.out)');
    let g = 0;
    while (s.phase !== 'play' && g++ < 400) N.sim(0.1);
    out.docked = { phase: s.phase, boxes: s.manifest.length, time: s.time };
    // a good run, then the clock runs out
    s.score = 5400;
    N.sim(s.time + 1);
    out.phase = s.phase;
    return out;
  });
  assert.ok(Math.abs(r.t0 - RUSH.time) < 1, 'three minutes: ' + r.t0);
  assert.equal(r.boxes, RUSH.perShip);
  assert.match(r.job, /RUSH.HOUR/);
  assert.match(r.plate, /BRONZE at 2,?500/, 'the next medal on the plate: ' + r.plate);
  assert.ok(Math.abs(r.bonus - RUSH.bonus) < 0.01, 'a full ship buys time: ' + r.bonus);
  assert.ok(r.swapRate > 2, 'the next ship comes in fast');
  assert.match(r.toast, /SHIP FULL · \+12s/);
  assert.ok(!r.card, 'no ship card in a rush');
  assert.equal(r.docked.phase, 'play');
  assert.equal(r.docked.boxes, RUSH.perShip);
  assert.ok(r.docked.time > 150 && r.docked.time < RUSH.time + RUSH.bonus, 'the clock carries over: ' + r.docked.time);
  assert.equal(r.phase, 'over');
  await page.waitForFunction(() => document.querySelector('#screens .rushcard'), null, { timeout: 15000 });
  const c = await page.evaluate(() => {
    const N = window.__nsc;
    const card = document.querySelector('#screens .rushcard');
    return { text: card.textContent.replace(/\s+/g, ' '), rush: JSON.parse(JSON.stringify(N.save.data.rush)), btns: [...card.querySelectorAll('.btn')].map((b) => b.textContent.trim()) };
  });
  assert.match(c.text, /5,?400/);
  assert.match(c.text, /SILVER/);
  assert.match(c.text, /GOLD at 8,?500/);
  assert.equal(c.rush.best, 5400);
  assert.equal(c.rush.runs, 1);
  assert.equal(c.rush.medals.silver, 1);
  assert.ok(c.btns.includes('Again') && c.btns.includes('Back to the night'), c.btns.join('|'));
  await page.evaluate(() => [...document.querySelectorAll('#screens .rushcard .btn')].find((b) => b.textContent.trim() === 'Back to the night').click());
  await page.waitForFunction(() => window.__nsc.app.session && window.__nsc.app.session.endless && !window.__nsc.app.session.rushHour && window.__nsc.app.mode === 'play', null, { timeout: 20000 });
  assert.deepEqual(page.errors, []);
});

test('a special night: STORM NIGHT on the start banner and the job line, its ships in storm weather, ×1.5 pay per box; the 06:00 report names the next one', { skip, timeout: 300000 }, async () => {
  await page.evaluate(async () => {
    const N = window.__nsc;
    Object.assign(N.save.data.flags, { coach: 4, played: true, hud: 3, rookie: 5, usedAll: true });
    N.save.data.night = 3;
    N.app.setTouchMode(false, true);
    if (N.app.session) N.app.session.phase = 'over';
    await N.app.startEndless(false, true, 31);
  });
  await page.waitForFunction(() => window.__nsc.app.mode === 'play' && window.__nsc.app.session && window.__nsc.app.session.endless, null, { timeout: 20000 });
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.app.warming = true;
    N.sim(0.2);
    const out = { banner: document.getElementById('bursts').textContent, job: document.getElementById('jobline').textContent, w0: s.level.weather.wind, mod: s.level.nightMod };
    // pay per box on a storm night (x1.5)
    let g0 = 0;
    while (!s.cargos.length && g0++ < 100) N.sim(0.1);
    const m0 = N.save.data.money;
    s.emit('placed', { cargo: s.cargos.find((c) => c.state === 'truck') || s.cargos[0], grade: 'great', pts: 400 });
    out.pay = N.save.data.money - m0;
    // the next ship: storm weather too
    s.time = 0.1;
    let g = 0;
    N.sim(0.5);
    while (s.phase !== 'play' && g++ < 400) N.sim(0.1);
    out.next = { mod: s.level.nightMod, wind: s.level.weather.wind, gusts: s.level.gusts };
    return out;
  });
  assert.match(r.banner, /STORM NIGHT/);
  assert.match(r.job, /NIGHT.3.·.STORM.×1\.5/);
  assert.equal(r.mod, 'storm');
  assert.ok(r.w0 >= 1.2);
  assert.equal(r.pay, Math.round(400 * 0.25 * 1.5));
  assert.deepEqual(r.next, { mod: 'storm', wind: r.next.wind, gusts: true });
  assert.ok(r.next.wind >= 1.2);
  // 06:00 on night 4: the report says night 5 is BULLION NIGHT
  const rep = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.save.data.night = 4;
    N.app.nightStart = { s, ships: s.stats.ships - 7, placed: 0, perfect: 0, earned: N.save.data.stats.earned, curve: [] };
    s.time = 0.1;
    N.sim(0.6);
    const card = document.querySelector('.shiftcard');
    return card ? card.textContent.replace(/\s+/g, ' ') : '';
  });
  assert.match(rep, /NEXT NIGHT: BULLION NIGHT · ×1\.25 pay/, rep);
  assert.deepEqual(page.errors, []);
});

test('the ghost of the best night: the ship card says ahead or behind it; 06:00 hands out a medal and the cabinet counts it', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 41);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    const d = N.save.data;
    N.app.warming = true;
    d.night = 2;
    d.stats.bestNight = 1000;
    d.stats.bestCurve = [100, 200, 300, 400, 500, 600, 700, 1000];
    d.medals = null;
    N.app.nightStart = { s, ships: s.stats.ships, placed: s.stats.placed, perfect: 0, earned: d.stats.earned, curve: [] };
    // ship 1: $250 taken (ghost: $100)
    d.stats.earned += 250;
    s.time = 0.1;
    N.sim(0.6);
    const card = document.querySelector('#shipcard .shipcard');
    const out = { pace: card && card.querySelector('.pacerow') ? card.querySelector('.pacerow').textContent : '', ahead: !!(card && card.querySelector('.pacerow.ahead')) };
    // the rest of the night: $1200 in all, past the record
    for (let k = 1; k < 8; k++) {
      let g = 0;
      while (s.phase !== 'play' && g++ < 400) N.sim(0.1);
      if (k === 7) d.stats.earned += 950;
      s.time = 0.1;
      N.sim(0.6);
    }
    const rep = document.querySelector('.shiftcard');
    out.report = rep ? rep.textContent.replace(/\s+/g, ' ') : '';
    out.medals = JSON.parse(JSON.stringify(d.medals || {}));
    out.curve = (d.stats.bestCurve || []).slice();
    out.best = d.stats.bestNight;
    N.app.pause();
    out.cabinet = (document.querySelector('#screens .medalrow') || {}).textContent || '';
    N.app.resume();
    return out;
  });
  assert.match(r.pace, /VS BEST NIGHT · SHIP 1.*\+\$\d+ AHEAD/, r.pace);
  assert.ok(r.ahead);
  assert.match(r.report, /GOLD/, 'a gold medal: ' + r.report);
  assert.equal(r.medals.night.gold, 1);
  assert.ok(r.best >= 1200, 'the new best night: ' + r.best);
  assert.equal(r.curve.length, 8, 'the new ghost, ship by ship');
  assert.match(r.cabinet, /MEDALS/);
  assert.deepEqual(page.errors, []);
});

test('bullion: a PERFECT landing pays it in full, a GOOD one only a sliver', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 51);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.app.warming = true;
    const c = s.cargos.find((x) => x.state === 'truck') || s.cargos[0];
    const pay = (grade) => {
      c.scored = false;
      c.type = 'bullion';
      c.typeDef = { id: 'bullion', value: 320, mass: 1.9 };
      s.combo = 0;
      s.carryT = 99;
      const s0 = s.score;
      s._award(c, grade, { soft: false, pos: c.mesh.position.clone() });
      return s.score - s0;
    };
    return { perfect: pay('perfect'), good: pay('good') };
  });
  assert.ok(r.perfect - r.good > 320 * 0.8, JSON.stringify(r));
  assert.deepEqual(page.errors, []);
});

test('Storm Gear: the wind pushes the load less', { skip, timeout: 300000 }, async () => {
  await freshRun(page, 61);
  const r = await page.evaluate(() => {
    const N = window.__nsc;
    const s = N.app.session;
    N.app.weather.wind.x = 2;
    N.app.weather.wind.z = 1;
    s.windScale = 1;
    s._fixedStep(1 / 60, true);
    const w0 = s.env.wind.x;
    N.save.data.upgrades.stormgear = 2;
    s.refreshMods();
    s._fixedStep(1 / 60, true);
    const w1 = s.env.wind.x;
    N.save.data.upgrades.stormgear = 0;
    s.refreshMods();
    return { w0, w1 };
  });
  assert.ok(Math.abs(r.w1 - r.w0 * 0.6) < 1e-6, JSON.stringify(r));
  assert.deepEqual(page.errors, []);
});
