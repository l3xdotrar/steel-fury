// ============================================================
// STEEL FURY — Top-Down Tank Shooter
// Visual overhaul: baked terrain, sprite-cached tanks,
// layered explosions, dynamic lighting, atmospheric FX.
// ============================================================

(function () {
  'use strict';

  const AudioSystem = window.AudioSystem;   // audio.js

  // ============ CANVAS & STATE ============
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const minimap = document.getElementById('minimap');
  const mctx = minimap.getContext('2d');

  // Logical view is 720 px tall; its width follows the window's aspect so nothing
  // is stretched. The backing store is scaled by RS for sharp output on big / HiDPI screens.
  const H = 720;
  let W = 1280, RS = 1;
  function fitCanvas() {
    const vw = window.innerWidth, vh = window.innerHeight;
    W = Math.round(Math.min(1720, Math.max(960, H * vw / vh)));
    const scale = Math.min(vw / W, vh / H);
    RS = Math.min(2, Math.max(1, scale * (window.devicePixelRatio || 1)));
    canvas.width = Math.round(W * RS);
    canvas.height = Math.round(H * RS);
    canvas.style.width = (W * scale) + 'px';
    canvas.style.height = (H * scale) + 'px';
    canvas.style.left = ((vw - W * scale) / 2) + 'px';
    canvas.style.top = ((vh - H * scale) / 2) + 'px';
    if (vignetteLayer) buildVignette();
  }

  let gameRunning = false;
  let gameTime = 0;

  // ============ GAME MODE ============
  // 'single' runs the AI wave-survival loop. 'multi' is host-authoritative PvP
  // (see MULTIPLAYER below). Wave spawning only runs in 'single'.
  const GAME_MODES = { SINGLE: 'single', MULTI: 'multi' };
  let gameMode = null;
  let lastTime = 0;
  let shakeTimer = 0, shakeIntensity = 0;

  // ---- render caches ----
  const spriteCache = {};
  let terrainLayer = null;
  let terrainCtx = null;
  let vignetteLayer = null;
  let smokeSprite = null;
  let glowSprite = null;

  const MAX_PARTICLES = 1500;

  // ============ TANK TYPES ============
  // `pivot` = peak yaw rate (rad/s) for a neutral-steer turn on the spot.
  // `traverse` = turret traverse (rad/s); heavier turrets swing slower.
  // gun.filler / gun.heFiller: TNT-equivalent bursting charge (g) of the APHE and HE rounds.
  // `ammo`: historical stowage split AP / HE. `fuel`: petrol catches fire far more readily than diesel.
  const TANK_TYPES = [
    { id: 'panzer',  name: 'Panzer IV', speed: 2.6, pivot: 2.00, traverse: 2.6, armor: { front: 50, side: 30, rear: 20, turret: 45 }, gun: { caliber: 75, pen: 95, filler: 29, heFiller: 686, reload: 5.0, range: 750 }, size: { w: 32, l: 58 }, turretR: 13, barrel: 38, ammo: { ap: 48, he: 39 }, fuel: 'petrol' },
    { id: 'panther', name: 'Panther',   speed: 2.4, pivot: 1.80, traverse: 2.2, armor: { front: 80, side: 50, rear: 40, turret: 70 }, gun: { caliber: 75, pen: 120, filler: 29, heFiller: 725, reload: 6.5, range: 900 }, size: { w: 40, l: 72 }, turretR: 16, barrel: 54, ammo: { ap: 44, he: 35 }, fuel: 'petrol' },
    { id: 'tiger',   name: 'Tiger I',   speed: 2.0, pivot: 1.55, traverse: 1.8, armor: { front: 100, side: 80, rear: 60, turret: 90 }, gun: { caliber: 88, pen: 145, filler: 109, heFiller: 870, reload: 7.5, range: 1000 }, size: { w: 44, l: 72 }, turretR: 19, barrel: 54, ammo: { ap: 50, he: 42 }, fuel: 'petrol' },
    { id: 't34',     name: 'T-34-85',   speed: 2.5, pivot: 2.15, traverse: 2.4, armor: { front: 45, side: 40, rear: 30, turret: 55 }, gun: { caliber: 85, pen: 105, filler: 64, heFiller: 741, reload: 6.0, range: 800 }, size: { w: 34, l: 66 }, turretR: 15, barrel: 46, ammo: { ap: 34, he: 26 }, fuel: 'diesel' },
    { id: 't44',     name: 'T-44',      speed: 2.7, pivot: 2.05, traverse: 2.3, armor: { front: 70, side: 50, rear: 40, turret: 75 }, gun: { caliber: 85, pen: 115, filler: 64, heFiller: 741, reload: 5.5, range: 850 }, size: { w: 38, l: 64 }, turretR: 16, barrel: 44, ammo: { ap: 32, he: 26 }, fuel: 'diesel' },
    { id: 'is2',     name: 'IS-2',      speed: 2.1, pivot: 1.50, traverse: 1.7, armor: { front: 90, side: 70, rear: 50, turret: 85 }, gun: { caliber: 122, pen: 155, filler: 156, heFiller: 3600, reload: 9.0, range: 1100 }, size: { w: 36, l: 76 }, turretR: 18, barrel: 68, ammo: { ap: 12, he: 16 }, fuel: 'diesel' },
  ];

  // ============ AMMO TYPES ============
  const AMMO_TYPES = {
    AP: { name: 'AP', color: '#ffaa44', penMult: 1.0 },
    HE: { name: 'HE', color: '#ff6633', penMult: 0.35 },
  };

  const WRECK_TIME = 30;       // seconds a singleplayer wreck stays on the field
  const EXT_COOLDOWN = 20;     // seconds before the extinguisher can be used again

  // ============ INTERNAL LAYOUTS ============
  // Crew and module positions modelled on the real vehicles (War Thunder style damage model).
  // Hull entries: x = fraction of half-length (+1 = bow), y = fraction of half-width (+1 = right),
  // hx/hy = half-size in the same fractions. Turret entries use fractions of turretR, x along the gun,
  // and turn with the turret. Crew boxes are a fixed 3.5 px half-size.
  // Ammo racks fill in listed order and empty last-first: the last rack listed is the ready rack.
  const hullM = (id, kind, x, y, hx, hy, cap) => ({ id, kind, f: 'hull', x, y, hx, hy, cap });
  const turM = (id, kind, x, y, hx, hy, cap) => ({ id, kind, f: 'turret', x, y, hx, hy, cap });
  const TRACKS = [hullM('trackL', 'track', 0, -0.93, 0.95, 0.07), hullM('trackR', 'track', 0, 0.93, 0.95, 0.07)];
  const LAYOUTS = {
    // Pz.Kpfw. IV Ausf. H: 5 crew, gearbox in the bow, Maybach HL 120 petrol engine at the rear,
    // fuel under the fighting compartment, ammo in the hull sponsons, beside the radio operator and on the floor.
    panzer: [
      hullM('driver', 'crew', 0.62, -0.45), hullM('radio', 'crew', 0.62, 0.45),
      turM('gunner', 'crew', 0.15, -0.5), turM('loader', 'crew', 0.15, 0.5), turM('commander', 'crew', -0.6, 0),
      hullM('transmission', 'transmission', 0.85, 0, 0.1, 0.4),
      hullM('engine', 'engine', -0.62, 0, 0.25, 0.4),
      hullM('fuel0', 'fuel', -0.3, -0.5, 0.08, 0.22), hullM('fuel1', 'fuel', -0.3, 0.5, 0.08, 0.22),
      hullM('ammo0', 'ammo', 0.08, -0.72, 0.22, 0.15, 30), hullM('ammo1', 'ammo', 0.08, 0.72, 0.22, 0.15, 30),
      hullM('ammo2', 'ammo', 0.38, 0.6, 0.08, 0.18, 15), hullM('ammo3', 'ammo', 0, 0, 0.07, 0.16, 12),
      turM('breech', 'breech', 0.45, 0, 0.3, 0.22), turM('drive', 'drive', 0.05, -0.85, 0.15, 0.12),
      ...TRACKS,
    ],
    // Panther Ausf. A: 5 crew, gearbox between driver and radio operator, HL 230 petrol engine
    // flanked by its fuel tanks, ammo in the long side sponsons.
    panther: [
      hullM('driver', 'crew', 0.62, -0.45), hullM('radio', 'crew', 0.62, 0.45),
      turM('gunner', 'crew', 0.2, -0.5), turM('commander', 'crew', -0.5, -0.45), turM('loader', 'crew', 0.1, 0.55),
      hullM('transmission', 'transmission', 0.68, 0, 0.16, 0.2),
      hullM('engine', 'engine', -0.62, 0, 0.24, 0.32),
      hullM('fuel0', 'fuel', -0.62, -0.64, 0.22, 0.14), hullM('fuel1', 'fuel', -0.62, 0.64, 0.22, 0.14),
      hullM('ammo0', 'ammo', 0.1, -0.74, 0.3, 0.14, 36), hullM('ammo1', 'ammo', 0.1, 0.74, 0.3, 0.14, 36),
      hullM('ammo2', 'ammo', -0.15, 0.35, 0.07, 0.12, 7),
      turM('breech', 'breech', 0.45, 0, 0.32, 0.2), turM('drive', 'drive', 0.1, -0.85, 0.15, 0.1),
      ...TRACKS,
    ],
    // Tiger I: 5 crew, gearbox in the bow, HL 230 petrol engine with fuel tanks either side,
    // ammo in the sponsons, beside the radio operator and under the turret floor.
    tiger: [
      hullM('driver', 'crew', 0.62, -0.45), hullM('radio', 'crew', 0.62, 0.45),
      turM('gunner', 'crew', 0.2, -0.5), turM('commander', 'crew', -0.5, -0.45), turM('loader', 'crew', 0.1, 0.55),
      hullM('transmission', 'transmission', 0.72, 0, 0.16, 0.2),
      hullM('engine', 'engine', -0.62, 0, 0.24, 0.3),
      hullM('fuel0', 'fuel', -0.6, -0.62, 0.24, 0.14), hullM('fuel1', 'fuel', -0.6, 0.62, 0.24, 0.14),
      hullM('ammo0', 'ammo', 0.08, -0.72, 0.3, 0.15, 32), hullM('ammo1', 'ammo', 0.08, 0.72, 0.3, 0.15, 32),
      hullM('ammo2', 'ammo', 0.42, 0.12, 0.08, 0.14, 16), hullM('ammo3', 'ammo', -0.2, 0, 0.08, 0.22, 12),
      turM('breech', 'breech', 0.4, 0, 0.35, 0.22), turM('drive', 'drive', 0.1, -0.85, 0.15, 0.1),
      ...TRACKS,
    ],
    // T-34-85: 5 crew, V-2 diesel and gearbox at the rear, fuel tanks along the hull sides,
    // ammo boxes on the floor, a wall rack and the turret bustle ready rack.
    t34: [
      hullM('driver', 'crew', 0.65, -0.4), hullM('radio', 'crew', 0.65, 0.4),
      turM('commander', 'crew', -0.35, -0.5), turM('gunner', 'crew', 0.25, -0.5), turM('loader', 'crew', 0.1, 0.5),
      hullM('engine', 'engine', -0.45, 0, 0.2, 0.35),
      hullM('transmission', 'transmission', -0.85, 0, 0.1, 0.45),
      hullM('fuel0', 'fuel', 0.05, -0.76, 0.3, 0.12), hullM('fuel1', 'fuel', 0.05, 0.76, 0.3, 0.12),
      hullM('ammo0', 'ammo', 0.05, 0, 0.2, 0.35, 36), hullM('ammo1', 'ammo', 0.3, 0.66, 0.1, 0.12, 8),
      turM('ammo2', 'ammo', -0.78, 0, 0.14, 0.5, 16),
      turM('breech', 'breech', 0.45, 0, 0.3, 0.2), turM('drive', 'drive', 0.1, -0.85, 0.15, 0.1),
      ...TRACKS,
    ],
    // T-44: 4 crew (no hull gunner), transverse V-44 diesel and gearbox at the rear,
    // fuel tank and ammo rack in the bow right of the driver.
    t44: [
      hullM('driver', 'crew', 0.65, -0.45),
      turM('commander', 'crew', -0.35, -0.5), turM('gunner', 'crew', 0.25, -0.5), turM('loader', 'crew', 0.1, 0.5),
      hullM('engine', 'engine', -0.55, 0, 0.14, 0.6),
      hullM('transmission', 'transmission', -0.86, 0, 0.08, 0.45),
      hullM('fuel0', 'fuel', 0.62, 0.45, 0.15, 0.28), hullM('fuel1', 'fuel', -0.25, -0.7, 0.12, 0.14),
      hullM('ammo0', 'ammo', -0.05, 0, 0.12, 0.3, 26), hullM('ammo1', 'ammo', 0.32, 0.55, 0.12, 0.2, 20),
      turM('ammo2', 'ammo', -0.78, 0, 0.14, 0.45, 12),
      turM('breech', 'breech', 0.45, 0, 0.3, 0.2), turM('drive', 'drive', 0.1, -0.85, 0.15, 0.1),
      ...TRACKS,
    ],
    // IS-2: 4 crew, driver on the centreline, V-2IS diesel and gearbox at the rear, four internal
    // fuel tanks, 28 separate-loading rounds: charges along the hull sides, shells in the turret bustle.
    is2: [
      hullM('driver', 'crew', 0.64, 0),
      turM('commander', 'crew', -0.4, -0.5), turM('gunner', 'crew', 0.25, -0.5), turM('loader', 'crew', 0.15, 0.5),
      hullM('engine', 'engine', -0.5, 0, 0.2, 0.32),
      hullM('transmission', 'transmission', -0.86, 0, 0.08, 0.45),
      hullM('fuel0', 'fuel', 0.6, -0.6, 0.12, 0.18), hullM('fuel1', 'fuel', 0.6, 0.6, 0.12, 0.18),
      hullM('fuel2', 'fuel', -0.45, -0.66, 0.18, 0.13), hullM('fuel3', 'fuel', -0.45, 0.66, 0.18, 0.13),
      hullM('ammo0', 'ammo', 0.1, -0.72, 0.25, 0.14, 10), hullM('ammo1', 'ammo', 0.1, 0.72, 0.25, 0.14, 10),
      turM('ammo2', 'ammo', -0.8, 0, 0.14, 0.45, 8),
      turM('breech', 'breech', 0.38, 0, 0.4, 0.25), turM('drive', 'drive', 0.1, -0.85, 0.15, 0.1),
      ...TRACKS,
    ],
  };
  const MOD_HP = { engine: 120, transmission: 100, fuel: 60, ammo: 50, breech: 90, drive: 60, track: 80 };
  const MOD_NAMES = { engine: 'ENGINE', transmission: 'TRANSMISSION', fuel: 'FUEL TANK', ammo: 'AMMO RACK', breech: 'BREECH', drive: 'TURRET DRIVE', track: 'TRACK' };
  const CREW_NAMES = { driver: 'DRIVER', gunner: 'GUNNER', loader: 'LOADER', commander: 'COMMANDER', radio: 'RADIO OP' };
  // War Thunder seat order: a lost seat is taken by the radio operator, then commander, then loader.
  const SEAT_RANK = { driver: 0, gunner: 1, loader: 2, commander: 3, radio: 4 };
  const CREW_SWAP_TIME = 5;

  // ============ ENTITY POOLS ============
  // A single FFA bullet pool. Each shell carries a direct reference to the
  // tank that fired it (ownerTank) and can hit any *other* tank — this is
  // what lets multiplayer PvP work between any number of human tanks,
  // not just "player vs AI enemies" as in the original 1-vs-many model.
  let bullets = [];
  let enemies = [];
  let particles = [];
  let explosions = [];
  let damageNumbers = [];
  let player = null;
  let score = 0;
  let killCount = 0;
  let wave = 1;
  let spawnTimer = 0;

  // ---- Wave state machine ----
  let waveState = 'intermission';   // 'intermission' | 'active'
  let intermissionTimer = 3.0;
  let waveEnemiesRemaining = 0;
  let currentWaveConfig = null;
  let aiSkill = 0.5;                // 0..1, drives enemy accuracy/patience

  // ============ INPUT ============
  const keys = {};
  let mouseX = W / 2, mouseY = H / 2;
  let mouseDown = false;
  let lastFire = 0;

  // ============ CAMERA ============
  const cam = { x: 0, y: 0, bx: 0, by: 0, snap: true };   // bx/by: smoothed position before shake
  const CAM_LOOKAHEAD = 0.25;

  // ============ MAP ============
  const MAP_W = 3000, MAP_H = 3000;
  let obstacles = [];
  let ammoZones = [];

  // ============================================================
  // CANVAS HELPERS
  // ============================================================

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }

  function roundRect(g, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function shade(hex, mult) {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
    r = Math.max(0, Math.min(255, Math.round(r * mult)));
    gg = Math.max(0, Math.min(255, Math.round(gg * mult)));
    b = Math.max(0, Math.min(255, Math.round(b * mult)));
    return `rgb(${r},${gg},${b})`;
  }

  function makeFlashVersion(srcCanvas) {
    const c = makeCanvas(srcCanvas.width, srcCanvas.height);
    const g = c.getContext('2d');
    g.drawImage(srcCanvas, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  function makeDarkVersion(srcCanvas, amount) {
    const c = makeCanvas(srcCanvas.width, srcCanvas.height);
    const g = c.getContext('2d');
    g.drawImage(srcCanvas, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = `rgba(0,0,0,${amount})`;
    g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  // ============================================================
  // TANK PLAN VIEWS — top-down drawings in real metres, from published
  // dimensions and plan drawings (Wikipedia, tanks-encyclopedia, Jentz/Doyle).
  //   Frame: origin = turret ring centre, +x = forward, +y = right side.
  //   F = ring-to-hull-front, len = hull length, wid = width over tracks/skirts.
  //   Each sprite is scaled so hull length == type.size.l (the hitbox length).
  // ============================================================
  const SPRITE_SS = 2;          // supersample: bake at 2x, draw at 1x
  const BARREL_EXAG = 1.5;      // real barrels are ~2px wide at game scale; thicken for legibility
  const PAINT = {
    dunkelgelb: '#a8955f', olivgrun: '#57603d', rotbraun: '#6e4b35',
    soviet4bo: '#535e36', track: '#34302a', rust: '#5a3a26',
  };

  // Mirror a half outline (front to rear, y >= 0) into a closed symmetric polygon.
  function sym(half) {
    return half.map(([x, y]) => [x, -y]).concat(half.slice().reverse());
  }
  function polyM(g, pts) {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
  }
  // Deterministic RNG so every client bakes the same camouflage.
  function seededRng(seed) {
    return () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- detail primitives (metre space; px = one logical pixel in metres) ----
  function seam(g, px, x0, y0, x1, y1) {
    g.lineCap = 'butt';
    g.lineWidth = px * 0.9;
    g.strokeStyle = 'rgba(0,0,0,0.42)';
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    g.lineWidth = px * 0.5;
    g.strokeStyle = 'rgba(255,245,215,0.14)';
    g.beginPath(); g.moveTo(x0 + px * 0.7, y0 + px * 0.7); g.lineTo(x1 + px * 0.7, y1 + px * 0.7); g.stroke();
  }
  function hatchR(g, px, x, y, lx, ly) {
    const x0 = x - lx / 2, y0 = y - ly / 2;
    g.fillStyle = 'rgba(0,0,0,0.08)';
    g.fillRect(x0, y0, lx, ly);
    g.lineWidth = px * 0.9;
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.strokeRect(x0, y0, lx, ly);
    g.strokeStyle = 'rgba(255,245,215,0.18)';
    g.lineWidth = px * 0.5;
    g.beginPath(); g.moveTo(x0 + px, y0 + ly - px); g.lineTo(x0 + px, y0 + px); g.lineTo(x0 + lx - px, y0 + px); g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.45)';  // hinges on the rear edge
    g.fillRect(x0 - px * 0.6, y0 + ly * 0.15, px * 1.4, ly * 0.18);
    g.fillRect(x0 - px * 0.6, y0 + ly * 0.67, px * 1.4, ly * 0.18);
  }
  function hatchC(g, px, x, y, r) {
    const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
    gr.addColorStop(0, 'rgba(255,245,215,0.14)');
    gr.addColorStop(1, 'rgba(0,0,0,0.18)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.lineWidth = px * 0.9;
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.fillRect(x - r - px * 0.5, y - r * 0.2, px * 1.4, r * 0.4);
  }
  function grille(g, px, x, y, lx, ly, alongX) {
    const x0 = x - lx / 2, y0 = y - ly / 2;
    g.fillStyle = 'rgba(10,8,5,0.55)';
    g.fillRect(x0, y0, lx, ly);
    g.lineWidth = px * 0.6;
    g.strokeStyle = 'rgba(255,240,210,0.17)';
    g.beginPath();
    if (alongX) for (let yy = y0 + 0.05; yy < y0 + ly; yy += 0.075) { g.moveTo(x0, yy); g.lineTo(x0 + lx, yy); }
    else for (let xx = x0 + 0.05; xx < x0 + lx; xx += 0.075) { g.moveTo(xx, y0); g.lineTo(xx, y0 + ly); }
    g.stroke();
    g.lineWidth = px * 0.9;
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.strokeRect(x0, y0, lx, ly);
  }
  function fan(g, px, x, y, r) {
    g.fillStyle = 'rgba(10,8,5,0.55)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.lineWidth = px * 0.5;
    g.strokeStyle = 'rgba(255,240,210,0.16)';
    for (let rr = r * 0.35; rr < r; rr += r * 0.3) { g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.stroke(); }
    g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke();
    g.lineWidth = px * 0.9;
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
  }
  function periscope(g, px, x, y, a) {
    g.save(); g.translate(x, y); g.rotate(a || 0);
    g.fillStyle = 'rgba(15,15,15,0.75)';
    g.fillRect(-0.05, -0.09, 0.1, 0.18);
    g.fillStyle = 'rgba(150,190,200,0.45)';
    g.fillRect(0.02, -0.07, px * 0.8, 0.14);
    g.restore();
  }
  function cupola(g, px, x, y, r, n) {
    const gr = g.createRadialGradient(x - r * 0.4, y - r * 0.4, r * 0.1, x, y, r);
    gr.addColorStop(0, 'rgba(255,245,215,0.22)');
    gr.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.lineWidth = px;
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.stroke();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      periscope(g, px, x + Math.cos(a) * r * 0.82, y + Math.sin(a) * r * 0.82, a);
    }
    hatchC(g, px, x, y, r * 0.55);
  }
  function rows(g, px, x0, x1, y, w, pitch) {   // spare track links laid along x
    for (let x = x0; x < x1 - pitch * 0.5; x += pitch) {
      g.fillStyle = '#3b352d';
      g.fillRect(x, y - w / 2, pitch - px * 0.8, w);
      g.fillStyle = 'rgba(190,180,160,0.22)';
      g.fillRect(x + px * 0.4, y - w / 2, pitch * 0.35, w);
    }
  }
  function cylinder(g, x0, x1, y, r0, r1, col, hiMul, loMul) {   // along x, shaded across y
    const r = Math.max(r0, r1);
    const gr = g.createLinearGradient(0, y - r, 0, y + r);
    gr.addColorStop(0, shade(col, hiMul || 1.5));
    gr.addColorStop(0.35, shade(col, 1.15));
    gr.addColorStop(0.7, col);
    gr.addColorStop(1, shade(col, loMul || 0.45));
    g.fillStyle = gr;
    polyM(g, [[x0, y - r0], [x1, y - r1], [x1, y + r1], [x0, y + r0]]);
    g.fill();
  }
  function drum(g, px, x, y, len, r, col) {   // external fuel drum, lying along x
    cylinder(g, x - len / 2, x + len / 2, y, r, r, col);
    g.lineWidth = px * 0.8;
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.strokeRect(x - len / 2, y - r, len, r * 2);
    g.beginPath();
    g.moveTo(x - len * 0.25, y - r); g.lineTo(x - len * 0.25, y + r);
    g.moveTo(x + len * 0.25, y - r); g.lineTo(x + len * 0.25, y + r);
    g.stroke();
  }
  function pipe(g, px, x, y, r) {   // vertical exhaust seen from above
    g.fillStyle = PAINT.rust;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#120d09';
    g.beginPath(); g.arc(x, y, r * 0.55, 0, Math.PI * 2); g.fill();
    g.lineWidth = px * 0.7;
    g.strokeStyle = 'rgba(255,200,150,0.18)';
    g.beginPath(); g.arc(x, y, r * 0.9, Math.PI, Math.PI * 1.6); g.stroke();
  }
  function cable(g, px, x0, x1, y) {   // tow cable, twisted
    g.lineWidth = px * 1.4;
    g.strokeStyle = '#2b2620';
    g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
    g.lineWidth = px * 0.6;
    g.strokeStyle = 'rgba(200,190,170,0.3)';
    g.beginPath();
    for (let x = x0; x < x1; x += 0.08) { g.moveTo(x, y - px * 0.6); g.lineTo(x + 0.04, y + px * 0.6); }
    g.stroke();
  }
  function box(g, px, x, y, lx, ly) {   // painted stowage box (detail pass draws its edges)
    g.lineWidth = px * 0.9;
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.strokeRect(x - lx / 2, y - ly / 2, lx, ly);
    g.fillStyle = 'rgba(255,245,215,0.12)';
    g.fillRect(x - lx / 2, y - ly / 2, lx, px);
  }
  function slope(g, x0, x1, yIn, yOut, alpha) {   // sloped plate: darken toward its outer edge
    const gr = g.createLinearGradient(0, yIn, 0, yOut);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, `rgba(0,0,0,${alpha})`);
    g.fillStyle = gr;
    g.fillRect(Math.min(x0, x1), Math.min(yIn, yOut), Math.abs(x1 - x0), Math.abs(yOut - yIn));
  }

  // ---- per-vehicle specs ----
  //   hull.deck   : symmetric half outline of the upper hull, front to rear
  //   hull.fender : painted mudguard strips over the tracks [x0, x1, yIn, yOut]
  //   hull.skirt  : Schürzen [x0, x1, yIn, yOut, plates]
  //   paint(P,px) : extra painted shapes (boxes, drums) on the paint layer
  //   detail(g,px): plates, hatches, grilles, tools on top of the paint
  const TANK_ART = {
    // Panzer IV Ausf. H: 5.92 x 2.88 m (3.29 m over Schürzen), 40 cm tracks,
    // stepped nose, ring near mid-hull, turret skirts and rear stowage bin.
    panzer: {
      camo: 'german', len: 5.92, F: 2.85, wid: 3.29, trk: { y: 1.24, w: 0.40, pitch: 0.12, drive: 'front' },
      hull: {
        deck: [[2.85, 0.90], [2.40, 0.95], [2.36, 1.06], [-3.02, 1.06], [-3.07, 1.0]],
        fender: [2.95, -3.07, 1.06, 1.46],
        skirt: [1.95, -2.80, 1.50, 1.59, 6],
      },
      paint(P, px) {},
      detail(g, px) {
        seam(g, px, 2.36, -1.06, 2.36, 1.06);
        hatchR(g, px, 2.62, -0.42, 0.28, 0.55);       // brake access hatches
        hatchR(g, px, 2.62, 0.42, 0.28, 0.55);
        for (const s of [-1, 1]) rows(g, px, 2.72, 2.84, 0.5 * s, 0.7, 0.11);
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(2.30, -0.70, 0.08, 0.30);   // driver visor
        hatchC(g, px, 2.32, 0.52, 0.10);                                         // hull MG ball
        cylinder(g, 2.38, 2.62, 0.52, 0.025, 0.02, '#26231f');
        hatchR(g, px, 1.85, -0.56, 0.50, 0.58);       // driver / radio-op roof hatches
        hatchR(g, px, 1.85, 0.56, 0.50, 0.58);
        seam(g, px, -1.05, -1.06, -1.05, 1.06);
        hatchR(g, px, -1.75, -0.44, 1.0, 0.72);       // engine deck covers
        hatchR(g, px, -1.75, 0.44, 1.0, 0.72);
        grille(g, px, -2.62, 0, 0.42, 1.5, false);
        cylinder(g, -3.15, -2.95, -0.2, 0.15, 0.15, PAINT.rust);   // transverse muffler (seen end-on as a drum)
        for (const s of [-1, 1]) for (let x = 2.4; x > -2.8; x -= 0.95) seam(g, px, x, 1.06 * s, x, 1.46 * s);
        cable(g, px, -2.6, 0.9, -1.3);
        g.fillStyle = '#2a2622'; g.fillRect(-2.3, 1.15, 0.9, 0.12);   // jack + shovel
        g.fillRect(0.2, 1.22, 1.1, 0.06);
      },
      turret: {
        body: [[0.95, 0.60], [0.72, 0.86], [-0.88, 0.95], [-0.96, 0.82]],
        bin: [[-0.96, 0.70], [-1.46, 0.70], [-1.52, 0.55]],
        skirt: [[0.45, 1.22], [-1.05, 1.22], [-1.62, 0.98], [-1.72, 0]],
        mantlet: [[1.20, 0.30], [0.92, 0.36]],
        barrel: { x0: 1.18, r0: 0.105, r1: 0.085 }, brake: { len: 0.38, r: 0.17, baffles: 2 },
        detail(g, px) {
          cupola(g, px, -0.62, 0, 0.40, 6);
          hatchC(g, px, 0.42, 0.28, 0.10);            // ventilator
          hatchC(g, px, 0.30, -0.36, 0.07);           // signal port
          for (const s of [-1, 1]) { seam(g, px, 0.1, 0.9 * s, -0.55, 0.92 * s); }   // side door outlines
          seam(g, px, -0.96, -0.70, -0.96, 0.70);
          hatchR(g, px, -1.22, 0, 0.36, 0.9);
        },
      },
    },

    // Panther Ausf. G: 6.87 x 3.42 m over skirts, 66 cm tracks, long 55° glacis,
    // sloped side plates over the tracks, cupola left-rear, Saukopf mantlet.
    panther: {
      camo: 'german', len: 6.87, F: 2.95, wid: 3.42, trk: { y: 1.30, w: 0.66, pitch: 0.15, drive: 'front' },
      hull: {
        deck: [[2.95, 1.40], [2.70, 1.60], [-3.82, 1.60], [-3.92, 1.45]],
        skirt: [1.30, -3.55, 1.64, 1.71, 5],
      },
      paint(P, px) {},
      detail(g, px) {
        const gl = g.createLinearGradient(2.95, 0, 1.55, 0);   // glacis catches the light
        gl.addColorStop(0, 'rgba(255,245,215,0.16)'); gl.addColorStop(1, 'rgba(255,245,215,0.02)');
        g.fillStyle = gl; g.fillRect(1.55, -1.6, 1.4, 3.2);
        seam(g, px, 1.55, -1.60, 1.55, 1.60);
        for (const s of [-1, 1]) { slope(g, 1.55, -3.85, 1.12 * s, 1.60 * s, 0.32); seam(g, px, 1.55, 1.12 * s, -3.85, 1.12 * s); }
        hatchC(g, px, 2.05, 0.66, 0.12);                          // Kugelblende MG
        cylinder(g, 2.12, 2.4, 0.66, 0.03, 0.025, '#26231f');
        hatchR(g, px, 1.12, -0.62, 0.55, 0.52); periscope(g, px, 1.45, -0.62);
        hatchR(g, px, 1.12, 0.62, 0.55, 0.52);  periscope(g, px, 1.45, 0.62);
        seam(g, px, -1.25, -1.12, -1.25, 1.12);
        hatchR(g, px, -2.25, 0, 1.0, 0.72);                       // engine access
        grille(g, px, -1.75, -0.80, 0.62, 0.55, true);
        grille(g, px, -1.75, 0.80, 0.62, 0.55, true);
        fan(g, px, -2.75, -0.80, 0.30); fan(g, px, -2.75, 0.80, 0.30);
        pipe(g, px, -3.82, -0.46, 0.11); pipe(g, px, -3.82, 0.46, 0.11);
        cable(g, px, -3.2, 0.8, -1.38);
        cylinder(g, -2.9, 0.9, 1.40, 0.04, 0.04, '#3a3326');        // barrel cleaning rods
      },
      turret: {
        body: [[1.02, 0.68], [0.92, 0.78], [-1.72, 1.12], [-1.80, 1.0]],
        mantlet: [[1.50, 0.26], [1.40, 0.44], [1.15, 0.55], [0.98, 0.56]],
        barrel: { x0: 1.45, r0: 0.12, r1: 0.09 }, brake: { len: 0.44, r: 0.16, baffles: 2 },
        detail(g, px) {
          seam(g, px, 0.78, -0.78, 0.78, 0.78);
          cupola(g, px, -0.95, -0.62, 0.42, 7);
          periscope(g, px, 0.1, 0.58);
          hatchC(g, px, 0.55, 0.12, 0.09);            // fan
          hatchC(g, px, -1.05, 0.55, 0.12);           // Nahverteidigungswaffe
          hatchC(g, px, -1.62, 0, 0.26);              // rear escape hatch
        },
      },
    },

    // Tiger I (mid): 6.32 x 3.55 m, 72.5 cm tracks, slab-sided superstructure
    // over the tracks, vertical front plate, horseshoe turret with Rommelkiste.
    tiger: {
      camo: 'german', len: 6.32, F: 3.10, wid: 3.55, trk: { y: 1.41, w: 0.725, pitch: 0.13, drive: 'front' },
      hull: {
        deck: [[3.10, 0.90], [2.85, 0.95], [2.85, 1.48], [-3.18, 1.48], [-3.22, 1.42]],
        fender: [3.20, -3.10, 1.48, 1.78],
      },
      paint(P, px) {},
      detail(g, px) {
        seam(g, px, 2.85, -1.48, 2.85, 1.48);
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(2.78, -0.95, 0.09, 0.40);   // driver visor
        hatchC(g, px, 2.82, 0.60, 0.12);
        cylinder(g, 2.9, 3.15, 0.60, 0.03, 0.025, '#26231f');
        rows(g, px, 2.88, 3.06, 0, 1.1, 0.13);
        hatchC(g, px, 2.20, -0.80, 0.33); periscope(g, px, 2.58, -0.80);
        hatchC(g, px, 2.20, 0.80, 0.33);  periscope(g, px, 2.58, 0.80);
        seam(g, px, 1.55, -1.48, 1.55, 1.48);
        seam(g, px, -1.45, -1.48, -1.45, 1.48);
        hatchR(g, px, -2.25, 0, 1.1, 0.80);
        grille(g, px, -1.95, -1.0, 0.85, 0.55, true); grille(g, px, -1.95, 1.0, 0.85, 0.55, true);
        fan(g, px, -2.80, -1.0, 0.28); fan(g, px, -2.80, 1.0, 0.28);
        for (const s of [-1, 1]) {
          g.fillStyle = '#2c2722'; g.fillRect(-3.40, 0.40 * s - 0.17, 0.22, 0.34);   // exhaust guards
          pipe(g, px, -3.30, 0.55 * s, 0.10);
          for (let x = 2.6; x > -3.0; x -= 0.75) seam(g, px, x, 1.48 * s, x, 1.78 * s);
        }
        cable(g, px, -3.0, 1.2, -1.32);
        cylinder(g, -2.8, 1.4, 1.34, 0.04, 0.04, '#3a3326');
      },
      turret: {
        body: [[0.98, 1.0], [0.62, 1.26], [-0.6, 1.32], [-1.28, 1.08], [-1.62, 0.6], [-1.70, 0]],
        bin: [[-1.58, 0.66], [-2.12, 0.66], [-2.18, 0.5]],
        mantlet: [[1.32, 0.88], [0.96, 0.92]],
        barrel: { x0: 1.30, r0: 0.15, r1: 0.11 }, brake: { len: 0.50, r: 0.21, baffles: 2 },
        detail(g, px) {
          hatchC(g, px, 1.40, 0, 0.19);                   // gun boss on mantlet
          g.fillStyle = 'rgba(0,0,0,0.6)';
          g.fillRect(1.28, -0.55, 0.05, 0.12); g.fillRect(1.28, -0.38, 0.05, 0.12);   // binocular sight ports
          cupola(g, px, -0.72, -0.74, 0.42, 7);
          hatchC(g, px, -0.32, 0.66, 0.30);
          hatchC(g, px, 0.55, 0.22, 0.09);
          hatchR(g, px, -1.86, 0, 0.42, 1.18);
        },
      },
    },

    // T-34-85 (1944): 6.10 x 3.00 m, 50 cm Christie tracks, single sloped glacis,
    // sponsons over the tracks, turret well forward, drums on the rear sponsons.
    t34: {
      camo: 'soviet', len: 6.10, F: 2.55, wid: 3.00, trk: { y: 1.25, w: 0.50, pitch: 0.17, drive: 'rear', horns: true },
      hull: {
        deck: [[2.55, 0.92], [2.48, 1.05], [1.55, 1.22], [-3.15, 1.22], [-3.55, 1.00]],
        fender: [2.30, -3.30, 1.22, 1.50],
      },
      paint(P, px) {
        drum(P, px, -1.65, 1.34, 0.85, 0.19, PAINT.soviet4bo);
        drum(P, px, -2.65, 1.34, 0.85, 0.19, PAINT.soviet4bo);
        drum(P, px, -2.15, -1.34, 0.85, 0.19, PAINT.soviet4bo);
        P.fillStyle = PAINT.soviet4bo; P.fillRect(0.4, -1.47, 0.9, 0.24);   // stowage box
      },
      detail(g, px) {
        const gl = g.createLinearGradient(2.55, 0, 1.55, 0);
        gl.addColorStop(0, 'rgba(255,245,215,0.16)'); gl.addColorStop(1, 'rgba(255,245,215,0.02)');
        g.fillStyle = gl; g.fillRect(1.55, -1.22, 1.0, 2.44);
        seam(g, px, 1.55, -1.22, 1.55, 1.22);
        for (const s of [-1, 1]) { slope(g, 1.55, -3.15, 1.0 * s, 1.22 * s, 0.30); seam(g, px, 1.55, 1.0 * s, -3.15, 1.0 * s); }
        hatchR(g, px, 2.02, -0.30, 0.55, 0.50);         // driver hatch
        periscope(g, px, 2.18, -0.42); periscope(g, px, 2.18, -0.18);
        hatchC(g, px, 2.20, 0.56, 0.11);                // DT ball mount
        cylinder(g, 2.27, 2.5, 0.56, 0.025, 0.02, '#26231f');
        hatchC(g, px, 2.32, -0.86, 0.07);               // headlight
        seam(g, px, -1.10, -1.0, -1.10, 1.0);
        hatchR(g, px, -1.70, 0, 0.90, 0.60);
        grille(g, px, -1.70, -0.78, 0.90, 0.30, false); grille(g, px, -1.70, 0.78, 0.90, 0.30, false);
        grille(g, px, -2.70, 0, 0.55, 1.75, false);
        seam(g, px, -3.15, -1.0, -3.15, 1.0);
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(-3.55, -1.0, 0.40, 2.0);   // sloped rear plate
        hatchC(g, px, -3.33, 0, 0.30);
        pipe(g, px, -3.45, -0.72, 0.08); pipe(g, px, -3.45, 0.72, 0.08);
        box(g, px, 0.85, -1.35, 0.9, 0.24);
        rows(g, px, 1.1, 2.0, 1.36, 0.22, 0.17);
        cable(g, px, -2.9, 0.2, -1.12);
      },
      turret: {
        body: [[1.00, 0.72], [0.75, 1.04], [0.2, 1.18], [-0.8, 1.16], [-1.35, 0.94], [-1.60, 0.45], [-1.65, 0]],
        mantlet: [[1.36, 0.38], [1.28, 0.54], [0.98, 0.58]],
        barrel: { x0: 1.32, r0: 0.11, r1: 0.085 }, brake: null,
        cast: true,
        detail(g, px) {
          cupola(g, px, -0.55, -0.62, 0.38, 5);
          hatchC(g, px, -0.52, 0.60, 0.30);
          hatchC(g, px, -1.18, -0.28, 0.15); hatchC(g, px, -1.18, 0.28, 0.15);   // vent domes
          periscope(g, px, 0.40, -0.55); periscope(g, px, 0.40, 0.55);
        },
      },
    },

    // T-44(-85): 6.07 x 3.18 m, low flat-sided hull without sponsons, wide fenders,
    // transverse engine lets the turret sit at mid-hull; no hull MG.
    t44: {
      camo: 'soviet', len: 6.07, F: 3.00, wid: 3.18, trk: { y: 1.34, w: 0.50, pitch: 0.16, drive: 'rear', horns: true },
      hull: {
        deck: [[3.00, 1.02], [2.92, 1.16], [1.95, 1.18], [-2.95, 1.18], [-3.07, 1.10]],
        fender: [2.85, -2.95, 1.18, 1.59],
      },
      paint(P, px) {
        drum(P, px, -1.80, 1.40, 0.80, 0.18, PAINT.soviet4bo);
        drum(P, px, -1.80, -1.40, 0.80, 0.18, PAINT.soviet4bo);
        P.fillStyle = PAINT.soviet4bo;
        P.fillRect(0.3, 1.24, 1.0, 0.30); P.fillRect(0.3, -1.54, 1.0, 0.30);
      },
      detail(g, px) {
        const gl = g.createLinearGradient(3.0, 0, 1.95, 0);
        gl.addColorStop(0, 'rgba(255,245,215,0.16)'); gl.addColorStop(1, 'rgba(255,245,215,0.02)');
        g.fillStyle = gl; g.fillRect(1.95, -1.18, 1.05, 2.36);
        seam(g, px, 1.95, -1.18, 1.95, 1.18);
        hatchR(g, px, 1.55, -0.62, 0.52, 0.50); periscope(g, px, 1.86, -0.62);
        hatchC(g, px, 2.70, -0.90, 0.07); hatchC(g, px, 2.70, 0.90, 0.07);
        seam(g, px, -1.10, -1.18, -1.10, 1.18);
        grille(g, px, -1.55, 0, 0.45, 1.70, true);
        hatchR(g, px, -2.20, 0, 0.60, 1.0);
        grille(g, px, -2.75, 0, 0.30, 2.0, true);
        pipe(g, px, -3.0, -0.85, 0.08); pipe(g, px, -3.0, 0.85, 0.08);
        box(g, px, 0.8, 1.39, 1.0, 0.30); box(g, px, 0.8, -1.39, 1.0, 0.30);
        for (const s of [-1, 1]) rows(g, px, 1.4, 2.6, 1.40 * s, 0.24, 0.16);
        cable(g, px, -2.7, -0.2, -1.05);
      },
      turret: {
        body: [[1.15, 0.64], [0.85, 1.04], [0.1, 1.22], [-0.9, 1.18], [-1.35, 0.90], [-1.50, 0.40], [-1.55, 0]],
        mantlet: [[1.46, 0.38], [1.38, 0.54], [1.10, 0.58]],
        barrel: { x0: 1.42, r0: 0.11, r1: 0.085 }, brake: null,
        cast: true,
        detail(g, px) {
          cupola(g, px, -0.45, -0.62, 0.38, 5);
          hatchC(g, px, -0.42, 0.62, 0.30);
          hatchC(g, px, -1.10, 0.20, 0.15);
          periscope(g, px, 0.45, 0.62);
        },
      },
    },

    // IS-2 (1944, straight glacis): 6.77 x 3.07 m, 65 cm tracks, long engine deck,
    // big cast turret forward of centre, D-25T with double-baffle brake.
    is2: {
      camo: 'soviet', len: 6.77, F: 2.70, wid: 3.07, trk: { y: 1.21, w: 0.65, pitch: 0.16, drive: 'rear', horns: true },
      hull: {
        deck: [[2.70, 0.88], [2.62, 1.04], [1.70, 1.18], [-3.62, 1.18], [-4.07, 1.0]],
        fender: [2.40, -3.85, 1.18, 1.535],
      },
      paint(P, px) {
        drum(P, px, -2.40, 1.36, 0.85, 0.17, PAINT.soviet4bo);
        drum(P, px, -3.35, 1.36, 0.85, 0.17, PAINT.soviet4bo);
        drum(P, px, -2.40, -1.36, 0.85, 0.17, PAINT.soviet4bo);
        P.fillStyle = PAINT.soviet4bo;
        P.fillRect(0.6, 1.22, 1.0, 0.28); P.fillRect(0.6, -1.50, 1.0, 0.28);
      },
      detail(g, px) {
        const gl = g.createLinearGradient(2.70, 0, 1.70, 0);
        gl.addColorStop(0, 'rgba(255,245,215,0.16)'); gl.addColorStop(1, 'rgba(255,245,215,0.02)');
        g.fillStyle = gl; g.fillRect(1.70, -1.18, 1.0, 2.36);
        seam(g, px, 1.70, -1.18, 1.70, 1.18);
        for (const s of [-1, 1]) { slope(g, 1.70, -3.62, 0.98 * s, 1.18 * s, 0.28); seam(g, px, 1.70, 0.98 * s, -3.62, 0.98 * s); }
        g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(2.05, -0.48, 0.12, 0.26);   // driver visor plug
        periscope(g, px, 1.55, -0.45); periscope(g, px, 1.55, -0.20);
        hatchC(g, px, 2.40, -0.82, 0.07); hatchC(g, px, 2.40, 0.82, 0.07);
        seam(g, px, -1.00, -0.98, -1.00, 0.98);
        hatchR(g, px, -1.65, 0, 0.80, 0.80);
        grille(g, px, -1.65, -0.78, 0.80, 0.34, false); grille(g, px, -1.65, 0.78, 0.80, 0.34, false);
        grille(g, px, -2.85, 0, 1.0, 1.85, false);
        seam(g, px, -3.62, -0.98, -3.62, 0.98);
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(-4.05, -1.0, 0.43, 2.0);
        pipe(g, px, -3.85, -0.66, 0.09); pipe(g, px, -3.85, 0.66, 0.09);
        box(g, px, 1.1, 1.36, 1.0, 0.28); box(g, px, 1.1, -1.36, 1.0, 0.28);
        cable(g, px, -3.3, 0.2, -1.08);
      },
      turret: {
        body: [[1.00, 0.84], [0.70, 1.14], [0.0, 1.32], [-0.9, 1.30], [-1.45, 1.04], [-1.75, 0.55], [-1.82, 0]],
        mantlet: [[1.42, 0.42], [1.34, 0.62], [0.98, 0.74]],
        barrel: { x0: 1.40, r0: 0.15, r1: 0.115 }, brake: { len: 0.52, r: 0.20, baffles: 2 },
        cast: true,
        detail(g, px) {
          cupola(g, px, -0.60, -0.76, 0.42, 6);
          hatchC(g, px, -0.50, 0.72, 0.32);
          g.lineWidth = px * 1.2; g.strokeStyle = 'rgba(20,18,15,0.7)';    // DShK ring mount
          g.beginPath(); g.arc(-0.50, 0.72, 0.42, 0, Math.PI * 2); g.stroke();
          hatchC(g, px, -1.38, 0, 0.16);
          periscope(g, px, 0.40, -0.62); periscope(g, px, 0.40, 0.62);
        },
      },
    },
  };

  // Track run seen from above: rounded ends, links with worn highlights.
  function drawTrack(g, px, x0, x1, y, w, trk) {
    g.fillStyle = PAINT.track;
    roundRect(g, x1, y - w / 2, x0 - x1, w, w * 0.32);
    g.fill();
    g.save();
    g.clip();
    for (let x = x1; x < x0; x += trk.pitch) {
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(x, y - w / 2, px * 0.9, w);
      g.fillStyle = 'rgba(175,165,145,0.20)';
      g.fillRect(x + trk.pitch * 0.25, y - w / 2 + px, trk.pitch * 0.4, w - px * 2);
      if (trk.horns && ((x - x1) / trk.pitch | 0) % 2 === 0) {
        g.fillStyle = 'rgba(200,190,170,0.28)';
        g.fillRect(x + trk.pitch * 0.2, y - w * 0.1, trk.pitch * 0.5, w * 0.2);
      }
    }
    g.restore();
    // drive sprocket hub at the driven end
    const sx = trk.drive === 'front' ? x0 - w * 0.4 : x1 + w * 0.4;
    g.fillStyle = '#25221e';
    g.beginPath(); g.arc(sx, y, w * 0.28, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(200,190,170,0.25)';
    g.beginPath(); g.arc(sx, y, w * 0.12, 0, Math.PI * 2); g.fill();
  }

  // Camouflage + weathering, painted only where the paint layer already has paint.
  function camoAndWeather(P, art, rnd, x0, x1, yh) {
    P.save();
    P.globalCompositeOperation = 'source-atop';
    const area = (x1 - x0) * yh * 2;
    if (art.camo === 'german') {
      // late-war three-tone: olive and red-brown blotches over Dunkelgelb
      const n = Math.round(area * 1.2);
      for (let i = 0; i < n; i++) {
        P.fillStyle = i % 2 ? PAINT.olivgrun : PAINT.rotbraun;
        const cx = x0 + rnd() * (x1 - x0), cy = (rnd() * 2 - 1) * yh;
        const r = 0.22 + rnd() * 0.38, k = 7, pts = [];
        for (let j = 0; j < k; j++) {
          const a = (j / k) * Math.PI * 2, rr = r * (0.55 + rnd() * 0.7);
          pts.push([cx + Math.cos(a) * rr * 1.5, cy + Math.sin(a) * rr]);
        }
        P.beginPath();
        P.moveTo((pts[0][0] + pts[k - 1][0]) / 2, (pts[0][1] + pts[k - 1][1]) / 2);
        for (let j = 0; j < k; j++) {
          const p = pts[j], q = pts[(j + 1) % k];
          P.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
        }
        P.fill();
      }
    } else {
      // single-colour 4BO, sun-faded in patches
      for (let i = 0; i < area * 3; i++) {
        P.fillStyle = `rgba(${rnd() < 0.5 ? '120,128,90' : '40,46,26'},0.12)`;
        P.beginPath();
        P.ellipse(x0 + rnd() * (x1 - x0), (rnd() * 2 - 1) * yh, 0.2 + rnd() * 0.5, 0.15 + rnd() * 0.3, rnd() * 3, 0, Math.PI * 2);
        P.fill();
      }
    }
    // dust, chipped paint, grime
    for (let i = 0; i < area * 160; i++) {
      const v = rnd();
      P.fillStyle = v < 0.45 ? 'rgba(160,140,100,0.16)' : v < 0.85 ? 'rgba(20,16,10,0.14)' : 'rgba(225,215,190,0.12)';
      const s = 0.015 + rnd() * 0.04;
      P.fillRect(x0 + rnd() * (x1 - x0), (rnd() * 2 - 1) * yh, s, s);
    }
    // overall light falls from the vehicle's left
    const lg = P.createLinearGradient(0, -yh, 0, yh);
    lg.addColorStop(0, 'rgba(255,245,220,0.10)');
    lg.addColorStop(1, 'rgba(0,0,0,0.16)');
    P.fillStyle = lg;
    P.fillRect(x0, -yh, x1 - x0, yh * 2);
    P.restore();
  }

  // Canvas pair in metre space: main + paint layer, origin at the ring centre.
  function artCanvas(lenRear, lenFront, halfW, k, padPx) {
    const w = (lenRear + lenFront) * k + padPx * 2, h = halfW * 2 * k + padPx * 2;
    const cv = makeCanvas(w * SPRITE_SS, h * SPRITE_SS);
    const pv = makeCanvas(w * SPRITE_SS, h * SPRITE_SS);
    const ox = (lenRear * k + padPx) * SPRITE_SS, oy = cv.height / 2, s = k * SPRITE_SS;
    const g = cv.getContext('2d'), P = pv.getContext('2d');
    g.setTransform(s, 0, 0, s, ox, oy);
    P.setTransform(s, 0, 0, s, ox, oy);
    return { cv, pv, g, P, ox: ox / SPRITE_SS, w, h };
  }
  function stampPaint(a) {
    a.g.save();
    a.g.setTransform(1, 0, 0, 1, 0, 0);
    a.g.drawImage(a.pv, 0, 0);
    a.g.restore();
  }

  // ============================================================
  // SPRITE FACTORY — bake each vehicle once
  // ============================================================
  function buildTankSprites() {
    TANK_TYPES.forEach((type, idx) => {
      const art = TANK_ART[type.id];
      const rnd = seededRng(1000 + idx);
      const k = type.size.l / art.len;          // px per metre
      const px = 1 / k;
      const base = art.camo === 'german' ? PAINT.dunkelgelb : PAINT.soviet4bo;
      const F = art.F, R = art.F - art.len, yh = art.wid / 2;

      // ---------------- HULL ----------------
      // Canvas is centred on the turret ring (the tank's pivot), so it is
      // symmetric front/back around the larger of the two overhangs.
      const reach = Math.max(F, -R) + 0.25;
      const H = artCanvas(reach, reach, yh + 0.05, k, 3);
      const { g, P } = H;
      const hull = art.hull;
      const trk = art.trk;

      for (const s of [-1, 1]) drawTrack(g, px, F + 0.12, R - 0.05, trk.y * s, trk.w, trk);

      P.fillStyle = base;
      polyM(P, sym(hull.deck)); P.fill();
      if (hull.fender) {
        const [fx0, fx1, fyi, fyo] = hull.fender;
        for (const s of [-1, 1]) P.fillRect(fx1, Math.min(fyi * s, fyo * s), fx0 - fx1, fyo - fyi);
      }
      if (hull.skirt) {
        const [sx0, sx1, syi, syo] = hull.skirt;
        for (const s of [-1, 1]) P.fillRect(sx1, Math.min(syi * s, syo * s), sx0 - sx1, syo - syi);
      }
      art.paint(P, px);
      camoAndWeather(P, art, rnd, R, F, yh);
      stampPaint(H);

      // outline for read against terrain
      g.lineWidth = px;
      g.strokeStyle = 'rgba(15,12,8,0.7)';
      polyM(g, sym(hull.deck)); g.stroke();
      if (hull.fender) {
        const [fx0, fx1, fyi, fyo] = hull.fender;
        for (const s of [-1, 1]) {
          g.fillStyle = 'rgba(0,0,0,0.25)';
          g.fillRect(fx1, s > 0 ? fyo - px : -fyo, fx0 - fx1, px);   // fender lip shadow
        }
      }
      if (hull.skirt) {
        const [sx0, sx1, syi, syo, plates] = hull.skirt;
        const step = (sx0 - sx1) / plates;
        for (const s of [-1, 1]) {
          g.fillStyle = 'rgba(0,0,0,0.30)';
          g.fillRect(sx1, Math.min(syi * s, syo * s), sx0 - sx1, px * 0.6);
          for (let i = 1; i < plates; i++) seam(g, px, sx1 + i * step, syi * s, sx1 + i * step, syo * s);
        }
      }
      art.detail(g, px);

      // ---------------- TURRET ----------------
      const T = art.turret;
      const barrelM = type.barrel / k;
      const tRear = Math.max(...T.body.map(p => -p[0]), ...(T.bin || []).map(p => -p[0]), ...(T.skirt || []).map(p => -p[0])) + 0.15;
      const tHalf = Math.max(...T.body.map(p => p[1]), ...(T.skirt || []).map(p => p[1])) + 0.12;
      const TC = artCanvas(tRear, barrelM + 0.1, tHalf, k, 3);
      const tg = TC.g, tP = TC.P;

      // barrel, mantlet, body, bin and skirts all take the vehicle's paint
      const br0 = T.barrel.r0 * BARREL_EXAG, br1 = T.barrel.r1 * BARREL_EXAG;
      const brakeLen = T.brake ? T.brake.len : 0;
      tP.fillStyle = base;
      polyM(tP, [[T.barrel.x0, -br0], [barrelM - brakeLen, -br1], [barrelM - brakeLen, br1], [T.barrel.x0, br0]]);
      tP.fill();
      if (T.bin) { polyM(tP, sym(T.bin)); tP.fill(); }
      polyM(tP, sym(T.body)); tP.fill();
      polyM(tP, sym(T.mantlet)); tP.fill();
      if (T.skirt) {
        tP.lineWidth = 0.11;
        tP.strokeStyle = base;
        tP.beginPath();
        const sk = sym(T.skirt);
        tP.moveTo(sk[0][0], sk[0][1]);
        for (let i = 1; i < sk.length; i++) tP.lineTo(sk[i][0], sk[i][1]);
        tP.stroke();
      }
      camoAndWeather(tP, art, rnd, -tRear, barrelM, tHalf);
      if (T.cast) {   // rough cast-steel texture
        tP.save();
        tP.globalCompositeOperation = 'source-atop';
        for (let i = 0; i < 260; i++) {
          tP.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,245,215,0.07)';
          tP.beginPath();
          tP.arc(-tRear + rnd() * (tRear + 1.2), (rnd() * 2 - 1) * tHalf, 0.02 + rnd() * 0.05, 0, Math.PI * 2);
          tP.fill();
        }
        tP.restore();
      }
      stampPaint(TC);

      // barrel shading + muzzle brake
      const bs = tg.createLinearGradient(0, -br0, 0, br0);
      bs.addColorStop(0, 'rgba(255,245,215,0.30)');
      bs.addColorStop(0.45, 'rgba(255,245,215,0)');
      bs.addColorStop(1, 'rgba(0,0,0,0.45)');
      tg.fillStyle = bs;
      polyM(tg, [[T.barrel.x0, -br0], [barrelM - brakeLen, -br1], [barrelM - brakeLen, br1], [T.barrel.x0, br0]]);
      tg.fill();
      if (T.brake) {
        const bl = T.brake.len, brr = T.brake.r * BARREL_EXAG * 0.8, x0 = barrelM - bl;
        cylinder(tg, x0, barrelM, 0, brr, brr, '#3a3a33');
        tg.fillStyle = 'rgba(0,0,0,0.75)';   // baffle ports
        const seg = bl / (T.brake.baffles * 2 + 1);
        for (let i = 0; i < T.brake.baffles; i++) {
          tg.fillRect(x0 + seg * (1 + i * 2), -brr, seg, brr * 0.55);
          tg.fillRect(x0 + seg * (1 + i * 2), brr * 0.45, seg, brr * 0.55);
        }
      } else {
        tg.fillStyle = 'rgba(0,0,0,0.6)';
        tg.fillRect(barrelM - 0.05, -br1, 0.05, br1 * 2);
      }

      // turret outlines + mantlet relief
      tg.lineWidth = px;
      tg.strokeStyle = 'rgba(15,12,8,0.75)';
      polyM(tg, sym(T.body)); tg.stroke();
      if (T.bin) { polyM(tg, sym(T.bin)); tg.stroke(); }
      const mg = tg.createLinearGradient(0, -0.7, 0, 0.7);
      mg.addColorStop(0, 'rgba(255,245,215,0.18)');
      mg.addColorStop(1, 'rgba(0,0,0,0.30)');
      tg.fillStyle = mg;
      polyM(tg, sym(T.mantlet)); tg.fill(); tg.stroke();
      if (T.skirt) {
        const sk = sym(T.skirt);
        tg.lineWidth = 0.11 + px * 0.8;   // dark rim around the painted skirt band
        tg.strokeStyle = 'rgba(0,0,0,0.45)';
        tg.globalCompositeOperation = 'destination-over';
        tg.beginPath();
        tg.moveTo(sk[0][0], sk[0][1]);
        for (let i = 1; i < sk.length; i++) tg.lineTo(sk[i][0], sk[i][1]);
        tg.stroke();
        tg.globalCompositeOperation = 'source-over';
      }
      // body shading: domed light from front-left
      tg.save();
      polyM(tg, sym(T.body)); tg.clip();
      const tr = Math.max(tRear, tHalf);
      const rg = tg.createRadialGradient(0.3, -0.4, 0.1, 0, 0, tr);
      rg.addColorStop(0, 'rgba(255,245,215,0.12)');
      rg.addColorStop(0.7, 'rgba(0,0,0,0)');
      rg.addColorStop(1, 'rgba(0,0,0,0.28)');
      tg.fillStyle = rg;
      tg.fillRect(-tr, -tr, tr * 2, tr * 2);
      tg.restore();
      T.detail(tg, px);
      // whip antenna base + short bent whip
      tg.fillStyle = '#1d1b18';
      tg.beginPath(); tg.arc(-tRear + 0.45, tHalf - 0.35, 0.06, 0, Math.PI * 2); tg.fill();
      tg.strokeStyle = 'rgba(25,23,20,0.8)';
      tg.lineWidth = px * 0.7;
      tg.beginPath(); tg.moveTo(-tRear + 0.45, tHalf - 0.35); tg.lineTo(-tRear - 0.05, tHalf - 0.2); tg.stroke();

      // ---------------- CACHE ----------------
      spriteCache[type.id] = {
        hull: H.cv,
        hullFlash: makeFlashVersion(H.cv),
        hullWreck: makeDarkVersion(H.cv, 0.72),
        hullShadow: makeDarkVersion(H.cv, 1),
        turret: TC.cv,
        turretFlash: makeFlashVersion(TC.cv),
        turretShadow: makeDarkVersion(TC.cv, 1),
        turretOX: TC.ox,
        hullW: H.w, hullH: H.h,
        turretW: TC.w, turretH: TC.h,
      };
    });
  }

  // Top-down icon of a tank (pointing right), built from the baked sprites. `k` = scale.
  const iconCache = {};
  function tankIconURL(type, k) {
    k = k || 1;
    const key = type.id + '@' + k;
    if (iconCache[key]) return iconCache[key];
    const sp = spriteCache[type.id];
    const left = Math.max(sp.hullW / 2, sp.turretOX);
    const c = makeCanvas((left + Math.max(sp.hullW / 2, sp.turretW - sp.turretOX)) * k, Math.max(sp.hullH, sp.turretH) * k);
    const g = c.getContext('2d');
    g.scale(k, k);
    g.translate(left, c.height / 2 / k);
    g.drawImage(sp.hull, -sp.hullW / 2, -sp.hullH / 2, sp.hullW, sp.hullH);
    g.drawImage(sp.turret, -sp.turretOX, -sp.turretH / 2, sp.turretW, sp.turretH);
    return (iconCache[key] = c.toDataURL());
  }

  // ============================================================
  // ATMOSPHERIC SPRITES
  // ============================================================

  function buildAtmosphericSprites() {
    const s = 96;
    smokeSprite = makeCanvas(s, s);
    let g = smokeSprite.getContext('2d');
    let grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(170,168,162,0.70)');
    grad.addColorStop(0.45, 'rgba(110,108,104,0.34)');
    grad.addColorStop(1, 'rgba(60,58,55,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);

    glowSprite = makeCanvas(s, s);
    g = glowSprite.getContext('2d');
    grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(255,240,190,1)');
    grad.addColorStop(0.25, 'rgba(255,170,70,0.75)');
    grad.addColorStop(0.6, 'rgba(255,90,20,0.28)');
    grad.addColorStop(1, 'rgba(255,60,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
    buildVignette();
  }

  // Screen-space vignette; rebuilt when the window changes shape.
  function buildVignette() {
    vignetteLayer = makeCanvas(W, H);
    const g = vignetteLayer.getContext('2d');
    const grad = g.createRadialGradient(W / 2, H / 2, H * 0.34, W / 2, H / 2, Math.max(W, H) * 0.62);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.7, 'rgba(0,0,0,0.28)');
    grad.addColorStop(1, 'rgba(0,0,0,0.68)');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
  }

  // ============================================================
  // TERRAIN BAKING
  // ============================================================

  function traceRoad(g, ax, ay, bx, by, cpx, cpy) {
    g.beginPath();
    g.moveTo(ax, ay);
    g.quadraticCurveTo(cpx, cpy, bx, by);
  }

  function buildTerrainLayer(towns) {
    terrainLayer = makeCanvas(MAP_W, MAP_H);
    terrainCtx = terrainLayer.getContext('2d');
    const g = terrainCtx;

    // ---- base gradient ----
    const baseGrad = g.createLinearGradient(0, 0, MAP_W, MAP_H);
    baseGrad.addColorStop(0, '#4a4b33');
    baseGrad.addColorStop(0.45, '#52533a');
    baseGrad.addColorStop(1, '#45472f');
    g.fillStyle = baseGrad;
    g.fillRect(0, 0, MAP_W, MAP_H);

    // ---- large soft mottling: steppe grass, dry patches, bare earth ----
    const palette = [
      'rgba(78,88,52,0.50)', 'rgba(62,70,42,0.55)', 'rgba(104,94,64,0.40)',
      'rgba(56,60,40,0.50)', 'rgba(120,108,76,0.28)', 'rgba(70,64,44,0.45)',
      'rgba(90,96,60,0.40)'
    ];
    for (let i = 0; i < 480; i++) {
      const x = Math.random() * MAP_W;
      const y = Math.random() * MAP_H;
      const r = 50 + Math.random() * 240;
      const c = palette[(Math.random() * palette.length) | 0];
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, c);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }

    // ---- ploughed fields: rotated plots with furrow lines ----
    for (let i = 0; i < 26; i++) {
      const fx = Math.random() * MAP_W, fy = Math.random() * MAP_H;
      const fw = 220 + Math.random() * 360, fh = 160 + Math.random() * 260;
      const dry = Math.random() < 0.5;
      g.save();
      g.translate(fx, fy);
      g.rotate((Math.random() - 0.5) * 0.8);
      g.fillStyle = dry ? 'rgba(112,96,62,0.30)' : 'rgba(84,92,50,0.30)';
      g.fillRect(-fw / 2, -fh / 2, fw, fh);
      g.strokeStyle = dry ? 'rgba(60,48,30,0.22)' : 'rgba(44,52,28,0.22)';
      g.lineWidth = 2;
      for (let y = -fh / 2 + 4; y < fh / 2; y += 7) {
        g.beginPath(); g.moveTo(-fw / 2, y); g.lineTo(fw / 2, y); g.stroke();
      }
      g.restore();
    }

    // ---- old shell craters ----
    for (let i = 0; i < 70; i++) {
      const x = Math.random() * MAP_W, y = Math.random() * MAP_H;
      const r = 8 + Math.random() * 18;
      const cg = g.createRadialGradient(x, y, 0, x, y, r * 1.6);
      cg.addColorStop(0, 'rgba(34,28,18,0.55)');
      cg.addColorStop(0.55, 'rgba(58,48,32,0.35)');
      cg.addColorStop(0.7, 'rgba(130,116,84,0.22)'); // thrown-up lip
      cg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = cg;
      g.beginPath(); g.arc(x, y, r * 1.6, 0, Math.PI * 2); g.fill();
    }

    // ---- dirt roads between towns ----
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let i = 0; i < towns.length; i++) {
      for (let j = i + 1; j < towns.length; j++) {
        if (Math.random() > 0.5) continue;
        const a = towns[i], b = towns[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d > 1700) continue;
        const cpx = (a.x + b.x) / 2 + (Math.random() - 0.5) * 340;
        const cpy = (a.y + b.y) / 2 + (Math.random() - 0.5) * 340;

        g.strokeStyle = 'rgba(52,46,32,0.55)';
        g.lineWidth = 76;
        traceRoad(g, a.x, a.y, b.x, b.y, cpx, cpy);
        g.stroke();

        g.strokeStyle = 'rgba(96,84,58,0.62)';
        g.lineWidth = 56;
        traceRoad(g, a.x, a.y, b.x, b.y, cpx, cpy);
        g.stroke();

        g.strokeStyle = 'rgba(122,106,74,0.32)';
        g.lineWidth = 34;
        traceRoad(g, a.x, a.y, b.x, b.y, cpx, cpy);
        g.stroke();

        // wheel ruts
        g.strokeStyle = 'rgba(56,48,32,0.42)';
        g.lineWidth = 5;
        g.setLineDash([18, 14]);
        traceRoad(g, a.x, a.y, b.x, b.y, cpx, cpy);
        g.stroke();
        g.setLineDash([]);
      }
    }

    // ---- gravel specks ----
    for (let i = 0; i < 2600; i++) {
      const x = Math.random() * MAP_W;
      const y = Math.random() * MAP_H;
      const r = 0.6 + Math.random() * 1.7;
      const v = Math.random();
      g.fillStyle = v > 0.6
        ? `rgba(150,142,116,${0.05 + Math.random() * 0.10})`
        : `rgba(20,22,16,${0.06 + Math.random() * 0.12})`;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }

    // ---- grass tufts ----
    g.lineWidth = 1;
    for (let i = 0; i < 3400; i++) {
      const x = Math.random() * MAP_W;
      const y = Math.random() * MAP_H;
      const len = 3 + Math.random() * 6;
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.1;
      const green = 80 + Math.random() * 60;
      g.strokeStyle = `rgba(${Math.round(green * 0.78)},${Math.round(green)},${Math.round(green * 0.48)},${0.10 + Math.random() * 0.18})`;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      g.stroke();
    }

    // ---- subtle grain overlay ----
    const grain = makeCanvas(256, 256);
    const gg = grain.getContext('2d');
    const img = gg.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 14;
    }
    gg.putImageData(img, 0, 0);
    const pat = g.createPattern(grain, 'repeat');
    g.fillStyle = pat;
    g.fillRect(0, 0, MAP_W, MAP_H);

    // ---- map edge darkening ----
    const edge = g.createLinearGradient(0, 0, 0, 220);
    edge.addColorStop(0, 'rgba(0,0,0,0.55)');
    edge.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = edge;
    g.fillRect(0, 0, MAP_W, 220);

    const edge2 = g.createLinearGradient(0, MAP_H, 0, MAP_H - 220);
    edge2.addColorStop(0, 'rgba(0,0,0,0.55)');
    edge2.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = edge2;
    g.fillRect(0, MAP_H - 220, MAP_W, 220);

    const edge3 = g.createLinearGradient(0, 0, 220, 0);
    edge3.addColorStop(0, 'rgba(0,0,0,0.55)');
    edge3.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = edge3;
    g.fillRect(0, 0, 220, MAP_H);

    const edge4 = g.createLinearGradient(MAP_W, 0, MAP_W - 220, 0);
    edge4.addColorStop(0, 'rgba(0,0,0,0.55)');
    edge4.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = edge4;
    g.fillRect(MAP_W - 220, 0, 220, MAP_H);
  }

  // ---- permanent ground decals ----
  function stampScorch(x, y, r, alpha) {
    if (!terrainCtx) return;
    const g = terrainCtx;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(8,6,4,${alpha})`);
    grad.addColorStop(0.45, `rgba(18,13,8,${alpha * 0.6})`);
    grad.addColorStop(0.8, `rgba(28,22,14,${alpha * 0.2})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  function stampTrack(x, y, angle) {
    if (!terrainCtx) return;
    const g = terrainCtx;
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.fillStyle = 'rgba(24,20,14,0.30)';
    g.fillRect(-4, -2, 8, 4);
    g.restore();
  }

  // ============================================================
  // MAP GENERATION
  // ============================================================

  function generateMap() {
    obstacles = [];
    ammoZones = [];
    const towns = [];
    for (let t = 0; t < 6; t++) {
      towns.push({
        x: 300 + Math.random() * (MAP_W - 600),
        y: 300 + Math.random() * (MAP_H - 600),
        size: 150 + Math.random() * 200
      });
    }

    buildTerrainLayer(towns);

    for (const town of towns) {
      const numBuildings = 5 + Math.floor(Math.random() * 8);
      for (let i = 0; i < numBuildings; i++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = Math.random() * town.size;
        const bx = town.x + Math.cos(angle) * dist;
        const by = town.y + Math.sin(angle) * dist;
        const bw = 40 + Math.random() * 80;
        const bh = 40 + Math.random() * 80;
        if (bx > 50 && bx + bw < MAP_W - 50 && by > 50 && by + bh < MAP_H - 50) {
          obstacles.push({
            x: bx - bw / 2, y: by - bh / 2, w: bw, h: bh,
            type: 'building', hp: 800, maxHp: 800, color: '#2a2a2a',
            seed: Math.random() * 1000
          });
        }
      }
    }

    for (let i = 0; i < 34; i++) {
      const rx = 200 + Math.random() * (MAP_W - 400);
      const ry = 200 + Math.random() * (MAP_H - 400);
      const distToCenter = Math.sqrt((rx - MAP_W / 2) ** 2 + (ry - MAP_H / 2) ** 2);
      if (distToCenter > 250) {
        const r = 15 + Math.random() * 30;
        const verts = [];
        const nv = 7 + Math.floor(Math.random() * 4);
        for (let k = 0; k < nv; k++) {
          const a = (k / nv) * Math.PI * 2;
          const rr = r * (0.72 + Math.random() * 0.5);
          verts.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr });
        }
        obstacles.push({ x: rx, y: ry, r, verts, type: 'rock', hp: 500, color: '#4a4a4a' });
      }
    }

    for (let i = 0; i < 4; i++) {
      let zx, zy, valid, attempts = 0;
      do {
        const t1 = towns[Math.floor(Math.random() * towns.length)];
        const t2 = towns[Math.floor(Math.random() * towns.length)];
        if (t1 !== t2) {
          zx = (t1.x + t2.x) / 2 + (Math.random() - 0.5) * 200;
          zy = (t1.y + t2.y) / 2 + (Math.random() - 0.5) * 200;
        } else {
          zx = 400 + Math.random() * (MAP_W - 800);
          zy = 400 + Math.random() * (MAP_H - 800);
        }
        valid = true;
        for (const obs of obstacles) {
          if (obs.type === 'building') {
            const cx = obs.x + obs.w / 2;
            const cy = obs.y + obs.h / 2;
            if (Math.sqrt((zx - cx) ** 2 + (zy - cy) ** 2) < 100) { valid = false; break; }
          }
        }
        attempts++;
      } while (!valid && attempts < 20);
      if (valid && zx > 200 && zx < MAP_W - 200 && zy > 200 && zy < MAP_H - 200) {
        ammoZones.push({
          x: zx, y: zy, radius: 120,
          ammoAP: 15 + Math.floor(Math.random() * 10),
          ammoHE: 6 + Math.floor(Math.random() * 5),
          respawnTimer: 0, active: true, lastPickupTime: 0
        });
      }
    }
    // Stable ids so multiplayer clients can be told which obstacles were destroyed.
    obstacles.forEach((o, i) => { o.oid = i; });
    return towns;
  }

  // True when no obstacle is within `pad` px of (x, y).
  function spotClear(x, y, pad) {
    for (const o of obstacles) {
      if (o.type === 'building') {
        if (x > o.x - pad && x < o.x + o.w + pad && y > o.y - pad && y < o.y + o.h + pad) return false;
      } else if (Math.hypot(x - o.x, y - o.y) < o.r + pad) return false;
    }
    return true;
  }

  // Nearest clear spot to (x, y), searching outward in rings.
  function clearSpotNear(x, y, pad) {
    for (let r = 0; r < 600; r += 40) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const px = clamp(x + Math.cos(a) * r, 80, MAP_W - 80), py = clamp(y + Math.sin(a) * r, 80, MAP_H - 80);
        if (spotClear(px, py, pad)) return { x: px, y: py };
        if (r === 0) break;
      }
    }
    return { x, y };
  }

  // ============ TANK FACTORY ============
  function createTank(type, x, y, angle, isPlayer) {
    const t = typeof type === 'string' ? TANK_TYPES.find(t => t.id === type) : type;

    const decalW = t.size.l + 28;
    const decalH = t.size.w + 28;
    const decalCanvas = makeCanvas(decalW, decalH);
    const decalCtx = decalCanvas.getContext('2d');
    const parts = {}, crew = {};
    for (const m of modsOf(t)) {
      if (m.kind === 'crew') crew[m.id] = { alive: true, hp: 100 };
      else parts[m.id] = { hp: MOD_HP[m.kind], maxHp: MOD_HP[m.kind] };
    }

    return {
      type: t, x, y, angle, turretAngle: angle,
      vx: 0, vy: 0, speed: 0, throttle: 0, steering: 0,
      trackL: 0, trackR: 0,
      isPlayer, turretTargetAngle: angle,
      parts, crew, swap: null,
      engineRunning: true, engineDamage: 0, trackDamage: 0,
      gunBroken: false,
      onFire: false, ammoFire: false, fireTimer: 0, fireAge: 0, extCd: 0,
      wreckT: 0, lastAttacker: null,
      ammoAP: t.ammo.ap, ammoHE: t.ammo.he, maxAP: t.ammo.ap, maxHE: t.ammo.he,
      currentAmmo: 'AP', reloading: false, reloadTimer: 0,
      reloadTime: t.gun.reload, alive: true, deathTimer: 0,
      muzzleFlash: 0, recoilOffset: 0,
      markTimer: 0, hitFlash: 0, engineSmokeTimer: 0,
      decalCanvas, decalCtx, decalW, decalH,
      ai: {
        wanderTimer: 0, fireCooldown: 0,
        aggro: false,
        lastSeenX: 0, lastSeenY: 0, aimTime: 0
      },
    };
  }

  // ============================================================
  // GEOMETRY HELPERS
  // ============================================================

  const { worldToLocal, localToWorld, dirWorldToLocal, dirLocalToWorld, rayOBB, rayCircle, rayAABB } = window.Geom;   // geom.js

  // Layout resolved to hull-local pixels, once per tank type.
  const modCache = {};
  function modsOf(type) {
    if (modCache[type.id]) return modCache[type.id];
    const hl = type.size.l / 2, hw = type.size.w / 2, tr = type.turretR;
    return (modCache[type.id] = LAYOUTS[type.id].map(m => {
      const sx = m.f === 'turret' ? tr : hl, sy = m.f === 'turret' ? tr : hw;
      const crew = m.kind === 'crew';
      return Object.assign({}, m, { x: m.x * sx, y: m.y * sy, hx: crew ? 3.5 : m.hx * sx, hy: crew ? 3.5 : m.hy * sy });
    }));
  }

  // Modules for the current turret angle; turret modules carry their rotation (`rot`).
  function placedMods(tank) {
    const rel = tank.turretAngle - tank.angle, c = Math.cos(rel), s = Math.sin(rel);
    return modsOf(tank.type).map(m => m.f === 'turret'
      ? Object.assign({}, m, { x: m.x * c - m.y * s, y: m.x * s + m.y * c, rot: rel })
      : Object.assign({}, m, { rot: 0 }));
  }

  // Distance along a hull-local ray to a module's box: -1 on a miss, 0 if the ray starts inside.
  function rayMod(ox, oy, dx, dy, m) {
    const c = Math.cos(m.rot), s = Math.sin(m.rot);
    const rx = ox - m.x, ry = oy - m.y;
    const p = [rx * c + ry * s, -rx * s + ry * c], q = [dx * c + dy * s, -dx * s + dy * c], h = [m.hx, m.hy];
    let t0 = -Infinity, t1 = Infinity;
    for (let i = 0; i < 2; i++) {
      if (Math.abs(q[i]) < 1e-9) { if (Math.abs(p[i]) > h[i]) return -1; continue; }
      let a = (-h[i] - p[i]) / q[i], b = (h[i] - p[i]) / q[i];
      if (a > b) { const tmp = a; a = b; b = tmp; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    return t0 > t1 || t1 < 0 ? -1 : Math.max(0, t0);
  }

  // Distance from a point inside the hull box to its wall along a direction.
  function hullExit(ox, oy, dx, dy, hl, hw) {
    let t = Infinity;
    if (dx > 1e-6) t = Math.min(t, (hl - ox) / dx); else if (dx < -1e-6) t = Math.min(t, (-hl - ox) / dx);
    if (dy > 1e-6) t = Math.min(t, (hw - oy) / dy); else if (dy < -1e-6) t = Math.min(t, (-hw - oy) / dy);
    return isFinite(t) && t > 0 ? t : 0;
  }

  const frac = p => Math.max(0, p.hp / p.maxHp);
  const crewAlive = t => Object.values(t.crew).filter(c => c.alive).length;
  const crewFrac = t => crewAlive(t) / Object.keys(t.crew).length;

  // Rounds in one rack, derived from the ammo count: racks fill in listed order.
  function rackRounds(tank, m) {
    let left = tank.ammoAP + tank.ammoHE;
    for (const r of modsOf(tank.type)) {
      if (r.kind !== 'ammo') continue;
      const n = Math.min(left, r.cap);
      if (r.id === m.id) return n;
      left -= n;
    }
    return 0;
  }

  // ============================================================
  // PARTICLE HELPER
  // ============================================================

  function pushParticle(p) {
    if (particles.length < MAX_PARTICLES) particles.push(p);
  }

  // ============ FIRING ============
  function fireShell(tank, targetX, targetY) {
    if (!tank.alive || tank.gunBroken || tank.reloading) return;
    const ammo = AMMO_TYPES[tank.currentAmmo];
    if (ammo.name === 'AP' && tank.ammoAP <= 0) return;
    if (ammo.name === 'HE' && tank.ammoHE <= 0) return;

    if (ammo.name === 'AP') tank.ammoAP--;
    else tank.ammoHE--;

    const fireAngle = tank.turretAngle;
    const dist = Math.sqrt((targetX - tank.x) ** 2 + (targetY - tank.y) ** 2);
    const dispersion = Math.min(0.025 + dist * 0.00003, 0.06);
    const finalAngle = fireAngle + (Math.random() - 0.5) * dispersion;

    const speed = 900;
    const muzzleX = tank.x + Math.cos(finalAngle) * tank.type.barrel;
    const muzzleY = tank.y + Math.sin(finalAngle) * tank.type.barrel;

    const shell = {
      x: muzzleX, y: muzzleY,
      prevX: muzzleX, prevY: muzzleY,
      x0: muzzleX, y0: muzzleY,
      vx: Math.cos(finalAngle) * speed,
      vy: Math.sin(finalAngle) * speed,
      angle: finalAngle,
      ammo: ammo.name,
      type: tank.type,
      caliber: tank.type.gun.caliber,
      maxRange: tank.type.gun.range,
      basePen: tank.type.gun.pen * ammo.penMult,
      pen: tank.type.gun.pen * ammo.penMult,
      filler: ammo.name === 'HE' ? tank.type.gun.heFiller : tank.type.gun.filler,
      splashRadius: ammo.name === 'HE' ? 19 * Math.cbrt(tank.type.gun.heFiller / 100) : 0,
      splashDamage: ammo.name === 'HE' ? 30 + tank.type.gun.heFiller * 0.05 : 0,
      life: tank.type.gun.range / speed,
      color: ammo.color,
      trail: [],
      ricochetCount: 0,
      overPen: 0,
      hitTanks: new Set(),
    };

    shell.ownerTank = tank;
    bullets.push(shell);
    if (isMpHost()) netFx({ k: 'shot', cal: tank.type.gun.caliber, id: tank.netId, x: Math.round(tank.x), y: Math.round(tank.y) });

    tank.muzzleFlash = 8;
    tank.recoilOffset = 10;
    tank.reloading = true;
    tank.reloadTimer = 0;

    // muzzle smoke
    for (let i = 0; i < 16; i++) {
      const sa = finalAngle + (Math.random() - 0.5) * 0.9;
      const ss = 80 + Math.random() * 160;
      pushParticle({
        x: muzzleX, y: muzzleY,
        vx: Math.cos(sa) * ss, vy: Math.sin(sa) * ss,
        life: 0.35 + Math.random() * 0.4, maxLife: 0.75,
        size: 2 + Math.random() * 5,
        color: Math.random() > 0.5 ? '#c8c4bc' : '#8f8b84',
        alpha: 0.75, type: 'smoke', drag: 3.2
      });
    }
    // muzzle sparks
    for (let i = 0; i < 8; i++) {
      const sa = finalAngle + (Math.random() - 0.5) * 1.1;
      const ss = 260 + Math.random() * 320;
      pushParticle({
        x: muzzleX, y: muzzleY,
        vx: Math.cos(sa) * ss, vy: Math.sin(sa) * ss,
        life: 0.12 + Math.random() * 0.18, maxLife: 0.3,
        size: 1.4 + Math.random() * 2,
        color: '#ffd27a', alpha: 1, type: 'spark', drag: 5
      });
    }

    if (tank.isPlayer) { shakeTimer = 12; shakeIntensity = 5; }
    AudioSystem.playGunshot(tank.isPlayer, tank.type.gun.caliber, tank.x, tank.y);
  }

  // ============ EXPLOSION FX ============
  function createExplosion(x, y, radius) {
    explosions.push({
      x, y,
      radius: radius * 0.25,
      maxRadius: radius,
      alpha: 1, life: 0.55, maxLife: 0.55,
      seed: Math.random() * 100,
    });

    stampScorch(x, y, radius * 1.05, 0.55);

    // fire
    const nf = Math.min(26, 8 + Math.floor(radius / 7));
    for (let i = 0; i < nf; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * radius * 3.2;
      pushParticle({
        x, y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.30 + Math.random() * 0.5, maxLife: 0.8,
        size: 3 + Math.random() * 7,
        color: Math.random() > 0.5 ? '#ffb347' : '#ff6a1a',
        alpha: 1, type: 'fire', drag: 2.6
      });
    }
    // smoke
    const ns = Math.min(20, 5 + Math.floor(radius / 11));
    for (let i = 0; i < ns; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 12 + Math.random() * 45;
      pushParticle({
        x: x + (Math.random() - 0.5) * radius * 0.5,
        y: y + (Math.random() - 0.5) * radius * 0.5,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 18,
        life: 0.9 + Math.random() * 1.2, maxLife: 2.1,
        size: radius * 0.16 + Math.random() * radius * 0.16,
        color: '#4a4a4a', alpha: 0.65,
        type: 'smoke', drag: 1.1
      });
    }
    // sparks
    const nsp = Math.min(18, 5 + Math.floor(radius / 10));
    for (let i = 0; i < nsp; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 200 + Math.random() * 380;
      pushParticle({
        x, y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.2 + Math.random() * 0.35, maxLife: 0.55,
        size: 1.2 + Math.random() * 1.8,
        color: '#ffe9a8', alpha: 1, type: 'spark', drag: 3.5
      });
    }

    if (isMpHost()) netFx({ k: 'boom', x: Math.round(x), y: Math.round(y), r: radius });
    AudioSystem.playExplosion(radius / 50, x, y);
    // Shake fades with distance from the local player (0 at 1000px).
    const near = player ? Math.max(0, 1 - Math.hypot(x - player.x, y - player.y) / 1000) : 1;
    if (near > 0.05) {
      shakeTimer = Math.max(shakeTimer, 12);
      shakeIntensity = Math.max(shakeIntensity, radius * 0.10 * near);
    }
  }

  // ============================================================
  // PENETRATION / DAMAGE
  // ============================================================

  const DEG = Math.PI / 180;
  const RICOCHET_ANGLE = 70 * DEG;

  function stampTankDecal(tank, lx, ly, penetrated) {
    const g = tank.decalCtx;
    if (!g) return;
    const dx = lx + tank.decalW / 2;
    const dy = ly + tank.decalH / 2;
    if (dx < 0 || dy < 0 || dx > tank.decalW || dy > tank.decalH) return;

    if (penetrated) {
      const r = 7 + Math.random() * 6;
      const grad = g.createRadialGradient(dx, dy, 0, dx, dy, r);
      grad.addColorStop(0, 'rgba(0,0,0,0.88)');
      grad.addColorStop(0.5, 'rgba(22,12,6,0.55)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.beginPath(); g.arc(dx, dy, r, 0, Math.PI * 2); g.fill();

      g.strokeStyle = 'rgba(0,0,0,0.55)';
      g.lineWidth = 1;
      for (let i = 0; i < 5; i++) {
        const a = Math.random() * Math.PI * 2;
        const len = 5 + Math.random() * 11;
        g.beginPath();
        g.moveTo(dx, dy);
        g.lineTo(dx + Math.cos(a) * len, dy + Math.sin(a) * len);
        g.stroke();
      }
    } else {
      g.fillStyle = 'rgba(28,28,26,0.5)';
      g.beginPath();
      g.arc(dx, dy, 3.5 + Math.random() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Armor maths shared by real shells and the aim reticle's pen indicator.
  // `s` needs caliber, ammo, pen, x0/y0 (firing point) and maxRange. A front or rear
  // hit whose path then crosses the turret is moved onto the turret (mutates `hit`).
  function shotVsArmor(s, tank, hit, udx, udy) {
    let zone = hit.zone;
    let armorValue = zone === 'front' ? tank.type.armor.front : zone === 'rear' ? tank.type.armor.rear : tank.type.armor.side;
    if (zone === 'front' || zone === 'rear') {
      const th = rayCircle(hit.x, hit.y, udx, udy, tank.x, tank.y, tank.type.turretR, 200);
      if (th && th.t > 0.5) {
        zone = 'turret';
        armorValue = tank.type.armor.turret;
        hit.x = th.x; hit.y = th.y;
        hit.nx = th.nx; hit.ny = th.ny;
        const ll = worldToLocal(th.x, th.y, tank.x, tank.y, tank.angle);
        hit.localX = ll.x; hit.localY = ll.y;
      }
    }

    const incidence = Math.acos(Math.max(-1, Math.min(1, -(udx * hit.nx + udy * hit.ny))));
    const overmatch = s.caliber / Math.max(1, armorValue);
    let normReduction = 0;
    if (s.ammo === 'AP') {
      if (overmatch >= 3) normReduction = 8 * DEG;
      else if (overmatch >= 2) normReduction = 4 * DEG;
    }
    const adjIncidence = Math.max(0, incidence - normReduction);
    // Chance this hit glances off (0 below 70 degrees, or when the shell overmatches the plate).
    const t = (adjIncidence - RICOCHET_ANGLE) / (90 * DEG - RICOCHET_ANGLE);
    const ricochetChance = (t <= 0 || overmatch >= 3) ? 0 : Math.min(1, t * t);

    const effectiveArmor = armorValue / Math.max(0.10, Math.cos(adjIncidence));
    const traveled = Math.hypot(hit.x - s.x0, hit.y - s.y0);
    const rangeFactor = Math.max(0.70, 1 - (traveled / s.maxRange) * 0.30);
    return { zone, ricochetChance, effectiveArmor, effectivePen: s.pen * rangeFactor };
  }

  // Tell the shooter how the shot went and the victim where it came from (MP clients via fx).
  const HIT_TEXT = {
    pen: ['PENETRATION', '#ffb347'], nopen: ['NON-PENETRATION', '#cfd6da'],
    rico: ['RICOCHET', '#ffd76a'], kill: ['TARGET DESTROYED', '#ff5a3c'],
  };
  function reportHit(b, tank, r) {
    const o = b.ownerTank;
    if (o && o === player) hitBanner(HIT_TEXT[r][0], HIT_TEXT[r][1], r === 'kill');
    if (o && tank === player) damageFrom(o.x, o.y);
    if (isMpHost() && o) netFx({ k: 'hit', o: o.netId, v: tank.netId, r, ax: Math.round(o.x), ay: Math.round(o.y) });
  }

  function handleSweptHit(b, hit) {
    const tank = hit.tank;
    if (b.ownerTank && b.ownerTank !== tank) tank.lastAttacker = b.ownerTank;

    if (!b.hitTanks) b.hitTanks = new Set();
    b.hitTanks.add(tank);

    const vlen = Math.hypot(b.vx, b.vy) || 1;
    const udx = b.vx / vlen, udy = b.vy / vlen;
    const { ricochetChance, effectiveArmor, effectivePen } = shotVsArmor(b, tank, hit, udx, udy);

    if (Math.random() < ricochetChance) {
      reportHit(b, tank, 'rico');
      handleRicochet(b, hit);
      return;
    }

    const ratio = effectivePen / effectiveArmor;
    const penetrated = ratio > (0.95 + Math.random() * 0.10);

    tank.hitFlash = 1.0;
    stampTankDecal(tank, hit.localX, hit.localY, penetrated);

    reportHit(b, tank, penetrated ? 'pen' : 'nopen');
    if (penetrated) {
      AudioSystem.playHit(true, hit.x, hit.y);
      createExplosion(hit.x, hit.y, 32);
      damageNumbers.push({
        x: tank.x, y: tank.y - 26,
        text: `PEN ${Math.round(effectivePen)}/${Math.round(effectiveArmor)}`,
        life: 1.4, color: '#ff6622', vy: -45, critical: true,
      });

      const continuing = applyPenetration(tank, b, hit, effectivePen, effectiveArmor);

      if (tank.isPlayer) { showDamageFlash(); shakeTimer = 8; shakeIntensity = 4; }
      if (!continuing) b.life = 0;

    } else {
      AudioSystem.playHit(false, hit.x, hit.y);

      // A side hit that fails to penetrate still lands on the running gear.
      if (hit.zone === 'side') {
        hitModule(tank, { id: hit.localY < 0 ? 'trackL' : 'trackR', kind: 'track' }, 30 * b.caliber / 75, 'frag');
      }

      if (b.ammo === 'HE' && b.splashDamage > 0) {
        applySplashDamage(tank, b.splashDamage, hit.x, hit.y);
        createExplosion(hit.x, hit.y, b.splashRadius * 1.5);
        heBlast(b, hit.x, hit.y, tank);
      }

      for (let k = 0; k < 10; k++) {
        const a = Math.atan2(hit.ny, hit.nx) + (Math.random() - 0.5) * 1.3;
        const sp = 120 + Math.random() * 260;
        pushParticle({
          x: hit.x, y: hit.y,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
          life: 0.16 + Math.random() * 0.2, maxLife: 0.36,
          size: 1 + Math.random() * 1.8,
          color: '#ffd9a0', alpha: 1, type: 'spark', drag: 4
        });
      }

      damageNumbers.push({
        x: hit.x, y: hit.y - 15,
        text: `NO PEN ${Math.round(effectivePen)}/${Math.round(effectiveArmor)}`,
        life: 1.0, color: '#ff8866', vy: -30,
      });

      if (tank.isPlayer) { showDamageFlash(); shakeTimer = 8; shakeIntensity = 3; }
      b.life = 0;
    }

    if (tank.alive) checkTankDestruction(tank);
  }

  function handleRicochet(b, hit) {
    const dot = b.vx * hit.nx + b.vy * hit.ny;
    b.vx -= 2 * dot * hit.nx;
    b.vy -= 2 * dot * hit.ny;

    b.pen *= 0.75;

    b.x = hit.x + hit.nx * 3;
    b.y = hit.y + hit.ny * 3;
    b.prevX = b.x; b.prevY = b.y;

    b.trail = [];
    b.ricochetCount++;
    if (b.ricochetCount >= 3) b.life = 0;

    AudioSystem.playRicochet(hit.x, hit.y);

    for (let k = 0; k < 14; k++) {
      const a = Math.atan2(hit.ny, hit.nx) + (Math.random() - 0.5) * 1.6;
      const sp = 160 + Math.random() * 320;
      pushParticle({
        x: hit.x, y: hit.y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.22 + Math.random() * 0.3, maxLife: 0.55,
        size: 1.2 + Math.random() * 2,
        color: '#ffd76a', alpha: 1, type: 'spark', drag: 3.5
      });
    }
    damageNumbers.push({ x: hit.x, y: hit.y - 15, text: 'RICOCHET', life: 0.8, color: '#ffcc44', vy: -30 });
  }

  // Evenly random directions within +-half of a heading.
  const coneAngles = (c, half, n) => Array.from({ length: n }, () => c + (Math.random() * 2 - 1) * half);

  // Player hit analysis (an x-ray inset like War Thunder's hit camera).
  let hitCam = null;
  function xrayLine(xr, ox, oy, dx, dy, len, col) {
    if (xr) xr.segs.push([ox, oy, ox + dx * len, oy + dy * len, col]);
  }

  // Fragments from one point: each flies `len` px (or to the hull wall) and hurts the first
  // three internals it meets, losing strength with each. Tracks sit outside the hull and are skipped.
  function spray(tank, mods, ox, oy, angles, len, dmg, xr) {
    const hl = tank.type.size.l / 2, hw = tank.type.size.w / 2;
    for (const a of angles) {
      const dx = Math.cos(a), dy = Math.sin(a);
      const reach = Math.min(len, hullExit(ox, oy, dx, dy, hl, hw));
      const hits = [];
      for (const m of mods) {
        if (m.kind === 'track') continue;
        const t = rayMod(ox, oy, dx, dy, m);
        if (t >= 0 && t <= reach) hits.push([t, m]);
      }
      hits.sort((p, q) => p[0] - q[0]);
      for (let i = 0; i < Math.min(3, hits.length) && tank.alive; i++) hitModule(tank, hits[i][1], dmg * [1, 0.6, 0.3][i], 'frag');
      xrayLine(xr, ox, oy, dx, dy, hits.length > 2 ? hits[2][0] : reach, 'rgba(255,214,120,0.55)');
    }
  }

  // What happens behind the plate:
  //   1. spall: a cone of armor fragments that grows with calibre;
  //   2. the round itself wrecks every module on its path until its leftover penetration runs out;
  //   3. APHE arms on plates of 15 mm or more and bursts 1.2 m later (HE bursts on the plate):
  //      overpressure (crew only) for charges of 50 g TNT and up, then fragments in every direction, mostly forward;
  //   4. an unarmed or late-fused round that keeps enough penetration leaves through the far wall.
  // Returns true when the shell carries on through the tank.
  function applyPenetration(tank, b, hit, effectivePen, effectiveArmor) {
    const hl = tank.type.size.l / 2, hw = tank.type.size.w / 2;
    const mods = placedMods(tank);
    const vlen = Math.hypot(b.vx, b.vy) || 1;
    const dxw = b.vx / vlen, dyw = b.vy / vlen;
    const d = dirWorldToLocal(dxw, dyw, tank.angle);
    const ex = hit.localX, ey = hit.localY;
    const k = b.caliber / 75;
    const heading = Math.atan2(d.y, d.x);
    const exitT = hullExit(ex, ey, d.x, d.y, hl, hw);
    tank.fragRolled = new Set();
    const xr = b.ownerTank && b.ownerTank === player ? (hitCam = { tank, mods, segs: [], t0: gameTime }) : null;

    spray(tank, mods, ex, ey, coneAngles(heading, 0.35, Math.round(4 + 6 * k)), 30 * k, 22 * Math.pow(k, 1.4), xr);
    if (!tank.alive) return false;

    const fuse = b.ammo === 'HE' ? 2 : (b.filler && effectiveArmor >= 15 ? 1.2 * PX_PER_M : Infinity);
    const path = [];
    for (const m of mods) {
      const t = rayMod(ex, ey, d.x, d.y, m);
      if (t >= 0 && t < Math.min(exitT, fuse)) path.push([t, m]);
    }
    path.sort((p, q) => p[0] - q[0]);
    let residual = effectivePen - effectiveArmor;
    let endT = Math.min(exitT, fuse);
    for (const [t, m] of path) {
      hitModule(tank, m, 180 * k, 'shell');
      if (!tank.alive) return false;
      residual -= m.kind === 'crew' ? 3 : 12;
      if (residual <= 0) { endT = t; break; }
    }
    xrayLine(xr, ex, ey, d.x, d.y, endT, '#ff7a2a');

    if (fuse < Infinity && endT < exitT) {
      const bx = ex + d.x * endT, by = ey + d.y * endT, g = b.filler;
      const w = localToWorld(bx, by, tank.x, tank.y, tank.angle);
      createExplosion(w.x, w.y, 10 + Math.cbrt(g) * 3);
      if (xr) xr.burst = [bx, by];
      const rOp = 1.3 * PX_PER_M * Math.cbrt(g / 30);
      if (g >= 50) {   // overpressure kills crew; it does not set off ammunition
        for (const m of mods) {
          if (m.kind !== 'crew') continue;
          const dist = Math.hypot(m.x - bx, m.y - by);
          if (dist < rOp) hitModule(tank, m, 220 * (1 - dist / rOp), 'burst');
          if (!tank.alive) return false;
        }
      }
      const n = Math.min(60, Math.round(10 + g * 0.22)), fwd = Math.round(n * 0.6);
      spray(tank, mods, bx, by, coneAngles(heading, 1.2, fwd).concat(coneAngles(heading, Math.PI, n - fwd)),
        3 * PX_PER_M * Math.cbrt(g / 30), 60, xr);
      return false;
    }

    if (endT >= exitT && residual > 0 && exitT > 5) {
      const lx = ex + d.x * exitT, ly = ey + d.y * exitT;
      const exitArmor = Math.abs(lx - hl) < 0.6 ? tank.type.armor.front
        : Math.abs(lx + hl) < 0.6 ? tank.type.armor.rear : tank.type.armor.side;
      if (residual > exitArmor * 1.5) {
        const world = localToWorld(lx, ly, tank.x, tank.y, tank.angle);
        b.x = world.x + dxw * 5;
        b.y = world.y + dyw * 5;
        b.prevX = b.x; b.prevY = b.y;
        b.pen = residual * 0.6;
        b.trail = [];
        b.overPen++;
        if (b.overPen > 3) b.life = 0;
        return true;
      }
    }
    return false;
  }

  // One hit on a module or crew member. src: 'shell' (the round itself), 'burst' (explosive
  // filler / overpressure) or 'frag' (spall, fragments, blast on the running gear).
  function hitModule(tank, m, dmg, src) {
    if (!tank.alive) return;
    if (m.kind === 'crew') {
      const c = tank.crew[m.id];
      if (!c.alive) return;
      c.hp -= src === 'shell' ? 999 : dmg;
      if (c.hp <= 0) killCrew(tank, m.id);
      return;
    }
    const p = tank.parts[m.id];
    const wasUp = p.hp > 0;
    if (!wasUp && m.kind === 'fuel') return;   // a destroyed fuel tank is empty: no more fires
    p.hp = Math.max(0, p.hp - dmg);
    const big = src !== 'frag';
    const petrol = tank.type.fuel === 'petrol';
    if (wasUp && p.hp <= 0) tankNote(tank, MOD_NAMES[m.kind] + ' DESTROYED', '#ffaa00');
    if (m.kind === 'ammo') {
      const n = rackRounds(tank, m);
      if (!n) return;   // an empty rack cannot detonate
      const fill = n / m.cap;
      // Fragments get one roll per rack per penetration, however many strike it.
      if (!big) { if (tank.fragRolled.has(m.id)) return; tank.fragRolled.add(m.id); }
      if (Math.random() < (big ? 0.05 + 0.35 * fill : 0.02 + 0.08 * fill)) { destroyTank(tank, 'AMMO RACK DETONATION'); return; }
      if (Math.random() < (big ? 0.35 : 0.12)) igniteTank(tank, 12, true);
    } else if (m.kind === 'fuel') {
      if (p.hp <= 0 && big && petrol && Math.random() < 0.15) { destroyTank(tank, 'FUEL VAPOUR EXPLOSION'); return; }
      if (Math.random() < (petrol ? 1 : 0.3) * (big ? 0.55 : 0.2)) igniteTank(tank, 10);
    } else if (m.kind === 'engine') {
      if (Math.random() < (petrol ? 1 : 0.45) * (wasUp && p.hp <= 0 ? 0.6 : 0.12)) igniteTank(tank, 8);
    }
  }

  function tankNote(tank, text, color) {
    damageNumbers.push({
      x: tank.x + (Math.random() - 0.5) * 24, y: tank.y + (Math.random() - 0.5) * 16,
      text, life: 1.4, color, vy: -28,
    });
  }

  // HE that does not penetrate: the blast only wrecks the track on the near side.
  function applySplashDamage(tank, dmg, x, y) {
    if (!tank.alive || dmg < 5) return;
    const l = worldToLocal(x, y, tank.x, tank.y, tank.angle);
    hitModule(tank, { id: l.y < 0 ? 'trackL' : 'trackR', kind: 'track' }, dmg * 0.8, 'frag');
  }

  // HE blast: hurts every valid target near the burst, falling off with distance.
  function heBlast(b, x, y, skip) {
    if (b.ammo !== 'HE' || !b.splashDamage || !b.targets) return;
    const R = b.splashRadius * 1.5;
    for (const t of b.targets) {
      if (!t.alive || t === skip) continue;
      const d = Math.max(0, Math.hypot(t.x - x, t.y - y) - t.type.size.w / 2);
      if (d >= R) continue;
      if (b.ownerTank && b.ownerTank !== t) t.lastAttacker = b.ownerTank;
      applySplashDamage(t, b.splashDamage * (1 - d / R), x, y);
    }
  }

  // War Thunder rule: a tank with fewer than two crew left is knocked out.
  function checkTankDestruction(tank) {
    if (tank.alive && crewAlive(tank) < 2) destroyTank(tank, 'CREW KNOCKED OUT');
  }

  // Lost driver / gunner / loader / commander seats are refilled from lower-priority crew.
  function updateCrewSwap(tank, dt) {
    const C = tank.crew;
    if (tank.swap) {
      tank.swap.t -= dt;
      if (tank.swap.t > 0) return;
      const { seat, from } = tank.swap;
      tank.swap = null;
      if (C[from].alive && !C[seat].alive) {
        C[seat].alive = true; C[seat].hp = C[from].hp;
        C[from].alive = false; C[from].hp = 0;
        tankNote(tank, `${CREW_NAMES[from]} TAKES ${CREW_NAMES[seat]} SEAT`, '#9fd3ff');
      }
      return;
    }
    const seats = Object.keys(C).sort((a, b) => SEAT_RANK[a] - SEAT_RANK[b]);
    const vacant = seats.find(s => !C[s].alive && s !== 'radio');
    if (!vacant) return;
    const donor = seats.slice().reverse().find(s => C[s].alive && SEAT_RANK[s] > SEAT_RANK[vacant]);
    if (donor) tank.swap = { seat: vacant, from: donor, t: CREW_SWAP_TIME };
  }

  // Fires burn for `secs`; the crew can put one out with the extinguisher (X).
  // `ammo`: burning propellant, which can cook off the remaining ammunition.
  function igniteTank(tank, secs, ammo) {
    if (!tank.alive) return;
    if (ammo) tank.ammoFire = true;
    if (tank.onFire) return;
    tank.onFire = true;
    tank.fireTimer = secs;
    tank.fireAge = 0;
    if (tank === player) AudioSystem.playFire();
  }

  function extinguish(tank) {
    if (!tank.onFire || tank.extCd > 0 || !tank.alive) return;
    tank.onFire = false;
    tank.ammoFire = false;
    tank.extCd = EXT_COOLDOWN;
    if (tank === player) { hitBanner('FIRE EXTINGUISHED', '#9fe8ff'); AudioSystem.playExtinguish(); }
  }

  function destroyTank(tank, cause) {
    if (!tank.alive) return;
    tank.alive = false;
    tank.deathTimer = 2;
    tank.wreckT = WRECK_TIME;
    tank.onFire = false;
    tank.ammoFire = false;
    if (tank === player) AudioSystem.stopEngine();
    const killer = tank.lastAttacker;
    if (killer && killer !== tank) {
      if (killer === player) hitBanner(HIT_TEXT.kill[0], HIT_TEXT.kill[1], true);
      if (isMpHost()) netFx({ k: 'hit', o: killer.netId, r: 'kill' });
    }
    if (/AMMO|FUEL/.test(cause)) {
      AudioSystem.playAmmoDetonation(tank.x, tank.y);
      createExplosion(tank.x, tank.y, 250);
      createExplosion(tank.x + 15, tank.y - 10, 150);
      createExplosion(tank.x - 10, tank.y + 10, 120);
      if (gameMode !== GAME_MODES.MULTI && tank !== player && !tank.killed) { tank.killed = true; score += 200; killCount++; addKillFeed(tank, cause); }
    } else {
      createExplosion(tank.x, tank.y, 180);
      createExplosion(tank.x + (Math.random() - 0.5) * 20, tank.y + (Math.random() - 0.5) * 20, 100);
      if (gameMode !== GAME_MODES.MULTI && tank !== player && !tank.killed) { tank.killed = true; score += 100; killCount++; addKillFeed(tank, cause || 'destroyed'); }
    }
    if (gameMode === GAME_MODES.MULTI) mpRegisterDeath(tank, cause);
  }

  function killCrew(tank, role) {
    if (!tank.crew[role].alive) return;
    tank.crew[role].alive = false;
    tank.crew[role].hp = 0;
    damageNumbers.push({
      x: tank.x + (Math.random() - 0.5) * 20, y: tank.y,
      text: `${CREW_NAMES[role]} KNOCKED OUT`, life: 1.5, color: '#ff4444', vy: -25
    });
    if (tank.isPlayer) AudioSystem.playCrewDeath();
    checkTankDestruction(tank);
    for (let i = 0; i < 5; i++) {
      pushParticle({
        x: tank.x + (Math.random() - 0.5) * 15,
        y: tank.y + (Math.random() - 0.5) * 15,
        vx: (Math.random() - 0.5) * 22, vy: -15 - Math.random() * 22,
        life: 0.8 + Math.random() * 0.5, maxLife: 1.3,
        size: 2 + Math.random() * 3,
        color: '#8b8b8b', alpha: 0.55,
        type: 'smoke', drag: 1.5
      });
    }
  }

  // ============ OBB COLLISION RESOLUTION ============

  // Reusable SAT axes (avoids per-frame allocation).
  const _obbAxes = [
    { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }
  ];

  // Push a tank out of any obstacle it overlaps, using its full
  // oriented bounding box (hull length × width, rotated by tank.angle).
  function resolveTankObstacleCollisions(tank) {
    const hl = tank.type.size.l / 2;      // hull half-length
    const hw = tank.type.size.w / 2;      // hull half-width
    const ca = Math.cos(tank.angle), sa = Math.sin(tank.angle);
    const boundR = Math.sqrt(hl * hl + hw * hw); // bounding-circle radius

    let blocked = false;

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];

      // ---------- BUILDING (OBB vs AABB, SAT) ----------
      if (obs.type === 'building') {
        const bhx = obs.w / 2, bhy = obs.h / 2;
        const bx = obs.x + bhx, by = obs.y + bhy;
        const dx = tank.x - bx, dy = tank.y - by;

        // Broad phase
        if (Math.abs(dx) > bhx + boundR || Math.abs(dy) > bhy + boundR) continue;

        // SAT axes: tank forward, tank right, world X, world Y
        _obbAxes[0].x = ca;  _obbAxes[0].y = sa;
        _obbAxes[1].x = -sa; _obbAxes[1].y = ca;

        let minOverlap = Infinity, mtvX = 0, mtvY = 0;
        let separated = false;

        for (let a = 0; a < 4; a++) {
          const ax = _obbAxes[a];
          // Projection radius of the OBB on this axis
          const rT = hl * Math.abs(ca * ax.x + sa * ax.y)
                  + hw * Math.abs(-sa * ax.x + ca * ax.y);
          // Projection radius of the AABB on this axis
          const rB = bhx * Math.abs(ax.x) + bhy * Math.abs(ax.y);
          const d  = dx * ax.x + dy * ax.y;
          const overlap = rT + rB - Math.abs(d);
          if (overlap <= 0) { separated = true; break; }
          if (overlap < minOverlap) {
            minOverlap = overlap;
            const s = d < 0 ? -1 : 1;
            mtvX = ax.x * s;
            mtvY = ax.y * s;
          }
        }

        if (!separated) {
          tank.x += mtvX * minOverlap;
          tank.y += mtvY * minOverlap;
          blocked = true;
        }

      // ---------- ROCK (OBB vs circle) ----------
      } else {
        const ox = obs.x - tank.x, oy = obs.y - tank.y;
        const br = obs.r + boundR;
        if (ox * ox + oy * oy > br * br) continue; // broad phase

        // Circle centre expressed in the tank's local frame
        const lx =  ox * ca + oy * sa;
        const ly = -ox * sa + oy * ca;

        // Closest point on the OBB (in local frame) to the circle centre
        const cx = Math.max(-hl, Math.min(hl, lx));
        const cy = Math.max(-hw, Math.min(hw, ly));

        const ddx = lx - cx, ddy = ly - cy;
        const dist = Math.sqrt(ddx * ddx + ddy * ddy);
        if (dist >= obs.r) continue;

        let localPushX, localPushY;

        if (dist > 1e-4) {
          // Circle centre is outside the OBB — push the tank directly
          // away from the rock along the closest-point vector.
          const k = (obs.r - dist) / dist;
          localPushX = -ddx * k;
          localPushY = -ddy * k;
        } else {
          // Circle centre is *inside* the OBB — escape along the nearest face.
          const escapeX = hl + obs.r - Math.abs(lx);
          const escapeY = hw + obs.r - Math.abs(ly);
          if (escapeX < escapeY) {
            localPushX = (lx > 0 ? -1 : 1) * escapeX;
            localPushY = 0;
          } else {
            localPushX = 0;
            localPushY = (ly > 0 ? -1 : 1) * escapeY;
          }
        }

        // Convert the local push vector back to world space
        tank.x += localPushX * ca - localPushY * sa;
        tank.y += localPushX * sa + localPushY * ca;
        blocked = true;
      }
    }

    if (blocked) {
      // Bleed off momentum so ramming a wall actually slows the tank
      tank.trackL *= 0.5;
      tank.trackR *= 0.5;
      tank.speed  *= 0.5;
    }
  }

  // Tanks used to drive through each other. Separate every overlapping pair of
  // live hulls (OBB vs OBB, SAT on both tanks' axes), half the push each.
  function resolveTankTankCollisions() {
    const list = [];
    if (player && player.alive) list.push(player);
    for (const e of enemies) if (e.alive) list.push(e);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const reach = (a.type.size.l + b.type.size.l) / 2;
        if (dx * dx + dy * dy > reach * reach) continue;
        const ca = Math.cos(a.angle), sa = Math.sin(a.angle);
        const cb = Math.cos(b.angle), sb = Math.sin(b.angle);
        const axes = [[ca, sa], [-sa, ca], [cb, sb], [-sb, cb]];
        let best = Infinity, mx = 0, my = 0;
        for (const [ux, uy] of axes) {
          const ra = a.type.size.l / 2 * Math.abs(ca * ux + sa * uy) + a.type.size.w / 2 * Math.abs(-sa * ux + ca * uy);
          const rb = b.type.size.l / 2 * Math.abs(cb * ux + sb * uy) + b.type.size.w / 2 * Math.abs(-sb * ux + cb * uy);
          const d = dx * ux + dy * uy;
          const o = ra + rb - Math.abs(d);
          if (o <= 0) { best = 0; break; }
          if (o < best) { best = o; const s = d < 0 ? -1 : 1; mx = ux * s; my = uy * s; }
        }
        if (best <= 0) continue;
        const h = best / 2;
        a.x -= mx * h; a.y -= my * h;
        b.x += mx * h; b.y += my * h;
        a.speed *= 0.8; b.speed *= 0.8;
        a.trackL *= 0.8; a.trackR *= 0.8; b.trackL *= 0.8; b.trackR *= 0.8;
      }
    }
  }

  // ============ PHYSICS ============
  function updateTankPhysics(tank, dt) {
    if (!tank.alive) return;

    updateCrewSwap(tank, dt);

    // ---- condition modifiers, derived from module and crew state every tick ----
    const P = tank.parts, C = tank.crew;
    const drivetrain = Math.min(frac(P.engine), frac(P.transmission));
    tank.engineDamage = 1 - frac(P.engine);
    tank.trackDamage = 1 - Math.min(frac(P.trackL), frac(P.trackR));
    // A broken track, a dead engine or transmission, or no driver immobilises the tank.
    const tracksOut = P.trackL.hp <= 0 || P.trackR.hp <= 0;
    const stalled = drivetrain <= 0 || !C.driver.alive;
    const enginePower = stalled ? 0 : tank.type.speed * (0.35 + 0.65 * drivetrain);
    const trackMult = tracksOut ? 0 : 1 - tank.trackDamage * 0.6;

    const maxTrackSpeed = enginePower * 60 * trackMult;
    const gauge = tank.type.size.w * 0.85;   // track centreline spacing

    // ---- decompose input into forward thrust + yaw demand ----
    //   throttle : +1 fwd  / -1 reverse  → forward track bias
    //   steering : +1 right / -1 left    → differential track bias
    const forward = tank.throttle * maxTrackSpeed;
    const desiredAng = tank.steering * tank.type.pivot;
    const turnBias = desiredAng * gauge * 0.5;

    let leftTarget  = forward + turnBias;
    let rightTarget = forward - turnBias;

    // If the combined command oversaturates a track, scale BOTH tracks
    // down proportionally. This preserves the forward/turn ratio, so
    // turning at speed costs a little velocity instead of gutting it.
    const peak = Math.max(Math.abs(leftTarget), Math.abs(rightTarget));
    if (peak > maxTrackSpeed && peak > 0) {
      const k = maxTrackSpeed / peak;
      leftTarget  *= k;
      rightTarget *= k;
    }

    // ---- track spool inertia (weighty feel) ----
    const spool = Math.min(1, dt * 10);
    tank.trackL += (leftTarget  - tank.trackL) * spool;
    tank.trackR += (rightTarget - tank.trackR) * spool;

    // ---- convert track speeds to hull motion ----
    tank.speed = (tank.trackL + tank.trackR) * 0.5;

    let angVel = (tank.trackL - tank.trackR) / gauge;
    const maxAng = tank.type.pivot
                * (tracksOut ? 0 : 1 - tank.trackDamage * 0.7)
                * (stalled ? 0 : 1);
    if (angVel >  maxAng) angVel =  maxAng;
    if (angVel < -maxAng) angVel = -maxAng;

    tank.angle += angVel * dt;

    tank.vx = Math.cos(tank.angle) * tank.speed;
    tank.vy = Math.sin(tank.angle) * tank.speed;
    tank.x += tank.vx * dt;
    tank.y += tank.vy * dt;
    tank.x = Math.max(40, Math.min(MAP_W - 40, tank.x));
    tank.y = Math.max(40, Math.min(MAP_H - 40, tank.y));

    // Resolve hull-vs-obstacle collisions using the tank's full OBB.
    // Two passes so wedging into a corner resolves cleanly.
    resolveTankObstacleCollisions(tank);
    resolveTankObstacleCollisions(tank);

    // No gunner or a destroyed breech: the gun is out. A damaged breech loads slower.
    tank.gunBroken = P.breech.hp <= 0 || !C.gunner.alive;
    tank.reloadTime = tank.type.gun.reload * (C.loader.alive ? 1 : 2.5) * (1 + (1 - frac(P.breech)) * 0.5);
    // A damaged turret drive traverses slower (down to 35 %); destroyed, or no gunner, it is jammed.
    const ring = P.drive.hp <= 0 ? 0 : 0.35 + 0.65 * frac(P.drive);
    const turretSpeed = tank.type.traverse * ring * (C.gunner.alive ? 1 : 0);
    if (tank.turretTargetAngle !== undefined) {
      let tDiff = tank.turretTargetAngle - tank.turretAngle;
      while (tDiff > Math.PI) tDiff -= Math.PI * 2;
      while (tDiff < -Math.PI) tDiff += Math.PI * 2;
      const maxStep = turretSpeed * dt;
      if (Math.abs(tDiff) < maxStep) tank.turretAngle = tank.turretTargetAngle;
      else tank.turretAngle += Math.sign(tDiff) * maxStep;
      if (tank.isPlayer) tank.turretSlew = Math.abs(tDiff) > 0.02 ? Math.min(1, turretSpeed / 2.6) : 0;
    }

    if (tank.recoilOffset) {
      tank.recoilOffset *= Math.pow(0.02, dt);
      if (tank.recoilOffset < 0.3) tank.recoilOffset = 0;
    }
    if (tank.muzzleFlash > 0) tank.muzzleFlash -= dt * 70;
    if (tank.hitFlash > 0) tank.hitFlash -= dt * 3;

    if (tank.reloading) {
      const before = tank.reloadTimer;
      tank.reloadTimer += dt;
      const ram = Math.max(0.3, tank.reloadTime - 1.4);
      if (tank.isPlayer && before < ram && tank.reloadTimer >= ram) AudioSystem.playReload();
      if (tank.reloadTimer >= tank.reloadTime) {
        tank.reloading = false;
        tank.reloadTimer = 0;
        if (tank.isPlayer) AudioSystem.playGunReady();
      }
    }

    if (tank.extCd > 0) tank.extCd -= dt;
    if (tank.onFire) {
      tank.fireTimer -= dt;
      tank.fireAge += dt;
      P.engine.hp = Math.max(0, P.engine.hp - dt * 3);
      if (Math.random() < 0.5) {
        pushParticle({
          x: tank.x + (Math.random() - 0.5) * 22,
          y: tank.y + (Math.random() - 0.5) * 22,
          vx: (Math.random() - 0.5) * 26, vy: -38 - Math.random() * 45,
          life: 0.5 + Math.random() * 0.6, maxLife: 1.1,
          size: 4 + Math.random() * 7,
          color: Math.random() > 0.5 ? '#ff4400' : '#ffaa00',
          alpha: 0.9, type: 'fire', drag: 1.4
        });
      }
      if (Math.random() < 0.35) {
        pushParticle({
          x: tank.x + (Math.random() - 0.5) * 18,
          y: tank.y + (Math.random() - 0.5) * 18,
          vx: (Math.random() - 0.5) * 18, vy: -30 - Math.random() * 30,
          life: 1.0 + Math.random() * 1.2, maxLife: 2.2,
          size: 8 + Math.random() * 10,
          color: '#3a3a3a', alpha: 0.55,
          type: 'smoke', drag: 1.0
        });
      }
      for (const role in C) {
        if (C[role].alive && Math.random() < dt * 0.25) {
          C[role].hp -= 12;
          if (C[role].hp <= 0) killCrew(tank, role);
        }
      }
      // Burning propellant cooks off the remaining ammunition unless the fire is put out.
      if (tank.alive && tank.ammoFire && tank.ammoAP + tank.ammoHE > 0 && Math.random() < dt * 0.12) destroyTank(tank, 'AMMO COOK-OFF');
      if (tank.fireTimer <= 0) { tank.onFire = false; tank.ammoFire = false; }
    }

    // damaged engine smoke
    if (tank.engineDamage > 0.35 && !tank.onFire) {
      tank.engineSmokeTimer -= dt;
      if (tank.engineSmokeTimer <= 0) {
        tank.engineSmokeTimer = 0.08 + Math.random() * 0.12;
        const back = -tank.type.size.l * 0.5;
        const ex = tank.x + Math.cos(tank.angle) * back;
        const ey = tank.y + Math.sin(tank.angle) * back;
        pushParticle({
          x: ex + (Math.random() - 0.5) * 8,
          y: ey + (Math.random() - 0.5) * 8,
          vx: (Math.random() - 0.5) * 14, vy: -22 - Math.random() * 20,
          life: 0.9 + Math.random() * 0.8, maxLife: 1.8,
          size: 5 + Math.random() * 7,
          color: '#2e2e2e', alpha: 0.5 * tank.engineDamage,
          type: 'smoke', drag: 1.0
        });
      }
    }

    // track marks + dust kicked up by movement
    if (Math.abs(tank.speed) > 26 && terrainCtx) {
      tank.markTimer += dt;
      if (tank.markTimer > 0.055) {
        tank.markTimer = 0;
        const off = tank.type.size.l * 0.34;
        const perp = tank.angle + Math.PI / 2;
        const hwid = tank.type.size.w * 0.55;
        for (const s of [-1, 1]) {
          const mx = tank.x - Math.cos(tank.angle) * off + Math.cos(perp) * hwid * s;
          const my = tank.y - Math.sin(tank.angle) * off + Math.sin(perp) * hwid * s;
          stampTrack(mx, my, tank.angle);
        }
        // dust plume behind
        if (Math.random() < 0.55) {
          const back = -tank.type.size.l * 0.5;
          pushParticle({
            x: tank.x + Math.cos(tank.angle) * back + (Math.random() - 0.5) * 16,
            y: tank.y + Math.sin(tank.angle) * back + (Math.random() - 0.5) * 16,
            vx: (Math.random() - 0.5) * 30 - tank.vx * 0.1,
            vy: (Math.random() - 0.5) * 30 - tank.vy * 0.1,
            life: 0.5 + Math.random() * 0.7, maxLife: 1.2,
            size: 5 + Math.random() * 9,
            color: '#6b6350', alpha: 0.42,
            type: 'smoke', drag: 1.8
          });
        }
      }
    }
  }

  // ============================================================
  // BULLETS — SWEPT RAY MODEL
  // ============================================================

  function updateBullets(dt) {
    // Singleplayer keeps its original rules (player shells hit enemies,
    // enemy shells hit only the player — no AI friendly fire). Multiplayer
    // is free-for-all: every shell can hit any tank except its owner.
    const allTanks = [];
    if (player && player.alive) allTanks.push(player);
    for (const e of enemies) if (e.alive) allTanks.push(e);
    const ffa = gameMode === GAME_MODES.MULTI;

    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      let targets;
      if (ffa) targets = allTanks.filter(t => t !== b.ownerTank);
      else if (b.ownerTank === player) targets = enemies;
      else targets = (player && player.alive) ? [player] : [];
      b.targets = targets;
      updateSingleBullet(b, dt, targets);
      if (b.life <= 0) bullets.splice(i, 1);
    }
    if (ffa) for (const o of obstacles) if (o.hp <= 0) mpDeadObs.add(o.oid);
    obstacles = obstacles.filter(o => o.hp > 0);
  }

  function updateSingleBullet(b, dt, targets) {
    b.prevX = b.x;
    b.prevY = b.y;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.life -= dt;

    b.trail.push({ x: b.x, y: b.y });
    if (b.trail.length > 9) b.trail.shift();

    if (b.life <= 0 || b.x < 0 || b.x > MAP_W || b.y < 0 || b.y > MAP_H) { b.life = 0; return; }

    if (sweepBulletObstacles(b)) return;

    const hit = sweepShellAgainstTanks(b, targets);
    if (hit) handleSweptHit(b, hit);
  }

  function sweepBulletObstacles(b) {
    const dx = b.x - b.prevX, dy = b.y - b.prevY;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return false;
    const udx = dx / len, udy = dy / len;

    let bestT = len + 1;
    let hitObs = null, hitX = 0, hitY = 0;

    for (const obs of obstacles) {
      if (obs.type === 'building') {
        const h = rayAABB(b.prevX, b.prevY, udx, udy, obs.x, obs.y, obs.w, obs.h, len);
        if (h && h.t < bestT) { bestT = h.t; hitObs = obs; hitX = h.x; hitY = h.y; }
      } else {
        const h = rayCircle(b.prevX, b.prevY, udx, udy, obs.x, obs.y, obs.r, len);
        if (h && h.t < bestT) { bestT = h.t; hitObs = obs; hitX = h.x; hitY = h.y; }
      }
    }
    if (!hitObs) return false;

    createExplosion(hitX, hitY, hitObs.type === 'building' ? 30 : 20);
    hitObs.hp -= hitObs.type === 'building' ? 30 : 15;
    heBlast(b, hitX, hitY, null);
    b.x = hitX; b.y = hitY;
    b.life = 0;
    return true;
  }

  function sweepShellAgainstTanks(b, tanks) {
    const dx = b.x - b.prevX, dy = b.y - b.prevY;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    const udx = dx / len, udy = dy / len;

    let best = null;
    for (const tank of tanks) {
      if (!tank.alive) continue;
      if (b.hitTanks && b.hitTanks.has(tank)) continue;
      const halfLen = tank.type.size.l / 2;
      const halfWid = tank.type.size.w / 2;
      const h = rayOBB(b.prevX, b.prevY, udx, udy, tank.x, tank.y, tank.angle, halfLen, halfWid, len);
      if (h && (!best || h.t < best.t)) {
        best = Object.assign({}, h, { tank });
      }
    }
    return best;
  }

  // ============ AI ============
  const AI_SIGHT      = 650;
  const AI_HEARING    = 190;
  const AI_RADIO      = 480;
  const AI_INTEL_MEM  = 6;
  const AI_AGGRO_MEM  = 7;

  function angleDelta(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function hasLineOfSight(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return true;
    const ux = dx / len, uy = dy / len;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (o.type === 'building') {
        if (rayAABB(x1, y1, ux, uy, o.x, o.y, o.w, o.h, len)) return false;
      } else if (rayCircle(x1, y1, ux, uy, o.x, o.y, o.r, len)) return false;
    }
    return true;
  }

  function pathBlocked(tank, angle, dist) {
    const ux = Math.cos(angle), uy = Math.sin(angle);
    const r = tank.type.size.w * 0.55;
    const x1 = tank.x + ux * r, y1 = tank.y + uy * r;
    const x2 = x1 + ux * dist, y2 = y1 + uy * dist;
    if (x2 < 70 || x2 > MAP_W - 70 || y2 < 70 || y2 > MAP_H - 70) return true;

    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (o.type === 'building') {
        if (rayAABB(x1, y1, ux, uy, o.x - r, o.y - r, o.w + r * 2, o.h + r * 2, dist)) return true;
      } else if (rayCircle(x1, y1, ux, uy, o.x, o.y, o.r + r, dist)) return true;
    }

    for (let i = 0; i < enemies.length; i++) {
      const o = enemies[i];
      if (o === tank || !o.alive) continue;
      const ox = o.x - x1, oy = o.y - y1;
      const proj = ox * ux + oy * uy;
      if (proj < 0 || proj > dist) continue;
      const perp = Math.abs(ox * -uy + oy * ux);
      if (perp < r + o.type.size.w * 0.7) return true;
    }
    return false;
  }

  function findAvoidOffset(tank, desired, dist, bias) {
    const s = bias || 1;
    const seq = [
      0,
      0.22 * s, -0.22 * s, 0.45 * s, -0.45 * s, 0.72 * s, -0.72 * s,
      1.05 * s, -1.05 * s, 1.4 * s, -1.4 * s, 1.8 * s, -1.8 * s,
      2.3 * s, -2.3 * s, 2.9 * s, -2.9 * s
    ];
    for (let i = 0; i < seq.length; i++) {
      if (!pathBlocked(tank, desired + seq[i], dist)) return seq[i];
    }
    return Math.PI;
  }

  function friendlyInLine(tank, angle) {
    const ux = Math.cos(angle), uy = Math.sin(angle);
    for (let i = 0; i < enemies.length; i++) {
      const o = enemies[i];
      if (o === tank || !o.alive) continue;
      const ox = o.x - tank.x, oy = o.y - tank.y;
      const proj = ox * ux + oy * uy;
      if (proj < 40 || proj > 700) continue;
      const perp = Math.abs(ox * -uy + oy * ux);
      if (perp < o.type.size.w * 0.75 + 6) return true;
    }
    return false;
  }

  function aiPatrol(tank, dt) {
    const ai = tank.ai;
    const hasIntel = gameTime - (ai.receivedIntel || -999) < AI_INTEL_MEM;

    if (hasIntel) {
      if (ai.wanderTimer <= 0 || !ai._intelTarget) {
        ai.wanderTimer = 2 + Math.random() * 2;
        ai.wanderX = clamp(ai.lastSeenX + (Math.random() - 0.5) * 260, 120, MAP_W - 120);
        ai.wanderY = clamp(ai.lastSeenY + (Math.random() - 0.5) * 260, 120, MAP_H - 120);
        ai.flankAngle = Math.random() * Math.PI * 2;
        ai._intelTarget = true;
      }
    } else {
      if (ai.wanderTimer <= 0) {
        ai.wanderTimer = 4 + Math.random() * 4;
        const a = Math.random() * Math.PI * 2;
        const d = 350 + Math.random() * 550;
        ai.wanderX = clamp(tank.x + Math.cos(a) * d, 120, MAP_W - 120);
        ai.wanderY = clamp(tank.y + Math.sin(a) * d, 120, MAP_H - 120);
        ai.flankAngle = Math.random() * Math.PI * 2;
        ai._intelTarget = false;
      }
    }

    if (Math.hypot(ai.wanderX - tank.x, ai.wanderY - tank.y) < 90) {
      ai.wanderTimer = Math.min(ai.wanderTimer, 0.1);
      ai._intelTarget = false;
    }

    const desired = Math.atan2(ai.wanderY - tank.y, ai.wanderX - tank.x);
    if (ai.avoidTimer <= 0) {
      ai.avoidTimer = 0.12;
      ai.avoidOffset = findAvoidOffset(tank, desired, 130, ai.strafeDir);
    }
    const heading = desired + ai.avoidOffset;
    const turn = angleDelta(heading, tank.angle);
    tank.steering = clamp(turn * 2.2, -1, 1);
    tank.throttle = Math.abs(turn) > 1.6 ? 0.9 : 0.7;

    tank.turretTargetAngle = tank.angle + Math.sin(gameTime * 0.55 + ai.seed) * 0.85;
  }

  function updateAI(tank, dt) {
    if (!tank.alive) return;
    const ai = tank.ai;

    if (!ai._init) {
      ai._init = true;
      ai.flankAngle = Math.random() * Math.PI * 2;
      ai.strafeDir = Math.random() < 0.5 ? -1 : 1;
      ai.seed = Math.random() * 100;
      ai.stuckTimer = 0;
      ai.unstick = 0;
      ai.lastX = tank.x;
      ai.lastY = tank.y;
      ai.avoidTimer = 0;
      ai.avoidOffset = 0;
      ai.aimTime = 0;
      ai.aimError = 0;
      ai.errorTimer = 0;
      ai.lostTimer = 0;
      ai.wanderTimer = 0;
      ai.wanderX = tank.x;
      ai.wanderY = tank.y;
      ai.receivedIntel = -999;
      ai._intelTarget = false;
    }

    if (tank.onFire && tank.fireAge > 2) extinguish(tank);

    if (!player || !player.alive) {
      tank.throttle *= 0.94;
      tank.steering *= 0.9;
      return;
    }

    ai.fireCooldown -= dt;
    ai.reactT = (ai.reactT || 0) - dt;
    ai.wanderTimer -= dt;
    ai.avoidTimer -= dt;
    ai.errorTimer -= dt;

    const dx = player.x - tank.x, dy = player.y - tank.y;
    const dist = Math.hypot(dx, dy) || 1;
    const angTo = Math.atan2(dy, dx);
    const los = dist < 1600 && hasLineOfSight(tank.x, tank.y, player.x, player.y);
    const hullFrac = crewFrac(tank);   // crew left: the AI's sense of how hurt it is
    const canPen = tank.type.gun.pen >= player.type.armor.front * 1.05;

    const sighted = los && dist < AI_SIGHT;
    const heard   = dist < AI_HEARING;

    if (sighted || heard) {
      // Reaction time on first contact, shorter for sharper crews.
      if (!ai.aggro) ai.reactT = (0.9 + Math.random() * 0.8) * (1.4 - aiSkill * 0.6);
      ai.aggro = true;
      ai.lastSeenX = player.x;
      ai.lastSeenY = player.y;
      ai.lostTimer = 0;

      for (let i = 0; i < enemies.length; i++) {
        const ally = enemies[i];
        if (ally === tank || !ally.alive) continue;
        if (Math.hypot(ally.x - tank.x, ally.y - tank.y) < AI_RADIO) {
          ally.ai.lastSeenX = player.x;
          ally.ai.lastSeenY = player.y;
          ally.ai.receivedIntel = gameTime;
        }
      }
    } else if (ai.aggro) {
      ai.lostTimer += dt;
      if (ai.lostTimer > AI_AGGRO_MEM) {
        ai.aggro = false;
        ai._intelTarget = false;
      }
    }

    if (!ai.aggro) { aiPatrol(tank, dt); return; }

    const gunRange = tank.type.gun.range;
    let preferred = Math.min(700, gunRange * 0.55);
    if (hullFrac < 0.35) preferred *= 1.55;
    if (tank.reloading) preferred *= 1.22;
    if (!canPen) preferred = Math.min(preferred, 420);

    let desiredHeading, throttle;
    const aimX = los ? player.x : ai.lastSeenX;
    const aimY = los ? player.y : ai.lastSeenY;

    if (!los) {
      const gx = aimX + Math.cos(ai.flankAngle) * preferred * 0.9;
      const gy = aimY + Math.sin(ai.flankAngle) * preferred * 0.9;
      if (Math.hypot(gx - tank.x, gy - tank.y) < 90) {
        ai.flankAngle += (Math.random() - 0.5) * 2.2;
      }
      desiredHeading = Math.atan2(gy - tank.y, gx - tank.x);
      throttle = 1;
      if (ai.lostTimer > 5) {
        desiredHeading = Math.atan2(aimY - tank.y, aimX - tank.x);
      }

    } else if (hullFrac < 0.28 && dist < 800) {
      desiredHeading = angTo + Math.PI;
      throttle = 1;

    } else {
      const rangeErr = dist - preferred;
      const orbitMag = canPen ? 0.55 : 0.95;
      let base = angTo;

      if (!canPen) {
        const fl = player.angle + ai.strafeDir * Math.PI * 0.5;
        const gx = player.x + Math.cos(fl) * preferred;
        const gy = player.y + Math.sin(fl) * preferred;
        base = Math.atan2(gy - tank.y, gx - tank.x);
      }

      const osc = 0.65 + 0.35 * Math.sin(gameTime * 0.45 + ai.seed);
      desiredHeading = base + ai.strafeDir * orbitMag * osc;

      if (rangeErr > 110) {
        throttle = 1;
        desiredHeading = base + ai.strafeDir * orbitMag * 0.25;
      } else if (rangeErr < -130) {
        throttle = -0.75;
      } else {
        throttle = 0.45;
      }

      if (Math.random() < dt * 0.18) ai.strafeDir *= -1;
    }

    if (ai.avoidTimer <= 0) {
      ai.avoidTimer = 0.1 + Math.random() * 0.06;
      const look = 80 + Math.min(140, Math.abs(tank.speed) * 0.7);
      ai.avoidOffset = findAvoidOffset(tank, desiredHeading, look, ai.strafeDir);
    }
    desiredHeading += ai.avoidOffset;

    const moved = Math.hypot(tank.x - ai.lastX, tank.y - ai.lastY);
    if (moved < 0.35 && Math.abs(tank.throttle) > 0.25) ai.stuckTimer += dt;
    else ai.stuckTimer = Math.max(0, ai.stuckTimer - dt * 2);
    ai.lastX = tank.x; ai.lastY = tank.y;
    if (ai.stuckTimer > 1.3) { ai.unstick = 0.9; ai.stuckTimer = 0; }

    if (ai.unstick > 0) {
      ai.unstick -= dt;
      tank.throttle = -1;
      tank.steering = 1;
    } else {
      const turn = angleDelta(desiredHeading, tank.angle);
      tank.steering = clamp(turn * 2.3, -1, 1);
      tank.throttle = (Math.abs(turn) > 1.9) ? clamp(throttle, 0.55, 1) : clamp(throttle, -1, 1);
    }

    let tx = aimX, ty = aimY;
    if (los) {
      const tof = dist / 900;
      tx = player.x + player.vx * tof;
      ty = player.y + player.vy * tof;
    }

    if (ai.errorTimer <= 0) {
      ai.errorTimer = 0.7 + Math.random() * 1.5;
      // Low-skill AI has noticeably sloppier aim; high-skill AI tightens up.
      const spreadMult = 1.6 - aiSkill * 0.9;
      const spread = Math.min(0.075, ((los ? 0.018 : 0.05) + dist * 0.00003) * spreadMult);
      ai.aimError = (Math.random() - 0.5) * 2 * spread;
    }
    const aimAngle = Math.atan2(ty - tank.y, tx - tank.x) + ai.aimError;
    tank.turretTargetAngle = aimAngle;

    if (!tank.reloading) {
      const wantHE = !canPen && dist < 520 && tank.ammoHE > 0;
      tank.currentAmmo = wantHE ? 'HE' : 'AP';
    }

    const hasAmmo = (tank.currentAmmo === 'AP' && tank.ammoAP > 0) ||
                    (tank.currentAmmo === 'HE' && tank.ammoHE > 0);

    // Fair play: the AI only fires from where the player can see it.
    const visible = tank.x > cam.x - 20 && tank.x < cam.x + W + 20 && tank.y > cam.y - 20 && tank.y < cam.y + H + 20;
    if (los && visible && ai.reactT <= 0 && hasAmmo && !tank.reloading && !tank.gunBroken && ai.fireCooldown <= 0) {
      const diff = Math.abs(angleDelta(tank.turretAngle, aimAngle));
      const tol = clamp(0.015 + dist * 0.000055, 0.02, 0.09) * (0.85 + aiSkill * 0.5);

      if (diff < tol) ai.aimTime += dt;
      else ai.aimTime = 0;

      // Skilled AI needs less time on target before pulling the trigger.
      const needed = (0.22 + Math.min(0.5, dist / 1600) + (1 - hullFrac) * 0.2)
                   * (1.4 - aiSkill * 0.4);

      if (ai.aimTime >= needed && !friendlyInLine(tank, tank.turretAngle)) {
        fireShell(tank, tx, ty);
        ai.fireCooldown = tank.reloadTime + 0.35 + Math.random() * 1.6;
        ai.aimTime = 0;
      }
    } else {
      ai.aimTime = 0;
    }
  }

  // ============ TANK CONTROLS ============
  // Input is a plain object so the same code drives the local player, AI-free
  // remote players on a multiplayer host, and (via the network) other clients:
  //   { up, down, left, right, tx, ty, fire, rep, ext, ammo }
  // tx/ty are the world-space cursor position.
  const IDLE_INPUT = { up: false, down: false, left: false, right: false, tx: 0, ty: 0, fire: false, rep: false, ext: false, ammo: null };
  let wantAmmo = null;   // multiplayer client: ammo type the player last selected

  function collectLocalInput() {
    return {
      up: !!(keys['KeyW'] || keys['ArrowUp']),
      down: !!(keys['KeyS'] || keys['ArrowDown']),
      left: !!(keys['KeyA'] || keys['ArrowLeft']),
      right: !!(keys['KeyD'] || keys['ArrowRight']),
      tx: mouseX + cam.x,
      ty: mouseY + cam.y,
      fire: mouseDown,
      rep: !!keys['KeyF'],
      ext: !!keys['KeyX'],
      ammo: wantAmmo,
    };
  }

  function applyTankControls(tank, input, dt) {
    if (!tank.alive) return;
    tank.turretTargetAngle = Math.atan2(input.ty - tank.y, input.tx - tank.x);
    if (input.ammo === 'AP' || input.ammo === 'HE') tank.currentAmmo = input.ammo;

    if (input.up) tank.throttle = 1;
    else if (input.down) tank.throttle = -0.5;
    else tank.throttle *= 0.9;

    if (input.left) tank.steering = -1;
    else if (input.right) tank.steering = 1;
    else tank.steering *= 0.85;

    if (input.fire && !tank.reloading && !tank.gunBroken && !input.rep) {
      fireShell(tank, input.tx, input.ty);
    }

    if (input.ext) extinguish(tank);
    if (input.rep && Math.abs(tank.speed) < 5) repairTank(tank, dt);

    if (Math.abs(tank.speed) < 5) {
      for (const zone of ammoZones) {
        if (!zone.active) continue;   // respawns tick in updateAmmoZoneTimers
        const zdx = tank.x - zone.x;
        const zdy = tank.y - zone.y;
        const dist = Math.sqrt(zdx * zdx + zdy * zdy);
        if (dist < zone.radius + 20) {
          if ((zone.ammoAP > 0 || zone.ammoHE > 0) && gameTime > (zone.lastPickupTime || 0) + 3) {
            const apGain = Math.min(1, zone.ammoAP, tank.maxAP - tank.ammoAP);
            const heGain = Math.min(1, zone.ammoHE, tank.maxHE - tank.ammoHE);
            if (apGain > 0 || heGain > 0) {
              tank.ammoAP += apGain;
              tank.ammoHE += heGain;
              zone.ammoAP -= apGain;
              zone.ammoHE -= heGain;
              zone.lastPickupTime = gameTime;
              if (zone.ammoAP <= 0 && zone.ammoHE <= 0) {
                zone.active = false;
                zone.respawnTimer = 60;
              }
              if (tank.isPlayer) AudioSystem.playPickup();
              damageNumbers.push({
                x: tank.x, y: tank.y - 30,
                text: `+${apGain}AP +${heGain}HE`, life: 2.0, color: '#66ff66', vy: -20
              });
            }
          }
          break;
        }
      }
    }

    updateTankPhysics(tank, dt);
  }

  function updateAmmoZoneTimers(dt) {
    for (const zone of ammoZones) {
      if (zone.active) continue;
      zone.respawnTimer -= dt;
      if (zone.respawnTimer <= 0) {
        zone.active = true;
        zone.ammoAP = 20 + Math.floor(Math.random() * 10);
        zone.ammoHE = 8 + Math.floor(Math.random() * 5);
      }
    }
  }

  // ============ PLAYER UPDATE ============
  function updatePlayer(dt) {
    if (!player || !player.alive) { AudioSystem.stopEngine(); return; }
    applyTankControls(player, collectLocalInput(), dt);
    if (!player.alive) { AudioSystem.stopEngine(); return; }
    const top = player.type.speed * 60;
    AudioSystem.startEngine();
    AudioSystem.updateEngine(player.speed / top, player.throttle,
      (Math.abs(player.trackL || 0) + Math.abs(player.trackR || 0)) / (2 * top));
    AudioSystem.setTurret(player.turretSlew || 0);
    AudioSystem.setFire(player.onFire);
  }

  function repairTank(tank, dt) {
    const repairRate = 8 * dt;
    let totalRepaired = 0;
    for (const part in tank.parts) {
      const p = tank.parts[part];
      if (p.hp < p.maxHp) {
        const before = p.hp;
        p.hp = Math.min(p.maxHp, p.hp + repairRate);
        totalRepaired += p.hp - before;
      }
    }
    for (const role in tank.crew) {
      if (!tank.crew[role].alive && Math.random() < dt * 0.1) {
        tank.crew[role].alive = true;
        tank.crew[role].hp = 100;
        damageNumbers.push({
          x: tank.x, y: tank.y - 20,
          text: `${CREW_NAMES[role]} RECOVERED`, life: 1.5, color: '#66ff66', vy: -25
        });
      }
    }

    // repair sparks
    if (totalRepaired > 0.4 && Math.random() < 0.5) {
      pushParticle({
        x: tank.x + (Math.random() - 0.5) * 34,
        y: tank.y + (Math.random() - 0.5) * 34,
        vx: (Math.random() - 0.5) * 60,
        vy: -40 - Math.random() * 60,
        life: 0.25 + Math.random() * 0.3, maxLife: 0.55,
        size: 1.2 + Math.random() * 1.6,
        color: '#9fe8ff', alpha: 1, type: 'spark', drag: 3
      });
    }
    if (totalRepaired > 0.5 && Math.random() < dt * 2.5) AudioSystem.playRepair();
  }

  // ============ CAMERA ============
  // Smoothed follow with a look-ahead toward the cursor, so you see more of where you aim.
  function updateCamera(dt) {
    if (!player) return;
    AudioSystem.setListener(player.x, player.y);
    const tx = player.x - W / 2 + (mouseX - W / 2) * CAM_LOOKAHEAD;
    const ty = player.y - H / 2 + (mouseY - H / 2) * CAM_LOOKAHEAD;
    if (cam.snap || Math.hypot(tx - cam.bx, ty - cam.by) > 700) { cam.bx = tx; cam.by = ty; cam.snap = false; }
    const k = 1 - Math.exp(-dt * 7);
    cam.bx += (tx - cam.bx) * k;
    cam.by += (ty - cam.by) * k;
    cam.x = cam.bx;
    cam.y = cam.by;

    if (shakeTimer > 0) {
      shakeTimer -= dt * 60;
      const k = Math.max(0, shakeTimer / 12);
      cam.x += (Math.random() - 0.5) * shakeIntensity * k;
      cam.y += (Math.random() - 0.5) * shakeIntensity * k;
    }

    cam.x = Math.max(0, Math.min(MAP_W - W, cam.x));
    cam.y = Math.max(0, Math.min(MAP_H - H, cam.y));
  }

  // ============================================================
  // RENDERING
  // ============================================================

  function drawTerrain() {
    if (!terrainLayer) {
      ctx.fillStyle = '#1a1e12';
      ctx.fillRect(0, 0, W, H);
      return;
    }
    const sx = Math.max(0, Math.floor(cam.x));
    const sy = Math.max(0, Math.floor(cam.y));
    const sw = Math.min(W + 2, MAP_W - sx);
    const sh = Math.min(H + 2, MAP_H - sy);
    if (sw <= 0 || sh <= 0) return;
    ctx.drawImage(
      terrainLayer,
      sx, sy, sw, sh,
      sx - cam.x, sy - cam.y, sw, sh
    );
  }

  function drawMapBorder() {
    ctx.strokeStyle = 'rgba(20,16,10,0.55)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-cam.x, -cam.y, MAP_W, MAP_H);
  }

  // Per-obstacle cache: rock gradients and baked building roofs, not rebuilt every frame.
  const obsGradients = new WeakMap();
  let zoneGlow = null;

  function drawObstacles() {
    // ---- ammo zones ----
    for (const zone of ammoZones) {
      const ssx = zone.x - cam.x;
      const ssy = zone.y - cam.y;
      if (ssx < -240 || ssx > W + 240 || ssy < -240 || ssy > H + 240) continue;

      if (zone.active) {

        // trampled-earth depot: ammo boxes stacked around a tarp, faint stake line
        if (!zoneGlow) {
          zoneGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
          zoneGlow.addColorStop(0, 'rgba(70,58,38,0.35)');
          zoneGlow.addColorStop(0.8, 'rgba(70,58,38,0.18)');
          zoneGlow.addColorStop(1, 'rgba(70,58,38,0)');
        }
        ctx.save();
        ctx.translate(ssx, ssy);
        ctx.scale(zone.radius, zone.radius);
        ctx.fillStyle = zoneGlow;
        ctx.beginPath();
        ctx.arc(0, 0, 1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.translate(ssx, ssy);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';           // tarp
        ctx.fillRect(-20, -14, 44, 32);
        ctx.fillStyle = '#4d5236';
        ctx.fillRect(-22, -16, 44, 32);
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(-22, -16); ctx.lineTo(22, 16); ctx.moveTo(22, -16); ctx.lineTo(-22, 16); ctx.stroke();
        const crateCount = 7;
        for (let i = 0; i < crateCount; i++) {
          const a = (i / crateCount) * Math.PI * 2 + 0.4;
          const cr = zone.radius * 0.55;
          ctx.save();
          ctx.translate(Math.cos(a) * cr, Math.sin(a) * cr);
          ctx.rotate(a + (i % 3) * 0.2);
          ctx.fillStyle = 'rgba(0,0,0,0.4)';
          ctx.fillRect(-6, -4, 15, 10);
          ctx.fillStyle = '#5e4a30';                  // wooden ammo box
          ctx.fillRect(-8, -6, 15, 10);
          ctx.fillStyle = 'rgba(255,230,180,0.18)';
          ctx.fillRect(-8, -6, 15, 2);
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.fillRect(-4, -6, 1.5, 10); ctx.fillRect(2.5, -6, 1.5, 10);
          ctx.restore();
        }
        ctx.restore();

        ctx.strokeStyle = 'rgba(200,185,140,0.35)';    // stake line
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 14]);
        ctx.beginPath();
        ctx.arc(ssx, ssy, zone.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // label
        ctx.fillStyle = 'rgba(230,222,200,0.85)';
        ctx.font = 'bold 14px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('SUPPLY', ssx, ssy + zone.radius * 0.55 + 22);
        ctx.font = '12px "Barlow Condensed", sans-serif';
        ctx.fillStyle = 'rgba(220,210,185,0.7)';
        ctx.fillText(`${zone.ammoAP} AP / ${zone.ammoHE} HE`, ssx, ssy + zone.radius * 0.55 + 35);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';

      } else {
        ctx.fillStyle = 'rgba(60,60,60,0.22)';
        ctx.beginPath();
        ctx.arc(ssx, ssy, zone.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(120,120,120,0.5)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.arc(ssx, ssy, zone.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(170,170,170,0.8)';
        ctx.font = 'bold 16px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${Math.ceil(zone.respawnTimer)}s`, ssx, ssy);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }
    }

    // ---- obstacles ----
    for (const obs of obstacles) {
      const ssx = obs.x - cam.x;
      const ssy = obs.y - cam.y;

      if (obs.type === 'building') {
        if (ssx < -obs.w - 60 || ssx > W + 60 || ssy < -obs.h - 60 || ssy > H + 60) continue;

        // drop shadow
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(ssx + 7, ssy + 9, obs.w, obs.h);

        // pitched roof baked once per building: ridge along the long axis,
        // sunlit / shaded halves, tile courses, chimney
        let roof = obsGradients.get(obs);
        if (!roof) {
          roof = makeCanvas(obs.w, obs.h);
          const rg = roof.getContext('2d');
          const seed = Math.floor(obs.seed || 0);   // seeds are floats
          const tones = ['#7a4a36', '#6b3f30', '#5c5a55', '#7d6a4a', '#4f4c48'];   // clay, old clay, slate, thatch, tar
          const tone = tones[seed % tones.length];
          const along = obs.w >= obs.h;
          rg.fillStyle = shade(tone, 1.18);
          rg.fillRect(0, 0, obs.w, obs.h);
          rg.fillStyle = shade(tone, 0.72);          // shaded half
          if (along) rg.fillRect(0, obs.h / 2, obs.w, obs.h / 2); else rg.fillRect(obs.w / 2, 0, obs.w / 2, obs.h);
          rg.strokeStyle = 'rgba(0,0,0,0.22)';       // tile courses parallel to the ridge
          rg.lineWidth = 1;
          rg.beginPath();
          if (along) for (let y = 4; y < obs.h; y += 5) { rg.moveTo(0, y + 0.5); rg.lineTo(obs.w, y + 0.5); }
          else for (let x = 4; x < obs.w; x += 5) { rg.moveTo(x + 0.5, 0); rg.lineTo(x + 0.5, obs.h); }
          rg.stroke();
          for (let i = 0; i < obs.w * obs.h / 60; i++) {   // weathered / replaced tiles
            rg.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,240,210,0.08)';
            rg.fillRect(Math.random() * obs.w, Math.random() * obs.h, 4, 3);
          }
          rg.strokeStyle = shade(tone, 1.45);        // ridge
          rg.lineWidth = 2;
          rg.beginPath();
          if (along) { rg.moveTo(0, obs.h / 2); rg.lineTo(obs.w, obs.h / 2); }
          else { rg.moveTo(obs.w / 2, 0); rg.lineTo(obs.w / 2, obs.h); }
          rg.stroke();
          const cx = along ? obs.w * (0.25 + (seed % 5) * 0.1) : obs.w / 2 - 12;
          const cy = along ? obs.h / 2 - 12 : obs.h * (0.25 + (seed % 5) * 0.1);
          rg.fillStyle = 'rgba(0,0,0,0.35)'; rg.fillRect(cx + 3, cy + 3, 9, 9);   // chimney + shadow
          rg.fillStyle = '#6a625a'; rg.fillRect(cx, cy, 9, 9);
          rg.fillStyle = '#1a1714'; rg.fillRect(cx + 2, cy + 2, 5, 5);
          rg.strokeStyle = 'rgba(0,0,0,0.6)';        // eaves
          rg.lineWidth = 1;
          rg.strokeRect(0.5, 0.5, obs.w - 1, obs.h - 1);
          obsGradients.set(obs, roof);
        }
        ctx.drawImage(roof, ssx, ssy);

        // damage
        const dmg = 1 - obs.hp / (obs.maxHp || 800);
        if (dmg > 0.15) {
          ctx.strokeStyle = `rgba(10,8,6,${0.35 + dmg * 0.5})`;
          ctx.lineWidth = 1.6 + dmg * 2;
          const crackCount = 2 + Math.floor(dmg * 5);
          for (let i = 0; i < crackCount; i++) {
            const t = (i + 0.5) / crackCount;
            ctx.beginPath();
            ctx.moveTo(ssx + obs.w * t, ssy);
            ctx.lineTo(ssx + obs.w * (t + 0.10), ssy + obs.h * 0.42);
            ctx.lineTo(ssx + obs.w * (t - 0.06), ssy + obs.h * 0.78);
            ctx.lineTo(ssx + obs.w * (t + 0.04), ssy + obs.h);
            ctx.stroke();
          }
          // soot
          ctx.fillStyle = `rgba(0,0,0,${dmg * 0.32})`;
          ctx.beginPath();
          ctx.arc(ssx + obs.w * 0.5, ssy + obs.h * 0.5, Math.min(obs.w, obs.h) * 0.45, 0, Math.PI * 2);
          ctx.fill();
        }

        // scorch at base
        ctx.fillStyle = `rgba(0,0,0,${0.15 + dmg * 0.25})`;
        ctx.fillRect(ssx - 4, ssy + obs.h - 3, obs.w + 8, 6);

      } else {
        // ---- rock ----
        if (ssx < -obs.r - 40 || ssx > W + obs.r + 40 || ssy < -obs.r - 40 || ssy > H + obs.r + 40) continue;

        ctx.save();
        ctx.translate(ssx, ssy);

        // shadow
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.beginPath();
        const v = obs.verts;
        ctx.moveTo(v[0].x + 3, v[0].y + 4);
        for (let i = 1; i < v.length; i++) ctx.lineTo(v[i].x + 3, v[i].y + 4);
        ctx.closePath();
        ctx.fill();

        // body
        let rg = obsGradients.get(obs);
        if (!rg) {
          rg = ctx.createRadialGradient(-obs.r * 0.35, -obs.r * 0.35, obs.r * 0.1, 0, 0, obs.r * 1.15);
          rg.addColorStop(0, '#6b6b66');
          rg.addColorStop(0.5, '#4c4c48');
          rg.addColorStop(1, '#2a2a28');
          obsGradients.set(obs, rg);
        }
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.moveTo(v[0].x, v[0].y);
        for (let i = 1; i < v.length; i++) ctx.lineTo(v[i].x, v[i].y);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(200,200,190,0.16)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // highlight facet
        ctx.fillStyle = 'rgba(255,255,255,0.10)';
        ctx.beginPath();
        ctx.moveTo(v[0].x * 0.6, v[0].y * 0.6);
        for (let i = 1; i < Math.ceil(v.length / 2); i++) {
          ctx.lineTo(v[i].x * 0.6, v[i].y * 0.6);
        }
        ctx.closePath();
        ctx.fill();

        ctx.restore();
      }
    }
  }

  function drawTank(t) {
    // Wrecks: SP keeps them for WRECK_TIME; in MP a wreck stays until its owner respawns.
    if (!t.alive && gameMode !== GAME_MODES.MULTI && !(t.wreckT > 0) && t.deathTimer <= 0) return;
    const ssx = t.x - cam.x, ssy = t.y - cam.y;
    if (ssx < -180 || ssx > W + 180 || ssy < -180 || ssy > H + 180) return;

    const sp = spriteCache[t.type.id];
    if (!sp) return;

    const hullW = sp.hullW;
    const hullH = sp.hullH;

    // ================= WRECK =================
    if (!t.alive) {
      ctx.save();
      ctx.globalAlpha = 0.85 * Math.min(1, (t.wreckT > 0 ? t.wreckT : WRECK_TIME) / 3);   // fade out at the end
      ctx.translate(ssx, ssy);
      ctx.rotate(t.angle);
      ctx.drawImage(sp.hullWreck, -hullW / 2, -hullH / 2, hullW, hullH);
      if (t.decalCanvas) ctx.drawImage(t.decalCanvas, -t.decalW / 2, -t.decalH / 2);
      ctx.restore();
      ctx.globalAlpha = 1;

      // smoulder for the first seconds only
      if ((!(t.wreckT > 0) || t.wreckT > WRECK_TIME - 8) && Math.random() < 0.30) {
        pushParticle({
          x: t.x + (Math.random() - 0.5) * 26,
          y: t.y + (Math.random() - 0.5) * 26,
          vx: (Math.random() - 0.5) * 16, vy: -22 - Math.random() * 22,
          life: 0.9 + Math.random() * 0.9, maxLife: 2.0,
          size: 7 + Math.random() * 9,
          color: '#3a3a3a', alpha: 0.42,
          type: 'smoke', drag: 1.0
        });
      }
      return;
    }

    // ================= SHADOW =================
    // Silhouette shadows offset in screen space, so the sun stays fixed as the tank turns.
    ctx.save();
    ctx.globalAlpha = 0.4;
    ctx.translate(ssx + 3, ssy + 4);
    ctx.save();
    ctx.rotate(t.angle);
    ctx.drawImage(sp.hullShadow, -hullW / 2, -hullH / 2, hullW, hullH);
    ctx.restore();
    ctx.translate(2, 2);
    ctx.rotate(t.turretAngle);
    ctx.drawImage(sp.turretShadow, -sp.turretOX, -sp.turretH / 2, sp.turretW, sp.turretH);
    ctx.restore();

    // ================= HULL =================
    ctx.save();
    ctx.translate(ssx, ssy);
    ctx.rotate(t.angle);
    ctx.drawImage(sp.hull, -hullW / 2, -hullH / 2, hullW, hullH);
    if (t.decalCanvas) {
      ctx.drawImage(t.decalCanvas, -t.decalW / 2, -t.decalH / 2);
    }
    if (t.hitFlash > 0.45) {
      ctx.globalAlpha = Math.min(1, (t.hitFlash - 0.45) / 0.55);
      ctx.drawImage(sp.hullFlash, -hullW / 2, -hullH / 2, hullW, hullH);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // ================= TURRET =================
    const th = sp.turretH, tw = sp.turretW;
    const rec = t.recoilOffset || 0;

    ctx.save();
    ctx.translate(ssx, ssy);
    ctx.rotate(t.turretAngle);
    ctx.drawImage(sp.turret, -sp.turretOX - rec * 0.55, -th / 2, tw, th);
    if (t.hitFlash > 0.45) {
      ctx.globalAlpha = Math.min(1, (t.hitFlash - 0.45) / 0.55);
      ctx.drawImage(sp.turretFlash, -sp.turretOX - rec * 0.55, -th / 2, tw, th);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // ================= MUZZLE FLASH =================
    if (t.muzzleFlash > 0) {
      const mx = ssx + Math.cos(t.turretAngle) * (t.type.barrel + 3);
      const my = ssy + Math.sin(t.turretAngle) * (t.type.barrel + 3);
      const f = t.muzzleFlash / 8;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // light bloom
      ctx.globalAlpha = Math.min(1, f) * 0.85;
      const bloom = 46 * f;
      ctx.drawImage(glowSprite, mx - bloom, my - bloom, bloom * 2, bloom * 2);

      // hot core
      ctx.globalAlpha = Math.min(1, f);
      ctx.fillStyle = '#fffbe8';
      ctx.beginPath();
      ctx.arc(mx, my, 5 * f + 1.5, 0, Math.PI * 2);
      ctx.fill();

      // spikes
      ctx.globalAlpha = Math.min(1, f) * 0.75;
      ctx.fillStyle = '#ffd070';
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(t.turretAngle);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(26 * f, -7 * f);
      ctx.lineTo(34 * f, 0);
      ctx.lineTo(26 * f, 7 * f);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // ================= ENGINE FIRE =================
    if (t.onFire) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const ox = (Math.random() - 0.5) * 26;
        const oy = (Math.random() - 0.5) * 26 - 6;
        const r = 12 + Math.random() * 16;
        ctx.globalAlpha = 0.32 + Math.random() * 0.3;
        ctx.drawImage(glowSprite, ssx + ox - r, ssy + oy - r, r * 2, r * 2);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // ================= HEALTH BAR =================
    if (!t.isPlayer) {
      const barW = 40, barH = 4;
      const hppct = crewFrac(t);   // WT has no hit points: the bar shows crew left

      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      roundRect(ctx, ssx - barW / 2 - 1, ssy - 40, barW + 2, barH + 2, 2);
      ctx.fill();

      ctx.fillStyle = hppct > 0.5 ? '#7ddb6a' : hppct > 0.25 ? '#ffc93c' : '#ff4d4d';
      roundRect(ctx, ssx - barW / 2, ssy - 39, barW * hppct, barH, 1.5);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 1;
      roundRect(ctx, ssx - barW / 2, ssy - 39, barW, barH, 1.5);
      ctx.stroke();

      if (t.name) {
        ctx.font = '12px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillText(t.name, ssx + 1, ssy - 43);
        ctx.fillStyle = 'rgba(232,236,240,0.92)';
        ctx.fillText(t.name, ssx, ssy - 44);
        ctx.textAlign = 'start';
      }
    }
  }

  function drawBullets() {
    const all = bullets;
    if (!all.length) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const b of all) {
      const bsx = b.x - cam.x, bsy = b.y - cam.y;
      if (bsx < -200 || bsx > W + 200 || bsy < -200 || bsy > H + 200) continue;

      // trail polyline
      if (b.trail.length > 1) {
        for (let i = 1; i < b.trail.length; i++) {
          const t0 = b.trail[i - 1];
          const t1 = b.trail[i];
          const a = i / b.trail.length;
          ctx.strokeStyle = `rgba(255,190,110,${a * 0.4})`;
          ctx.lineWidth = a * 1.8;
          ctx.beginPath();
          ctx.moveTo(t0.x - cam.x, t0.y - cam.y);
          ctx.lineTo(t1.x - cam.x, t1.y - cam.y);
          ctx.stroke();
        }
      }

      // glow
      const gr = 7;
      ctx.globalAlpha = 0.4;
      ctx.drawImage(glowSprite, bsx - gr, bsy - gr, gr * 2, gr * 2);
      ctx.globalAlpha = 1;

      // core
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(bsx, bsy, 1.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#fffdf2';
      ctx.beginPath();
      ctx.arc(bsx, bsy, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawParticles() {
    // ---- normal blend pass (smoke / dust) ----
    ctx.save();
    for (const p of particles) {
      if (p.type === 'spark' || p.type === 'fire') continue;
      const sx = p.x - cam.x, sy = p.y - cam.y;
      if (sx < -120 || sx > W + 120 || sy < -120 || sy > H + 120) continue;

      const a = Math.max(0, Math.min(1, p.alpha));
      if (a <= 0.01) continue;

      if (p.type === 'smoke') {
        ctx.globalAlpha = a * 0.75;
        const r = p.size * 1.6;
        ctx.drawImage(smokeSprite, sx - r, sy - r, r * 2, r * 2);
      } else {
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(sx, sy, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // ---- additive pass (fire / sparks) ----
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      if (p.type !== 'spark' && p.type !== 'fire') continue;
      const sx = p.x - cam.x, sy = p.y - cam.y;
      if (sx < -80 || sx > W + 80 || sy < -80 || sy > H + 80) continue;

      const a = Math.max(0, Math.min(1, p.alpha));
      if (a <= 0.01) continue;

      if (p.type === 'fire') {
        ctx.globalAlpha = a * 0.85;
        const r = p.size * 2.4;
        ctx.drawImage(glowSprite, sx - r, sy - r, r * 2, r * 2);
      } else {
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(sx, sy, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawExplosions() {
    if (!explosions.length) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const e of explosions) {
      const esx = e.x - cam.x, esy = e.y - cam.y;
      if (esx < -400 || esx > W + 400 || esy < -400 || esy > H + 400) continue;

      const t = 1 - e.alpha; // 0 -> 1 over life

      // outer fireball
      const grad = ctx.createRadialGradient(esx, esy, 0, esx, esy, e.radius);
      grad.addColorStop(0, `rgba(255,255,220,${e.alpha * 0.95})`);
      grad.addColorStop(0.18, `rgba(255,214,120,${e.alpha * 0.85})`);
      grad.addColorStop(0.45, `rgba(255,130,40,${e.alpha * 0.55})`);
      grad.addColorStop(0.75, `rgba(210,60,10,${e.alpha * 0.28})`);
      grad.addColorStop(1, 'rgba(120,20,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(esx, esy, e.radius, 0, Math.PI * 2);
      ctx.fill();

      // shockwave ring
      if (t < 0.7) {
        const ringR = e.radius * (1.05 + t * 0.9);
        ctx.strokeStyle = `rgba(255,220,170,${(1 - t / 0.7) * e.alpha * 0.55})`;
        ctx.lineWidth = 3 * (1 - t / 0.7) + 0.5;
        ctx.beginPath();
        ctx.arc(esx, esy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      // hot core
      const coreR = e.radius * 0.34 * e.alpha;
      if (coreR > 0.5) {
        const coreGrad = ctx.createRadialGradient(esx, esy, 0, esx, esy, coreR);
        coreGrad.addColorStop(0, `rgba(255,255,245,${e.alpha})`);
        coreGrad.addColorStop(0.6, `rgba(255,230,160,${e.alpha * 0.5})`);
        coreGrad.addColorStop(1, 'rgba(255,180,80,0)');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(esx, esy, coreR, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  function drawDamageNumbers() {
    ctx.save();
    ctx.textAlign = 'center';
    for (const d of damageNumbers) {
      const sx = d.x - cam.x, sy = d.y - cam.y;
      if (sx < -120 || sx > W + 120 || sy < -120 || sy > H + 120) continue;

      const a = Math.max(0, Math.min(1, d.life));
      ctx.globalAlpha = a;
      ctx.font = d.critical
        ? 'bold 18px "Barlow Condensed", sans-serif'
        : 'bold 16px "Barlow Condensed", sans-serif';

      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(d.text, sx, sy);

      ctx.fillStyle = d.color;
      ctx.fillText(d.text, sx, sy);
    }
    ctx.restore();
  }

  function drawVignette() {
    if (!vignetteLayer) return;
    ctx.drawImage(vignetteLayer, 0, 0);
  }

  // ============================================================
  // COMBAT OVERLAY — reticle with penetration indicator, hit banners,
  // damage direction, off-screen markers, status alerts (screen space)
  // ============================================================
  const PX_PER_M = 10;          // tanks are drawn at roughly 10 px per real metre
  let banner = null;            // { text, color, big, t } — result of the player's last shot
  let waveBanner = null;        // { title, sub, t }
  let dmgArcs = [];             // { a: world angle toward the attacker, t }

  function hitBanner(text, color, big) { banner = { text, color, big: !!big, t: 1.4 }; }
  function bigBanner(title, sub) { waveBanner = { title, sub: sub || '', t: 2.8 }; }
  function damageFrom(x, y) {
    if (!player) return;
    dmgArcs.push({ a: Math.atan2(y - player.y, x - player.x), t: 1.6 });
    if (dmgArcs.length > 6) dmgArcs.shift();
  }
  function updateUiTimers(dt) {
    if (banner && (banner.t -= dt) <= 0) banner = null;
    if (waveBanner && (waveBanner.t -= dt) <= 0) waveBanner = null;
    for (let i = dmgArcs.length - 1; i >= 0; i--) if ((dmgArcs[i].t -= dt) <= 0) dmgArcs.splice(i, 1);
  }

  // What the gun is pointing at right now: the first wall, or the first enemy and
  // how a shell of the loaded ammo would fare against that plate.
  function aimInfo() {
    const p = player;
    const ux = Math.cos(p.turretAngle), uy = Math.sin(p.turretAngle);
    const range = p.type.gun.range;
    let wallT = range;
    for (const o of obstacles) {
      const h = o.type === 'building'
        ? rayAABB(p.x, p.y, ux, uy, o.x, o.y, o.w, o.h, wallT)
        : rayCircle(p.x, p.y, ux, uy, o.x, o.y, o.r, wallT);
      if (h && h.t < wallT) wallT = h.t;
    }
    let best = null;
    for (const e of enemies) {
      if (!e.alive) continue;
      const h = rayOBB(p.x, p.y, ux, uy, e.x, e.y, e.angle, e.type.size.l / 2, e.type.size.w / 2, wallT);
      if (h && (!best || h.t < best.h.t)) best = { e, h };
    }
    if (!best) return { wallT, verdict: null };
    const ammo = AMMO_TYPES[p.currentAmmo];
    const r = shotVsArmor({
      caliber: p.type.gun.caliber, ammo: ammo.name, pen: p.type.gun.pen * ammo.penMult,
      x0: p.x, y0: p.y, maxRange: range,
    }, best.e, best.h, ux, uy);
    const ratio = r.effectivePen / r.effectiveArmor;
    let verdict;
    if (r.ricochetChance >= 0.5) verdict = ['RICOCHET', '#ff7a45'];
    else if (ratio >= 1.05 && r.ricochetChance < 0.2) verdict = ['PEN', '#7ddb6a'];
    else if (ratio >= 0.95) verdict = ['MAYBE', '#ffc93c'];
    else verdict = ['NO PEN', '#ff4d4d'];
    return { wallT: best.h.t, verdict, zone: r.zone };
  }

  function outlinedText(text, x, y, color, font) {
    ctx.font = font;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function drawReticle() {
    if (!player || !player.alive) return;
    const mx = mouseX, my = mouseY;
    const info = aimInfo();
    const distPx = Math.hypot(mx + cam.x - player.x, my + cam.y - player.y);
    const range = player.type.gun.range;
    const col = info.verdict ? info.verdict[1] : distPx > range ? '#8a8f93' : '#e8ecef';

    ctx.save();
    ctx.lineCap = 'round';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // where the gun actually points, at cursor range (turret lag shows as a gap)
    const gd = Math.min(distPx, info.wallT + 4);
    const gx = player.x + Math.cos(player.turretAngle) * gd - cam.x;
    const gy = player.y + Math.sin(player.turretAngle) * gd - cam.y;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(gx, gy, 4, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(gx, gy, 4, 0, Math.PI * 2); ctx.stroke();

    // cursor ring + ticks
    for (const [lw, c] of [[3.5, 'rgba(0,0,0,0.55)'], [1.5, col]]) {
      ctx.strokeStyle = c; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.arc(mx, my, 12, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2;
        ctx.moveTo(mx + Math.cos(a) * 16, my + Math.sin(a) * 16);
        ctx.lineTo(mx + Math.cos(a) * 23, my + Math.sin(a) * 23);
      }
      ctx.stroke();
    }
    ctx.fillStyle = col;
    ctx.fillRect(mx - 1, my - 1, 2, 2);

    // reload ring
    const prog = player.gunBroken ? 0 : player.reloading ? player.reloadTimer / player.reloadTime : 1;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.arc(mx, my, 28, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = player.gunBroken ? '#ff4d4d' : prog < 1 ? '#ffc93c' : 'rgba(125,219,106,0.9)';
    ctx.beginPath(); ctx.arc(mx, my, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.001, prog)); ctx.stroke();

    // labels
    const lab = player.gunBroken ? ['GUN DESTROYED', '#ff4d4d']
      : info.verdict ? info.verdict
      : distPx > range ? ['OUT OF RANGE', '#8a8f93']
      : info.wallT < distPx - 25 ? ['BLOCKED', '#8a8f93'] : null;
    if (lab) outlinedText(lab[0], mx, my + 42, lab[1], 'bold 13px "Barlow Condensed", sans-serif');
    outlinedText(`${Math.round(distPx / PX_PER_M)} m`, mx + 44, my - 18, 'rgba(232,236,239,0.85)', '12px "Barlow Condensed", sans-serif');
    if (player.reloading && !player.gunBroken) {
      outlinedText((player.reloadTime - player.reloadTimer).toFixed(1) + 's', mx - 44, my - 18, '#ffc93c', '12px "Barlow Condensed", sans-serif');
    }
    outlinedText(player.currentAmmo, mx + 40, my + 20, AMMO_TYPES[player.currentAmmo].color, 'bold 12px "Barlow Condensed", sans-serif');
    ctx.restore();
  }

  // Arrow on the screen edge toward something off screen; `label` under it.
  function edgeMarker(wx, wy, color, size, label) {
    const sx = wx - cam.x, sy = wy - cam.y;
    if (sx > -10 && sx < W + 10 && sy > -10 && sy < H + 10) return;
    const cx = W / 2, cy = H / 2;
    const dx = sx - cx, dy = sy - cy;
    const m = 30;
    const k = Math.min((W / 2 - m) / Math.max(1e-6, Math.abs(dx)), (H / 2 - m) / Math.max(1e-6, Math.abs(dy)));
    const ex = cx + dx * k, ey = cy + dy * k;
    const a = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(a);
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(size, 0); ctx.lineTo(-size * 0.7, size * 0.75); ctx.lineTo(-size * 0.35, 0); ctx.lineTo(-size * 0.7, -size * 0.75);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
    if (label) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      outlinedText(label, ex - Math.cos(a) * 22, ey - Math.sin(a) * 22, color, '12px "Barlow Condensed", sans-serif');
    }
  }

  function drawOffscreenMarkers() {
    if (!player || !player.alive) return;
    ctx.save();
    for (const e of enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.x - player.x, e.y - player.y);
      edgeMarker(e.x, e.y, 'rgba(255,90,70,0.9)', 7 + 6 * Math.max(0, 1 - d / 1500), `${Math.round(d / PX_PER_M)}m`);
    }
    // point at the nearest supply depot when ammunition runs low
    if (player.ammoAP + player.ammoHE <= (player.maxAP + player.maxHE) * 0.3) {
      let best = null, bd = Infinity;
      for (const z of ammoZones) {
        if (!z.active) continue;
        const d = Math.hypot(z.x - player.x, z.y - player.y);
        if (d < bd) { bd = d; best = z; }
      }
      if (best) edgeMarker(best.x, best.y, 'rgba(125,219,106,0.95)', 9, 'SUPPLY');
    }
    ctx.restore();
  }

  function drawDamageArcs() {
    if (!player || !dmgArcs.length) return;
    const px = player.x - cam.x, py = player.y - cam.y;
    ctx.save();
    ctx.lineCap = 'round';
    for (const d of dmgArcs) {
      ctx.strokeStyle = `rgba(255,60,40,${Math.min(1, d.t / 1.6) * 0.9})`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(px, py, 72, d.a - 0.32, d.a + 0.32);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBanners() {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (banner) {
      ctx.globalAlpha = Math.min(1, banner.t * 2.5);
      outlinedText(banner.text, W / 2, H * 0.3, banner.color,
        banner.big ? 'bold 30px "Barlow Condensed", sans-serif' : 'bold 20px "Barlow Condensed", sans-serif');
    }
    if (waveBanner) {
      ctx.globalAlpha = Math.min(1, waveBanner.t * 1.5, (2.8 - waveBanner.t) * 4);
      outlinedText(waveBanner.title, W / 2, H * 0.17, '#f2f5f7', 'bold 42px "Barlow Condensed", sans-serif');
      if (waveBanner.sub) outlinedText(waveBanner.sub, W / 2, H * 0.17 + 34, '#ffc93c', '16px "Barlow Condensed", sans-serif');
    }
    ctx.globalAlpha = 1;

    // persistent warnings about the player's own tank
    if (player && player.alive) {
      const warn = [];
      const blink = (gameTime * 3) % 1 < 0.6;
      if (player.onFire) {
        warn.push(player.extCd > 0
          ? [`FIRE! EXTINGUISHER READY IN ${Math.ceil(player.extCd)}s`, '#ff8a3c']
          : ['FIRE! PRESS X TO EXTINGUISH', blink ? '#ff8a3c' : '#ffd0a0']);
      }
      const P = player.parts, C = player.crew;
      if (P.trackL.hp <= 0 || P.trackR.hp <= 0) warn.push(['TRACK DESTROYED - HOLD F TO REPAIR', '#ff4d4d']);
      if (P.engine.hp <= 0 || P.transmission.hp <= 0) warn.push([(P.engine.hp <= 0 ? 'ENGINE' : 'TRANSMISSION') + ' DESTROYED - HOLD F TO REPAIR', '#ff4d4d']);
      if (P.breech.hp <= 0) warn.push(['BREECH DESTROYED - HOLD F (STOPPED) TO REPAIR', '#ff4d4d']);
      if (P.drive.hp <= 0) warn.push(['TURRET DRIVE DESTROYED', '#ff4d4d']);
      for (const s of ['driver', 'gunner']) if (!C[s].alive) warn.push([`${CREW_NAMES[s]} DOWN` + (player.swap && player.swap.seat === s ? ` - ${CREW_NAMES[player.swap.from]} TAKING OVER` : ''), '#ff4d4d']);
      if (player.ammoAP + player.ammoHE === 0) warn.push(['OUT OF AMMO - FIND A SUPPLY DEPOT', '#ffc93c']);
      const crewDead = Object.keys(C).length - crewAlive(player);
      if (crewDead >= 2) warn.push([`${crewDead} CREW DOWN - ` + (crewAlive(player) <= 2 ? 'ONE MORE LOSS AND THE TANK IS LOST' : 'HOLD F TO TREAT'), '#ff4d4d']);
      warn.forEach((w, i) => outlinedText(w[0], W / 2, H - 150 - i * 20, w[1], 'bold 15px "Barlow Condensed", sans-serif'));
    }
    ctx.restore();
  }

  // ============ MINIMAP ============
  // Map-style: terrain tint, grid squares, buildings and rocks, depots, enemies,
  // and the player as an arrow (hull) with a sight line (turret).
  const MM_GRID = 6;
  function drawMinimap() {
    const S = minimap.width, scale = S / MAP_W;
    mctx.fillStyle = '#2a2d22';
    mctx.fillRect(0, 0, S, S);

    mctx.strokeStyle = 'rgba(255,255,255,0.07)';
    mctx.lineWidth = 1;
    mctx.beginPath();
    for (let i = 1; i < MM_GRID; i++) {
      const v = Math.round(i * S / MM_GRID) + 0.5;
      mctx.moveTo(v, 0); mctx.lineTo(v, S);
      mctx.moveTo(0, v); mctx.lineTo(S, v);
    }
    mctx.stroke();
    mctx.fillStyle = 'rgba(255,255,255,0.22)';
    mctx.font = '600 9px "Barlow Condensed", sans-serif';
    mctx.textBaseline = 'top';
    for (let i = 0; i < MM_GRID; i++) {
      mctx.fillText('ABCDEF'[i], 2, i * S / MM_GRID + 2);
      mctx.fillText(String(i + 1), i * S / MM_GRID + 3 + (i ? 0 : 7), 2);
    }

    for (const obs of obstacles) {
      if (obs.type === 'building') {
        mctx.fillStyle = '#6a675d';
        mctx.fillRect(obs.x * scale, obs.y * scale, Math.max(1, obs.w * scale), Math.max(1, obs.h * scale));
      } else {
        mctx.fillStyle = '#4a4c44';
        mctx.beginPath();
        mctx.arc(obs.x * scale, obs.y * scale, Math.max(1, obs.r * scale), 0, Math.PI * 2);
        mctx.fill();
      }
    }

    for (const zone of ammoZones) {
      const zx = zone.x * scale, zy = zone.y * scale;
      mctx.strokeStyle = zone.active ? 'rgba(143,209,106,0.9)' : 'rgba(150,150,150,0.4)';
      mctx.lineWidth = 1.5;
      mctx.strokeRect(zx - 3.5, zy - 3.5, 7, 7);
      if (zone.active) { mctx.fillStyle = 'rgba(143,209,106,0.35)'; mctx.fillRect(zx - 3.5, zy - 3.5, 7, 7); }
    }

    for (const e of enemies) {
      if (!e.alive) continue;
      mctx.fillStyle = '#ff5a4a';
      mctx.strokeStyle = 'rgba(0,0,0,0.6)';
      mctx.lineWidth = 1;
      mctx.beginPath();
      mctx.arc(e.x * scale, e.y * scale, 3, 0, Math.PI * 2);
      mctx.fill(); mctx.stroke();
    }

    // camera view
    mctx.strokeStyle = 'rgba(255,255,255,0.35)';
    mctx.lineWidth = 1;
    mctx.strokeRect(cam.x * scale + 0.5, cam.y * scale + 0.5, W * scale, H * scale);

    if (player && player.alive) {
      const px = player.x * scale, py = player.y * scale;
      mctx.strokeStyle = 'rgba(245,201,110,0.7)';
      mctx.lineWidth = 1;
      mctx.beginPath();
      mctx.moveTo(px, py);
      mctx.lineTo(px + Math.cos(player.turretAngle) * 22, py + Math.sin(player.turretAngle) * 22);
      mctx.stroke();
      mctx.save();
      mctx.translate(px, py);
      mctx.rotate(player.angle);
      mctx.fillStyle = '#f5c96e';
      mctx.strokeStyle = '#000';
      mctx.beginPath();
      mctx.moveTo(6, 0); mctx.lineTo(-4.5, 4.5); mctx.lineTo(-2, 0); mctx.lineTo(-4.5, -4.5);
      mctx.closePath();
      mctx.fill(); mctx.stroke();
      mctx.restore();
    }
  }

  // ============ SPAWNING ============
  const GERMAN_TANKS = [0, 1, 2];
  const RUSSIAN_TANKS = [3, 4, 5];

  function getEnemyFaction(playerTypeId) {
    const isPlayerGerman = GERMAN_TANKS.includes(playerTypeId);
    return isPlayerGerman ? RUSSIAN_TANKS : GERMAN_TANKS;
  }

  // ============================================================
  // WAVE CONFIGURATION
  // ------------------------------------------------------------
  // - count:          total enemies this wave (sublinear, soft-capped)
  // - spawnInterval:  seconds between individual spawns
  // - maxConcurrent:  cap on enemies alive at once (prevents swarms)
  // - weights:        [light, medium, heavy] tank tier probability
  // - aiSkill:        0..1 — scales enemy aim error and trigger patience
  // - interWaveDelay: breather before next wave begins
  // ============================================================
  function getWaveConfig(waveNum) {
    // Smooth ramp: W1=3, W2=4, W3=6, W4=7, W5=9, W6=10, W7=11, W8=13 …
    const count = Math.min(30, Math.floor(2 + waveNum * 1.4));

    // Spawn rate tightens slowly. Starts generous, caps at 1.6s.
    const spawnInterval = Math.max(1.6, 5.5 - waveNum * 0.35);

    // Concurrent cap: W1=2, W2=3, W3=4, W5=5, W6=6, W8+=7
    const maxConcurrent = Math.min(7, 2 + Math.floor(waveNum * 0.7));

    // Tank tier weights within the enemy faction.
    //   [ light, medium, heavy ]
    let weights;
    if (waveNum <= 1)       weights = [1.00, 0.00, 0.00];
    else if (waveNum === 2) weights = [0.85, 0.15, 0.00];
    else if (waveNum === 3) weights = [0.75, 0.25, 0.00];
    else if (waveNum === 4) weights = [0.62, 0.36, 0.02];
    else if (waveNum === 5) weights = [0.52, 0.42, 0.06];
    else if (waveNum === 6) weights = [0.42, 0.48, 0.10];
    else if (waveNum === 7) weights = [0.34, 0.50, 0.16];
    else if (waveNum === 8) weights = [0.27, 0.50, 0.23];
    else                    weights = [0.20, 0.50, 0.30];

    // AI gets meaningfully sharper the deeper you go — but Wave 1 is gentle.
    const aiSkill = Math.min(1.0, 0.45 + waveNum * 0.07);

    // Breather between waves (shrinks from ~6.6s to a 3.5s floor).
    const interWaveDelay = Math.max(3.5, 7 - waveNum * 0.35);

    return { count, spawnInterval, maxConcurrent, weights, aiSkill, interWaveDelay };
  }

  function pickEnemyTypeIdx(factionIdxs, weights) {
    const r = Math.random();
    let acc = 0;
    for (let i = 0; i < weights.length; i++) {
      acc += weights[i];
      if (r <= acc) return factionIdxs[i];
    }
    return factionIdxs[0];
  }

  // Begin a wave: pick config, arm the state machine, announce it.
  function startWave(waveNum) {
    currentWaveConfig = getWaveConfig(waveNum);
    waveEnemiesRemaining = currentWaveConfig.count;
    waveState = 'active';
    spawnTimer = 1.2;
    aiSkill = currentWaveConfig.aiSkill;

    AudioSystem.playWaveAlert();
    addKillFeed(null, `WAVE ${waveNum} — ${currentWaveConfig.count} HOSTILES INBOUND`);
    bigBanner(`WAVE ${waveNum}`, `${currentWaveConfig.count} hostiles inbound`);
  }

  function spawnEnemy() {
    const playerTypeId = TANK_TYPES.indexOf(player.type);
    const enemyFaction = getEnemyFaction(playerTypeId);
    const cfg = currentWaveConfig || getWaveConfig(wave);
    const typeIdx = pickEnemyTypeIdx(enemyFaction, cfg.weights);
    const type = TANK_TYPES[typeIdx];

    // Spawn just outside the viewport on a random side, with a small pad
    // so they never materialize right on the screen edge.
    const pad = 80;
    let ssx, ssy;
    const side = Math.floor(Math.random() * 4);
    if (side === 0)      { ssx = player.x - W * 0.6 - pad; ssy = player.y + (Math.random() - 0.5) * H; }
    else if (side === 1) { ssx = player.x + W * 0.6 + pad; ssy = player.y + (Math.random() - 0.5) * H; }
    else if (side === 2) { ssx = player.x + (Math.random() - 0.5) * W; ssy = player.y - H * 0.6 - pad; }
    else                 { ssx = player.x + (Math.random() - 0.5) * W; ssy = player.y + H * 0.6 + pad; }

    const spot = clearSpotNear(clamp(ssx, 80, MAP_W - 80), clamp(ssy, 80, MAP_H - 80), 45);
    const enemy = createTank(type, spot.x, spot.y, Math.atan2(player.y - spot.y, player.x - spot.x), false);
    enemy.name = type.name;
    enemy.ammoAP = Math.ceil(enemy.maxAP * 0.7);   // part-loaded, so their racks are not all full
    enemy.ammoHE = Math.ceil(enemy.maxHE * 0.7);
    enemies.push(enemy);
  }

  function updateSpawning(dt) {
    if (!gameRunning) return;

    // ---------- INTERMISSION ----------
    if (waveState === 'intermission') {
      intermissionTimer -= dt;
      if (intermissionTimer <= 0) startWave(wave);
      return;
    }

    // ---------- ACTIVE WAVE ----------
    const aliveCount = enemies.filter(e => e.alive).length;
    spawnTimer -= dt;

    if (spawnTimer <= 0 &&
        waveEnemiesRemaining > 0 &&
        aliveCount < currentWaveConfig.maxConcurrent) {
      spawnEnemy();
      waveEnemiesRemaining--;
      // Add jitter so spawns feel organic rather than metronomic.
      spawnTimer = currentWaveConfig.spawnInterval * (0.8 + Math.random() * 0.5);
    }

    // ---------- WAVE CLEARED ----------
    if (waveEnemiesRemaining <= 0 && aliveCount === 0) {
      // Field resupply reward for surviving the wave
      if (player && player.alive) {
        player.ammoAP = Math.min(player.maxAP, player.ammoAP + 8);
        player.ammoHE = Math.min(player.maxHE, player.ammoHE + 4);

        for (const p of Object.values(player.parts)) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.25);
        for (const role in player.crew) {
          if (!player.crew[role].alive && Math.random() < 0.35) {
            player.crew[role].alive = true;
            player.crew[role].hp = 100;
          }
        }
        addKillFeed(null, `WAVE CLEARED — FIELD RESUPPLY`);
        bigBanner('WAVE CLEARED', 'Field resupply: ammo topped up, repairs made');
      }

      wave++;
      waveState = 'intermission';
      intermissionTimer = currentWaveConfig.interWaveDelay;
    }
  }

  // ============ HUD ============
  // DOM writes are skipped when the value has not changed since the last frame.
  const hudEls = new Map();
  const hudVals = new Map();
  function hudSet(id, prop, val) {
    const key = id + '|' + prop;
    if (hudVals.get(key) === val) return;
    hudVals.set(key, val);
    let el = hudEls.get(id);
    if (!el) { el = document.getElementById(id); hudEls.set(id, el); }
    if (prop === 'text') el.textContent = val;
    else if (prop === 'class') el.className = val;
    else el.style[prop] = val;
  }

  // State class for a 0..1 fraction: '' (fine), 'warn' (< 50 %), 'crit' (< 25 %).
  function sev(f) { return f < 0.25 ? 'crit' : f < 0.5 ? 'warn' : ''; }

  // Damage panel header and silhouette follow the tank the player drives.
  function setupDamagePanel(type) {
    byId('dp-tank-name').textContent = type.name;
    byId('dp-sil-img').src = tankIconURL(type, 2);
    byId('dot-radio').style.display = LAYOUTS[type.id].some(m => m.id === 'radio') ? '' : 'none';
  }

  function updateHUD() {
    if (!player) return;
    const P = player.parts;
    for (const r of Object.keys(SEAT_RANK)) if (player.crew[r]) dot('dot-' + r, player.crew[r]);

    // crew left (there are no hit points: the tank is lost when fewer than two remain)
    const nCrew = Object.keys(player.crew).length, cf = crewFrac(player);
    hudSet('hull-txt', 'text', `${crewAlive(player)}/${nCrew}`);
    hudSet('hull-bar', 'width', (cf * 100).toFixed(1) + '%');
    hudSet('hull-bar', 'class', 'fill ' + sev(cf));

    // modules: bars + x-ray schematic
    updateBar('engine', P.engine);
    updateBar('trans', P.transmission);
    updateBar('turret', P.drive);
    updateBar('gun', P.breech);
    updateBar('track', P.trackL.hp < P.trackR.hp ? P.trackL : P.trackR);
    const xg = byId('dp-xray').getContext('2d');
    xg.setTransform(1, 0, 0, 1, 0, 0);
    xg.clearRect(0, 0, 56, 104);
    xg.translate(28, 52);
    xg.rotate(-Math.PI / 2);   // bow up
    drawSchematic(xg, player, placedMods(player), Math.min(98 / player.type.size.l, 52 / player.type.size.w));

    // status chips
    const damaged = Object.values(P).some(p => p.hp < p.maxHp) || crewAlive(player) < nCrew;
    hudSet('repair-status', 'display', player.alive && keys['KeyF'] && damaged && Math.abs(player.speed) < 5 ? 'inline-block' : 'none');
    hudSet('st-fire', 'display', player.alive && player.onFire ? 'inline-block' : 'none');

    // ammunition
    hudSet('ap-count', 'text', String(player.ammoAP));
    hudSet('he-count', 'text', String(player.ammoHE));
    hudSet('slot-AP', 'class', 'slot' + (player.currentAmmo === 'AP' ? ' active' : '') + (player.ammoAP ? '' : ' empty'));
    hudSet('slot-HE', 'class', 'slot' + (player.currentAmmo === 'HE' ? ' active' : '') + (player.ammoHE ? '' : ' empty'));
    const loaded = player.currentAmmo === 'AP' ? player.ammoAP : player.ammoHE;
    let rf, rcls, gtxt, gcls;
    if (player.gunBroken) { rf = 1; rcls = 'broken'; gtxt = 'GUN OUT'; gcls = 'broken'; }
    else if (player.reloading) { rf = player.reloadTimer / player.reloadTime; rcls = ''; gtxt = (player.reloadTime - player.reloadTimer).toFixed(1) + 's'; gcls = 'busy'; }
    else if (!loaded) { rf = 0; rcls = 'broken'; gtxt = 'EMPTY'; gcls = 'broken'; }
    else { rf = 1; rcls = 'ready'; gtxt = 'READY'; gcls = ''; }
    hudSet('reload-bar', 'width', (rf * 100).toFixed(1) + '%');
    hudSet('reload-bar', 'class', 'fill reload ' + rcls);
    hudSet('gun-state', 'text', gtxt);
    hudSet('gun-state', 'class', gcls);

    // mission strip
    const mins = Math.floor(gameTime / 60), secs = Math.floor(gameTime % 60);
    hudSet('timer', 'text', `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
    let aliveN = 0;
    for (const e of enemies) if (e.alive) aliveN++;
    if (gameMode === GAME_MODES.MULTI) {
      const me = mpStats[myNetId];
      hudSet('score', 'text', String(me ? me.score : 0));
      hudSet('mb-main', 'text', 'FREE FOR ALL');
      hudSet('mb-sub', 'text', `${aliveN + (player.alive ? 1 : 0)} / ${enemies.length + 1} TANKS ALIVE`);
      // Not cached: hideMpHud() also writes this element.
      const ro = byId('respawn-overlay');
      if (!player.alive) {
        ro.style.display = 'block';
        hudSet('respawn-timer', 'text', `Respawning in ${Math.max(0, player.respawnT || 0).toFixed(1)}s`);
      } else ro.style.display = 'none';
    } else {
      hudSet('score', 'text', String(score));
      hudSet('mb-main', 'text', `WAVE ${wave}`);
      hudSet('mb-sub', 'text', waveState === 'intermission'
        ? `STARTS IN ${Math.max(0, intermissionTimer).toFixed(1)}s`
        : `${aliveN + waveEnemiesRemaining} ENEMIES LEFT`);
    }
  }

  function dot(id, crew) {
    hudSet(id, 'class', !crew.alive ? 'crew dead' : crew.hp < 50 ? 'crew crit' : 'crew');
  }

  // Top-down x-ray of a tank's internals in hull-local space (bow = +x), coloured by state:
  // crew blue, ammo amber (grey once empty), fuel green, other modules light grey;
  // damaged modules turn yellow, destroyed ones and knocked-out crew red.
  function drawSchematic(g, tank, mods, k) {
    const hl = tank.type.size.l / 2 * k, hw = tank.type.size.w / 2 * k;
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(233,236,239,0.4)';
    g.strokeRect(-hl, -hw, hl * 2, hw * 2);
    g.beginPath(); g.arc(0, 0, tank.type.turretR * k, 0, Math.PI * 2); g.stroke();
    for (const m of mods) {
      let f, base;
      if (m.kind === 'crew') { const c = tank.crew[m.id]; f = c.alive ? c.hp / 100 : 0; base = '#8fc8ff'; }
      else {
        f = frac(tank.parts[m.id]);
        base = m.kind === 'ammo' ? (rackRounds(tank, m) ? '#e0a83c' : '#5e5850') : m.kind === 'fuel' ? '#7fbf6a' : '#b9bec3';
      }
      g.fillStyle = f <= 0 ? '#ff4d4d' : f < 0.5 ? '#ffc93c' : base;
      g.globalAlpha = m.kind === 'track' ? 0.5 : 0.9;
      g.save();
      g.translate(m.x * k, m.y * k);
      g.rotate(m.rot);
      if (m.kind === 'crew') { g.beginPath(); g.arc(0, 0, m.hx * k, 0, Math.PI * 2); g.fill(); }
      else g.fillRect(-m.hx * k, -m.hy * k, m.hx * 2 * k, m.hy * 2 * k);
      g.restore();
    }
    g.globalAlpha = 1;
  }

  // Hit analysis inset for the player's last penetration: shell path, fragments, live module state.
  function drawHitCam() {
    const hc = hitCam;
    if (!hc) return;
    const age = gameTime - hc.t0;
    if (age > 3) { hitCam = null; return; }
    const t = hc.tank, k = 150 / t.type.size.l;
    const pw = 210, ph = 46 + t.type.size.w * k;
    const x0 = W - pw - 20, y0 = H * 0.42 - ph / 2;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (3 - age) * 3);
    ctx.fillStyle = 'rgba(10,12,14,0.8)';
    roundRect(ctx, x0, y0, pw, ph, 6);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    outlinedText(`HIT ANALYSIS · ${t.type.name.toUpperCase()}`, x0 + 10, y0 + 18, '#e8ecef', 'bold 13px "Barlow Condensed", sans-serif');
    outlinedText(t.alive ? `${crewAlive(t)}/${Object.keys(t.crew).length} CREW` : 'DESTROYED', x0 + pw - 10 - (t.alive ? 52 : 62), y0 + 18, t.alive ? '#ffc93c' : '#ff5a3c', 'bold 13px "Barlow Condensed", sans-serif');
    ctx.translate(x0 + pw / 2, y0 + 28 + t.type.size.w * k / 2);
    drawSchematic(ctx, t, hc.mods, k);
    ctx.lineWidth = 1.2;
    for (const s of hc.segs) {
      ctx.strokeStyle = s[4];
      ctx.beginPath(); ctx.moveTo(s[0] * k, s[1] * k); ctx.lineTo(s[2] * k, s[3] * k); ctx.stroke();
    }
    if (hc.burst) {
      ctx.fillStyle = '#ff7a2a';
      ctx.beginPath(); ctx.arc(hc.burst[0] * k, hc.burst[1] * k, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function updateBar(id, part) {
    const f = Math.max(0, part.hp / part.maxHp);
    hudSet(`${id}-bar`, 'width', (f * 100).toFixed(1) + '%');
    hudSet(`${id}-bar`, 'class', 'fill ' + sev(f));
    hudSet(`${id}-txt`, 'text', String(Math.round(f * 100)));
    hudSet(`${id}-txt`, 'class', 'mval ' + sev(f));
  }

  // ============ KILL FEED ============
  function addKillFeed(tank, msg) {
    const feed = byId('kill-feed');
    const div = document.createElement('div');
    div.className = tank ? 'kill-msg' : 'kill-msg sys';
    if (tank) {
      const nm = document.createElement('span');
      nm.className = 'who';
      nm.textContent = tank.type.name;
      div.appendChild(nm);
      div.appendChild(document.createTextNode(' ' + String(msg || 'destroyed').toLowerCase()));
    } else {
      div.textContent = msg;
    }
    feed.appendChild(div);
    while (feed.children.length > 6) feed.firstChild.remove();
    setTimeout(() => div.remove(), 4000);
    if (isMpHost()) netFx({ k: 'feed', tn: tank ? tank.type.name : null, m: String(msg || '') });
  }

  function showDamageFlash() {
    const df = document.getElementById('damage-flash');
    df.classList.add('show');
    setTimeout(() => df.classList.remove('show'), 200);
  }

  // ============ GAME OVER ============
  function gameOver() {
    gameRunning = false;
    AudioSystem.stopEngine();
    // Personal best, kept in this browser only.
    let best = null;
    try { best = JSON.parse(localStorage.getItem('steelfury.best') || 'null'); } catch (e) {}
    const isBest = score > 0 && (!best || score > best.score);
    if (isBest) try { localStorage.setItem('steelfury.best', JSON.stringify({ score, wave: wave - 1, kills: killCount })); } catch (e) {}
    document.querySelector('#gameover-screen h1').textContent = 'ELIMINATED';
    document.getElementById('restart-btn').textContent = 'RETURN TO BATTLE';
    const screen = document.getElementById('gameover-screen');
    screen.style.display = 'flex';
    document.getElementById('go-stats').innerHTML = `
      <div class="go-grid">
        <div class="go-cell"><small>SCORE</small><b>${score}</b></div>
        <div class="go-cell"><small>KILLS</small><b>${killCount}</b></div>
        <div class="go-cell"><small>WAVES SURVIVED</small><b>${wave - 1}</b></div>
        <div class="go-cell"><small>TIME</small><b>${Math.floor(gameTime / 60)}:${String(Math.floor(gameTime % 60)).padStart(2, '0')}</b></div>
      </div>
      ${isBest ? '<div class="go-best new">NEW PERSONAL BEST</div>'
        : best ? `<div class="go-best">Personal best ${Number(best.score) || 0} · wave ${Number(best.wave) || 0}</div>` : ''}
    `;
    AudioSystem.playGameOver();
  }

  // ============ INPUT ============
  function selectAmmo(type) {
    if (player.currentAmmo !== type) AudioSystem.playAmmoSwitch();
    player.currentAmmo = type;
    if (netRole === 'client') wantAmmo = type;
  }

  window.addEventListener('keydown', e => {
    if (e.target && e.target.tagName === 'INPUT') return;
    keys[e.code] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    if ((e.code === 'KeyQ' || e.code === 'Digit1') && player) selectAmmo('AP');
    if ((e.code === 'KeyE' || e.code === 'Digit2') && player) selectAmmo('HE');
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) setPaused(!paused);
    if (e.code === 'KeyM' && !e.repeat) AudioSystem.setMuted(!AudioSystem.isMuted());
  });
  // Singleplayer pauses itself when the tab is hidden.
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });

  // Only singleplayer can pause; multiplayer keeps running for everyone else.
  let paused = false;
  function setPaused(on) {
    on = !!on && gameRunning && gameMode === GAME_MODES.SINGLE;
    if (on === paused) return;
    paused = on;
    byId('pause-screen').style.display = on ? 'flex' : 'none';
    for (const k in keys) keys[k] = false;
    mouseDown = false;
    if (on) AudioSystem.stopEngine();
  }
  window.addEventListener('keyup', e => { keys[e.code] = false; });
  // A key or button released while the window is unfocused is never seen; clear them.
  window.addEventListener('blur', () => {
    for (const k in keys) keys[k] = false;
    mouseDown = false;
  });

  canvas.addEventListener('mousemove', e => {
    const r = canvas.getBoundingClientRect();
    mouseX = (e.clientX - r.left) * (W / r.width);
    mouseY = (e.clientY - r.top) * (H / r.height);
  });
  canvas.addEventListener('mousedown', e => { if (e.button === 0) mouseDown = true; });
  canvas.addEventListener('mouseup', e => { if (e.button === 0) mouseDown = false; });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (player) selectAmmo(player.currentAmmo === 'AP' ? 'HE' : 'AP');
  });

  // ============ SINGLEPLAYER TICK ============
  function spTick(dt) {
    updatePlayer(dt);
    for (const e of enemies) {
      if (e.alive) updateAI(e, dt);
      updateTankPhysics(e, dt);
    }
    resolveTankTankCollisions();
    updateAmmoZoneTimers(dt);
    updateBullets(dt);
    updateCamera(dt);
    updateSpawning(dt);
    updateParticles(dt);
    updateUiTimers(dt);

    if (player && !player.alive && player.deathTimer > 0) player.deathTimer -= dt;
    if (player && !player.alive && player.deathTimer <= 0) gameOver();

    // Score and kill feed are handled in destroyTank; wrecks stay on the field for a while.
    for (const e of enemies) if (!e.alive) { e.deathTimer -= dt; e.wreckT -= dt; }
    enemies = enemies.filter(e => e.alive || e.wreckT > 0);
  }

  // ============ MAIN LOOP ============
  // Advance the simulation to `now`. The MP host catches up in 50 ms steps
  // (up to 1 s) so a slow or backgrounded tab does not run the match in slow motion.
  function advanceSim(now) {
    let rem = Math.min(isMpHost() ? 1 : 0.05, (now - lastTime) / 1000);
    lastTime = now;
    do {
      const dt = Math.min(0.05, Math.max(0, rem));
      rem -= dt;
      gameTime += dt;
      if (gameMode === GAME_MODES.MULTI) {
        if (netRole === 'host') mpHostTick(dt);
        else if (netRole === 'client') mpClientTick(dt);
      } else {
        spTick(dt);
      }
    } while (rem > 1e-6 && gameRunning);
  }

  // Browsers stop requestAnimationFrame in hidden tabs, which would freeze
  // every client. Keep the host simulating from a timer while hidden.
  setInterval(() => {
    if (document.hidden && gameRunning && isMpHost()) advanceSim(performance.now());
  }, 250);

  function gameLoop(timestamp) {
    // Schedule first: an error below must not kill the loop for good.
    requestAnimationFrame(gameLoop);
    if (!gameRunning) return;
    if (paused) lastTime = timestamp;   // keep drawing the frozen scene
    else advanceSim(timestamp);

    // ---------- RENDER ----------
    ctx.setTransform(RS, 0, 0, RS, 0, 0);
    ctx.clearRect(0, 0, W, H);

    drawTerrain();
    drawMapBorder();
    drawObstacles();

    for (const e of enemies) drawTank(e);
    if (player) drawTank(player);

    drawBullets();
    drawParticles();
    drawExplosions();
    drawDamageNumbers();

    drawVignette();
    drawDamageArcs();
    drawOffscreenMarkers();
    drawReticle();
    drawHitCam();
    drawBanners();
    drawMinimap();
    updateHUD();
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      if (p.drag) {
        const d = Math.max(0, 1 - p.drag * dt);
        p.vx *= d;
        p.vy *= d;
      } else {
        p.vy += 50 * dt;
      }

      if (p.type === 'smoke') {
        p.vy -= 14 * dt;
        p.size += 14 * dt;
      } else if (p.type === 'fire') {
        p.size *= Math.max(0, 1 - dt * 1.5);
      }

      p.life -= dt;
      p.alpha = Math.max(0, p.life / p.maxLife);
      if (p.type === 'smoke') p.alpha *= 0.62;

      // Swap-remove: the last element was already updated (loop runs downwards).
      if (p.life <= 0) { particles[i] = particles[particles.length - 1]; particles.pop(); }
    }

    for (let i = explosions.length - 1; i >= 0; i--) {
      const e = explosions[i];
      e.radius += (e.maxRadius - e.radius) * dt * 13;
      e.life -= dt;
      e.alpha = Math.max(0, e.life / e.maxLife);
      if (e.life <= 0) explosions.splice(i, 1);
    }

    for (let i = damageNumbers.length - 1; i >= 0; i--) {
      damageNumbers[i].y += damageNumbers[i].vy * dt;
      damageNumbers[i].life -= dt;
      if (damageNumbers[i].life <= 0) damageNumbers.splice(i, 1);
    }
  }

  // ============================================================
  // MULTIPLAYER
  // ------------------------------------------------------------
  // Host-authoritative: the lobby creator simulates the entire match
  // (using the same physics/damage code as singleplayer, with human
  // input in place of AI) and streams snapshots to thin clients, which
  // render them and send back their inputs. net.js is transport only.
  // ============================================================
  const MP_RESPAWN_TIME = 5;
  const MP_SNAPSHOT_DT = 0.05;      // 20 snapshots / second

  let netRole = null;               // 'host' | 'client' | null
  let myNetId = null;
  let mpRoster = [];                // [{ id, name, tankIdx, host }]
  // Null-prototype objects: keys are remote peer ids, which a peer chooses itself.
  let mpStats = Object.create(null);   // id -> { name, kills, deaths, score }
  let mpTanks = Object.create(null);   // id -> tank
  let mpInputs = Object.create(null);  // host: id -> latest sanitized input
  let mpDeadObs = new Set();        // host: destroyed obstacle ids
  let mpDeadCount = 0;              // client: how many dead obstacles applied
  let mpDeadSent = 0;               // host: size of mpDeadObs at the last snapshot that carried it
  let mpInLobby = false;
  let mpInMatch = false;
  let mpLobbyName = '';
  let mpNetReady = false;
  let mpSnapAccum = 0;
  let mpScoreKey = '';
  let mpListTimer = null;
  let mpJoinTimer = null;
  let mpTeardownTimer = null;
  let mpHandlersBound = false;

  const byId = id => document.getElementById(id);
  function isMpHost() { return gameMode === GAME_MODES.MULTI && netRole === 'host'; }
  function netFx(fx) { NET.broadcastToClients({ type: 'fx', fx }); }

  function sanitizeName(n) {
    n = String(n == null ? '' : n).replace(/[^\w .\-#]/g, '').trim().slice(0, 20);
    return n || 'Player';
  }
  function num(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : (d || 0); }
  function clampTank(i) { i = parseInt(i, 10); return (i >= 0 && i < TANK_TYPES.length) ? i : 3; }

  function sanitizeInput(i) {
    i = (i && typeof i === 'object') ? i : {};
    const n = v => Math.max(-1e5, Math.min(1e5, num(v)));
    return {
      up: !!i.up, down: !!i.down, left: !!i.left, right: !!i.right,
      tx: n(i.tx), ty: n(i.ty), fire: !!i.fire, rep: !!i.rep, ext: !!i.ext,
      ammo: (i.ammo === 'AP' || i.ammo === 'HE') ? i.ammo : null,
    };
  }

  function cleanRoster(r) {
    if (!Array.isArray(r)) return [];
    return r.slice(0, NET.MAX_PLAYERS).map(p => ({
      id: String(p.id), name: sanitizeName(p.name), tankIdx: clampTank(p.tankIdx), host: !!p.host,
    }));
  }

  // ---------------- menu flow ----------------
  function mpTankIdx() {
    return clampTank(document.querySelector('#mp-tank-select .tank-option.selected')?.dataset.idx);
  }
  function mpSetStatus(t) { byId('mp-status-sub').textContent = t; }

  function mpFlushTeardown() {
    if (mpTeardownTimer) { clearTimeout(mpTeardownTimer); mpTeardownTimer = null; NET.exitMultiplayer(); }
  }
  function mpScheduleTeardown(ms) {
    mpFlushTeardown();
    mpTeardownTimer = setTimeout(() => { mpTeardownTimer = null; NET.exitMultiplayer(); }, ms);
  }

  function hideMpHud() {
    byId('mp-scoreboard').style.display = 'none';
    byId('respawn-overlay').style.display = 'none';
  }

  function enterMultiplayer() {
    mpFlushTeardown();
    gameMode = GAME_MODES.MULTI;
    netRole = null; mpInLobby = false; mpInMatch = false; mpNetReady = false; myNetId = null;
    bindNetHandlers();
    showScreen('multiplayer-screen');
    const ni = byId('mp-name-input');
    if (!ni.value.trim()) ni.value = NET.randomName();
    byId('mp-create-btn').disabled = true;
    renderLobbyList(null);
    if (typeof window.Peer === 'undefined') {
      mpSetStatus('Networking library failed to load — check your connection and reload.');
      return;
    }
    mpSetStatus('Connecting to the network…');
    NET.enterMultiplayer(id => {
      myNetId = id;
      mpNetReady = true;
      byId('mp-create-btn').disabled = false;
      mpSetStatus('Connected — create a lobby or join one below');
    }, err => {
      mpSetStatus('Could not reach the matchmaking broker (' + ((err && err.type) || 'error') + '). Try again in a moment.');
    });
    clearInterval(mpListTimer);
    mpListTimer = setInterval(() => {
      if (byId('multiplayer-screen').style.display !== 'none') NET.requestLobbyList();
    }, 5000);
  }

  function mpLeaveToMenu() {
    clearInterval(mpListTimer);
    clearTimeout(mpJoinTimer);
    const r = netRole;
    if (r === 'host' && mpInMatch) NET.endMatch('The host left the match.');
    if (r === 'client') NET.leave();
    netRole = null;
    gameRunning = false;
    AudioSystem.stopEngine();
    mpInMatch = false; mpInLobby = false; mpNetReady = false;
    wantAmmo = null;
    hideMpHud();
    gameMode = null;
    mpScheduleTeardown(r ? 350 : 0);
    showScreen('mode-select-screen');
  }

  function renderLobbyList(list) {
    const box = byId('mp-lobby-list');
    box.textContent = '';
    if (!Array.isArray(list)) {
      const d = document.createElement('div');
      d.className = 'mp-empty';
      d.textContent = 'Searching for lobbies…';
      box.appendChild(d);
      return;
    }
    const open = list.filter(l => l && typeof l.id === 'string');
    if (!open.length) {
      const d = document.createElement('div');
      d.className = 'mp-empty';
      d.textContent = 'No public lobbies right now. Create one!';
      box.appendChild(d);
      return;
    }
    for (const l of open) {
      const row = document.createElement('div');
      row.className = 'mp-lobby-row';
      const info = document.createElement('div');
      info.className = 'mp-lobby-info';
      const nm = document.createElement('div');
      nm.className = 'mp-lobby-name';
      nm.textContent = String(l.name || 'Lobby').slice(0, 40);
      const meta = document.createElement('div');
      meta.className = 'mp-lobby-meta';
      const count = num(l.playerCount, 1);
      meta.textContent = `Host: ${sanitizeName(l.hostName)} · ${count}/${num(l.maxPlayers, NET.MAX_PLAYERS)}`;
      info.appendChild(nm);
      info.appendChild(meta);
      const btn = document.createElement('button');
      btn.className = 'mp-join-btn';
      btn.textContent = 'JOIN';
      btn.disabled = l.id === myNetId || count >= num(l.maxPlayers, NET.MAX_PLAYERS);
      btn.addEventListener('click', () => mpJoin(l.id));
      row.appendChild(info);
      row.appendChild(btn);
      box.appendChild(row);
    }
  }

  function showLobby() {
    mpInLobby = true;
    byId('lobby-title').textContent = mpLobbyName.toUpperCase();
    byId('lobby-start-btn').style.display = netRole === 'host' ? '' : 'none';
    showScreen('lobby-screen');
    renderRoster();
  }

  function renderRoster() {
    const box = byId('lobby-roster');
    box.textContent = '';
    for (const p of mpRoster) {
      const row = document.createElement('div');
      row.className = 'lobby-player-row';
      const nm = document.createElement('span');
      nm.className = 'lp-name';
      nm.textContent = p.name + (p.id === myNetId ? ' (you)' : '');
      const tk = document.createElement('span');
      tk.className = 'lp-tank';
      tk.textContent = TANK_TYPES[p.tankIdx].name;
      row.appendChild(nm);
      row.appendChild(tk);
      if (p.host) {
        const tag = document.createElement('span');
        tag.className = 'lp-host-tag';
        tag.textContent = 'HOST';
        row.appendChild(tag);
      }
      box.appendChild(row);
    }
    const enough = mpRoster.length >= 2;
    if (netRole === 'host') {
      byId('lobby-sub').textContent = enough
        ? `${mpRoster.length}/${NET.MAX_PLAYERS} players — ready when you are`
        : `${mpRoster.length}/${NET.MAX_PLAYERS} players — waiting for at least one opponent`;
      byId('lobby-start-btn').disabled = !enough;
    } else {
      byId('lobby-sub').textContent = 'Waiting for the host to start the match…';
    }
  }

  function mpCreateLobby() {
    if (!mpNetReady || netRole) return;
    AudioSystem.init();
    const name = sanitizeName(byId('mp-name-input').value);
    mpLobbyName = (byId('mp-lobby-name-input').value.replace(/[\u0000-\u001f<>]/g, '').trim() || `${name}'s Lobby`).slice(0, 40);
    netRole = 'host';
    NET.hostLobby({ name: mpLobbyName, hostName: name });
    mpRoster = [{ id: myNetId, name, tankIdx: mpTankIdx(), host: true }];
    showLobby();
  }

  function mpJoin(lobbyId) {
    if (!mpNetReady || netRole || lobbyId === myNetId) return;
    AudioSystem.init();
    netRole = 'client';
    mpSetStatus('Joining lobby…');
    NET.joinLobby(lobbyId, { name: sanitizeName(byId('mp-name-input').value), tankIdx: mpTankIdx() });
    clearTimeout(mpJoinTimer);
    mpJoinTimer = setTimeout(() => { if (!mpInLobby) mpJoinFailed('The host did not respond. A strict firewall or router (no relay server is used) can block the connection.'); }, 12000);
  }

  function mpJoinFailed(msg) {
    clearTimeout(mpJoinTimer);
    if (netRole === 'client') { NET.leave(); netRole = null; }
    mpInLobby = false;
    showScreen('multiplayer-screen');
    mpSetStatus(msg);
  }

  // ---------------- network event handlers ----------------
  function bindNetHandlers() {
    if (mpHandlersBound) return;
    mpHandlersBound = true;
    NET.on('lobby-list', renderLobbyList);
    NET.on('directory-ready', () => NET.requestLobbyList());
    NET.on('peer-error', err => {
      if (err && err.type === 'peer-unavailable' && netRole === 'client' && !mpInLobby) {
        mpJoinFailed('That lobby is no longer available.');
      }
    });
    NET.on('join-request', onJoinRequest);
    NET.on('client-input', (id, input) => {
      if (netRole === 'host' && mpTanks[id]) mpInputs[id] = sanitizeInput(input);
    });
    NET.on('peer-left', onPeerLeft);
    NET.on('join-accepted', payload => {
      if (netRole !== 'client' || !payload) return;
      clearTimeout(mpJoinTimer);
      mpLobbyName = String(payload.lobbyName || 'Lobby').slice(0, 40);
      mpRoster = cleanRoster(payload.roster);
      showLobby();
    });
    NET.on('join-rejected', r => {
      if (mpInMatch) mpFinish('MATCH OVER', 'Connection to the host failed.');
      else mpJoinFailed(String(r || 'Join rejected.').slice(0, 80));
    });
    NET.on('roster-update', roster => {
      if (netRole !== 'client') return;
      mpRoster = cleanRoster(roster);
      if (mpInLobby) renderRoster();
    });
    NET.on('match-start', payload => { if (netRole === 'client') startMpMatchClient(payload); });
    NET.on('snapshot', applySnapshot);
    NET.on('fx', handleFx);
    NET.on('match-ended', reason => mpFinish('MATCH OVER', String(reason || 'The match has ended.').slice(0, 100)));
    NET.on('host-closed', () => {
      mpFinish(mpInMatch ? 'MATCH OVER' : 'LOBBY CLOSED', 'The host disconnected.');
    });
  }

  function onJoinRequest(conn, data) {
    if (netRole !== 'host' || mpInMatch) {
      NET.rejectJoin(conn, mpInMatch ? 'That match is already in progress.' : 'Not hosting a lobby.');
      return;
    }
    if (mpRoster.length >= NET.MAX_PLAYERS) { NET.rejectJoin(conn, 'That lobby is full.'); return; }
    if (mpRoster.some(p => p.id === conn.peer)) return;
    let name = sanitizeName(data.name);
    const taken = new Set(mpRoster.map(p => p.name));
    for (let n = 2; taken.has(name); n++) name = sanitizeName(data.name).slice(0, 16) + ' ' + n;
    mpRoster.push({ id: conn.peer, name, tankIdx: clampTank(data.tankIdx), host: false });
    NET.acceptJoin(conn, { yourId: conn.peer, lobbyName: mpLobbyName, roster: mpRoster });
    NET.updateRoster(mpRoster);
    renderRoster();
  }

  function onPeerLeft(id) {
    if (netRole === 'host') {
      const idx = mpRoster.findIndex(p => p.id === id);
      if (idx < 0) return;                       // already handled
      const gone = mpRoster.splice(idx, 1)[0];
      NET.kickClient(id);
      if (mpInMatch) {
        const t = mpTanks[id];
        delete mpTanks[id]; delete mpInputs[id]; delete mpStats[id];
        enemies = enemies.filter(e => e !== t);
        NET.broadcastToClients({ type: 'peer-left', id });
        addKillFeed(null, `${gone.name} left the match`);
        mpRefreshScoreboard();
      } else {
        NET.updateLobbyCount(mpRoster.length);
        NET.updateRoster(mpRoster);
        renderRoster();
      }
    } else if (netRole === 'client' && mpInMatch) {
      const t = mpTanks[id];
      delete mpTanks[id]; delete mpStats[id];
      enemies = enemies.filter(e => e !== t);
      mpRefreshScoreboard();
    }
  }

  // ---------------- match setup ----------------
  function resetWorldState() {
    bullets = []; enemies = []; particles = []; explosions = []; damageNumbers = [];
    gameTime = 0; wantAmmo = null; mpSnapAccum = 0; mpScoreKey = '';
    mpTanks = Object.create(null); mpStats = Object.create(null); mpInputs = Object.create(null); mpDeadObs = new Set(); mpDeadCount = 0; mpDeadSent = 0;
    shakeTimer = 0;
  }

  function pickSpawn(avoid) {
    for (let i = 0; i < 60; i++) {
      const x = 250 + Math.random() * (MAP_W - 500);
      const y = 250 + Math.random() * (MAP_H - 500);
      let ok = spotClear(x, y, 70);
      if (!ok) continue;
      for (const a of avoid) if (Math.hypot(x - a.x, y - a.y) < 600) { ok = false; break; }
      if (ok) return { x, y, a: Math.random() * Math.PI * 2 };
    }
    return { x: 300 + Math.random() * (MAP_W - 600), y: 300 + Math.random() * (MAP_H - 600), a: Math.random() * Math.PI * 2 };
  }

  function beginMpHud() {
    showScreen(null);
    byId('mp-scoreboard-rows').textContent = '';
    byId('mp-scoreboard').style.display = 'block';
    byId('mp-match-btn').textContent = netRole === 'host' ? 'END MATCH' : 'LEAVE MATCH';
    byId('kill-feed').textContent = '';
    if (player) setupDamagePanel(player.type);
    banner = null; waveBanner = null; dmgArcs = [];
    cam.snap = true;
    gameRunning = true;
    lastTime = performance.now();
    mpRefreshScoreboard();
  }

  function registerMpTank(id, name, tankIdx, x, y, a) {
    const t = createTank(TANK_TYPES[tankIdx], x, y, a, id === myNetId);
    t.netId = id; t.name = name; t.respawnT = 0;
    t._tx = x; t._ty = y; t._ta = a; t._tt = a; t._init = true;
    mpTanks[id] = t;
    mpStats[id] = { name, kills: 0, deaths: 0, score: 0 };
    if (id === myNetId) player = t; else enemies.push(t);
    return t;
  }

  function hostStartMatch() {
    if (netRole !== 'host' || mpInMatch || mpRoster.length < 2) return;
    mpInMatch = true;
    resetWorldState();
    player = null;
    const towns = generateMap();
    const placed = [];
    const start = [];
    for (const p of mpRoster) {
      const sp = pickSpawn(placed);
      placed.push(sp);
      registerMpTank(p.id, p.name, p.tankIdx, sp.x, sp.y, sp.a);
      start.push({ id: p.id, name: p.name, tankIdx: p.tankIdx, x: sp.x, y: sp.y, a: sp.a });
    }
    NET.startMatch({ towns, obstacles, zones: ammoZones, roster: start });
    beginMpHud();
  }

  function startMpMatchClient(payload) {
    if (mpInMatch) return;
    try {
      if (!payload || !Array.isArray(payload.obstacles) || !Array.isArray(payload.zones) ||
          !Array.isArray(payload.towns) || !Array.isArray(payload.roster)) throw new Error('bad payload');
      mpInMatch = true;
      resetWorldState();
      player = null;
      obstacles = payload.obstacles.slice(0, 600);
      ammoZones = payload.zones.slice(0, 32);
      buildTerrainLayer(payload.towns.slice(0, 16));
      for (const r of payload.roster.slice(0, NET.MAX_PLAYERS)) {
        registerMpTank(String(r.id), sanitizeName(r.name), clampTank(r.tankIdx), num(r.x), num(r.y), num(r.a));
      }
      if (!player) throw new Error('not in roster');
    } catch (e) {
      console.error(e);
      mpInMatch = false;
      mpFinish('ERROR', 'Received invalid match data from the host.');
      return;
    }
    beginMpHud();
  }

  // ---------------- host simulation ----------------
  function mpHostTick(dt) {
    updatePlayer(dt);
    for (const e of enemies) {
      if (e.alive) applyTankControls(e, mpInputs[e.netId] || IDLE_INPUT, dt);
    }
    resolveTankTankCollisions();
    updateAmmoZoneTimers(dt);
    updateBullets(dt);
    updateCamera(dt);
    updateParticles(dt);
    updateUiTimers(dt);
    mpUpdateRespawns(dt);

    mpSnapAccum += dt;
    if (mpSnapAccum >= MP_SNAPSHOT_DT) {
      mpSnapAccum = 0;
      NET.broadcastToClients({ type: 'snapshot', snapshot: buildSnapshot() });
      mpRefreshScoreboard();
    }
  }

  function mpRegisterDeath(tank, cause) {
    tank.respawnT = MP_RESPAWN_TIME;
    const v = mpStats[tank.netId];
    if (v) v.deaths++;
    const k = tank.lastAttacker;
    const ks = (k && k !== tank) ? mpStats[k.netId] : null;
    if (ks) {
      ks.kills++;
      ks.score += 100;
      addKillFeed(null, `${ks.name} destroyed ${v ? v.name : 'a tank'}`);
    } else {
      addKillFeed(null, `${v ? v.name : 'A tank'} was lost (${String(cause || 'destroyed').toLowerCase()})`);
    }
  }

  function mpUpdateRespawns(dt) {
    for (const id in mpTanks) {
      const t = mpTanks[id];
      if (t.alive) continue;
      if (t.deathTimer > 0) t.deathTimer -= dt;
      t.respawnT -= dt;
      if (t.respawnT <= 0) mpRespawnTank(t);
    }
  }

  function mpRespawnTank(t) {
    const avoid = Object.values(mpTanks).filter(o => o !== t && o.alive);
    const sp = pickSpawn(avoid);
    const fresh = createTank(t.type, sp.x, sp.y, sp.a, t.isPlayer);
    Object.assign(t, fresh, { netId: t.netId, name: t.name });
    t.respawnT = 0;
    t.lastAttacker = null;
    t._tx = sp.x; t._ty = sp.y; t._ta = sp.a; t._tt = sp.a;
  }

  function packTank(t) {
    const p = t.parts, c = t.crew;
    const r1 = v => Math.round(v * 10) / 10;
    return {
      id: t.netId,
      x: r1(t.x), y: r1(t.y), a: +t.angle.toFixed(3), ta: +t.turretAngle.toFixed(3),
      al: t.alive ? 1 : 0, dt: +Math.max(0, t.deathTimer).toFixed(2), rt: +Math.max(0, t.respawnT || 0).toFixed(1),
      hp: Object.values(p).map(m => r1(m.hp)),   // layout order, identical on every peer
      cr: Object.values(c).map(m => m.alive ? Math.max(1, Math.round(m.hp)) : 0),
      ap: t.ammoAP, he: t.ammoHE, cu: t.currentAmmo === 'HE' ? 1 : 0,
      rl: t.reloading ? 1 : 0, rp: +t.reloadTimer.toFixed(2), rd: +t.reloadTime.toFixed(2),
      of: t.onFire ? 1 : 0, mf: +Math.max(0, t.muzzleFlash).toFixed(1),
      ro: +(t.recoilOffset || 0).toFixed(1), hf: +Math.max(0, t.hitFlash).toFixed(2),
      gb: t.gunBroken ? 1 : 0, sp: Math.round(t.speed),
    };
  }

  function buildSnapshot() {
    const tanks = [];
    for (const id in mpTanks) tanks.push(packTank(mpTanks[id]));
    const snap = {
      t: tanks,
      b: bullets.map(b => [Math.round(b.x), Math.round(b.y), Math.round(b.vx), Math.round(b.vy), b.ammo === 'HE' ? 1 : 0]),
      st: Object.keys(mpStats).map(id => [id, mpStats[id].kills, mpStats[id].deaths, mpStats[id].score]),
      z: ammoZones.map(z => z.active ? 1 : 0),
    };
    // Full list, but only when it changed (the channel is reliable and ordered).
    if (mpDeadObs.size !== mpDeadSent) { snap.d = Array.from(mpDeadObs); mpDeadSent = mpDeadObs.size; }
    return snap;
  }

  // ---------------- client rendering ----------------
  function mpClientTick(dt) {
    NET.sendInput(collectLocalInput());

    // Ease every tank toward its latest authoritative position.
    const k = 1 - Math.exp(-dt * 20);
    for (const id in mpTanks) {
      const t = mpTanks[id];
      t.x += (t._tx - t.x) * k;
      t.y += (t._ty - t.y) * k;
      t.angle += angleDelta(t._ta, t.angle) * k;
      t.turretAngle += angleDelta(t._tt, t.turretAngle) * k;
    }
    // Coast shells between snapshots so they move smoothly.
    for (const b of bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 8) b.trail.shift();
    }
    updateCamera(dt);
    updateParticles(dt);
    updateUiTimers(dt);
  }

  function applySnapshot(s) {
    if (netRole !== 'client' || !mpInMatch || !s || !Array.isArray(s.t)) return;

    for (const d of s.t) {
      const t = mpTanks[d.id];
      if (!t || !Array.isArray(d.hp) || !Array.isArray(d.cr)) continue;
      const parts = Object.values(t.parts), crew = Object.values(t.crew);
      if (d.hp.length !== parts.length || d.cr.length !== crew.length) continue;
      const wasAlive = t.alive;
      const health = () => parts.reduce((s, p) => s + p.hp, 0) + crew.reduce((s, m) => s + m.hp, 0);
      const before = health();

      t._tx = num(d.x); t._ty = num(d.y); t._ta = num(d.a); t._tt = num(d.ta);
      if (Math.hypot(t._tx - t.x, t._ty - t.y) > 250 || (d.al && !wasAlive)) {
        t.x = t._tx; t.y = t._ty; t.angle = t._ta; t.turretAngle = t._tt;
      }
      t.alive = !!d.al;
      t.deathTimer = num(d.dt);
      t.respawnT = num(d.rt);
      parts.forEach((p, i) => { p.hp = num(d.hp[i]); });
      crew.forEach((m, i) => { const v = num(d.cr[i]); m.alive = v > 0; m.hp = v; });
      t.ammoAP = num(d.ap); t.ammoHE = num(d.he);
      t.currentAmmo = (t === player && wantAmmo) ? wantAmmo : (d.cu ? 'HE' : 'AP');
      t.reloading = !!d.rl; t.reloadTimer = num(d.rp); t.reloadTime = num(d.rd, 1) || 1;
      t.onFire = !!d.of; t.muzzleFlash = num(d.mf); t.recoilOffset = num(d.ro); t.hitFlash = num(d.hf);
      t.gunBroken = !!d.gb; t.speed = num(d.sp);

      if (t === player && t.alive && wasAlive) {
        if (health() < before - 0.5) { showDamageFlash(); shakeTimer = 8; shakeIntensity = 4; }
      }
    }

    bullets = (Array.isArray(s.b) ? s.b : []).slice(0, 300).map(a => {
      const x = num(a[0]), y = num(a[1]), vx = num(a[2]), vy = num(a[3]);
      return {
        x, y, vx, vy, life: 1,
        color: a[4] ? AMMO_TYPES.HE.color : AMMO_TYPES.AP.color,
        trail: [{ x: x - vx * 0.03, y: y - vy * 0.03 }, { x, y }],
      };
    });

    if (Array.isArray(s.st)) {
      const next = Object.create(null);
      for (const r of s.st) {
        const t = mpTanks[r[0]];
        next[r[0]] = { name: t ? t.name : 'Player', kills: num(r[1]), deaths: num(r[2]), score: num(r[3]) };
      }
      mpStats = next;
    }
    if (Array.isArray(s.z)) s.z.forEach((v, i) => { if (ammoZones[i]) ammoZones[i].active = !!v; });
    if (Array.isArray(s.d) && s.d.length !== mpDeadCount) {
      mpDeadCount = s.d.length;
      const dead = new Set(s.d);
      obstacles = obstacles.filter(o => !dead.has(o.oid));
    }
    mpRefreshScoreboard();
  }

  function handleFx(fx) {
    if (netRole !== 'client' || !mpInMatch || !fx) return;
    switch (fx.k) {
      case 'boom':
        createExplosion(num(fx.x), num(fx.y), Math.max(5, Math.min(300, num(fx.r, 30))));
        break;
      case 'shot':
        AudioSystem.playGunshot(fx.id === myNetId, num(fx.cal, 75), fx.x == null ? undefined : num(fx.x), fx.y == null ? undefined : num(fx.y));
        break;
      case 'hit': {
        const h = HIT_TEXT[fx.r];
        if (h && fx.o === myNetId) hitBanner(h[0], h[1], fx.r === 'kill');
        if (fx.v === myNetId && fx.r !== 'kill') damageFrom(num(fx.ax), num(fx.ay));
        break;
      }
      case 'feed':
        addKillFeed(fx.tn ? { type: { name: String(fx.tn).slice(0, 30) } } : null, String(fx.m || '').slice(0, 120));
        break;
    }
  }

  // ---------------- scoreboard / match end ----------------
  function mpStandings() {
    return Object.keys(mpStats)
      .map(id => Object.assign({ id, alive: mpTanks[id] ? mpTanks[id].alive : false }, mpStats[id]))
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  }

  function mpRefreshScoreboard() {
    const list = mpStandings();
    const key = list.map(p => `${p.id}|${p.kills}|${p.deaths}|${p.alive ? 1 : 0}`).join(';');
    if (key === mpScoreKey) return;
    mpScoreKey = key;
    const box = byId('mp-scoreboard-rows');
    box.textContent = '';
    for (const p of list) {
      const row = document.createElement('div');
      row.className = 'mp-score-row' + (p.id === myNetId ? ' me' : '') + (p.alive ? '' : ' dead');
      const nm = document.createElement('span');
      nm.className = 'msr-name';
      nm.textContent = p.name;
      const kd = document.createElement('span');
      kd.textContent = `${p.kills} / ${p.deaths}`;
      row.appendChild(nm);
      row.appendChild(kd);
      box.appendChild(row);
    }
  }

  function hostEndMatch() {
    if (netRole !== 'host') return;
    NET.endMatch('The host ended the match.');
    mpFinish('MATCH OVER', 'You ended the match.');
  }

  function mpFinish(title, msg) {
    if (!netRole) return;
    gameRunning = false;
    AudioSystem.stopEngine();
    clearInterval(mpListTimer);
    clearTimeout(mpJoinTimer);
    const standings = mpStandings();
    netRole = null;
    mpInLobby = false; mpInMatch = false;
    wantAmmo = null;
    hideMpHud();

    document.querySelector('#gameover-screen h1').textContent = title;
    const box = byId('go-stats');
    box.textContent = '';
    const m = document.createElement('div');
    m.className = 'go-msg';
    m.textContent = msg;
    box.appendChild(m);
    standings.forEach((p, i) => {
      const r = document.createElement('div');
      r.className = 'go-row';
      const a = document.createElement('span');
      a.textContent = `${i + 1}. ${p.name}`;
      const b = document.createElement('span');
      b.textContent = `${p.kills} K / ${p.deaths} D`;
      r.appendChild(a); r.appendChild(b);
      box.appendChild(r);
    });
    byId('restart-btn').textContent = 'RETURN TO MENU';
    showScreen('gameover-screen');
    mpScheduleTeardown(600);
  }

  // ============ START ============
  const nationOf = t => GERMAN_TANKS.includes(TANK_TYPES.indexOf(t)) ? 'GERMANY' : 'USSR';
  const kmh = t => Math.round(t.speed * 60 / PX_PER_M * 3.6);   // speed is ×60 px/s at full throttle

  // Hangar stats: [label, value text, bar fraction against the best tank].
  function tankStats(t) {
    const max = f => Math.max(...TANK_TYPES.map(f));
    return [
      ['Penetration', `${t.gun.pen} mm`, t.gun.pen / max(x => x.gun.pen)],
      ['APHE filler', `${t.gun.filler} g TNT`, t.gun.filler / max(x => x.gun.filler)],
      ['Crew / ammo', `${LAYOUTS[t.id].filter(m => m.kind === 'crew').length} / ${t.ammo.ap + t.ammo.he} rds`, (t.ammo.ap + t.ammo.he) / max(x => x.ammo.ap + x.ammo.he)],
      ['Reload', `${t.gun.reload.toFixed(1)} s`, Math.min(...TANK_TYPES.map(x => x.gun.reload)) / t.gun.reload],
      ['Range', `${Math.round(t.gun.range / PX_PER_M)} m`, t.gun.range / max(x => x.gun.range)],
      ['Armor F / S / R', `${t.armor.front} / ${t.armor.side} / ${t.armor.rear}`, t.armor.front / max(x => x.armor.front)],
      ['Turret armor', `${t.armor.turret} mm`, t.armor.turret / max(x => x.armor.turret)],
      ['Top speed', `${kmh(t)} km/h`, t.speed / max(x => x.speed)],
      ['Turret traverse', `${Math.round(t.traverse * 180 / Math.PI)}°/s`, t.traverse / max(x => x.traverse)],
    ];
  }

  function showTankDetails(t) {
    byId('sp-preview-nation').textContent = nationOf(t);
    byId('sp-preview-name').textContent = t.name;
    byId('sp-preview-img').src = tankIconURL(t, 4);
    const grid = byId('sp-preview-stats');
    grid.textContent = '';
    for (const [lbl, val, f] of tankStats(t)) {
      const d = document.createElement('div');
      d.className = 'stat';
      d.innerHTML = '<div class="row"><span class="lbl"></span><span class="val"></span></div><div class="bar"><i></i></div>';
      d.querySelector('.lbl').textContent = lbl;
      d.querySelector('.val').textContent = val;
      d.querySelector('i').style.width = Math.round(f * 100) + '%';
      grid.appendChild(d);
    }
  }

  function buildTankSelect(containerId, withDetails) {
    const container = byId(containerId);
    TANK_TYPES.forEach((tk, idx) => {
      const div = document.createElement('div');
      div.className = 'tank-option' + (idx === 3 ? ' selected' : '');
      div.dataset.idx = idx;
      div.innerHTML = `
        <div class="icon"><img src="${tankIconURL(tk, 2)}" alt=""></div>
        <div class="info">
          <div class="name">${tk.name}</div>
          <div class="stats">${tk.gun.caliber} mm gun · ${tk.armor.front} mm front</div>
        </div>
        <span class="nat">${nationOf(tk) === 'USSR' ? 'USSR' : 'GER'}</span>
      `;
      div.addEventListener('click', () => {
        container.querySelectorAll('.tank-option').forEach(el => el.classList.remove('selected'));
        div.classList.add('selected');
        if (withDetails) showTankDetails(tk);
      });
      container.appendChild(div);
    });
    if (withDetails) showTankDetails(TANK_TYPES[3]);
  }

  function startGame() {
    gameMode = GAME_MODES.SINGLE;
    netRole = null;
    wantAmmo = null;
    mpTanks = Object.create(null);
    hideMpHud();

    const tankIdx = parseInt(document.querySelector('#tank-select .tank-option.selected')?.dataset.idx || '3');
    const tankType = TANK_TYPES[tankIdx];

    bullets = [];
    enemies = [];
    particles = [];
    explosions = [];
    damageNumbers = [];
    gameTime = 0;
    score = 0;
    killCount = 0;
    wave = 1;
    waveState = 'intermission';
    intermissionTimer = 3.0;
    waveEnemiesRemaining = 0;
    currentWaveConfig = getWaveConfig(1);
    aiSkill = currentWaveConfig.aiSkill;
    spawnTimer = 1.2;

    generateMap();
    const start = clearSpotNear(MAP_W / 2, MAP_H / 2, 50);
    player = createTank(tankType, start.x, start.y, 0, true);
    setupDamagePanel(tankType);

    document.getElementById('start-screen').style.display = 'none';
    document.getElementById('gameover-screen').style.display = 'none';
    banner = null; waveBanner = null; dmgArcs = [];
    cam.snap = true;
    paused = false;
    gameRunning = true;
    lastTime = performance.now();
    AudioSystem.init();
  }

  // ============ SCREEN NAVIGATION ============
  function showScreen(id) {
    ['mode-select-screen', 'start-screen', 'multiplayer-screen', 'lobby-screen', 'gameover-screen']
      .forEach(s => { document.getElementById(s).style.display = (s === id) ? 'flex' : 'none'; });
  }

  // Menu sounds for every button and hangar tank card.
  const UI_SOUND = 'button, .tank-option';
  document.addEventListener('click', e => { if (e.target.closest(UI_SOUND)) AudioSystem.playClick(); });
  document.addEventListener('mouseover', e => {
    const el = e.target.closest(UI_SOUND);
    if (el && !el.disabled && !el.contains(e.relatedTarget)) AudioSystem.playHover();
  });

  document.getElementById('mode-singleplayer').addEventListener('click', () => {
    gameMode = GAME_MODES.SINGLE;
    showScreen('start-screen');
  });

  document.getElementById('mode-multiplayer').addEventListener('click', enterMultiplayer);

  document.getElementById('sp-back-btn').addEventListener('click', () => {
    gameMode = null;
    showScreen('mode-select-screen');
  });

  document.getElementById('mp-back-btn').addEventListener('click', mpLeaveToMenu);
  document.getElementById('lobby-leave-btn').addEventListener('click', mpLeaveToMenu);
  document.getElementById('mp-create-btn').addEventListener('click', mpCreateLobby);
  document.getElementById('mp-refresh-btn').addEventListener('click', () => NET.requestLobbyList());
  document.getElementById('lobby-start-btn').addEventListener('click', hostStartMatch);
  document.getElementById('mp-match-btn').addEventListener('click', () => {
    if (netRole === 'host') hostEndMatch();
    else mpLeaveToMenu();
  });
  window.addEventListener('beforeunload', () => { try { NET.exitMultiplayer(); } catch (e) {} });

  document.getElementById('start-btn').addEventListener('click', startGame);
  document.getElementById('resume-btn').addEventListener('click', () => setPaused(false));
  document.getElementById('quit-btn').addEventListener('click', () => {
    setPaused(false);
    gameRunning = false;
    AudioSystem.stopEngine();
    gameMode = null;
    showScreen('mode-select-screen');
  });
  document.getElementById('restart-btn').addEventListener('click', () => {
    if (gameMode === GAME_MODES.MULTI) {
      mpFlushTeardown();
      gameMode = null;
      showScreen('mode-select-screen');
    } else {
      showScreen('start-screen');
    }
  });

  // ---- boot ----
  buildTankSprites();   // before the menus: their icons come from the sprites
  buildTankSelect('tank-select', true);
  buildTankSelect('mp-tank-select', false);
  buildAtmosphericSprites();
  fitCanvas();
  window.addEventListener('resize', fitCanvas);
  requestAnimationFrame(gameLoop);
})();