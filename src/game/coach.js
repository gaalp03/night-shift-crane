// In-play coaching without reading: a big bobbing arrow on the thing that matters, a ghost hand that
// shows the gesture, and one or two words at most. It also decides what the crane does by itself while
// a control has not been taught yet.
import * as THREE from 'three';
import { h } from '../core/util.js';
import { icon } from '../ui/icons.js';
import { input } from '../core/input.js';

// the LOWER hint: after this long hovering (s), shown this long (s), at most once per `every` s
const HOVER = { after: 4, show: 3.5, every: 15 };
const _lw = new THREE.Vector3();
const K = (...keys) => keys.map((k) => `<span class="kbd">${k}</span>`).join('');
const ARROWS = K('←', '→', '↑', '↓');
// gamepad glyphs (Xbox layout, the common one): face buttons round, triggers and sticks as caps
const G = (...b) => b.map((x) => `<span class="gpad${x.length > 1 ? ' wide' : ''}">${x}</span>`).join('');
/**
 * Every control, for every way of playing: key caps for the keyboard, the on-screen buttons' own icons
 * for the touch pad, the gamepad's buttons. (The LOWER key is Q: the down arrow moves the gantry.)
 */
export const CONTROLS = {
  keys: { move: `${K('W', 'A', 'S', 'D')}<i>or</i>${ARROWS}`, lower: K('Q'), hoist: K('E'), grab: K('SPACE'), drop: K('SPACE'), camera: K('C'), horn: K('H') },
  pad: { move: icon('move'), lower: icon('down'), hoist: icon('up'), grab: icon('lock'), drop: icon('unlock'), camera: icon('camera') },
  gamepad: { move: G('L'), lower: G('LT'), hoist: G('RT'), grab: G('A'), drop: G('A'), camera: G('Y'), horn: G('B') },
};
export const WORDS = { move: 'MOVE', lower: 'LOWER', hoist: 'HOIST', grab: 'GRAB', drop: 'DROP', camera: 'VIEW', horn: 'HORN' };
// the touch pad's button for each action (the ghost hand taps it)
const PAD_BTN = { lower: 'dn', hoist: 'up', grab: 'lock', drop: 'lock' };
// a control is "known" after this many uses (until then it is shown each time it is needed)
const KNOWN = 2;
// a still-new control is shown again when the player has been idle this long (s) where it is needed
const REMIND = 7;
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

export class Coach {
  /**
   * @param save     save store (flags.coach = how many lessons are done)
   * @param scheme   () => 'touch' (one-finger) | 'pad' (manual on-screen stick + buttons) | 'mouse' | 'keys'
   * @param project  (Vector3) => { x, y, behind }: world to screen
   * @param dropRect () => DOMRect of the big DROP button, or null when it is not on screen
   * @param padRect  (name: 'lock' | 'up' | 'dn') => DOMRect of a touch-pad button, or null
   */
  constructor(save, scheme, project, dropRect, padRect) {
    this.save = save;
    this.scheme = scheme;
    this.project = project || null;
    this.dropRect = dropRect || (() => null);
    this.padRect = padRect || (() => null);
    this._held = {};
    this._tipUntil = {};
    this.root = document.getElementById('coach');
    this.key = '';
    // the guide layer: arrow + ghost hand, positioned every frame
    this.layer = h('div#guide');
    this.arrow = h('div.garrow', { html: '<svg viewBox="0 0 48 48"><path d="M24 44L4 20h12V4h16v16h12z"/></svg>' });
    this.hand = h('div.ghand', h('i.ripple'), h('span', { html: icon('hand') }));
    this.layer.append(this.arrow, this.hand);
    const ui = document.getElementById('ui');
    if (ui) ui.appendChild(this.layer);
    this._pos = { ax: -1, ay: -1, fx: -1, fy: -1, tx: -1, ty: -1 };
  }

  get step() {
    return this.save.data.flags.coach || 0;
  }

  advance(to) {
    const f = this.save.data.flags;
    if ((f.coach || 0) >= to) return;
    f.coach = to;
    this.save.commit();
  }

  /** How often the player has used a control on this device (`flags.used[scheme][action]`). */
  used(sc, a) {
    const f = this.save.data.flags;
    if (f.usedAll) return 99;
    const n = ((f.used || {})[sc] || {})[a] || 0;
    // (a veteran from before these hints were counted knows the crane: only view and horn are news)
    if (!n && !(f.used && f.used[sc]) && (this.save.data.stats.placed || 0) >= 20 && a !== 'camera' && a !== 'horn') return KNOWN;
    return n;
  }

