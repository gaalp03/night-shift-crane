// Night Shift Crane: Pier Seven — application shell: boot, world, game flow, main loop.
import * as THREE from 'three';
import { DIM, PAL, GAME_VERSION } from './config.js';
import { clamp, damp, rand, fmtNum, fmtTime, isMobile, isIOS, Tweens, ease } from './core/util.js';
import { save } from './core/save.js';
import { sdk } from './core/sdk.js';
import { input } from './core/input.js';
import { audio } from './core/audio.js';
import { SOUNDS, SOUND_GROUPS, soundsForLevel } from './core/sounds.js';
import { gfx } from './core/gfx.js';
import { initPhysics } from './game/physics.js';
import { initMaterials, MAT } from './world/vox.js';
import { Harbor } from './world/env.js';
import { Water } from './world/water.js';
import { Weather } from './world/weather.js';
import { Fx } from './world/fx.js';
import { CraneView } from './world/crane.js';
import { Crew } from './world/crew.js';
import { CameraRig } from './game/cameras.js';
import { Session } from './game/session.js';
import { Tutorial } from './game/tutorial.js';
import { SHIFTS, UPGRADES, endlessShip, upgradeMods, dailyShift, todayKey, dayBefore, weekKey, weekDaysLeft, portLevel, PORT_STEPS, STORM_LOSSES, SHIFT_SHIPS, utcDayKey, nextChallengeIn, dailyTask, recordDaily } from './game/levels.js';
import { Coach } from './game/coach.js';
import { awardFund, FUND_CAP, unlockEpisodePerk, EPISODE_PERKS } from './game/rewards.js';
import { analytics, sessionBucket } from './core/analytics.js';
import { detectDevice } from './core/device.js';
import { icon } from './ui/icons.js';
import { h } from './core/util.js';
import { checkAwards } from './game/awards.js';
import { Juice } from './ui/juice.js';
import { Hud } from './ui/hud.js';
import { TouchControls } from './ui/touch.js';
import { Screens } from './ui/screens.js';
import { Radio } from './ui/radio.js';
import { DeepLight } from './world/deep.js';
import { WetShine } from './world/shine.js';
import { Tug, Seabirds } from './world/harborlife.js';
import { NOVELTIES, newOn, LIVERIES, liveryFor, nextWrinkles, sayWrinkles, addFeature, nightMod, applyNight, RUSH, rushMedal, rushShip, nightMedal, FIRE, contractsFor, contractProgress, dailyRushSeed, recordDailyRush } from './game/variety.js';
import { weekly, weeklyBump, WEEKLY_PRIZE, WEEKLY_CASH } from './game/weekly.js';
import { career, countFullShip, SHIP_CLASSES } from './game/career.js';
import { loginVisit, pendingReward, claimReward, tomorrowReward, streakReward, dailyGoal, bumpDailyGoal } from './game/returns.js';
import { BLACK_ORDER, CLIFFHANGERS, episodeFor, SHIFT_OPEN, SHIFT_BEATS, CHECK_INTRO, LONG_INTRO, BLACK_BOXES, BLACKOUT, SMUGGLE_FOUND, epilogue, OPENING_CALL, OPENING_NOTED, NIGHT_TEASERS } from './game/story.js';

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const app = {
  mode: 'boot', // boot | menu | intro | play | paused | results
  session: null,
  level: null,
  tutorial: null,
  time: 0,
  busy: false,
  shiftsStarted: 0,
  lastResult: null,
  nowPlaying: null,
  // touch vs desktop at launch (iPads reporting as a Mac count as touch); the SDK's answer wins later
  touchMode: detectDevice().touch,
  cabGhost: null,
  hitStop: 0,
  ambT: { crow: rand(12, 30), bell: rand(8, 20), horn: rand(40, 90), smoke: 0, deep: rand(25, 45) },
  blackout: false,
  timers: [], // game-time callbacks tied to a session (they freeze with the pause menu)
  /** Run `fn` after `sec` seconds of game time, unless the shift has ended by then. */
  after(sec, fn, session = app.session) {
    app.timers.push({ t: sec, fn, session });
  },
  /** How muffled the mix should be right now (cab glass, a power cut). */
  muffle: () => Math.max(app.cams && (app.cams.mode === 'cab' || app.cams.mode === 'seat') ? 0.32 : 0, app.blackout ? 0.45 : 0),
  openEpilogue(from) {
    app.screens.epilogue(from);
  },

  // ---------------------------------------------------------------- queries used by the UI
  mods: () => upgradeMods(save.data.upgrades, save.data.rigSetup, save.data.unlocks, save.data.settings.berth),
  adsAvailable: () => sdk.adsEnabled,
  shiftUnlocked(i) {
    if (i === 0) return true;
    const prev = SHIFTS[i - 1];
    return (save.data.shifts[prev.id] || {}).stars > 0;
  },
  endlessUnlocked() {
    return true; // the endless night is the main game now
  },
  /** Tonight's Shift opens once the first ship has sailed. */
  /** "Come back tomorrow" (the results screens show it). */
  tomorrowText() {
    return tomorrowText();
  },
  dailyUnlocked() {
    return !!save.data.flags.played || (save.data.shifts.s02 || {}).stars > 0;
  },
  /** Today's record (empty if the stored one is from another day). */
  dailyRecord() {
    const dd = save.data.daily;
    const today = utcDayKey();
    const fresh = dd.date === today;
    // (a streak survives today until the day is over: it only breaks if yesterday was missed)
    const alive = dd.last === today || dd.last === dayBefore(today);
    return { date: today, best: fresh ? dd.best : 0, stars: fresh ? dd.stars : 0, order: dd.order === today, scored: fresh && !!dd.scored, streak: alive ? dd.streak || 0 : 0, bestStreak: dd.bestStreak || 0, allBest: dd.allBest || 0, plays: dd.plays || 0, task: dailyTask(dailyShift(today)), next: nextChallengeIn() };
  },

  /** Touch controls follow the device actually in use: a finger shows them, a key press hides them. */
  setTouchMode(v, force = false) {
    v = !!v;
    // (when the platform has said what this device is, that answer stands)
    if (app.deviceLocked && !force) return;
    if (app.touchMode === v) return;
    app.touchMode = v;
    document.body.classList.toggle('touch', v);
    syncControls();
    if (app.tutorial) app.tutorial.setTouch(v);
    if (!v) input.touch.x = input.touch.z = input.touch.hoist = 0;
  },

  /** Sound on / off (remembered; the platform's own mute is separate and always wins). */
  toggleMute(v) {
    const st = save.data.settings;
    st.muted = v == null ? !st.muted : !!v;
    save.commit();
    audio.setMuted(st.muted, 'user');
    app.hud.setMuted(st.muted);
    const b = $('mutebtn');
    if (b) b.innerHTML = icon(st.muted ? 'mute' : 'speaker');
  },

  /** The mouse steers like a finger (drag + click) once it is used on the game. */
  setMouseMode(v) {
    app.mouseMode = !!v && !app.touchMode;
  },

  /** The rest of the sound set (menus, results, flavour) and the music: after the first ship. */
  needLater() {
    if (app._later) return;
    app._later = true;
    audio.need(SOUND_GROUPS.later);
    audio._openMusic();
  },

  // ---------------------------------------------------------------- settings
  applySettings() {
    const st = save.data.settings;
    audio.setVolume('music', st.music);
    audio.setVolume('sfx', st.sfx);
    if (app.cams) app.cams.shakeEnabled = st.shake !== false;
    if (gfx.renderer && app._quality !== st.quality) {
      // (a manual change wipes whatever the automatic mode had learned about this machine)
      if (app._quality != null) st.autoLevel = 0;
      app._quality = st.quality;
      gfx.applyQuality(st.quality, st.autoLevel || 0);
      document.body.classList.toggle('post', gfx.usePost);
      syncSilhouette();
      syncEffects();
    }
    showFpsMeter(!!st.showFps || /[?&]fps\b/.test(location.search));
  },
  applyPaint() {
    if (!app.crane) return;
    app.crane.setPaint(save.data.paint || 'yellow');
    if (app.crane.setLamp) app.crane.setLamp(save.data.lamp || 'sodium');
    if (app.crane.setPlateGold) app.crane.setPlateGold(save.data.plate === 'gold');
  },
  shake(a) {
    if (app.cams) app.cams.shake(a);
  },
  celebrate() {
    sdk.happytime();
  },

  // ---------------------------------------------------------------- navigation
  gotoTitle() {
    app.mode = 'menu';
    app.screens.title();
    audio.music.setPlaylist(['menu']);
  },
  openBoard() {
    app.screens.board();
  },
  openWorkshop(from) {
    app.screens.workshop(from);
  },
  /** Mid-shift upgrade stop: the game pauses behind the workshop and resumes after. */
  openWorkshopInPlay() {
    if (app.mode !== 'play') return;
    app.pause();
    app.screens.workshop('play');
  },
  /** Cash on hand vs the cheapest upgrade still to buy. */
  canUpgrade() {
    const d = save.data;
    return UPGRADES.some((u) => {
      const lvl = d.upgrades[u.id] || 0;
      return lvl < u.costs.length && d.money >= u.costs[lvl];
    });
  },
  /** Something was bought: a running shift feels it straight away. */
  upgradesChanged(info) {
    if (info) analytics.track('upgrade_bought', info);
    if (info) celebrateUpgrade(info);
    if (app.session && !app.session.attract) app.session.refreshMods();
    app.hud.setMoney(save.data.money, app.canUpgrade());
  },
  openBriefing(level) {
    app.screens.briefing(level);
  },
  openEndlessBriefing() {
    app.screens.endlessBriefing();
  },
  openDailyBriefing() {
    app.screens.dailyBriefing(dailyShift(utcDayKey()));
  },
  openLogbook() {
    app.screens.logbook();
  },
  reopenResults() {
    if (app.lastResult) app.screens.results(app.lastResult.res, app.lastResult.meta);
    else app.gotoTitle();
  },

  startShift(level) {
    return beginRun(level);
  },
  startDaily(level) {
    return beginRun(level || dailyShift(utcDayKey()));
  },
  startEndless(first = false, boot = false, seedIn = null) {
    const seed = seedIn == null ? Math.floor(Math.random() * 1e9) : seedIn;
    const def = endlessShip(0, seed);
    // a special night dresses her first ship too
    const mod = nightMod(save.data.night || 1);
    if (mod && !first) applyNight(def, mod, 1);
    return beginRun(def, { seed, first: first === true, boot });
  },
  /** Rush Hour: three minutes, quick three-box ships, a medal at the end. */
  startRush(daily = false) {
    const key = utcDayKey();
    const seed = daily ? dailyRushSeed(key) : Math.floor(Math.random() * 1e9);
    const def = rushShip(endlessShip(2, seed));
    if (daily) def.dailyRush = key;
    if (daily) analytics.track('daily_challenge_start', { kind: 'rush', practice: app.dailyRushToday().runs ? 1 : 0, streak: app.dailyRushToday().streak || 0 });
    analytics.track('rush_start', { daily: daily ? 1 : 0, best: (save.data.rush && save.data.rush.best) || 0 });
    return beginRun(def, { seed });
  },
  /** Today's Daily Rush: { best, runs, streak } (zeros before the first run today). */
  dailyRushToday() {
    const R = save.data.dailyRush;
    return R && R.date === utcDayKey() ? R : { best: 0, runs: 0, streak: 0 };
  },
  /** Rush Hour opens once the first few ships are behind you. */
  rushUnlocked() {
    return (save.data.stats.ships || 0) >= 3;
  },
  retry() {
    if (!app.level) return app.gotoTitle();
    if (app.level.rushHour) return app.startRush(!!app.level.dailyRush);
    if (app.level.endless) return app.startEndless();
    // a failed shift comes straight back with a head start (and the pay already earned is kept)
    const failed = app.lastResult && app.lastResult.res && !app.lastResult.res.success;
    if (failed) analytics.track('retry_headstart', { shift: app.level.n || 0, sec: RETRY_HEADSTART, daily: app.level.daily ? 1 : 0 });
    return beginRun(app.level, failed ? { headStart: RETRY_HEADSTART } : {});
  },
  resume() {
    if (app.mode !== 'paused') return;
    app.screens.hide();
    input.clear(); // the key that closed the menu must not double as "release"
    app.mode = 'play';
    audio.setMuffle(app.muffle());
    showHud(true);
    sdk.gameplayStart();
  },
  pause() {
    if (app.mode !== 'play') return;
    app.mode = 'paused';
    input.clear();
    audio.setMuffle(1);
    audio.play('ui_open');
    app.screens.pause();
    app.needLater(); // (a menu is open: its sounds may as well arrive now)
    sdk.gameplayStop();
  },
  async quitToBoard() {
    if (app.busy) return;
    // clocking out of the endless night: the shift report first, then home
    const s = app.session;
    if (s && s.endless && !s.attract && (s.phase === 'play' || s.phase === 'swap')) {
      app.screens.hide();
      app.mode = 'play';
      s._finish(true, 'clockout');
      return;
    }
    app.busy = true;
    sdk.gameplayStop();
    await app.juice.transition(async () => {
      app.screens.hide();
      teardownRun();
      makeAttract();
      app.mode = 'menu';
      audio.setMuffle(0);
      audio.music.setPlaylist(['menu']);
      app.screens.title();
    });
    app.busy = false;
  },
  async rewardedContinue() {
    if (app.busy || !app.session || !app.lastResult) return;
    app.busy = true;
    // real ads: a rewarded video first. Without them (Basic Launch, no SDK) — or if the ad does not
    // come — the second chance is simply free, once per run: the button never does nothing.
    if (sdk.adsEnabled) await sdk.rewarded(adHooks());
    app.busy = false;
    if (!app.session || !app.lastResult) return;
    app.screens.hide();
    app.lastResult = null;
    app.session.continueRun();
    app.cams.setMode(save.data.settings.cabDefault ? 'cab' : 'chase', 1.0);
    setCab(app.cams.mode);
    app.mode = 'play';
    showHud(true);
    audio.music.setPlaylist(musicFor(app.level), { shuffle: true });
    app.juice.banner('SECOND CHANCE', app.session.strikes < app.session.maxStrikes ? 'Back on the crane' : '');
    sdk.gameplayStart();
  },
};

// ====================================================================== run lifecycle

function musicFor(level) {
  if (level.music === 'storm' || (level.weather && level.weather.storm > 0.5)) return ['storm', 'shift_c'];
  if (level.endless) return ['shift_b', 'storm', 'shift_a', 'shift_c'];
  return ['shift_a', 'shift_b', 'shift_c'];
}

function teardownRun() {
  if (app.tutorial) {
    app.tutorial.dispose();
    app.tutorial = null;
  }
  setCab(false, true);
  app.timers.length = 0;
  app.radio.clear();
  setPower(true, true);
  setDawn(false);
  app.deep.target = 0;
  if (app.session) {
    app.session.dispose();
    app.session = null;
  }
  app.juice.clear();
  app.juice.letterbox(false);
  showHud(false);
  document.body.classList.remove('onfire', 'finalrush');
  if (app.crane && app.crane.setFire) app.crane.setFire(false);
}

/** First light (the end of the last shift), or back to night. */
function setDawn(on) {
  const h = app.harbor;
  h.dayTarget = on ? 1 : 0;
  if (on) {
    h.setSky('dawn');
    app.weather.set({ rain: 0, wind: 0.25, windDir: 0.4, gusts: 0, fog: 0.0092, sea: 0.22, clouds: 0.55, storm: 0 });
    // the lamps go off one by one as the day comes up
    h.power = 0;
  } else {
    h.daylight = 0;
    h.power = 1;
    h.powerNow = 1;
  }
}

function makeAttract() {
  // a docked ship + idle crane behind the menus
  app.level = null;
  setDawn(false);
  const s = new Session(app.ctx, SHIFTS[0], { attract: true });
  s.attract = true;
  app.session = s;
  app.cams.setMode('menu', 0);
  // behind the menus: rain most of the year, snow in the depth of winter
  const m = new Date().getMonth();
  const winter = m === 11 || m === 0 || m === 1;
  app.weather.set(winter ? { snow: 0.7, rain: 0, wind: 0.35, gusts: 0, fog: 0.012, sea: 0.15, clouds: 0.75 } : { rain: 0.45, wind: 0.5, gusts: 0, fog: 0.011, sea: 0.2, clouds: 0.6 });
}

function showHud(v) {
  app.hud.show(v);
  document.body.classList.toggle('hud-on', !!v);
  app._hudOn = !!v;
  syncControls();
}

/** Touch devices: 'manual' (stick + hoist / lower / lock buttons, the default) or 'onefinger'. */
function manualTouch() {
  return !!app.touchMode && save.data.settings.controls !== 'onefinger';
}
app.manualTouch = manualTouch;

/** Show the on-screen stick and buttons exactly when a touch player in manual mode is playing. */
function syncControls() {
  const manual = manualTouch();
  document.body.classList.toggle('ctl-manual', manual);
  document.body.classList.toggle('ctl-onefinger', !!app.touchMode && !manual);
  if (app.touch) app.touch.show(manual && !!app._hudOn && (app.mode === 'play' || app.mode === 'paused'));
}

/** Pick (or change) the touch controls; remembered. */
app.setControls = (mode, how = 'settings') => {
  save.data.settings.controls = mode === 'onefinger' ? 'onefinger' : 'manual';
  save.checkpoint();
  if (app.session) app.session.target = null;
  syncControls();
  analytics.track('controls_pick', { mode: save.data.settings.controls, how });
};

/** The camera's view dressing: the glass-floor frame (cab), the window and console (seat), or none. */
function setCab(mode, silent) {
  const want = mode === true ? 'cab' : mode === false || !mode ? 'chase' : mode;
  const on = want === 'cab';
  const seat = want === 'seat';
  $('cab-overlay').classList.toggle('hidden', !on);
  let so = $('seat-overlay');
  if (seat && !so) {
    so = h('div#seat-overlay.hidden', h('div.console', h('i.lamp.g'), h('i.lamp.a'), h('i.lamp.r'), h('span.tag', 'CRANE 07 · CAB')));
    $('ui').insertBefore(so, $('ui').firstChild);
  }
  if (so) so.classList.toggle('hidden', !seat);
  document.body.classList.toggle('seatview', seat);
  app.crane.setCabView(on);
  app.hud.setCameraMode(want);
  if (!silent) audio.setMuffle(Math.max(on || seat ? 0.32 : 0, app.blackout ? 0.45 : 0));
  if (!on) applyCabGhost(null);
}

/** The cab's name plate (and the cab-view frame) carry the operator's name. */
function setOperator(name) {
  const n = String(name || '').trim().slice(0, 18) || 'Guest';
  app.operator = n;
  if (app.crane && app.crane.setOperator) app.crane.setOperator(n);
  const ov = $('cab-overlay');
  let tag = ov.querySelector('.nameplate');
  if (!tag) {
    tag = h('div.nameplate');
    ov.appendChild(tag);
  }
  tag.textContent = `Crane 07 · ${n}`;
}

/** Quay mains on / off. The trolley lamp keeps burning on its battery. */
function setPower(on, silent) {
  if (app.blackout === !on) return;
  app.blackout = !on;
  app.harbor.power = on ? 1 : 0;
  document.body.classList.toggle('blackout', !on);
  if (silent) {
    app.harbor.powerNow = app.harbor.power;
    return;
  }
  audio.play(on ? 'power_up' : 'power_down');
  audio.setMuffle(app.muffle());
}

/** Scripted power cut; on some nights something uses the dark to come and look at the ship. */
function runBlackout(s, e) {
  setPower(false);
  app.juice.banner('POWER CUT', 'Battery lamp only', 2400);
  app.radio.say(BLACKOUT.start, { urgent: true });
  buzz([40, 60, 40]);
  if (e.deep) {
    app.after(e.dur * 0.3, () => {
      app.deep.pass(13.5, 6.5);
      audio.play('deep_call', { vol: 0.9 });
      app.radio.say(BLACKOUT.deep, { urgent: true });
      // the hull feels it go underneath
      for (const t of [2.5, 5, 7.5]) app.after(t, () => s.ship.bump(rand(-0.02, 0.02), 0.35), s);
    }, s);
  }
  app.after(e.dur, () => {
    setPower(true);
    app.radio.say(e.deep ? BLACKOUT.end : [{ who: 'dispatch', text: 'Power is back. Carry on, Seven.' }]);
  }, s);
}

/** How the crane is being driven right now: 'pad' (touch stick + buttons), 'touch' (one finger), 'mouse', 'gamepad' or 'keys'. */
function controlScheme() {
  if (app.touchMode) return manualTouch() ? 'pad' : 'touch';
  if (input.lastDevice === 'gamepad') return 'gamepad';
  return app.mouseMode ? 'mouse' : 'keys';
}

/** The camera cycle (C, the camera button, the gamepad's Y): chase → glass floor → the cab's seat → chase. */
const CAM_CYCLE = ['chase', 'cab', 'seat'];
function toggleCamera() {
  if (app.mode !== 'play') return;
  if (app.coach) app.coach.onUse('camera', controlScheme());
  const i = CAM_CYCLE.indexOf(app.cams.mode);
  const next = CAM_CYCLE[(i + 1) % CAM_CYCLE.length];
  app.cams.setMode(next, 0.6);
  setCab(next);
  audio.play('ui_toggle');
  audio.play('servo', { vol: 0.5 });
}

/** In the cab view the carried box (and spreader) turn glassy so the target below stays visible. */
function applyCabGhost(cargo) {
  if (app.cabGhost === cargo) return;
  const g = app.cabGhost;
  if (g && g.box && g._origMat) {
    g.box.material.dispose();
    g.box.material = g._origMat;
    g._origMat = null;
    g.box.castShadow = true;
  }
  app.cabGhost = cargo;
  const sm = app.crane.spreaderMesh;
  if (cargo) {
    cargo._origMat = cargo.box.material;
    const m = cargo.box.material.clone();
    m.transparent = true;
    m.opacity = 0.34;
    m.depthWrite = false;
    cargo.box.material = m;
    if (!app._sprGhostMat) {
      app._sprGhostMat = MAT.vox.clone();
      app._sprGhostMat.transparent = true;
      app._sprGhostMat.opacity = 0.4;
      app._sprGhostMat.depthWrite = false;
    }
    sm.material = app._sprGhostMat;
  } else if (sm) sm.material = MAT.vox;
}

async function beginRun(level, opts = {}) {
  if (app.busy) return;
  app.busy = true;
  sdk.gameplayStop();
  // title -> new run is a natural break (never the very first run of a visit, never from results:
  // the slip already had its break, and a failed one offers the rewarded second chance instead)
  if (app.mode === 'menu' && app.shiftsStarted > 0 && sdk.available && !opts.first && !opts.boot) {
    await sdk.midgame(adHooks());
  }
  app.shiftsStarted++;
  // this level's sounds (the boot run fetches nothing before its first frame)
  if (!opts.boot) {
    audio.need(SOUND_GROUPS.core);
    audio.need(SOUND_GROUPS.play);
    audio.need(soundsForLevel(level));
    app.needLater();
  }
  // (the very first load is already behind the loading screen: no doors needed)
  const cover = opts.first || opts.boot ? async (fn) => fn() : (fn) => app.juice.transition(fn);
  await cover(async () => {
    app.screens.hide();
    teardownRun();
    app.level = level;
    app.lastResult = null;
    audio.setMuffle(0);
    const s = new Session(app.ctx, level, opts);
    app.session = s;
    bindSession(s);
    app.hud.build(level, s);
    app.hud.setMoney(save.data.money, app.canUpgrade());
    applyHudStage();
    refreshDailyChip();
    // a brand-new operator's first five boxes are forgiving (and loud)
    const f = save.data.flags;
    if (f.rookie == null) f.rookie = f.played ? 5 : 0;
    s.rookieLeft = Math.max(0, 5 - f.rookie);
    if (s.rookieLeft) s.refreshMods();
    showHud(false);
    app.mode = 'intro';
    app.cams.yaw = 0;
    app.cams.pitch = 0;
    app.cams.zoom = 1;
    audio.music.setPlaylist(musicFor(level), { shuffle: !level.tutorial });
    // start from a wide establishing pose behind the doors
    app.cams.mode = 'free';
    app.cams.pos.set(-16, 30, 62);
    app.cams.look.set(2, 9, 0);
    app.cams.up.set(0, 1, 0);
    app.cams.fov = 46;
  });
  app.busy = false;
  runIntro(level, app.session, opts);
}

