// Shared game configuration, vehicles, Mario Kart abilities, biomes, and tuning defaults

export const WORLD_CONFIG = {
  WORLD_SIZE: 4800,
  HALF_WORLD: 2400,
  CHUNK_SIZE: 60,        // 80 x 80 chunks = 6,400 city/biome blocks (2x width & length!)
  ROAD_WIDTH: 14,
  HIGHWAY_WIDTH: 22,
  VIEW_CHUNK_RADIUS: 5,  // 11x11 chunks active around camera (~660x660 visible area + deep POV horizon)
  WATER_Y: -1.6,
  BRIDGE_Y: 1.8,
};

export const BIOMES = {
  city: {
    id: 'city',
    name: 'Sunny Metro City',
    skyTop: [0.34, 0.68, 0.98],
    skyBottom: [0.76, 0.91, 1.0],
    fogColor: [0.72, 0.88, 0.99],
    grassA: '#58c948',
    grassB: '#4db83d',
    road: '#3b4049',
    sidewalk: '#cfd5dd',
    water: '#28b6ea',
    sunColor: [1.0, 0.97, 0.88],
    ambientColor: [0.46, 0.54, 0.68],
  },
  desert: {
    id: 'desert',
    name: 'Canyon Desert Highway',
    skyTop: [0.96, 0.56, 0.26],
    skyBottom: [1.0, 0.86, 0.62],
    fogColor: [0.98, 0.82, 0.60],
    grassA: '#e7b46a',
    grassB: '#dba357',
    road: '#4a413b',
    sidewalk: '#d8c3a5',
    water: '#2dc4d6',
    sunColor: [1.0, 0.90, 0.74],
    ambientColor: [0.58, 0.48, 0.42],
  },
  snow: {
    id: 'snow',
    name: 'Alpine Snow Town',
    skyTop: [0.46, 0.70, 0.94],
    skyBottom: [0.88, 0.95, 1.0],
    fogColor: [0.86, 0.93, 0.99],
    grassA: '#eef5fb',
    grassB: '#ddeaf6',
    road: '#46505e',
    sidewalk: '#bcc9d8',
    water: '#4ec9f5',
    sunColor: [0.98, 0.99, 1.0],
    ambientColor: [0.56, 0.64, 0.78],
  },
};

export const CHARACTER_MODES = [
  {
    id: 'car_driver',
    name: 'People on Car',
    tagline: 'Your custom photo pops out of the roof while you drift',
  },
  {
    id: 'photo_car',
    name: 'Look Like a Car',
    tagline: 'You ARE the car — your photo becomes a rolling 3D car on wheels',
  },
  {
    id: 'runner',
    name: 'Just Myself (On Foot)',
    tagline: 'Sprint away from the cops on your own two feet at turbo speed',
  },
];

export const VEHICLES = [
  {
    id: 'sedan',
    name: 'Getaway Coupe',
    color: '#ef4444',
    accent: '#fef08a',
    speed: 44,
    accel: 34,
    handling: 3.3,
    drift: 0.88,
    mass: 1.0,
    maxHp: 100,
    radius: 2.1,
  },
  {
    id: 'muscle',
    name: 'V8 Muscle Beast',
    color: '#f97316',
    accent: '#1e293b',
    speed: 50,
    accel: 38,
    handling: 2.95,
    drift: 0.92,
    mass: 1.25,
    maxHp: 115,
    radius: 2.25,
  },
  {
    id: 'kart',
    name: 'Pipe Frame Kart',
    color: '#22c55e',
    accent: '#ffffff',
    speed: 47,
    accel: 44,
    handling: 4.1,
    drift: 0.85,
    mass: 0.82,
    maxHp: 85,
    radius: 1.85,
  },
  {
    id: 'supercar',
    name: 'Apex Hypercar',
    color: '#eab308',
    accent: '#111827',
    speed: 56,
    accel: 42,
    handling: 3.55,
    drift: 0.89,
    mass: 1.05,
    maxHp: 95,
    radius: 2.15,
  },
  {
    id: 'monster',
    name: 'Crusher 4x4',
    color: '#3b82f6',
    accent: '#fde047',
    speed: 43,
    accel: 31,
    handling: 2.8,
    drift: 0.86,
    mass: 1.85,
    maxHp: 155,
    radius: 2.65,
  },
  {
    id: 'convertible',
    name: 'Miami Drop-Top',
    color: '#ec4899',
    accent: '#ffffff',
    speed: 49,
    accel: 36,
    handling: 3.5,
    drift: 0.90,
    mass: 1.0,
    maxHp: 95,
    radius: 2.1,
  },
  {
    id: 'van',
    name: 'Party Ice-Cream Van',
    color: '#a855f7',
    accent: '#fbcfe8',
    speed: 40,
    accel: 28,
    handling: 2.7,
    drift: 0.87,
    mass: 1.65,
    maxHp: 145,
    radius: 2.45,
  },
  {
    id: 'pickup',
    name: 'Baja Trophy Truck',
    color: '#14b8a6',
    accent: '#fef9c3',
    speed: 48,
    accel: 35,
    handling: 3.15,
    drift: 0.90,
    mass: 1.45,
    maxHp: 130,
    radius: 2.35,
  },
  {
    id: 'f1',
    name: 'Turbo Open-Wheel',
    color: '#dc2626',
    accent: '#f8fafc',
    speed: 58,
    accel: 47,
    handling: 4.25,
    drift: 0.84,
    mass: 0.88,
    maxHp: 82,
    radius: 2.05,
  },
  {
    id: 'mini',
    name: 'Pocket Buggy',
    color: '#06b6d4',
    accent: '#fde047',
    speed: 45,
    accel: 43,
    handling: 4.4,
    drift: 0.86,
    mass: 0.76,
    maxHp: 80,
    radius: 1.7,
  },
  {
    id: 'dozer',
    name: 'Wrecking Rig',
    color: '#f59e0b',
    accent: '#1f2937',
    speed: 39,
    accel: 29,
    handling: 2.55,
    drift: 0.83,
    mass: 2.3,
    maxHp: 185,
    radius: 2.8,
  },
  {
    id: 'gold',
    name: '24K Legend Cruiser',
    color: '#fbbf24',
    accent: '#fef3c7',
    speed: 54,
    accel: 43,
    handling: 3.8,
    drift: 0.90,
    mass: 1.35,
    maxHp: 135,
    radius: 2.2,
  },
];

export const COP_VEHICLES = [
  {
    id: 'cop_cruiser',
    copType: 'cruiser',
    name: 'Police Interceptor',
    icon: '🚔',
    color: '#1e293b',
    accent: '#f8fafc',
    speed: 51,
    accel: 41,
    handling: 3.6,
    drift: 0.89,
    mass: 1.35,
    maxHp: 125,
    radius: 2.15,
    flying: false,
    hasMissile: false,
    missileCooldown: 2.0,
    desc: 'Fast V8 pursuit cruiser with siren surge & PIT slam',
  },
  {
    id: 'cop_swat',
    copType: 'swat',
    name: 'Armored SWAT Truck',
    icon: '🛡️',
    color: '#1e3a8a',
    accent: '#93c5fd',
    speed: 45,
    accel: 34,
    handling: 2.95,
    drift: 0.86,
    mass: 2.0,
    maxHp: 175,
    radius: 2.5,
    flying: false,
    hasMissile: false,
    missileCooldown: 2.0,
    desc: 'Heavy battering-ram truck that boxes in & wrecks runners',
  },
  {
    id: 'cop_heli',
    copType: 'heli',
    name: 'Police Attack Heli',
    icon: '🚁',
    color: '#0f172a',
    accent: '#38bdf8',
    speed: 55,
    accel: 46,
    handling: 3.9,
    drift: 0.92,
    mass: 1.4,
    maxHp: 135,
    radius: 2.2,
    flying: true,
    hoverY: 11.5,
    hasMissile: true,
    missileCooldown: 2.0,
    desc: 'Flies over buildings & rivers! Fires air-to-ground missiles (2s cooldown)',
  },
  {
    id: 'cop_tank',
    copType: 'tank',
    name: 'Heavy Police Tank',
    icon: '🪖',
    color: '#365314',
    accent: '#a3e635',
    speed: 40,
    accel: 31,
    handling: 2.85,
    drift: 0.82,
    mass: 2.6,
    maxHp: 220,
    radius: 2.75,
    flying: false,
    hasMissile: true,
    missileCooldown: 2.0,
    desc: 'Unstoppable armored tank! Fires cannon missiles (2s cooldown)',
  },
];