  /** The player used a control (the lock is counted by the game, the axes here). */
  onUse(a, sc = this.scheme()) {
    const f = this.save.data.flags;
    const U = (f.used = f.used || {});
    const m = (U[sc] = U[sc] || {});
    m[a] = (m[a] || 0) + 1;
    if (m[a] <= 6) this.save.commit();
  }

  /** Count each new press of a movement or hoist control (on its rising edge). */
  _track(sc) {
    if (sc === 'touch' || sc === 'mouse') return;
    const now = { move: Math.abs(input.axisX) + Math.abs(input.axisZ) > 0.3, hoist: input.hoist > 0.3, lower: input.hoist < -0.3 };
    for (const a in now) {
      if (now[a] && !this._held[a]) this.onUse(a, sc);
      this._held[a] = now[a];
    }
  }

  /** What the crane needs from the player right now, and where (manual schemes). */
  _need(s, g, seat) {
    const rig = s.rig;
    const spr = rig.sprPos;
    if (!rig.carry) {
      const box = this._truckBox(s);
      if (g && g.ready) return { a: 'grab', at: g.cargo.mesh.getWorldPosition(_b) };
      if (g && Math.hypot(g.lx, g.lz) < 0.8) return { a: 'lower', at: g.cargo.mesh.getWorldPosition(_b) };
      if (!box) return null;
      // right over the box, high up: come down to it
      if (Math.hypot(box.x - spr.x, box.z - spr.z) < 1.0 && spr.y - box.y > 2.4) return { a: 'lower', at: box };
      if (s.altitude < 2.5 && Math.hypot(box.x - spr.x, box.z - spr.z) > 3) return { a: 'hoist', at: box };
      return { a: 'move', at: box };
    }
    const slot = s.guideSlot;
    if (seat && seat.seated && seat.valid) return { a: 'drop', at: slot || spr };
    if (seat && seat.err < 0.8 && seat.gap > 0.4) return { a: 'lower', at: slot || spr };
    if (!slot) return null;
    if (s.altitude < 3 && Math.hypot(slot.x - spr.x, slot.z - spr.z) > 3) return { a: 'hoist', at: slot };
    return { a: 'move', at: slot };
  }

  /** The other controls (view, horn), once each, at a calm moment after the first few boxes. */
  _tip(s, sc, idle) {
    const C = CONTROLS[sc];
    if (!C || s.rig.carry || (s.stats.placed || 0) < 3 || idle < 1.5) return null;
    for (const a of ['camera', 'horn']) {
      if (!C[a] || this.used(sc, a) > 0) continue;
      const until = this._tipUntil[a];
      if (until == null) this._tipUntil[a] = s.elapsed + 4.5;
      else if (s.elapsed > until) continue;
      return { word: WORDS[a], keys: C[a], arrow: null };
    }
    return null;
  }

  /** What runs itself. Finger and mouse (one-touch): everything but steering. Keys: whatever has not been taught yet. */
  automation(s) {
    const sc = this.scheme();
    const st = this.step;
    // manual control (keys, or the on-screen stick + buttons): the player drives; only the hoist
    // helps out until it has been taught
    if (sc === 'keys' || sc === 'pad' || sc === 'gamepad') return { hoist: st < 2, lock: !!s.mods.autoLock, release: false };
    return { hoist: true, lock: true, release: st >= 1 };
  }

  _truckBox(s) {
    // the parked truck's box; failing that, the one rolling in
    let any = null;
    for (const l of s.lanes) {
      const t = l.truck;
      if (!t || !t.cargo || !t.cargo.mesh || t.cargo.discharge) continue;
      if (t.parked) return t.cargo.mesh.getWorldPosition(_b);
      any = any || t;
    }
    return any ? any.cargo.mesh.getWorldPosition(_b) : null;
  }