async function runIntro(level, s, opts = {}) {
  // (no tours, no cards: the night starts at the controls)
  const tour = false;
  const j = app.juice;
  if (tour) {
    j.letterbox(true, app.touchMode ? 'Tap to skip' : 'Click or press Space to skip');
    const skip = () => app.cams.skipShots();
    const lb = $('letterbox');
    lb.addEventListener('pointerdown', skip);
    app._skipTour = skip;
    const caps = [
      ['PIER SEVEN', '22:00 · your shift begins'],
      [s.ship.name, 'Feeder vessel · four boxes to load'],
      ['CRANE 07', 'Ship-to-shore gantry · that is you up there'],
      ['TRUCKS BRING THE CARGO', 'Lift it · carry it · lock it down'],
    ];
    const skipped = await app.cams.playShots(
      [
        { p0: [96, 8, 66], l0: [0, 14, -8], p1: [72, 10, 50], l1: [0, 13, -6], fov: 40, dur: 4.2 },
        { p0: [23, 5.5, 34], l0: [9, 6, 6], p1: [17, 8.5, 12], l1: [8, 6, -8], fov: 46, dur: 3.8 },
        { p0: [-15, 3.6, 24], l0: [-7, 20, 0], p1: [-11, 6, 17], l1: [-6, 23, 0], fov: 50, dur: 3.8 },
        { p0: [-12.5, 4.4, 13], l0: [-7.2, 4.6, 0], p1: [-10, 5.4, 9.5], l1: [-7.2, 5.2, 0], fov: 44, dur: 3.6 },
      ],
      {
        onCut: (i) => {
          j.caption(caps[i][0], caps[i][1]);
          if (i === 0) audio.play('horn_ship', { vol: 0.6 });
          if (i === 2) audio.play('sax_start', { vol: 0.9 });
        },
      }
    );
    lb.removeEventListener('pointerdown', skip);
    app._skipTour = null;
    if (app.session !== s) return;
    j.letterbox(false);
    save.data.flags.introSeen = true;
    save.commit();
    app.cams.setMode(save.data.settings.cabDefault ? 'cab' : 'chase', skipped ? 0.9 : 1.8);
    await wait(skipped ? 500 : 1100);
  } else if (opts.first) {
    // first ever load: straight into the cab with a box on the hook
    app.cams.setMode('chase', 0);
  } else {
    app.cams.setMode(save.data.settings.cabDefault ? 'cab' : 'chase', 1.2);
    const mod = level.endless && !level.rushHour ? nightMod(save.data.night || 1) : null;
    const rb = (save.data.rush && save.data.rush.best) || 0;
    const dr = level.dailyRush ? app.dailyRushToday() : null;
    const t1 = level.rushHour ? (dr ? 'DAILY RUSH' : 'RUSH HOUR') : mod ? mod.name : level.endless ? 'CLOCKED IN' : level.daily ? 'TONIGHT’S SHIFT' : `SHIFT ${String(level.n).padStart(2, '0')}`;
    const t2 = dr ? `Same ships for everyone today${dr.best ? ' · best today ' + fmtNum(dr.best) : ''}` : level.rushHour ? `3 minutes · full ship +${RUSH.bonus}s${rb ? ' · best ' + fmtNum(rb) : ''}` : mod ? `Night ${save.data.night || 1} · ${mod.line} · ×${mod.pay} pay` : level.endless ? s.ship.name : level.daily ? level.twists.map((t) => t.name).join(' · ') : `${level.name} · ${level.clock}`;
    j.banner(t1, t2, 2000);
    audio.play('sax_start', { vol: 0.8, delay: 0.15 });
    // (on a fresh page load the player is at the controls at once; the camera settles while they play)
    if (!opts.boot) await wait(level.endless ? 900 : 1500);
  }
  if (app.session !== s) return;
  setCab(app.cams.mode);
  input.clear();
  app.mode = 'play';
  showHud(true);
  s.start();
  if (level.rushHour) {
    s.onShip = (def) => rushShip(def);
    app.hud.setMoney(save.data.money, app.canUpgrade());
  } else if (level.endless) {
    // tonight's episode of the Pier Seven file rides in on the second ship
    s.onShip = (def, n) => livery(berthShip(injectEpisode(def, n), s));
    if (opts.first || (save.data.flags.coach || 0) === 0) s.prehook(!!opts.first);
    // the first night opens on the box nobody listed
    if (s.storyOpening) {
      app.radio.say(OPENING_CALL, { urgent: true, key: 'opening' });
      analytics.trackOnce('story_opening', {});
    }
    app.hud.setMoney(save.data.money, app.canUpgrade());
  }
  // the job, from second zero: what to load and how long there is
  showJobLine(s, level, level.rushHour ? (level.dailyRush ? 'DAILY RUSH' : 'RUSH HOUR') : level.endless && nightMod(save.data.night || 1) ? nightTag() : undefined);
  app._shipMoney0 = save.data.money;
  if (level.endless && !level.rushHour) startNight(s);
  if (level.feature && !(save.data.shifts[level.id] || {}).stars) {
    j.toast({ text: `${level.feature.title}: ${level.feature.text}`, kind: 'info', dur: 7000 });
    if (level.also) app.after(7.5, () => j.toast({ text: `${level.also.title}: ${level.also.text}`, kind: 'info', dur: 7000 }), s);
  }
  if (level.daily) {
    analytics.track('daily_challenge_start', { kind: 'ship', practice: app.dailyRecord().scored ? 1 : 0, streak: (save.data.daily && save.data.daily.streak) || 0 });
    const tw = level.twists.map((t) => t.name.toLowerCase());
    app.after(2.5, () => app.radio.say([{ who: 'dispatch', text: `Tonight: ${tw.join(' and ')}. Every crane on the coast works this same shift — make yours the one they talk about.` }]), s);
  }
  // the tower checks in at the start of a shift you have not cleared yet
  if (!level.endless && SHIFT_OPEN[level.id] && !(save.data.shifts[level.id] || {}).stars) app.after(level.feature ? (level.also ? 15 : 7.5) : 2.5, () => app.radio.say(SHIFT_OPEN[level.id]), s);
  sdk.gameplayStart();
}

/** The job line at the start of a run: on screen from the first frame until the first box is down. */
function showJobLine(s, level, tag) {
  const old = $('jobline');
  if (old) old.remove();
  const quota = s.endless ? level.manifest.filter((m) => !m.black).length : s.quota;
  // (it may wrap on a narrow phone, but only between its parts: never mid-phrase, never off the edge)
  const nb = (...parts) => parts.map((p) => String(p).replace(/ /g, '\u00a0')).join(' · ');
  // a brand-new operator: the job is just the boxes, and its second line says what to do first
  const fresh = s.endless && s.shipIndex === 0 && !save.data.flags.played && !save.data.flags.firstDrop;
  const t1 = fresh ? nb(`LOAD ${quota} BOXES`) : nb(`LOAD ${quota} BOXES`, tag || (s.endless ? 'SHIP ' + (s.shipIndex + 1) : level.daily ? 'TONIGHT' : 'SHIFT ' + level.n));
  const t2 = s.endless ? nb(`${fmtTime(s.timeTotal)} on the clock`, s.ship.name) : nb(`before ${level.clock || '06:00'}`, level.name || s.ship.name);
  const nu = nextUnlock(s);
  const el = h('div#jobline', h('div.j1', t1), fresh ? h('div.j2.first', { html: firstHintText() }) : h('div.j2', t2), nu ? h('div.j3', { html: icon('gift') + `<span>${nu.short}</span>` }) : null);
  $('ui').appendChild(el);
  app._job = { el, s, t: 0, after: null };
}

function updateJobLine(raw) {
  const j = app._job;
  if (!j) return;
  if (app.session !== j.s || !j.el.parentNode) return (app._job = null);
  if (app.mode !== 'play') return;
  j.t += raw;
  // it stays while the first box hangs there; once a box is down (or after a few seconds) it goes
  const down = !j.s.prehooked && j.s.stats.placed > 0;
  if (j.after == null && (down || (!j.s.prehooked && j.t > 4.5))) j.after = down ? 0.4 : 0;
  if (j.after != null && (j.after -= raw) <= 0) {
    j.el.classList.add('out');
    setTimeout(() => j.el.remove(), 500);
    app._job = null;
  }
}