export const ABILITIES = [
  {
    id: 'tactical_nuke',
    name: 'Tactical Nuke',
    shortName: 'NUKE',
    icon: '☢️',
    color: '#84cc16',
    desc: 'Calls a sky-drop Tactical Nuke with a towering 3D mushroom cloud that vaporizes cops & blasts rivals within 75m',
    weight: 0.25,
    featured: true,
  },
  {
    id: 'homing_rocket',
    name: 'Twin-Rocket RPG',
    shortName: 'TWIN RPG',
    icon: '🚀',
    color: '#ef4444',
    desc: 'Fires TWO homing RPG warheads side-by-side that lock onto cops and rivals',
    weight: 1.35,
  },
  {
    id: 'sugar_rush',
    name: '3x Sugar Rush',
    shortName: 'SUGAR 3X',
    icon: '🍭',
    color: '#f472b6',
    desc: 'Insane 3x mushroom hyper-speed burst with candy wall-ricochet and cop bowling',
    weight: 1.15,
  },
  {
    id: 'triple_boost',
    name: 'Triple Turbo Shrooms',
    shortName: '3X TURBO',
    icon: '🍄',
    color: '#f97316',
    charges: 3,
    desc: 'Three blazing speed bursts that smash straight through fences and traffic',
    weight: 1.35,
  },
  {
    id: 'star_power',
    name: 'Rainbow Star Power',
    shortName: 'STAR POWER',
    icon: '⭐',
    color: '#facc15',
    desc: '8 seconds of rainbow invincibility, super speed, and instant cop knockouts',
    weight: 0.85,
  },
  {
    id: 'mega_giant',
    name: 'Mega Giant Growth',
    shortName: 'MEGA GIANT',
    icon: '🦖',
    color: '#ec4899',
    desc: 'Grow huge for 9 seconds and flatten police cars, SWAT vans, and obstacles',
    weight: 0.9,
  },
  {
    id: 'banana_bunch',
    name: 'Triple Banana Trap',
    shortName: '3X BANANAS',
    icon: '🍌',
    color: '#eab308',
    charges: 3,
    desc: 'Drop three giant bananas behind you that send cops and friends spinning out',
    weight: 1.3,
  },
  {
    id: 'bomb_toss',
    name: 'Bob-omb Lob',
    shortName: 'BOB-OMB',
    icon: '💣',
    color: '#3b82f6',
    desc: 'Lob a bouncing bomb ahead that erupts in a massive shockwave fireball',
    weight: 1.15,
  },
  {
    id: 'lightning_zap',
    name: 'Thunder Shrinking Bolt',
    shortName: 'LIGHTNING',
    icon: '⚡',
    color: '#38bdf8',
    desc: 'Zaps and shrinks all nearby police and rivals, cutting their speed in half',
    weight: 0.75,
  },
  {
    id: 'super_horn',
    name: 'Super Shockwave Horn',
    shortName: 'SHOCKWAVE',
    icon: '📢',
    color: '#a855f7',
    desc: 'Unleashes a huge 360-degree sonic boom that flings away every cop around you',
    weight: 1.1,
  },
];

export const WANTED_LEVELS = [
  { stars: 1, timeSec: 0,   maxCops: 4,  types: ['cruiser'], speedMult: 0.94, label: 'Patrol Chase' },
  { stars: 2, timeSec: 22,  maxCops: 7,  types: ['cruiser', 'suv'], speedMult: 1.0, label: 'County Backup' },
  { stars: 3, timeSec: 50,  maxCops: 10, types: ['cruiser', 'suv', 'swat'], speedMult: 1.06, label: 'SWAT Response' },
  { stars: 4, timeSec: 85,  maxCops: 13, types: ['suv', 'swat', 'heli', 'army'], speedMult: 1.12, label: 'Air & Military' },
  { stars: 5, timeSec: 125, maxCops: 16, types: ['swat', 'heli', 'army', 'tank'], speedMult: 1.18, label: 'Maximum Lockdown' },
];

export const DEFAULT_KEYBINDS = {
  steerLeft: ['KeyA', 'ArrowLeft'],
  steerRight: ['KeyD', 'ArrowRight'],
  brake: ['KeyS', 'ArrowDown', 'ShiftLeft'],
  gas: ['KeyW', 'ArrowUp'],
  useItem: ['Space', 'KeyE'],
  horn: ['KeyH', 'KeyQ'],
  cycleCamera: ['KeyC'],
  voicePtt: ['KeyV'],
  pause: ['Escape'],
};

export function formatKeyCodeLabel(code) {
  if (!code || typeof code !== 'string') return '—';
  if (code.startsWith('Key')) return code.slice(3).toUpperCase();
  if (code.startsWith('Digit')) return code.slice(5);
  const map = {
    Space: 'SPACE',
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ShiftLeft: 'SHIFT',
    ShiftRight: 'R-SHIFT',
    ControlLeft: 'CTRL',
    ControlRight: 'R-CTRL',
    AltLeft: 'OPT',
    AltRight: 'R-OPT',
    MetaLeft: 'CMD',
    MetaRight: 'R-CMD',
    Enter: 'ENTER',
    Tab: 'TAB',
    Backspace: 'BACK',
    Escape: 'ESC',
    Comma: ',',
    Period: '.',
    Slash: '/',
    Semicolon: ';',
    Quote: "'",
  };
  return map[code] || code.toUpperCase();
}

export const HUD_LAYOUT_PRESETS = {
  thumbs: {
    steerLeft:  { xPct: 10, yPct: 84, scale: 1.0, opacity: 0.92 },
    steerRight: { xPct: 24, yPct: 84, scale: 1.0, opacity: 0.92 },
    joystick:   { xPct: 15, yPct: 80, scale: 1.0, opacity: 0.92 },
    brake:      { xPct: 74, yPct: 86, scale: 1.05, opacity: 0.96 },
    gas:        { xPct: 89, yPct: 86, scale: 1.0, opacity: 0.95 },
    useItem:    { xPct: 88, yPct: 65, scale: 1.0, opacity: 0.98 },
    horn:       { xPct: 62, yPct: 88, scale: 0.95, opacity: 0.9 },
    voiceMute:  { xPct: 38, yPct: 88, scale: 0.88, opacity: 0.9 },
    carRadio:   { xPct: 50, yPct: 88, scale: 0.88, opacity: 0.9 },
  },
  claw: {
    // 4-Finger Claw Setup: Brake on top-left index finger, Item on top-right index finger, thumbs steer below!
    steerLeft:  { xPct: 12, yPct: 83, scale: 1.08, opacity: 0.92 },
    steerRight: { xPct: 88, yPct: 83, scale: 1.08, opacity: 0.92 },
    joystick:   { xPct: 16, yPct: 80, scale: 1.05, opacity: 0.92 },
    brake:      { xPct: 14, yPct: 24, scale: 1.15, opacity: 0.96 },
    gas:        { xPct: 74, yPct: 84, scale: 1.0, opacity: 0.95 },
    useItem:    { xPct: 86, yPct: 26, scale: 1.08, opacity: 0.98 },
    horn:       { xPct: 28, yPct: 24, scale: 0.95, opacity: 0.88 },
    voiceMute:  { xPct: 38, yPct: 88, scale: 0.88, opacity: 0.9 },
    carRadio:   { xPct: 50, yPct: 88, scale: 0.88, opacity: 0.9 },
  },
  lefty: {
    // Left-handed action cluster, right-handed steering!
    steerLeft:  { xPct: 74, yPct: 84, scale: 1.0, opacity: 0.92 },
    steerRight: { xPct: 89, yPct: 84, scale: 1.0, opacity: 0.92 },
    joystick:   { xPct: 84, yPct: 80, scale: 1.0, opacity: 0.92 },
    brake:      { xPct: 26, yPct: 86, scale: 1.05, opacity: 0.96 },
    gas:        { xPct: 11, yPct: 86, scale: 1.0, opacity: 0.95 },
    useItem:    { xPct: 12, yPct: 65, scale: 1.0, opacity: 0.98 },
    horn:       { xPct: 38, yPct: 88, scale: 0.95, opacity: 0.9 },
    voiceMute:  { xPct: 50, yPct: 88, scale: 0.88, opacity: 0.9 },
    carRadio:   { xPct: 62, yPct: 88, scale: 0.88, opacity: 0.9 },
  },
};

export function cloneHudLayout(presetName = 'thumbs') {
  const src = HUD_LAYOUT_PRESETS[presetName] || HUD_LAYOUT_PRESETS.thumbs;
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    out[k] = { ...v };
  }
  return out;
}

export function cloneKeybinds(src = DEFAULT_KEYBINDS) {
  const out = {};
  for (const [k, v] of Object.entries(DEFAULT_KEYBINDS)) {
    out[k] = Array.isArray(src?.[k]) && src[k].length > 0 ? [...src[k]] : [...v];
  }
  return out;
}

const DROP_SLIDER_ANCHORS = [
  [0, 0.1],
  [20, 5],
  [50, 100],
  [80, 500],
  [100, 1000],
];

export function clampDropRatePct(val) {
  if (val === null || val === undefined || val === '') return 100;
  const num = Number(val);
  if (!Number.isFinite(num)) return 100;
  const clamped = Math.max(0.1, Math.min(1000, num));
  return Math.round(clamped * 10) / 10;
}

export function createDefaultItemWeights() {
  const out = {};
  for (const ab of ABILITIES) {
    out[ab.id] = 100;
  }
  return out;
}

export function cloneItemWeights(src) {
  const out = {};
  for (const ab of ABILITIES) {
    out[ab.id] = clampDropRatePct(src?.[ab.id] ?? 100);
  }
  return out;
}

export function sliderToDropPct(t) {
  const num = Number(t);
  const clampedT = Number.isFinite(num) ? Math.max(0, Math.min(100, num)) : 50;
  for (let i = 0; i < DROP_SLIDER_ANCHORS.length - 1; i++) {
    const [t0, p0] = DROP_SLIDER_ANCHORS[i];
    const [t1, p1] = DROP_SLIDER_ANCHORS[i + 1];
    if (clampedT <= t1 || i === DROP_SLIDER_ANCHORS.length - 2) {
      const u = (clampedT - t0) / (t1 - t0);
      const raw = p0 + u * (p1 - p0);
      const clean = raw < 10 ? Math.round(raw * 10) / 10 : Math.round(raw);
      return clampDropRatePct(clean);
    }
  }
  return 100;
}

export function dropPctToSlider(pct) {
  const p = clampDropRatePct(pct);
  for (let i = 0; i < DROP_SLIDER_ANCHORS.length - 1; i++) {
    const [t0, p0] = DROP_SLIDER_ANCHORS[i];
    const [t1, p1] = DROP_SLIDER_ANCHORS[i + 1];
    if (p <= p1 || i === DROP_SLIDER_ANCHORS.length - 2) {
      const u = (p - p0) / (p1 - p0);
      const rawT = t0 + u * (t1 - t0);
      return Math.round(Math.max(0, Math.min(100, rawT)) * 100) / 100;
    }
  }
  return 50;
}