  /**
   * Called every frame in play; picks at most one lesson.
   * @param idle  seconds since the player last touched anything
   */
  update(s, idle = 0) {
    if (!s || s.phase !== 'play') return this._show(null);
    s.auto = this.automation(s);
    this._track(this.scheme());
    // a gust has swung the load out: drive the trolley towards it (the ghost hand shows the counter-swing)
    const ct = this.counter;
    // (one finger or the mouse: the crane steers itself, there is nothing to counter by hand)
    if (ct && (this.scheme() === 'touch' || this.scheme() === 'mouse')) this.counter = null;
    else if (ct) {
      const rig = s.rig;
      if (!rig.carry || s.elapsed > ct.until) this.counter = null;
      else {
        const ox = rig.sprPos.x - rig.x;
        const oz = rig.sprPos.z - rig.z;
        const sc = this.scheme();
        const xMajor = Math.abs(ox) >= Math.abs(oz);
        const key = xMajor ? (ox > 0 ? '→' : '←') : oz > 0 ? '↓' : '↑';
        const from = (this._cf || (this._cf = new THREE.Vector3())).set(rig.x, rig.sprPos.y + 1.2, rig.z);
        const to = (this._ct || (this._ct = new THREE.Vector3())).set(rig.sprPos.x + ox * 1.8, rig.sprPos.y + 1.2, rig.sprPos.z + oz * 1.8);
        return this._show({ word: 'COUNTER', keys: sc === 'keys' ? K(key) : sc === 'pad' ? icon('move') : sc === 'gamepad' ? G('L') : '', arrow: null, hand: { mode: 'drag', from, to } }, true);
      }
    }
    // hovering over the target (a slot, or the box on the truck) without coming down: LOWER + arrow
    const low = this._lowerHint(s);
    if (low) return this._show(low, true);
    // a box with no room aboard goes back ashore: always said, always pointed at (never a silent dead end)
    if (s.noSlotCargo && s.rig.carry === s.noSlotCargo) {
      const sd = s.seat;
      const there = sd && sd.seated && sd.valid;
      return this._show({ word: there ? 'DROP' : 'RETURN', keys: icon('truck'), arrow: s.guideSlot }, false);
    }
    // a box in the wrong place: point at it, then at where it belongs (any time, not just in lessons)
    const fx = this.fix;
    if (fx && fx.cargo) {
      const c = fx.cargo;
      if (c.counted || c.lost || c.state === 'gone' || fx.t-- <= 0) this.fix = null;
      else {
        const carried = s.rig.carry === c;
        const at = carried ? s.guideSlot : c.mesh.getWorldPosition(_b);
        return this._show({ word: carried ? 'HERE' : 'MOVE', keys: icon(carried ? 'check' : 'retry'), arrow: at }, false);
      }
    }
    const sc = this.scheme();
    const one = sc === 'touch' || sc === 'mouse'; // one-touch: drag to steer, tap / click to lock or let go
    const pad = sc === 'pad';
    const C = CONTROLS[sc] || CONTROLS.keys;
    const st = this.step;
    const rig = s.rig;
    const g = s.wantedGrab();
    const seat = s.seat;
    const spr = rig.sprPos;
    let p = null;
    if (st === 0) {
      // the very first box hangs over its slot: one action and it pays (the DROP button is the prompt)
      if (rig.carry) p = { word: '', arrow: s.guideSlot || spr, hand: { mode: 'tap', to: 'drop' } };
    } else if (!one) {
      // keyboard, touch pad, gamepad: whatever the crane needs right now, with its own key or button,
      // every time it is needed until the player has used it; later, again when they stall there
      const need = this._need(s, g, seat);
      if (need) {
        const n = this.used(sc, need.a);
        const auto = (need.a === 'hoist' && s.auto.hoist) || (need.a === 'grab' && s.auto.lock);
        if (!auto && (n < KNOWN || (n < 6 && idle > (this.remind || REMIND))))
          p = { word: WORDS[need.a], keys: C[need.a], arrow: need.at, hand: pad && PAD_BTN[need.a] ? { mode: 'tap', to: 'btn:' + PAD_BTN[need.a] } : null };
      }
      if (!p) p = this._tip(s, sc, idle);
    } else if (st === 1) {
      if (!rig.carry) {
        const box = this._truckBox(s);
        p = { word: 'DRAG', keys: '', arrow: box, hand: box ? { mode: 'drag', from: spr, to: box } : null };
      } else {
        const slot = s.guideSlot;
        p = { word: 'DRAG', keys: '', arrow: slot, hand: slot ? { mode: 'drag', from: spr, to: slot } : null };
      }
    }
    if (!p && st === 3) p = this._comboT == null || this._comboT > 0 ? { word: 'COMBO', keys: icon('star') } : null;
    // nothing pressed for a while on the first boxes: everything pulses harder
    const nudge = !!p && st <= 1 && idle > 4;
    this._show(p, nudge);
  }