/** A rush order's countdown rides above its box until it is aboard (or the clock runs out). */
function updateRushTag() {
  const c = app._rushBox;
  let el = $('rushtag');
  const s = app.session;
  if (!c || !s || app.mode !== 'play' || c.scored || c.lost || c.rushMissed || c.state === 'gone') {
    if (el) el.classList.add('hidden');
    if (c && (c.scored || c.lost || c.state === 'gone')) app._rushBox = null;
    return;
  }
  if (!el) {
    el = h('div#rushtag');
    $('ui').appendChild(el);
  }
  el.classList.remove('hidden');
  const p = app.juice.project(c.mesh.getWorldPosition(_dv).setY(_dv.y + 2.2));
  el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -100%)`;
  el.style.opacity = p.behind ? 0 : 1;
  const t = Math.max(0, Math.ceil(c.rushLeft));
  if (el._t !== t) {
    el._t = t;
    el.textContent = `RUSH ${t}s`;
    el.classList.toggle('late', t <= 8);
  }
}

/**
 * Toasts never sit on the action: when the box, the spreader or the slot would be under them, they
 * step aside to the far side of the screen (held a moment, so they do not flicker back and forth).
 */
const _dv = new THREE.Vector3();
function dodgeToasts(raw) {
  const el = $('toasts');
  const s = app.session;
  const D = app._dodge || (app._dodge = { side: '', hold: 0, rect: null });
  if (!el || !el.firstChild || !s || app.mode !== 'play') {
    if (D.side) el && el.classList.remove('dodgeL', 'dodgeR');
    D.side = '';
    D.rect = null;
    return;
  }
  D.hold -= raw;
  // (the centred spot they would take, measured while they are there)
  if (!D.side) {
    const a = el.firstChild.getBoundingClientRect();
    const b = el.lastChild.getBoundingClientRect();
    D.rect = { l: Math.min(a.left, b.left) - 12, r: Math.max(a.right, b.right) + 12, t: Math.min(a.top, b.top) - 12, b: Math.max(a.bottom, b.bottom) + 12 };
  }
  const R = D.rect;
  if (!R) return;
  let hitX = null;
  const test = (v) => {
    if (!v || hitX != null) return;
    const p = app.juice.project(v);
    if (!p.behind && p.x > R.l && p.x < R.r && p.y > R.t && p.y < R.b) hitX = p.x;
  };
  test(s.rig.sprPos);
  if (s.rig.carry) test(s.rig.carry.mesh.getWorldPosition(_dv));
  if (s.guideSlot) test(s.guideSlot);
  // (a near-tie goes right: the wind gauge and the pad live on the left)
  const want = hitX == null ? '' : hitX > window.innerWidth * 0.6 ? 'dodgeL' : 'dodgeR';
  if (want === D.side || (D.hold > 0 && !want)) return;
  el.classList.remove('dodgeL', 'dodgeR');
  if (want) el.classList.add(want);
  D.side = want;
  D.hold = 1.5;
}

/** The big DROP button: the only control on screen in the first minute and on portrait phones. */
function updateDrop(s) {
  const stage = app.level && app.level.endless ? app.hudStage : 3;
  const carry = !!s.rig.carry;
  const g = s.wantedGrab();
  const seat = s.seat;
  const manual = manualTouch();
  // (the first box hangs right over its slot: its DROP is lit and pulsing from the first frame)
  const first = !!s.prehooked && carry;
  if (manual && app.touch) app.touch.setAction(carry ? 'release' : g && g.ready ? 'lock' : 'off', first || (carry && seat && seat.seated && seat.valid) ? 'good' : '');
  if (app._firstCue !== first) {
    app._firstCue = first;
    document.body.classList.toggle('firstcue', first);
  }
  // one-finger touch: always on screen, any orientation; desktop: the first box only; manual: the pad's own button
  const show = !s.attract && s.phase === 'play' && !manual && (app.touchMode || ((stage === 0 || first) && carry));
  if (!show) return app.hud.setDrop({ show: false });
  const quota = s.endless ? s.level.manifest.filter((m) => !m.black && !m.returned && !m.lost).length : s.quota;
  const done = s.endless ? s.delivered - (s.shipBase || 0) : s.delivered;
  const label = carry ? 'DROP' : g && g.ready ? 'GRAB' : `${Math.max(0, done)}/${quota}`;
  const ready = carry ? stage === 0 || first || !!(seat && seat.seated && seat.valid) : !!(g && g.ready);
  app.hud.setDrop({ show: true, label, ready, sub: app.touchMode ? '' : '<span class="kbd kb">SPACE</span><span class="gpad gp">A</span>', timeK: s.timeTotal ? s.time / s.timeTotal : 1 });
}

/** The landing target is never lost: off screen, an arrow on the screen edge points to it. */
function updateOffscreen(s) {
  let el = app._off;
  if (!el) {
    el = app._off = h('div#offarrow', { html: icon('next') });
    $('ui').appendChild(el);
  }
  const t = s.rig.carry && s.phase === 'play' && !s.attract ? s.guideSlot : null;
  let show = false;
  if (t) {
    const p = app.juice.project(t);
    const W = window.innerWidth;
    const H = window.innerHeight;
    const m = 44;
    let x = p.x;
    let y = p.y;
    if (p.behind) {
      x = W - x;
      y = H - y;
    }
    if (p.behind || x < m || x > W - m || y < m || y > H - m) {
      const dx = x - W / 2 || 1e-3;
      const dy = y - H / 2 || 1e-3;
      const k = Math.min((W / 2 - m) / Math.abs(dx), (H / 2 - m) / Math.abs(dy));
      el.style.transform = `translate(${(W / 2 + dx * k).toFixed(0)}px, ${(H / 2 + dy * k).toFixed(0)}px) rotate(${Math.atan2(dy, dx).toFixed(2)}rad)`;
      show = true;
    }
  }
  el.classList.toggle('on', show);
}

/** How much of the HUD a new operator sees: 0 = money + DROP only, then more after each ship, 3 = all. */
app.applyHudStage = () => applyHudStage();
function applyHudStage() {
  const f = save.data.flags;
  if (f.hud == null) f.hud = f.played ? 3 : 0;
  app.hudStage = f.hud;
  const st = app.level && !app.level.endless ? 3 : f.hud;
  for (let i = 0; i <= 3; i++) document.body.classList.toggle('hud' + i, st === i);
}

/** Small helpers for icon-first cards. */
function bar(k, cls = '') {
  return `<span class="pbar${cls}"><i style="width:${Math.round(clamp(k, 0, 1) * 100)}%"></i></span>`;
}
/** After a ship: what it paid, and the very next thing to play for — it never blocks (auto-continues). */
function showShipCard(s, e, cash) {
  const root = $('shipcard');
  root.innerHTML = '';
  const d = save.data;
  let done = false;
  const close = (hurry) => {
    if (done) return;
    done = true;
    if (hurry && app.session === s) s.hurrySwap();
    card.classList.add('out');
    setTimeout(() => card.remove(), 300);
  };
  const night = save.data.night || 1;
  const k = nightShips(s);
  const om = app._oneMore && app._oneMore.s === s && app._oneMore.card ? app._oneMore : null;
  const head = h('div.t1', { html: icon(e.complete ? 'check' : 'box') + (om ? `<span>ONE MORE · ${e.placed}/${e.quota}</span>` : `<span>NIGHT ${night} · ${e.placed}/${e.quota}<em> · Pier Seven</em></span>`) });
  const hour = h('div.hour', om ? `07:00 · overtime pay ${e.complete ? '+$' + fmtNum(om.cash) : 'missed'} · night ${night} next` : `${String((22 + k) % 24).padStart(2, '0')}:00 · ${SHIFT_SHIPS - k} ship${SHIFT_SHIPS - k === 1 ? '' : 's'} to 06:00`);
  const teaser = night === 1 && k === 1 ? h('div.teaser', 'Tomorrow’s box has a name on it.') : null;
  const dg = s.endless ? dailyGoal(save.data, todayKey()) : null;
  const dgoal = dg ? h('div.dgoalline' + (dg.done ? '.ok' : ''), { html: `${icon('trophy')}<span>TODAY: ${dg.goal.text} <b>${dg.done ? 'DONE' : dg.v + '/' + dg.goal.n}</b></span>` }) : null;
  const tomorrow = s.endless ? h('div.tomorrowline', { html: `${icon('gift')}<span>COME BACK TOMORROW · ${tomorrowText()}</span>` }) : null;
  // the card always ends on one named next goal, and this week's record
  const goal = cardGoal(s, e, cash);
  app._shipMoney0 = d.money;
  const goalRow = h('div.nextgoal', { html: icon(goal.icon) + `<span class="gt">${goal.text}</span>` + bar(goal.k, goal.k >= 1 ? ' ok' : '') + (goal.sub ? `<small>${goal.sub}</small>` : '') });
  const wk = d.week && d.week.key === weekKey() ? d.week : null;
  const runScore = Math.max(0, Math.round(s.score));
  const gp = om ? null : ghostPace(s);
  const paceRow = gp ? h('div.pacerow' + (gp.diff >= 0 ? '.ahead' : '.behind'), { html: icon('trophy') + `<span>VS BEST NIGHT · SHIP ${gp.ship}</span><b>${gp.diff >= 0 ? '+$' + fmtNum(gp.diff) + ' AHEAD' : '−$' + fmtNum(-gp.diff) + ' BEHIND'}</b>` }) : null;
  const weekRow = h('div.weekrec', {
    html: icon('trophy') + (wk && wk.best ? `<span>WEEK BEST <b>${fmtNum(wk.best)}</b></span><span class="you">${runScore > wk.best ? 'NEW BEST ' : 'YOU '}${fmtNum(runScore)}</span>` : `<span>WEEK RECORD: <b>OPEN</b></span><span class="you">YOU ${fmtNum(runScore)}</span>`),
  });
  const pay = h('div.t2', cash ? `+$${fmtNum(cash)}` : '');
  const acts = h('div.acts');
  let body;
  if (s.endless && !d.rigSetup && e.n >= 2) {
    // one felt choice, early: a steadier crane or a faster one (try it on the very next ship)
    const opt = (id, ic, word, speed, swing) =>
      h('button.btn.rigopt', {
        onclick: () => {
          if (done) return;
          d.rigSetup = id;
          save.checkpoint();
          if (app.session === s) s.refreshMods();
          audio.play('ui_buy');
          app.juice.burst({ text: word, sub: 'NEXT SHIP', kind: 'good', big: true });
          analytics.track('rig_setup', { setup: id, ship: e.n });
          close(true);
        },
        html: icon(ic) + `<b>${word}</b><span class="row">${icon('motor')}${bar(speed)}</span><span class="row">${icon('sway')}${bar(swing, ' warn')}</span>`,
      });
    body = h('div.rigpick', h('div.t3', { html: icon('wrench') + '<span>CRANE SETUP</span>' }), h('div.opts', opt('steady', 'shield', 'STEADY', 0.4, 0.25), opt('fast', 'bolt', 'FAST', 0.9, 0.8)));
  } else {
    const up = goal.up;
    const afford = up && d.money >= up.cost;
    if (afford) {
      acts.appendChild(
        h('button.btn.teal.big', {
          onclick: () => {
            if (done) return;
            const l = d.upgrades[up.u.id] || 0;
            if (d.money < up.u.costs[l]) return;
            d.money -= up.u.costs[l];
            d.upgrades[up.u.id] = l + 1;
            save.checkpoint();
            audio.play('ui_buy');
            audio.play('sting_levelup', { vol: 0.7 });
            sdk.happytime();
            app.upgradesChanged({ id: up.u.id, level: l + 1, cost: up.u.costs[l] });
            app._walletShown = d.money;
            app.hud.setMoney(d.money, app.canUpgrade());
            app.juice.burst({ text: 'UNLOCKED', sub: up.u.name.toUpperCase(), kind: 'good', big: true });
            close(true);
          },
          html: icon(up.u.icon || 'wrench') + '<span>Unlock</span>',
        })
      );
    }
  }
  if (app.dailyUnlocked() && s.endless)
    acts.appendChild(
      h('button.btn.night.big.daily', {
        title: 'Daily ship',
        onclick: () => {
          if (done) return;
          close(false);
          app.startDaily();
        },
        html: icon('moon') + '<span>Daily</span>',
      })
    );
  acts.appendChild(h('button.btn.primary.big', { onclick: () => close(true), html: icon('next') + '<span>Next</span>' }));
  const stormRow = e.nextStorm ? h('div.stormnext', { html: icon('bolt') + `<span>STORM SHIP NEXT · ${STORM_LOSSES} lost and she sails · ×2 pay</span>` }) : null;
  // this ship's own goal: met (and paid) or missed
  const sg = e.goal && e.goal.kind !== 'load' ? h('div.shipgoal' + (e.goal.done ? '.ok' : ''), { html: icon(e.goal.done ? 'check' : 'x') + `<span>${e.goal.text}</span><b>${e.goal.done ? '+$' + fmtNum(e.goal.reward) : 'missed'}</b>` }) : null;
  const vipRow = e.vip ? h('div.stormnext.vip', { html: icon('star') + `<span>${e.vip.won ? 'VIP ship full · triple bonus' : 'VIP ship not full · no VIP bonus'}</span>` }) : null;
  const card = h('div.shipcard' + (e.complete ? '.good' : ''), head, hour, pay, stormRow, vipRow, sg, body || null, s.endless && !s.rushHour ? careerRow() : null, goalRow, teaser, dgoal, tomorrow, paceRow || weekRow, acts);
  root.appendChild(card);
  // it never blocks: the card goes by itself when the next ship is alongside
  const watch = setInterval(() => {
    if (app.session !== s || s.phase === 'play' || app.mode === 'results') {
      clearInterval(watch);
      close(false);
    }
  }, 250);
}

/**
 * The one next goal a ship card ends on: the cheapest upgrade ("Hoist Winch in 2 ships", from what
 * this ship earned) or the next port expansion ("Berth 3 opens at 80 boxes (62/80)"), whichever is
 * nearer in ships. An upgrade that can be bought right now always wins.
 */
function cardGoal(s, e, cash) {
  const d = save.data;
  let up = null;
  for (const u of UPGRADES) {
    const l = d.upgrades[u.id] || 0;
    if (l < u.costs.length && (!up || u.costs[l] < up.cost)) up = { u, l, cost: u.costs[l] };
  }
  const earned = app._shipMoney0 != null ? d.money - app._shipMoney0 : cash || 0;
  const perShip = Math.max(60, earned);
  const boxes = (d.stats.placed || 0) + (d.stats.crew || 0) + (s.stats.placed || 0);
  const lvl = portLevel(boxes);
  const perShipBoxes = Math.max(2, e.placed || 4);
  const cands = [];
  if (up) {
    const left = up.cost - d.money;
    const ships = left <= 0 ? 0 : Math.ceil(left / perShip);
    cands.push({ ships, icon: up.u.icon || 'wrench', text: ships === 0 ? `${up.u.name} — unlock it now` : `${up.u.name} in ${ships} ship${ships > 1 ? 's' : ''}`, k: d.money / up.cost, sub: `$${fmtNum(Math.min(d.money, up.cost))} / $${fmtNum(up.cost)}`, up });
  }
  if (lvl < PORT_STEPS.length - 1) {
    const hi = PORT_STEPS[lvl + 1];
    const lo = PORT_STEPS[lvl];
    cands.push({ ships: Math.ceil((hi - boxes) / perShipBoxes) + 0.5, icon: 'anchor', text: `Berth ${lvl + 2} opens at ${hi} boxes (${boxes}/${hi})`, k: (boxes - lo) / (hi - lo), up });
  }
  if (!cands.length) {
    const ships = s.stats.ships || e.n || 0;
    const m = (Math.floor(ships / 5) + 1) * 5;
    return { icon: 'star', text: `Ship ${m} tonight (${ships}/${m})`, k: (ships % 5) / 5, up: null };
  }
  cands.sort((a, b) => a.ships - b.ships);
  return cands[0];
}

// ====================================================================== the night shift (22:00 - 06:00)

/** Ships worked so far this night (one an hour; the eighth brings 06:00). */
function nightShips(s) {
  return Math.max(0, (s.stats.ships || 0) - ((app.nightStart && app.nightStart.ships) || 0));
}

function startNight(s) {
  app.nightStart = { s, ships: s.stats.ships || 0, placed: s.stats.placed || 0, perfect: s.stats.perfect || 0, earned: save.data.stats.earned || 0, curve: [], full: s.fullShips || 0, lost: s.stats.lost || 0, fires: s.stats.fires || 0, combo: 0 };
  // a returning operator (night 2 on) always has a contract: the first offer, if none was picked
  const d = save.data;
  const night = d.night || 1;
  if (night >= 2 && (!d.contract || d.contract.night !== night)) {
    d.contract = { ...contractsFor(night)[0] };
    save.commit();
  }
}

/** Tonight's tally for contracts: { perfect, placed, full, combo, lost, fires }. */
function nightTally(s) {
  const ns = app.nightStart;
  if (!ns || ns.s !== s) return null;
  return {
    perfect: (s.stats.perfect || 0) - ns.perfect,
    placed: (s.stats.placed || 0) - ns.placed,
    full: (s.fullShips || 0) - (ns.full || 0),
    combo: ns.combo || 0,
    lost: (s.stats.lost || 0) - (ns.lost || 0),
    fires: (s.stats.fires || 0) - (ns.fires || 0),
  };
}

/** Tonight's contract and its progress, or null. */
function activeContract(s) {
  const c = save.data.contract;
  if (!c || c.night !== (save.data.night || 1) || !s || !s.endless || s.rushHour) return null;
  const t = nightTally(s);
  if (!t) return null;
  return { c, p: contractProgress(c, t) };
}

/** A contract met pays at once (the "lose nothing" one at 06:00); one broken is said once. */
function checkContract(s) {
  const a = activeContract(s);
  if (!a || a.c.done) return;
  const { c, p } = a;
  if (p.done) {
    c.done = true;
    save.data.stats.contracts = (save.data.stats.contracts || 0) + 1;
    save.commit();
    app.juice.banner('CONTRACT DONE', `${c.text} · +$${fmtNum(c.cash)}`, 2600);
    audio.play('sting_levelup', { vol: 0.8 });
    sdk.happytime();
    earn(c.cash, null);
    analytics.track('contract_done', { id: c.id, night: c.night });
    liveAwards(s);
  } else if (p.failed && !c.failed) {
    c.failed = true;
    save.commit();
    app.juice.toast({ text: `Contract lost · ${c.text}`, kind: 'warn', key: 'contractlost', dur: 3200 });
  }
}

/** Commendations are checked as you play (not only when a run ends): each new one is said once. */
function liveAwards(s) {
  if (!s || s.attract) return [];
  const d = save.data;
  const view = { ...d, stats: { ...d.stats, placed: (d.stats.placed || 0) + (s.stats.placed || 0), lost: (d.stats.lost || 0) + (s.stats.lost || 0), perfects: (d.stats.perfects || 0) + (s.stats.perfect || 0) } };
  const res = { success: true, stats: s.stats, bestCombo: s.bestCombo || 0, ships: s.stats.ships || 0 };
  const fresh = checkAwards(view, res, s.level);
  if (!fresh.length) return fresh;
  d.awards = view.awards;
  save.commit();
  fresh.forEach((a, i) =>
    app.after(1.2 + i * 1.6, () => {
      app.juice.toast({ text: `Commendation earned — ${a.name}`, kind: 'good', key: 'award' + a.id, dur: 4200 });
      audio.play('sting_levelup', { vol: 0.7 });
    }, s)
  );
  for (const a of fresh) analytics.track('award', { id: a.id });
  return fresh;
}

/** Tonight's takings so far (0 outside a night). */
function nightTakings(s) {
  const ns = app.nightStart;
  return ns && ns.s === s ? Math.max(0, (save.data.stats.earned || 0) - ns.earned) : 0;
}

/**
 * The ghost of the best night: its takings after each ship. Against it, tonight is ahead or behind
 * ({ ship, diff }) — or null when there is no best night yet.
 */
function ghostPace(s) {
  const curve = save.data.stats.bestCurve;
  const ns = app.nightStart;
  if (!curve || !curve.length || !ns || ns.s !== s) return null;
  const k = nightShips(s);
  if (k < 1) return null;
  const ghost = curve[Math.min(k, curve.length) - 1];
  return { ship: k, diff: nightTakings(s) - ghost, ghost };
}

/** Medals won, as a row of three counts (the night's and Rush Hour's together). */
function medalCounts() {
  const m = { gold: 0, silver: 0, bronze: 0, platinum: 0 };
  const add = (o) => {
    for (const k in o || {}) m[k] = (m[k] || 0) + o[k];
  };
  add(save.data.medals && save.data.medals.night);
  add(save.data.rush && save.data.rush.medals);
  return m;
}

/** The medal cabinet in one row (pause card, shift report, Rush Hour card). */
function medalRow() {
  const m = medalCounts();
  const rb = (save.data.rush && save.data.rush.best) || 0;
  const rm = rushMedal(rb);
  const pip = (id, n) => `<i class="medal m-${id}${n ? '' : ' none'}">${n}</i>`;
  return h('div.medalrow', { html: `${icon('trophy')}<b>MEDALS</b>${m.platinum ? pip('platinum', m.platinum) : ''}${pip('gold', m.gold)}${pip('silver', m.silver)}${pip('bronze', m.bronze)}<span class="rb">${rb ? 'Rush best ' + fmtNum(rb) + (rm ? ' · ' + rm.name : '') : 'Rush Hour: no run yet'}</span>` });
}
app.medalRow = medalRow;

/** The job line's tag for a night: its number, and its theme on a special night. */
function nightTag() {
  const n = save.data.night || 1;
  const mod = nightMod(n);
  return mod ? `NIGHT ${n} · ${mod.name.replace(' NIGHT', '')} ×${mod.pay}` : `NIGHT ${n}`;
}

/** Pay on a special night (×1 on an ordinary night, in Rush Hour, in the daily shift). */
function nightPay(s) {
  if (!s || !s.endless || s.rushHour || s.attract) return 1;
  const mod = nightMod(save.data.night || 1);
  // the ship class pays more on every box (career.js)
  return (mod ? mod.pay : 1) * career(save.data).cls.pay;
}

/** The next special night after night `n` (for the 06:00 report): { night, mod }. */
function nextSpecial(n) {
  for (let k = n; k < n + 12; k++) {
    const mod = nightMod(k);
    if (mod) return { night: k, mod };
  }
  return null;
}

/** A special night starts: said once, big. */
function announceNight(s) {
  const mod = nightMod(save.data.night || 1);
  if (!mod || !s || s.rushHour || app.session !== s) return;
  app.juice.banner(mod.name, `Night ${save.data.night} · ${mod.line} · ×${mod.pay} pay`, 2800);
  audio.play('sting_levelup', { vol: 0.6 });
  analytics.track('night_mod', { mod: mod.id, night: save.data.night });
}

/** Dress a ship for tonight's theme (her place in the night decides a VIP). */
function themed(def) {
  const s = app.session;
  if (!def || !s || !s.endless || s.rushHour || s.attract) return def;
  const mod = nightMod(save.data.night || 1);
  if (!mod) return def;
  const k = nightShips(s) + (s.phase === 'play' ? 2 : 1);
  return applyNight(def, mod, k);
}

/** 06:00: dawn comes up, the harbour horn, the shift report; one tap and the next night starts. */
function endShift(s, e, cash) {
  const d = save.data;
  const n0 = app.nightStart && app.nightStart.s === s ? app.nightStart : { ships: 0, placed: 0, perfect: 0, earned: d.stats.earned };
  const rep = { night: d.night || 1, ships: nightShips(s), placed: s.stats.placed - n0.placed, perfects: s.stats.perfect - n0.perfect, takings: Math.max(0, d.stats.earned - n0.earned) };
  d.night = rep.night + 1;
  d.stats.nights = (d.stats.nights || 0) + 1;
  // tonight's contract: the one judged at 06:00 is settled now
  const ct = d.contract && d.contract.night === rep.night ? d.contract : null;
  if (ct && !ct.done && ct.end) {
    const p = contractProgress(ct, nightTally(s) || { lost: 1 });
    if (p && !p.failed) {
      ct.done = true;
      d.stats.contracts = (d.stats.contracts || 0) + 1;
      d.money += ct.cash;
      d.stats.earned += ct.cash;
    }
  }
  rep.contract = ct ? { text: ct.text, done: !!ct.done, cash: ct.cash, icon: ct.icon } : null;
  if (nightMod(rep.night) && nightMod(rep.night).id === 'storm') d.stats.stormNights = (d.stats.stormNights || 0) + 1;
  const prevBest = d.stats.bestNight || 0;
  rep.record = rep.takings > prevBest && rep.takings > 0;
  rep.best = Math.max(prevBest, rep.takings);
  d.stats.bestNight = rep.best;
  // the ghost: the record night's takings ship by ship, to race on the nights after
  if (rep.record && n0.curve && n0.curve.length) d.stats.bestCurve = n0.curve.slice(0, SHIFT_SHIPS);
  // a medal against the best night before this one
  rep.medal = nightMedal(rep.takings, prevBest);
  if (rep.medal) {
    d.medals = d.medals || { night: {} };
    d.medals.night = d.medals.night || {};
    d.medals.night[rep.medal.id] = (d.medals.night[rep.medal.id] || 0) + 1;
    analytics.track('night_medal', { medal: rep.medal.id, night: rep.night });
  }
  rep.special = nextSpecial(d.night);
  // the next night's contract: three on offer, the first taken unless another is tapped
  rep.offers = contractsFor(d.night);
  d.contract = { ...rep.offers[0] };
  liveAwards(s);
  save.checkpoint();
  // the next night's ship waits at sea while the report is up (a few seconds at most: never a wall)
  s.swapHold = 10;
  setDawn(true);
  audio.play('horn_ship', { vol: 1, rate: 0.82, delay: 0.4 });
  audio.play('horn_ship', { vol: 0.8, rate: 0.82, delay: 1.5 });
  app.crew.react('cheer', 2.2);
  sdk.happytime();
  analytics.track('shift_end', { night: rep.night, ships: rep.ships, placed: rep.placed, perfects: rep.perfects, takings: rep.takings });
  // the next night's headline: what is new (given to its first ships), and tomorrow's reward
  const ids = nextWrinkles(d.seen || {});
  d.promise = { ids: ids.slice() };
  save.commit();
  rep.next = ids;
  showShiftReport(s, e, cash, rep);
  app.after(2.5, showReturnPreview, s);
}

/** Overtime pay for the one extra ship a night can take after 06:00 (if she leaves full). */
function oneMoreCash(night) {
  return 150 + 25 * Math.min(10, night || 1);
}

/** The one extra ship's end: its overtime pay, its card, and the next night starts behind it. */
function finishOneMore(s, e, cash) {
  const om = app._oneMore;
  om.done = true;
  if (e.complete) {
    earn(om.cash, s.ship.group.position);
    app.juice.banner('OVERTIME PAID', `One more ship · +$${fmtNum(om.cash)}`, 2600);
    audio.play('sting_levelup', { vol: 0.8 });
  }
  analytics.track('one_more_done', { night: om.night, complete: e.complete ? 1 : 0 });
  om.card = true;
  showShipCard(s, e, cash);
  om.card = false;
  nextNight(s);
}

function nextNight(s) {
  if (app.session !== s) return;
  setDawn(false);
  app.harbor.setSky('evening');
  s.swapHold = 0;
  if (s.phase === 'swap') s.hurrySwap();
  startNight(s);
  // (the job line for the night's first ship comes when she docks)
  app._nightJob = true;
}

/** Progress on the weekly series; a task done pays, all seven bring the rare livery. */
function weeklyAdd(id, amount) {
  const s = app.session;
  if (!s || s.attract || !(s.endless || (s.level && s.level.daily))) return;
  const r = weeklyBump(save.data, id, amount);
  if (!r.completed.length && !r.prize) return;
  save.commit();
  const W = weekly(save.data);
  for (const t of r.completed) {
    earn(WEEKLY_CASH, null);
    app.juice.toast({ text: `WEEKLY ${W.count}/7 · ${t.text} · +$${WEEKLY_CASH}`, kind: 'good', key: 'weekly' + t.id, dur: 4200 });
    analytics.track('weekly_task', { task: t.id, count: W.count });
  }
  if (r.prize) {
    app.after(1.5, () => {
      app.juice.banner('WEEKLY SERIES COMPLETE', `${WEEKLY_PRIZE.name} · her ships call at Pier Seven`, 3200);
      audio.play('sting_win3', { vol: 0.8 });
      sdk.happytime();
    }, s);
    analytics.track('weekly_prize', {});
  }
}

/** The weekly series in one row: seven days (done, open, still locked), today's task and the prize. */
function weeklyRow() {
  const W = weekly(save.data);
  const pips = W.tasks.map((t) => `<i class="wd${t.done ? ' done' : t.open ? ' open' : ''}" title="Day ${t.day}: ${t.text}">${t.day}</i>`).join('');
  const cur = W.current;
  const txt = W.prize ? `${WEEKLY_PRIZE.name} won` : cur ? `${cur.text} ${cur.v}/${cur.n}` : W.tomorrow ? `Tomorrow: ${W.tomorrow.text}` : 'All done for today';
  return h('div.weeklyrow', { html: `<div class="wh">${icon('trophy')}<b>WEEKLY ${W.count}/7</b><span class="wp">${pips}</span></div><div class="wt"><span>${txt}</span><em>${W.prize ? '' : 'prize: ' + WEEKLY_PRIZE.name}</em></div>` });
}
app.weeklyRow = weeklyRow;

/**
 * The first minutes adapt: a box lost (or a long stall) in the first three ships keeps the full snap
 * assist for this ship and the next, and the hints come back sooner; three clean landings on the first
 * ship and the basics count as known (no more nagging).
 */
function adaptFirstMinutes(s, e) {
  if (!s.endless || s.attract || s.shipIndex > 2) return;
  if (e && e.grade) {
    const A = (app._adapt = app._adapt || { clean: 0 });
    A.clean = e.grade === 'perfect' || e.grade === 'great' ? A.clean + 1 : 0;
    if (A.clean >= 3 && s.shipIndex === 0 && !A.quick) {
      A.quick = true;
      const sc = controlScheme();
      for (const a of ['move', 'lower', 'hoist', 'grab', 'drop']) while (app.coach.used(sc, a) < 2) app.coach.onUse(a, sc);
      analytics.track('adapt', { kind: 'quick' });
    }
  }
}
function adaptStruggle(s, why) {
  if (!s.endless || s.attract || s.shipIndex > 2) return;
  s.assistBoost = Math.max(s.assistBoost || 0, s.shipIndex + 2);
  app.coach.remind = 4;
  analytics.track('adapt', { kind: 'struggle', why, ship: s.shipIndex + 1 });
}

function showShiftReport(s, e, cash, rep) {
  const root = $('shipcard');
  root.innerHTML = '';
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    card.classList.add('out');
    setTimeout(() => card.remove(), 300);
    nextNight(s);
  };
  const goal = cardGoal(s, e, cash);
  // tomorrow, said plainly: the weekly series' next task, and what is new on the next night
  const WK = weekly(save.data);
  const tw = WK.tomorrow && !WK.tomorrow.done ? `Weekly day ${WK.tomorrow.day}: ${WK.tomorrow.text}` : 'A new daily challenge';
  const extra = oneMoreCash(rep.night);
  const oneMore = () => {
    if (done) return;
    done = true;
    card.classList.add('out');
    setTimeout(() => card.remove(), 300);
    app._oneMore = { s, night: rep.night, cash: extra, done: false };
    s.swapHold = 0;
    if (s.phase === 'swap') s.hurrySwap();
    app.juice.toast({ text: `One more ship · +$${fmtNum(extra)} if she leaves full`, kind: 'good', key: 'onemore', dur: 3600 });
    analytics.track('one_more', { night: rep.night });
  };
  let nextBtn = null;
  const teaser = NIGHT_TEASERS[(rep.night - 1) % NIGHT_TEASERS.length];
  const R = (k, v) => `<div class="srow"><span>${k}</span><b>${v}</b></div>`;
  const card = h(
    'div.shipcard.shiftcard.good',
    h('div.t1', { html: icon('moon') + `<span>06:00 · NIGHT ${rep.night} DONE</span>` }),
    h('div.sub', 'Pier Seven · the day crew takes over'),
    h('div.srows', { html: R('Ships worked', rep.ships) + R('Boxes placed', rep.placed) + R('Perfects', rep.perfects) + R('Takings', '$' + fmtNum(rep.takings)) + R(rep.record ? 'New best night' : 'Best night', '$' + fmtNum(rep.best || 0)) }),
    rep.contract ? h('div.contractres' + (rep.contract.done ? '.ok' : ''), { html: icon(rep.contract.done ? 'check' : 'x') + `<span>Contract: ${rep.contract.text}</span><b>${rep.contract.done ? '+$' + fmtNum(rep.contract.cash) : 'missed'}</b>` }) : null,
    contractPicker(rep.offers),
    rep.medal ? h('div.nightmedal.m-' + rep.medal.id, { html: `<i class="medal m-${rep.medal.id}">★</i><b>${rep.medal.name}</b><span>${rep.medal.text}</span>` }) : null,
    rep.special ? h('div.specialline', { html: icon(rep.special.mod.icon) + `<span>${rep.special.night === rep.night + 1 ? 'NEXT NIGHT' : 'NIGHT ' + rep.special.night}: <b>${rep.special.mod.name}</b> · ×${rep.special.mod.pay} pay</span>` }) : null,
    h('div.nextgoal', { html: icon(goal.icon) + `<span class="gt">${goal.text}</span>` + bar(goal.k, goal.k >= 1 ? ' ok' : '') }),
    h('div.teaser', `Night ${rep.night + 1}: ${teaser}`),
    dailyRow(),
    h('div.tomorrowline', { html: `${icon('gift')}<span>TOMORROW · ${tomorrowText()} · ${tw}</span>` }),
    rep.next && rep.next.length ? h('div.nextnight', { html: icon('star') + `<span>Next night: <b>${sayWrinkles(rep.next)}</b></span>` }) : null,
    weeklyRow(),
    h(
      'div.acts',
      app.dailyUnlocked()
        ? h('button.btn.night.big', {
            onclick: () => {
              if (done) return;
              done = true;
              card.remove();
              app.startDaily();
            },
            html: icon('moon') + `<span>${app.dailyRecord().scored ? 'Practice' : 'Daily'}</span>`,
          })
        : null,
      h('button.btn.teal.big.onemore', { onclick: () => oneMore(), html: icon('next') + `<span>One more ship · +$${fmtNum(extra)}</span>` }),
      app.rushUnlocked()
        ? h('button.btn.big.rushbtn', {
            title: 'Rush Hour · 3 minutes',
            onclick: () => {
              if (done) return;
              done = true;
              card.remove();
              app.startRush();
            },
            html: icon('clock') + '<span>Rush</span>',
          })
        : null,
      (nextBtn = h('button.btn.primary.big', { onclick: () => close(), html: icon('next') + `<span>Night ${rep.night + 1}</span><em class="cd"></em>` }))
    )
  );
  root.appendChild(card);
  audio.play('ui_open');
  // never a wall: when the ship comes anyway, the next night has started
  const watch = setInterval(() => {
    // (the next night starts by itself: the button counts it down)
    const cd = nextBtn && nextBtn.querySelector('.cd');
    if (cd && s.swapHold > 0) cd.textContent = ` · ${Math.ceil(s.swapHold)}`;
    if (done || app.session !== s || s.phase === 'play' || app.mode === 'results' || !(s.swapHold > 0)) {
      if (!done && app.session === s && !(s.swapHold > 0)) analytics.track('auto_next', { from: 'shift_report', night: rep.night + 1 });
      clearInterval(watch);
      close();
    }
  }, 250);
}

/** The next night's contract: three chips, the first one picked; a tap picks another (never a wall). */
function contractPicker(offers) {
  if (!offers || !offers.length) return null;
  const chips = offers.map((o, i) =>
    h('button.cchip' + (i === 0 ? '.on' : ''), {
      title: o.text,
      onclick: (ev) => {
        save.data.contract = { ...o };
        save.commit();
        for (const b of ev.currentTarget.parentNode.children) b.classList.toggle('on', b === ev.currentTarget);
        audio.play('ui_click');
        analytics.track('contract_pick', { id: o.id, night: o.night });
      },
      html: icon(o.icon) + `<span>${o.text}</span><b>$${fmtNum(o.cash)}</b>`,
    })
  );
  return h('div.contracts', h('div.chead', `NIGHT ${offers[0].night} CONTRACT · pick one`), h('div.chips', ...chips));
}

/** The daily challenge in one row: today's task, today's result or not yet, the streak and the countdown. */
function dailyRow() {
  const r = app.dailyRecord();
  const state = !app.dailyUnlocked() ? 'after your first ship' : r.scored ? `today ${fmtNum(r.best)}` : 'not played yet';
  return h('div.dailyrow', {
    html: `<div class="dh">${icon('moon')}<b>DAILY CHALLENGE</b><span>New challenge in ${r.next}</span></div><div class="dt">${r.task}</div><div class="dm"><span>${state}</span>${r.allBest ? `<span>best ${fmtNum(r.allBest)}</span>` : ''}<span class="stk">${icon('flame')}${r.streak}-day streak</span></div>`,
  });
}

/** Boot: the two reasons to come back — today's daily challenge and the weekly series — for a moment (never in the way). */
function showBootStrip(dur = 3000, tries = 0) {
  if ($('bootstrip')) return;
  // (on a phone it shares the low spot with the radio: it waits until the radio is quiet)
  if (document.body.classList.contains('touch') && app.radio.busy) {
    if (tries < 40 && app.mode === 'play') setTimeout(() => showBootStrip(dur, tries + 1), 1000);
    return;
  }
  const el = h('div#bootstrip', { html: dailyRow().outerHTML + weeklyRow().outerHTML });
  $('ui').appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 400);
  }, dur);
}

/** The very first action, in one line (the job line's second line): drop the hanging box onto the ship. */
function firstHintText() {
  const sc = controlScheme();
  const how = sc === 'touch' || sc === 'pad' ? 'Tap <b>DROP</b>' : sc === 'gamepad' ? 'Press <b>A</b>' : sc === 'mouse' ? '<b>Click</b>' : 'Press <b>SPACE</b>';
  return `${how} to set the box down on the ship`;
}
function hideFirstHint() {
  if (save.data.flags.firstDrop) return;
  save.data.flags.firstDrop = true;
}

/** The opening's manifest: a small card, and a stamp slammed onto it. */
function showManifestStamp(s) {
  const old = $('manifestcard');
  if (old) old.remove();
  const el = h(
    'div#manifestcard',
    h('div.mh', 'MANIFEST · PIER SEVEN'),
    h('div.ml', { html: `<span>Vessel</span><b>${s.ship.name}</b>` }),
    h('div.ml', { html: '<span>Box</span><b>NO. ——— ——— —</b>' }),
    h('div.ml', { html: '<span>Shipper</span><b>—</b>' }),
    h('div.stampmark.bad', 'UNLISTED')
  );
  $('ui').appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.querySelector('.stampmark').classList.add('in')));
  setTimeout(() => {
    audio.play('impact_deck', { vol: 0.6, rate: 1.4 });
    app.cams.shake(0.12);
  }, 120);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 400);
  }, 3800);
}

/** First session, after ship 2: what coming back tomorrow is worth (streak + the night crew). */
function showReturnPreview() {
  const root = $('strip');
  if (root.firstChild) return;
  const l = app.harbor.portLevel || 0;
  const boxes = Math.floor(8 * (6 + 4 * l));
  const crew = boxes * (12 + 5 * l);
  // tomorrow: the weekly series' next task (the daily challenge is new every day anyway)
  const WK = weekly(save.data);
  const tt = WK.tomorrow && !WK.tomorrow.done ? WK.tomorrow : null;
  const card = h(
    'div.strip.preview',
    h('div.row', { html: `<b class="sthead">TOMORROW</b>` }),
    h('div.row', { html: icon('trophy') + `<span class="w">WEEKLY ${WK.count}/7</span>${bar(WK.count / 7)}<span class="amt">${tt ? 'Day ' + tt.day + ': ' + tt.text : 'A new daily challenge'}</span>` }),
    h('div.row', { html: icon('truck') + `<span class="w">AWAY</span>${bar(1)}<span class="amt">+$${fmtNum(crew)}</span>` }),
    h('div.acts', h('button.btn.small.primary', { onclick: () => out(), html: icon('check') + 'OK' }))
  );
  const out = () => {
    card.classList.add('out');
    setTimeout(() => card.remove(), 320);
  };
  root.appendChild(card);
  audio.play('ui_open');
  setTimeout(out, 9000);
}

/** Around every ad: silence, freeze (the tick checks sdk.adActive) and tell the platform gameplay stopped. */
function adHooks() {
  return {
    pause: () => {
      audio.setMuted(true, 'ad');
      sdk.gameplayStop();
    },
    resume: () => {
      audio.setMuted(false, 'ad');
      input.clear();
      if (app.mode === 'play') sdk.gameplayStart();
    },
  };
}

/** No shadows (the low preset, or auto stepped all the way down): silhouette lights on. */
function syncSilhouette() {
  if (app.harbor && app.harbor.setSilhouette) app.harbor.setSilhouette(!gfx.shadows);
}

/** Screen punch for every lock / release, at every quality setting (camera kick + a CSS jolt + a snap). */
function punch(k) {
  if (app.cams) {
    app.cams.punch(0, -0.18 * k, 0);
    if (app.cams.shakeEnabled) app.cams.shake(0.12 * k);
  }
  const c = $('game');
  c.classList.remove('punch');
  void c.offsetWidth;
  c.classList.add('punch');
  audio.play('ui_click', { vol: 0.35 + 0.3 * k, rate: 0.7 });
}

/** Short vibration on phones that support it (Android); silently ignored elsewhere. */
function buzz(pattern) {
  if (!app.touchMode || !navigator.vibrate) return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    navigator.vibrate(pattern);
  } catch (e) {}
}

/** Save now and report how long this visit lasted (once per visit). */
function endSession() {
  save.data.lastSeen = Date.now();
  save.flush();
  if (app._sessionEnded) return;
  app._sessionEnded = true;
  const sec = Math.round(performance.now() / 1000);
  analytics.track('session_end', { duration_s: sec, ships: app.session && app.session.stats ? app.session.stats.ships : 0, money: save.data.money, ship1: save.data.flags.played ? 1 : 0 });
  analytics.track('session_length', { bucket: sessionBucket(sec), sec, ship1: save.data.flags.played ? 1 : 0 });
}

/**
 * The first two ships a player ever finishes each hand over a free crane upgrade, right away:
 * something felt on the very next ship. An early ship that sailed short gets a kind word, not a scolding.
 */
/** Seconds added to a shift retried after a fail. */
const RETRY_HEADSTART = 20;
const FREE_UPGRADES = {
  1: { id: 'magnet', line: 'The spreader now pulls onto slots by itself', locks: 2 },
  2: { id: 'trolley', line: 'Faster trolley and gantry', ship: 1 },
  3: { id: 'sway', line: 'The load stops swinging sooner', ship: 2 },
};
const FREE_STEPS = 3;
/** Hand over free upgrade `step` (once per career). */
function grantFree(s, step, delay) {
  const d = save.data;
  const f = FREE_UPGRADES[step];
  d.flags.freeUp = d.flags.freeUp || 0;
  if (!f || d.flags.freeUp >= step) return false;
  d.flags.freeUp = step;
  const u = UPGRADES.find((x) => x.id === f.id);
  const l = d.upgrades[f.id] || 0;
  if (!u || l >= u.costs.length) {
    save.checkpoint();
    return false;
  }
  d.upgrades[f.id] = l + 1;
  save.checkpoint();
  analytics.track('free_upgrade', { step, id: f.id, ship: s.shipIndex + 1 });
  app.after(delay, () => {
    audio.play('sting_levelup', { vol: 0.85 });
    app.juice.burst({ text: 'FREE UPGRADE', sub: u.name.toUpperCase(), kind: 'good', big: true });
    app.juice.toast({ text: `${u.name}: ${f.line}`, kind: 'good', key: 'freeup' + step, dur: 4200 });
    sdk.happytime();
    app.upgradesChanged({ id: f.id, level: l + 1, cost: 0, free: 1 });
  }, s);
  return true;
}
/** The next thing to unlock, early in a career: always one in view on ships 1-3. */
function nextUnlock(s) {
  if (!s || !s.endless || s.rushHour || s.attract || !s.early()) return null;
  const d = save.data;
  const step = (d.flags.freeUp || 0) + 1;
  const f = FREE_UPGRADES[step];
  if (!f || step > FREE_STEPS) return null;
  const u = UPGRADES.find((x) => x.id === f.id);
  if (!u) return null;
  if (f.locks) {
    const v = Math.min(f.locks, s._locks || 0);
    return { name: u.name, v, n: f.locks, k: v / f.locks, text: `Free ${u.name}: lock ${f.locks} boxes`, short: `Lock ${f.locks} boxes: free ${u.name}` };
  }
  const shipsLeft = f.ship - (d.stats.ships || 0);
  if (shipsLeft !== 1) return null;
  const quota = s.manifest ? s.manifest.filter((m) => !m.black && !m.returned && !m.lost).length : 0;
  const v = Math.max(0, Math.min(quota, s.delivered - s.shipBase));
  return { name: u.name, v, n: quota, k: quota ? v / quota : 0, text: `Free ${u.name}: load this ship`, short: `Load this ship: free ${u.name}` };
}
function earlyReward(s, e) {
  if (s.rushHour || !s.endless) return;
  const d = save.data;
  const n = d.stats.ships || 0;
  const step = [2, 3].find((k) => FREE_UPGRADES[k].ship === n);
  if (step) {
    // (a career from before the first free one moved to ship 1's second lock: it still gets it now)
    if ((d.flags.freeUp || 0) < step - 1) d.flags.freeUp = step - 1;
    grantFree(s, step, 3.4);
  }
  if (!e.complete && e.n <= 3) app.after(0.6, () => app.juice.toast({ text: `${e.placed} of ${e.quota} aboard. Nice try. The next ship gets a fresh clock.`, kind: 'good', key: 'earlyshort', dur: 3800 }), s);
}

/**
 * Every box locked on ships 1-3 hits harder than the last: a rising note, a bigger shake and coin shower,
 * a LOCK xN popup. The run's first lock is the big one (freeze, flash, confetti, PERFECT!).
 * Returns the lock number on an early ship (0 otherwise).
 */
const _lockPos = new THREE.Vector3();
function earlyLock(s, e) {
  if (!s.endless || s.rushHour || s.attract || !(e.pts > 0)) return 0;
  s._locks = (s._locks || 0) + 1;
  const n = s._locks;
  if (n === 1) {
    const sec = app._firstInputAt != null ? Math.round((performance.now() - app._firstInputAt) / 100) / 10 : -1;
    analytics.trackOnce('first_lock', { sec_since_first_input: sec, ship: s.shipIndex + 1, grade: e.grade || '' });
  }
  if (s.shipIndex > 2 || !s.early()) return 0;
  const j = app.juice;
  const calm = save.data.settings.flashes === false;
  e.cargo.mesh.getWorldPosition(_lockPos);
  audio.play('lock', { rate: Math.min(1.9, 0.92 + 0.08 * (n - 1)), vol: 0.75 });
  audio.play('ui_star', { rate: Math.min(2.2, 1 + 0.09 * (n - 1)), vol: 0.5, delay: 0.06 });
  app.cams.shake(Math.min(0.55, 0.16 + 0.035 * n));
  lockPop(n);
  if (n === 1) {
    // the first lock of the run: the big moment
    app.hitStop = Math.max(app.hitStop, 0.3);
    if (!calm) j.flash();
    app.cams.punch(0, -0.3, 0);
    app.cams.shake(0.5);
    audio.play('impact_heavy', { vol: 0.8 });
    audio.play('ui_cash', { vol: 0.8, delay: 0.2 });
    app.fx.confetti(_lockPos.x, _lockPos.y + 1.4, _lockPos.z, [0xffd070, 0xfff2c0, 0x7ee08a], 34);
    app.crew.react('cheer', 2.2);
    buzz([20, 40, 30, 40, 60]);
    app.after(0.45, () => {
      if (!s._fpBanner) j.banner(e.grade === 'perfect' ? 'PERFECT!' : 'LOCKED IN!', 'First box aboard · keep them coming', 1500);
    }, s);
  } else if (n % 3 === 0) app.fx.confetti(_lockPos.x, _lockPos.y + 1.2, _lockPos.z, [0xffd070, 0xfff2c0], 16);
  // the first free upgrade: two boxes in, well inside the first half minute
  const f = FREE_UPGRADES[1];
  if (f.locks && n >= f.locks) grantFree(s, 1, 1.1);
  return n;
}

/** LOCK xN: a counter that pops bigger with every early lock. */
function lockPop(n) {
  let el = $('lockpop');
  if (!el) {
    el = h('div#lockpop');
    $('ui').appendChild(el);
  }
  el.innerHTML = n === 1 ? '<b>LOCKED!</b>' : `<b>LOCK</b><i>×${n}</i>`;
  el.style.setProperty('--k', String(Math.min(1.6, 1 + 0.08 * (n - 1))));
  el.classList.remove('go');
  void el.offsetWidth;
  el.classList.add('go');
}

/**
 * Ships 1-3: the clock (with a hurry pulse under 20 s and the speed bonus it is worth) and the next
 * free unlock with its progress, in one small bar under the top edge.
 */
function updateEarlyBar() {
  const s = app.session;
  let el = $('earlybar');
  const on = s && app.mode === 'play' && s.phase === 'play' && s.early && s.early() && !s.prehooked;
  document.body.classList.toggle('hurry', !!(on && s.time > 0 && s.time < 20));
  if (!on) {
    if (el) el.classList.add('hidden');
    return;
  }
  if (!el) el = h('div#earlybar', h('div.eb-clock', h('span.eb-t'), h('span.eb-b')), h('div.eb-next', h('span.eb-n'), h('div.eb-bar', h('i'))));
  // (where the HUD's own clock is on screen, the bar docks under it instead of covering it)
  const tc = document.querySelector('#hud .hud-tc, .hud-tc');
  const dock = tc && getComputedStyle(tc).display !== 'none' ? tc : $('ui');
  if (el.parentNode !== dock) dock.appendChild(el);
  el.classList.toggle('docked', dock !== $('ui'));
  el.classList.remove('hidden');
  const t = Math.max(0, s.time);
  const txt = fmtTime(Math.ceil(t));
  const q = el.querySelector('.eb-t');
  if (q.textContent !== txt) q.textContent = txt;
  const bonus = `SPEED BONUS +$${fmtNum(Math.round(t * 3 * 0.3))}`;
  const b = el.querySelector('.eb-b');
  if (b.textContent !== bonus) b.textContent = bonus;
  el.classList.toggle('hurry', t < 20);
  const nu = nextUnlock(s);
  const nx = el.querySelector('.eb-next');
  nx.classList.toggle('hidden', !nu);
  if (nu) {
    const lbl = `NEXT: FREE ${nu.name.toUpperCase()} · ${nu.v}/${nu.n}`;
    const nn = el.querySelector('.eb-n');
    if (nn.textContent !== lbl) nn.textContent = lbl;
    el.querySelector('.eb-bar i').style.width = `${Math.round(nu.k * 100)}%`;
  }
}

/**
 * Ship 1 sails: the horn (the session blows it), the camera pulls back to watch her go, confetti over
 * her deck and a big payout counter that rolls up.
 */
function shipOneDeparture(s, e, cash) {
  const first = !save.data.flags.departed;
  save.data.flags.departed = true;
  analytics.track('ship_1_departure', { first_ever: first ? 1 : 0, full: e.complete ? 1 : 0, placed: e.placed, quota: e.quota, sec: Math.round(s.elapsed - (s._dockedAt || 0)), speed_bonus: e.speed || 0, cash });
  if (!e.early) return;
  const j = app.juice;
  const p = s.ship.group.position;
  app.cams.pull(4.2);
  app.crew.react('cheer', 3);
  audio.play('sax_combo', { delay: 0.5, vol: 0.85 });
  for (let i = 0; i < 3; i++) app.after(0.2 + i * 0.35, () => app.fx.confetti(p.x + (i - 1) * 6, p.y + 9, p.z + (i - 1) * 3, [0xffd070, 0xfff2c0, 0x7ee08a, 0x6ec8ff], 30), s);
  let el = $('payout');
  if (el) el.remove();
  // the whole ship's takings: every box, the ship bonus, the speed bonus
  const total = s._money0 != null ? Math.max(cash, save.data.money - s._money0) : cash;
  if (!total) return;
  const speedCash = Math.round((e.speed || 0) * 0.3 * (s.mods.payMul || 1) * nightPay(s));
  el = h('div#payout', h('div.po-t', e.complete ? 'SHIP 1 LOADED · TOTAL PAY' : 'SHIP 1 · TOTAL PAY'), h('div.po-v', '+$0'), speedCash && e.complete ? h('div.po-s', `incl. speed bonus +$${fmtNum(speedCash)}`) : null);
  $('ui').appendChild(el);
  const v = el.querySelector('.po-v');
  const t0 = performance.now();
  const roll = () => {
    if (!el.isConnected) return;
    const k = Math.min(1, (performance.now() - t0) / 1300);
    v.textContent = `+$${fmtNum(Math.round(total * (1 - Math.pow(1 - k, 3))))}`;
    if (k < 1) requestAnimationFrame(roll);
    else {
      el.classList.add('done');
      setTimeout(() => el.classList.add('out'), 1500);
      setTimeout(() => el.remove(), 2000);
    }
  };
  requestAnimationFrame(roll);
}

/**
 * An upgrade lands with weight: the crane flashes, sparks fly off the trolley, a banner names what got
 * better (bought in the workshop, it waits until play is back on screen).
 */
function celebrateUpgrade(info) {
  const u = UPGRADES.find((x) => x.id === info.id);
  if (!u) return;
  const go = (tries = 0) => {
    const s = app.session;
    if (!s || s.attract || app.mode !== 'play') {
      if (tries < 60) setTimeout(() => go(tries + 1), 500);
      return;
    }
    const p = s.rig.sprPos;
    for (let i = 0; i < 3; i++) app.after(0.12 * i, () => app.fx.confetti(p.x + (i - 1) * 1.5, p.y + 3, p.z, [0xffd070, 0xffffff, 0x6ec8ff], 24), s);
    app.cams.punch(0, -0.25, 0);
    app.cams.shake(0.25);
    if (save.data.settings.flashes !== false) app.juice.flash();
    audio.play('lock', { rate: 1.3, vol: 0.8 });
    if (!info.free) {
      audio.play('sting_levelup', { vol: 0.85 });
      app.juice.banner(`${u.name.toUpperCase()} LV ${info.level}`, u.stat ? u.stat(info.level) : u.desc, 2400);
    }
    analytics.track('upgrade_celebrate', { id: info.id, level: info.level, free: info.free ? 1 : 0 });
  };
  go();
}

/** A new ship class opens: the big moment of minutes 3-10 (banner, fanfare, confetti over the berth). */
function classUp(s, cls) {
  const j = app.juice;
  const p = s.ship.group.position;
  app.after(2.2, () => {
    j.banner(`NEW SHIP CLASS: ${cls.name.toUpperCase()}`, `+${Math.round((cls.pay - 1) * 100)}% pay on every box`, 3000);
    audio.play('sax_combo', { vol: 0.9 });
    audio.play('sting_levelup', { vol: 0.8, delay: 0.3 });
    sdk.happytime();
    app.cams.shake(0.3);
    for (let i = 0; i < 4; i++) app.after(0.15 * i, () => app.fx.confetti(p.x + (i - 1.5) * 5, p.y + 10, p.z, [0xffd070, 0xfff2c0, 0x7ee08a, 0x6ec8ff], 30), s);
  }, s);
  analytics.track('ship_class_up', { class: cls.id, full_ships: save.data.stats.fullShips || 0, night: save.data.night || 1, since_load_s: Math.round(performance.now() / 1000) });
}

/** The career bar on a ship card: this class, the next one and the full ships it takes. */
function careerRow() {
  const c = career(save.data);
  if (!c.next) return h('div.careerrow.max', { html: icon('anchor') + `<span class="ct">${c.cls.name.toUpperCase()} · top class</span>` });
  return h('div.careerrow', {
    html: icon('anchor') + `<span class="ct">${c.cls.name.toUpperCase()} → <b>${c.next.name.toUpperCase()}</b> · +${Math.round((c.next.pay - 1) * 100)}% pay</span>` + bar(c.k, '') + `<small>${c.n - c.cls.at}/${c.next.at - c.cls.at} full ships · ${c.left} to go</small>`,
  });
}

/** Which lifetime ships get their own ship_N_complete event: every one of the first ten, then milestones. */
const SHIP_MILESTONES = new Set([15, 20, 25, 30, 40, 50, 75, 100, 150, 200]);

/**
 * Launch numbers per ship: ship_N_complete for the player's Nth ship ever (ship_1_complete is the one
 * that matters most), with how long it took; a night ship that sails short is that night's shift_fail.
 */
function trackShipDone(s, e) {
  const n = save.data.stats.ships || 0;
  const sec = Math.max(0, Math.round(s.elapsed - (s._dockedAt || 0)));
  if (n <= 10 || SHIP_MILESTONES.has(n)) {
    analytics.track(`ship_${n}_complete`, { time_to_complete_s: sec, full: e.complete ? 1 : 0, placed: e.placed, quota: e.quota, mode: s.rushHour ? 'rush' : s.endless ? 'night' : 'shift', since_load_s: Math.round(performance.now() / 1000) });
  }
  if (!e.complete && !s.rushHour) analytics.track('shift_fail', { reason: e.storm && e.storm.lost ? 'storm_' + (e.storm.why || 'time') : 'ship_sailed_short', mode: 'night', ship: e.n, placed: e.placed, quota: e.quota });
}

// ====================================================================== goals (always one in view)

/** Tonight's goals: one at a time, each with a cash reward; they keep coming as long as you play. */
const GOALS = [
  { text: 'Fill 2 ships', val: (s) => s.fullShips || 0, n: 2, reward: 200 },
  { text: 'Land 6 PERFECTs', val: (s) => s.stats.perfect, n: 6, reward: 250 },
  { text: 'Fill 4 ships', val: (s) => s.fullShips || 0, n: 4, reward: 350 },
  { text: 'Build a x5 combo', val: (s) => s.bestCombo, n: 5, reward: 400 },
  { text: 'Load 25 boxes', val: (s) => s.stats.placed, n: 25, reward: 500 },
  { text: 'Fill 8 ships', val: (s) => s.fullShips || 0, n: 8, reward: 700 },
  { text: 'Land 15 PERFECTs', val: (s) => s.stats.perfect, n: 15, reward: 800 },
  { text: 'Build a x8 combo', val: (s) => s.bestCombo, n: 8, reward: 900 },
];
function goalAt(i) {
  if (i < GOALS.length) return GOALS[i];
  const k = i - GOALS.length + 1;
  return { text: `Fill ${8 + k * 4} ships`, val: (s) => s.fullShips || 0, n: 8 + k * 4, reward: 900 + k * 250 };
}

/** The next big thing: an upgrade within reach, the next port expansion, or a ship milestone. */
function nextGoal(s) {
  const d = save.data;
  const cands = [];
  let cheapest = null;
  for (const u of UPGRADES) {
    const l = d.upgrades[u.id] || 0;
    if (l >= u.costs.length) continue;
    if (!cheapest || u.costs[l] < cheapest.cost) cheapest = { name: u.name, cost: u.costs[l] };
  }
  if (cheapest) cands.push({ lbl: 'Next', text: d.money >= cheapest.cost ? `${cheapest.name} — ready to buy` : `${cheapest.name} $${fmtNum(d.money)}/$${fmtNum(cheapest.cost)}`, k: d.money / cheapest.cost, prio: 0.05 });
  const boxes = (d.stats.placed || 0) + (d.stats.crew || 0) + (s.stats.placed || 0);
  const lvl = portLevel(boxes);
  if (lvl < PORT_STEPS.length - 1) {
    const lo = PORT_STEPS[lvl];
    const hi = PORT_STEPS[lvl + 1];
    cands.push({ lbl: 'Port', text: `Expansion ${boxes}/${hi} boxes`, k: (boxes - lo) / (hi - lo), prio: 0 });
  }
  const ships = s.stats.ships || 0;
  const m = (Math.floor(ships / 5) + 1) * 5;
  cands.push({ lbl: 'Ship', text: `Milestone: ship ${m} (${ships}/${m})`, k: (ships % 5) / 5, prio: -0.02 });
  // the next ship class: the career's long goal
  if (s.endless && !s.rushHour) {
    const c = career(d);
    if (c.next) cands.push({ lbl: 'Class', text: `${c.next.name} ${c.n}/${c.next.at} full ships`, k: c.k, prio: 0.1 });
  }
  // tonight's takings against the best night so far (the record to beat)
  const best = d.stats.bestNight || 0;
  if (best > 0 && app.nightStart && app.nightStart.s === s) {
    const now = Math.max(0, (d.stats.earned || 0) - app.nightStart.earned);
    if (now < best) cands.push({ lbl: 'Record', text: `Best night $${fmtNum(now)}/$${fmtNum(best)}`, k: now / best, prio: 0.06 });
  }
  // tonight's contract (until it is met or broken)
  const ac = activeContract(s);
  if (ac && !ac.c.done && !ac.c.failed) cands.push({ lbl: 'Contract', text: ac.c.key === 'clean' ? ac.c.text : `${ac.c.text} ${ac.p.v}/${ac.p.n}`, k: ac.p.k, prio: 0.12 });
  cands.sort((a, b) => b.k + b.prio - (a.k + a.prio));
  return cands[0];
}

/** Tonight's takings pass the best night ever: said once, as it happens. */
function checkNightRecord(s) {
  const d = save.data;
  const best = d.stats.bestNight || 0;
  const ns = app.nightStart;
  if (!best || !ns || ns.s !== s || ns.recordSaid) return;
  if ((d.stats.earned || 0) - ns.earned > best) {
    ns.recordSaid = true;
    app.juice.banner('NIGHT RECORD BROKEN', `Past your best night: $${fmtNum(best)}`, 2600);
    audio.play('sax_combo', { vol: 0.8 });
    sdk.happytime();
    analytics.track('night_record', { best });
  }
}

/** Rush Hour's goal line: the score against the next medal, and the best run. */
function rushGoals(s) {
  const score = Math.max(0, Math.round(s.score));
  const next = RUSH.medals.find((m) => score < m.at);
  // this run's score every five seconds (a new best keeps it as the ghost to race)
  const T = app._rushTrace && app._rushTrace.s === s ? app._rushTrace : (app._rushTrace = { s, v: [] });
  const i = Math.floor((s.rushElapsed || 0) / 5);
  while (T.v.length <= i) T.v.push(score);
  T.v[i] = score;
  const dr = s.dailyRush ? app.dailyRushToday() : null;
  const ghost = dr ? dr.trace : save.data.rush && save.data.rush.trace;
  const best = dr ? dr.best || 0 : (save.data.rush && save.data.rush.best) || 0;
  if (ghost && ghost.length && best) {
    const g = ghost[Math.min(i, ghost.length - 1)];
    const diff = score - g;
    const a = next ? { lbl: 'Rush', text: `${next.name} at ${fmtNum(next.at)} · ${fmtNum(score)}`, k: score / next.at } : { lbl: 'Rush', text: `PLATINUM · ${fmtNum(score)}`, k: 1 };
    app.hud.setGoals([a, { lbl: 'Ghost', text: diff >= 0 ? `+${fmtNum(diff)} ahead of ${dr ? 'today’s best' : 'your best'}` : `${fmtNum(-diff)} behind ${dr ? 'today’s best' : 'your best'}`, k: Math.min(1, score / best) }]);
    return;
  }
  const a = next ? { lbl: 'Rush', text: `${next.name} at ${fmtNum(next.at)} · ${fmtNum(score)}`, k: score / next.at } : { lbl: 'Rush', text: `PLATINUM · ${fmtNum(score)}`, k: 1 };
  const b = best ? { lbl: 'Best', text: score > best ? `New best · ${fmtNum(score)}` : `Best run ${fmtNum(best)}`, k: Math.min(1, score / best) } : { lbl: 'Best', text: 'First run: set the mark', k: 0 };
  app.hud.setGoals([a, b]);
}

function updateGoals(s) {
  if (s.rushHour && !s.attract) return rushGoals(s);
  if (!s.endless || s.attract) return;
  checkNightRecord(s);
  checkContract(s);
  s.goalIdx = s.goalIdx || 0;
  let g = goalAt(s.goalIdx);
  const v = Math.min(g.n, g.val(s));
  if (v >= g.n && s.phase !== 'over') {
    s.goalIdx++;
    app.juice.banner('GOAL COMPLETE', `${g.text} · +$${g.reward}`, 2200);
    audio.play('sting_levelup', { vol: 0.8 });
    sdk.happytime();
    earn(g.reward, null);
    g = goalAt(s.goalIdx);
  }
  // this ship's own goal, when it asks for more than loading her; otherwise tonight's goal
  const sg = s.shipGoal && s.shipGoal();
  const first = sg && sg.kind !== 'load' && s.phase === 'play' ? { lbl: 'Ship', text: sg.done ? `${sg.text} ✓` : sg.end ? sg.text : `${sg.text} ${sg.v}/${sg.n}`, k: sg.done ? 1 : sg.k, reward: sg.reward } : { lbl: 'Goal', text: `${g.text} ${Math.min(g.n, g.val(s))}/${g.n}`, k: g.val(s) / g.n, reward: g.reward };
  app.hud.setGoals([first, nextGoal(s)]);
}

/** Money in: coins fly from `pos` to the wallet, which counts up as they land. */
function earn(amount, pos, burst = 1) {
  const d = save.data;
  d.money += amount;
  d.stats.earned += amount;
  save.flush(); // every reward is on disk (and in the cloud copy) the moment it is given
  analytics.trackOnce('first_reward', { amount, ms: Math.round(performance.now()) });
  let shown = app._walletShown == null ? d.money - amount : app._walletShown;
  app._walletShown = shown;
  app.juice.coins(
    pos,
    amount,
    app.hud.el.wallet,
    (share, last) => {
      app._walletShown = last ? save.data.money : Math.min(save.data.money, app._walletShown + share);
      app.hud.setMoney(app._walletShown, app.canUpgrade());
    },
    burst
  );
  updatePort(true);
}

/** Lifetime boxes (yours and the crew's) decide how big the port has grown. */
function updatePort(announce) {
  const st = save.data.stats;
  const l = portLevel((st.placed || 0) + (st.crew || 0) + (app.session && app.session.stats ? app.session.stats.placed : 0));
  if (l === app.harbor.portLevel) return;
  const grew = app.harbor.portLevel != null && l > app.harbor.portLevel;
  app.harbor.setPortLevel(l);
  if (grew && announce) {
    app.juice.toast({ text: ['', 'Pier Seven is growing: the gate sign is lit', 'The neighbouring berths have opened', 'The yard is filling up', 'More stacks, more ships — the port keeps growing', 'Pier Seven is the busiest berth on the coast'][l] || 'The port has grown', kind: 'good', key: 'port' + l, dur: 4200 });
    audio.play('sting_levelup', { vol: 0.7 });
  }
}

/** Tonight's black box joins the second ship of the night, once per calendar day. */
function injectEpisode(def, n) {
  if (n !== (app.newcomer ? 3 : 1)) return def;
  const key = episodeFor(save.data.story, todayKey());
  if (!key) return def;
  const m = def.manifest.slice();
  m.splice(Math.min(2, m.length), 0, { zone: 'ANY', type: 'black', black: true, episode: key });
  return { ...def, manifest: m };
}

function recordEpisode(s, key, outcome) {
  const st = (save.data.story = save.data.story || { boxes: {}, opened: {}, ending: null });
  if (st.boxes[key]) return;
  st.boxes[key] = outcome;
  st.lastEpisode = todayKey();
  // every episode unlocks a crane perk, whatever was read (skipping the radio still pays)
  const perk = unlockEpisodePerk(save.data, key);
  if (perk) {
    s.refreshMods();
    app.after(2.5, () => app.juice.toast({ text: `Unlocked · ${perk.name}: ${perk.desc}`, kind: 'good', key: 'perk' + key, dur: 5200 }), s);
    analytics.track('episode_perk', { key, perk: perk.id });
  }
  if (outcome === 'ship') earn(300 + (BLACK_BOXES[key] ? BLACK_BOXES[key].n * 40 : 0), s.rig.sprPos.clone());
  const end = epilogue(st);
  if (end) st.ending = end.id;
  save.commit(true);
  // every episode ends on tomorrow
  app.after(9, () => {
    app.radio.say(CLIFFHANGERS[key]);
    if (end) app.after(6, () => app.juice.toast({ text: 'The Pier Seven file is complete — the morning paper is in your Logbook', kind: 'good', dur: 6000 }), s);
    else app.after(7, () => app.juice.toast({ text: 'Episode complete · the next box arrives tomorrow night', kind: 'info', key: 'ep', dur: 5000 }), s);
  }, s);
}

function bindSession(s) {
  const j = app.juice;
  s._money0 = save.data.money;
  s.on('grab', () => {
    if (app.coach && !(s.mods && s.mods.autoLock)) app.coach.onUse('grab', controlScheme());
    buzz(18);
    punch(0.55);
  });
  s.on('release', () => {
    if (app.coach) app.coach.onUse('drop', controlScheme());
    hideFirstHint();
    buzz(10);
    punch(0.4);
  });
  s.on('burst', (b) => j.burst(b));
  s.on('points', (p) => j.points(p));
  s.on('toast', (t) => j.toast(t));
  s.on('flash', () => {
    const calm = save.data.settings.flashes === false;
    gfx.flash = calm ? 0.25 : 1;
    if (!calm) j.flash();
    app.hitStop = 0.12;
  });
  s.on('strike', (e) => {
    adaptStruggle(s, 'lost');
    const left = e.max - e.strikes;
    // the main shift never ends on a lost box: another one is sent, the ship can still be filled
    j.toast({
      text: e.again ? 'Lost · new box coming' : 'Box lost · bonus gone',
      kind: 'warn',
      key: 'strike' + e.strikes,
      silent: true,
    });
    if (e.reason === 'sea') audio.play('vox_yell', { vol: 0.5, delay: 0.5 });
    if (save.data.settings.flashes !== false) j.flash('red');
    buzz([60, 50, 90]);
  });
  // wrong bay: a little pay now, the zone pulses and an arrow shows the right spot
  // no room aboard for the carried box: say so and send it back to the collector in lane 2
  s.on('noslot', () => {
    j.toast({ text: 'No space aboard · return it to the truck', kind: 'info', key: 'noslot', dur: 4200 });
    if (s.guides) s.guides.alert = 2;
    buzz([30, 30]);
  });
  s.on('misplaced', (e) => {
    if (s.endless && e.pts > 0) earn(Math.round(e.pts * 0.25 * (s.mods.payMul || 1) * nightPay(s)), e.pos);
    app.coach.fix = { cargo: e.cargo, t: 60 * 20 };
    if (s.guides) s.guides.alert = 3;
    buzz([40, 40, 40]);
  });
  s.on('extraTime', (e) => {
    if (e.soft) j.banner('EXTRA TIME', `+${e.sec} s · the ship waits a little longer`, 2200);
    else if (e.ship === 1) j.banner('TAKE YOUR TIME', `+${e.sec} s · this ship waits for you`, 2200);
    else j.banner('EXTRA TIME', `+${e.sec} s · you can finish her`, 2200);
    analytics.track('extra_time', { ship: e.ship, sec: e.sec });
    if (e.grace) analytics.track('grace_time', { ship: e.ship, sec: e.sec, lifetime_ships: save.data.stats.ships || 0 });
    if (e.soft) analytics.track('soft_fail_extension', { shift: e.shift || 0, sec: e.sec });
  });
  // a ship that sailed short: the next one comes in with time in hand
  s.on('headStart', (e) => {
    app.after(1.2, () => j.toast({ text: `Head start · +${e.sec} s on this ship`, kind: 'good', key: 'headstart', dur: 2600 }), s);
    analytics.track('head_start', { ship: e.ship, sec: e.sec });
  });
  s.on('shipDone', (e) => {
    document.body.classList.remove('stormship');
    if (e.storm) {
      save.data.stats.storms = (save.data.stats.storms || 0) + 1;
      if (e.storm.won) {
        save.data.stats.stormsWon = (save.data.stats.stormsWon || 0) + 1;
        j.banner('STORM SHIP LOADED', `Double pay · +${fmtNum(e.storm.jackpot)} jackpot`, 2800);
        audio.play('sax_combo', { delay: 0.2 });
        app.crew.react('cheer', 3);
      } else {
        j.banner('SHE SAILED WITHOUT YOU', e.storm.why === 'losses' ? `${STORM_LOSSES} boxes in the water · no storm bonus` : 'Not full when the clock ran out · no storm bonus', 2800);
        app.crew.react('wince', 2.4);
      }
      analytics.track('storm_ship', { won: e.storm.won ? 1 : 0, why: e.storm.why, n: e.n });
    }
    if (e.vip) {
      if (e.vip.won) j.banner('VIP SHIP LOADED', 'Triple bonus', 2600);
      document.body.classList.remove('vipship');
    }
    const cash = Math.round(e.bonus * 0.3 * (s.rushHour ? 1 : (s.mods.payMul || 1) * nightPay(s)));
    app.needLater(); // (the first ship is done: menus, flavour and music can come in now)
    if (e.complete) sdk.happytime();
    if (cash) earn(cash, s.ship.group.position);
    // the night's takings after this ship (the ghost of a record night is made of these)
    if (app.nightStart && app.nightStart.s === s && app.nightStart.curve) app.nightStart.curve.push(nightTakings(s));
    // every ship is a checkpoint: the pay and the save land together
    save.data.stats.ships = (save.data.stats.ships || 0) + 1;
    save.checkpoint();
    trackShipDone(s, e);
    earlyReward(s, e);
    if (s.endless && !s.rushHour && e.n === 1) shipOneDeparture(s, e, cash);
    if (s.rushHour) {
      if (e.complete) {
        j.toast({ text: `SHIP FULL · +${RUSH.bonus}s on the clock`, kind: 'good', key: 'rushship', dur: 2200 });
        audio.play('sting_levelup', { vol: 0.6 });
      }
    } else if (s.endless && app._oneMore && app._oneMore.s === s && !app._oneMore.done) finishOneMore(s, e, cash);
    else if (s.endless && nightShips(s) >= SHIFT_SHIPS) endShift(s, e, cash);
    else if (e.n === 1 && e.early) app.after(3.2, () => app.session === s && showShipCard(s, e, cash), s);
    else showShipCard(s, e, cash);
    // the weekly series: full ships, and the big ones
    if (e.complete) weeklyAdd('ships', 1);
    if (e.complete) dailyGoalAdd(s, 'ships', 1);
    if (e.complete && s.endless && !s.rushHour && !s.attract) {
      const up = countFullShip(save.data);
      save.checkpoint();
      if (up) classUp(s, up);
    }
    if (!e.complete && e.partial && cash) {
      app.after(0.8, () => j.toast({ text: `Sailed short · ${e.placed}/${e.quota} aboard still paid +$${fmtNum(cash)}`, kind: 'good', key: 'partial', dur: 3200 }), s);
      analytics.track('partial_pay', { ship: e.n, placed: e.placed, quota: e.quota, cash });
    }
    if ((e.vip && e.vip.won) || (e.storm && e.storm.won)) weeklyAdd('big', 1);
    // a new operator's HUD fills in one ship at a time
    if (s.endless && save.data.flags.hud < 3) {
      save.data.flags.hud = Math.min(3, e.n);
      save.commit();
      applyHudStage();
    }
    if (e.complete && e.streak >= 2) app.after(1.4, () => j.toast({ text: `STREAK ${e.streak} · x${e.streakMul.toFixed(2)}`, kind: 'good', key: 'streak' + e.streak, dur: 3000 }), s);
    analytics.track('round_complete', { ship: e.n, complete: e.complete ? 1 : 0, placed: e.placed, quota: e.quota, time_left: Math.round(e.timeLeft || 0), streak: e.streak || 0 });
    // every fifth ship: a milestone worth celebrating
    if (s.endless && !s.rushHour && e.n % 5 === 0) {
      const prize = 100 + 150 * (e.n / 5);
      app.after(2.6, () => {
        j.banner(`${e.n} SHIPS TONIGHT`, `Milestone bonus +$${prize}`, 2600);
        audio.play('sting_levelup', { vol: 0.8 });
        sdk.happytime();
        earn(prize, null);
      }, s);
    }
    // the very first ship: now the game can introduce itself
    if (!save.data.flags.played) {
      analytics.track('first_ship_done', { complete: e.complete ? 1 : 0, placed: e.placed, quota: e.quota, sec: Math.round(performance.now() / 1000) });
      save.data.flags.played = true;
      save.commit();
      app.after(3.2, () => {
        // day one of the login streak, and the promise of day two
        app.after(5, () => {
          const wk = weekly(save.data);
          j.toast({ text: `Come back tomorrow: a new daily challenge${wk.tomorrow ? ' and weekly day ' + wk.tomorrow.day : ''}`, kind: 'good', key: 'login1', dur: 5000 });
        }, s);
        app.radio.say([{ who: 'dispatch', text: 'Nice work, Seven.' }]);
      }, s);
    }
    // the longer welcome from the tower waits until the controls are second nature
    if (e.n === 3 && !save.data.flags.towerHello) {
      save.data.flags.towerHello = true;
      save.commit();
      app.after(4, () => app.radio.say([{ who: 'dispatch', text: 'Ships keep coming all night, Seven — fill each one before its clock runs out.' }, { who: 'dispatch', text: 'Every box pays. Spend it in the workshop. And keep your radio on.' }]), s);
    }
  });
  // the next ship was just built: stream whatever its cargo / weather will need
  s.on('prebuilt', (e) => {
    audio.need(soundsForLevel(e.def));
    // the storm ship is announced a whole ship ahead
    if (e.def.storm && s.endless) {
      j.toast({ text: `Storm ship next · ${STORM_LOSSES} boxes lost and she sails · double pay`, kind: 'warn', key: 'stormnext', dur: 5200 });
      app.radio.say([{ who: 'dispatch', text: 'Seven, weather’s turning. The next one is riding a storm in — load her full and she pays double. Drop two in the water and she goes without us.' }], { key: 'storm-next' });
    }
  });
  s.on('shipIncoming', (e) => {
    app.hud.build(s.level, s);
    refreshDailyChip();
    // (a rebuilt HUD starts with the Upgrade chip hidden: show the wallet's real state at once)
    app.hud.setMoney(save.data.money, app.canUpgrade());
    document.body.classList.toggle('stormship', !!e.def.storm);
    const cls = s.endless && !s.rushHour ? career(save.data).cls : null;
    j.toast({ text: e.def.storm ? `STORM SHIP · ${e.def.ship.name} inbound` : `${e.def.ship.name} inbound${cls && cls.at > 0 ? ' · ' + cls.name.toUpperCase() : ''}`, kind: e.def.storm ? 'warn' : 'info', dur: 3200 });
  });
  // ---- the night's variety (variety.js): goals, tags, rare events
  s.on('placed', (e) => {
    s._lastPlacedAt = s.elapsed;
    if (e.pts > 0) {
      dailyGoalAdd(s, 'locks', 1);
      if (e.grade === 'perfect') dailyGoalAdd(s, 'perfect', 1);
      if (e.cargo && e.cargo.type === 'heavy') dailyGoalAdd(s, 'heavy', 1);
      if (s.combo >= 2) dailyGoalAdd(s, 'combo', s.combo);
    }
    weeklyAdd('boxes', 1);
    if (e.grade === 'perfect') weeklyAdd('perfect', 1);
    if (s.combo >= 2) weeklyAdd('combo', s.combo);
    // the first heavy box ever set down: its own reward, inside the first two minutes
    if (e.cargo && e.cargo.type === 'heavy' && !save.data.flags.firstHeavy && s.endless) {
      save.data.flags.firstHeavy = true;
      save.commit();
      const p = e.cargo.mesh.getWorldPosition(new THREE.Vector3());
      app.after(0.5, () => {
        j.burst({ text: 'FIRST HEAVY', pos: p, kind: 'perfect', sub: '+$100', big: true });
        earn(100, p);
      }, s);
    }
    adaptFirstMinutes(s, e);
  });
  s.on('shipGoal', (e) => {
    weeklyAdd('goals', 1);
    j.burst({ text: 'GOAL!', pos: e.pos || s.rig.sprPos.clone(), kind: 'perfect', sub: `${e.goal.text} · +$${e.goal.reward}`, big: true });
    audio.play('sting_levelup', { vol: 0.7 });
    earn(e.goal.reward, e.pos || s.rig.sprPos.clone());
    sdk.happytime();
    analytics.track('ship_goal', { kind: e.goal.kind, ship: s.shipIndex + 1 });
  });
  s.on('rushStart', (e) => {
    j.toast({ text: `RUSH ORDER · ${e.secs} s to get the red-tag box aboard`, kind: 'warn', key: 'rush', dur: 3600 });
    app._rushBox = e.cargo;
  });
  s.on('rushDone', (e) => {
    weeklyAdd('rush', 1);
    j.burst({ text: 'RUSH BEATEN', pos: e.pos, kind: 'great', sub: `+$${e.cash}` });
    earn(e.cash, e.pos);
    app._rushBox = null;
  });
  s.on('rushMissed', () => {
    j.toast({ text: 'Rush order missed · it still has to go aboard', kind: 'info', key: 'rushmiss', dur: 3000 });
    app._rushBox = null;
  });
  s.on('bonusBox', (e) => {
    j.burst({ text: 'LUCKY BOX', pos: e.pos, kind: 'perfect', sub: `+$${e.cash}` });
    audio.play('ui_cash', { vol: 0.8 });
    earn(e.cash, e.pos);
  });
  s.on('tightDone', (e) => {
    j.burst({ text: 'TIGHT FIT', pos: e.pos, kind: 'great', sub: `+$${e.cash}` });
    earn(e.cash, e.pos);
  });
  s.on('rare', (e) => {
    noteNovel(s, e.kind);
    const first = !save.data.seen[e.kind];
    const line = NOVELTIES[e.kind];
    if (e.kind === 'gull') app.birds.hitch(() => s.rig.sprPos, () => !!s.rig.carry);
    if (e.kind === 'power') app._powerDip = 6;
    if (e.kind === 'tug') app.cams.shake(0.25);
    j.toast({ text: (first ? 'NEW · ' : '') + line, kind: first ? 'new' : 'info', key: 'rare' + e.kind, dur: 4200 });
    if (first) {
      save.data.seen[e.kind] = true;
      save.commit();
    }
  });
  s.on('stormLoss', (e) => {
    j.toast({ text: e.n >= e.max ? 'Storm ship: she is sailing!' : `Storm ship: ${e.n}/${e.max} lost · one more and she sails`, kind: 'warn', key: 'stormloss', dur: 3600 });
  });
  s.on('shipDocked', (e) => {
    const nightOpens = app._nightJob;
    if (app._nightJob) {
      app._nightJob = false;
      showJobLine(s, s.level, nightTag());
    }
    const goalTxt = e.def.goal && e.def.goal.kind !== 'load' ? ` · Goal: ${e.def.goal.text}` : '';
    if (s.rushHour) j.toast({ text: `SHIP ${e.n} · ${e.def.manifest.length} boxes · ${Math.ceil(s.time)}s left`, kind: 'info', key: 'rushdock', dur: 1800 });
    // (a special night is said as its first ship comes alongside)
    else if (nightOpens && nightMod(save.data.night || 1)) announceNight(s);
    else if (e.def.storm) j.banner('STORM SHIP', `Load all ${e.def.manifest.filter((m) => !m.black).length} in ${Math.round(s.timeTotal)}s · ${STORM_LOSSES} lost and she sails · double pay`, 3200);
    else if (e.def.vip) j.banner('VIP SHIP', `${e.def.ship.name} · triple bonus if she leaves full`, 3000);
    else j.banner(e.def.ship.name, `Ship ${e.n} · ${e.def.manifest.filter((m) => !m.black).length} boxes · ${Math.round(s.timeTotal)}s${goalTxt}`, 2600);
    document.body.classList.toggle('vipship', !!e.def.vip);
    introduce(s, e.def, e.n);
  });
  s.on('finish', (res) => onFinish(s, res));
  // ON FIRE: a long clean combo; the lamp burns orange and every box pays a quarter more
  s.on('fire', (e) => {
    document.body.classList.toggle('onfire', !!e.on);
    if (app.crane && app.crane.setFire) app.crane.setFire(!!e.on);
    if (e.on) {
      save.data.stats.fires = (save.data.stats.fires || 0) + 1;
      save.commit();
      j.burst({ text: 'ON FIRE', sub: `+${Math.round((FIRE.mul - 1) * 100)}% ON EVERY BOX`, kind: 'good', big: true });
      audio.play('sax_combo', { vol: 0.9 });
      buzz([20, 40, 20]);
      analytics.track('on_fire', { combo: e.combo });
    } else j.toast({ text: 'Fire out · the combo broke', kind: 'info', key: 'fireout', dur: 2200 });
  });
  s.on('finalRush', () => {
    document.body.classList.add('finalrush');
    j.banner('FINAL RUSH', `Last ${RUSH.final} seconds · every box ×2`, 1800);
    audio.play('sting_levelup', { vol: 0.9 });
    buzz([40, 30, 40]);
  });
  s.on('placed', (e) => {
    const ns = app.nightStart;
    if (ns && ns.s === s) ns.combo = Math.max(ns.combo || 0, s.combo || 0);
    if (e.cargo && e.cargo.type === 'bullion' && e.grade === 'perfect' && !s.attract) {
      save.data.stats.bullion = (save.data.stats.bullion || 0) + 1;
      save.commit();
    }
  });
  s.on('shipDone', () => {
    if (!s.attract && !s.rushHour) liveAwards(s);
  });
  // ---- the Pier Seven file
  s.on('truck', ({ cargo }) => {
    const ty = cargo && cargo.type;
    if (ty && NOVELTIES[ty] && !save.data.seen[ty] && s.endless && !cargo.black) {
      save.data.seen[ty] = true;
      save.commit();
      noteNovel(s, ty);
      j.toast({ text: 'NEW · ' + NOVELTIES[ty], kind: 'new', key: 'new' + ty, dur: 4600 });
    }
    const box = BLACK_BOXES[cargo.episode || s.level.id];
    if (cargo.black) {
      app.harbor.surge = 1.6;
      app.crew.react('wince', 2.2);
      if (box) app.radio.say(box.arrive, { urgent: true, key: 'black-arrive' });
    } else if (cargo.long && !save.data.flags.longSeen) {
      save.data.flags.longSeen = true;
      save.commit();
      app.radio.say(LONG_INTRO, { urgent: true, key: 'long-intro' });
    } else if (cargo.check && !save.data.flags.checkSeen) {
      save.data.flags.checkSeen = true;
      save.commit();
      app.radio.say(CHECK_INTRO, { urgent: true, key: 'check-intro' });
    }
  });
  s.on('weighed', (e) => buzz(e.ok ? 14 : [30, 40, 30]));
  s.on('thump', (e) => {
    if (e.carried) {
      app.harbor.surge = Math.max(app.harbor.surge, 0.45);
      buzz(35);
    }
  });
  s.on('black', (e) => {
    const key = (e.cargo && e.cargo.episode) || s.level.id;
    const box = BLACK_BOXES[key];
    if (e.cargo && e.cargo.episode) recordEpisode(s, key, e.outcome);
    const out = box && box[e.outcome];
    if (out && out.say) app.radio.say(out.say, { key: 'black-' + e.outcome });
    if (e.outcome === 'sea') {
      // the harbour answers
      const p = e.pos || s.rig.sprPos;
      app.harbor.surge = 3.5;
      app.after(1.4, () => {
        app.deep.bloom(p.x, p.z, 1);
        audio.play('deep_call', { vol: 1 });
        s.ship.bump(rand(-0.03, 0.03), 0.5);
        app.crew.react('wince', 3);
      }, s);
    } else if (e.outcome === 'ship') {
      app.harbor.surge = 0.8;
    }
  });
  s.on('blackDumped', () => {
    app.radio.say([{ who: 'unknown', text: 'Not fast enough, Seven. It is on your quay now. It is still your choice.' }], { urgent: true, key: 'dumped' });
  });
  s.on('event', (e) => {
    if (e.type === 'blackout') runBlackout(s, e);
  });
  s.on('smuggled', (e) => {
    app.radio.say(SMUGGLE_FOUND, { key: 'smug' });
    j.toast({ text: `Customs found ${e.n} mis-declared box${e.n === 1 ? '' : 'es'} on that ship`, kind: 'warn', silent: true });
  });
  s.on('horn', () => {
    if (app.coach) app.coach.onUse('horn', controlScheme());
    app.crew.react('wave', 1.6);
    if (Math.random() < 0.4) audio.play('vox_laugh', { delay: 0.6, vol: 0.5 });
  });
  s.on('placed', (e) => {
    // the first five boxes of a career: a CLANG, a freeze, a flash and a shower of coins
    const rookie = s.rookieLeft > 0 && e.pts > 0;
    if (rookie) {
      s.rookieLeft--;
      save.data.flags.rookie = 5 - s.rookieLeft;
      save.commit();
      audio.play('clang', { vol: 1 });
      app.hitStop = Math.max(app.hitStop, 0.22);
      if (save.data.settings.flashes !== false) j.flash();
      app.cams.shake(0.35);
      if (!s.rookieLeft) s.refreshMods();
    }
    const lockN = earlyLock(s, e);
    // the main shift pays per box, straight into the wallet (early locks: a bigger shower each time)
    if (s.endless && e.pts > 0) {
      e.cargo.mesh.getWorldPosition(_tmp);
      earn(Math.round(e.pts * 0.25 * (s.mods.payMul || 1) * nightPay(s)) + (rookie ? 50 : 0) + (lockN ? 10 * lockN : 0), _tmp.clone(), lockN ? Math.min(6, 2 + lockN * 0.5) : rookie ? 3 : 1);
    }
    app.coach.onPlaced();
    const beat = SHIFT_BEATS[s.level.id];
    if (beat && !s._beatDone && s.delivered >= beat.at && !(save.data.shifts[s.level.id] || {}).stars) {
      s._beatDone = true;
      app.after(1.6, () => app.radio.say(beat.lines), s);
    }
    if (e.grade === 'perfect' || e.grade === 'great') app.crew.react('cheer', e.grade === 'perfect' ? 1.9 : 1.1);
    if (e.grade === 'perfect') {
      app.hitStop = Math.max(app.hitStop, 0.07);
      buzz([12, 40, 24]);
    }
  });
  // the first box of a career: the big moment, a beat of slow motion, the crew cheers
  s.on('firstPerfect', (e) => {
    s._fpBanner = true;
    app.hitStop = Math.max(app.hitStop, 0.34);
    app.cams.punch(0, -0.32, 0);
    app.cams.shake(0.45);
    app.crew.react('cheer', 2.6);
    audio.play('sax_combo', { delay: 0.3, vol: 0.9 });
    buzz([20, 40, 30, 40, 60]);
    app.after(0.5, () => j.banner('PERFECT!', 'First box · dead on the mark', 1500), s);
    if (s.storyOpening) {
      app.after(0.9, () => showManifestStamp(s), s);
      app.after(2.2, () => app.radio.say(OPENING_NOTED, { key: 'noted' }), s);
      s._gustArmed = true;
    }
  });
  // the hot box went in right: a bonus (in the score; the main shift also pays it out)
  s.on('hotBox', (e) => {
    j.burst({ text: 'HOT BOX', pos: e.pos, kind: 'perfect', sub: `+${e.pts}` });
    audio.play('ui_cash', { vol: 0.8, delay: 0.15 });
    if (s.endless) earn(Math.round(e.pts * 0.3), e.pos);
    analytics.trackOnce('first_hot_box', { ship: s.shipIndex + 1 });
  });
  // STEADY: a damped swing (by the player's hand or by itself) — the falls flash green
  s.on('steady', (e) => {
    j.burst({ text: 'STEADY', pos: e.pos, kind: 'good', sub: e.countered ? '' : '' });
    audio.play('ui_star', { vol: 0.5, rate: 1.1 });
    app._steadyFlash = 1;
  });
  // the snap assist set a box down: a heavy clunk and a nudge (the PERFECT burst comes with the award)
  s.on('snapLock', () => {
    audio.play('lock', { rate: 0.68, vol: 1 });
    audio.play('impact_heavy', { vol: 0.55, rate: 0.9 });
    app.cams.punch(0, -0.22, 0);
    app.cams.shake(0.2);
    app.hitStop = Math.max(app.hitStop, 0.1);
    buzz([16, 30, 22]);
    analytics.trackOnce('first_snap_lock', { ship: s.shipIndex + 1, t: Math.round(s.elapsed) });
  });
  // the opening's second box: a gust (telegraphed), and the counter-swing shown
  s.on('gustWarn', () => {
    app.weather.triggerGust(0.9);
    j.toast({ text: 'Gust!', kind: 'warn', key: 'storygust', dur: 1800 });
  });
  s.on('scriptedGust', () => {
    app.coach.counter = { until: s.elapsed + 5 };
    analytics.trackOnce('story_gust', {});
  });
  // countering a swing pays a little, any time
  s.on('countered', (e) => {
    app.coach.counter = null;
    j.burst({ text: 'COUNTERED', pos: e.pos, kind: 'great', sub: `+$${e.pts}` });
    audio.play('great', { vol: 0.8 });
    if (s.endless) earn(e.pts, e.pos);
    buzz([10, 30, 16]);
    analytics.trackOnce('first_counter', {});
  });
  s.on('overboard', () => app.crew.react('wince', 2.6));
  s.on('impact', (e) => {
    if (e.dv > 7) {
      app.crew.react('duck', 1.2);
      app.hitStop = Math.max(app.hitStop, 0.05);
    }
    if (e.dv > 4) buzz(Math.min(60, Math.round(e.dv * 5)));
  });
}

/** Rush Hour is over: the score, the medal, the best run; Again or back to the night. */
async function finishRush(s, res) {
  app.needLater();
  app.mode = 'results';
  sdk.gameplayStop();
  input.clear();
  const d = save.data;
  const R = (d.rush = d.rush || { best: 0, runs: 0, medals: {} });
  R.medals = R.medals || {};
  const prev = R.best || 0;
  const score = Math.max(0, Math.round(res.score));
  const medal = rushMedal(score);
  const newBest = score > prev;
  R.runs = (R.runs || 0) + 1;
  const trace = app._rushTrace && app._rushTrace.s === s ? app._rushTrace.v.slice(0, 60) : null;
  if (trace) trace.push(score);
  if (newBest) {
    R.best = score;
    if (trace) R.trace = trace;
  }
  // the Daily Rush: today's best and the run of days
  let daily = null;
  if (s.dailyRush) {
    daily = recordDailyRush(d, s.dailyRush, score, utcDayKey(new Date(Date.now() - 864e5)));
    if (daily.newBest && trace) d.dailyRush.trace = trace;
  }
  if (medal) R.medals[medal.id] = (R.medals[medal.id] || 0) + 1;
  d.stats.placed += res.stats.placed;
  d.stats.lost += res.stats.lost;
  d.stats.perfects += res.stats.perfect;
  d.stats.bestCombo = Math.max(d.stats.bestCombo || 0, res.bestCombo);
  const fresh = checkAwards(d, res, s.level);
  save.checkpoint();
  document.body.classList.remove('finalrush', 'onfire');
  analytics.track('rush_end', { score, medal: medal ? medal.id : '', best: newBest ? 1 : 0, ships: res.ships, why: res.reason });
  if (daily) analytics.track('daily_challenge_complete', { kind: 'rush', success: 1, score, medal: medal ? medal.id : '', practice: app.dailyRushToday().runs > 1 ? 1 : 0, streak: daily.streak || 0 });
  showHud(false);
  setCab(false, true);
  app.timers.length = 0;
  setPower(true);
  app.juice.banner(res.reason === 'rush' ? 'TIME!' : 'RUSH HOUR OVER', `${fmtNum(score)} points${medal ? ' · ' + medal.name : ''}`, 2000);
  audio.play('horn_ship', { vol: 0.7 });
  if (medal) audio.play(medal.id === 'gold' || medal.id === 'platinum' ? 'sting_win3' : 'sting_win', { delay: 0.4 });
  app.cams.setMode('menu', 2.6);
  await wait(1900);
  if (app.session !== s || app.mode !== 'results') return;
  if (sdk.available) {
    await sdk.midgame(adHooks());
    if (app.session !== s || app.mode !== 'results') return;
  }
  audio.play('ui_open');
  app.radio.clear();
  const next = RUSH.medals.find((m) => score < m.at) || null;
  app.screens.rushResult({ score, medal, best: R.best, prev, newBest, next, ships: res.ships, placed: res.stats.placed, perfect: res.stats.perfect, combo: res.bestCombo, daily });
  if (newBest || medal || (daily && daily.newBest)) sdk.happytime();
  fresh.forEach((a, i) =>
    setTimeout(() => {
      if (app.mode !== 'results') return;
      app.juice.toast({ text: `Commendation earned — ${a.name}`, kind: 'good', dur: 4200, silent: true });
      audio.play('sting_levelup', { vol: 0.8 });
    }, 1800 + i * 1500)
  );
}

async function onFinish(s, res) {
  if (app.session !== s) return;
  if (s.rushHour) return finishRush(s, res);
  if (!res.success) analytics.track('shift_fail', { reason: res.reason === 'time' ? 'out_of_time' : 'under_quota', mode: app.level && app.level.daily ? 'daily' : 'shift', shift: (app.level && app.level.n) || 0, delivered: res.delivered, quota: res.quota });
  app.needLater();
  app.mode = 'results';
  sdk.gameplayStop();
  input.clear();
  if (app.tutorial) {
    app.tutorial.dispose();
    app.tutorial = null;
  }
  const level = app.level;
  const endless = !!level.endless;
  const d = save.data;
  let payout = 0;
  let week = null;
  let newBest = false;
  let newStars = 0;
  let fund = 0;
  let practice = false;
  if (endless) {
    payout = 0; // (the main shift pays as it goes)
    d.endless.runs++;
    if (res.score > d.endless.best) {
      d.endless.best = res.score;
      newBest = true;
    }
    d.endless.bestShips = Math.max(d.endless.bestShips || 0, res.ships);
    // this week's port record (Monday to Sunday); the platform leaderboard too, if it has one
    const wk = weekKey();
    if (!d.week || d.week.key !== wk) d.week = { key: wk, best: 0, ships: 0 };
    const fresh = res.score > d.week.best;
    if (fresh) d.week.best = res.score;
    d.week.ships = Math.max(d.week.ships || 0, res.ships);
    sdk.submitScore(res.score);
    week = { label: sdk.hasLeaderboard ? 'Weekly tournament · your best' : 'This week’s port record', best: d.week.best, fresh: fresh && res.score > 0 };
  } else if (level.daily) {
    // the daily challenge: the day's first attempt is the scored one; after that it is practice
    const rd = recordDaily(d.daily, level.date, res);
    practice = rd.practice;
    if (!practice) {
      newBest = rd.newBest;
      newStars = rd.newStars;
      payout = res.success ? Math.round(res.score * 0.3) + newStars * 60 : Math.round(res.score * 0.1);
      // the port fund: only the daily ship pays it, capped per day
      fund = awardFund(d, res, level.date);
      if (fund) analytics.track('fund_earned', { n: fund, total: d.fund.n });
    }
    analytics.track('daily_result', { practice: practice ? 1 : 0, success: res.success ? 1 : 0, score: res.score, streak: d.daily.streak || 0 });
    analytics.track('daily_challenge_complete', { kind: 'ship', success: res.success ? 1 : 0, score: res.score, stars: res.stars || 0, practice: practice ? 1 : 0, streak: d.daily.streak || 0 });
  } else if (res.success) {
    const r = save.recordShift(level.id, res.stars, res.score);
    newStars = r.gainedStars;
    newBest = r.newBest;
    payout = Math.round(res.score * 0.3) + newStars * 80;
  } else {
    payout = Math.round(res.score * 0.1);
  }
  // the unlisted box: remember what became of it, and pay whoever keeps leaving envelopes
  let hush = 0;
  let ending = null;
  d.story = d.story || { boxes: {}, opened: {}, ending: null };
  if (!endless && res.success && res.black) {
    d.story.boxes[level.id] = res.black;
    if (res.black === 'ship') hush = 300 + (BLACK_BOXES[level.id] ? BLACK_BOXES[level.id].n * 40 : 0);
    payout += hush;
    if (level.id === 's12') {
      ending = epilogue(d.story);
      if (ending) d.story.ending = ending.id;
    }
  }
  // the foreman's side job: paid the first time it is pulled off
  let order = null;
  if (!endless && res.success && level.order) {
    let done = false;
    try {
      done = !!level.order.test(res);
    } catch (e) {}
    const rec = level.daily ? null : d.shifts[level.id];
    const first = done && (level.daily ? d.daily.order !== level.date : rec && !rec.order);
    if (first) {
      if (level.daily) d.daily.order = level.date;
      else rec.order = true;
      payout += level.order.cash;
    }
    order = { text: level.order.text, done, cash: first ? level.order.cash : 0 };
  }
  d.stats.busted = (d.stats.busted || 0) + (res.stats.busted || 0);
  d.stats.smuggled = (d.stats.smuggled || 0) + (res.stats.smuggled || 0);
  d.stats.long = (d.stats.long || 0) + (res.stats.long || 0);
  d.money += payout;
  d.stats.placed += res.stats.placed;
  d.stats.lost += res.stats.lost;
  d.stats.perfects += res.stats.perfect;
  d.stats.earned += payout;
  d.stats.bestCombo = Math.max(d.stats.bestCombo || 0, res.bestCombo);
  const fresh = checkAwards(d, res, level);
  save.checkpoint();
  const idx = SHIFTS.indexOf(level);
  const meta = { level, payout, newStars, newBest, endless, hush, ending, order, week, fund, practice, nextLevel: !endless && res.success && idx >= 0 && idx < SHIFTS.length - 1 ? SHIFTS[idx + 1] : null };
  app.lastResult = { res, meta };
  showHud(false);
  setCab(false, true);
  app.timers.length = 0;
  setPower(true);
  if (endless) {
    app.juice.banner('CLOCKED OUT', `${res.ships} ship${res.ships === 1 ? '' : 's'} · ${fmtNum(res.score)} points`, 2200);
    audio.play('horn_ship', { vol: 0.6 });
  } else if (res.success) {
    app.juice.banner(res.stars >= 3 ? 'FLAWLESS SHIFT' : 'SHIFT COMPLETE', s.ship.name + ' is ready to sail', 2200);
    audio.play('horn_ship', { vol: 0.7 });
    audio.play(res.stars >= 3 ? 'sting_win3' : 'sting_win', { delay: 0.5 });
  } else {
    app.juice.banner(endless ? 'OVERTIME OVER' : 'SO CLOSE', 'Your pay is kept · try again', 2200);
    audio.play('horn_ship', { vol: 0.5 });
  }
  app.cams.setMode('menu', 2.6);
  await wait(res.success ? 2100 : 1900);
  if (app.session !== s || app.mode !== 'results') return;
  // the last ship of the night sails into the sunrise
  if (res.success && level.id === 's12') {
    setDawn(true);
    app.radio.clear();
    app.juice.clearToasts();
    audio.music.setPlaylist(['menu']);
    app.juice.letterbox(true, '');
    app.juice.caption('05:58', 'First light over Pier Seven');
    await wait(4200);
    if (app.session !== s || app.mode !== 'results') return;
    app.juice.caption('MV LOW TIDE', 'Outbound · all boxes accounted for');
    await wait(3600);
    app.juice.letterbox(false);
    await wait(500);
    if (app.session !== s || app.mode !== 'results') return;
  }
  // run end: the platform may show an ad before the slip, unless the slip offers the rewarded second chance
  if (!res.canContinue && sdk.available) {
    await sdk.midgame(adHooks());
    if (app.session !== s || app.mode !== 'results') return;
  }
  audio.play('ui_open');
  app.radio.clear();
  app.screens.results(res, meta);
  if (endless && newBest) sdk.happytime();
  // commendations arrive after the report has had its moment
  fresh.forEach((a, i) =>
    setTimeout(() => {
      if (app.mode !== 'results') return;
      app.juice.toast({ text: `Commendation earned — ${a.name}`, kind: 'good', dur: 4200, silent: true });
      audio.play('sting_levelup', { vol: 0.8 });
    }, 4200 + i * 1500)
  );
}

// ====================================================================== boot

function setLoad(p, text) {
  $('loadfill').style.width = Math.round(clamp(p, 0, 1) * 100) + '%';
  if (text) $('loadtext').textContent = text;
}

function fail(msg) {
  $('loadtext').textContent = msg;
  $('loadfill').style.background = '#b3382d';
  $('loadfill').style.width = '100%';
}

/** Compile the scene's programs for the target the frame really draws into (the post chain's
 *  linear buffer, or the screen without post), without blocking where the browser can help. */
/** Start compiling (and linking, where the driver can do it in parallel) the scene's shaders now. */
function prelinkShaders(scene, camera) {
  const r = gfx.renderer;
  try {
    for (const o of scene.children) if (o.isLight && o.userData && o.userData.wantShadow) o.castShadow = gfx.shadows;
    const parallel = r.compileAsync && r.extensions && r.extensions.has('KHR_parallel_shader_compile');
    if (parallel) app._prelink = r.compileAsync(scene, camera).catch(() => {});
  } catch (e) {}
}

async function warmShaders() {
  const r = gfx.renderer;
  const prev = r.getRenderTarget();
  try {
    r.setRenderTarget(gfx.composer && gfx.usePost ? gfx.composer.renderTarget1 : null);
    const parallel = r.compileAsync && r.extensions && r.extensions.has('KHR_parallel_shader_compile');
    const p = parallel ? r.compileAsync(app.ctx.scene, app.camera) : (r.compile(app.ctx.scene, app.camera), null);
    r.setRenderTarget(prev);
    if (p) await Promise.race([p, wait(6000)]);
    // finish every link now, behind the loading bar (a driver may only compile at first use, which
    // would stall a frame in play), then draw one frame off-screen so the first real one is cheap
    for (const prog of r.info.programs || []) {
      try {
        prog.getUniforms();
      } catch (e) {}
    }
    // draw once from where the opening shot starts (some drivers finish a shader only at its first
    // real draw): the first frame on screen is then not the one that pays for it
    const s = app.session;
    const cams = app.cams;
    if (s && cams.introOn) {
      const ctx = { rig: s.rig, groundY: s.groundY };
      cams.introHold = true;
      cams.update(10, ctx); // (a long step: the chase focus settles, the held move stays at its start)
    }
    gfx.render(0, 0);
  } catch (e) {
    r.setRenderTarget(prev);
  }
}

/** Desktop, first launch: what the keys do, over the running game (never in the way, never blocking). */
/** The first time a gamepad drives the crane: every button, once, on one card (it goes by itself). */
function showPadIntro() {
  if (save.data.flags.padIntro) return;
  // (the keyboard's card gives way to the gamepad's: it is the gamepad in hand now)
  const kc = $('keysintro');
  if (kc && kc.classList.contains('gamepad')) return;
  if (kc) kc.remove();
  save.data.flags.padIntro = true;
  save.commit();
  const G = (...b) => b.map((x) => `<span class="gpad${x.length > 1 ? ' wide' : ''}">${x}</span>`).join('');
  const el = h(
    'div#keysintro.gamepad',
    h('div.krow', { html: `${G('L')}<i>or</i>${G('D-pad')}<b>MOVE</b>` }),
    h('div.krow', { html: `${G('RT')}<b>HOIST</b>${G('LT')}<b>LOWER</b>` }),
    h('div.krow', { html: `${G('A')}<b>GRAB · DROP</b>${G('Y')}<b>VIEW</b>${G('B')}<b>HORN</b>` }),
    h('button.kclose', { 'aria-label': 'Close', onclick: () => close(), html: icon('x') })
  );
  const close = () => {
    if (!el.parentNode) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  };
  $('ui').appendChild(el);
  setTimeout(close, 12000);
}

function showKeysIntro() {
  if ($('keysintro') || app.touchMode) return;
  save.data.flags.keysIntro = true;
  save.commit();
  const K = (...k) => k.map((x) => `<span class="kbd">${x}</span>`).join('');
  const el = h(
    'div#keysintro',
    h('div.krow.move', { html: `<span class="keys">${K('↑')}<span class="pair">${K('←', '↓', '→')}</span></span><i>or</i><span class="keys">${K('W')}<span class="pair">${K('A', 'S', 'D')}</span></span><b>MOVE</b>` }),
    h('div.krow', { html: `${K('E')}<b>HOIST</b>${K('Q')}<b>LOWER</b>` }),
    h('div.krow', { html: `${K('SPACE')}<b>GRAB · DROP</b>${K('C')}<b>VIEW</b>${K('H')}<b>HORN</b>` }),
    h('button.kclose', { 'aria-label': 'Close', onclick: () => close(), html: icon('x') })
  );
  const close = () => {
    if (!el.parentNode) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  };
  $('ui').appendChild(el);
  // it goes by itself once the keys have been used (moved and dropped), or after a while
  const moved0 = performance.now();
  const watch = setInterval(() => {
    const s = app.session;
    const used = app._movedKeys && s && s.stats.placed > 0;
    if (!el.parentNode || used || performance.now() - moved0 > 16000) {
      clearInterval(watch);
      close();
    }
  }, 300);
}

/** The GPU did not come back: save everything, then reload the page on a tap. */
function showReloadCard() {
  if ($('lostcard')) return;
  save.data.lastSeen = Date.now();
  save.flush();
  const reload = () => {
    save.flush();
    location.reload();
  };
  const card = h(
    'div.screen.dim#lostcard',
    { style: { zIndex: 60 }, onclick: reload },
    h('div.card', h('div.card-head', h('h2', 'Graphics paused')), h('div.card-body', h('button.btn.primary.big', { onclick: reload, html: icon('retry') + '<span class="grow">Tap to reload the shift</span>' })))
  );
  $('ui').appendChild(card);
}

/** Boot timeline marks (read them in the browser's performance panel). */
function mark(name) {
  try {
    performance.mark(name);
  } catch (e) {}
}

async function boot() {
  mark('nsc-boot');
  save.load();
  const mobile = isMobile();
  document.body.classList.toggle('touch', app.touchMode);
  document.body.classList.toggle('ios', isIOS());
  const orient = () => {
    document.body.classList.toggle('landscape', window.innerWidth >= window.innerHeight);
    document.body.classList.toggle('portrait', window.innerWidth < window.innerHeight);
  };
  orient();
  window.addEventListener('resize', orient);
  setLoad(0.04, 'Clocking in…');

  sdk.loadingStart(); // (remembered and sent the moment the SDK is ready)
  const sdkReady = sdk.init().then(() => {
    const apply = (st) => audio.setMuted(!!(st && st.muteAudio), 'platform');
    apply(sdk.settings());
    sdk.onSettings(apply);
  });

  if (!gfx.init($('game'), { quality: save.data.settings.quality })) {
    fail('This device could not start WebGL. Try another browser.');
    return;
  }
  // (a modest machine resumes from the preset it had earned last time)
  gfx._startQ = save.data.settings.autoQ;
  audio.init(SOUNDS);
  audio.onTrack = (t) => {
    app.nowPlaying = t;
    if (app.screens) app.screens._setTrack(t);
  };
  app.applySettings();

  // physics (the wasm download) and the fonts load side by side
  const physics = initPhysics();
  physics.catch(() => {});
  // fonts feed the canvas-drawn textures, so wait for them (briefly)
  const fonts = ['400 32px "Saira Stencil One"', '700 32px "Barlow Condensed"', '400 32px "Bungee"'];
  await Promise.race([Promise.all(fonts.map((f) => (document.fonts && document.fonts.load ? document.fonts.load(f) : null))).catch(() => {}), wait(1200)]);
  setLoad(0.12, 'Warming up the winches…');

  mark('nsc-fonts');
  try {
    await physics;
    mark('nsc-physics');
  } catch (e) {
    fail('Could not start the physics engine (WebAssembly is unavailable).');
    if (typeof __DEV__ !== 'undefined' && __DEV__) console.error('physics init', e && (e.stack || e.message || e));
    return;
  }
  setLoad(0.35, 'Building the pier…');

  // ---- world
  initMaterials({ mobile });
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(PAL.fog, 0.0105);
  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.5, 1400);
  camera.position.set(-10, 20, 50);
  app.scene = scene;
  app.camera = camera;
  camera.layers.enable(1); // haze fakes (see FX_LAYER): seen by the player, left out of the sea's mirror image
  gfx.setup(scene, camera);
  app._quality = save.data.settings.quality;
  gfx.applyQuality(save.data.settings.quality, save.data.settings.autoLevel || 0);
  gfx.onAdapt = (lvl) => {
    save.data.settings.autoLevel = lvl;
    save.commit();
    document.body.classList.toggle('post', gfx.usePost);
    syncSilhouette();
    syncEffects();
    analytics.trackOnce('perf_level_' + lvl, { level: lvl, mobile: gfx.mobile ? 1 : 0, fps: Math.round(gfx.fps || 0) });
  };
  // a quality step that recompiles shaders waits for a break (between ships, or a menu)
  gfx.quietMoment = () => app.mode !== 'play' || !!(app.session && app.session.phase === 'swap');
  gfx.onClimb = (q) => {
    save.data.settings.autoQ = q;
    save.commit();
    document.body.classList.toggle('post', gfx.usePost);
    syncSilhouette();
    syncEffects();
  };
  syncSilhouette();
  document.body.classList.toggle('post', gfx.usePost);

  app.harbor = new Harbor(scene, { mobile, aniso: Math.min(8, gfx.maxAniso) });
  syncSilhouette();
  await wait(0);
  app.water = new Water(scene, { mobile });
  app.weather = new Weather(scene, { count: gfx.rainCount, mobile });
  app.fx = new Fx(scene, { budget: gfx.particleBudget, mobile });
  syncEffects();
  app.crane = new CraneView(scene, { paint: save.data.paint, mobile });
  app.applyPaint(); // (lamp and cab plate unlocks)
  app.crew = new Crew(scene);
  app.cams = new CameraRig(camera);
  app.cams.shakeEnabled = save.data.settings.shake !== false;
  app.tweens = new Tweens();
  app.juice = new Juice(camera);
  app.juice.lite = gfx.lowEnd; // (fewer DOM coins on modest machines)
  app.touch = new TouchControls();
  app.radio = new Radio();
  app.deep = new DeepLight(scene);
  app.tug = new Tug(scene);
  // seabirds: they circle, cross the harbour, and land on the lamp heads and bollards near the crane
  app.birds = new Seabirds(scene, mobile ? 4 : 6);
  app.birds.setPerches([
    ...app.harbor.mainLamps.map((l) => ({ pos: l.pos.clone().add(new THREE.Vector3(0, 0.55, 0)), yaw: Math.PI / 2 })),
    ...app.harbor.bollards.filter((b) => Math.abs(b.z) < 40).map((b) => ({ pos: b.clone().add(new THREE.Vector3(0, 0.3, 0)), yaw: -Math.PI / 2 })),
  ]);
  app.wet = new WetShine(scene, { y: DIM.QUAY_Y, bounds: { minX: -90, maxX: -0.3, halfZ: 160 }, count: mobile ? 12 : 22 });
  app.hud = new Hud({ onPause: () => app.pause(), onCamera: toggleCamera, onUpgrade: () => app.openWorkshopInPlay(), onMute: () => app.toggleMute(), isMuted: () => !!save.data.settings.muted, onDrop: (ev) => {
    app.lastInput = performance.now();
    // a mouse on the big button is a mouse player: steer like a finger from here on
    if (ev && ev.pointerType !== 'touch' && !app.touchMode && ev.detail > 0) app.setMouseMode(true);
    input.fire('lock', ev && ev.pointerType === 'mouse' ? 'mouse' : 'touch');
  }, touch: app.touchMode });
  app.coach = new Coach(
    save,
    () => controlScheme(),
    (v) => app.juice.project(v),
    () => (manualTouch() ? app.touch.lockRect() : app.hud.dropRect()),
    (name) => (manualTouch() ? app.touch.rect(name) : null)
  );
  app.screens = new Screens(app);
  app.ctx = { scene, harbor: app.harbor, water: app.water, weather: app.weather, fx: app.fx, crane: app.crane, cams: app.cams, save, mobile };

  // a lost GPU context: pause, and if the browser does not give it back quickly, offer a clean reload
  gfx.onContextLost = () => {
    if (app.mode === 'play') app.pause();
    clearTimeout(app._lostTimer);
    app._lostTimer = setTimeout(() => {
      if (gfx.contextLost) showReloadCard();
    }, 3000);
  };
  gfx.onContextRestored = () => {
    clearTimeout(app._lostTimer);
    const card = $('lostcard');
    if (card) card.remove();
  };
  app.weather.onThunder = (delay) => audio.play('thunder', { delay, vol: 1 });
  app.weather.onGustWarn = () => {
    if (app.mode === 'play') {
      app.juice.toast({ text: 'Gust incoming!', kind: 'warn', key: 'gust' + Math.floor(app.time / 4), dur: 2000, silent: true });
      audio.play('ui_warn', { vol: 0.5 });
    }
  };
  app.weather.onGust = () => audio.play('gust', { vol: 0.9 });

  setLoad(0.8, 'Fuelling the trucks…');
  mark('nsc-world');
  // pre-link: the static world's shaders compile on the driver's own threads while the platform SDK
  // answers and the session is built (the warm-up before the first frame then only adds ship and cargo)
  prelinkShaders(scene, camera);
  bindGlobalInput();
  // the mute button over every menu (the HUD has its own beside pause)
  const mb = h('button.btn.icon.ghost#mutebtn', { title: 'Sound (M)', html: icon(save.data.settings.muted ? 'mute' : 'speaker'), onclick: () => app.toggleMute() });
  $('ui').appendChild(mb);
  if (save.data.settings.muted) audio.setMuted(true, 'user');
  // the platform gets a moment to answer; sounds stream in after the first frame
  await Promise.race([sdkReady.catch(() => {}), wait(1500)]);
  // the platform knows the device better than a user-agent guess does
  const device = sdk.deviceType;
  if (device) {
    app.setTouchMode(device !== 'desktop', true);
    app.deviceLocked = true;
  }
  // a signed-in CrazyGames player's name goes on the cab's name plate (guests get the default)
  sdk.getUser().then((u) => setOperator(u && u.username));
  // signed-in CrazyGames players carry their progress between devices
  if (save.attachCloud(sdk.data)) {
    app.applySettings();
    app.applyPaint();
  }
  setLoad(1, 'Ready');
  sdk.loadingStop();
  updatePort(false);
  career(save.data); // (an older save starts its full-ship count from the ships it has worked)
  const idle = pendingIdle(idleEarnings());
  save.data.lastSeen = Date.now();
  save.commit();
  startAmbience();
  requestAnimationFrame(frame);
  const first = !save.data.flags.played && !(save.data.stats.placed > 0);
  app.newcomer = first;
  const login = dailyLogin(first);
  const today = todayKey();
  if (!save.data.install) save.data.install = today;
  const returnDay = daysBetween(save.data.install, today);
  // nobody waits behind a menu: new and returning players alike start at the controls
  app.mode = 'menu';
  app.lastInput = performance.now();
  // nothing simulates behind the loading bar: the frame loop waits until the first real frame
  app.warming = true;
  await app.startEndless(first, true);
  // touch: Manual (stick + buttons) from the first frame, no choice screen; One-finger is in the pause menu
  if (app.touchMode && !save.data.settings.controls) {
    save.data.settings.controls = 'manual';
    save.commit();
    analytics.track('controls_default', { mode: 'manual' });
  }
  syncControls();
  mark('nsc-session');
  // every shader the first frame needs (the night's ship and cargo included), compiled in parallel
  // while the loading bar is still up, so the first frame does not stall on them one by one
  // shadow casters match the preset BEFORE anything compiles (a later flip recompiles every lit material)
  app.ctx.scene.traverse((o) => {
    if (o.isLight && o.userData.wantShadow) o.castShadow = gfx.shadows;
  });
  app.warming = true;
  // the opening shot is set up first, so the warm-up draws exactly what the first seconds show
  startOpening(first ? 3.0 : 2.4, true, first ? 3.0 : 0);
  await warmShaders();
  app.warming = false;
  mark('nsc-shaders');
  await wait(120);
  $('loading').classList.add('out');
  setTimeout(() => $('loading').remove(), 800);
  // progressive loading: the first box's sounds right after the first frame, then what this ship
  // needs, then the general set; music only once the first-box sounds are in. Anything for later
  // mechanics streams while the ship before it is being worked (see 'prebuilt').
  // Music (the biggest files) waits for a new player's first ship; a returning one hears it at once.
  setTimeout(() => {
    const core = audio.need(SOUND_GROUPS.core, { front: true });
    audio.need(soundsForLevel(app.level));
    setTimeout(() => audio.need(SOUND_GROUPS.play), 1500);
    if (!first) core.then(() => audio._openMusic());
    setTimeout(() => app.needLater(), first ? 75000 : 20000);
  }, 300);
  // first gameplay frame on screen: the number the conversion target is about
  requestAnimationFrame(() => {
    window.__nscFirstFrame = performance.now();
    try {
      performance.mark('nsc-first-frame');
    } catch (e) {}
    // (ship1: has this player ever finished a ship — the D1 split that matters most)
    const ship1 = save.data.flags.played ? 1 : 0;
    analytics.trackOnce('game_loaded', { ms: Math.round(window.__nscFirstFrame), first: first ? 1 : 0, day: returnDay, ship1 });
    if (!first && returnDay > 0) analytics.trackOnce('return_day_' + returnDay, { day: returnDay, ship1 });
    analytics.startByteBrew(GAME_VERSION);
  });
  if (!app.touchMode && !save.data.flags.keysIntro) setTimeout(showKeysIntro, 600);
  // (a reward a reload interrupted is still waiting: it shows again until it is claimed)
  const reward = !first ? pendingReward(save.data) : null;
  if (!first && (idle || login || reward)) setTimeout(() => showWelcomeStrip(idle, login, reward), 1500);
  else setTimeout(() => showBootStrip(), first ? 400 : 900);
  // outside analytics on the page (beyond the platform SDK): new players get a small, non-blocking note
  if (first && analytics.external()) setTimeout(showPrivacyNote, 2500);
}

/** Particle and rain budgets follow the automatic quality (shadows and resolution are gfx's own). */
function syncEffects() {
  if (app.fx) app.fx.budget = gfx.particleBudget;
  if (app.weather && app.weather.setDensity) app.weather.setDensity(gfx.rainDensity);
}

/** Optional frame-rate counter (Settings, or ?fps in the address): fps · preset · auto level · resolution. */
function showFpsMeter(on) {
  let el = $('fpsmeter');
  if (!on) {
    if (el) el.remove();
    clearInterval(app._fpsTimer);
    app._fpsTimer = 0;
    return;
  }
  if (!el) {
    el = h('div#fpsmeter');
    document.body.appendChild(el);
  }
  if (app._fpsTimer) return;
  const upd = () => {
    const st = gfx.stats();
    el.textContent = `${st.fps} FPS · ${String(st.quality).toUpperCase()}${gfx.auto ? ' L' + st.level : ''} · ${st.pixelRatio}x${st.shadows ? '' : ' · no shadows'}`;
    el.classList.toggle('slow', st.fps < 40);
  };
  upd();
  app._fpsTimer = setInterval(upd, 250);
}

const SWAY_RED = new THREE.Color(0xff4a36);
const SWAY_AMBER = new THREE.Color(0xffb347);
const SWAY_GREEN = new THREE.Color(0x5fe07a);
const _swayC = new THREE.Color();
/**
 * Sway feedback: while a carried load swings, the falls go red (a big swing) through amber to green
 * (nearly steady); countering it ticks, higher as it calms; STEADY flashes them green.
 */
function updateSway(s, raw) {
  if (!app.crane || !app.crane.setRopeTint) return;
  let k = 0;
  if (s && !s.attract && app.mode === 'play' && s.rig.carry) {
    const off = Math.hypot(s.rig.sprPos.x - s.rig.x, s.rig.sprPos.z - s.rig.z);
    const w = s._cw;
    if (w || off > 0.55) {
      const t = clamp((off - 0.3) / 0.9, 0, 1);
      if (t > 0.5) _swayC.copy(SWAY_AMBER).lerp(SWAY_RED, (t - 0.5) * 2);
      else _swayC.copy(SWAY_GREEN).lerp(SWAY_AMBER, t * 2);
      k = 0.95;
      // countering: a tick every few tenths of a second, rising as the swing dies
      if (w && w.steering) {
        app._swayTick = (app._swayTick || 0) - raw;
        if (app._swayTick <= 0) {
          app._swayTick = 0.24;
          audio.play('ui_tick', { vol: 0.35, rate: 0.8 + (1 - t) * 0.9 });
        }
      }
    }
  }
  if (app._steadyFlash > 0) {
    app._steadyFlash = Math.max(0, app._steadyFlash - raw * 1.2);
    _swayC.copy(SWAY_GREEN);
    k = Math.max(k, app._steadyFlash);
  }
  app._ropeK = damp(app._ropeK || 0, k, 8, raw);
  app.crane.setRopeTint(_swayC, app._ropeK);
}

/** Fresh page load: a close-up of the hook pulling back into play, the quay lights coming on. */
function startOpening(dur, lights, hold = 0) {
  app.cams.intro(dur, hold);
  if (!lights || !app.crane.workLight) return;
  app.harbor.powerNow = 0.04;
  app.opening = { t: 0, lit: false, base: app.crane.workLight.intensity };
  app.crane.workLight.intensity = 0;
  gfx.renderer.toneMappingExposure = gfx.exposure * 0.5;
}

function updateOpening(raw) {
  const o = app.opening;
  if (!o) return;
  o.t += raw;
  gfx.renderer.toneMappingExposure = gfx.exposure * (0.5 + 0.5 * ease.outCubic(clamp(o.t / 1.3, 0, 1)));
  if (!o.lit && o.t > 0.3) {
    // the crane's floodlight: one hard clunk and it is on
    o.lit = true;
    app.crane.workLight.intensity = o.base;
    audio.play('lock', { rate: 0.55, vol: 0.55 });
  }
  if (o.t > 1.4) {
    gfx.renderer.toneMappingExposure = gfx.exposure;
    app.opening = null;
  }
}

/** Whole calendar days from one 'YYYY-MM-DD' to another. */
function daysBetween(a, b) {
  const p = (k) => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.max(0, Math.round((p(b) - p(a)) / 864e5));
}

// ====================================================================== returning players

/**
 * A new calendar day's first visit: the streak goes on (or starts over after a missed day) and the
 * day's reward waits to be claimed (returns.js). A brand-new player's first day pays nothing extra:
 * the reward card starts on day 2.
 */
function dailyLogin(first) {
  const v = loginVisit(save.data, first, todayKey());
  save.flush();
  return v ? { day: v.streak, reward: v } : null;
}

/** "Come back tomorrow": what day N+1 of the streak pays. */
function tomorrowText() {
  const t = tomorrowReward(save.data);
  return `Day ${t.day} reward ${t.big ? 'BIG: +$' + fmtNum(t.cash) + ' + free upgrade' : '+$' + fmtNum(t.cash)}`;
}

/** The streak + daily goal chip in the HUD (from the second ship of a brand-new player on). */
function refreshDailyChip() {
  const s = app.session;
  if (!app.hud || !app.hud.setDaily) return;
  if (!s || s.attract || app.mode === 'menu' || (!save.data.flags.played && s.endless)) return app.hud.setDaily(null);
  const g = dailyGoal(save.data, todayKey());
  app.hud.setDaily({ streak: (save.data.login && save.data.login.streak) || 1, text: g.goal.text, v: g.v, n: g.goal.n, done: g.done });
}

/** Count towards today's goal; when it is met, pay it out with a little fanfare. */
function dailyGoalAdd(s, stat, amount = 1) {
  if (!s || s.attract) return;
  const g = bumpDailyGoal(save.data, stat, amount, todayKey());
  if (g) {
    save.checkpoint();
    app.after(0.8, () => {
      app.juice.banner('DAILY GOAL', `${g.text} · +$${fmtNum(g.reward)}`, 2400);
      audio.play('sting_levelup', { vol: 0.8 });
      sdk.happytime();
      earn(g.reward, null, 2);
    }, s);
    analytics.track('daily_goal_complete', { id: g.id, reward: g.reward, streak: (save.data.login && save.data.login.streak) || 0 });
  }
  refreshDailyChip();
}

/** Berth B (from the crane shop): every ship there carries one more box, and pays 25% more. */
/**
 * New wrinkles get one short line the first time a player meets them (never a tutorial), and every
 * first appearance in a run is logged (app.novel) for the playtest's timeline.
 */
function introduce(s, def, n) {
  const fresh = newOn(def, save.data.seen);
  for (const f of def.features || []) noteNovel(s, f);
  // (two lines at most per ship; the rest stay "new" for the next ship they turn up on)
  const show = fresh.slice(0, 2);
  show.forEach((f, i) => app.after(0.6 + i * 2.2, () => app.juice.toast({ text: 'NEW · ' + NOVELTIES[f], kind: 'new', key: 'new' + f, dur: 4600 }), s));
  for (const f of show) save.data.seen[f] = true;
  if (show.length) save.commit();
}
function noteNovel(s, id) {
  const L = (app.novel = app.novel || []);
  if (!s || L.some((x) => x.id === id)) return;
  L.push({ id, ship: s.shipIndex + 1, t: Math.round(s.elapsed), wall: Math.round(performance.now() / 1000) });
}

/** What the shift report promised ("next night: a fog bank and a VIP ship") rides on that night's 2nd and 3rd ships. */
function promised(def) {
  const P = save.data.promise;
  const s = app.session;
  if (!def || !P || !P.ids || !P.ids.length || !s || !s.endless) return def;
  // (this ship's place in the night: she is built while the one before her is still being worked)
  const k = nightShips(s) + (s.phase === 'play' ? 2 : 1);
  if (k < 2 || k > 4) return def;
  if (addFeature(def, P.ids[0])) {
    P.ids.shift();
    save.commit();
  }
  return def;
}

/** Ship liveries open up as the port's reputation grows (lifetime ships worked); a VIP ship wears gold. */
function livery(def) {
  if (!def || !def.ship) return def;
  def = themed(promised(def));
  const ships = save.data.stats.ships || 0;
  const L = liveryFor(ships, def.n || 0, def.vip, save.data.unlocks || {});
  if (L != null) def.ship = { ...def.ship, style: L };
  // a livery unlocked since the last ship: her first call, said once
  const got = LIVERIES.filter((x) => ships >= x.at);
  const last = save.data.flags.livery || 0;
  if (got.length > last && !def.vip) {
    save.data.flags.livery = got.length;
    save.commit();
    const nw = got[got.length - 1];
    def.ship = { ...def.ship, style: nw.style };
    app.after(1.2, () => app.juice.toast({ text: `NEW SHIPS · ${nw.name} now calls at Pier Seven`, kind: 'good', key: 'livery' + nw.style, dur: 4600 }), app.session);
    noteNovel(app.session, 'livery');
  }
  return def;
}

function berthShip(def, s) {
  if (!s.mods.berthB || !def || !def.manifest || !def.manifest.length) return def;
  const std = def.manifest.find((m) => m.type === 'std' && !m.black) || def.manifest[0];
  return { ...def, manifest: [...def.manifest, { zone: std.zone, type: 'std' }], berthB: true };
}

/** Night crew + login bonus, shown over the running game (it never pauses or blocks). */
function showWelcomeStrip(idle, login, reward) {
  const root = $('strip');
  root.innerHTML = '';
  const total = idle ? idle.cash : 0;
  const claimDaily = (rect) => {
    const r = claimReward(save.data, UPGRADES, { pay: false });
    if (!r) return;
    earn(r.cash, { screen: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 3 }, r.day === 7 ? 4 : 2);
    if (r.upgrade) {
      save.checkpoint();
      app.upgradesChanged({ id: r.upgrade.id, level: r.upgrade.level, cost: 0, free: 1 });
      app.juice.toast({ text: `DAY 7 · free ${r.upgrade.name} upgrade`, kind: 'good', key: 'streak7', dur: 4200 });
    }
    audio.play('sting_levelup', { vol: 0.7 });
    analytics.track('daily_reward_claim', { streak_day: r.day, streak: r.streak, cash: r.cash, upgrade: r.upgrade ? r.upgrade.id : '' });
  };
  let done = false;
  const collect = async (double) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (double && sdk.adsEnabled) {
      const r = await sdk.rewarded(adHooks());
      if (!r.rewarded) double = false;
    }
    const k = double ? 2 : 1;
    const rect = card.getBoundingClientRect();
    if (reward) claimDaily(rect);
    if (idle) save.data.stats.crew = (save.data.stats.crew || 0) + idle.boxes;
    save.data.idlePend = null;
    if (total) earn(total * k, { screen: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    if (login) analytics.track('return_visit', { day: login.day });
    if (idle) {
      analytics.track('idle_collect', { boxes: idle.boxes, amount: idle.cash * k });
      analytics.track('offline_earnings_claim', { amount: idle.cash * k, hrs: Math.round(idle.hrs * 10) / 10, doubled: double ? 1 : 0 });
    }
    // (away cash is paid the moment it is collected; the save stamps it so a reload cannot pay twice)
    save.checkpoint();
    card.classList.add('out');
    setTimeout(() => (root.innerHTML = ''), 320);
  };
  const rows = [];
  if (reward) {
    const pips = Array.from({ length: 7 }, (_, i) => `<i class="${i + 1 < reward.day ? 'got' : i + 1 === reward.day ? 'now' : ''}${i === 6 ? ' big' : ''}">${i + 1}</i>`).join('');
    rows.push(h('div.row.streakrow', { html: icon('flame') + `<span class="w">DAY ${reward.day}</span><span class="pips">${pips}</span><span class="amt">+$${fmtNum(reward.cash)}${reward.big ? ' +UP' : ''}</span>` }));
  }
  if (idle) rows.push(h('div.row', { html: icon('truck') + `<span class="w">WHILE YOU WERE AWAY</span>${bar(idle.hrs / 8)}<span class="amt">+$${fmtNum(idle.cash)}</span>` }));
  {
    const g = dailyGoal(save.data, todayKey());
    rows.push(h('div.row.dgoalrow', { html: icon('trophy') + `<span class="w">TODAY</span><span class="gt">${g.goal.text} · ${g.done ? 'done' : g.v + '/' + g.goal.n}</span><span class="amt">+$${fmtNum(g.goal.reward)}</span>` }));
  }
  // the weekly series: where it stands, and today's task
  rows.push(weeklyRow());
  const acts = h('div.acts');
  // straight into today's challenge (the scored run), from the welcome strip
  if (app.dailyUnlocked() && !app.dailyRecord().scored)
    acts.appendChild(
      h('button.btn.small.night.dailygo', {
        onclick: async () => {
          await collect(false);
          app.startDaily();
        },
        html: icon('moon') + 'Daily',
      })
    );
  if (sdk.adsEnabled && total) acts.appendChild(h('button.btn.small.teal', { onclick: () => collect(true), html: icon('ad') + 'Collect ×2' }));
  acts.appendChild(h('button.btn.small.primary', { onclick: () => collect(false), html: icon(total || reward ? 'coin' : 'check') + (total || reward ? 'Collect' : 'OK') }));
  // the daily challenge first: it is the reason to come back every day
  const daily = app.dailyUnlocked() ? dailyRow() : null;
  const card = h('div.strip', h('div.row', { html: `<b class="sthead">WELCOME BACK</b>` }), daily, ...rows, acts);
  root.appendChild(card);
  audio.play('ui_open');
  // collects itself if ignored: the reward is never lost
  const timer = setTimeout(() => collect(false), 9000);
}

/** "Anonymous stats · Privacy": a corner note that never blocks play and goes away by itself. */
function showPrivacyNote() {
  if ($('privacynote')) return;
  const note = h(
    'div.privacynote#privacynote',
    h('span', 'Anonymous gameplay stats (ByteBrew)'),
    h('a', { href: 'privacy.html', target: '_blank', rel: 'noopener' }, 'Privacy'),
    h('button', { 'aria-label': 'Close', onclick: () => note.remove(), html: icon('x') })
  );
  $('ui').appendChild(note);
  setTimeout(() => note.remove(), 14000);
}

/** What tomorrow brings — for the pause card and the end-of-shift report. Only things that exist. */
app.analytics = analytics;

app.tomorrow = () => {
  const WK = weekly(save.data);
  const lines = [WK.tomorrow && !WK.tomorrow.done ? `Weekly day ${WK.tomorrow.day}: ${WK.tomorrow.text}` : `Weekly series: ${WK.count}/7`];
  const f = save.data.fund || {};
  lines.push(`Daily ship: up to ${FUND_CAP} port fund (${f.n || 0} saved)`);
  const weekEnds = weekDaysLeft() === 1;
  lines.push('A new daily challenge ship' + (weekEnds ? (sdk.hasLeaderboard ? ' · a new weekly tournament' : ' · a fresh weekly port record') : ''));
  const st = save.data.story || {};
  const next = BLACK_ORDER.find((k) => !(st.boxes || {})[k]);
  if (next) lines.push(st.lastEpisode === todayKey() ? `Episode ${BLACK_ORDER.indexOf(next) + 1} of the Pier Seven file` : `Tonight's episode is still waiting — clock in`);
  lines.push('Your night crew keeps working (up to 8 h of earnings)');
  return lines;
};

