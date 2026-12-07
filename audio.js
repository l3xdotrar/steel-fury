// ============================================================
// STEEL FURY — audio (audio.js)
// Exposes window.AudioSystem. Sounds are CC0 samples from sfx/
// (see sfx/CREDITS.md), played with random pitch variation,
// distance fade, stereo pan and a distance low-pass. Every
// sound falls back to the old procedural synth (osc()/noise())
// when its file is missing or cannot be decoded.
// ============================================================
(function () {
  'use strict';

  // Sound key -> files in sfx/ (without .ogg). One is picked at random per play.
  const SAMPLES = {
    cannon: ['tank_shot_1', 'tank_shot_2', 'tank_shot_3', 'tank_shot_4', 'tank_shot_5', 'tank_shot_6', 'tank_shot_7'],
    cannon_far: ['tank_shot_far_1', 'tank_shot_far_2', 'tank_shot_far_3', 'tank_shot_far_4'],
    shot_crack: ['shot_crack'],
    he: ['he_1', 'he_2', 'he_3', 'he_4'],
    expl: ['expl_1', 'expl_2', 'expl_3'],
    expl_big: ['expl_big_1', 'expl_big_2', 'tank_explosion'],
    ammorack: ['ammorack'],
    pen: ['pen_1', 'pen_2', 'pen_3'],
    armor: ['armor_1', 'armor_2', 'armor_3'],
    rico: ['rico_1', 'rico_2'],
    reload: ['tank_reload'],
    gun_ready: ['breech_close'],
    pickup: ['pickup'],
    fire_loop: ['fire_loop'],
    extinguish: ['extinguish'],
    engine_idle: ['engine_idle'],
    engine_load: ['engine_load'],
    track_loop: ['track_loop'],
    turret_loop: ['turret_loop'],
    repair: ['repair_1', 'repair_2', 'repair_3', 'repair_4'],
    crew_kia: ['crew_kia'],
    wave: ['wave'],
    gameover: ['gameover'],
    ui_click: ['ui_click'],
    ui_hover: ['ui_hover'],
    ammo_switch: ['ammo_switch'],
  };
  const MASTER = 0.7;

  let ctx = null;
  let masterGain = null;
  let noiseBuf = null;
  let initialized = false;
  const buffers = {};          // key -> AudioBuffer[] once decoded
  let lx = 0, ly = 0;          // listener (the local player's tank)
  let muted = false;
  try { muted = localStorage.getItem('steelfury.muted') === '1'; } catch (e) {}

  function init() {
    if (initialized) return;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      // A compressor keeps stacked explosions from clipping.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      masterGain = ctx.createGain();
      masterGain.gain.value = muted ? 0 : MASTER;
      masterGain.connect(comp).connect(ctx.destination);
      initialized = true;
      loadSamples();
    } catch (e) {
      console.warn('Web Audio API not available');
    }
  }

  // Clip bytes come from sfx/sfx-data.js (a <script>, so it also works from file://,
  // where fetch() is blocked); fetch() is only the fallback when that file is absent.
  function clipBytes(f) {
    const b64 = window.SFX_DATA && window.SFX_DATA[f];
    if (b64) {
      const bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return Promise.resolve(bytes.buffer);
    }
    return fetch('sfx/' + f + '.ogg').then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status)));
  }

  // Callback form of decodeAudioData: older Safari has no promise version.
  function decode(buf) {
    return new Promise((resolve, reject) => ctx.decodeAudioData(buf, resolve, reject));
  }

  function loadSamples() {
    for (const key in SAMPLES) {
      Promise.all(SAMPLES[key].map(f => clipBytes(f).then(decode)))
        .then(list => { buffers[key] = list; })
        .catch(e => console.warn(`[audio] "${key}" not loaded, using synth:`, e && e.message || e));
    }
  }

  function ensureContext() {
    if (!initialized) init();
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx !== null;
  }

  function setListener(x, y) { lx = x; ly = y; }

  // Distance model: full volume nearby, silent at 1600px; farther sounds are duller.
  function spatial(x, y) {
    if (x == null) return { g: 1, pan: 0, lp: 0 };
    const dx = x - lx, d = Math.hypot(dx, y - ly);
    const g = Math.pow(Math.max(0, 1 - d / 1600), 1.6);
    return { g, pan: Math.max(-0.8, Math.min(0.8, dx / 700)), lp: d > 150 ? 900 + 17000 * Math.exp(-d / 350) : 0 };
  }

  // o: vol, rate, vary (random pitch spread), x/y (world position), t (delay s).
  // Returns false when the sample is not loaded so callers can fall back to the synth.
  function play(key, o) {
    o = o || {};
    const list = buffers[key];
    if (!list || !ensureContext()) return false;
    const s = spatial(o.x, o.y);
    const vol = (o.vol == null ? 1 : o.vol) * s.g;
    if (vol < 0.01) return true;
    const src = ctx.createBufferSource();
    src.buffer = list[Math.floor(Math.random() * list.length)];
    src.playbackRate.value = (o.rate || 1) * (1 + (Math.random() - 0.5) * (o.vary == null ? 0.1 : o.vary));
    let node = src;
    if (s.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = s.lp;
      node = node.connect(f);
    }
    if (s.pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = s.pan;
      node = node.connect(p);
    }
    const g = ctx.createGain();
    g.gain.value = vol;
    node.connect(g).connect(masterGain);
    src.start(ctx.currentTime + (o.t || 0));
    return true;
  }

  // A looping sample with its own gain and low-pass; null if the sample is not loaded.
  function makeLoop(key) {
    const list = buffers[key];
    if (!list || !ensureContext()) return null;
    const src = ctx.createBufferSource();
    src.buffer = list[0];
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 20000;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(lp).connect(g).connect(masterGain);
    src.start();
    return { src, lp, g };
  }
  function stopLoop(l) { if (l) { try { l.src.stop(); } catch (e) {} } return null; }
  function ramp(param, v) { param.setTargetAtTime(v, ctx.currentTime, 0.06); }

  // ---------------- procedural fallback ----------------
  function noiseBuffer() {
    if (!noiseBuf) {
      const len = Math.floor(ctx.sampleRate * 2.2);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return noiseBuf;
  }

  // o: type, f (start Hz), f2 (end Hz, exponential sweep over fT s), v (volume),
  //    d (seconds for volume to fade out), t (start delay), end (seconds until stop),
  //    lin (linear fade instead of exponential).
  function osc(o) {
    const t = ctx.currentTime + (o.t || 0);
    const n = ctx.createOscillator();
    const g = ctx.createGain();
    n.type = o.type;
    n.frequency.setValueAtTime(o.f, t);
    if (o.f2) n.frequency.exponentialRampToValueAtTime(o.f2, t + o.fT);
    g.gain.setValueAtTime(o.v, t);
    g.gain[o.lin ? 'linearRampToValueAtTime' : 'exponentialRampToValueAtTime'](0.001, t + o.d);
    n.connect(g).connect(masterGain);
    n.start(t);
    n.stop(t + o.end);
    return { n, g, t };
  }

  // o: v, d, t, end, lin as in osc(); flt = { type, f, Q, f2, fT } optional filter.
  function noise(o) {
    const t = ctx.currentTime + (o.t || 0);
    const src = ctx.createBufferSource();
    const g = ctx.createGain();
    src.buffer = noiseBuffer();
    g.gain.setValueAtTime(o.v, t);
    g.gain[o.lin ? 'linearRampToValueAtTime' : 'exponentialRampToValueAtTime'](0.001, t + o.d);
    let out = src;
    if (o.flt) {
      const f = ctx.createBiquadFilter();
      f.type = o.flt.type;
      f.frequency.setValueAtTime(o.flt.f, t);
      if (o.flt.f2) f.frequency.exponentialRampToValueAtTime(o.flt.f2, t + o.flt.fT);
      f.Q.value = o.flt.Q || 1;
      src.connect(f);
      out = f;
    }
    out.connect(g).connect(masterGain);
    src.start(t, Math.random() * 0.5);
    src.stop(t + o.end);
    return { g, t };
  }

  const synth = {
    gunshot(caliber) {
      const baseFreq = 80 + (caliber || 80) * 0.5;
      osc({ type: 'square', f: 800, f2: 200, fT: 0.03, v: 0.4, d: 0.04, end: 0.05 });
      osc({ type: 'sine', f: baseFreq, f2: 30, fT: 0.15, v: 0.6, d: 0.2, end: 0.25 });
      noise({ v: 0.3, d: 0.08, end: 0.1, flt: { type: 'bandpass', f: 3000, Q: 2 } });
      osc({ type: 'sawtooth', f: 40, f2: 20, fT: 0.25, v: 0.15, d: 0.25, t: 0.05, end: 0.3 });
    },
    explosion(s) {
      osc({ type: 'sine', f: 150 * s, f2: 20, fT: 0.3, v: 0.7 * s, d: 0.4, end: 0.5 });
      noise({ v: 0.5 * s, d: 0.35, end: 0.4, flt: { type: 'lowpass', f: 5000, f2: 500, fT: 0.3, Q: 1 } });
      osc({ type: 'sawtooth', f: 30, f2: 15, fT: 0.7, v: 0.3 * s, d: 0.7, t: 0.1, end: 0.8 });
    },
    hit(penetrated) {
      if (penetrated) {
        osc({ type: 'sine', f: 200, f2: 60, fT: 0.12, v: 0.5, d: 0.15, end: 0.2 });
        noise({ v: 0.3, d: 0.12, end: 0.15, flt: { type: 'highpass', f: 4000, Q: 3 } });
      } else {
        osc({ type: 'sine', f: 2000, f2: 800, fT: 0.1, v: 0.25, d: 0.12, end: 0.15 });
        noise({ v: 0.15, d: 0.05, end: 0.06 });
      }
    },
    clank() {
      osc({ type: 'square', f: 120, f2: 40, fT: 0.08, v: 0.3, d: 0.1, end: 0.12 });
      noise({ v: 0.2, d: 0.07, t: 0.05, end: 0.08, flt: { type: 'bandpass', f: 2000, Q: 4 } });
    },
    ammoRack() {
      for (let i = 0; i < 3; i++) osc({ type: 'sine', f: 100, f2: 15, fT: 0.4, v: 0.8, d: 0.5, t: i * 0.15, end: 0.6 });
      noise({ v: 0.7, d: 0.6, end: 0.7, flt: { type: 'lowpass', f: 8000, f2: 200, fT: 0.5 } });
    },
    hiss(v) {
      const { g, t } = noise({ v, d: 0.8, end: 0.9, flt: { type: 'bandpass', f: 800, Q: 2 } });
      g.gain.linearRampToValueAtTime(v * 1.6, t + 0.3);   // swell, then fade
    },
    crewDeath() {
      const { n, t } = osc({ type: 'square', f: 440, v: 0.2, d: 0.4, end: 0.45 });
      n.frequency.setValueAtTime(350, t + 0.1);
      n.frequency.setValueAtTime(440, t + 0.2);
      n.frequency.setValueAtTime(350, t + 0.3);
    },
    waveAlert() {
      for (let i = 0; i < 4; i++) osc({ type: 'square', f: 600, v: 0.2, d: 0.1, t: i * 0.2, end: 0.12 });
    },
    gameOver() {
      osc({ type: 'sawtooth', f: 300, f2: 50, fT: 1.5, v: 0.3, d: 1.5, lin: true, end: 1.6 });
      noise({ v: 0.15, d: 1.5, lin: true, end: 1.6 });
    },
    motor() {
      const { n, t } = osc({ type: 'sawtooth', f: 120, v: 0.08, d: 0.25, end: 0.3 });
      n.frequency.linearRampToValueAtTime(180, t + 0.2);
    },
    tick(v) { osc({ type: 'square', f: 1800, v, d: 0.03, end: 0.04 }); },
  };

  // ---------------- one-shot sounds ----------------
  function playGunshot(isPlayer, caliber, x, y) {
    if (!ensureContext()) return;
    const cal = caliber || 75;
    const rate = 1.1 - (cal - 75) / 250;          // bigger guns sound deeper
    // Close tank-gun recordings near the listener, distant recordings (with their echo) farther out.
    const d = x == null ? 0 : Math.hypot(x - lx, y - ly);
    const far = Math.min(1, d / 900);
    if (!play('cannon', { vol: (isPlayer ? 1 : 0.9) * (1 - far * 0.8), rate, x, y })) return synth.gunshot(cal);
    if (far > 0.15 && d < 3000) play('cannon_far', { vol: 0.9 * far * (1 - d / 3000), rate, x: lx, y: ly });   // echo arrives from all around
    if (isPlayer) play('shot_crack', { vol: 0.6, rate: rate * 0.9 });
  }

  // size ~ blast radius / 50 (0.6 = penetration burst, 1-2 = HE, 5 = ammo rack).
  function playExplosion(size, x, y) {
    if (!ensureContext()) return;
    const s = size || 1;
    const vol = Math.min(1, 0.45 + s * 0.25);
    let ok;
    if (s >= 2.5) ok = play('expl_big', { vol, rate: 0.85, x, y }) && play('he', { vol: vol * 0.7, rate: 0.7, x, y });
    else if (s >= 0.9) ok = play('he', { vol, rate: 1.05 - s * 0.1, x, y }) && play('expl', { vol: vol * 0.5, x, y });
    else ok = play('expl', { vol: vol * 0.8, rate: 1.2, x, y });
    if (!ok) {
      const sp = spatial(x, y);
      if (sp.g > 0.05) synth.explosion(s * sp.g);
    }
  }

  function playHit(penetrated, x, y) {
    if (!ensureContext()) return;
    const ok = penetrated
      ? play('pen', { vol: 1, rate: 0.8, x, y })
      : play('armor', { vol: 0.85, rate: 0.9, vary: 0.2, x, y });
    if (!ok) synth.hit(penetrated);
  }

  function playRicochet(x, y) {
    if (!ensureContext()) return;
    if (!play('rico', { vol: 0.8, rate: 1.15, vary: 0.25, x, y })) synth.hit(false);
  }

  function playAmmoDetonation(x, y) {
    if (!ensureContext()) return;
    if (!play('ammorack', { vol: 1, vary: 0.05, x, y })) synth.ammoRack();
  }

  // Shell rammed home partway through the reload, then the breech closing when ready.
  function playReload() { if (ensureContext() && !play('reload', { vol: 0.7 })) synth.clank(); }
  function playGunReady() { if (ensureContext() && !play('gun_ready', { vol: 0.6 })) synth.clank(); }
  function playPickup() { if (ensureContext() && !play('pickup', { vol: 0.6 })) synth.clank(); }
  function playRepair() { if (ensureContext() && !play('repair', { vol: 0.35, vary: 0.2 })) synth.motor(); }
  function playExtinguish() { if (ensureContext() && !play('extinguish', { vol: 0.5, rate: 1.3 })) synth.hiss(0.2); }
  function playFire() { if (ensureContext() && !play('expl', { vol: 0.35, rate: 0.7 })) synth.hiss(0.15); }
  function playCrewDeath() { if (ensureContext() && !play('crew_kia', { vol: 0.5, vary: 0 })) synth.crewDeath(); }
  function playWaveAlert() { if (ensureContext() && !play('wave', { vol: 0.6, vary: 0 })) synth.waveAlert(); }
  function playGameOver() {
    if (!ensureContext()) return;
    if (!play('gameover', { vol: 0.6, rate: 0.8, vary: 0 })) return synth.gameOver();
    play('expl_big', { vol: 0.5, rate: 0.6, vary: 0 });
  }
  function playClick() { if (ensureContext() && !play('ui_click', { vol: 0.5, vary: 0.05 })) synth.tick(0.08); }
  function playHover() { if (ctx && ctx.state === 'running') play('ui_hover', { vol: 0.25, vary: 0.05 }); }
  function playAmmoSwitch() { if (ensureContext() && !play('ammo_switch', { vol: 0.5, vary: 0.05 })) synth.tick(0.1); }

  // ---------------- vehicle loops (local player only) ----------------
  let engine = null;           // { idle, load } sample loops, or { synth: {osc, gain} }
  let turret = null, fire = null;
  let fireFallbackT = 0;

  function startEngine() {
    if (!ensureContext() || engine) return;
    const idle = makeLoop('engine_idle'), load = makeLoop('engine_load');
    if (idle && load) { engine = { idle, load }; return; }
    stopLoop(idle); stopLoop(load);
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.value = 60;
    f.type = 'lowpass';
    f.frequency.value = 200;
    f.Q.value = 2;
    g.gain.value = 0.08;
    o.connect(f).connect(g).connect(masterGain);
    o.start();
    engine = { synth: { o, g } };
  }

  // speed: 0..1 of top speed, throttle: -1..1, tracks: 0..1 track movement (also while pivoting).
  function updateEngine(speed, throttle, tracks) {
    if (!engine || !ctx) return;
    const now = ctx.currentTime;
    const sp = Math.min(1, Math.abs(speed || 0)), th = Math.abs(throttle || 0);
    if (engine.synth) {
      // Samples finished loading after the engine started: swap to them.
      if (buffers.engine_idle && buffers.engine_load) { stopEngineOnly(); startEngine(); return; }
      engine.synth.o.frequency.linearRampToValueAtTime(40 + sp * 100, now + 0.1);
      engine.synth.g.gain.linearRampToValueAtTime(Math.min(0.05 + th * 0.08, 0.15), now + 0.1);
    } else {
      const load = Math.min(1, th * 0.6 + sp * 0.6);
      const rate = 0.85 + sp * 0.3 + th * 0.1;
      ramp(engine.idle.g.gain, 0.30 * (1 - load) + 0.08);
      ramp(engine.load.g.gain, 0.32 * load);
      ramp(engine.idle.src.playbackRate, rate);
      ramp(engine.load.src.playbackRate, rate * 0.9);
      ramp(engine.idle.lp.frequency, 500 + load * 1500);
      ramp(engine.load.lp.frequency, 600 + load * 2200);
    }
    // Track squeal and clatter: a loop whose volume and speed follow track speed.
    const tr = Math.min(1, tracks || 0);
    if (!engine.tracks) engine.tracks = makeLoop('track_loop');
    if (engine.tracks) {
      ramp(engine.tracks.g.gain, tr > 0.03 ? 0.08 + tr * 0.3 : 0);
      ramp(engine.tracks.src.playbackRate, 0.7 + tr * 0.45);
    }
  }

  // rate: 0..1 how fast the turret is traversing.
  function setTurret(rate) {
    if (!ctx || !engine) return;
    if (!turret) turret = makeLoop('turret_loop');
    if (!turret) {
      if (rate > 0 && Math.random() < 0.12) synth.motor();
      return;
    }
    ramp(turret.g.gain, rate > 0 ? 0.08 + rate * 0.08 : 0);
    ramp(turret.src.playbackRate, 0.8 + rate * 0.3);
    ramp(turret.lp.frequency, 1400);
  }

  function setFire(on) {
    if (!ctx || !engine) return;
    if (!fire) fire = makeLoop('fire_loop');
    if (!fire) {
      const now = ctx.currentTime;
      if (on && now > fireFallbackT) { synth.hiss(0.12); fireFallbackT = now + 0.8; }
      return;
    }
    ramp(fire.g.gain, on ? 0.45 : 0);
  }

  function stopEngineOnly() {
    if (!engine) return;
    if (engine.synth) { try { engine.synth.o.stop(); } catch (e) {} }
    else { stopLoop(engine.idle); stopLoop(engine.load); stopLoop(engine.tracks); }
    engine = null;
  }

  // Stops every vehicle loop (death, pause, leaving a match).
  function stopEngine() {
    stopEngineOnly();
    turret = stopLoop(turret);
    fire = stopLoop(fire);
  }

  function setMuted(on) {
    muted = !!on;
    try { localStorage.setItem('steelfury.muted', muted ? '1' : '0'); } catch (e) {}
    if (masterGain) masterGain.gain.value = muted ? 0 : MASTER;
  }

  window.AudioSystem = {
    init, setMuted, isMuted: () => muted, setListener,
    playGunshot, playExplosion, playHit, playRicochet, playAmmoDetonation,
    startEngine, updateEngine, stopEngine, setTurret, setFire,
    playReload, playGunReady, playPickup, playRepair, playExtinguish, playFire,
    playCrewDeath, playWaveAlert, playGameOver,
    playClick, playHover, playAmmoSwitch,
    loaded: () => Object.keys(buffers).length,
  };
})();
