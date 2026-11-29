// Deterministic Seeded 3D Smashy Road World (4800x4800, 6400 chunks, outer rivers, airport runways, bridges, ramps, ? & sugar boxes)

import { WORLD_CONFIG, BIOMES, BUILDING_DESTRUCTION_BOUNDS } from './config.js';

const {
  WORLD_SIZE,
  HALF_WORLD,
  CHUNK_SIZE,
  ROAD_WIDTH,
  HIGHWAY_WIDTH,
  VIEW_CHUNK_RADIUS,
  WATER_Y,
  BRIDGE_Y,
} = WORLD_CONFIG;

const MIN_CHUNK = -Math.floor(HALF_WORLD / CHUNK_SIZE); // -40
const MAX_CHUNK = Math.floor(HALF_WORLD / CHUNK_SIZE) - 1; // 39
const RIVER_ROWS = new Set([5, -7, 16, -18]);
const ITEM_BOX_RESPAWN_SEC = 12.0;
const MAX_CACHED_CHUNKS = 260;
const MAX_SMASHED_HISTORY = 2400;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function nextRandom() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashChunkSeed(worldSeed, cx, cz, salt = 0) {
  let h = (worldSeed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ ((cx + 1024) | 0), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ ((cz + 2048) | 0), 0xc2b2ae35) >>> 0;
  h = Math.imul(h ^ (salt | 0), 0x27d4eb2f) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function readFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function smoothstep01(t) {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

const CITY_PALETTE = [
  { body: '#60a5fa', roof: '#1e3a8a', accent: '#dbeafe' },
  { body: '#f87171', roof: '#7f1d1d', accent: '#fee2e2' },
  { body: '#fbbf24', roof: '#78350f', accent: '#fef3c7' },
  { body: '#34d399', roof: '#065f46', accent: '#d1fae5' },
  { body: '#a78bfa', roof: '#4c1d95', accent: '#ede9fe' },
  { body: '#94a3b8', roof: '#334155', accent: '#f1f5f9' },
  { body: '#fb923c', roof: '#7c2d12', accent: '#ffedd5' },
  { body: '#38bdf8', roof: '#0c4a6e', accent: '#e0f2fe' },
];

const HOUSE_PALETTE = [
  { body: '#fef08a', roof: '#dc2626', accent: '#ffffff' },
  { body: '#bfdbfe', roof: '#1d4ed8', accent: '#ffffff' },
  { body: '#fbcfe8', roof: '#be185d', accent: '#ffffff' },
  { body: '#bbf7d0', roof: '#15803d', accent: '#ffffff' },
  { body: '#fed7aa', roof: '#9a3412', accent: '#fff7ed' },
  { body: '#e2e8f0', roof: '#475569', accent: '#ffffff' },
];

const DESERT_PALETTE = [
  { body: '#d97742', roof: '#9a3412', accent: '#fed7aa' },
  { body: '#c26338', roof: '#7c2d12', accent: '#ffedd5' },
  { body: '#e59866', roof: '#a04000', accent: '#fdebd0' },
  { body: '#f0b27a', roof: '#873600', accent: '#fef5e7' },
  { body: '#d4ac6e', roof: '#7d6608', accent: '#fcf3cf' },
];

const SNOW_PALETTE = [
  { body: '#92400e', roof: '#f8fafc', accent: '#fde68a' },
  { body: '#78350f', roof: '#f1f5f9', accent: '#fef3c7' },
  { body: '#475569', roof: '#ffffff', accent: '#e2e8f0' },
  { body: '#991b1b', roof: '#f8fafc', accent: '#fecaca' },
  { body: '#1e3a8a', roof: '#f8fafc', accent: '#bfdbfe' },
];

export class World {
  constructor(seed = 777123, biomeId = 'city', options = { itemBoxDensity: 1.2, sugarBoxRate: 1.0 }) {
    this.chunks = new Map();
    this.collectedBoxes = new Set();
    this.geysers = [];
    this.time = 0;
    this.resetEpoch = 0;
    this.reset(seed, biomeId, options);
  }

  _normalizeOptions(options = {}, fallback = null, isUpdate = false) {
    const rawDensity = readFiniteNumber(options?.itemBoxDensity);
    const rawSugar = readFiniteNumber(options?.sugarBoxRate);
    const rawDestruction = readFiniteNumber(options?.buildingDestructionLevel);
    const baseFallback = fallback || {};
    let destructibleEnabled = false;
    if (isUpdate) {
      if (
        options &&
        Object.hasOwn(options, 'destructibleBuildingsEnabled') &&
        options.destructibleBuildingsEnabled !== undefined
      ) {
        destructibleEnabled = Boolean(options.destructibleBuildingsEnabled);
      } else {
        destructibleEnabled = Boolean(baseFallback.destructibleBuildingsEnabled);
      }
    } else {
      destructibleEnabled = Boolean(options?.destructibleBuildingsEnabled);
    }

    return {
      ...baseFallback,
      ...(options || {}),
      itemBoxDensity: clamp(rawDensity !== null ? rawDensity : (baseFallback.itemBoxDensity ?? 1.2), 0.1, 5.0),
      sugarBoxRate: clamp(rawSugar !== null ? rawSugar : (baseFallback.sugarBoxRate ?? 1.0), 0.0, 5.0),
      destructibleBuildingsEnabled: destructibleEnabled,
      buildingDestructionLevel: clamp(
        rawDestruction !== null
          ? rawDestruction
          : (baseFallback.buildingDestructionLevel ?? BUILDING_DESTRUCTION_BOUNDS.default),
        BUILDING_DESTRUCTION_BOUNDS.min,
        BUILDING_DESTRUCTION_BOUNDS.max
      ),
    };
  }

  reset(seed = 777123, biomeId = 'city', options = { itemBoxDensity: 1.2, sugarBoxRate: 1.0 }) {
    this.seed = (Number(seed) || 777123) >>> 0;
    this.biomeId = BIOMES[biomeId] ? biomeId : 'city';
    this.biome = BIOMES[this.biomeId];
    this.resetEpoch = (this.resetEpoch || 0) + 1;
    this.buildingVersion = 0;
    this.buildingStates = new Map();
    this.chunkBuildingVersions = new Map();
    this.dirtyBuildingChunkKeys = new Set();
    this.options = this._normalizeOptions(options, null, false);
    this.chunks = new Map();
    this.collectedBoxes = new Set();
    this.smashedPropIds = new Set();
    this.damagedStationIds = new Set();
    this.geysers = [];
    this.time = 0;
    this._focusCX = 0;
    this._focusCZ = 0;

    // Pre-warm central starting region so frame 0 and spawn queries are instant
    for (let cz = -3; cz <= 3; cz++) {
      for (let cx = -3; cx <= 3; cx++) {
        this._getOrCreateChunk(cx, cz);
      }
    }
  }

  updateOptions(options = {}) {
    const prevEnabled = Boolean(this.options?.destructibleBuildingsEnabled);
    this.options = this._normalizeOptions(options, this.options, true);
    if (prevEnabled !== this.options.destructibleBuildingsEnabled && this.buildingStates.size > 0) {
      this.buildingVersion++;
      for (const buildingId of this.buildingStates.keys()) {
        const chunkKey = this._extractChunkKey(buildingId);
        if (chunkKey) {
          this.dirtyBuildingChunkKeys.add(chunkKey);
          this.chunkBuildingVersions.set(chunkKey, (this.chunkBuildingVersions.get(chunkKey) || 0) + 1);
        }
      }
    }
    return this.options;
  }

  _computeSugarProb(baseProb = 0.24) {
    const rate = clamp(this.options.sugarBoxRate ?? 1.0, 0.0, 5.0);
    if (rate <= 0) return 0;
    if (rate <= 1.0) return clamp(baseProb * rate, 0, 1);
    const u = (rate - 1.0) / 4.0;
    return clamp(1 - (1 - baseProb) * Math.pow(0.08, u), 0, 0.98);
  }

  _resolveFixedBoxType(requestedType, sugarRng) {
    const rate = clamp(this.options.sugarBoxRate ?? 1.0, 0.0, 5.0);
    if (rate <= 0) return 'normal';
    if (rate === 1.0) return requestedType === 'sugar' ? 'sugar' : 'normal';
    if (rate < 1.0) {
      if (requestedType === 'sugar') {
        return sugarRng() < rate ? 'sugar' : 'normal';
      }
      return 'normal';
    }
    if (requestedType === 'sugar') return 'sugar';
    const upgradeProb = 1 - Math.pow(0.08, (rate - 1.0) / 4.0);
    return sugarRng() < upgradeProb ? 'sugar' : 'normal';
  }

  // Grid road helpers: grid lines sit at multiples of CHUNK_SIZE (x = gx * 60, z = gz * 60)
  isHighwayGrid(g) {
    return Math.abs(g) % 4 === 0;
  }

  getNSRoadHalfWidth(gx) {
    return this.isHighwayGrid(gx) ? HIGHWAY_WIDTH * 0.5 : ROAD_WIDTH * 0.5;
  }

  getEWRoadHalfWidth(gz) {
    return this.isHighwayGrid(gz) ? HIGHWAY_WIDTH * 0.5 : ROAD_WIDTH * 0.5;
  }

  hasBridgeAtGridX(gx) {
    // All highways (gx % 4 === 0, including x = 0) and even avenues cross rivers with sturdy bridges
    return Math.abs(gx) % 2 === 0;
  }

  isRiverChunkZ(cz) {
    return RIVER_ROWS.has(cz);
  }

  getRiverCenterZ(x, cz) {
    const baseZ = cz * CHUNK_SIZE + CHUNK_SIZE * 0.5;
    const rowPhase = cz === 5 ? 0.65 : cz === -7 ? 2.35 : cz === 16 ? 1.48 : 3.72;
    const phase = ((this.seed % 4096) * 0.013) + rowPhase;
    const wave =
      Math.sin(x * 0.021 + phase) * 5.2 +
      Math.cos(x * 0.0085 - phase * 0.7) * 2.4;
    return baseZ + wave; // stays well within [cz*60 + 22, cz*60 + 38]
  }

  getRiverHalfWidth() {
    return 13.5;
  }

  _isCentralPlazaRoad(x, z) {
    // Wide central multiplayer crossroad & starting boulevard around (0, 0)
    const ax = Math.abs(x);
    const az = Math.abs(z);
    if (ax <= 18.5 && az <= 28.0) return true;
    if (az <= 16.0 && ax <= 26.0) return true;
    return false;
  }

  _worldToChunkCoord(v) {
    return clamp(Math.floor(v / CHUNK_SIZE), MIN_CHUNK, MAX_CHUNK);
  }

  _isAirportChunk(cx, cz) {
    if (this.isRiverChunkZ(cz)) return false;
    // Inner 2x2 stunt runway airports in all 4 quadrants (avoiding river rows cz = 5, -7)
    const inInnerX = (cx >= 6 && cx <= 7) || (cx >= -8 && cx <= -7);
    const inInnerZ = (cz >= 6 && cz <= 7) || (cz >= -9 && cz <= -8);
    if (inInnerX && inInnerZ) return true;

    // Outer 2x2 stunt runway airports in expanded 4800x4800 quadrants (avoiding river rows cz = 16, -18)
    const inOuterX = (cx >= 15 && cx <= 16) || (cx >= -16 && cx <= -15);
    const inOuterZ = (cz >= 14 && cz <= 15) || (cz >= -16 && cz <= -15);
    if (inOuterX && inOuterZ) return true;

    return false;
  }

  _getOrCreateChunk(cx, cz) {
    if (cx < MIN_CHUNK || cx > MAX_CHUNK || cz < MIN_CHUNK || cz > MAX_CHUNK) {
      return null;
    }
    const key = `${cx},${cz}`;
    let chunk = this.chunks.get(key);
    if (chunk) {
      // Refresh LRU order (most recently used moves to end of Map)
      this.chunks.delete(key);
      this.chunks.set(key, chunk);
      return chunk;
    }

    chunk = this._generateChunk(cx, cz, key);
    this.chunks.set(key, chunk);
    if (this.chunks.size > MAX_CACHED_CHUNKS) {
      this._evictChunksIfNeeded(this._focusCX ?? cx, this._focusCZ ?? cz);
    }
    return chunk;
  }

  _evictChunksIfNeeded(centerCX = 0, centerCZ = 0) {
    if (this.chunks.size <= MAX_CACHED_CHUNKS) return;
    const safeRadius = VIEW_CHUNK_RADIUS + 2;

    for (const [key, chunk] of this.chunks.entries()) {
      if (this.chunks.size <= MAX_CACHED_CHUNKS) break;
      if (
        Math.abs(chunk.cx - centerCX) <= safeRadius &&
        Math.abs(chunk.cz - centerCZ) <= safeRadius
      ) {
        continue;
      }

      let hasActiveRespawn = false;
      const boxes = chunk.itemBoxes;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].collected) {
          hasActiveRespawn = true;
          break;
        }
      }
      if (hasActiveRespawn) continue;

      this.chunks.delete(key);
    }
  }

  _chooseDistrict(cx, cz, rng) {
    if (this.isRiverChunkZ(cz)) return 'river';
    if (cx >= -1 && cx <= 0 && cz >= -1 && cz <= 0) return 'plaza';
    if (this._isAirportChunk(cx, cz)) return 'airport';

    const dist = Math.hypot(cx + 0.5, cz + 0.5);
    const roll = rng();

    // Guaranteed stunt park & gas station near center so action happens fast!
    if (cx === 1 && cz === 1) return 'gas_station';
    if (cx === -2 && cz === 1) return 'stunt_park';
    if (cx === 1 && cz === -2) return 'park';

    if (roll < 0.085) return 'gas_station';
    if (roll < 0.175) return 'stunt_park';
    if (roll < 0.31) return 'park';

    if (dist < 6.5) {
      return roll < 0.78 ? 'downtown' : 'suburban';
    }
    if (dist < 18.0) {
      return roll < 0.46 ? 'downtown' : 'suburban';
    }
    return roll < 0.28 ? 'downtown' : 'suburban';
  }

  _pickPalette(district, rng) {
    if (this.biomeId === 'desert') {
      return DESERT_PALETTE[Math.floor(rng() * DESERT_PALETTE.length)];
    }
    if (this.biomeId === 'snow') {
      return SNOW_PALETTE[Math.floor(rng() * SNOW_PALETTE.length)];
    }
    const list = district === 'suburban' ? HOUSE_PALETTE : CITY_PALETTE;
    return list[Math.floor(rng() * list.length)];
  }

  _generateChunk(cx, cz, key) {
    const rng = mulberry32(hashChunkSeed(this.seed, cx, cz, 101));
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    const x1 = x0 + CHUNK_SIZE;
    const z1 = z0 + CHUNK_SIZE;
    const centerX = x0 + CHUNK_SIZE * 0.5;
    const centerZ = z0 + CHUNK_SIZE * 0.5;

    const district = this._chooseDistrict(cx, cz, rng);

    const westRoadHalf = this.getNSRoadHalfWidth(cx);
    const eastRoadHalf = this.getNSRoadHalfWidth(cx + 1);
    const southRoadHalf = this.getEWRoadHalfWidth(cz);
    const northRoadHalf = this.getEWRoadHalfWidth(cz + 1);

    // Interior lot bounds inside sidewalks
    const sidewalkW = 2.4;
    const lotMinX = x0 + westRoadHalf + sidewalkW;
    const lotMaxX = x1 - eastRoadHalf - sidewalkW;
    const lotMinZ = z0 + southRoadHalf + sidewalkW;
    const lotMaxZ = z1 - northRoadHalf - sidewalkW;

    const chunk = {
      cx,
      cz,
      key,
      x0,
      z0,
      x1,
      z1,
      district,
      lotBounds: { minX: lotMinX, maxX: lotMaxX, minZ: lotMinZ, maxZ: lotMaxZ },
      tiles: [],
      buildings: [],
      props: [],
      ramps: [],
      itemBoxes: [],
      gasStations: [],
      bridges: [],
    };

    // Base road/lot descriptor tiles for renderer & queries
    chunk.tiles.push({
      type:
        district === 'stunt_park' || district === 'gas_station' || district === 'airport'
          ? 'paved_lot'
          : 'ground',
      x: centerX,
      z: centerZ,
      w: CHUNK_SIZE,
      d: CHUNK_SIZE,
      westRoadHalf,
      eastRoadHalf,
      southRoadHalf,
      northRoadHalf,
      westHighway: this.isHighwayGrid(cx),
      eastHighway: this.isHighwayGrid(cx + 1),
      southHighway: this.isHighwayGrid(cz),
      northHighway: this.isHighwayGrid(cz + 1),
    });

    let propSeq = 0;
    const addProp = (type, px, pz, opts = {}) => {
      if (this._isCentralPlazaRoad(px, pz)) return null;
      const defaults = {
        tree: { radius: 1.05, height: 5.4 },
        cactus: { radius: 0.95, height: 4.4 },
        snowman: { radius: 1.0, height: 3.2 },
        fence: { radius: 1.15, height: 1.3 },
        hydrant: { radius: 0.65, height: 1.2 },
        streetlight: { radius: 0.65, height: 6.2 },
        crate: { radius: 0.95, height: 1.5 },
        cone: { radius: 0.55, height: 1.0 },
        gas_pump: { radius: 1.15, height: 2.6 },
        stunt_jet: { radius: 2.45, height: 3.2 },
      }[type] || { radius: 0.9, height: 2.0 };

      const id = `${key}:p${propSeq++}`;
      const wasSmashed = this.smashedPropIds ? this.smashedPropIds.has(id) : false;
      const prop = {
        id,
        type,
        x: px,
        y: opts.y || 0,
        z: pz,
        radius: opts.radius ?? defaults.radius,
        height: opts.height ?? defaults.height,
        angle: opts.angle ?? 0,
        scale: opts.scale ?? 1.0,
        color: opts.color || null,
        stationId: opts.stationId || null,
        explosive: type === 'gas_pump',
        smashed: wasSmashed,
        smashTime: wasSmashed ? 0 : -1,
      };
      chunk.props.push(prop);
      return prop;
    };

    const addBuilding = (bx, bz, bw, bd, height, styleOpts = {}) => {
      const b = {
        id: `${key}:b${chunk.buildings.length}`,
        chunkKey: key,
        x: bx,
        z: bz,
        w: bw,
        d: bd,
        minX: bx - bw * 0.5,
        maxX: bx + bw * 0.5,
        minZ: bz - bd * 0.5,
        maxZ: bz + bd * 0.5,
        height,
        color: styleOpts.color || '#60a5fa',
        roofColor: styleOpts.roofColor || '#1e3a8a',
        accentColor: styleOpts.accentColor || '#dbeafe',
        style: styleOpts.style || 'skyscraper',
        tiers: styleOpts.tiers || 1,
        hasWindows: styleOpts.hasWindows !== false,
        seed: Math.floor(rng() * 100000),
      };
      chunk.buildings.push(b);
      return b;
    };

    let rampSeq = 0;
    const addRamp = (rx, rz, rw, rlen, angle, height = 3.6) => {
      const ramp = {
        id: `${key}:r${rampSeq++}`,
        x: rx,
        z: rz,
        w: rw,
        length: rlen,
        height,
        angle,
        dirX: Math.sin(angle),
        dirZ: Math.cos(angle),
      };
      chunk.ramps.push(ramp);
      return ramp;
    };

    const sugarRng = mulberry32(hashChunkSeed(this.seed, cx, cz, 909));
    const extraRng = mulberry32(hashChunkSeed(this.seed, cx, cz, 707));
    let boxSeq = 0;
    const addItemBox = (bx, by, bz, boxType = 'normal', opts = {}) => {
      const minSpacing = opts.minSpacing ?? 2.2;
      const minSq = minSpacing * minSpacing;
      for (let i = 0; i < chunk.itemBoxes.length; i++) {
        const existing = chunk.itemBoxes[i];
        const dx = existing.x - bx;
        const dz = existing.z - bz;
        if (dx * dx + dz * dz < minSq) return null;
      }
      for (let i = 0; i < chunk.buildings.length; i++) {
        const b = chunk.buildings[i];
        if (
          by < b.height &&
          bx >= b.minX - 1.4 &&
          bx <= b.maxX + 1.4 &&
          bz >= b.minZ - 1.4 &&
          bz <= b.maxZ + 1.4
        ) {
          return null;
        }
      }
      const resolvedType = opts.alreadyResolved
        ? boxType === 'sugar'
          ? 'sugar'
          : 'normal'
        : this._resolveFixedBoxType(boxType, sugarRng);
      const box = {
        id: `${key}:ib${boxSeq++}`,
        x: bx,
        y: by,
        z: bz,
        boxType: resolvedType,
        collected: false,
        respawnTimer: 0,
        phase: rng() * Math.PI * 2,
        spinAngle: rng() * Math.PI * 2,
        bobOffset: 0,
      };
      chunk.itemBoxes.push(box);
      return box;
    };

    const floraType = () => {
      if (this.biomeId === 'desert') return 'cactus';
      if (this.biomeId === 'snow') return rng() < 0.25 ? 'snowman' : 'tree';
      return 'tree';
    };

    // District generation
    if (district === 'river') {
      this._populateRiverChunk(chunk, rng, addProp, addRamp, addItemBox, floraType, extraRng);
    } else if (district === 'plaza') {
      this._populatePlazaChunk(chunk, rng, addBuilding, addProp, addRamp, addItemBox, floraType);
    } else if (district === 'airport') {
      this._populateAirportChunk(chunk, rng, addBuilding, addProp, addRamp, addItemBox, extraRng);
    } else if (district === 'downtown') {
      this._populateDowntownChunk(chunk, rng, addBuilding, addProp, floraType);
    } else if (district === 'suburban') {
      this._populateSuburbanChunk(chunk, rng, addBuilding, addProp, floraType);
    } else if (district === 'park') {
      this._populateParkChunk(chunk, rng, addBuilding, addProp, floraType);
    } else if (district === 'gas_station') {
      this._populateGasStationChunk(chunk, rng, addBuilding, addProp, addItemBox, floraType, extraRng);
    } else if (district === 'stunt_park') {
      this._populateStuntParkChunk(chunk, rng, addProp, addRamp, addItemBox, extraRng);
    }

    // Sidewalk streetlights & hydrants along roads (outside river chunks, central plaza & open airport runways)
    if (district !== 'river' && district !== 'plaza' && district !== 'airport') {
      this._populateStreetFurniture(chunk, rng, addProp);
    }

    // Highway jump ramps & floating Mario Kart ? Item Boxes on roads/intersections
    if (district !== 'river') {
      this._populateRoadRampsAndBoxes(chunk, rng, addRamp, addItemBox, extraRng);
    }

    return chunk;
  }

  _populateRiverChunk(chunk, rng, addProp, addRamp, addItemBox, floraType, extraRng = rng) {
    const { cx, cz, x0, z0, x1, z1 } = chunk;
    const density = clamp(this.options.itemBoxDensity ?? 1.2, 0.1, 5.0);
    // West border NS road at x = x0 belongs to this chunk's bridge check if cx % 2 === 0
    if (this.hasBridgeAtGridX(cx)) {
      const bw = this.getNSRoadHalfWidth(cx) * 2;
      chunk.bridges.push({
        x: x0,
        zStart: z0 + 6.0,
        zEnd: z1 - 6.0,
        flatStart: z0 + 16.0,
        flatEnd: z1 - 16.0,
        w: bw,
        height: BRIDGE_Y,
      });
      // Item boxes on bridge crest!
      if (rng() < 0.75 * Math.min(density, 1.5)) {
        addItemBox(
          x0 - 3.2,
          BRIDGE_Y,
          z0 + CHUNK_SIZE * 0.5,
          rng() < this._computeSugarProb(0.24) ? 'sugar' : 'normal',
          { alreadyResolved: true }
        );
        addItemBox(
          x0 + 3.2,
          BRIDGE_Y,
          z0 + CHUNK_SIZE * 0.5,
          rng() < this._computeSugarProb(0.28) ? 'sugar' : 'normal',
          { alreadyResolved: true }
        );
      }
      if (density > 1.3) {
        const extraBridgeChance = clamp((density - 1.0) * 0.24, 0, 0.92);
        const bridgeExtraSlots = [
          [x0 - 3.2, z0 + 18.5],
          [x0 + 3.2, z0 + 18.5],
          [x0 - 3.2, z1 - 18.5],
          [x0 + 3.2, z1 - 18.5],
        ];
        for (let i = 0; i < bridgeExtraSlots.length; i++) {
          if (extraRng() < extraBridgeChance) {
            addItemBox(
              bridgeExtraSlots[i][0],
              BRIDGE_Y,
              bridgeExtraSlots[i][1],
              extraRng() < this._computeSugarProb(0.26) ? 'sugar' : 'normal',
              { alreadyResolved: true }
            );
          }
        }
      }
    } else {
      // Non-bridge street T-junction: either warning cones/fence or an epic river-jump stunt ramp!
      if (Math.abs(cx) % 4 === 1) {
        // Stunt jump ramps on both banks to leap over the water!
        const southRamp = addRamp(x0, z0 + 11.5, 8.5, 11.0, 0, 3.6);
        if (density >= 1.0 || extraRng() < density) {
          addItemBox(
            southRamp.x,
            3.6,
            southRamp.z + 4.2,
            rng() < this._computeSugarProb(0.35) ? 'sugar' : 'normal',
            { alreadyResolved: true }
          );
        } else {
          rng();
        }
        const northRamp = addRamp(x0, z1 - 11.5, 8.5, 11.0, Math.PI, 3.6);
        if (density >= 1.0 || extraRng() < density) {
          addItemBox(
            northRamp.x,
            3.6,
            northRamp.z - 4.2,
            rng() < this._computeSugarProb(0.35) ? 'sugar' : 'normal',
            { alreadyResolved: true }
          );
        } else {
          rng();
        }
      } else {
        for (let ox = -4.5; ox <= 4.5; ox += 3.0) {
          addProp('cone', x0 + ox, z0 + 8.5);
          addProp('cone', x0 + ox, z1 - 8.5);
        }
      }
    }

    // Riverbank trees/fences between bridges
    for (let sx = x0 + 14; sx <= x1 - 14; sx += 9.5) {
      const rc = this.getRiverCenterZ(sx, cz);
      const southBankZ = rc - this.getRiverHalfWidth() - 3.2;
      const northBankZ = rc + this.getRiverHalfWidth() + 3.2;
      if (southBankZ > z0 + 9 && rng() < 0.65) {
        addProp(floraType(), sx + (rng() - 0.5) * 2.5, southBankZ);
      }
      if (northBankZ < z1 - 9 && rng() < 0.65) {
        addProp(floraType(), sx + (rng() - 0.5) * 2.5, northBankZ);
      }
      if (rng() < 0.45 && southBankZ - 2.2 > z0 + 8) {
        addProp('fence', sx, southBankZ - 2.2, { angle: 0 });
      }
    }
  }

  _populatePlazaChunk(chunk, rng, addBuilding, addProp, addRamp, addItemBox, floraType) {
    const { cx, cz, lotBounds } = chunk;
    // Set back corner landmark tower safely away from central starting plaza (|x| > 26, |z| > 29)
    const cornerX = cx === -1 ? lotBounds.minX + 10.5 : lotBounds.maxX - 10.5;
    const cornerZ = cz === -1 ? lotBounds.minZ + 9.5 : lotBounds.maxZ - 9.5;
    const pal = this._pickPalette('downtown', rng);
    addBuilding(cornerX, cornerZ, 15.0, 14.0, 20 + Math.floor(rng() * 10), {
      color: pal.body,
      roofColor: pal.roof,
      accentColor: pal.accent,
      style: this.biomeId === 'desert' ? 'mesa' : this.biomeId === 'snow' ? 'chalet' : 'skyscraper',
      tiers: 2,
    });

    // Decorative corner trees & lamp posts outside the wide starting road
    const propX = cx === -1 ? -22.5 : 22.5;
    const propZ = cz === -1 ? -22.5 : 22.5;
    addProp(floraType(), propX, propZ);
    addProp('streetlight', cx === -1 ? -20.5 : 20.5, cz === -1 ? -10.0 : 14.0);

    // Guaranteed starting-boulevard ? & Sugar Item Boxes right ahead of the 8-player grid!
    if (cx === 0 && cz === 0) {
      addItemBox(-9.0, 0, 24.0, 'normal');
      addItemBox(-3.0, 0, 24.0, 'sugar');
      addItemBox(3.0, 0, 24.0, 'normal');
      addItemBox(9.0, 0, 24.0, 'sugar');

      // Guaranteed highway jump ramp slightly further north at z = 48 in chunk (0,0) with Sugar Box atop!
      const startRamp = addRamp(0, 48.0, 9.2, 13.0, 0, 3.6);
      addItemBox(0, 3.6, startRamp.z + 5.0, 'sugar');
    }
    if (cx === 0 && cz === -1) {
      // Rear item boxes if someone reverses or loops South
      addItemBox(-5.5, 0, -34.0, 'normal');
      addItemBox(5.5, 0, -34.0, 'sugar');
    }
  }

  _populateDowntownChunk(chunk, rng, addBuilding, addProp, floraType) {
    const { lotBounds } = chunk;
    const lotW = lotBounds.maxX - lotBounds.minX;
    const lotD = lotBounds.maxZ - lotBounds.minZ;
    if (lotW < 14 || lotD < 14) return;

    const subLayout = rng();
    if (subLayout < 0.28) {
      // Hero landmark mega-tower in center with corner trees & crates
      const pal = this._pickPalette('downtown', rng);
      const bw = Math.min(24, lotW - 8);
      const bd = Math.min(24, lotD - 8);
      const cx = (lotBounds.minX + lotBounds.maxX) * 0.5;
      const cz = (lotBounds.minZ + lotBounds.maxZ) * 0.5;
      addBuilding(cx, cz, bw, bd, 24 + Math.floor(rng() * 14), {
        color: pal.body,
        roofColor: pal.roof,
        accentColor: pal.accent,
        style: this.biomeId === 'desert' ? 'mesa' : this.biomeId === 'snow' ? 'chalet' : 'skyscraper',
        tiers: 3,
      });
      addProp(floraType(), lotBounds.minX + 2.5, lotBounds.minZ + 2.5);
      addProp(floraType(), lotBounds.maxX - 2.5, lotBounds.minZ + 2.5);
      addProp(floraType(), lotBounds.minX + 2.5, lotBounds.maxZ - 2.5);
      addProp(floraType(), lotBounds.maxX - 2.5, lotBounds.maxZ - 2.5);
    } else {
      // 2x2 city block of varied skyscrapers with an alley gap you can squeeze through!
      const halfW = lotW * 0.5;
      const halfD = lotD * 0.5;
      const alley = 3.2;
      for (let ix = 0; ix < 2; ix++) {
        for (let iz = 0; iz < 2; iz++) {
          if (rng() < 0.14) {
            // Pocket courtyard with trees & smashable crates
            const px = lotBounds.minX + (ix + 0.5) * halfW;
            const pz = lotBounds.minZ + (iz + 0.5) * halfD;
            addProp(floraType(), px - 2.5, pz - 2.0);
            addProp(floraType(), px + 2.5, pz + 2.0);
            addProp('crate', px + 2.0, pz - 2.0);
            addProp('crate', px - 2.0, pz + 2.0);
            continue;
          }
          const pal = this._pickPalette('downtown', rng);
          const bw = Math.max(9.5, halfW - alley - rng() * 2.5);
          const bd = Math.max(9.5, halfD - alley - rng() * 2.5);
          const bx = lotBounds.minX + (ix + 0.5) * halfW;
          const bz = lotBounds.minZ + (iz + 0.5) * halfD;
          const h =
            this.biomeId === 'desert'
              ? 12 + Math.floor(rng() * 14)
              : 14 + Math.floor(rng() * 19);
          addBuilding(bx, bz, bw, bd, h, {
            color: pal.body,
            roofColor: pal.roof,
            accentColor: pal.accent,
            style: this.biomeId === 'desert' ? (rng() < 0.6 ? 'mesa' : 'diner') : this.biomeId === 'snow' ? 'chalet' : 'skyscraper',
            tiers: h > 22 ? 2 : 1,
          });
        }
      }
    }
  }

  _populateSuburbanChunk(chunk, rng, addBuilding, addProp, floraType) {
    const { lotBounds } = chunk;
    const lotW = lotBounds.maxX - lotBounds.minX;
    const lotD = lotBounds.maxZ - lotBounds.minZ;
    if (lotW < 14 || lotD < 14) return;

    const halfW = lotW * 0.5;
    const halfD = lotD * 0.5;

    for (let ix = 0; ix < 2; ix++) {
      for (let iz = 0; iz < 2; iz++) {
        if (rng() < 0.16) continue;
        const pal = this._pickPalette('suburban', rng);
        const qx = lotBounds.minX + (ix + 0.5) * halfW;
        const qz = lotBounds.minZ + (iz + 0.5) * halfD;
        const bw = clamp(halfW * 0.56, 8.0, 12.5);
        const bd = clamp(halfD * 0.54, 8.0, 12.0);
        const h = 5.6 + rng() * 2.8;
        const style =
          this.biomeId === 'desert'
            ? rng() < 0.45 ? 'diner' : 'adobe'
            : this.biomeId === 'snow'
              ? 'cabin'
              : 'house';

        addBuilding(qx, qz, bw, bd, h, {
          color: pal.body,
          roofColor: pal.roof,
          accentColor: pal.accent,
          style,
          tiers: 1,
        });

        // Yard tree / cactus / snowman
        const yardX = qx + (ix === 0 ? -bw * 0.62 : bw * 0.62);
        const yardZ = qz + (iz === 0 ? -bd * 0.62 : bd * 0.62);
        if (
          yardX > lotBounds.minX + 1.5 &&
          yardX < lotBounds.maxX - 1.5 &&
          yardZ > lotBounds.minZ + 1.5 &&
          yardZ < lotBounds.maxZ - 1.5
        ) {
          addProp(floraType(), yardX, yardZ, { scale: 0.85 + rng() * 0.35 });
        }
      }
    }

    // White picket fences along block perimeter for satisfying Smashy Road fence-smashing chains!
    for (let fx = lotBounds.minX + 4; fx <= lotBounds.maxX - 4; fx += 5.2) {
      if (Math.abs(fx - (lotBounds.minX + lotBounds.maxX) * 0.5) < 4.5) continue; // driveway gap
      if (rng() < 0.8) addProp('fence', fx, lotBounds.minZ + 1.1, { angle: 0 });
      if (rng() < 0.8) addProp('fence', fx, lotBounds.maxZ - 1.1, { angle: 0 });
    }
  }

  _populateParkChunk(chunk, rng, addBuilding, addProp, floraType) {
    const { lotBounds } = chunk;
    const cx = (lotBounds.minX + lotBounds.maxX) * 0.5;
    const cz = (lotBounds.minZ + lotBounds.maxZ) * 0.5;

    // Optional small central park gazebo / monument (low height so ramp jumpers can even clear it!)
    if (rng() < 0.55) {
      addBuilding(cx, cz, 6.4, 6.4, 4.2, {
        color: this.biomeId === 'desert' ? '#d97742' : '#e2e8f0',
        roofColor: this.biomeId === 'snow' ? '#f8fafc' : '#38bdf8',
        accentColor: '#ffffff',
        style: 'monument',
        hasWindows: false,
      });
    }

    // Lush cluster of smashable trees / cacti / snowmen & park fences
    const treeCount = 10 + Math.floor(rng() * 7);
    for (let i = 0; i < treeCount; i++) {
      const tx = lotBounds.minX + 3.0 + rng() * Math.max(4, lotBounds.maxX - lotBounds.minX - 6.0);
      const tz = lotBounds.minZ + 3.0 + rng() * Math.max(4, lotBounds.maxZ - lotBounds.minZ - 6.0);
      if (Math.hypot(tx - cx, tz - cz) < 5.8) continue;
      addProp(floraType(), tx, tz, { scale: 0.85 + rng() * 0.45 });
    }

    // Smashable wooden crates & park perimeter fences
    for (let i = 0; i < 4; i++) {
      const px = cx + (i % 2 === 0 ? -7.5 : 7.5);
      const pz = cz + (i < 2 ? -7.5 : 7.5);
      addProp('crate', px, pz);
    }
    for (let fx = lotBounds.minX + 4.5; fx <= lotBounds.maxX - 4.5; fx += 6.0) {
      if (Math.abs(fx - cx) < 5.0) continue;
      addProp('fence', fx, lotBounds.minZ + 1.2, { angle: 0 });
      addProp('fence', fx, lotBounds.maxZ - 1.2, { angle: 0 });
    }
  }

  _populateGasStationChunk(chunk, rng, addBuilding, addProp, addItemBox, floraType, extraRng = rng) {
    const { key, lotBounds } = chunk;
    const density = clamp(this.options.itemBoxDensity ?? 1.2, 0.1, 5.0);
    const cx = (lotBounds.minX + lotBounds.maxX) * 0.5;
    const cz = (lotBounds.minZ + lotBounds.maxZ) * 0.5;
    const stationId = `${key}:gs0`;

    // Convenience store building at back of lot
    const storeZ = lotBounds.maxZ - 6.8;
    addBuilding(cx, storeZ, Math.min(18.0, lotBounds.maxX - lotBounds.minX - 6), 8.5, 6.2, {
      color: '#f8fafc',
      roofColor: '#dc2626',
      accentColor: '#fde047',
      style: 'gas_store',
    });

    // Red & white overhead canopy metadata (cars drive straight underneath canopyHeight = 5.4!)
    const canopyZ = cz - 3.5;
    const station = {
      id: stationId,
      x: cx,
      z: canopyZ,
      w: 18.0,
      d: 11.0,
      clearanceY: 5.2,
      damaged: this.damagedStationIds ? this.damagedStationIds.has(stationId) : false,
    };
    chunk.gasStations.push(station);

    // Canopy support pillars on far outer edges + explosive gas_pump props underneath!
    const pumpOffsets = [-5.2, 0.0, 5.2];
    for (const ox of pumpOffsets) {
      addProp('gas_pump', cx + ox, canopyZ, { stationId });
    }
    addProp('cone', cx - 8.5, canopyZ - 4.5);
    addProp('cone', cx + 8.5, canopyZ - 4.5);
    addProp('crate', lotBounds.minX + 3.5, storeZ - 1.5);
    addProp('crate', lotBounds.maxX - 3.5, storeZ - 1.5);
    addProp(floraType(), lotBounds.maxX - 3.0, lotBounds.maxZ - 3.0);

    // Risk-reward Mario Kart ? / Sugar box right under the explosive gas station canopy!
    if (rng() < 0.85 * Math.min(density, 1.5)) {
      addItemBox(
        cx - 2.6,
        0,
        canopyZ - 3.8,
        rng() < this._computeSugarProb(0.3) ? 'sugar' : 'normal',
        { alreadyResolved: true }
      );
    }
    if (density > 1.4) {
      const extraGasChance = clamp((density - 1.0) * 0.24, 0, 0.92);
      const gasSlots = [
        [cx + 2.6, canopyZ - 3.8],
        [cx - 4.5, lotBounds.minZ + 3.6],
        [cx + 4.5, lotBounds.minZ + 3.6],
      ];
      for (let i = 0; i < gasSlots.length; i++) {
        if (extraRng() < extraGasChance) {
          addItemBox(
            gasSlots[i][0],
            0,
            gasSlots[i][1],
            extraRng() < this._computeSugarProb(0.28) ? 'sugar' : 'normal',
            { alreadyResolved: true }
          );
        }
      }
    }
  }

  _populateStuntParkChunk(chunk, rng, addProp, addRamp, addItemBox, extraRng = rng) {
    const { lotBounds } = chunk;
    const density = clamp(this.options.itemBoxDensity ?? 1.2, 0.1, 5.0);
    const cx = (lotBounds.minX + lotBounds.maxX) * 0.5;
    const cz = (lotBounds.minZ + lotBounds.maxZ) * 0.5;

    // Two opposing super ramps with ? & Sugar boxes at the launch lips!
    const r1 = addRamp(cx - 7.5, cz, 7.6, 13.5, 0, 3.6);
    const r2 = addRamp(cx + 7.5, cz, 7.6, 13.5, Math.PI, 3.6);
    if (density >= 1.0 || extraRng() < density) {
      addItemBox(r1.x, 3.6, r1.z + r1.length * 0.42, 'normal');
    }
    if (density >= 1.0 || extraRng() < density) {
      addItemBox(r2.x, 3.6, r2.z - r2.length * 0.42, 'sugar');
    }

    // Optional East-West ramp if lot is roomy
    if (lotBounds.maxX - lotBounds.minX > 32) {
      const r3 = addRamp(cx, cz - 11.5, 7.0, 11.5, Math.PI * 0.5, 3.6);
      const r3Sugar = rng() < this._computeSugarProb(0.45);
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(r3.x + r3.length * 0.42, 3.6, r3.z, r3Sugar ? 'sugar' : 'normal', {
          alreadyResolved: true,
        });
      }
    }

    if (density > 1.2) {
      const stuntChance = clamp((density - 1.0) * 0.26, 0, 0.94);
      const stuntSlots = [
        [cx - 7.5, lotBounds.minZ + 4.8],
        [cx + 7.5, lotBounds.maxZ - 4.8],
        [lotBounds.minX + 4.8, cz - 5.5],
        [lotBounds.minX + 4.8, cz + 5.5],
        [lotBounds.maxX - 4.8, cz - 5.5],
        [lotBounds.maxX - 4.8, cz + 5.5],
      ];
      for (let i = 0; i < stuntSlots.length; i++) {
        if (extraRng() < stuntChance) {
          addItemBox(
            stuntSlots[i][0],
            0,
            stuntSlots[i][1],
            extraRng() < this._computeSugarProb(0.32) ? 'sugar' : 'normal',
            { alreadyResolved: true }
          );
        }
      }
    }

    // Slalom cones & crate pyramids to smash through
    for (let i = -2; i <= 2; i++) {
      addProp('cone', cx, cz + i * 3.8);
    }
    addProp('crate', lotBounds.minX + 3.5, lotBounds.minZ + 3.5);
    addProp('crate', lotBounds.minX + 5.2, lotBounds.minZ + 3.5);
    addProp('crate', lotBounds.maxX - 3.5, lotBounds.maxZ - 3.5);
    addProp('crate', lotBounds.maxX - 5.2, lotBounds.maxZ - 3.5);
  }

  _populateAirportChunk(chunk, rng, addBuilding, addProp, addRamp, addItemBox, extraRng = rng) {
    const { cx, cz, lotBounds } = chunk;
    const density = clamp(this.options.itemBoxDensity ?? 1.2, 0.1, 5.0);
    const lotCX = (lotBounds.minX + lotBounds.maxX) * 0.5;
    const lotCZ = (lotBounds.minZ + lotBounds.maxZ) * 0.5;
    const isEastHalf = this._isAirportChunk(cx - 1, cz);
    const isNorthHalf = this._isAirportChunk(cx, cz - 1);
    const jetColors = ['#ef4444', '#38bdf8', '#facc15', '#f472b6', '#22c55e'];

    if (!isEastHalf) {
      // West Half of 2x2 Airport: Wide Twin-Mega-Ramp Stunt Runway Strip + Sugar Mystery Box Line!
      const launchDir = isNorthHalf ? Math.PI : 0;
      const rLeft = addRamp(lotCX - 6.4, lotCZ, 7.8, 15.2, launchDir, 5.0);
      const rRight = addRamp(lotCX + 6.4, lotCZ, 7.8, 15.2, launchDir, 5.0);

      // Guaranteed Sugar Mystery Boxes atop both 5.0m Mega-Ramps!
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(rLeft.x, 5.0, rLeft.z + rLeft.dirZ * (rLeft.length * 0.44), 'sugar');
      }
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(rRight.x, 5.0, rRight.z + rRight.dirZ * (rRight.length * 0.44), 'sugar');
      }

      // Runway approach line of Sugar & Normal Mystery Boxes!
      const approachZ = isNorthHalf ? lotBounds.maxZ - 5.2 : lotBounds.minZ + 5.2;
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(lotCX - 6.4, 0, approachZ, 'sugar');
      }
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(lotCX, 0, approachZ, 'normal');
      }
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(lotCX + 6.4, 0, approachZ, 'sugar');
      }

      if (density > 1.2) {
        const runwayChance = clamp((density - 1.0) * 0.26, 0, 0.95);
        const exitZ = isNorthHalf ? lotBounds.minZ + 5.2 : lotBounds.maxZ - 5.2;
        const midApproachZ = isNorthHalf ? lotCZ + 10.5 : lotCZ - 10.5;
        const westRunwaySlots = [
          [lotCX - 6.4, exitZ],
          [lotCX, exitZ],
          [lotCX + 6.4, exitZ],
          [lotCX - 11.5, approachZ],
          [lotCX + 11.5, approachZ],
          [lotCX, midApproachZ],
          [lotCX + 11.5, lotCZ - 4.5],
          [lotCX + 11.5, lotCZ + 4.5],
        ];
        for (let i = 0; i < westRunwaySlots.length; i++) {
          if (extraRng() < runwayChance) {
            addItemBox(
              westRunwaySlots[i][0],
              0,
              westRunwaySlots[i][1],
              extraRng() < this._computeSugarProb(0.38) ? 'sugar' : 'normal',
              { alreadyResolved: true }
            );
          }
        }
      }

      // Parked stunt jet on outer apron + runway guide cones
      const apronX = lotBounds.minX + 5.2;
      addProp('stunt_jet', apronX, lotCZ + (isNorthHalf ? -8.5 : 8.5), {
        angle: Math.PI * 0.5,
        color: jetColors[Math.floor(rng() * jetColors.length)],
      });
      addProp('cone', lotBounds.minX + 2.6, lotCZ - 6.0);
      addProp('cone', lotBounds.minX + 2.6, lotCZ + 6.0);
    } else {
      // East Half of 2x2 Airport: Voxel Air-Traffic Control Tower / Hangar + Stunt Jet Apron + Sky-Jump Mega-Ramp!
      if (isNorthHalf) {
        // Towering Air-Traffic Control Tower in NE corner of tarmac
        addBuilding(lotBounds.maxX - 7.8, lotBounds.maxZ - 7.8, 10.2, 10.2, 29.0, {
          color: '#e2e8f0',
          roofColor: '#0284c7',
          accentColor: '#38bdf8',
          style: 'control_tower',
          tiers: 3,
        });
      } else {
        // Wide Aircraft Stunt Hangar in SE corner of tarmac
        addBuilding(lotBounds.maxX - 8.6, lotBounds.minZ + 7.4, 13.6, 10.6, 9.6, {
          color: '#cbd5e1',
          roofColor: '#334155',
          accentColor: '#f472b6',
          style: 'hangar',
          tiers: 1,
          hasWindows: false,
        });
      }

      // Twin-line parked colorful Voxel Stunt Jets on apron
      addProp('stunt_jet', lotCX + 4.8, lotCZ + (isNorthHalf ? -7.5 : 7.5), {
        angle: isNorthHalf ? -Math.PI * 0.75 : -Math.PI * 0.25,
        color: jetColors[Math.floor(rng() * jetColors.length)],
      });
      addProp('stunt_jet', lotCX - 8.2, lotCZ + (isNorthHalf ? 7.5 : -7.5), {
        angle: isNorthHalf ? Math.PI * 0.15 : Math.PI * 0.85,
        color: jetColors[Math.floor(rng() * jetColors.length)],
      });

      // Taxiway Mega-Ramp (height = 5.0) + Diagonal Sugar Mystery Box streak!
      const jetRamp = addRamp(lotCX - 5.5, lotCZ, 8.2, 14.8, isNorthHalf ? 0 : Math.PI, 5.0);
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(jetRamp.x, 5.0, jetRamp.z + jetRamp.dirZ * (jetRamp.length * 0.44), 'sugar');
      }
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(lotCX + 2.5, 0, lotCZ - 3.5, 'sugar');
      }
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(lotCX + 2.5, 0, lotCZ + 3.5, 'sugar');
      }
      if (density >= 1.0 || extraRng() < density) {
        addItemBox(lotCX - 5.5, 0, isNorthHalf ? lotBounds.minZ + 4.8 : lotBounds.maxZ - 4.8, 'normal');
      }

      if (density > 1.2) {
        const taxiChance = clamp((density - 1.0) * 0.26, 0, 0.95);
        const oppZ = isNorthHalf ? lotBounds.maxZ - 4.8 : lotBounds.minZ + 4.8;
        const eastTaxiSlots = [
          [lotCX - 11.5, lotCZ - 4.5],
          [lotCX - 11.5, lotCZ + 4.5],
          [lotCX - 5.5, oppZ],
          [lotCX + 1.5, oppZ],
          [lotCX - 11.5, isNorthHalf ? lotBounds.minZ + 4.8 : lotBounds.maxZ - 4.8],
          [lotCX + 8.5, isNorthHalf ? lotCZ + 1.5 : lotCZ - 1.5],
        ];
        for (let i = 0; i < eastTaxiSlots.length; i++) {
          if (extraRng() < taxiChance) {
            addItemBox(
              eastTaxiSlots[i][0],
              0,
              eastTaxiSlots[i][1],
              extraRng() < this._computeSugarProb(0.38) ? 'sugar' : 'normal',
              { alreadyResolved: true }
            );
          }
        }
      }

      addProp('crate', lotBounds.maxX - 3.5, lotCZ);
      addProp('cone', lotCX + 7.5, lotCZ);
    }
  }

  _populateStreetFurniture(chunk, rng, addProp) {
    const { lotBounds } = chunk;
    const midX = (lotBounds.minX + lotBounds.maxX) * 0.5;
    const midZ = (lotBounds.minZ + lotBounds.maxZ) * 0.5;

    // Streetlights at sidewalk corners & midpoints
    addProp('streetlight', lotBounds.minX - 1.1, lotBounds.minZ - 1.1, { angle: Math.PI * 0.25 });
    if (rng() < 0.7) {
      addProp('streetlight', lotBounds.maxX + 1.1, lotBounds.maxZ + 1.1, { angle: -Math.PI * 0.75 });
    }
    if (rng() < 0.55) {
      addProp('hydrant', lotBounds.minX - 1.0, midZ, { angle: 0 });
    }
    if (rng() < 0.45) {
      addProp('hydrant', midX, lotBounds.minZ - 1.0, { angle: Math.PI * 0.5 });
    }
  }

  _populateRoadRampsAndBoxes(chunk, rng, addRamp, addItemBox, extraRng = rng) {
    const { cx, cz, x0, z0 } = chunk;
    const density = clamp(this.options.itemBoxDensity ?? 1.2, 0.1, 5.0);
    const baseDensity = Math.min(density, 1.5);
    const pickType = (sugarProb = 0.22) =>
      rng() < this._computeSugarProb(sugarProb) ? 'sugar' : 'normal';

    // Intersection (x0, z0) owned uniquely by chunk (cx, cz) — never duplicated!
    if (!(cx === 0 && cz === 0)) {
      const isMajor = this.isHighwayGrid(cx) || this.isHighwayGrid(cz);
      const boxChance = (isMajor ? 0.62 : 0.34) * baseDensity;
      if (rng() < boxChance) {
        if (isMajor && rng() < 0.55) {
          // Pair of Mario Kart ? / Sugar boxes across the intersection!
          addItemBox(x0 - 3.5, 0, z0, pickType(0.22), { alreadyResolved: true });
          addItemBox(x0 + 3.5, 0, z0, pickType(0.22), { alreadyResolved: true });
        } else {
          addItemBox(x0, 0, z0, pickType(0.22), { alreadyResolved: true });
        }
      }
    }

    // Mid-segment NS road (x = x0, z = z0 + 30) owned uniquely by chunk (cx, cz)
    const midZ = z0 + CHUNK_SIZE * 0.5;
    if (!this._isCentralPlazaRoad(x0, midZ)) {
      if (this.isHighwayGrid(cx) && rng() < 0.26) {
        const dirAngle = rng() < 0.5 ? 0 : Math.PI;
        const ramp = addRamp(x0 + (dirAngle === 0 ? 4.2 : -4.2), midZ, 7.6, 12.5, dirAngle, 3.6);
        if (density >= 1.0 || extraRng() < density) {
          addItemBox(
            ramp.x + ramp.dirX * (ramp.length * 0.42),
            3.6,
            ramp.z + ramp.dirZ * (ramp.length * 0.42),
            pickType(0.32),
            { alreadyResolved: true }
          );
        } else {
          rng();
        }
      } else if (rng() < 0.32 * baseDensity) {
        addItemBox(x0 - 2.8, 0, midZ, pickType(0.22), { alreadyResolved: true });
        if (rng() < 0.5 * baseDensity) {
          addItemBox(x0 + 2.8, 0, midZ, pickType(0.22), { alreadyResolved: true });
        }
      }
    }

    // Mid-segment EW road (x = x0 + 30, z = z0) owned uniquely by chunk (cx, cz)
    const midX = x0 + CHUNK_SIZE * 0.5;
    if (!this._isCentralPlazaRoad(midX, z0)) {
      if (this.isHighwayGrid(cz) && rng() < 0.24) {
        const dirAngle = rng() < 0.5 ? Math.PI * 0.5 : -Math.PI * 0.5;
        const ramp = addRamp(midX, z0 + (dirAngle > 0 ? -4.2 : 4.2), 7.6, 12.5, dirAngle, 3.6);
        if (density >= 1.0 || extraRng() < density) {
          addItemBox(
            ramp.x + ramp.dirX * (ramp.length * 0.42),
            3.6,
            ramp.z + ramp.dirZ * (ramp.length * 0.42),
            pickType(0.32),
            { alreadyResolved: true }
          );
        } else {
          rng();
        }
      } else if (rng() < 0.3 * baseDensity) {
        addItemBox(midX, 0, z0 - 2.8, pickType(0.22), { alreadyResolved: true });
        if (rng() < 0.45 * baseDensity) {
          addItemBox(midX, 0, z0 + 2.8, pickType(0.22), { alreadyResolved: true });
        }
      }
    }

    // High-density road & intersection box rows for 100%..500% (1.0..5.0) without overlapping (x, z)!
    if (density > 1.0) {
      const extra = density - 1.0; // 0 .. 4.0
      const slotProb = clamp(extra * 0.19, 0, 0.86);
      const overlapsRamp = (px, pz) => {
        for (let i = 0; i < chunk.ramps.length; i++) {
          const r = chunk.ramps[i];
          const rx = px - r.x;
          const rz = pz - r.z;
          const along = Math.abs(rx * r.dirX + rz * r.dirZ);
          const across = Math.abs(rx * r.dirZ - rz * r.dirX);
          if (along <= r.length * 0.5 + 1.5 && across <= r.w * 0.5 + 1.2) return true;
        }
        return false;
      };

      const roadSlots = [
        // Quarter-block NS lanes (z0 + 15, z0 + 45) + midZ opposite lane fill
        [x0 - 3.0, z0 + 15.0],
        [x0 + 3.0, z0 + 15.0],
        [x0 - 3.0, z0 + 45.0],
        [x0 + 3.0, z0 + 45.0],
        [x0 - 3.0, midZ],
        [x0 + 3.0, midZ],
        // Quarter-block EW lanes (x0 + 15, x0 + 45) + midX opposite lane fill
        [x0 + 15.0, z0 - 3.0],
        [x0 + 15.0, z0 + 3.0],
        [x0 + 45.0, z0 - 3.0],
        [x0 + 45.0, z0 + 3.0],
        [midX, z0 - 3.0],
        [midX, z0 + 3.0],
      ];

      if (!(cx === 0 && cz === 0)) {
        roadSlots.push([x0 - 3.6, z0], [x0 + 3.6, z0]);
        if (this.isHighwayGrid(cx)) {
          roadSlots.push([x0 - 7.0, midZ], [x0 + 7.0, midZ]);
        }
      }

      for (let i = 0; i < roadSlots.length; i++) {
        const sx = roadSlots[i][0];
        const sz = roadSlots[i][1];
        if (Math.abs(sx) > HALF_WORLD - 12 || Math.abs(sz) > HALF_WORLD - 12) continue;
        if (this._isCentralPlazaRoad(sx, sz)) continue;
        if (overlapsRamp(sx, sz)) continue;
        if (extraRng() < slotProb) {
          addItemBox(
            sx,
            0,
            sz,
            extraRng() < this._computeSugarProb(0.24) ? 'sugar' : 'normal',
            { alreadyResolved: true }
          );
        }
      }
    }
  }

  update(dt, focusX = 0, focusZ = 0) {
    const safeDt = Math.max(0, Number(dt) || 0);
    this.time += safeDt;

    // Stream chunks around focus and animate visible item boxes
    const visible = this.getVisibleChunks(focusX, focusZ);
    for (let i = 0; i < visible.length; i++) {
      const boxes = visible[i].itemBoxes;
      for (let j = 0; j < boxes.length; j++) {
        const box = boxes[j];
        if (!box.collected) {
          const isSugar = box.boxType === 'sugar';
          box.spinAngle = this.time * (isSugar ? 3.1 : 1.9) + box.phase;
          box.bobOffset = Math.sin(this.time * (isSugar ? 4.4 : 3.4) + box.phase) * 0.34;
        }
      }
    }

    // Respawn collected item boxes after 12 seconds globally
    if (this.collectedBoxes.size > 0 && safeDt > 0) {
      for (const box of this.collectedBoxes) {
        box.respawnTimer -= safeDt;
        if (box.respawnTimer <= 0) {
          box.respawnTimer = 0;
          box.collected = false;
          this.collectedBoxes.delete(box);
        }
      }
    }

    // Update active hydrant water geysers & gas fire plumes
    for (let i = this.geysers.length - 1; i >= 0; i--) {
      this.geysers[i].ttl -= safeDt;
      if (this.geysers[i].ttl <= 0) {
        this.geysers.splice(i, 1);
      }
    }
  }

  getVisibleChunks(focusX = 0, focusZ = 0) {
    const ccx = this._worldToChunkCoord(focusX);
    const ccz = this._worldToChunkCoord(focusZ);
    this._focusCX = ccx;
    this._focusCZ = ccz;
    const r = VIEW_CHUNK_RADIUS;
    const out = [];

    const minX = Math.max(MIN_CHUNK, ccx - r);
    const maxX = Math.min(MAX_CHUNK, ccx + r);
    const minZ = Math.max(MIN_CHUNK, ccz - r);
    const maxZ = Math.min(MAX_CHUNK, ccz + r);

    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const chunk = this._getOrCreateChunk(cx, cz);
        if (chunk) out.push(chunk);
      }
    }
    this._evictChunksIfNeeded(ccx, ccz);
    return out;
  }

  _getNearbyChunks(x, z, radiusChunks = 1) {
    const ccx = this._worldToChunkCoord(x);
    const ccz = this._worldToChunkCoord(z);
    const out = [];
    for (let dz = -radiusChunks; dz <= radiusChunks; dz++) {
      for (let dx = -radiusChunks; dx <= radiusChunks; dx++) {
        const chunk = this._getOrCreateChunk(ccx + dx, ccz + dz);
        if (chunk) out.push(chunk);
      }
    }
    return out;
  }

  getGroundHeight(x, z) {
    // Outside map perimeter becomes open water boundary
    if (Math.abs(x) > HALF_WORLD || Math.abs(z) > HALF_WORLD) {
      return {
        y: WATER_Y,
        surface: 'water',
        rampSlopeX: 0,
        rampSlopeZ: 0,
        speedFactor: 0.42,
      };
    }

    const cx = this._worldToChunkCoord(x);
    const cz = this._worldToChunkCoord(z);

    // 1. Check ramps in current + adjacent chunks (in case ramp sits near a chunk seam)
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this._getOrCreateChunk(cx + dx, cz + dz);
        if (!chunk || chunk.ramps.length === 0) continue;
        for (let i = 0; i < chunk.ramps.length; i++) {
          const ramp = chunk.ramps[i];
          const rx = x - ramp.x;
          const rz = z - ramp.z;
          const along = rx * ramp.dirX + rz * ramp.dirZ;
          const across = rx * ramp.dirZ - rz * ramp.dirX;
          if (Math.abs(along) <= ramp.length * 0.5 && Math.abs(across) <= ramp.w * 0.5) {
            const t = clamp((along + ramp.length * 0.5) / ramp.length, 0, 1);
            const slope = ramp.height / ramp.length;
            return {
              y: ramp.height * t,
              surface: 'ramp',
              rampSlopeX: ramp.dirX * slope,
              rampSlopeZ: ramp.dirZ * slope,
              speedFactor: 1.08,
            };
          }
        }
      }
    }

    // 2. River & bridge check in river chunk rows (cz === 5 or cz === -7)
    if (this.isRiverChunkZ(cz)) {
      const nearestGX = Math.round(x / CHUNK_SIZE);
      const bridgeX = nearestGX * CHUNK_SIZE;
      const bridgeHalfW = this.getNSRoadHalfWidth(nearestGX);
      const z0 = cz * CHUNK_SIZE;
      const z1 = z0 + CHUNK_SIZE;

      if (
        this.hasBridgeAtGridX(nearestGX) &&
        Math.abs(x - bridgeX) <= bridgeHalfW &&
        z >= z0 + 6.0 &&
        z <= z1 - 6.0
      ) {
        const rampLen = 10.0;
        let y = BRIDGE_Y;
        let slopeZ = 0;
        if (z < z0 + 6.0 + rampLen) {
          const u = (z - (z0 + 6.0)) / rampLen;
          y = BRIDGE_Y * smoothstep01(u);
          slopeZ = (BRIDGE_Y / rampLen) * 6 * u * (1 - u);
        } else if (z > z1 - 6.0 - rampLen) {
          const u = (z1 - 6.0 - z) / rampLen;
          y = BRIDGE_Y * smoothstep01(u);
          slopeZ = -(BRIDGE_Y / rampLen) * 6 * u * (1 - u);
        }
        return {
          y,
          surface: 'bridge',
          rampSlopeX: 0,
          rampSlopeZ: slopeZ,
          speedFactor: 1.0,
        };
      }

      const riverZ = this.getRiverCenterZ(x, cz);
      if (Math.abs(z - riverZ) <= this.getRiverHalfWidth()) {
        return {
          y: WATER_Y,
          surface: 'water',
          rampSlopeX: 0,
          rampSlopeZ: 0,
          speedFactor: 0.42,
        };
      }
    }

    // 3. Central plaza, grid roads, highways, stunt parks & gas station lots
    if (this._isCentralPlazaRoad(x, z)) {
      return {
        y: 0,
        surface: 'road',
        rampSlopeX: 0,
        rampSlopeZ: 0,
        speedFactor: 1.0,
      };
    }

    const nearestGX = Math.round(x / CHUNK_SIZE);
    const distNS = Math.abs(x - nearestGX * CHUNK_SIZE);
    const onNS =
      distNS <= this.getNSRoadHalfWidth(nearestGX) &&
      (!this.isRiverChunkZ(cz) || this.hasBridgeAtGridX(nearestGX));

    const nearestGZ = Math.round(z / CHUNK_SIZE);
    const distEW = Math.abs(z - nearestGZ * CHUNK_SIZE);
    const onEW = distEW <= this.getEWRoadHalfWidth(nearestGZ);

    const curChunk = this._getOrCreateChunk(cx, cz);
    const onPavedLot =
      curChunk &&
      (curChunk.district === 'stunt_park' ||
        curChunk.district === 'gas_station' ||
        curChunk.district === 'airport') &&
      x >= curChunk.lotBounds.minX - 2.5 &&
      x <= curChunk.lotBounds.maxX + 2.5 &&
      z >= curChunk.lotBounds.minZ - 2.5 &&
      z <= curChunk.lotBounds.maxZ + 2.5;

    if (onNS || onEW || onPavedLot) {
      return {
        y: 0,
        surface: 'road',
        rampSlopeX: 0,
        rampSlopeZ: 0,
        speedFactor: 1.0,
      };
    }

    return {
      y: 0,
      surface: 'grass',
      rampSlopeX: 0,
      rampSlopeZ: 0,
      speedFactor: 0.88,
    };
  }

  _computeBuildingMaxHp(building) {
    const w = Math.max(2, Number(building?.w) || 8);
    const d = Math.max(2, Number(building?.d) || 8);
    const h = Math.max(2, Number(building?.height) || 8);
    const tiers = Math.max(1, Number(building?.tiers) || 1);
    const footprint = Math.sqrt(w * d);
    return Math.max(40, Math.round(45 + footprint * 4.5 + h * 3.5 + (tiers - 1) * 20));
  }

  _extractChunkKey(buildingOrId) {
    if (buildingOrId && typeof buildingOrId === 'object') {
      if (typeof buildingOrId.chunkKey === 'string') return buildingOrId.chunkKey;
      if (typeof buildingOrId.id === 'string') {
        const idx = buildingOrId.id.lastIndexOf(':');
        return idx > 0 ? buildingOrId.id.slice(0, idx) : null;
      }
      return null;
    }
    if (typeof buildingOrId === 'string') {
      const idx = buildingOrId.lastIndexOf(':');
      return idx > 0 ? buildingOrId.slice(0, idx) : null;
    }
    return null;
  }

  _findBuildingById(buildingId) {
    if (typeof buildingId !== 'string') return null;
    const colonIdx = buildingId.lastIndexOf(':');
    if (colonIdx <= 0) return null;
    const chunkKey = buildingId.slice(0, colonIdx);
    let chunk = this.chunks.get(chunkKey);
    if (!chunk) {
      const parts = chunkKey.split(',');
      if (parts.length !== 2) return null;
      const cx = Number(parts[0]);
      const cz = Number(parts[1]);
      if (!Number.isInteger(cx) || !Number.isInteger(cz)) return null;
      if (cx < MIN_CHUNK || cx > MAX_CHUNK || cz < MIN_CHUNK || cz > MAX_CHUNK) return null;
      chunk = this._getOrCreateChunk(cx, cz);
    }
    if (!chunk || !Array.isArray(chunk.buildings)) return null;
    return chunk.buildings.find((b) => b.id === buildingId) || null;
  }

  getBuildingState(building) {
    const target = typeof building === 'string' ? this._findBuildingById(building) : building;
    if (!target) {
      return { hp: 0, maxHp: 0, damageFrac: 0, destroyed: false };
    }
    const maxHp = this._computeBuildingMaxHp(target);
    if (!this.options?.destructibleBuildingsEnabled) {
      return { hp: maxHp, maxHp, damageFrac: 0, destroyed: false };
    }
    const saved = target.id ? this.buildingStates.get(target.id) : null;
    if (saved) {
      return {
        hp: saved.hp,
        maxHp: saved.maxHp,
        damageFrac: saved.damageFrac,
        destroyed: saved.destroyed,
      };
    }
    return { hp: maxHp, maxHp, damageFrac: 0, destroyed: false };
  }

  getChunkBuildingVersion(chunkKey) {
    return this.chunkBuildingVersions.get(chunkKey) || 0;
  }

  getBuildingCollisionBox(building) {
    const target = typeof building === 'string' ? this._findBuildingById(building) : building;
    if (!target) return null;
    const state = this.getBuildingState(target);
    return {
      minX: target.minX,
      maxX: target.maxX,
      minZ: target.minZ,
      maxZ: target.maxZ,
      height: state.destroyed ? 0 : target.height,
      destroyed: state.destroyed,
    };
  }

  damageBuilding(buildingOrId, baseDamage, impactPos = null) {
    const building =
      typeof buildingOrId === 'string' ? this._findBuildingById(buildingOrId) : buildingOrId;
    const buildingId = building?.id || (typeof buildingOrId === 'string' ? buildingOrId : null);
    const chunkKey = this._extractChunkKey(building || buildingId);

    if (!building || !buildingId) {
      return {
        damaged: false,
        destroyed: false,
        newlyDestroyed: false,
        buildingId,
        chunkKey,
        damageFrac: 0,
        hp: 0,
        maxHp: 0,
      };
    }

    const maxHp = this._computeBuildingMaxHp(building);
    if (!this.options?.destructibleBuildingsEnabled) {
      return {
        damaged: false,
        destroyed: false,
        newlyDestroyed: false,
        buildingId,
        chunkKey,
        damageFrac: 0,
        hp: maxHp,
        maxHp,
      };
    }

    const state = this.getBuildingState(building);
    if (state.destroyed || state.hp <= 0) {
      return {
        damaged: false,
        destroyed: true,
        newlyDestroyed: false,
        buildingId,
        chunkKey,
        damageFrac: 1,
        hp: 0,
        maxHp: state.maxHp,
      };
    }

    const rawDmg = readFiniteNumber(baseDamage);
    if (rawDmg === null || rawDmg <= 0) {
      return {
        damaged: false,
        destroyed: false,
        newlyDestroyed: false,
        buildingId,
        chunkKey,
        damageFrac: state.damageFrac,
        hp: state.hp,
        maxHp: state.maxHp,
      };
    }

    const level = clamp(
      this.options.buildingDestructionLevel ?? BUILDING_DESTRUCTION_BOUNDS.default,
      BUILDING_DESTRUCTION_BOUNDS.min,
      BUILDING_DESTRUCTION_BOUNDS.max
    );
    const nextHp = Math.max(0, state.hp - rawDmg * level);
    const destroyed = nextHp <= 0;
    const damageFrac = clamp(1 - nextHp / state.maxHp, 0, 1);

    const prevSaved = this.buildingStates.get(buildingId);
    this.buildingStates.set(buildingId, {
      hp: nextHp,
      maxHp: state.maxHp,
      damageFrac,
      destroyed,
      lastDamageTime: this.time,
      lastImpactPos: impactPos
        ? { x: Number(impactPos.x) || 0, y: Number(impactPos.y) || 0, z: Number(impactPos.z) || 0 }
        : prevSaved?.lastImpactPos || null,
    });

    this.buildingVersion++;
    if (chunkKey) {
      this.chunkBuildingVersions.set(chunkKey, (this.chunkBuildingVersions.get(chunkKey) || 0) + 1);
      this.dirtyBuildingChunkKeys.add(chunkKey);
    }

    return {
      damaged: true,
      destroyed,
      newlyDestroyed: destroyed,
      buildingId,
      chunkKey,
      damageFrac,
      hp: nextHp,
      maxHp: state.maxHp,
      building,
    };
  }

  damageBuildingsInRadius(x, y, z, radius, power, opts = {}) {
    if (!this.options?.destructibleBuildingsEnabled) return [];
    const r = Math.max(0, readFiniteNumber(radius) ?? 0);
    const basePower = readFiniteNumber(power);
    if (r <= 0 || basePower === null || basePower <= 0) return [];

    const ex = Number(x) || 0;
    const ey = Number.isFinite(Number(y)) ? Number(y) : 0;
    const ez = Number(z) || 0;
    const chunkRadius = clamp(Math.ceil((r + 30) / CHUNK_SIZE), 1, 8);
    const nearby = this._getNearbyChunks(ex, ez, chunkRadius);
    const rSq = r * r;
    const results = [];

    for (let c = 0; c < nearby.length; c++) {
      const buildings = nearby[c].buildings;
      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        const qx = clamp(ex, b.minX, b.maxX);
        const qz = clamp(ez, b.minZ, b.maxZ);
        const dx = ex - qx;
        const dz = ez - qz;
        const qy = opts?.ignoreHeight ? ey : clamp(ey, 0, b.height);
        const dy = opts?.ignoreHeight ? 0 : ey - qy;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq > rSq) continue;

        const dist = Math.sqrt(distSq);
        const falloff = opts?.uniformDamage ? 1.0 : Math.max(0.25, 1 - (dist / (r + 1e-6)) * 0.75);
        const res = this.damageBuilding(b, basePower * falloff, { x: qx, y: qy, z: qz });
        if (res.damaged) {
          results.push(res);
        }
      }
    }
    return results;
  }

  resolveBuildingCollision(entity) {
    const r = Math.max(0.4, entity.radius || 1.8);
    const ey = entity.y || 0;
    const nearby = this._getNearbyChunks(entity.x, entity.z, 1);

    let hit = false;
    let maxImpactSpeed = 0;
    let outNX = 0;
    let outNZ = 0;
    let hitBuilding = null;

    for (let c = 0; c < nearby.length; c++) {
      const buildings = nearby[c].buildings;
      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        // Entities flying higher than the building roof sail cleanly over!
        if (ey > b.height) continue;
        if (this.options?.destructibleBuildingsEnabled && this.getBuildingState(b).destroyed) {
          continue;
        }

        const qx = clamp(entity.x, b.minX, b.maxX);
        const qz = clamp(entity.z, b.minZ, b.maxZ);
        const dx = entity.x - qx;
        const dz = entity.z - qz;
        const distSq = dx * dx + dz * dz;

        if (distSq >= r * r) continue;

        let nx = 0;
        let nz = 0;
        let overlap = 0;

        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
          overlap = r - dist;
        } else {
          // Center inside AABB: push out along shallowest axis
          const dLeft = entity.x - b.minX;
          const dRight = b.maxX - entity.x;
          const dSouth = entity.z - b.minZ;
          const dNorth = b.maxZ - entity.z;
          const minD = Math.min(dLeft, dRight, dSouth, dNorth);
          if (minD === dLeft) {
            nx = -1;
            overlap = dLeft + r;
          } else if (minD === dRight) {
            nx = 1;
            overlap = dRight + r;
          } else if (minD === dSouth) {
            nz = -1;
            overlap = dSouth + r;
          } else {
            nz = 1;
            overlap = dNorth + r;
          }
        }

        entity.x += nx * (overlap + 0.01);
        entity.z += nz * (overlap + 0.01);

        const vx = entity.vx || 0;
        const vz = entity.vz || 0;
        const vn = vx * nx + vz * nz;
        const impact = vn < 0 ? -vn : 0;

        if (vn < 0) {
          const restitution = 0.32;
          entity.vx = (vx - (1 + restitution) * vn * nx) * 0.94;
          entity.vz = (vz - (1 + restitution) * vn * nz) * 0.94;
        }

        if (!hit || impact >= maxImpactSpeed) {
          hit = true;
          maxImpactSpeed = impact;
          outNX = nx;
          outNZ = nz;
          hitBuilding = b;
        }
      }
    }

    // Soft world-border guardrail inside [-HALF_WORLD + 8, HALF_WORLD - 8]
    const limit = HALF_WORLD - 8;
    if (Math.abs(entity.x) > limit) {
      const nx = entity.x > 0 ? -1 : 1;
      const vn = (entity.vx || 0) * nx;
      const impact = vn < 0 ? -vn : 0;
      entity.x = clamp(entity.x, -limit, limit);
      if (vn < 0) entity.vx = -(entity.vx || 0) * 0.4;
      if (!hit) {
        hit = true;
        maxImpactSpeed = impact;
        outNX = nx;
        outNZ = 0;
      }
    }
    if (Math.abs(entity.z) > limit) {
      const nz = entity.z > 0 ? -1 : 1;
      const vn = (entity.vz || 0) * nz;
      const impact = vn < 0 ? -vn : 0;
      entity.z = clamp(entity.z, -limit, limit);
      if (vn < 0) entity.vz = -(entity.vz || 0) * 0.4;
      if (!hit) {
        hit = true;
        maxImpactSpeed = impact;
        outNX = 0;
        outNZ = nz;
      }
    }

    return {
      hit,
      impactSpeed: maxImpactSpeed,
      normalX: outNX,
      normalZ: outNZ,
      building: hitBuilding,
    };
  }

  collideProps(entity, onSmash) {
    const r = Math.max(0.5, entity.radius || 1.8);
    const ey = entity.y || 0;
    const nearby = this._getNearbyChunks(entity.x, entity.z, 1);
    const smashed = [];

    for (let c = 0; c < nearby.length; c++) {
      const chunk = nearby[c];
      const props = chunk.props;
      for (let i = 0; i < props.length; i++) {
        const prop = props[i];
        if (prop.smashed) continue;
        if (ey > (prop.y || 0) + prop.height + 0.6) continue;

        const dx = entity.x - prop.x;
        const dz = entity.z - prop.z;
        const reach = r + prop.radius;
        if (dx * dx + dz * dz > reach * reach) continue;

        this._smashSingleProp(chunk, prop, smashed, onSmash);
      }
    }

    return smashed;
  }

  _recordSmashedPropId(id) {
    if (!id || !this.smashedPropIds) return;
    this.smashedPropIds.add(id);
    if (this.smashedPropIds.size > MAX_SMASHED_HISTORY) {
      const oldest = this.smashedPropIds.values().next().value;
      if (oldest !== undefined) this.smashedPropIds.delete(oldest);
    }
  }

  _smashSingleProp(chunk, prop, smashedList, onSmash) {
    if (prop.smashed) return;
    prop.smashed = true;
    prop.smashTime = this.time;
    this._recordSmashedPropId(prop.id);
    smashedList.push(prop);

    if (prop.type === 'hydrant') {
      this.geysers.push({
        type: 'water',
        x: prop.x,
        y: prop.y || 0,
        z: prop.z,
        ttl: 5.5,
      });
    } else if (prop.type === 'gas_pump') {
      this.geysers.push({
        type: 'fire',
        x: prop.x,
        y: prop.y || 0,
        z: prop.z,
        ttl: 7.0,
      });
      // Chain-reaction across sibling gas_pumps & crates in the same gas station!
      if (prop.stationId) {
        if (this.damagedStationIds) this.damagedStationIds.add(prop.stationId);
        for (const gs of chunk.gasStations) {
          if (gs.id === prop.stationId) gs.damaged = true;
        }
        for (const other of chunk.props) {
          if (
            !other.smashed &&
            (other.stationId === prop.stationId ||
              Math.hypot(other.x - prop.x, other.z - prop.z) <= 6.5)
          ) {
            other.smashed = true;
            other.smashTime = this.time;
            this._recordSmashedPropId(other.id);
            smashedList.push(other);
            if (typeof onSmash === 'function') onSmash(other);
          }
        }
      }
    }

    if (typeof onSmash === 'function') {
      onSmash(prop);
    }
  }

  _collectBoxesByType(entity, targetType) {
    const r = (entity.radius || 1.8) + 1.8;
    const rSq = r * r;
    const ey = entity.y || 0;
    const nearby = this._getNearbyChunks(entity.x, entity.z, 1);
    let collectedCount = 0;

    for (let c = 0; c < nearby.length; c++) {
      const boxes = nearby[c].itemBoxes;
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (box.collected) continue;
        const bType = box.boxType || 'normal';
        if (bType !== targetType) continue;
        const dx = entity.x - box.x;
        const dz = entity.z - box.z;
        if (dx * dx + dz * dz > rSq) continue;
        if (Math.abs(ey - (box.y || 0)) > 4.2) continue;

        box.collected = true;
        box.respawnTimer = ITEM_BOX_RESPAWN_SEC;
        this.collectedBoxes.add(box);
        collectedCount++;
      }
    }

    return collectedCount;
  }

  collectItemBoxes(entity) {
    return this._collectBoxesByType(entity, 'normal');
  }

  collectSugarBoxes(entity) {
    return this._collectBoxesByType(entity, 'sugar');
  }

  findSpawnPoint(index = 0) {
    // 16 clean starting-grid slots (4 columns x 4 rows) on the wide central plaza boulevard facing North (angle = 0)
    const idx = ((Math.floor(index) % 16) + 16) % 16;
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const laneOffsets = [-9.9, -3.3, 3.3, 9.9];
    const x = laneOffsets[col];
    const z = -4.0 - row * 7.8;
    return { x, z, angle: 0 };
  }

  findRoadSpawnNear(x, z, minDist = 55, maxDist = 95) {
    const safeMin = Math.max(20, minDist);
    const safeMax = Math.max(safeMin + 10, maxDist);
    const seedVal = hashChunkSeed(
      this.seed,
      Math.round(x * 0.5),
      Math.round(z * 0.5),
      Math.floor(this.time * 10)
    );
    const rng = mulberry32(seedVal);

    for (let attempt = 0; attempt < 24; attempt++) {
      const theta = rng() * Math.PI * 2;
      const dist = safeMin + rng() * (safeMax - safeMin);
      let cx = clamp(x + Math.cos(theta) * dist, -HALF_WORLD + 90, HALF_WORLD - 90);
      let cz = clamp(z + Math.sin(theta) * dist, -HALF_WORLD + 90, HALF_WORLD - 90);

      // Snap onto nearest valid NS or EW road
      const snapNS = attempt % 2 === 0;
      let sx = cx;
      let sz = cz;
      let angle = 0;

      if (snapNS) {
        let gx = Math.round(cx / CHUNK_SIZE);
        const chunkZ = this._worldToChunkCoord(cz);
        if (this.isRiverChunkZ(chunkZ) && !this.hasBridgeAtGridX(gx)) {
          gx += 1; // shift to adjacent bridge-bearing avenue!
        }
        sx = clamp(gx * CHUNK_SIZE + (rng() < 0.5 ? -3.2 : 3.2), -HALF_WORLD + 60, HALF_WORLD - 60);
        sz = cz;
        angle = z >= sz ? 0 : Math.PI;
      } else {
        let gz = Math.round(cz / CHUNK_SIZE);
        sx = cx;
        sz = clamp(gz * CHUNK_SIZE + (rng() < 0.5 ? -3.2 : 3.2), -HALF_WORLD + 60, HALF_WORLD - 60);
        angle = x >= sx ? Math.PI * 0.5 : -Math.PI * 0.5;
      }

      const actualDist = Math.hypot(sx - x, sz - z);
      if (actualDist < safeMin * 0.72) continue;

      const gh = this.getGroundHeight(sx, sz);
      if (gh.surface === 'water') continue;

      const probe = { x: sx, y: gh.y, z: sz, vx: 0, vz: 0, radius: 2.6 };
      const col = this.resolveBuildingCollision(probe);
      if (!col.hit) {
        return { x: sx, z: sz, angle };
      }
    }

    // Guaranteed fallback on nearest highway axis
    const fallbackZ = clamp(z + (z > 0 ? -safeMin : safeMin), -HALF_WORLD + 80, HALF_WORLD - 80);
    return {
      x: 0,
      z: fallbackZ,
      angle: z >= fallbackZ ? 0 : Math.PI,
    };
  }

  getRoadGridInfo(x, z) {
    const nearestGX = Math.round(x / CHUNK_SIZE);
    const nearestGZ = Math.round(z / CHUNK_SIZE);
    const nearestNSX = nearestGX * CHUNK_SIZE;
    const nearestEWZ = nearestGZ * CHUNK_SIZE;
    const distToNS = Math.abs(x - nearestNSX);
    const distToEW = Math.abs(z - nearestEWZ);
    const nsHalf = this.getNSRoadHalfWidth(nearestGX);
    const ewHalf = this.getEWRoadHalfWidth(nearestGZ);
    const chunkX = this._worldToChunkCoord(x);
    const chunkZ = this._worldToChunkCoord(z);

    const nsValidHere = !this.isRiverChunkZ(chunkZ) || this.hasBridgeAtGridX(nearestGX);
    const onNSRoad = nsValidHere && distToNS <= nsHalf;
    const onEWRoad = distToEW <= ewHalf;

    const northChunkRiver = this.isRiverChunkZ(nearestGZ);
    const southChunkRiver = this.isRiverChunkZ(nearestGZ - 1);
    const bridgeHere = this.hasBridgeAtGridX(nearestGX);

    return {
      nearestNSX,
      nearestEWZ,
      distToNS,
      distToEW,
      onNSRoad,
      onEWRoad,
      isIntersection: onNSRoad && onEWRoad,
      isHighwayNS: this.isHighwayGrid(nearestGX),
      isHighwayEW: this.isHighwayGrid(nearestGZ),
      nsRoadWidth: nsHalf * 2,
      ewRoadWidth: ewHalf * 2,
      canGoNorth: (!northChunkRiver || bridgeHere) && nearestGZ < MAX_CHUNK,
      canGoSouth: (!southChunkRiver || bridgeHere) && nearestGZ > MIN_CHUNK,
      canGoEast: nearestGX < MAX_CHUNK,
      canGoWest: nearestGX > MIN_CHUNK,
      chunkX,
      chunkZ,
    };
  }
}