/** The title's line about this week: the local record (or the platform's tournament, if it has one). */
app.weekLine = () => {
  const W = save.data.week || {};
  const best = W.key === weekKey() ? W.best : 0;
  const left = weekDaysLeft();
  const reset = left === 1 ? 'resets tomorrow' : `resets in ${left} days`;
  return `${sdk.hasLeaderboard ? 'Weekly tournament' : 'This week'} · best ${best ? fmtNum(best) : '—'} · ${reset}`;
};

/** What the night crew got done while the player was away (up to eight hours of it). */
/**
 * Away earnings wait in the save until they are collected: a reload before the Collect tap keeps them
 * (one held amount, added to by later visits, never more than a full 8 hours' worth).
 */
function pendingIdle(fresh) {
  const d = save.data;
  const old = d.idlePend && d.idlePend.cash > 0 ? d.idlePend : null;
  if (!fresh && !old) return null;
  const cap = fresh ? (fresh.cash / Math.max(0.01, fresh.hrs)) * 8 : old.cash;
  const out = {
    cash: Math.round(Math.min(Math.max(cap, old ? old.cash : 0), (fresh ? fresh.cash : 0) + (old ? old.cash : 0))),
    boxes: (fresh ? fresh.boxes : 0) + (old ? old.boxes : 0),
    hrs: Math.min(8, (fresh ? fresh.hrs : 0) + (old ? old.hrs : 0)),
  };
  d.idlePend = out;
  return out;
}

