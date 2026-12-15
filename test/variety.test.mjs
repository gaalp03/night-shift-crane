// The night keeps changing (variety.js): a new wrinkle every ship or two for the first dozen ships,
// each with one short line; goals that are not always "load them all"; rounds of 30-90 s; something
// new at least every 2-3 minutes through the first 15 minutes (a pessimistic clock: every ship runs
// its whole clock, plus the ship change).
import test from 'node:test';
import assert from 'node:assert/strict';
import { endlessShip } from '../src/game/levels.js';
import { NOVELTIES, SCHEDULE, LIVERIES, liveryFor, newOn } from '../src/game/variety.js';

const SWAP = 8.5; // seconds: sail out + come in (+ a beat)

test('every wrinkle has its one line and its first ship; nothing new is missed in the first twelve ships', () => {
  for (const s of SCHEDULE) for (const id of s.add) assert.ok(NOVELTIES[id] && NOVELTIES[id].length < 80, id + ' has a short line');
  for (const seed of [1, 12345, 777, 4242, 99]) {
    for (const s of SCHEDULE) {
      const d = endlessShip(s.n, seed);
      const rare = d.rare ? [d.rare.kind] : [];
      for (const id of s.add) assert.ok(d.features.includes(id) || rare.includes(id), `seed ${seed}: ship ${s.n + 1} brings ${id} (${d.features} / ${rare})`);
    }
  }
});

test('something new at least every 2-3 minutes for the first 15 minutes, rounds of 30-90 s, auto-next', () => {
  for (const seed of [1, 12345, 777]) {
    let t = 0;
    let last = 0;
    const seen = new Set();
    const firsts = [];
    for (let n = 0; t < 15 * 60; n++) {
      const d = endlessShip(n, seed);
      // (the first three ships are the on-ramp: longer clocks; from ship 4, 30-90 s rounds)
      assert.ok(n < 3 ? d.roundTime <= 150 : d.roundTime >= 30 && d.roundTime <= 90, `ship ${n + 1}: a ${d.roundTime} s round`);
      const fresh = [...d.features, ...(d.rare ? [d.rare.kind] : [])].filter((f) => !seen.has(f));
      fresh.forEach((f) => seen.add(f));
      if (fresh.length || n === 0) {
        assert.ok(t - last <= 180, `seed ${seed}: ${Math.round(t - last)} s without anything new before ship ${n + 1}`);
        last = t;
        firsts.push(`${n + 1}@${Math.round(t)}s:${fresh.join('+')}`);
      }
      t += d.roundTime + SWAP;
    }
    assert.ok(seen.size >= 14, `seed ${seed}: ${seen.size} different wrinkles in 15 minutes — ${firsts.join(' ')}`);
  }
});

test('ship goals turn: precision, speed, combo, zero-sway and clean runs all come up in the first dozen ships; VIP, storm and lucky boxes too', () => {
  const kinds = new Set();
  let vip = 0;
  let storm = 0;
  let bonus = 0;
  let rush = 0;
  let tight = 0;
  for (let n = 0; n < 12; n++) {
    const d = endlessShip(n, 2024);
    kinds.add(d.goal.kind);
    assert.ok(d.goal.text && d.goal.n >= 1, 'a goal with a target: ' + JSON.stringify(d.goal));
    if (d.goal.kind !== 'load') assert.ok(d.goal.reward >= 100, 'a goal pays');
    vip += d.vip ? 1 : 0;
    storm += d.storm ? 1 : 0;
    bonus += d.manifest.some((m) => m.bonus) ? 1 : 0;
    rush += d.manifest.some((m) => m.rush) ? 1 : 0;
    tight += d.manifest.some((m) => m.tight) ? 1 : 0;
  }
  for (const k of ['load', 'precision', 'speed', 'combo', 'steady', 'clean']) assert.ok(kinds.has(k), 'goal kind ' + k);
  assert.ok(vip >= 1 && storm >= 2 && bonus >= 1 && rush >= 1 && tight >= 1, JSON.stringify({ vip, storm, bonus, rush, tight }));
  // the first ship is plain but for one heavy box at the end (the first new thing, inside two minutes)
  assert.ok(endlessShip(0, 5).manifest.every((m) => m.type === 'std'), 'ship 1: plain boxes');
  assert.ok(endlessShip(1, 5).manifest.some((m) => m.type === 'heavy'), 'ship 2: the first heavy box');
  assert.equal(endlessShip(0, 5).goal.kind, 'load');
});

test('the line for a wrinkle is shown once: newOn() only lists what this player has not met', () => {
  const d = endlessShip(5, 3);
  const all = newOn(d, {});
  assert.ok(all.includes('gusts') && all.includes('bonus'), JSON.stringify(all));
  assert.deepEqual(newOn(d, Object.fromEntries(all.map((f) => [f, true]))), []);
});

test('liveries open up with the ships worked; a VIP ship wears gold', () => {
  assert.equal(liveryFor(0, 3, false), null);
  const seen = new Set();
  for (let n = 0; n < 20; n++) seen.add(liveryFor(30, n, false));
  for (const l of LIVERIES) assert.ok(seen.has(l.style), 'livery ' + l.name + ' sails');
  assert.equal(liveryFor(0, 0, true), 8);
});
