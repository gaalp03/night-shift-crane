// Funnel analytics: a tiny event hook. Events go to:
//   - ByteBrew (CrazyGames' analytics partner), started after the first gameplay frame with the keys in
//     src/analytics.config.js; until it is up, events wait in a short queue; if it never comes up
//     (offline, ad blocker), they are dropped without a sound
//   - any function assigned to window.NSC_ANALYTICS(name, params)
//   - sinks added with analytics.addSink(fn)
// Events are also kept in a small ring buffer (analytics.log) for local inspection / QA.
// A player who opts out on privacy.html (localStorage 'nsc.analytics' = 'off') sends nothing.

import { BYTEBREW } from '../analytics.config.js';

const sinks = new Set();
const once = new Set();
const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
const OPT_KEY = 'nsc.analytics';
const QUEUE_MAX = 60;

// ByteBrew: 'off' → 'loading' → 'ready' | 'failed'
const bb = { state: 'off', api: null, queue: [] };

function optedOut() {
  try {
    return localStorage.getItem(OPT_KEY) === 'off';
  } catch (e) {
    return false;
  }
}

/** Local, LAN and test pages do not report (unless ?bytebrew=1 or window.NSC_BYTEBREW = 'force'). */
function realHost() {
  try {
    if (window.NSC_BYTEBREW === 'off') return false;
    if (window.NSC_BYTEBREW === 'force' || /[?&]bytebrew=1\b/.test(location.search)) return true;
    const h = location.hostname || '';
    if (location.protocol === 'file:' || !h) return false;
    if (h === 'localhost' || /\.local$/.test(h) || /^(127\.|10\.|192\.168\.|0\.0\.0\.0$|\[?::1\]?$)/.test(h)) return false;
    return true;
  } catch (e) {
    return false;
  }
}

/** Flat ByteBrew parameters: strings and numbers only, no separators. */
function bbParams(params) {
  const out = {};
  let n = 0;
  for (const k of Object.keys(params || {})) {
    const v = params[k];
    if (v == null || n >= 10) continue;
    out[k] = typeof v === 'number' ? (Number.isFinite(v) ? v : 0) : String(v).replace(/[;=]/g, '_').slice(0, 64);
    n++;
  }
  return out;
}

function bbSend(name, params) {
  try {
    const p = bbParams(params);
    if (Object.keys(p).length) bb.api.newCustomEvent(name, p);
    else bb.api.newCustomEvent(name);
  } catch (e) {}
}

export const analytics = {
  log: [],
  /** ByteBrew's state, for QA: 'off' | 'loading' | 'ready' | 'failed' */
  get byteBrew() {
    return bb.state;
  },
  /** why ByteBrew did not come up, if it did not (QA) */
  get byteBrewError() {
    return bb.error || '';
  },

  addSink(fn) {
    sinks.add(fn);
  },

  /** Will ByteBrew run on this page? (config present, a real host, the player has not opted out) */
  byteBrewEnabled() {
    return !!(BYTEBREW.enabled && BYTEBREW.gameId && BYTEBREW.sdkKey) && realHost() && !optedOut();
  },

  /** Is anything beyond the platform SDK listening? (decides whether the privacy note is shown) */
  external() {
    try {
      return this.byteBrewEnabled() || typeof window.NSC_ANALYTICS === 'function' || sinks.size > 0;
    } catch (e) {
      return false;
    }
  },

  /**
   * Start ByteBrew, off the critical path: call it once gameplay is on screen. Loading, init and the
   * network all happen later and in the background; any failure just leaves analytics local.
   */
  startByteBrew(version) {
    if (bb.state !== 'off' || !this.byteBrewEnabled()) return;
    bb.state = 'loading';
    const fail = (err) => {
      bb.state = 'failed';
      bb.error = err ? String((err && err.message) || err).slice(0, 200) : 'unavailable';
      bb.queue.length = 0;
    };
    const boot = () => {
      import('../vendor/bytebrew-sdk.cjs')
        .then((m) => {
          const api = m && (m.ByteBrew || (m.default && m.default.ByteBrew));
          if (!api || typeof api.initializeByteBrew !== 'function') return fail('no SDK export');
          bb.api = api;
          api.initializeByteBrew(BYTEBREW.gameId, BYTEBREW.sdkKey, String(version || '0'));
          // events wait until ByteBrew has a session; if it never gets one, they are dropped
          const until = performance.now() + (BYTEBREW.readyTimeout || 20000);
          const poll = () => {
            let up = false;
            try {
              up = !!api.isByteBrewInitialized();
            } catch (e) {}
            if (up) {
              bb.state = 'ready';
              const q = bb.queue.splice(0);
              for (const [name, p] of q) bbSend(name, p);
              return;
            }
            if (performance.now() > until) return fail('no session from ByteBrew');
            setTimeout(poll, 400);
          };
          poll();
        })
        .catch(fail);
    };
    try {
      setTimeout(() => {
        try {
          if (typeof requestIdleCallback === 'function') requestIdleCallback(boot, { timeout: 3000 });
          else boot();
        } catch (e) {
          fail();
        }
      }, BYTEBREW.startDelay || 0);
    } catch (e) {
      fail();
    }
  },

  /** Record an event. `params` should stay flat (strings / numbers). */
  track(name, params = {}) {
    const p = { ...params, t: Math.round((performance.now() - t0) / 100) / 10 };
    this.log.push({ name, p });
    if (this.log.length > 200) this.log.shift();
    if (optedOut()) return;
    if (bb.state === 'ready') bbSend(name, params);
    else if (bb.state === 'loading' || (bb.state === 'off' && this.byteBrewEnabled())) {
      // (the first events of a visit are the funnel: keep those, drop the overflow)
      if (bb.queue.length < QUEUE_MAX) bb.queue.push([name, params]);
    }
    try {
      if (typeof window.NSC_ANALYTICS === 'function') window.NSC_ANALYTICS(name, p);
    } catch (e) {}
    for (const fn of sinks) {
      try {
        fn(name, p);
      } catch (e) {}
    }
  },

  /** Same, but at most once per page session (funnel steps). */
  trackOnce(name, params) {
    if (once.has(name)) return;
    once.add(name);
    this.track(name, params);
  },
};

/** The bucket a visit's length falls in, for the session_length event. */
export function sessionBucket(sec) {
  return sec < 60 ? '0-60s' : sec < 300 ? '1-5m' : sec < 600 ? '5-10m' : '10m+';
}

if (typeof window !== 'undefined') window.nscAnalytics = analytics;