function idleEarnings() {
  const d = save.data;
  if (!d.lastSeen || !d.flags.played) return null;
  const mins = (Date.now() - d.lastSeen) / 60000;
  if (mins < 10) return null;
  const hrs = Math.min(8, mins / 60);
  const l = app.harbor.portLevel || 0;
  const boxes = Math.max(1, Math.floor(hrs * (6 + 4 * l)));
  return { boxes, cash: boxes * (12 + 5 * l), hrs, episode: !!episodeFor(d.story, todayKey()) };
}

// ====================================================================== input glue

const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -5);
const _hit = new THREE.Vector3();
/** Screen point -> the spot on the quay / deck under it (a plane at roughly box-top height). */
function pickGround(cx, cy) {
  _ndc.set((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
  _ray.setFromCamera(_ndc, app.camera);
  return _ray.ray.intersectPlane(_plane, _hit);
}

function bindGlobalInput() {
  const canvas = $('game');
  let drag = null;
  let finger = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (app.mode !== 'play') return;
    const s = app.session;
    // one-touch play, for a finger and for the mouse alike: the spreader goes where you point
    // (left button / finger), a click or tap locks on or lets go; the right button orbits the view
    const mouse = e.pointerType === 'mouse';
    if (e.pointerType === 'touch' && manualTouch()) {
      app.setTouchMode(true);
      if (app.cams.mode !== 'chase' || drag) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: app.cams.yaw, pitch: app.cams.pitch };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (err) {}
      return;
    }
    if ((!mouse || e.button === 0) && s && !s.attract) {
      if (e.pointerType === 'touch') app.setTouchMode(true);
      else app.setMouseMode(true);
      finger = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, t: performance.now(), slop: mouse ? 6 : 12 };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (err) {}
      return;
    }
    if (!mouse || e.button !== 2 || app.cams.mode !== 'chase') return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: app.cams.yaw, pitch: app.cams.pitch };
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {}
  });
  canvas.addEventListener('pointermove', (e) => {
    // a finger already down when play resumed (card, swap, banner) still steers: adopt it
    if (!finger && !drag && app.mode === 'play' && e.pointerType === 'touch' && e.buttons && !manualTouch() && app.session && !app.session.attract) {
      finger = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: true, t: 0, slop: 12 };
    }
    if (finger && e.pointerId === finger.id) {
      if (!finger.moved && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) < finger.slop) return;
      finger.moved = true;
      const p = pickGround(e.clientX, e.clientY);
      if (p && app.session) app.session.setTarget(p.x, p.z, true);
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const k = 2.4 / Math.max(320, window.innerHeight);
    app.cams.yaw = clamp(drag.yaw - (e.clientX - drag.x) * k, -0.95, 1.05);
    app.cams.pitch = clamp(drag.pitch + (e.clientY - drag.y) * k, -0.24, 0.6);
  });
  const end = (e) => {
    if (finger && e.pointerId === finger.id) {
      const s = app.session;
      if (s && app.mode === 'play') {
        if (!finger.moved && performance.now() - finger.t < 450) input.fire('lock', e.pointerType === 'mouse' ? 'mouse' : 'touch');
        else {
          // let go: settle on whatever the finger was obviously aiming for
          const p = pickGround(e.clientX, e.clientY);
          if (p) {
            const t = s.snapTarget(p.x, p.z);
            s.setTarget(t.x, t.z, false);
          } else if (s.target) s.target.held = false;
        }
      }
      finger = null;
      return;
    }
    if (drag && e.pointerId === drag.id) drag = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (app.mode !== 'play') return;
      app.cams.zoom = clamp(app.cams.zoom * (1 + Math.sign(e.deltaY) * 0.08), 0.7, 1.4);
      e.preventDefault();
    },
    { passive: false }
  );
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // keys must reach the game inside the platform's iframe: focus the page and the canvas on load
  // and again on the first press
  canvas.tabIndex = 0;
  const focusGame = () => {
    try {
      window.focus();
      canvas.focus({ preventScroll: true });
    } catch (err) {}
  };
  focusGame();
  window.addEventListener('pointerdown', (e) => {
    if (!app._focused && !(e.target.closest && e.target.closest('button, input, a, select'))) focusGame();
    app._focused = true;
  }, { capture: true, once: false });
  // the coach's "nothing pressed for a while" nudge
  const touched = () => (app.lastInput = performance.now());
  window.addEventListener('pointerdown', touched, { capture: true, passive: true });
  window.addEventListener('keydown', touched, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && app.mode === 'play') app.pause();
    if (document.hidden) endSession();
  });
  window.addEventListener('pagehide', endSession);
  // funnel: the first deliberate input
  const firstInput = (kind) => {
    if (app.mode !== 'play') return;
    if (app._firstInputAt == null) app._firstInputAt = performance.now();
    analytics.trackOnce('first_input', { kind, ms: Math.round(performance.now()) });
  };
  window.addEventListener('keydown', () => firstInput('key'), { capture: true });
  window.addEventListener('pointerdown', (e) => firstInput(e.pointerType || 'pointer'), { capture: true });
  window.addEventListener('blur', () => {
    if (app.mode === 'play' && !sdk.adActive) app.pause();
  });
  // stop the page from scrolling / zooming under the game
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!e.target.closest || !e.target.closest('.card-body, .rows')) e.preventDefault();
    },
    { passive: false }
  );
  // whichever device the player actually touches decides which controls are on screen
  window.addEventListener('pointerdown', (e) => e.pointerType === 'touch' && app.setTouchMode(true), true);
  input.anyKeyHandlers.add((e) => {
    if (e.code === 'KeyM' && !e.repeat) app.toggleMute();
    if (!e.ctrlKey && !e.metaKey && !e.altKey && /^(Key[A-Z]|Arrow|Space|Shift|Enter|Page)/.test(e.code)) {
      app.setTouchMode(false);
      // steering with the keys hands the crane back to the full keyboard scheme
      if (/^(Key[WASDEQ]|Arrow)/.test(e.code)) {
        app.setMouseMode(false);
        app._movedKeys = true;
      }
    }
    if (app.mode === 'intro' && app._skipTour && (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape')) app._skipTour();
    // Enter = the highlighted action, Esc = back, on any open menu
    const scr = app.screens && app.screens.current;
    if (!scr || app.busy) return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      const b = scr.querySelector('.btn.primary:not([disabled]), .btn.teal:not([disabled])');
      if (b) b.click();
    } else if (e.code === 'Escape' && app.mode !== 'paused') {
      const b = scr.querySelector('.btn[data-sound="ui_back"]:not([disabled])');
      if (b) b.click();
    }
  });
}

