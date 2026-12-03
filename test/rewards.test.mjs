// The crane's extras (Node, no browser): the crane shop (the old ladder's cosmetics, for cash), the port fund cap, the fund shop, story
// perks, and which ships are storm ships.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CRANE_SHOP, buyFromShop, awardFund, FUND_CAP, buyWithFund, FUND_SHOP, unlockEpisodePerk, EPISODE_PERKS, applyPerks } from '../src/game/rewards.js';
import { endlessShip, isStormShip, upgradeMods, STORM_EVERY } from '../src/game/levels.js';

test('crane shop: the old ladder’s paints, lamps, gold plate and Berth B, for cash; bought once, never below zero', () => {
  for (const id of ['paint_dawn', 'lamp_led', 'paint_rust', 'paint_ice', 'lamp_green', 'rig_owl', 'plate_gold', 'berth_b']) assert.ok(CRANE_SHOP.find((x) => x.id === id && x.price > 0), id + ' for sale');
  const d = { money: 700 };
  assert.equal(buyFromShop(d, 'lamp_led'), null, 'too dear');
  assert.equal(d.money, 700);
  assert.equal(buyFromShop(d, 'paint_dawn').paint, 'dawn');
  assert.equal(d.money, 100);
  assert.ok(d.unlocks.paint_dawn);
  d.money = 1e6;
  assert.equal(buyFromShop(d, 'paint_dawn'), null, 'once');
  assert.ok(buyFromShop(d, 'berth_b'));
  assert.ok(applyPerks({ tolMul: 1, swayMul: 1, timeMul: 1, hoist: 1 }, d.unlocks, 'B').berthB, 'Berth B works once bought');
});

test('port fund: only from the daily ship, capped per calendar day; spent on things money cannot buy', () => {
  const d = { money: 1e9 };
  assert.equal(awardFund(d, { success: true, stars: 3 }, '2026-11-26'), 3);
  assert.equal(awardFund(d, { success: true, stars: 3 }, '2026-11-26'), 0, `the cap is ${FUND_CAP} a day`);
  assert.equal(awardFund(d, { success: false, stars: 0 }, '2026-11-27'), 0, 'a failed shift pays no fund');
  assert.equal(awardFund(d, { success: true, stars: 1 }, '2026-11-27'), 1);
  assert.equal(d.fund.n, 4);
  const gold = FUND_SHOP.find((x) => x.id === 'paint_gold');
  assert.ok(!buyWithFund(d, 'paint_gold') || d.fund.n >= 0, 'never below zero');
  d.fund.n = gold.cost;
  assert.ok(buyWithFund(d, 'paint_gold'));
  assert.equal(d.fund.n, 0);
  assert.equal(d.money, 1e9, 'money is not touched');
  assert.ok(!buyWithFund(d, 'paint_gold'), 'owned once');
});

test('story: every episode unlocks a crane perk that changes the numbers', () => {
  const d = {};
  const base = upgradeMods({}, '', {}, '');
  for (const key of Object.keys(EPISODE_PERKS)) assert.ok(unlockEpisodePerk(d, key), key);
  assert.equal(unlockEpisodePerk(d, 's03'), null, 'once');
  const m = upgradeMods({}, '', d.unlocks, '');
  assert.ok(m.tolMul > base.tolMul && m.swayMul > base.swayMul && m.timeMul > base.timeMul && m.hoist > base.hoist && m.payMul > base.payMul);
  // Berth B: only once unlocked and chosen
  assert.equal(applyPerks(upgradeMods(), { berth_b: true }, 'A').berthB, false);
  assert.equal(applyPerks(upgradeMods(), { berth_b: true }, 'B').payMul, 1.25);
});

test('storm ships: every fifth ship, telegraphed by her definition; the others are ordinary', () => {
  const storms = [];
  for (let n = 0; n < 16; n++) if (isStormShip(n)) storms.push(n + 1);
  assert.deepEqual(storms, [5, 10, 15], 'ships 5, 10, 15');
  assert.equal(STORM_EVERY, 5);
  const s = endlessShip(4, 1234);
  assert.equal(s.storm, true);
  assert.equal(s.name, 'Storm ship');
  assert.ok(s.weather.storm >= 1, 'she brings the storm');
  assert.equal(endlessShip(3, 1234).storm, false);
});