  /**
   * The hook has hung over its target for more than HOVER.after s without paying out: say LOWER, with
   * the arrow on the target, for a few seconds; again at most every HOVER.every s.
   */
  _lowerHint(s) {
    const sc = this.scheme();
    const dt = this._lastE == null ? 0 : Math.max(0, s.elapsed - this._lastE);
    this._lastE = s.elapsed;
    if (sc === 'touch') return null; // (one-finger: the hoist works by itself)
    const rig = s.rig;
    let over = null;
    if (rig.carry) {
      const seat = s.seat;
      if (seat && seat.err < 1.2 && seat.gap > 1.2 && seat.problem !== 'full' && s.guideSlot) over = s.guideSlot;
    } else {
      // (any height: the grab finder only looks a few metres down)
      const sp = rig.sprPos;
      for (const k of s.cargos) {
        if (k.state !== 'truck' || !k.truck || !k.truck.parked || k.truck.purpose !== 'deliver') continue;
        const p = k.mesh.getWorldPosition(_lw);
        if (Math.hypot(p.x - sp.x, p.z - sp.z) < 1.0 && sp.y - p.y > 2.4) {
          over = p;
          break;
        }
      }
    }
    const coming = rig.vr > 0.05;
    // (hovering: more or less parked over it — small corrections count, passing over does not)
    const parked = Math.hypot(rig.vx, rig.vz) < 1.0;
    this._hoverT = over && !coming && parked ? (this._hoverT || 0) + dt : 0;
    if (!over || coming) this._lowerUntil = 0;
    if (this._hoverT > HOVER.after && s.elapsed - (this._lowerAt == null ? -1e9 : this._lowerAt) > HOVER.every) {
      this._lowerAt = s.elapsed;
      this._lowerUntil = s.elapsed + HOVER.show;
      this.lowerShown = (this.lowerShown || 0) + 1;
    }
    if (!over || !(s.elapsed < this._lowerUntil)) return null;
    return { word: 'LOWER', keys: (CONTROLS[sc] || CONTROLS.keys).lower, arrow: over, hand: sc === 'pad' ? { mode: 'tap', to: 'btn:dn' } : null };
  }

  tick(dt) {
    if (this.step === 3) {
      this._comboT = (this._comboT == null ? 7 : this._comboT) - dt;
      if (this._comboT <= 0) this.advance(4);
    }
  }

  /** A box has been placed: the next lesson begins. */
  onPlaced() {
    const st = this.step;
    const one = this.scheme() === 'touch' || this.scheme() === 'mouse';
    if (st < 3) this.advance(one && st >= 1 ? 3 : st + 1);
  }

  _screen(v) {
    if (!v || !this.project) return null;
    if (v === 'drop') {
      const r = this.dropRect();
      return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    }
    if (typeof v === 'string' && v.startsWith('btn:')) {
      const r = this.padRect(v.slice(4));
      return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    }
    const q = this.project(_a.copy(v));
    return q.behind ? null : q;
  }

  _show(p, nudge = false) {
    // the word pill (rebuilt only when it changes)
    const key = p ? (p.word || '') + (p.keys || '') + nudge : '';
    if (key !== this.key) {
      this.key = key;
      this.root.innerHTML = '';
      const on = !!(p && (p.word || p.keys));
      this.root.classList.toggle('on', on);
      if (on) this.root.appendChild(h('div.coachpill.gword' + (nudge ? '.nudge' : ''), p.keys ? h('span.keys', { html: p.keys }) : null, p.word ? h('span.txt', p.word) : null));
    }
    this.layer.classList.toggle('nudge', nudge);
    document.body.classList.toggle('coach-nudge', nudge);
    // the arrow sits on its target and bobs
    const a = p && this._screen(p.arrow);
    this.arrow.classList.toggle('on', !!a);
    if (a) this._move('a', a.x, a.y, this.arrow, '--x', '--y');
    // the ghost hand taps the DROP button or drags from the spreader to the target
    const hd = p && p.hand;
    const from = hd && hd.mode === 'drag' ? this._screen(hd.from) : null;
    const to = hd ? this._screen(hd.to) : null;
    const showHand = !!(to && (hd.mode === 'tap' || from));
    this.hand.classList.toggle('on', showHand);
    this.hand.classList.toggle('tap', showHand && hd.mode === 'tap');
    this.hand.classList.toggle('drag', showHand && hd.mode === 'drag');
    if (showHand) {
      this._move('t', to.x, to.y, this.hand, '--tx', '--ty');
      if (from) this._move('f', from.x, from.y, this.hand, '--fx', '--fy');
    }
  }

  /** Style variables only change when the point has really moved (no layout churn). */
  _move(k, x, y, el, vx, vy) {
    const P = this._pos;
    if (Math.abs(P[k + 'x'] - x) < 1.5 && Math.abs(P[k + 'y'] - y) < 1.5) return;
    P[k + 'x'] = x;
    P[k + 'y'] = y;
    el.style.setProperty(vx, Math.round(x) + 'px');
    el.style.setProperty(vy, Math.round(y) + 'px');
  }

  hide() {
    this._show(null);
  }
}