// ====================================================================== gamepad in menus

/** Every clickable thing on the open screen, in reading order. */
function menuTargets(scr) {
  return [...scr.querySelectorAll('.btn, .tcard:not(.locked), .paint:not(.locked), .seg button, input[type=range]')].filter((el) => !el.disabled && el.offsetParent !== null);
}

/** D-pad / stick moves a highlight between buttons, A presses, B goes back. */
/**
 * A ship card or the shift report over live play, with a gamepad: RB presses its main button (Next /
 * the next night), LB its other offer (one more ship, or Unlock). (A stays the crane's grab / drop.)
 */
function padCards() {
  if (input.lastDevice !== 'gamepad' || app.mode !== 'play') return;
  const card = document.querySelector('#shipcard .shipcard:not(.out)');
  if (!card) return;
  if (input.touchPressed.has('cardMain')) {
    const b = card.querySelector('.acts .btn.primary');
    if (b) b.click();
  } else if (input.touchPressed.has('cardAlt')) {
    const b = card.querySelector('.acts .onemore, .acts .btn.teal');
    if (b) b.click();
  }
}

function padMenus() {
  padCards();
  // a gamepad in hand: its own button hints everywhere, and its card the first time it drives
  const gp = input.lastDevice === 'gamepad';
  if (gp !== !!app._gpOn) {
    app._gpOn = gp;
    document.body.classList.toggle('gamepad', gp);
  }
  if (gp && app.mode === 'play' && !save.data.flags.padIntro) showPadIntro();
  if (input.lastDevice !== 'gamepad') {
    if (app._padFocus) {
      app._padFocus.classList.remove('padfocus');
      app._padFocus = null;
    }
    return;
  }
  const A = input.touchPressed.has('lock');
  const B = input.touchPressed.has('horn');
  if (app.mode === 'intro' && app._skipTour && A) return app._skipTour();
  const scr = app.screens && app.screens.current;
  if (!scr || app.busy || app.mode === 'play') return;
  const p = input.pad;
  const dir = Math.abs(p.z) > 0.55 ? (p.z > 0 ? 1 : -1) : Math.abs(p.x) > 0.55 ? (p.x > 0 ? 1 : -1) : 0;
  const list = menuTargets(scr);
  let cur = app._padFocus && list.includes(app._padFocus) ? app._padFocus : null;
  const slider = cur && cur.tagName === 'INPUT';
  if (dir !== app._padDir) {
    app._padDir = dir;
    if (dir && slider && Math.abs(p.x) > 0.55) {
      // left / right on a slider changes its value
      cur.value = String(clamp(Number(cur.value) + dir * 10, 0, 100));
      cur.dispatchEvent(new Event('input'));
      cur.dispatchEvent(new Event('change'));
    } else if (dir && list.length) {
      const i = cur ? list.indexOf(cur) : -1;
      const next = list[(i + dir + list.length) % list.length];
      if (cur) cur.classList.remove('padfocus');
      next.classList.add('padfocus');
      next.scrollIntoView({ block: 'nearest' });
      app._padFocus = cur = next;
      audio.play('ui_hover');
    }
  }
  if (A) {
    const target = cur || scr.querySelector('.btn.primary:not([disabled]), .btn.teal:not([disabled]), .btn.night:not([disabled])');
    if (target && target.tagName !== 'INPUT') target.click();
  } else if (B) {
    // on the pause card B means "back to work" (its ghost button would clock you out)
    if (app.mode === 'paused' && app.screens.name === 'pause') return app.resume();
    const back = scr.querySelector('.btn[data-sound="ui_back"]:not([disabled])');
    if (back) back.click();
  }
}

