// Commendations: small long-term goals, checked whenever a run ends.
import { SHIFTS } from './levels.js';
import { tally, BLACK_ORDER } from './story.js';

export const AWARDS = [
  { id: 'first', name: 'First Lock', desc: 'Lock your first container on board.', icon: 'lock', test: (d) => d.stats.placed >= 1 },
  { id: 'steady', name: 'Steady Hands', desc: 'Five PERFECT set-downs in one shift.', icon: 'star', test: (d, r) => r && r.stats.perfect >= 5 },
  { id: 'feather', name: 'Featherweight', desc: 'Six soft landings in one shift.', icon: 'down', test: (d, r) => r && r.stats.soft >= 6 },
  { id: 'dry', name: 'Dry Docks', desc: 'Finish shift 3 or later without losing a box.', icon: 'wave', test: (d, r, l) => r && r.success && l && !l.endless && l.n >= 3 && r.stats.lost === 0 },
  { id: 'chain', name: 'Chain Gang', desc: 'Reach a x8 combo.', icon: 'bolt', test: (d, r) => r && r.bestCombo >= 8 },
  { id: 'gust', name: 'Gust Buster', desc: 'Three stars on Crosswind.', icon: 'wind', test: (d) => (d.shifts.s04 || {}).stars >= 3 },
  { id: 'glass', name: 'Glass Whisperer', desc: 'Clear Handle With Care without a single loss.', icon: 'glass', test: (d, r, l) => r && r.success && l && l.id === 's06' && r.stats.lost === 0 },
  { id: 'storm', name: 'Storm Rider', desc: 'Bring the last ship home in The Storm.', icon: 'rain', test: (d) => (d.shifts.s12 || {}).stars >= 1 },
  { id: 'night', name: 'Employee of the Night', desc: 'Three stars on every shift.', icon: 'trophy', test: (d) => SHIFTS.every((s) => (d.shifts[s.id] || {}).stars >= 3) },
  { id: 'overtime', name: 'Overtime Hero', desc: 'Send out three ships in one Overtime run.', icon: 'infinity', test: (d, r, l) => r && l && l.endless && r.ships >= 3 },
  { id: 'payday', name: 'Payday', desc: 'Earn $10,000 in total.', icon: 'coin', test: (d) => d.stats.earned >= 10000 },
  { id: 'scales', name: 'Thumb on the Scale', desc: 'Catch five mis-declared boxes at the load cell.', icon: 'scale', test: (d) => (d.stats.busted || 0) >= 5 },
  { id: 'clean', name: 'Clean Manifest', desc: 'Finish a shift with spot checks: every one weighed right, none shipped wrong.', icon: 'badge', test: (d, r, l) => r && r.success && l && l.checks > 0 && !r.stats.smuggled && !r.stats.falseAlarm && r.stats.lost === 0 },
  { id: 'file', name: 'The Pier Seven File', desc: 'Decide the fate of all five unlisted boxes.', icon: 'file', test: (d) => tally(d.story).n >= BLACK_ORDER.length },
  { id: 'tide', name: 'High Tide', desc: 'Give the harbour back what was taken from it.', icon: 'eye', test: (d) => tally(d.story).sea >= 3 && tally(d.story).n >= BLACK_ORDER.length },
  { id: 'longhaul', name: 'Long Haul', desc: 'Lock ten forty-foot containers on board.', icon: 'box', test: (d) => (d.stats.long || 0) >= 10 },
  { id: 'regular', name: 'Regular', desc: 'Work Tonight’s Shift three nights in a row.', icon: 'moon', test: (d) => ((d.daily || {}).bestStreak || 0) >= 3 },
  { id: 'owl', name: 'Night Owl', desc: 'Three stars on Tonight’s Shift.', icon: 'star', test: (d, r, l) => r && l && l.daily && r.stars >= 3 },
  { id: 'rushmedal', name: 'Rush Hour', desc: 'Win a medal in Rush Hour.', icon: 'clock', test: (d) => Object.keys((d.rush || {}).medals || {}).length > 0 },
  { id: 'rushgold', name: 'Golden Hour', desc: 'Gold in Rush Hour.', icon: 'trophy', test: (d) => !!(((d.rush || {}).medals || {}).gold || ((d.rush || {}).medals || {}).platinum) },
  { id: 'rushplat', name: 'Platinum Hands', desc: 'Platinum in Rush Hour.', icon: 'star', test: (d) => !!((d.rush || {}).medals || {}).platinum },
  { id: 'dailyrush', name: 'Same Ships for Everyone', desc: 'Run the Daily Rush three days in a row.', icon: 'moon', test: (d) => ((d.dailyRush || {}).bestStreak || 0) >= 3 },
  { id: 'bullion', name: 'Bullion Baron', desc: 'Five PERFECT bullion landings.', icon: 'coin', test: (d) => (d.stats.bullion || 0) >= 5 },
  { id: 'stormnight', name: 'Storm Chaser', desc: 'Work a whole Storm Night to 06:00.', icon: 'rain', test: (d) => (d.stats.stormNights || 0) >= 1 },
  { id: 'contractor', name: 'Contractor', desc: 'Complete three night contracts.', icon: 'file', test: (d) => (d.stats.contracts || 0) >= 3 },
  { id: 'onfire', name: 'On Fire', desc: 'A five-box combo of clean landings: the crane catches fire.', icon: 'flame', test: (d) => (d.stats.fires || 0) >= 1 },
  { id: 'cabinet', name: 'Medal Cabinet', desc: 'Five medals against your best night.', icon: 'trophy', test: (d) => Object.values((d.medals || {}).night || {}).reduce((a, b) => a + b, 0) >= 5 },
  { id: 'butter', name: 'Butterfingers', desc: 'Lose ten containers. The harbour master is keeping count.', icon: 'box', test: (d) => d.stats.lost >= 10 },
];

/** Returns the awards newly earned by this result (and records them). */
export function checkAwards(data, result, level) {
  data.awards = data.awards || {};
  const fresh = [];
  for (const a of AWARDS) {
    if (data.awards[a.id]) continue;
    let ok = false;
    try {
      ok = !!a.test(data, result, level);
    } catch (e) {}
    if (ok) {
      data.awards[a.id] = Date.now();
      fresh.push(a);
    }
  }
  return fresh;
}