export function computeAbilityDropOdds(enabledItems = {}, itemWeights = {}, options = {}) {
  const en = enabledItems || {};
  const iw = itemWeights || {};
  const nukeKillDoubleOdds = options?.nukeKillDoubleOdds !== false;
  const playerKills = Math.max(0, Math.floor(Number(options?.playerKills) || 0));
  const rawWeights = {};
  let total = 0;
  for (const ab of ABILITIES) {
    if (en[ab.id] !== false) {
      let w = (ab.weight || 1) * (clampDropRatePct(iw[ab.id] ?? 100) / 100);
      if (ab.id === 'tactical_nuke' && nukeKillDoubleOdds && playerKills > 0) {
        w *= Math.pow(2, Math.min(8, playerKills));
      }
      rawWeights[ab.id] = w;
      total += w;
    } else {
      rawWeights[ab.id] = 0;
    }
  }
  const odds = {};
  for (const ab of ABILITIES) {
    odds[ab.id] = total > 0 && rawWeights[ab.id] > 0 ? (rawWeights[ab.id] / total) * 100 : 0;
  }
  return odds;
}

export const VALID_RACER_VEHICLE_IDS = Object.freeze(VEHICLES.map((v) => v.id));
export const VALID_COP_VEHICLE_IDS = Object.freeze(COP_VEHICLES.map((c) => c.id));
export const ROOM_ABILITY_IDS = Object.freeze(ABILITIES.map((a) => a.id));

const RACER_VEHICLE_ID_SET = new Set(VALID_RACER_VEHICLE_IDS);
const COP_VEHICLE_ID_SET = new Set(VALID_COP_VEHICLE_IDS);
const VALID_BIOME_SET = new Set(Object.keys(BIOMES));
const VALID_CHAR_MODE_SET = new Set(CHARACTER_MODES.map((m) => m.id));
export const VALID_VOICE_MODES = Object.freeze(['off', 'party', 'teams', 'proximity']);
export const VALID_VOICE_MODE_SET = new Set(VALID_VOICE_MODES);
export const VOICE_PROXIMITY_BOUNDS = Object.freeze({
  min: 20,
  max: 200,
  step: 5,
  default: 60,
});

export const BUILDING_DESTRUCTION_BOUNDS = Object.freeze({
  min: 0.25,
  max: 3.0,
  step: 0.05,
  default: 1.0,
});

export const VEHICLE_TUNING_BOUNDS = Object.freeze({
  speedMult: Object.freeze({ min: 0.5, max: 2.0, step: 0.05, default: 1.0, label: "Top Speed", unit: "%" }),
  driftMult: Object.freeze({ min: 0.5, max: 1.8, step: 0.05, default: 1.0, label: "Drift & Turning", unit: "%" }),
  massMult: Object.freeze({ min: 0.5, max: 2.5, step: 0.05, default: 1.0, label: "Smash Weight", unit: "%" }),
  scaleMult: Object.freeze({ min: 0.5, max: 2.0, step: 0.05, default: 1.0, label: "Character / Car Size", unit: "%" }),
  hpMult: Object.freeze({ min: 0.4, max: 3.0, step: 0.05, default: 1.0, label: "Health / Armor", unit: "%" }),
  missileReloadSec: Object.freeze({ min: 0.0, max: 6.0, step: 0.1, default: 2.0, label: "Cop Missile Reload Time", unit: "s" }),
  missileSpeedMult: Object.freeze({ min: 0.5, max: 2.2, step: 0.05, default: 1.0, label: "Cop Missile Speed", unit: "%" }),
  missileHomingMult: Object.freeze({ min: 0.0, max: 2.5, step: 0.05, default: 1.0, label: "Cop Missile Homing Tracking", unit: "%" }),
});

export const RACER_TUNING_KEYS = Object.freeze(["speedMult", "driftMult", "massMult", "scaleMult", "hpMult"]);
export const COP_TUNING_KEYS = Object.freeze([
  "speedMult",
  "driftMult",
  "massMult",
  "scaleMult",
  "hpMult",
  "missileReloadSec",
  "missileSpeedMult",
  "missileHomingMult",
]);

const ABILITY_FIELD_BOUNDS = Object.freeze({
  speedMult: Object.freeze({ min: 0.5, max: 2.5, step: 0.05, default: 1.0, label: "Speed", unit: "%" }),
  homingMult: Object.freeze({ min: 0.0, max: 3.0, step: 0.05, default: 1.0, label: "Homing Strength", unit: "%" }),
  radiusMult: Object.freeze({ min: 0.4, max: 2.5, step: 0.05, default: 1.0, label: "Blast / Shockwave Radius", unit: "%" }),
  powerMult: Object.freeze({ min: 0.4, max: 3.0, step: 0.05, default: 1.0, label: "Blast / Knockback Power", unit: "%" }),
  durationMult: Object.freeze({ min: 0.4, max: 2.5, step: 0.05, default: 1.0, label: "Duration", unit: "%" }),
  fuseMult: Object.freeze({ min: 0.3, max: 2.5, step: 0.05, default: 1.0, label: "Fuse Time", unit: "%" }),
  countdownMult: Object.freeze({ min: 0.4, max: 2.5, step: 0.05, default: 1.0, label: "Countdown Timer", unit: "%" }),
  scaleMult: Object.freeze({ min: 0.6, max: 2.0, step: 0.05, default: 1.0, label: "Giant Size", unit: "%" }),
  reloadSec: Object.freeze({ min: 0.0, max: 6.0, step: 0.1, default: 2.0, label: "Reload Time", unit: "s" }),
});

export const ABILITY_TUNING_DEFS = Object.freeze({
  cop_missile: Object.freeze({
    label: "Cop Missiles",
    fields: Object.freeze({
      speedMult: ABILITY_FIELD_BOUNDS.speedMult,
      homingMult: ABILITY_FIELD_BOUNDS.homingMult,
      radiusMult: ABILITY_FIELD_BOUNDS.radiusMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
      reloadSec: ABILITY_FIELD_BOUNDS.reloadSec,
    }),
    baselines: Object.freeze({ speed: 104, turnRate: 1.15, blastRadius: 5.8, damage: 36, reloadSec: 2.0 }),
  }),
  homing_rocket: Object.freeze({
    label: "Twin-Rocket RPG",
    fields: Object.freeze({
      speedMult: ABILITY_FIELD_BOUNDS.speedMult,
      homingMult: ABILITY_FIELD_BOUNDS.homingMult,
      radiusMult: ABILITY_FIELD_BOUNDS.radiusMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
    }),
    baselines: Object.freeze({ speed: 104, turnRate: 7.2, blastRadius: 9.5, maxPlayerDamage: 22 }),
  }),
  super_horn: Object.freeze({
    label: "Super Shockwave Horn",
    fields: Object.freeze({
      radiusMult: ABILITY_FIELD_BOUNDS.radiusMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
      durationMult: ABILITY_FIELD_BOUNDS.durationMult,
    }),
    baselines: Object.freeze({ maxRadius: 20.0, copForce: 58, visualSec: 0.55 }),
  }),
  bomb_toss: Object.freeze({
    label: "Bob-omb Lob",
    fields: Object.freeze({
      speedMult: ABILITY_FIELD_BOUNDS.speedMult,
      radiusMult: ABILITY_FIELD_BOUNDS.radiusMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
      fuseMult: ABILITY_FIELD_BOUNDS.fuseMult,
    }),
    baselines: Object.freeze({ lobHorizBase: 27.5, bvy: 16.5, blastRadius: 13.0, fuseSec: 1.4 }),
  }),
  tactical_nuke: Object.freeze({
    label: "Tactical Nuke",
    fields: Object.freeze({
      speedMult: ABILITY_FIELD_BOUNDS.speedMult,
      radiusMult: ABILITY_FIELD_BOUNDS.radiusMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
      countdownMult: ABILITY_FIELD_BOUNDS.countdownMult,
    }),
    baselines: Object.freeze({ countdownSec: 5.0, blastRadius: 65, copRadius: 75, collateralDamage: 55 }),
  }),
  lightning_zap: Object.freeze({
    label: "Thunder Shrinking Bolt",
    fields: Object.freeze({
      radiusMult: ABILITY_FIELD_BOUNDS.radiusMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
      durationMult: ABILITY_FIELD_BOUNDS.durationMult,
    }),
    baselines: Object.freeze({ zapRadius: 75, speedDamp: 0.52, copDur: 6.5, playerDur: 6.0 }),
  }),
  sugar_rush: Object.freeze({
    label: "3x Sugar Rush",
    fields: Object.freeze({
      speedMult: ABILITY_FIELD_BOUNDS.speedMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
      durationMult: ABILITY_FIELD_BOUNDS.durationMult,
    }),
    baselines: Object.freeze({ speedFactor: 2.35, fling: 48, durationSec: 4.5 }),
  }),
  star_power: Object.freeze({
    label: "Rainbow Star Power",
    fields: Object.freeze({
      speedMult: ABILITY_FIELD_BOUNDS.speedMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
      durationMult: ABILITY_FIELD_BOUNDS.durationMult,
    }),
    baselines: Object.freeze({ speedFactor: 1.32, fling: 42, durationSec: 8.0 }),
  }),
  mega_giant: Object.freeze({
    label: "Mega Giant Growth",
    fields: Object.freeze({
      speedMult: ABILITY_FIELD_BOUNDS.speedMult,
      scaleMult: ABILITY_FIELD_BOUNDS.scaleMult,
      powerMult: ABILITY_FIELD_BOUNDS.powerMult,
      durationMult: ABILITY_FIELD_BOUNDS.durationMult,
    }),
    baselines: Object.freeze({ speedFactor: 1.14, scaleFactor: 2.3, fling: 42, durationSec: 9.0 }),
  }),
});