// ====================================================================== ambience

function startAmbience() {
  app.amb = {
    rain: audio.loop('rain_loop'),
    rainCab: audio.loop('rain_cab_loop'),
    sea: audio.loop('sea_loop'),
    waves: audio.loop('waves_loop'),
    wind: audio.loop('wind_loop'),
    cab: audio.loop('cab_hum'),
  };
}

function updateAmbience(dt) {
  const a = app.amb;
  if (!a || !audio.ctx || audio.ctx.state !== 'running') return;
  const w = app.weather.cur;
  const cab = app.cams.mode === 'cab' || app.cams.mode === 'seat' ? 1 : 0;
  const menuDuck = app.mode === 'menu' ? 0.6 : 1;
  a.rain.set(clamp(w.rain, 0, 1) * 0.85 * (1 - cab * 0.55) * menuDuck);
  a.rainCab.set(clamp(w.rain, 0, 1) * cab * 0.9);
  a.sea.set((0.55 + w.sea * 0.3) * menuDuck);
  a.waves.set(clamp((w.sea - 0.25) * 1.3, 0, 1) * 0.8 * menuDuck);
  a.wind.set(clamp(app.weather.windSpeed / 2.2, 0, 1) * 0.95 * menuDuck + 0.06);
  a.cab.set(cab * 0.8);
  // sparse harbour life
  const T = app.ambT;
  T.crow -= dt;
  T.bell -= dt;
  T.horn -= dt;
  if (T.crow < 0) {
    T.crow = rand(18, 50);
    audio.play('crow', { pan: rand(-0.8, 0.8), vol: rand(0.4, 1) });
  }
  if (T.bell < 0) {
    T.bell = rand(9, 22) / (0.5 + w.sea);
    audio.play('bell_buoy', { pan: rand(0.2, 0.9), vol: rand(0.5, 1) });
  }
  if (T.horn < 0) {
    T.horn = rand(70, 150);
    audio.play('horn_ship', { pan: rand(-0.6, 0.6), vol: 0.14, rate: rand(0.8, 1.1) });
  }
}