export const ABILITY_TUNING_IDS = Object.freeze(Object.keys(ABILITY_TUNING_DEFS));

function isPlainObject(val) {
  if (val === null || typeof val !== "object" || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function readFiniteNumber(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function clampRound(val, min, max, fallback, decimals = 2) {
  const num = readFiniteNumber(val);
  if (num === null) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

function parseStrictBool(val) {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") {
    if (val === 1) return true;
    if (val === 0) return false;
    return undefined;
  }
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
    if (s === "false" || s === "0" || s === "no" || s === "off") return false;
  }
  return undefined;
}

function readBoolWithFallback(pat, cur, key, defaultVal) {
  let curVal = defaultVal;
  if (isPlainObject(cur) && Object.hasOwn(cur, key)) {
    const b = parseStrictBool(cur[key]);
    if (b !== undefined) {
      curVal = b;
    }
  }
  if (isPlainObject(pat) && Object.hasOwn(pat, key)) {
    const b = parseStrictBool(pat[key]);
    if (b !== undefined) return b;
  }
  return curVal;
}

function clonePerVehicleMap(perVeh) {
  const out = {};
  if (!isPlainObject(perVeh)) return out;
  for (const [id, entry] of Object.entries(perVeh)) {
    if (isPlainObject(entry)) {
      out[id] = { ...entry };
    }
  }
  return out;
}

export function createDefaultVehicleTuning() {
  return {
    racers: {
      team: {
        speedMult: 1.0,
        driftMult: 1.0,
        massMult: 1.0,
        scaleMult: 1.0,
        hpMult: 1.0,
      },
      perVehicle: {},
    },
    cops: {
      team: {
        speedMult: 1.0,
        driftMult: 1.0,
        massMult: 1.0,
        scaleMult: 1.0,
        hpMult: 1.0,
        missileReloadSec: 2.0,
        missileSpeedMult: 1.0,
        missileHomingMult: 1.0,
      },
      perVehicle: {},
    },
  };
}

function sanitizeVehicleBucket(srcBucket, baseBucket, roleKeys, validIds) {
  const outTeam = { ...baseBucket.team };
  if (isPlainObject(srcBucket) && Object.hasOwn(srcBucket, "team") && isPlainObject(srcBucket.team)) {
    for (const key of roleKeys) {
      if (Object.hasOwn(srcBucket.team, key)) {
        const b = VEHICLE_TUNING_BOUNDS[key];
        outTeam[key] = clampRound(srcBucket.team[key], b.min, b.max, outTeam[key], 2);
      }
    }
  }

  let outPer = {};
  const hasPerProp = isPlainObject(srcBucket) && Object.hasOwn(srcBucket, "perVehicle");
  if (!hasPerProp || srcBucket.perVehicle === undefined) {
    outPer = clonePerVehicleMap(baseBucket.perVehicle);
  } else if (srcBucket.perVehicle === null) {
    outPer = {};
  } else if (isPlainObject(srcBucket.perVehicle)) {
    const srcPer = srcBucket.perVehicle;
    for (const id of validIds) {
      if (!Object.hasOwn(srcPer, id)) continue;
      const srcEntry = srcPer[id];
      if (!isPlainObject(srcEntry)) continue;
      const cleanEntry = {};
      for (const key of roleKeys) {
        if (!Object.hasOwn(srcEntry, key)) continue;
        const n = readFiniteNumber(srcEntry[key]);
        if (n !== null) {
          const b = VEHICLE_TUNING_BOUNDS[key];
          cleanEntry[key] = clampRound(n, b.min, b.max, b.default, 2);
        }
      }
      if (Object.keys(cleanEntry).length > 0) {
        outPer[id] = cleanEntry;
      }
    }
  } else {
    outPer = clonePerVehicleMap(baseBucket.perVehicle);
  }

  return {
    team: outTeam,
    perVehicle: outPer,
  };
}

function sanitizeVehicleTuningFromCleanBase(input, cleanBase) {
  if (!isPlainObject(input)) {
    return {
      racers: {
        team: { ...cleanBase.racers.team },
        perVehicle: clonePerVehicleMap(cleanBase.racers.perVehicle),
      },
      cops: {
        team: { ...cleanBase.cops.team },
        perVehicle: clonePerVehicleMap(cleanBase.cops.perVehicle),
      },
    };
  }
  const srcRacers = Object.hasOwn(input, "racers") ? input.racers : undefined;
  const srcCops = Object.hasOwn(input, "cops") ? input.cops : undefined;
  return {
    racers: sanitizeVehicleBucket(srcRacers, cleanBase.racers, RACER_TUNING_KEYS, VALID_RACER_VEHICLE_IDS),
    cops: sanitizeVehicleBucket(srcCops, cleanBase.cops, COP_TUNING_KEYS, VALID_COP_VEHICLE_IDS),
  };
}

export function sanitizeVehicleTuning(input, fallback) {
  const defaults = createDefaultVehicleTuning();
  const cleanBase = isPlainObject(fallback) ? sanitizeVehicleTuningFromCleanBase(fallback, defaults) : defaults;
  return sanitizeVehicleTuningFromCleanBase(input, cleanBase);
}

function createDefaultSingleAbilityTuning(abId) {
  const def = ABILITY_TUNING_DEFS[abId];
  const entry = {};
  for (const [k, fDef] of Object.entries(def.fields)) {
    entry[k] = fDef.default;
  }
  if (abId === "cop_missile") {
    entry.unlimitedActive = true;
  }
  return entry;
}

export function createDefaultAbilityTuning() {
  const out = {};
  for (const abId of ABILITY_TUNING_IDS) {
    out[abId] = createDefaultSingleAbilityTuning(abId);
  }
  return out;
}

function sanitizeAbilityTuningFromCleanBase(input, cleanBase) {
  const out = {};
  for (const abId of ABILITY_TUNING_IDS) {
    out[abId] = { ...cleanBase[abId] };
  }
  if (out.cop_missile && !Object.hasOwn(out.cop_missile, "unlimitedActive")) {
    out.cop_missile.unlimitedActive = true;
  }
  if (!isPlainObject(input)) return out;

  for (const abId of ABILITY_TUNING_IDS) {
    if (!Object.hasOwn(input, abId)) continue;
    const srcAb = input[abId];
    if (srcAb === null) {
      out[abId] = createDefaultSingleAbilityTuning(abId);
      continue;
    }
    if (!isPlainObject(srcAb)) continue;
    const fields = ABILITY_TUNING_DEFS[abId].fields;
    for (const [fieldKey, fDef] of Object.entries(fields)) {
      if (!Object.hasOwn(srcAb, fieldKey)) continue;
      out[abId][fieldKey] = clampRound(srcAb[fieldKey], fDef.min, fDef.max, out[abId][fieldKey], 2);
    }
    if (abId === "cop_missile" && Object.hasOwn(srcAb, "unlimitedActive")) {
      const b = parseStrictBool(srcAb.unlimitedActive);
      if (b !== undefined) out[abId].unlimitedActive = b;
    }
  }
  return out;
}

export function sanitizeAbilityTuning(input, fallback) {
  const defaults = createDefaultAbilityTuning();
  const cleanBase = isPlainObject(fallback) ? sanitizeAbilityTuningFromCleanBase(fallback, defaults) : defaults;
  return sanitizeAbilityTuningFromCleanBase(input, cleanBase);
}

export function resolveEffectiveVehicleTuning(settings, role = "runner", vehicleId = null) {
  const safeSettings = settings && typeof settings === "object" ? settings : {};
  const isCop = role === "cop";
  const vehId = isCop
    ? (COP_VEHICLE_ID_SET.has(vehicleId)
        ? vehicleId
        : (COP_VEHICLE_ID_SET.has(safeSettings.copVehicleId) ? safeSettings.copVehicleId : "cop_heli"))
    : (RACER_VEHICLE_ID_SET.has(vehicleId)
        ? vehicleId
        : (RACER_VEHICLE_ID_SET.has(safeSettings.vehicleId) ? safeSettings.vehicleId : "sedan"));

  const vt = sanitizeVehicleTuning(safeSettings.vehicleTuning);
  const bucket = isCop ? vt.cops : vt.racers;
  const team = bucket.team;
  const ov = Object.hasOwn(bucket.perVehicle, vehId) ? bucket.perVehicle[vehId] : null;

  const inParty = Boolean(safeSettings.isParty);
  const rules = isPlainObject(safeSettings.lobbyRules) ? safeSettings.lobbyRules : {};
  const lockStats = rules.lockStats !== false;

  const pickLegacy = (prop, ruleProp) => {
    const localVal = readFiniteNumber(safeSettings[prop]);
    const ruleVal = readFiniteNumber(rules[ruleProp]);
    if (inParty && lockStats) {
      if (ruleVal !== null) return ruleVal;
      if (localVal !== null) return localVal;
      return 1.0;
    }
    return localVal !== null ? localVal : 1.0;
  };

  const legacyMap = {
    speedMult: pickLegacy("speedMult", "universalSpeedMult"),
    driftMult: pickLegacy("driftMult", "universalDriftMult"),
    massMult: pickLegacy("massMult", "universalMassMult"),
    scaleMult: pickLegacy("scaleMult", "universalScaleMult"),
  };

  const resolved = {
    speedMult: 1.0,
    driftMult: 1.0,
    accelMult: 1.0,
    massMult: 1.0,
    scaleMult: 1.0,
    hpMult: 1.0,
    missileReloadSec: 2.0,
    missileSpeedMult: 1.0,
    missileHomingMult: 1.0,
  };

  const keys = isCop ? COP_TUNING_KEYS : RACER_TUNING_KEYS;
  for (const k of keys) {
    const b = VEHICLE_TUNING_BOUNDS[k];
    const hasOv = ov !== null && Object.hasOwn(ov, k);
    if (hasOv) {
      resolved[k] = ov[k];
    } else if (
      Object.hasOwn(legacyMap, k) &&
      Math.abs(team[k] - b.default) < 1e-6 &&
      Math.abs(legacyMap[k] - 1.0) > 1e-6
    ) {
      resolved[k] = clampRound(legacyMap[k], b.min, b.max, team[k], 2);
    } else {
      resolved[k] = team[k];
    }
  }

  const rawAccel = readFiniteNumber(safeSettings.accelMult);
  const hasSpeedOverride = (ov !== null && Object.hasOwn(ov, "speedMult")) || Math.abs(team.speedMult - 1.0) > 1e-6;
  if (!hasSpeedOverride && !(inParty && lockStats) && rawAccel !== null && Math.abs(rawAccel - 1.0) > 1e-6) {
    const sb = VEHICLE_TUNING_BOUNDS.speedMult;
    resolved.accelMult = clampRound(rawAccel, sb.min, sb.max, resolved.speedMult, 2);
  } else {
    resolved.accelMult = resolved.speedMult;
  }

  if (isCop) {
    const isMissileCop = vehId === "cop_heli" || vehId === "cop_tank";
    if (safeSettings.instantCopMissileReload && isMissileCop) {
      resolved.missileReloadSec = 0;
    }
  }

  return resolved;
}

export function resolveEffectiveAbilityTuning(settings, abilityId, copVehicleId = null) {
  const safeSettings = settings && typeof settings === "object" ? settings : {};
  if (!Object.hasOwn(ABILITY_TUNING_DEFS, abilityId)) return {};

  const abAll = sanitizeAbilityTuning(safeSettings.abilityTuning);
  const resolved = { ...abAll[abilityId] };

  if (abilityId === "cop_missile") {
    const copVehId = COP_VEHICLE_ID_SET.has(copVehicleId)
      ? copVehicleId
      : (COP_VEHICLE_ID_SET.has(safeSettings.copVehicleId) ? safeSettings.copVehicleId : "cop_heli");
    const copVehTuning = resolveEffectiveVehicleTuning(safeSettings, "cop", copVehId);
    const vtRaw = sanitizeVehicleTuning(safeSettings.vehicleTuning);
    const hasPerVehReload =
      Object.hasOwn(vtRaw.cops.perVehicle, copVehId) &&
      Object.hasOwn(vtRaw.cops.perVehicle[copVehId], "missileReloadSec");

    resolved.speedMult = clampRound(resolved.speedMult * copVehTuning.missileSpeedMult, 0.25, 4.0, resolved.speedMult, 2);
    resolved.homingMult = clampRound(resolved.homingMult * copVehTuning.missileHomingMult, 0.0, 4.0, resolved.homingMult, 2);

    const isMissileCop = copVehId === "cop_heli" || copVehId === "cop_tank";
    if (safeSettings.instantCopMissileReload && isMissileCop) {
      resolved.reloadSec = 0;
    } else if (hasPerVehReload) {
      resolved.reloadSec = copVehTuning.missileReloadSec;
    } else {
      const copTeamReload = copVehTuning.missileReloadSec;
      const abReload = resolved.reloadSec;
      if (Math.abs(copTeamReload - 2.0) > 1e-6 && Math.abs(abReload - 2.0) > 1e-6) {
        resolved.reloadSec = clampRound(copTeamReload * (abReload / 2.0), 0.0, 6.0, copTeamReload, 2);
      } else if (Math.abs(copTeamReload - 2.0) > 1e-6) {
        resolved.reloadSec = copTeamReload;
      } else {
        resolved.reloadSec = abReload;
      }
    }
  }

  return resolved;
}

export function createDefaultRoomSettings() {
  const enabledItems = {};
  for (const id of ROOM_ABILITY_IDS) enabledItems[id] = true;
  return {
    biome: "city",
    aiCopsEnabled: true,
    civilianOnlyAi: false,
    destructibleBuildingsEnabled: false,
    buildingDestructionLevel: BUILDING_DESTRUCTION_BOUNDS.default,
    copIntensity: 1.0,
    startStars: 1,
    trafficDensity: 1.0,
    itemBoxDensity: 1.2,
    sugarBoxRate: 1.0,
    nukeKillDoubleOdds: true,
    instantCopMissileReload: false,
    gravityMult: 1.0,
    worldSeed: Math.floor(100000 + Math.random() * 900000),
    voiceMode: "off",
    voiceProximityMeters: VOICE_PROXIMITY_BOUNDS.default,
    allowOpenSpectatorVoice: false,
    allowCarStereo: true,
    enabledItems,
    itemWeights: createDefaultItemWeights(),
    vehicleTuning: createDefaultVehicleTuning(),
    abilityTuning: createDefaultAbilityTuning(),
    lobbyRules: {
      lockStats: true,
      allowCarChoice: true,
      allowModeChoice: true,
      allowCustomPhotos: true,
      allowPlayerCops: true,
      shareHostSounds: true,
      universalSpeedMult: 1.0,
      universalDriftMult: 1.0,
      universalMassMult: 1.0,
      universalScaleMult: 1.0,
      universalVehicleId: "sedan",
      universalCharacterMode: "car_driver",
    },
  };
}

export function sanitizeRoomSettingsPayload(current, patch) {
  const cur = isPlainObject(current) ? current : {};
  const pat = isPlainObject(patch) ? patch : {};

  const biome = VALID_BIOME_SET.has(pat.biome)
    ? pat.biome
    : (VALID_BIOME_SET.has(cur.biome) ? cur.biome : "city");

  const aiCopsEnabled = readBoolWithFallback(pat, cur, "aiCopsEnabled", true);
  const civilianOnlyAi = readBoolWithFallback(pat, cur, "civilianOnlyAi", false);
  const destructibleBuildingsEnabled = readBoolWithFallback(pat, cur, "destructibleBuildingsEnabled", false);

  const curDestruct = clampRound(
    Object.hasOwn(cur, "buildingDestructionLevel") ? cur.buildingDestructionLevel : undefined,
    BUILDING_DESTRUCTION_BOUNDS.min,
    BUILDING_DESTRUCTION_BOUNDS.max,
    BUILDING_DESTRUCTION_BOUNDS.default,
    2
  );
  const buildingDestructionLevel = Object.hasOwn(pat, "buildingDestructionLevel")
    ? clampRound(pat.buildingDestructionLevel, BUILDING_DESTRUCTION_BOUNDS.min, BUILDING_DESTRUCTION_BOUNDS.max, curDestruct, 2)
    : curDestruct;

  const curCopInt = clampRound(Object.hasOwn(cur, "copIntensity") ? cur.copIntensity : undefined, 0.4, 2.0, 1.0, 2);
  const copIntensity = Object.hasOwn(pat, "copIntensity")
    ? clampRound(pat.copIntensity, 0.4, 2.0, curCopInt, 2)
    : curCopInt;

  const curStars = Math.round(clampRound(Object.hasOwn(cur, "startStars") ? cur.startStars : undefined, 1, 5, 1, 0));
  const startStars = Object.hasOwn(pat, "startStars")
    ? Math.round(clampRound(pat.startStars, 1, 5, curStars, 0))
    : curStars;

  const curTraffic = clampRound(Object.hasOwn(cur, "trafficDensity") ? cur.trafficDensity : undefined, 0.0, 2.0, 1.0, 2);
  const trafficDensity = Object.hasOwn(pat, "trafficDensity")
    ? clampRound(pat.trafficDensity, 0.0, 2.0, curTraffic, 2)
    : curTraffic;

  const curItemDensity = clampRound(Object.hasOwn(cur, "itemBoxDensity") ? cur.itemBoxDensity : undefined, 0.1, 5.0, 1.2, 2);
  const itemBoxDensity = Object.hasOwn(pat, "itemBoxDensity")
    ? clampRound(pat.itemBoxDensity, 0.1, 5.0, curItemDensity, 2)
    : curItemDensity;

  const curSugarRate = clampRound(Object.hasOwn(cur, "sugarBoxRate") ? cur.sugarBoxRate : undefined, 0.0, 5.0, 1.0, 2);
  const sugarBoxRate = Object.hasOwn(pat, "sugarBoxRate")
    ? clampRound(pat.sugarBoxRate, 0.0, 5.0, curSugarRate, 2)
    : curSugarRate;

  const nukeKillDoubleOdds = readBoolWithFallback(pat, cur, "nukeKillDoubleOdds", true);
  const instantCopMissileReload = readBoolWithFallback(pat, cur, "instantCopMissileReload", false);

  const curGravity = clampRound(Object.hasOwn(cur, "gravityMult") ? cur.gravityMult : undefined, 0.4, 1.6, 1.0, 2);
  const gravityMult = Object.hasOwn(pat, "gravityMult")
    ? clampRound(pat.gravityMult, 0.4, 1.6, curGravity, 2)
    : curGravity;

  const voiceMode = VALID_VOICE_MODE_SET.has(pat.voiceMode)
    ? pat.voiceMode
    : (VALID_VOICE_MODE_SET.has(cur.voiceMode) ? cur.voiceMode : "off");
  const curVoiceProx = Math.round(
    clampRound(
      Object.hasOwn(cur, "voiceProximityMeters") ? cur.voiceProximityMeters : undefined,
      VOICE_PROXIMITY_BOUNDS.min,
      VOICE_PROXIMITY_BOUNDS.max,
      VOICE_PROXIMITY_BOUNDS.default,
      0
    )
  );
  const voiceProximityMeters = Object.hasOwn(pat, "voiceProximityMeters")
    ? Math.round(
        clampRound(
          pat.voiceProximityMeters,
          VOICE_PROXIMITY_BOUNDS.min,
          VOICE_PROXIMITY_BOUNDS.max,
          curVoiceProx,
          0
        )
      )
    : curVoiceProx;
  const allowOpenSpectatorVoice = readBoolWithFallback(pat, cur, "allowOpenSpectatorVoice", false);
  const allowCarStereo = readBoolWithFallback(pat, cur, "allowCarStereo", true);

  let worldSeed;
  const patSeed = Object.hasOwn(pat, "worldSeed") ? readFiniteNumber(pat.worldSeed) : null;
  const curSeed = Object.hasOwn(cur, "worldSeed") ? readFiniteNumber(cur.worldSeed) : null;
  if (patSeed !== null) {
    const s = Math.floor(Math.abs(patSeed));
    worldSeed = s > 0 ? Math.min(2147483647, s) : 777123;
  } else if (curSeed !== null) {
    const s = Math.floor(Math.abs(curSeed));
    worldSeed = s > 0 ? Math.min(2147483647, s) : 777123;
  } else {
    worldSeed = Math.floor(100000 + Math.random() * 900000);
  }

  const enabledItems = {};
  for (const id of ROOM_ABILITY_IDS) {
    enabledItems[id] = true;
  }
  if (isPlainObject(cur.enabledItems)) {
    for (const id of ROOM_ABILITY_IDS) {
      if (Object.hasOwn(cur.enabledItems, id)) {
        const b = parseStrictBool(cur.enabledItems[id]);
        if (b !== undefined) enabledItems[id] = b;
      }
    }
  }
  if (isPlainObject(pat.enabledItems)) {
    for (const id of ROOM_ABILITY_IDS) {
      if (Object.hasOwn(pat.enabledItems, id)) {
        const b = parseStrictBool(pat.enabledItems[id]);
        if (b !== undefined) enabledItems[id] = b;
      }
    }
  }

  const itemWeights = createDefaultItemWeights();
  if (isPlainObject(cur.itemWeights)) {
    for (const id of ROOM_ABILITY_IDS) {
      if (Object.hasOwn(cur.itemWeights, id)) {
        const n = readFiniteNumber(cur.itemWeights[id]);
        if (n !== null) itemWeights[id] = clampDropRatePct(n);
      }
    }
  }
  if (isPlainObject(pat.itemWeights)) {
    for (const id of ROOM_ABILITY_IDS) {
      if (Object.hasOwn(pat.itemWeights, id)) {
        const n = readFiniteNumber(pat.itemWeights[id]);
        if (n !== null) itemWeights[id] = clampDropRatePct(n);
      }
    }
  }

  const curRules = isPlainObject(cur.lobbyRules) ? cur.lobbyRules : {};
  const patRules = isPlainObject(pat.lobbyRules) ? pat.lobbyRules : {};

  const curUSpd = clampRound(Object.hasOwn(curRules, "universalSpeedMult") ? curRules.universalSpeedMult : undefined, 0.6, 1.7, 1.0, 2);
  const curUDrf = clampRound(Object.hasOwn(curRules, "universalDriftMult") ? curRules.universalDriftMult : undefined, 0.6, 1.7, 1.0, 2);
  const curUMass = clampRound(Object.hasOwn(curRules, "universalMassMult") ? curRules.universalMassMult : undefined, 0.6, 1.9, 1.0, 2);
  const curUScl = clampRound(Object.hasOwn(curRules, "universalScaleMult") ? curRules.universalScaleMult : undefined, 0.65, 1.7, 1.0, 2);

  const curUVeh = Object.hasOwn(curRules, "universalVehicleId") && RACER_VEHICLE_ID_SET.has(curRules.universalVehicleId)
    ? curRules.universalVehicleId
    : "sedan";
  const curUMode = Object.hasOwn(curRules, "universalCharacterMode") && VALID_CHAR_MODE_SET.has(curRules.universalCharacterMode)
    ? curRules.universalCharacterMode
    : "car_driver";

  const lobbyRules = {
    lockStats: readBoolWithFallback(patRules, curRules, "lockStats", true),
    allowCarChoice: readBoolWithFallback(patRules, curRules, "allowCarChoice", true),
    allowModeChoice: readBoolWithFallback(patRules, curRules, "allowModeChoice", true),
    allowCustomPhotos: readBoolWithFallback(patRules, curRules, "allowCustomPhotos", true),
    allowPlayerCops: readBoolWithFallback(patRules, curRules, "allowPlayerCops", true),
    shareHostSounds: readBoolWithFallback(patRules, curRules, "shareHostSounds", true),
    universalSpeedMult: Object.hasOwn(patRules, "universalSpeedMult")
      ? clampRound(patRules.universalSpeedMult, 0.6, 1.7, curUSpd, 2)
      : curUSpd,
    universalDriftMult: Object.hasOwn(patRules, "universalDriftMult")
      ? clampRound(patRules.universalDriftMult, 0.6, 1.7, curUDrf, 2)
      : curUDrf,
    universalMassMult: Object.hasOwn(patRules, "universalMassMult")
      ? clampRound(patRules.universalMassMult, 0.6, 1.9, curUMass, 2)
      : curUMass,
    universalScaleMult: Object.hasOwn(patRules, "universalScaleMult")
      ? clampRound(patRules.universalScaleMult, 0.65, 1.7, curUScl, 2)
      : curUScl,
    universalVehicleId:
      Object.hasOwn(patRules, "universalVehicleId") && RACER_VEHICLE_ID_SET.has(patRules.universalVehicleId)
        ? patRules.universalVehicleId
        : curUVeh,
    universalCharacterMode:
      Object.hasOwn(patRules, "universalCharacterMode") && VALID_CHAR_MODE_SET.has(patRules.universalCharacterMode)
        ? patRules.universalCharacterMode
        : curUMode,
  };

  const curVt = sanitizeVehicleTuning(cur.vehicleTuning);
  const vehicleTuning = Object.hasOwn(pat, "vehicleTuning")
    ? sanitizeVehicleTuning(pat.vehicleTuning, curVt)
    : curVt;

  const curAt = sanitizeAbilityTuning(cur.abilityTuning);
  const abilityTuning = Object.hasOwn(pat, "abilityTuning")
    ? sanitizeAbilityTuning(pat.abilityTuning, curAt)
    : curAt;

  return {
    biome,
    aiCopsEnabled,
    civilianOnlyAi,
    destructibleBuildingsEnabled,
    buildingDestructionLevel,
    copIntensity,
    startStars,
    trafficDensity,
    itemBoxDensity,
    sugarBoxRate,
    nukeKillDoubleOdds,
    instantCopMissileReload,
    gravityMult,
    worldSeed,
    voiceMode,
    voiceProximityMeters,
    allowOpenSpectatorVoice,
    allowCarStereo,
    enabledItems,
    itemWeights,
    vehicleTuning,
    abilityTuning,
    lobbyRules,
  };
}

export function clampAbilityEventFields(raw) {
  if (!isPlainObject(raw)) return null;
  const out = { ...raw };
  const rawId = out.abilityId || out.kind || out.type;
  const abId = typeof rawId === "string" ? rawId.trim().slice(0, 64) : "";
  const isCopMissile = abId === "cop_missile";
  const isNuke = abId === "tactical_nuke";

  const fieldBounds = {
    x: [-5000, 5000],
    z: [-5000, 5000],
    dropX: [-5000, 5000],
    dropZ: [-5000, 5000],
    y: [-100, 500],
    dropY: [-100, 500],
    vx: [-350, 350],
    vy: [-350, 350],
    vz: [-350, 350],
    angle: [-1000, 1000],
    speedMult: isCopMissile ? [0.25, 4.0] : [0.5, 2.5],
    homingMult: isCopMissile ? [0.0, 4.0] : [0.0, 3.0],
    radiusMult: [0.4, 2.5],
    powerMult: [0.4, 3.0],
    durationMult: [0.4, 2.5],
    fuseMult: [0.3, 2.5],
    countdownMult: [0.4, 2.5],
    scaleMult: [0.6, 2.0],
    damage: [1, 250],
    maxPlayerDamage: [1, 250],
    blastRadius: isNuke ? [1, 200] : [0.5, 40],
    speed: [12, 300],
    turnRate: [0, 30],
    fuseSec: [0.2, 8.0],
    ownerScale: [0.4, 5.0],
    playerRadius: [0.4, 12.0],
  };

  for (const [key, [min, max]] of Object.entries(fieldBounds)) {
    if (!Object.hasOwn(out, key) || out[key] === undefined || out[key] === null) continue;
    const n = readFiniteNumber(out[key]);
    if (n === null) {
      delete out[key];
    } else {
      out[key] = Math.max(min, Math.min(max, n));
    }
  }
  return out;
}

export function clampPvpBumpPayload(raw) {
  if (!raw || typeof raw !== "object") return null;
  let vx = readFiniteNumber(raw.vx);
  let vz = readFiniteNumber(raw.vz);
  vx = vx === null ? 0 : vx;
  vz = vz === null ? 0 : vz;
  const maxAbs = Math.max(Math.abs(vx), Math.abs(vz));
  if (maxAbs > 180 && maxAbs > 0) {
    const pre = 180 / maxAbs;
    vx *= pre;
    vz *= pre;
  }
  const hMag = Math.hypot(vx, vz);
  if (hMag > 180 && hMag > 0) {
    const scale = 180 / hMag;
    vx *= scale;
    vz *= scale;
  }
  const rawVy = readFiniteNumber(raw.vy);
  const vy = rawVy === null ? 0 : Math.max(-30, Math.min(60, rawVy));
  const rawSpin = readFiniteNumber(raw.spinOut);
  const spinOut = rawSpin === null ? 0 : Math.max(0, Math.min(6, rawSpin));
  return {
    vx,
    vy,
    vz,
    spinOut,
    power: Boolean(raw.power),
  };
}

export function isAbilityEnabledForEvent(settings, payload) {
  if (!payload || typeof payload !== "object") return false;
  const enabledMap = settings?.enabledItems;
  if (!enabledMap || typeof enabledMap !== "object") return true;
  const rawId = payload.abilityId || payload.kind || (payload.type !== "ability_event" ? payload.type : "");
  const abId = typeof rawId === "string" ? rawId.trim() : "";
  if (!abId) return true;
  const canonicalId = abId === "rpg_rocket" ? "homing_rocket" : abId;
  return enabledMap[canonicalId] !== false;
}

export function sanitizeClientSettings(raw) {
  const defaults = createDefaultSettings();
  if (!isPlainObject(raw)) return defaults;

  const validCam = ["smashy", "chase", "pov"].includes(raw.cameraMode)
    ? raw.cameraMode
    : defaults.cameraMode;
  const validGfx = ["high", "balanced", "performance"].includes(raw.graphicsQuality)
    ? raw.graphicsQuality
    : defaults.graphicsQuality;
  const validUnit = ["mph", "kmh"].includes(raw.speedUnit)
    ? raw.speedUnit
    : defaults.speedUnit;
  const validTouch = ["split", "buttons", "joystick"].includes(raw.touchStyle)
    ? raw.touchStyle
    : defaults.touchStyle;
  const validHudPreset = ["thumbs", "claw", "lefty", "custom"].includes(raw.hudLayoutPreset)
    ? raw.hudLayoutPreset
    : defaults.hudLayoutPreset;

  const baseHudLayout = cloneHudLayout(
    ["thumbs", "claw", "lefty"].includes(validHudPreset) ? validHudPreset : "thumbs"
  );
  const mergedHudLayout = {};
  const rawHud = isPlainObject(raw.hudLayout) ? raw.hudLayout : {};
  const DUPLICATABLE_HUD_WIDGETS = new Set([
    "steerLeft",
    "steerRight",
    "brake",
    "gas",
    "useItem",
    "horn",
    "voiceMute",
    "carRadio",
  ]);
  const isOldOverlappingDefault = (wid, pos) => {
    const x = Number(pos?.xPct);
    const y = Number(pos?.yPct);
    if (wid === "carRadio") {
      return (x === 89 && y === 44) || (x === 88 && y === 54) || (x === 12 && y === 44);
    }
    if (wid === "voiceMute") {
      return (x === 11 && y === 50) || (x === 12 && y === 54) || (x === 89 && y === 50);
    }
    return false;
  };
  for (const [wid, defPos] of Object.entries(baseHudLayout)) {
    const savedPos = Object.hasOwn(rawHud, wid) && isPlainObject(rawHud[wid]) ? rawHud[wid] : null;
    if (savedPos && !isOldOverlappingDefault(wid, savedPos)) {
      mergedHudLayout[wid] = {
        xPct: clampRound(savedPos.xPct, 6, 94, defPos.xPct, 2),
        yPct: clampRound(savedPos.yPct, 8, 93, defPos.yPct, 2),
        scale: clampRound(savedPos.scale, 0.5, 2.2, defPos.scale, 2),
        opacity: clampRound(savedPos.opacity, 0.4, 1.0, defPos.opacity, 2),
      };
    } else {
      mergedHudLayout[wid] = { ...defPos };
    }
  }
  let dupCount = 0;
  for (const [wid, savedPos] of Object.entries(rawHud)) {
    if (dupCount >= 12) break;
    if (Object.hasOwn(baseHudLayout, wid) || !isPlainObject(savedPos)) continue;
    const m = /^([a-zA-Z]+)__dup(\d+)$/.exec(wid);
    const baseWidget = m ? m[1] : typeof savedPos.baseWidget === "string" ? savedPos.baseWidget : "";
    if (!m || !DUPLICATABLE_HUD_WIDGETS.has(baseWidget)) continue;
    const baseDef = baseHudLayout[baseWidget] || { xPct: 50, yPct: 70, scale: 1.0, opacity: 0.95 };
    mergedHudLayout[wid] = {
      baseWidget,
      xPct: clampRound(savedPos.xPct, 6, 94, baseDef.xPct, 2),
      yPct: clampRound(savedPos.yPct, 8, 93, baseDef.yPct, 2),
      scale: clampRound(savedPos.scale, 0.5, 2.2, baseDef.scale, 2),
      opacity: clampRound(savedPos.opacity, 0.4, 1.0, baseDef.opacity, 2),
    };
    dupCount++;
  }

  const rawKeybinds = cloneKeybinds(isPlainObject(raw.keybinds) ? raw.keybinds : DEFAULT_KEYBINDS);
  if (
    isPlainObject(raw.keybinds) &&
    !Object.hasOwn(raw.keybinds, "voicePtt") &&
    Array.isArray(rawKeybinds.cycleCamera) &&
    rawKeybinds.cycleCamera.includes("KeyV") &&
    rawKeybinds.cycleCamera.includes("KeyC")
  ) {
    rawKeybinds.cycleCamera = rawKeybinds.cycleCamera.filter((c) => c !== "KeyV");
  }
  const mergedKeybinds = {};
  for (const [act, defCodes] of Object.entries(DEFAULT_KEYBINDS)) {
    const clean = (rawKeybinds[act] || []).filter((c) => typeof c === "string" && c.length > 0);
    mergedKeybinds[act] = clean.length > 0 ? clean : [...defCodes];
  }

  const mutedPeerIds = [];
  if (Array.isArray(raw.mutedPeerIds)) {
    const seenMuted = new Set();
    for (let i = 0; i < raw.mutedPeerIds.length && mutedPeerIds.length < 64; i++) {
      const pid = typeof raw.mutedPeerIds[i] === "string" ? raw.mutedPeerIds[i].trim().slice(0, 64) : "";
      if (pid && !seenMuted.has(pid)) {
        seenMuted.add(pid);
        mutedPeerIds.push(pid);
      }
    }
  }

  const roomPart = sanitizeRoomSettingsPayload(defaults, raw);

  return {
    playerName:
      typeof raw.playerName === "string" && raw.playerName.trim().length > 0
        ? raw.playerName.trim().slice(0, 24)
        : defaults.playerName,
    playerRole: raw.playerRole === "cop" ? "cop" : "runner",
    copVehicleId: COP_VEHICLE_ID_SET.has(raw.copVehicleId) ? raw.copVehicleId : defaults.copVehicleId,
    characterMode: VALID_CHAR_MODE_SET.has(raw.characterMode) ? raw.characterMode : defaults.characterMode,
    vehicleId: RACER_VEHICLE_ID_SET.has(raw.vehicleId) ? raw.vehicleId : defaults.vehicleId,
    primaryColor:
      typeof raw.primaryColor === "string" && raw.primaryColor.length > 0 && raw.primaryColor.length <= 32
        ? raw.primaryColor
        : defaults.primaryColor,
    accentColor:
      typeof raw.accentColor === "string" && raw.accentColor.length > 0 && raw.accentColor.length <= 32
        ? raw.accentColor
        : defaults.accentColor,
    avatarId:
      typeof raw.avatarId === "string" && raw.avatarId.length > 0 && raw.avatarId.length <= 64
        ? raw.avatarId
        : defaults.avatarId,
    customCopsEnabled: readBoolWithFallback(raw, defaults, "customCopsEnabled", true),
    aiCopsEnabled: roomPart.aiCopsEnabled,
    civilianOnlyAi: roomPart.civilianOnlyAi,
    destructibleBuildingsEnabled: roomPart.destructibleBuildingsEnabled,
    buildingDestructionLevel: roomPart.buildingDestructionLevel,
    instantCopMissileReload: roomPart.instantCopMissileReload,
    speedMult: clampRound(raw.speedMult, VEHICLE_TUNING_BOUNDS.speedMult.min, VEHICLE_TUNING_BOUNDS.speedMult.max, defaults.speedMult, 2),
    driftMult: clampRound(raw.driftMult, VEHICLE_TUNING_BOUNDS.driftMult.min, VEHICLE_TUNING_BOUNDS.driftMult.max, defaults.driftMult, 2),
    accelMult: clampRound(raw.accelMult, VEHICLE_TUNING_BOUNDS.speedMult.min, VEHICLE_TUNING_BOUNDS.speedMult.max, defaults.accelMult, 2),
    massMult: clampRound(raw.massMult, VEHICLE_TUNING_BOUNDS.massMult.min, VEHICLE_TUNING_BOUNDS.massMult.max, defaults.massMult, 2),
    scaleMult: clampRound(raw.scaleMult, VEHICLE_TUNING_BOUNDS.scaleMult.min, VEHICLE_TUNING_BOUNDS.scaleMult.max, defaults.scaleMult, 2),
    biome: roomPart.biome,
    copIntensity: roomPart.copIntensity,
    startStars: roomPart.startStars,
    trafficDensity: roomPart.trafficDensity,
    itemBoxDensity: roomPart.itemBoxDensity,
    sugarBoxRate: roomPart.sugarBoxRate,
    gravityMult: roomPart.gravityMult,
    cameraMode: validCam,
    povFov: Math.round(clampRound(raw.povFov, 62, 96, defaults.povFov, 0)),
    cameraShakeMult: clampRound(raw.cameraShakeMult, 0, 1.5, defaults.cameraShakeMult, 2),
    graphicsQuality: validGfx,
    speedUnit: validUnit,
    touchStyle: validTouch,
    autoAccelerate: typeof raw.autoAccelerate === "boolean" ? raw.autoAccelerate : defaults.autoAccelerate,
    invertSteer: Boolean(raw.invertSteer),
    steerSensitivity: clampRound(raw.steerSensitivity, 0.7, 1.4, defaults.steerSensitivity, 2),
    steerDeadzone: clampRound(raw.steerDeadzone, 0, 0.22, defaults.steerDeadzone, 2),
    showTouchControlsDesktop: raw.showTouchControlsDesktop !== false,
    showKeyHints: raw.showKeyHints !== false,
    showSpeedometer: raw.showSpeedometer !== false,
    showMinimap: raw.showMinimap !== false,
    showFps: Boolean(raw.showFps),
    showQuickCamBtn: raw.showQuickCamBtn !== false,
    screenEffects: raw.screenEffects !== false,
    haptics: raw.haptics !== false,
    soundVolume: clampRound(raw.soundVolume, 0, 1, defaults.soundVolume, 2),
    sfxEngineVol: clampRound(raw.sfxEngineVol, 0, 1, defaults.sfxEngineVol, 2),
    sfxActionVol: clampRound(raw.sfxActionVol, 0, 1, defaults.sfxActionVol, 2),
    voiceMode: roomPart.voiceMode,
    voiceProximityMeters: roomPart.voiceProximityMeters,
    allowOpenSpectatorVoice: roomPart.allowOpenSpectatorVoice,
    allowCarStereo: roomPart.allowCarStereo,
    voiceMicMode: raw.voiceMicMode === "ptt" ? "ptt" : "open",
    voiceVolume: clampRound(raw.voiceVolume, 0, 1, defaults.voiceVolume, 2),
    carStereoEnabled: readBoolWithFallback(raw, defaults, "carStereoEnabled", true),
    carStereoVolume: clampRound(raw.carStereoVolume, 0, 1, defaults.carStereoVolume, 2),
    mutedPeerIds,
    hudLayoutPreset: validHudPreset,
    hudLayout: mergedHudLayout,
    keybinds: mergedKeybinds,
    worldSeed: roomPart.worldSeed,
    enabledItems: roomPart.enabledItems,
    itemWeights: roomPart.itemWeights,
    nukeKillDoubleOdds: roomPart.nukeKillDoubleOdds,
    vehicleTuning: roomPart.vehicleTuning,
    abilityTuning: roomPart.abilityTuning,
    lobbyRules: roomPart.lobbyRules,
  };
}

export function applyHostSettingsToClient(localSettings, hostRoomSettings, options = {}) {
  const cleanLocal = sanitizeClientSettings(localSettings);
  if (!isPlainObject(hostRoomSettings)) return cleanLocal;

  const isHost = Boolean(options?.isHost);
  const syncedRoom = sanitizeRoomSettingsPayload(cleanLocal, hostRoomSettings);
  const hasHostSeed = Object.hasOwn(hostRoomSettings, "worldSeed") && readFiniteNumber(hostRoomSettings.worldSeed) !== null;
  const lockStats = syncedRoom.lobbyRules.lockStats !== false;

  const next = {
    ...cleanLocal,
    biome: syncedRoom.biome,
    aiCopsEnabled: syncedRoom.aiCopsEnabled,
    civilianOnlyAi: syncedRoom.civilianOnlyAi,
    destructibleBuildingsEnabled: syncedRoom.destructibleBuildingsEnabled,
    buildingDestructionLevel: syncedRoom.buildingDestructionLevel,
    copIntensity: syncedRoom.copIntensity,
    startStars: syncedRoom.startStars,
    trafficDensity: syncedRoom.trafficDensity,
    itemBoxDensity: syncedRoom.itemBoxDensity,
    sugarBoxRate: syncedRoom.sugarBoxRate,
    nukeKillDoubleOdds: syncedRoom.nukeKillDoubleOdds,
    instantCopMissileReload: syncedRoom.instantCopMissileReload,
    gravityMult: syncedRoom.gravityMult,
    worldSeed: hasHostSeed ? syncedRoom.worldSeed : cleanLocal.worldSeed,
    voiceMode: syncedRoom.voiceMode,
    voiceProximityMeters: syncedRoom.voiceProximityMeters,
    allowOpenSpectatorVoice: syncedRoom.allowOpenSpectatorVoice,
    allowCarStereo: syncedRoom.allowCarStereo,
    enabledItems: syncedRoom.enabledItems,
    itemWeights: syncedRoom.itemWeights,
    abilityTuning: syncedRoom.abilityTuning,
    lobbyRules: syncedRoom.lobbyRules,
    vehicleTuning: isHost || lockStats ? syncedRoom.vehicleTuning : cleanLocal.vehicleTuning,
  };

  if (!isHost) {
    if (next.lobbyRules.allowModeChoice === false) {
      next.characterMode = next.lobbyRules.universalCharacterMode;
    }
    if (next.lobbyRules.allowCarChoice === false) {
      next.vehicleId = next.lobbyRules.universalVehicleId;
    }
    if (next.lobbyRules.allowPlayerCops === false && next.playerRole === "cop") {
      next.playerRole = "runner";
    }
  }

  return next;
}

export function createDefaultSettings() {
  const enabledItems = {};
  for (const ab of ABILITIES) enabledItems[ab.id] = true;
  return {
    playerName: "Tanner",
    playerRole: "runner",        // "runner" (Getaway) | "cop" (Playable Police Officer)
    copVehicleId: "cop_heli",    // "cop_cruiser" | "cop_swat" | "cop_heli" | "cop_tank"
    characterMode: "car_driver", // "car_driver" | "photo_car" | "runner"
    vehicleId: "sedan",
    primaryColor: "#ef4444",
    accentColor: "#fef08a",
    avatarId: "default_hero",
    customCopsEnabled: true,
    aiCopsEnabled: true,         // true = AI police spawn & chase; false = 0 AI cops!
    civilianOnlyAi: false,       // true = civilian traffic only (no AI cops or AI outlaw racers)
    destructibleBuildingsEnabled: false,
    buildingDestructionLevel: BUILDING_DESTRUCTION_BOUNDS.default,
    instantCopMissileReload: false, // true = 0s instant missile reload for Police Heli & Tank!
    // Garage stat multipliers (0.6 .. 1.6)
    speedMult: 1.0,
    driftMult: 1.0,
    accelMult: 1.0,
    massMult: 1.0,
    scaleMult: 1.0,
    // World settings
    biome: "city",               // "city" | "desert" | "snow"
    copIntensity: 1.0,           // 0.6 (chill) | 1.0 (normal) | 1.45 (insane)
    startStars: 1,               // 1..5
    trafficDensity: 1.0,         // 0 .. 1.8
    itemBoxDensity: 1.2,         // 0.1 .. 5.0 (10% .. 500%)
    sugarBoxRate: 1.0,           // 0.0 .. 5.0 (0% .. 500%)
    gravityMult: 1.0,            // 0.6 (moon jumps) .. 1.3
    voiceMode: "off",            // "off" | "party" | "teams" | "proximity"
    voiceProximityMeters: VOICE_PROXIMITY_BOUNDS.default, // 20 .. 200m
    allowOpenSpectatorVoice: false, // false = spectators talk only to spectators
    allowCarStereo: true,        // true = distance-based 3D car stereo allowed
    // Personal Camera, Display, Controls, HUD Layout & Audio Settings (never overwritten by Host Lobby!)
    cameraMode: "smashy",        // "smashy" (angled overhead) | "chase" (behind car) | "pov" (first-person hood view)
    povFov: 78,                  // 62 .. 96 degrees in POV camera
    cameraShakeMult: 1.0,        // 0.0 (off) .. 1.5
    graphicsQuality: "high",     // "high" | "balanced" | "performance"
    speedUnit: "mph",            // "mph" | "kmh"
    touchStyle: "split",         // "split" (Buttons + Split Tap) | "buttons" (Buttons Only) | "joystick" (Thumbstick + Buttons)
    autoAccelerate: true,        // true = Smashy auto-gas; false = Manual Gas pedal [W / Up / GAS button]
    invertSteer: false,
    steerSensitivity: 1.0,       // 0.7 .. 1.4 personal steering feel
    steerDeadzone: 0.05,         // 0.0 .. 0.22 joystick deadzone
    showTouchControlsDesktop: true, // Show clickable Brake / Item / Steer buttons on Mac/Desktop too
    showKeyHints: true,          // Show [S], [SPACE], [A]/[D], [C] keycap badges on HUD buttons
    showSpeedometer: true,       // Personal MPH/KMH & drift spark gauge
    showMinimap: true,           // Circular live GPS cop/box/friend radar
    showFps: false,              // Live FPS counter badge
    showQuickCamBtn: true,       // In-game 1-tap camera angle cycle button
    screenEffects: true,         // Speed streaks & danger siren edge flash
    haptics: true,               // Mobile vibration feedback on crash/boost
    soundVolume: 0.85,
    sfxEngineVol: 0.85,
    sfxActionVol: 1.0,
    voiceMicMode: "open",        // "open" | "ptt"
    voiceVolume: 0.9,            // 0.0 .. 1.0
    carStereoEnabled: true,      // 1-tap Car Radio ON/OFF
    carStereoVolume: 0.7,        // 0.0 .. 1.0
    mutedPeerIds: [],            // Per-player muted IDs (persisted locally)
    hudLayoutPreset: "thumbs",   // "thumbs" | "claw" | "lefty" | "custom"
    hudLayout: cloneHudLayout("thumbs"),
    keybinds: cloneKeybinds(),
    worldSeed: 777123,
    enabledItems,
    itemWeights: createDefaultItemWeights(), // 0.1 .. 1000 (% weight multiplier per ability)
    nukeKillDoubleOdds: true,    // Doubles Tactical Nuke drop weight per real-player elimination!
    vehicleTuning: createDefaultVehicleTuning(),
    abilityTuning: createDefaultAbilityTuning(),
    lobbyRules: {
      lockStats: true,
      allowCarChoice: true,
      allowModeChoice: true,
      allowCustomPhotos: true,
      allowPlayerCops: true,
      shareHostSounds: true,
      universalSpeedMult: 1.0,
      universalDriftMult: 1.0,
      universalMassMult: 1.0,
      universalScaleMult: 1.0,
      universalVehicleId: "sedan",
      universalCharacterMode: "car_driver",
    },
  };
}