// ====================================================================== frame

const _fogA = new THREE.Color(PAL.fog);
const _moonCol = new THREE.Color(PAL.moon);
const _sunCol = new THREE.Color(0xffb27a);
const _skyCol = new THREE.Color(0x5f7fa8);
const _daySkyCol = new THREE.Color(0x9a8fb0);
const _dawnFog = new THREE.Color(0x56495a);
const _fogB = new THREE.Color(0x2a3338);
const _crewCtx = { focus: null, shadow: { x: 0, z: 0, h: 99 }, carrying: false };
const _lights = [];
const _lightPool = Array.from({ length: 16 }, () => ({ pos: new THREE.Vector3(), color: new THREE.Color(), power: 1 }));
const _tmp = new THREE.Vector3();
function waterLights() {
  _lights.length = 0;
  let n = 0;
  const add = (x, y, z, hex, power) => {
    if (n >= _lightPool.length) return null;
    const l = _lightPool[n++];
    l.pos.set(x, y, z);
    l.color.set(hex);
    l.power = power;
    _lights.push(l);
    return l;
  };
  const s = app.session;
  const crane = app.crane;
  // whatever is under the pier lights the swell from below
  const dg = app.deep.glow;
  if (dg > 0.02) add(app.deep.pos.x, 5, app.deep.pos.z, 0x45ffc8, 1.7 * dg);
  // trolley work light: the brightest thing over the water
  add(crane.trolley.position.x, DIM.RAIL_Y - 0.6, crane.gantry.position.z, PAL.sodiumHot, 1.3 * (0.5 + 0.5 * crane.power));
  for (let i = 0; i < crane.floodPositions.length; i += 2) {
    const p = crane.floodPositions[i];
    if (p.x < 0 || crane.power < 0.05) continue;
    add(p.x, p.y, p.z + crane.gantry.position.z, PAL.sodiumHot, 0.7 * crane.power);
  }
  if (s && s.ship) {
    const sh = s.ship;
    for (const p of [sh.mastTop, sh.foreLight, sh.deckLamps[0], sh.deckLamps[1]]) {
      sh.localToWorld(p, _tmp);
      add(_tmp.x, _tmp.y, _tmp.z, 0xffe2b0, 0.7);
    }
  }
  for (const l of app.harbor.lampHeads) {
    if (l.pos.x < -30) continue;
    const lit = l.flick == null ? 1 : l.flick;
    if (lit < 0.05) continue;
    const e = add(l.pos.x, l.pos.y, l.pos.z, 0, (l.hgt > 12 ? 0.8 : 0.6) * lit);
    if (e) e.color.copy(l.color);
  }
  const lh = app.harbor.lighthouse.position;
  add(lh.x, lh.y, lh.z, 0xfff2d0, 0.8);
  app.water.setLights(_lights);
}

// ---- wet quay: every lamp over the concrete gets a reflection streak
const _wetList = [];
const _wetPool = Array.from({ length: 32 }, () => ({ pos: new THREE.Vector3(), color: new THREE.Color(), power: 1, width: 0, gain: 1, len: 0 }));
function wetLights() {
  _wetList.length = 0;
  let n = 0;
  const add = (x, y, z, power, width = 0, gain = 1) => {
    if (n >= _wetPool.length || power < 0.03) return null;
    const l = _wetPool[n++];
    l.pos.set(x, y, z);
    l.power = power;
    l.width = width;
    l.gain = gain;
    l.len = 0;
    _wetList.push(l);
    return l;
  };
  const crane = app.crane;
  const gz = crane.gantry.position.z;
  // nearest the action first: the pool is small
  const tx = crane.trolley.position.x;
  if (tx < -1.5) {
    const e = add(tx, DIM.RAIL_Y - 0.6, gz, 0.9 * (0.62 + 0.38 * crane.power), 2.6);
    if (e) e.color.set(PAL.sodiumHot);
  }
  for (const nz of app.harbor.neons) {
    const e = add(nz.pos.x, nz.pos.y, nz.pos.z, nz.power, nz.width, 1.25);
    if (e) e.color.copy(nz.color);
  }
  // trucks: headlights ahead, tail lights behind
  if (app.session) {
    for (const tr of app.session.trucks) {
      if (tr.state === 'gone' || Math.abs(tr.z) > 60) continue;
      if (tr.livery !== 'unmarked') {
        const e = add(tr.laneX, DIM.QUAY_Y + 1.0, tr.z + 6.6, 0.55, 2.0);
        if (e) {
          e.color.set(0xfff2d0);
          e.len = 11;
        }
      }
      const t = add(tr.laneX, DIM.QUAY_Y + 0.8, tr.z - 4.0, 0.3, 1.7);
      if (t) {
        t.color.set(0xff2a1e);
        t.len = 6;
      }
    }
  }
  for (const l of app.harbor.lampHeads) {
    const e = add(l.pos.x, l.pos.y, l.pos.z, (l.flick == null ? 1 : l.flick) * (l.hgt > 12 ? 0.85 : 0.6));
    if (e) e.color.copy(l.color);
  }
  for (let i = 0; i < crane.floodPositions.length; i++) {
    const p = crane.floodPositions[i];
    if (p.x > -1) continue;
    const e = add(p.x, p.y, p.z + gz, 0.5 * crane.power, 1.6);
    if (e) e.color.set(PAL.sodiumHot);
  }
  const w = app.weather.cur;
  // (without bloom the streaks need more of their own light to read)
  // (snow on the ground soaks up the reflections a wet quay would show)
  app.wet.update(_wetList, app.camera, clamp(0.42 + w.rain * 0.7 - app.weather.cover * 0.6, 0, 1), w.fog, gfx.usePost ? 1 : 1.8);
}

let last = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (app.warming) {
    last = now;
    return;
  }
  const t0 = typeof __DEV__ !== 'undefined' && __DEV__ && window.__perf ? performance.now() : 0;
  const raw = Math.min(0.1, Math.max(0, (now - last) / 1000 || 0.016));
  last = now;
  tick(raw);
  // mirror image for the sea: every other frame is plenty (and skipped behind blurred menus)
  const mirror = gfx.reflections && !gfx.softTarget && !gfx.contextLost;
  if (mirror && (app._mirrorTick = !app._mirrorTick)) {
    const s = app.session;
    app.water.renderReflection(gfx.renderer, app.scene, app.camera, [app.harbor.sky, app.weather.rain, app.weather.snow, app.weather.splashes, app.weather.bolt, app.wet.mesh, app.deep.group, s && s.guides && s.guides.group], app.water.uniforms.uSkyTop.value);
  }
  app.water.setReflection(mirror || (gfx.reflections && gfx.softTarget), raw);
  gfx.render(raw, app.time);
  input.endFrame();
  // (dev builds: per-frame main-thread cost, for the low-end profile)
  if (t0) window.__perf.push(performance.now() - t0);
}

function tick(raw) {
  input.poll();
  const frozen = app.mode === 'paused' || sdk.adActive;
  // hit-stop: a few frozen frames on the big moments
  let dt = frozen ? 0 : raw;
  if (app.hitStop > 0 && !frozen) {
    // (exactly the hit-stop's share of this frame is slowed: the same total game time at any frame rate)
    const hs = Math.min(app.hitStop, raw);
    app.hitStop -= hs;
    dt = raw - hs + hs * 0.05;
  }
  app.time += dt;
  const s = app.session;

  padMenus();
  // --- global actions
  if (app.mode === 'play') {
    if (input.action('pause')) app.pause();
    else if (input.action('camera')) toggleCamera();
  } else if (app.mode === 'paused' && input.action('pause')) app.resume();

  input.enabled = app.mode === 'play';
  // the opening camera move waits while paused, and hurries once the player steers
  updateOpening(raw);
  updateJobLine(raw);
  updateEarlyBar(raw);
  if ((app._dchipT = (app._dchipT || 0) - raw) <= 0) {
    app._dchipT = 0.5;
    refreshDailyChip();
  }
  dodgeToasts(raw);
  updateRushTag();
  if (app._powerDip > 0) {
    app._powerDip -= raw;
    app.harbor.surge = Math.max(app.harbor.surge || 0, 2.5);
  }
  updateSway(s, raw);
  if (s && s._gustArmed && app.mode === 'play' && s.phase === 'play' && s.rig.carry && !s.prehooked && s.altitude > 2.6) {
    s._gustArmed = false;
    s.scriptGust();
  }
  app.cams.introHold = app.mode !== 'play';
  // (upright phone: the action is lifted clear of the pad — a little less while the job line is still up
  // there under the HUD, so a high spreader is not under it)
  // (only with an empty spreader up high: in the opening the first box already hangs low, by its slot)
  const jobUp = !!app._job && !!app.session && !app.session.prehooked;
  app.cams.lensShift = app.mode === 'play' && app.touchMode ? (manualTouch() ? 0.1 : 0.05) - (jobUp ? 0.06 : 0) : 0;
  // (sideways, in the opening the first box hangs low by its slot: lift it a touch clear of the radio)
  const opening = !!app._job && !!app.session && !!app.session.prehooked;
  app.cams.lensShiftWide = app.mode === 'play' && app.touchMode ? (jobUp ? -0.045 : opening ? 0.045 : 0) : 0;
  if (app.cams.introOn && app.mode === 'play' && (Math.abs(input.axisX) + Math.abs(input.axisZ) + Math.abs(input.hoist) > 0.1 || (s && s.target))) app.cams.hurryIntro();
  if (s && !frozen) {
    // (touch players get the stronger anti-sway)
    s.touchAssist = !!app.touchMode && save.data.settings.touchSteady !== false;
    // (arrow keys / WASD are all-or-nothing: the crane answers them with a quicker start and stop)
    s.keyboardFeel = !app.touchMode && !app.mouseMode;
    s.update(dt);
    if (app.tutorial) app.tutorial.update(dt);
  }
  const focus = app.cams.focus;
  app.weather.update(dt, app.camera, focus, window.innerHeight * gfx.pixelRatio);
  // (photosensitivity option: lightning still shows, but only as a soft brightening)
  const flash = app.weather.flash * (save.data.settings.flashes === false ? 0.22 : 1);
  app.harbor.update(dt, app.time, flash, app.weather);
  const gantryMove = s ? Math.abs(s.rig.vz) / 4.8 : 0;
  app.crane.update(dt, app.time, gantryMove);
  if (s) {
    _crewCtx.focus = s.rig.sprPos;
    _crewCtx.shadow.x = s.rig.sprPos.x;
    _crewCtx.shadow.z = s.rig.sprPos.z;
    _crewCtx.shadow.h = s.rig.sprPos.y - DIM.QUAY_Y;
    _crewCtx.carrying = !!s.rig.carry && app.mode === 'play';
    app.crew.update(dt, app.time, _crewCtx);
  }
  app.fx.update(dt);
  app.tweens.update(dt);
  app.radio.update(frozen ? 0 : raw);
  app.deep.update(dt, app.time);
  // seabirds keep off in a storm or snow
  app.birds.setVisible(app.weather.cur.storm < 0.4 && app.weather.cur.snow < 0.5);
  app.birds.update(dt, app.time, app.weather.wind);
  // the tug comes out whenever a ship is being moved
  app.tug.update(dt, s && s.ship, !!(s && s.ship && Math.abs(s.ship.offsetZ) > 0.3), app.water);
  app.crane.setPower(app.harbor.powerNow);
  if (app.timers.length && dt > 0) {
    for (const tm of [...app.timers]) {
      tm.t -= dt;
      if (tm.t > 0) continue;
      app.timers.splice(app.timers.indexOf(tm), 1);
      if (tm.session === app.session && app.mode === 'play') tm.fn();
    }
  }
  // now and then, behind the menus, something swims past the berth
  if (app.mode === 'menu') {
    app.ambT.deep -= dt;
    if (app.ambT.deep < 0) {
      app.ambT.deep = rand(70, 130);
      app.deep.pass(15, 7);
    }
  }

  // --- lighting reacts to weather
  const w = app.weather.cur;
  app.scene.fog.density = w.fog;
  // thick fog scatters the sodium light: the haze itself brightens and warms
  const thick = clamp((w.fog - 0.0105) / 0.024, 0, 1);
  app.scene.fog.color.copy(_fogA).lerp(_fogB, thick);
  app.harbor.skyUniforms.uFogCol.value.copy(app.scene.fog.color);
  app.harbor.skyUniforms.uFogMix.value = clamp(thick * 1.15, 0, 0.96);
  const day = app.harbor.daylight;
  app.harbor.hemi.intensity = app.harbor.hemiBase * app.harbor.hemiPower + day * 0.75 + flash * 3.5;
  app.harbor.moon.intensity = 0.42 * (1 - w.clouds * 0.45) + day * 0.9 + flash * 2.2;
  if (day > 0.001) {
    app.harbor.moon.color.copy(_moonCol).lerp(_sunCol, day);
    app.harbor.hemi.color.copy(_skyCol).lerp(_daySkyCol, day);
    app.scene.fog.color.lerp(_dawnFog, day * 0.85);
    app.harbor.skyUniforms.uFogCol.value.copy(app.scene.fog.color);
  } else if (app._wasDay) {
    app.harbor.moon.color.copy(_moonCol);
    app.harbor.hemi.color.copy(_skyCol);
  }
  app._wasDay = day > 0.001;
  app.harbor.skyUniforms.uClouds.value = w.clouds;
  app.harbor.setVisibility(clamp(1.25 - w.fog * 38, 0.06, 1));
  if (flash > 0.02 && gfx.flash < flash * 0.5) gfx.flash = flash * 0.5;
  app.water.setSky(app.harbor.skyUniforms.uMid.value, app.harbor.skyUniforms.uGlow.value);
  app.water.update(dt, { amp: 0.16 + w.sea * 0.9, fogColor: app.scene.fog.color, fogDensity: w.fog, rain: w.rain, flash });
  waterLights();

  // --- funnel smoke
  if (s && s.ship && !frozen) {
    app.ambT.smoke -= dt;
    if (app.ambT.smoke < 0) {
      app.ambT.smoke = 0.42;
      const p = s.ship.localToWorld(s.ship.funnelTop, _tmp);
      app.fx.puff(p.x, p.y, p.z, 0.55, 0x4a5056, 1.5, app.weather.wind.x * 0.8, app.weather.wind.z * 0.8);
    }
  }

  app.cams.update(raw, s ? { rig: s.rig, groundY: s.groundY } : null);
  wetLights();
  audio.setListener(app.camera);
  if (app.mode === 'play' && s) {
    const hs = s.hud();
    app.hud.update(hs);
    updateDrop(s);
    updateOffscreen(s);
    applyCabGhost(app.cams.mode === 'cab' ? s.rig.carry : null);
  }
  // (goal texts are rebuilt five times a second, not every frame: less garbage on slow devices)
  app._goalT = (app._goalT || 0) - raw;
  if (app.mode === 'play' && s && !s.attract && s.endless && app._goalT <= 0) {
    app._goalT = 0.2;
    updateGoals(s);
  }
  // coaching (one prompt at a time) and the automatic helpers it hands out
  if (app.mode === 'play' && s && !s.attract && !app.tutorial) {
    const sch = controlScheme();
    s.oneTouch = sch === 'touch' || sch === 'mouse';
    app.coach.update(s, (performance.now() - (app.lastInput || 0)) / 1000);
    // a long stall on one of the first ships: the assist stays on, the hints come back sooner
    if (s.endless && s.shipIndex <= 2 && s.phase === 'play' && !s.attract && s._stallShip !== s.shipIndex && s.elapsed - Math.max(s._lastPlacedAt || 0, s._dockedAt || 0) > 45) {
      s._stallShip = s.shipIndex;
      adaptStruggle(s, 'stall');
    }
    app.coach.tick(dt);
  } else app.coach.hide();
  // a heartbeat for the night crew's clock
  app._seenT = (app._seenT || 0) - raw;
  if (app._seenT < 0) {
    app._seenT = 20;
    save.data.lastSeen = Date.now();
    save.commit();
  }
  updateAmbience(dt);
  audio.update();
}

window.addEventListener('error', (e) => {
  if (app.mode === 'boot') fail('Something went wrong while loading. Please reload.');
  if (typeof __DEV__ !== 'undefined' && __DEV__) console.error(e.error || e.message);
});

if (typeof __DEV__ !== 'undefined' && __DEV__) {
  // development-only hooks (stripped from the production bundle)
  window.__nsc = {
    app,
    gfx,
    audio,
    save,
    input,
    SHIFTS,
    THREE,
    dailyShift,
    endlessShip,
    sdk,
    sim(sec, step = 1 / 60) {
      const n = Math.round(sec / step);
      for (let i = 0; i < n; i++) {
        tick(step);
        input.endFrame();
      }
    },
  };
}

boot();
