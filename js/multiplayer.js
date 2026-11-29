// ISO/IEC 18004 Standards-Compliant QR Code SVG Generator + Real-Time WebSocket Party Client
import {
  VALID_COP_VEHICLE_IDS,
  VALID_RACER_VEHICLE_IDS,
  ROOM_ABILITY_IDS,
  ABILITY_TUNING_IDS,
  createDefaultRoomSettings,
  sanitizeRoomSettingsPayload,
  clampAbilityEventFields,
  clampPvpBumpPayload,
  isAbilityEnabledForEvent,
} from './config.js';

const VALID_CLOUD_COP_IDS = new Set(VALID_COP_VEHICLE_IDS);
const VALID_CLOUD_RACER_IDS = new Set(VALID_RACER_VEHICLE_IDS);
const SPATIAL_ORIGIN_BOUNDED_ABILITIES = new Set([
  'cop_missile',
  'homing_rocket',
  'rpg_rocket',
  'bomb_toss',
  'banana_bunch',
  'lightning_zap',
  'super_horn',
]);

function getSpawnGridPos(spawnIndex = 0) {
  const idx = ((Math.floor(Number(spawnIndex) || 0) % 16) + 16) % 16;
  const laneOffsets = [-9.9, -3.3, 3.3, 9.9];
  return {
    x: laneOffsets[idx % 4],
    z: -4.0 - Math.floor(idx / 4) * 7.8,
  };
}

// ============================================================================
// 1. Genuine ISO/IEC 18004 QR Code Generator (Byte Mode 0100, Level L, V1..V6)
// ============================================================================

// Version 1..6 specs for Error Correction Level L (ISO/IEC 18004 Table 7 & Table 9)
const QR_LEVEL_L_SPECS = [
  null,
  { version: 1, size: 21, numBlocks: 1, dataPerBlock: 19, ecPerBlock: 7,  align: [] },
  { version: 2, size: 25, numBlocks: 1, dataPerBlock: 34, ecPerBlock: 10, align: [6, 18] },
  { version: 3, size: 29, numBlocks: 1, dataPerBlock: 55, ecPerBlock: 15, align: [6, 22] },
  { version: 4, size: 33, numBlocks: 1, dataPerBlock: 80, ecPerBlock: 20, align: [6, 26] },
  { version: 5, size: 37, numBlocks: 1, dataPerBlock: 108, ecPerBlock: 26, align: [6, 30] },
  { version: 6, size: 41, numBlocks: 2, dataPerBlock: 68, ecPerBlock: 18, align: [6, 34] },
];

// GF(256) log/antilog tables with primitive polynomial 0x11D (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let v = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = v;
    GF_LOG[v] = i;
    v <<= 1;
    if (v & 0x100) v ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGenerator(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function computeRsCodewords(dataBytes, ecLen) {
  const gen = buildRsGenerator(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < dataBytes.length; i++) {
    const factor = dataBytes[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function computeFormatBits(ecLevelBits, maskPattern) {
  const data5 = ((ecLevelBits & 0x3) << 3) | (maskPattern & 0x7);
  let rem = data5 << 10;
  for (let bit = 14; bit >= 10; bit--) {
    if ((rem >> bit) & 1) {
      rem ^= 0x537 << (bit - 10);
    }
  }
  return ((data5 << 10) | rem) ^ 0x5412;
}

function testMaskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function scoreQrPenalty(grid, size) {
  let penalty = 0;
  let darkCount = 0;

  // Rule 1: 5+ consecutive same-color modules in rows & columns
  for (let r = 0; r < size; r++) {
    let runColor = grid[r * size];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const v = grid[r * size + c];
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c++) {
    let runColor = grid[c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      const v = grid[r * size + c];
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of identical color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r * size + c];
      if (
        v === grid[r * size + c + 1] &&
        v === grid[(r + 1) * size + c] &&
        v === grid[(r + 1) * size + c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: 1:1:3:1:1 finder-like ratio patterns with 4 light modules on either side
  const patA = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const patB = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      let matchA = true;
      let matchB = true;
      for (let k = 0; k < 11; k++) {
        const val = grid[r * size + c + k];
        if (val !== patA[k]) matchA = false;
        if (val !== patB[k]) matchB = false;
      }
      if (matchA || matchB) penalty += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r <= size - 11; r++) {
      let matchA = true;
      let matchB = true;
      for (let k = 0; k < 11; k++) {
        const val = grid[(r + k) * size + c];
        if (val !== patA[k]) matchA = false;
        if (val !== patB[k]) matchB = false;
      }
      if (matchA || matchB) penalty += 40;
    }
  }

  // Rule 4: Dark/light module balance
  for (let i = 0; i < size * size; i++) {
    if (grid[i]) darkCount++;
  }
  const percent = (darkCount * 100) / (size * size);
  const fiveSteps = Math.floor(Math.abs(percent - 50) / 5);
  penalty += fiveSteps * 10;

  return penalty;
}

function writeFormatInfo(modules, reserved, size, maskPattern) {
  // Error Correction Level L = 0b01 in ISO/IEC 18004
  const bits = computeFormatBits(0b01, maskPattern);
  const setMod = (r, c, dark) => {
    modules[r * size + c] = dark ? 1 : 0;
    if (reserved) reserved[r * size + c] = 1;
  };

  // Copy 1 around Top-Left finder
  const tlCoords = [
    [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
    [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  ];
  for (let i = 0; i < 15; i++) {
    setMod(tlCoords[i][0], tlCoords[i][1], ((bits >> i) & 1) === 1);
  }

  // Copy 2 split across Top-Right and Bottom-Left finders
  for (let i = 0; i < 8; i++) {
    setMod(8, size - 1 - i, ((bits >> i) & 1) === 1);
  }
  for (let i = 8; i < 15; i++) {
    setMod(size - 15 + i, 8, ((bits >> i) & 1) === 1);
  }
  // Fixed dark module
  setMod(size - 8, 8, true);
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let spec = null;
  for (let v = 1; v <= 6; v++) {
    const candidate = QR_LEVEL_L_SPECS[v];
    const totalDataBytes = candidate.numBlocks * candidate.dataPerBlock;
    // Byte mode overhead on V1..V9: 4 bits mode + 8 bits count = 12 bits -> max (totalDataBytes - 2) bytes
    if (bytes.length <= totalDataBytes - 2) {
      spec = candidate;
      break;
    }
  }
  if (!spec) {
    throw new Error(`QR text length (${bytes.length} bytes) exceeds Version 6 capacity (134 bytes)`);
  }

  const totalDataBytes = spec.numBlocks * spec.dataPerBlock;
  const bitBuf = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bitBuf.push((val >> i) & 1);
    }
  };

  // Byte mode (0100) + 8-bit byte count + payload bytes
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  // Terminator (up to 4 zero bits) + pad to byte boundary + 0xEC/0x11 pad bytes
  const capacityBits = totalDataBytes * 8;
  const termBits = Math.min(4, capacityBits - bitBuf.length);
  pushBits(0, termBits);
  while (bitBuf.length % 8 !== 0) bitBuf.push(0);

  const dataCodewords = new Uint8Array(totalDataBytes);
  for (let i = 0; i < bitBuf.length / 8; i++) {
    let b = 0;
    for (let bit = 0; bit < 8; bit++) b = (b << 1) | bitBuf[i * 8 + bit];
    dataCodewords[i] = b;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bitBuf.length / 8, p = 0; i < totalDataBytes; i++, p++) {
    dataCodewords[i] = padBytes[p & 1];
  }

  // Split into blocks, compute Reed-Solomon EC per block, and interleave
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let b = 0; b < spec.numBlocks; b++) {
    const blockData = dataCodewords.subarray(offset, offset + spec.dataPerBlock);
    offset += spec.dataPerBlock;
    dataBlocks.push(blockData);
    ecBlocks.push(computeRsCodewords(blockData, spec.ecPerBlock));
  }

  const finalCodewords = [];
  for (let i = 0; i < spec.dataPerBlock; i++) {
    for (let b = 0; b < spec.numBlocks; b++) {
      finalCodewords.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.numBlocks; b++) {
      finalCodewords.push(ecBlocks[b][i]);
    }
  }

  // Build base matrix with function patterns
  const size = spec.size;
  const baseModules = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);

  const setFunctionModule = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    baseModules[r * size + c] = dark ? 1 : 0;
    reserved[r * size + c] = 1;
  };

  // 3 Finder patterns (7x7) + 1-module white separators
  const placeFinder = (topR, leftC) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const ring =
          inside &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunctionModule(topR + dr, leftC + dc, ring);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment patterns (5x5) skipping corners occupied by finders
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 9) || (ar >= size - 9 && ac <= 8)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunctionModule(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Timing patterns along row 6 and column 6
  for (let i = 8; i < size - 8; i++) {
    if (!reserved[6 * size + i]) setFunctionModule(6, i, i % 2 === 0);
    if (!reserved[i * size + 6]) setFunctionModule(i, 6, i % 2 === 0);
  }

  // Reserve format info cells before placing data bits
  writeFormatInfo(baseModules, reserved, size, 0);

  // Zig-zag upward/downward 2-column data codeword placement
  const streamBits = [];
  for (let i = 0; i < finalCodewords.length; i++) {
    const cw = finalCodewords[i];
    for (let bit = 7; bit >= 0; bit--) streamBits.push((cw >> bit) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5; // Skip vertical timing column
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (!reserved[r * size + c]) {
          baseModules[r * size + c] = bitIdx < streamBits.length ? streamBits[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 ISO masks & pick lowest penalty score
  let bestGrid = null;
  let bestMask = 0;
  let bestScore = Infinity;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.slice();
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const idx = r * size + c;
        if (!reserved[idx] && testMaskBit(mask, r, c)) {
          candidate[idx] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, null, size, mask);
    const score = scoreQrPenalty(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  return {
    version: spec.version,
    size,
    mask: bestMask,
    modules: bestGrid,
    codewords: finalCodewords,
    ecPerBlock: spec.ecPerBlock,
  };
}

export function renderQrCodeSvg(text, options = {}) {
  const { version, size, mask, modules } = generateQrMatrix(text);
  const margin = Number.isFinite(options.margin) ? options.margin : 4;
  const darkColor = options.darkColor || '#0f172a';
  const lightColor = options.lightColor || '#ffffff';
  const totalSize = size + margin * 2;

  // Merge horizontal runs per row into compact crisp SVG path commands
  let pathD = '';
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (modules[r * size + c]) {
        let run = 1;
        while (c + run < size && modules[r * size + c + run]) run++;
        const x = c + margin;
        const y = r + margin;
        pathD += `M${x} ${y}h${run}v1h-${run}z`;
        c += run;
      } else {
        c++;
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" ` +
    `shape-rendering="crispEdges" data-qr-version="${version}" data-qr-size="${size}" data-qr-mask="${mask}">` +
    `<rect width="${totalSize}" height="${totalSize}" fill="${lightColor}"/>` +
    `<path d="${pathD}" fill="${darkColor}"/>` +
    `</svg>`
  );
}

// ============================================================================
// 2. Zero-Dependency MQTT 3.1.1 over WSS Client (Works Anywhere: 5G + Wi-Fi!)
// ============================================================================

const CLOUD_MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081',
];

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SAFE_AVATAR_RE = /^data:image\/(?:png|webp|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/;
const VALID_CLOUD_SOUND_SLOTS = new Set(['boost', 'crash', 'item', 'horn', 'busted', 'nuke']);
const SAFE_AUDIO_DATA_URL_RE = /^data:audio\/(?:wav|mpeg|mp3|ogg|webm|mp4);base64,[A-Za-z0-9+/=]+$/;
const MAX_SOUND_DATA_URL_LEN = 190000;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeMqttVarLen(len) {
  const bytes = [];
  let x = len >>> 0;
  do {
    let encoded = x & 0x7f;
    x >>>= 7;
    if (x > 0) encoded |= 0x80;
    bytes.push(encoded);
  } while (x > 0);
  return bytes;
}

function decodeMqttVarLen(buf, startIdx) {
  let multiplier = 1;
  let value = 0;
  let idx = startIdx;
  while (idx < buf.length) {
    const byte = buf[idx++];
    value += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) {
      return { value, bytesRead: idx - startIdx };
    }
    multiplier *= 128;
    if (multiplier > 128 * 128 * 128) return null;
  }
  return null; // Incomplete header in stream buffer
}

function concatUint8(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

const POISON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const TOP_SETTINGS_BOOL_KEYS = new Set([
  'aiCopsEnabled',
  'civilianOnlyAi',
  'destructibleBuildingsEnabled',
  'nukeKillDoubleOdds',
  'instantCopMissileReload',
  'allowOpenSpectatorVoice',
  'allowCarStereo',
]);
const TOP_SETTINGS_COPY_KEYS = new Set([
  'biome',
  'buildingDestructionLevel',
  'copIntensity',
  'startStars',
  'trafficDensity',
  'itemBoxDensity',
  'sugarBoxRate',
  'gravityMult',
  'worldSeed',
  'voiceMode',
  'voiceProximityMeters',
]);
const LOBBY_RULES_BOOL_KEYS = new Set([
  'lockStats',
  'allowCarChoice',
  'allowModeChoice',
  'allowCustomPhotos',
  'allowPlayerCops',
  'shareHostSounds',
]);
const ACTIVE_BUFF_KEYS = ['star', 'mega', 'boost', 'sugar', 'shrunk', 'shockwave'];
const CLOUD_PEER_ALLOWED_TYPES = new Set([
  'player_state',
  'ability_event',
  'pvp_bump',
  'building_damage',
  'horn_event',
  'rtc_signal',
  'voice_state',
]);
const VALID_RTC_SIGNAL_TYPES = new Set(['offer', 'answer', 'ice', 'ice_batch', 'track_map']);
const VALID_SDP_TYPES = new Set(['offer', 'answer', 'pranswer', 'rollback']);
const VALID_TRACK_MAP_KEYS = [
  'micStreamId',
  'stereoStreamId',
  'micTrackId',
  'stereoTrackId',
  'micMid',
  'stereoMid',
];
const MAX_RTC_SIGNAL_BYTES = 32768;

function isPlainObject(val) {
  if (val === null || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function finiteOr(val, fallback = 0) {
  if (val === null || val === undefined || typeof val === 'boolean' || (typeof val === 'string' && val.trim() === '')) {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function clampNum(val, min, max, fallback) {
  if (val === null || val === undefined || typeof val === 'boolean' || (typeof val === 'string' && val.trim() === '')) {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function parseStrictBool(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') {
    if (val === 1) return true;
    if (val === 0) return false;
    return undefined;
  }
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
    if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
  }
  return undefined;
}

function stripPoisonShallow(raw, maxKeys = 48) {
  if (!isPlainObject(raw)) return {};
  const out = {};
  let count = 0;
  for (const key of Object.keys(raw)) {
    if (POISON_KEYS.has(key)) continue;
    if (count >= maxKeys) break;
    out[key] = raw[key];
    count++;
  }
  return out;
}

function normalizeVehicleBucketPatch(rawBucket) {
  if (!isPlainObject(rawBucket)) return undefined;
  const out = {};
  if (Object.hasOwn(rawBucket, 'team') && isPlainObject(rawBucket.team)) {
    out.team = stripPoisonShallow(rawBucket.team, 16);
  }
  if (Object.hasOwn(rawBucket, 'perVehicle')) {
    if (rawBucket.perVehicle === null) {
      out.perVehicle = null;
    } else if (isPlainObject(rawBucket.perVehicle)) {
      const perOut = {};
      for (const vid of Object.keys(rawBucket.perVehicle)) {
        if (POISON_KEYS.has(vid)) continue;
        const entry = rawBucket.perVehicle[vid];
        if (isPlainObject(entry)) {
          perOut[vid] = stripPoisonShallow(entry, 16);
        }
      }
      out.perVehicle = perOut;
    }
  }
  return out;
}

function normalizeRoomSettingsPatch(raw) {
  if (!isPlainObject(raw)) return {};
  const out = {};

  for (const key of Object.keys(raw)) {
    if (POISON_KEYS.has(key)) continue;
    if (TOP_SETTINGS_BOOL_KEYS.has(key)) {
      const b = parseStrictBool(raw[key]);
      if (b !== undefined) out[key] = b;
    } else if (TOP_SETTINGS_COPY_KEYS.has(key)) {
      out[key] = raw[key];
    }
  }

  if (Object.hasOwn(raw, 'enabledItems') && isPlainObject(raw.enabledItems)) {
    const cleanItems = {};
    for (const id of ROOM_ABILITY_IDS) {
      if (!Object.hasOwn(raw.enabledItems, id)) continue;
      const b = parseStrictBool(raw.enabledItems[id]);
      if (b !== undefined) cleanItems[id] = b;
    }
    out.enabledItems = cleanItems;
  }

  if (Object.hasOwn(raw, 'itemWeights') && isPlainObject(raw.itemWeights)) {
    const cleanWeights = {};
    for (const id of ROOM_ABILITY_IDS) {
      if (Object.hasOwn(raw.itemWeights, id)) {
        cleanWeights[id] = raw.itemWeights[id];
      }
    }
    out.itemWeights = cleanWeights;
  }

  if (Object.hasOwn(raw, 'lobbyRules') && isPlainObject(raw.lobbyRules)) {
    const cleanRules = {};
    for (const rk of Object.keys(raw.lobbyRules)) {
      if (POISON_KEYS.has(rk)) continue;
      if (LOBBY_RULES_BOOL_KEYS.has(rk)) {
        const b = parseStrictBool(raw.lobbyRules[rk]);
        if (b !== undefined) cleanRules[rk] = b;
      } else {
        cleanRules[rk] = raw.lobbyRules[rk];
      }
    }
    out.lobbyRules = cleanRules;
  }

  if (Object.hasOwn(raw, 'vehicleTuning') && isPlainObject(raw.vehicleTuning)) {
    const vtOut = {};
    if (Object.hasOwn(raw.vehicleTuning, 'racers')) {
      const racers = normalizeVehicleBucketPatch(raw.vehicleTuning.racers);
      if (racers !== undefined) vtOut.racers = racers;
    }
    if (Object.hasOwn(raw.vehicleTuning, 'cops')) {
      const cops = normalizeVehicleBucketPatch(raw.vehicleTuning.cops);
      if (cops !== undefined) vtOut.cops = cops;
    }
    out.vehicleTuning = vtOut;
  }

  if (Object.hasOwn(raw, 'abilityTuning') && isPlainObject(raw.abilityTuning)) {
    const atOut = {};
    for (const abId of ABILITY_TUNING_IDS) {
      if (!Object.hasOwn(raw.abilityTuning, abId)) continue;
      const entry = raw.abilityTuning[abId];
      if (entry === null) {
        atOut[abId] = null;
      } else if (isPlainObject(entry)) {
        const cleanAb = {};
        for (const fk of Object.keys(entry)) {
          if (POISON_KEYS.has(fk)) continue;
          if (abId === 'cop_missile' && fk === 'unlimitedActive') {
            const b = parseStrictBool(entry[fk]);
            if (b !== undefined) cleanAb.unlimitedActive = b;
          } else {
            cleanAb[fk] = entry[fk];
          }
        }
        atOut[abId] = cleanAb;
      }
    }
    out.abilityTuning = atOut;
  }

  return out;
}

function sanitizeCloudRoomSettings(current = {}, patch = {}) {
  return sanitizeRoomSettingsPayload(
    normalizeRoomSettingsPatch(current),
    normalizeRoomSettingsPatch(patch)
  );
}

function sanitizeActiveBuffs(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};
  for (const key of ACTIVE_BUFF_KEYS) {
    out[key] = parseStrictBool(raw[key]) === true;
  }
  return out;
}

function sanitizeEventValue(val, depth = 0) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') return val.slice(0, 256);
  if (depth >= 2) return null;
  if (Array.isArray(val)) {
    const arr = [];
    for (let i = 0; i < val.length && i < 32; i++) {
      arr.push(sanitizeEventValue(val[i], depth + 1));
    }
    return arr;
  }
  if (isPlainObject(val)) {
    const obj = {};
    let count = 0;
    for (const k of Object.keys(val)) {
      if (POISON_KEYS.has(k)) continue;
      if (count >= 32) break;
      const sanitized = sanitizeEventValue(val[k], depth + 1);
      if (sanitized !== undefined) {
        obj[k] = sanitized;
        count++;
      }
    }
    return obj;
  }
  return undefined;
}

function sanitizeAbilityEventPayload(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};
  let count = 0;
  for (const k of Object.keys(raw)) {
    if (POISON_KEYS.has(k)) continue;
    if (count >= 48) break;
    const sanitized = sanitizeEventValue(raw[k], 0);
    if (sanitized !== undefined) {
      out[k] = sanitized;
      count++;
    }
  }
  const clamped = clampAbilityEventFields(out);
  if (!clamped) return null;
  try {
    if (textEncoder.encode(JSON.stringify(clamped)).length > 16384) return null;
  } catch {
    return null;
  }
  return clamped;
}

function sanitizeTrackMap(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};
  let count = 0;
  for (const key of VALID_TRACK_MAP_KEYS) {
    if (POISON_KEYS.has(key) || !Object.hasOwn(raw, key)) continue;
    const val = raw[key];
    if (typeof val === 'string') {
      const trimmed = val.trim().slice(0, 128);
      if (trimmed.length > 0) {
        out[key] = trimmed;
        count++;
      }
    }
  }
  return count > 0 ? out : null;
}

function sanitizeSdpPayload(raw, signalType = null) {
  if (!isPlainObject(raw)) return null;
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!VALID_SDP_TYPES.has(type)) return null;
  if (signalType === 'offer' && type !== 'offer') return null;
  if (signalType === 'answer' && type !== 'answer' && type !== 'pranswer') return null;
  if (typeof raw.sdp !== 'string' || raw.sdp.length === 0 || raw.sdp.length > 24576) return null;
  return { type, sdp: raw.sdp };
}

function sanitizeIceCandidateInit(raw) {
  if (raw === null) return null;
  if (!isPlainObject(raw) || typeof raw.candidate !== 'string') return undefined;
  if (raw.candidate.length > 2048) return undefined;
  const out = { candidate: raw.candidate };
  if (typeof raw.sdpMid === 'string') {
    out.sdpMid = raw.sdpMid.slice(0, 64);
  } else if (raw.sdpMid === null) {
    out.sdpMid = null;
  }
  if (raw.sdpMLineIndex !== undefined && raw.sdpMLineIndex !== null) {
    const idx = finiteOr(raw.sdpMLineIndex, null);
    if (idx === null || !Number.isInteger(idx) || idx < 0 || idx > 64) {
      return undefined;
    }
    out.sdpMLineIndex = idx;
  } else if (raw.sdpMLineIndex === null) {
    out.sdpMLineIndex = null;
  }
  if (typeof raw.usernameFragment === 'string') {
    out.usernameFragment = raw.usernameFragment.slice(0, 128);
  } else if (raw.usernameFragment === null) {
    out.usernameFragment = null;
  }
  return out;
}

function sanitizeRtcSignalPayload(raw) {
  if (!isPlainObject(raw)) return null;
  const signalType = typeof raw.signalType === 'string' ? raw.signalType : '';
  if (!VALID_RTC_SIGNAL_TYPES.has(signalType)) return null;
  const out = { signalType };
  if (signalType === 'offer' || signalType === 'answer') {
    const cleanSdp = sanitizeSdpPayload(raw.sdp, signalType);
    if (!cleanSdp) return null;
    out.sdp = cleanSdp;
    if (raw.trackMap !== undefined) {
      const tm = sanitizeTrackMap(raw.trackMap);
      if (tm) out.trackMap = tm;
    }
  } else if (signalType === 'ice') {
    const cand = sanitizeIceCandidateInit(raw.candidate);
    if (cand === undefined) return null;
    out.candidate = cand;
  } else if (signalType === 'ice_batch') {
    if (!Array.isArray(raw.candidates) || raw.candidates.length === 0) return null;
    const cleanList = [];
    const maxInspect = Math.min(raw.candidates.length, 256);
    for (let i = 0; i < maxInspect && cleanList.length < 64; i++) {
      const cand = sanitizeIceCandidateInit(raw.candidates[i]);
      if (cand !== undefined) cleanList.push(cand);
    }
    if (cleanList.length === 0) return null;
    out.candidates = cleanList;
  } else if (signalType === 'track_map') {
    const tm = sanitizeTrackMap(raw.trackMap);
    if (!tm) return null;
    out.trackMap = tm;
  }
  try {
    if (textEncoder.encode(JSON.stringify(out)).length > MAX_RTC_SIGNAL_BYTES) return null;
  } catch {
    return null;
  }
  return out;
}

function sanitizeVoiceStatePayload(raw) {
  if (!isPlainObject(raw)) {
    return {
      joined: false,
      micMuted: true,
      speaking: false,
      carStereoActive: false,
      trackMap: null,
    };
  }
  const joined = parseStrictBool(raw.joined) === true;
  const micMuted = parseStrictBool(raw.micMuted) === true;
  const speaking = joined ? parseStrictBool(raw.speaking) === true : false;
  const carStereoActive = parseStrictBool(raw.carStereoActive) === true;
  const trackMap = sanitizeTrackMap(raw.trackMap);
  return {
    joined,
    micMuted,
    speaking,
    carStereoActive,
    trackMap,
  };
}

function sanitizeBuildingDamageEntry(raw) {
  if (!isPlainObject(raw)) return null;
  const buildingId = typeof raw.buildingId === 'string' ? raw.buildingId.trim().slice(0, 64) : '';
  if (!buildingId) return null;
  const out = {
    buildingId,
    destroyed: parseStrictBool(raw.destroyed) === true,
  };
  if (typeof raw.chunkKey === 'string' && raw.chunkKey.trim()) {
    out.chunkKey = raw.chunkKey.trim().slice(0, 32);
  }
  if (typeof raw.cause === 'string' && raw.cause.trim()) {
    out.cause = raw.cause.trim().slice(0, 32);
  }
  const dmg = finiteOr(raw.damage, null);
  if (dmg !== null) {
    out.damage = Math.max(0, Math.min(2500, dmg));
  }
  const dmgFrac = finiteOr(raw.damageFrac, null);
  if (dmgFrac !== null) {
    out.damageFrac = Math.max(0, Math.min(1, dmgFrac));
  }
  const hp = finiteOr(raw.hp, null);
  if (hp !== null) {
    out.hp = Math.max(0, Math.min(5000, hp));
  }
  const maxHp = finiteOr(raw.maxHp, null);
  if (maxHp !== null) {
    out.maxHp = Math.max(1, Math.min(5000, maxHp));
  }
  for (const coord of ['x', 'y', 'z', 'impactX', 'impactY', 'impactZ']) {
    const cv = finiteOr(raw[coord], null);
    if (cv !== null) {
      out[coord] = cv;
    }
  }
  return out;
}

function sanitizeBuildingDamagePayload(raw) {
  if (!isPlainObject(raw)) return null;
  const src = isPlainObject(raw.event) ? raw.event : raw;
  const rawEvents = Array.isArray(src.events)
    ? src.events
    : Array.isArray(src.items)
      ? src.items
      : null;
  if (rawEvents) {
    const cleanEvents = [];
    for (let i = 0; i < rawEvents.length && cleanEvents.length < 64; i++) {
      const entry = sanitizeBuildingDamageEntry(rawEvents[i]);
      if (entry) cleanEvents.push(entry);
    }
    const single = sanitizeBuildingDamageEntry(src);
    if (cleanEvents.length === 0 && !single) return null;
    const out = single ? { ...single } : {};
    if (cleanEvents.length > 0) out.events = cleanEvents;
    return out;
  }
  return sanitizeBuildingDamageEntry(src);
}

function sanitizeCloudProfile(rawInput = {}, fallbackName = 'Player') {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const readyParsed = raw.ready !== undefined ? parseStrictBool(raw.ready) : undefined;
  return {
    name: String(raw.name || fallbackName).trim().slice(0, 16) || fallbackName,
    playerRole: raw.playerRole === 'cop' ? 'cop' : 'runner',
    copVehicleId:
      typeof raw.copVehicleId === 'string' && VALID_CLOUD_COP_IDS.has(raw.copVehicleId)
        ? raw.copVehicleId
        : 'cop_heli',
    characterMode:
      raw.characterMode === 'photo_car' || raw.characterMode === 'runner'
        ? raw.characterMode
        : 'car_driver',
    vehicleId:
      typeof raw.vehicleId === 'string' && VALID_CLOUD_RACER_IDS.has(raw.vehicleId)
        ? raw.vehicleId
        : 'sedan',
    primaryColor: typeof raw.primaryColor === 'string' ? raw.primaryColor.slice(0, 16) : '#ef4444',
    accentColor: typeof raw.accentColor === 'string' ? raw.accentColor.slice(0, 16) : '#fef08a',
    avatarId: typeof raw.avatarId === 'string' ? raw.avatarId.slice(0, 48) : 'default_hero',
    avatarDataUrl:
      typeof raw.avatarDataUrl === 'string' &&
      raw.avatarDataUrl.length <= 240 * 1024 &&
      SAFE_AVATAR_RE.test(raw.avatarDataUrl)
        ? raw.avatarDataUrl
        : null,
    ready: readyParsed !== undefined ? readyParsed : true,
  };
}

class MqttWssClient {
  constructor(onTopicMessage, onDisconnect) {
    this.onTopicMessage = onTopicMessage;
    this.onDisconnect = onDisconnect;
    this.ws = null;
    this.connected = false;
    this.brokerUrl = null;
    this._rxBuf = new Uint8Array(0);
    this._pingTimer = null;
    this._pktId = 1;
    this._subWaiters = new Map();
    this._txQueue = [];
  }

  async connect(brokers = CLOUD_MQTT_BROKERS) {
    if (this.connected && this.ws?.readyState === WebSocket.OPEN) return this;
    let lastErr = null;
    for (const url of brokers) {
      try {
        await this._connectSingle(url);
        return this;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('All internet party relays unreachable');
  }

  _connectSingle(url) {
    return new Promise((resolve, reject) => {
      let settled = false;
      this._rxBuf = new Uint8Array(0);
      const ws = new WebSocket(url, 'mqtt');
      ws.binaryType = 'arraybuffer';

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch {}
          reject(new Error(`MQTT timeout on ${url}`));
        }
      }, 4500);

      ws.addEventListener('open', () => {
        const cid = 'sk_' + Math.random().toString(36).slice(2, 12);
        const cidBytes = textEncoder.encode(cid);
        const varHdr = new Uint8Array([
          0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
          0x04, // Level 4 (MQTT 3.1.1)
          0x02, // Clean Session
          0x00, 0x2d, // KeepAlive 45s
          (cidBytes.length >> 8) & 0xff, cidBytes.length & 0xff,
        ]);
        const body = concatUint8(varHdr, cidBytes);
        const pkt = concatUint8(new Uint8Array([0x10, ...encodeMqttVarLen(body.length)]), body);
        ws.send(pkt);
      });

      ws.addEventListener('message', (ev) => {
        const chunk = new Uint8Array(ev.data);
        this._rxBuf = this._rxBuf.length === 0 ? chunk : concatUint8(this._rxBuf, chunk);

        while (this._rxBuf.length >= 2) {
          const typeFlags = this._rxBuf[0];
          const pktType = typeFlags & 0xf0;
          const rem = decodeMqttVarLen(this._rxBuf, 1);
          if (!rem) break;
          const totalLen = 1 + rem.bytesRead + rem.value;
          if (this._rxBuf.length < totalLen) break;

          const bodyStart = 1 + rem.bytesRead;
          const body = this._rxBuf.subarray(bodyStart, totalLen);
          this._rxBuf = this._rxBuf.subarray(totalLen);

          if (pktType === 0x20) {
            // CONNACK
            clearTimeout(timeout);
            if (body[1] === 0) {
              this.ws = ws;
              this.connected = true;
              this.brokerUrl = url;
              this._startPing();
              if (!settled) {
                settled = true;
                resolve(this);
              }
            } else if (!settled) {
              settled = true;
              reject(new Error(`CONNACK refused: ${body[1]}`));
            }
          } else if (pktType === 0x90) {
            // SUBACK
            const id = (body[0] << 8) | body[1];
            const waiter = this._subWaiters.get(id);
            if (waiter) {
              this._subWaiters.delete(id);
              waiter();
            }
          } else if (pktType === 0x30) {
            // PUBLISH
            const topicLen = (body[0] << 8) | body[1];
            let pos = 2 + topicLen;
            const topic = textDecoder.decode(body.subarray(2, pos));
            const qos = (typeFlags >> 1) & 0x03;
            if (qos > 0) {
              const pidHi = body[pos];
              const pidLo = body[pos + 1];
              pos += 2;
              if (qos === 1 && ws.readyState === WebSocket.OPEN) {
                try { ws.send(new Uint8Array([0x40, 0x02, pidHi, pidLo])); } catch {}
              }
            }
            const payloadStr = textDecoder.decode(body.subarray(pos));
            try {
              this.onTopicMessage?.(topic, JSON.parse(payloadStr));
            } catch {
              // ignore malformed JSON
            }
          }
        }
      });

      ws.addEventListener('close', () => {
        clearTimeout(timeout);
        this._stopPing();
        const wasConnected = this.connected && this.ws === ws;
        if (this.ws === ws) {
          this.connected = false;
          this.ws = null;
        }
        if (!settled) {
          settled = true;
          reject(new Error(`Closed before CONNACK on ${url}`));
        } else if (wasConnected) {
          this.onDisconnect?.();
        }
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          clearTimeout(timeout);
          settled = true;
          try { ws.close(); } catch {}
          reject(new Error(`WebSocket error on ${url}`));
        }
      });
    });
  }

  _startPing() {
    this._stopPing();
    this._pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(new Uint8Array([0xc0, 0x00]));
      }
    }, 18000);
  }

  _stopPing() {
    if (this._pingTimer) {
      clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
  }

  subscribe(topic) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Not connected'));
    }
    const id = (this._pktId++ & 0x7fff) || 1;
    const tBytes = textEncoder.encode(topic);
    const body = concatUint8(
      new Uint8Array([(id >> 8) & 0xff, id & 0xff, (tBytes.length >> 8) & 0xff, tBytes.length & 0xff]),
      tBytes,
      new Uint8Array([0x00]) // QoS 0 avoids PUBACK burst throttling on public WSS brokers
    );
    const pkt = concatUint8(new Uint8Array([0x82, ...encodeMqttVarLen(body.length)]), body);
    return new Promise((resolve) => {
      const fallback = setTimeout(() => {
        this._subWaiters.delete(id);
        resolve();
      }, 650);
      this._subWaiters.set(id, () => {
        clearTimeout(fallback);
        resolve();
      });
      this.ws.send(pkt);
    });
  }

  publish(topic, obj, qos = 0, coalesceKey = null) {
    const tBytes = textEncoder.encode(topic);
    const pBytes = textEncoder.encode(JSON.stringify(obj));
    let body;
    let hdrByte = 0x30;
    if (qos === 1) {
      hdrByte = 0x32;
      const id = (this._pktId++ & 0x7fff) || 1;
      body = concatUint8(
        new Uint8Array([(tBytes.length >> 8) & 0xff, tBytes.length & 0xff]),
        tBytes,
        new Uint8Array([(id >> 8) & 0xff, id & 0xff]),
        pBytes
      );
    } else {
      body = concatUint8(
        new Uint8Array([(tBytes.length >> 8) & 0xff, tBytes.length & 0xff]),
        tBytes,
        pBytes
      );
    }
    const pkt = concatUint8(new Uint8Array([hdrByte, ...encodeMqttVarLen(body.length)]), body);
    if (!this._txQueue) this._txQueue = [];
    if (coalesceKey) {
      const idx = this._txQueue.findIndex((entry) => entry && entry.coalesceKey === coalesceKey);
      if (idx !== -1) {
        this._txQueue.splice(idx, 1);
      }
    }
    this._txQueue.push({ pkt, coalesceKey: coalesceKey || null });
    this._drainTxQueue();
  }

  _drainTxQueue() {
    if (this._txTimer) return;
    if (!this._txQueue || this._txQueue.length === 0) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const now = Date.now();
    if (!this._sentTimestamps) this._sentTimestamps = [];
    while (this._sentTimestamps.length > 0 && now - this._sentTimestamps[0] >= 1050) {
      this._sentTimestamps.shift();
    }

    // Stay safely below public WSS broker 10 msg/sec burst limits (<= 8 msgs per 1.05s window)
    if (this._sentTimestamps.length >= 8) {
      const waitMs = Math.max(25, 1050 - (now - this._sentTimestamps[0]) + 15);
      this._txTimer = setTimeout(() => {
        this._txTimer = null;
        this._drainTxQueue();
      }, waitMs);
      return;
    }

    const minGap =
      this._lastHugeSendAt && now - this._lastHugeSendAt < 160
        ? 140
        : this._lastLargeSendAt && now - this._lastLargeSendAt < 120
          ? 100
          : 25;
    const elapsed = now - (this._lastSendAt || 0);
    if (elapsed < minGap) {
      this._txTimer = setTimeout(() => {
        this._txTimer = null;
        this._drainTxQueue();
      }, minGap - elapsed);
      return;
    }

    const entry = this._txQueue.shift();
    const pkt = entry && entry.pkt ? entry.pkt : entry;
    this._lastSendAt = now;
    this._sentTimestamps.push(now);
    if (pkt.length > 32768) this._lastHugeSendAt = now;
    if (pkt.length > 4096) this._lastLargeSendAt = now;
    try {
      this.ws.send(pkt);
    } catch {
      // ignore closed socket race
    }
    if (this._txQueue.length > 0) {
      this._txTimer = setTimeout(() => {
        this._txTimer = null;
        this._drainTxQueue();
      }, pkt.length > 32768 ? 140 : pkt.length > 4096 ? 100 : 25);
    }
  }

  close() {
    this._stopPing();
    if (this._txTimer) {
      clearTimeout(this._txTimer);
      this._txTimer = null;
    }
    this._txQueue = [];
    this._subWaiters.clear();
    if (this.ws) {
      const w = this.ws;
      this.ws = null;
      this.connected = false;
      try { w.close(); } catch {}
    }
  }
}

// ============================================================================
// 3. Real-Time Phone/Desktop Party Multiplayer Client (Local WS + 24/7 Cloud!)
// ============================================================================

export class MultiplayerClient {
  constructor(options = {}) {
    this.wsUrl = options.wsUrl || null;
    this.forceCloud = Boolean(options.forceCloud);
    this.cloudBrokers = options.cloudBrokers || CLOUD_MQTT_BROKERS;
    this.isStaticCloud = false;

    this.ws = null;
    this.mqtt = null;
    this.connected = false;
    this.playerId = 'p_' + Math.random().toString(36).slice(2, 10);
    this.roomCode = null;
    this.isHost = false;
    this.roomState = null;
    this.networkInfo = null;

    this.remoteSnapshots = new Map(); // playerId -> { history: [...], latest }
    this._matchRoster = new Map(); // playerId -> { playerRole, copVehicleId, alive } (immutable during active match)
    this._eliminatedIds = new Set();
    this._remoteAirborneState = new Map(); // playerId -> { airborneSince, prevY, flatCount }
    this._recentNukeTargets = new Map(); // playerId -> { x, z, at }
    this._lastLocalPos = null;
    this.listeners = new Map();
    this.voicePeerStates = new Map();
    this.onRtcSignal = typeof options.onRtcSignal === 'function' ? options.onRtcSignal : null;
    this.onVoiceState = typeof options.onVoiceState === 'function' ? options.onVoiceState : null;
    this._registeredHandlers = new Map();
    this._sendQueue = [];
    this._shouldReconnect = false;
    this._reconnectAttempts = 0;
    this._reconnectTimer = null;
    this._lastStateSentAt = 0;
    this._lastProfile = null;
    this._matchLiveStartAt = 0;

    // Cloud Host-Coordinator state (used when playing on 24/7 static HTTPS page!)
    this._cloudHostRoom = null;
    this._cloudAvatarBook = new Map(); // playerId -> avatarDataUrl
    this._joinTimeout = null;
    this._joinRetry = null;
    this._joinTimers = [];
    this._joinAttemptGen = 0;
    this._pendingJoinCode = null;
    this._pendingJoinProfile = null;
    this._pendingJoinAvatar = null;
    this._hostBrokerUrl = null;
    this._watchdogTimer = null;
    this._lifecycleBound = false;
    this._onLifecycleWake = null;
    this._reconnectingCloud = false;

    for (const [key, val] of Object.entries(options)) {
      if (key === 'onRtcSignal' || key === 'onVoiceState') continue;
      if (key.startsWith('on') && typeof val === 'function') {
        const evtName = key.slice(2, 3).toLowerCase() + key.slice(3);
        this.on(evtName, val);
      }
    }
  }

  on(event, handler) {
    if (typeof handler !== 'function') return () => {};
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
    return () => this.off(event, handler);
  }

  off(event, handler) {
    this.listeners.get(event)?.delete(handler);
  }

  setHandlers(handlers = {}) {
    if (!isPlainObject(handlers)) return;
    if (Object.hasOwn(handlers, 'onRtcSignal')) {
      this.onRtcSignal = typeof handlers.onRtcSignal === 'function' ? handlers.onRtcSignal : null;
    }
    if (Object.hasOwn(handlers, 'onVoiceState')) {
      this.onVoiceState = typeof handlers.onVoiceState === 'function' ? handlers.onVoiceState : null;
    }
    for (const [key, val] of Object.entries(handlers)) {
      if (key === 'onRtcSignal' || key === 'onVoiceState') continue;
      if (!key.startsWith('on') || key.length <= 2) continue;
      const evtName = key
        .slice(2)
        .replace(/([A-Z])/g, (m, c, idx) => (idx ? '_' : '') + c.toLowerCase());
      const prev = this._registeredHandlers.get(evtName);
      if (prev) {
        this.off(evtName, prev);
        this._registeredHandlers.delete(evtName);
      }
      if (typeof val === 'function') {
        this.on(evtName, val);
        this._registeredHandlers.set(evtName, val);
      }
    }
  }

  _emit(event, payload) {
    const set = this.listeners.get(event);
    if (set) {
      for (const fn of set) {
        try {
          fn(payload);
        } catch (err) {
          console.error(`[MultiplayerClient] listener error on ${event}:`, err);
        }
      }
    }
  }

  getRoomCodeFromUrl() {
    if (typeof window === 'undefined' || !window.location?.search) return null;
    const params = new URLSearchParams(window.location.search);
    const code = (params.get('room') || '').trim().toUpperCase();
    return /^[A-Z0-9]{4}$/.test(code) ? code : null;
  }

  getBrokerHintFromUrl() {
    if (typeof window === 'undefined' || !window.location?.search) return null;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('b');
    if (raw === null || raw === '') return null;
    const idx = Number(raw);
    if (Number.isInteger(idx) && idx >= 0 && idx < this.cloudBrokers.length) {
      return this.cloudBrokers[idx];
    }
    return null;
  }

  _getStaticBaseUrl() {
    if (typeof window === 'undefined' || !window.location?.origin) {
      return 'http://localhost:4567';
    }
    const cleanPath = (window.location.pathname || '')
      .replace(/\/index\.html$/i, '')
      .replace(/\/+$/, '');
    return `${window.location.origin}${cleanPath}`;
  }

  async fetchNetworkInfo(baseHttpUrl = '') {
    if (this.forceCloud) {
      this.isStaticCloud = true;
      const shareBaseUrl = this._getStaticBaseUrl();
      this.networkInfo = { port: 443, hostname: 'cloud', lanIps: [], shareBaseUrl, urls: [shareBaseUrl] };
      return this.networkInfo;
    }

    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 1400) : null;
      const res = await fetch(`${baseHttpUrl}/api/network-info`, {
        cache: 'no-store',
        signal: ctrl?.signal,
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json || !json.shareBaseUrl) throw new Error('Invalid network-info');
      this.isStaticCloud = false;
      this.networkInfo = json;
      this._emit('network_info', this.networkInfo);
      return this.networkInfo;
    } catch {
      // Running on static 24/7 HTTPS page (e.g. GitHub Pages) -> enable anywhere internet party relay!
      this.isStaticCloud = true;
      const shareBaseUrl = this._getStaticBaseUrl();
      this.networkInfo = {
        port: 443,
        hostname: 'cloud',
        lanIps: [],
        shareBaseUrl,
        urls: [shareBaseUrl],
      };
      return this.networkInfo;
    }
  }

  getShareUrl(roomCode = this.roomCode) {
    const base = this.networkInfo?.shareBaseUrl || this._getStaticBaseUrl();
    const cleanBase = base.replace(/\/+$/, '');
    if (!roomCode) return `${cleanBase}/`;
    if (this._useCloudMode() && this.mqtt?.brokerUrl) {
      const bIdx = this.cloudBrokers.indexOf(this.mqtt.brokerUrl);
      if (bIdx >= 0) {
        return `${cleanBase}/?room=${encodeURIComponent(roomCode)}&b=${bIdx}`;
      }
    }
    return `${cleanBase}/?room=${encodeURIComponent(roomCode)}`;
  }

  getQrCodeSvg(roomCode = this.roomCode, options = {}) {
    return renderQrCodeSvg(this.getShareUrl(roomCode), options);
  }

  _useCloudMode() {
    if (this.forceCloud) return true;
    if (this.wsUrl) return false;
    if (this.isStaticCloud) return true;
    if (typeof window !== 'undefined' && /\.github\.io$|\.pages\.dev$|\.netlify\.app$|\.vercel\.app$/i.test(window.location.hostname)) {
      return true;
    }
    return false;
  }

  _roomTopic(code) {
    return `smashykart/v2/room/${String(code || '').toUpperCase()}`;
  }

  _resolveWsUrl(explicitUrl) {
    if (explicitUrl) return explicitUrl;
    if (this.wsUrl) return this.wsUrl;
    if (typeof window !== 'undefined' && window.location?.host) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}/ws`;
    }
    return 'ws://127.0.0.1:4567/ws';
  }

  _orderedBrokers(preferredUrl = null) {
    const out = [];
    const push = (u) => {
      if (u && typeof u === 'string' && !out.includes(u)) out.push(u);
    };
    push(preferredUrl);
    push(this.getBrokerHintFromUrl());
    push(this._hostBrokerUrl);
    push(this.mqtt?.brokerUrl);
    for (const u of this.cloudBrokers || CLOUD_MQTT_BROKERS) push(u);
    return out;
  }

  _installLifecycleHeal() {
    if (this._lifecycleBound || typeof window === 'undefined' || typeof document === 'undefined') return;
    this._lifecycleBound = true;
    this._onLifecycleWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (this._useCloudMode() && this.roomCode) {
        this._ensureCloudConnected();
      }
    };
    document.addEventListener('visibilitychange', this._onLifecycleWake);
    window.addEventListener('focus', this._onLifecycleWake);
    window.addEventListener('online', this._onLifecycleWake);
    if (!this._watchdogTimer) {
      this._watchdogTimer = setInterval(() => {
        if (this._useCloudMode() && this.roomCode) {
          this._ensureCloudConnected();
        }
      }, 10000);
    }
  }

  _teardownLifecycleHeal() {
    if (this._watchdogTimer) {
      clearInterval(this._watchdogTimer);
      this._watchdogTimer = null;
    }
    if (this._lifecycleBound && this._onLifecycleWake && typeof window !== 'undefined' && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onLifecycleWake);
      window.removeEventListener('focus', this._onLifecycleWake);
      window.removeEventListener('online', this._onLifecycleWake);
    }
    this._lifecycleBound = false;
    this._onLifecycleWake = null;
  }

  async _ensureCloudConnected() {
    if (!this._useCloudMode() || !this.roomCode || !this._shouldReconnect) return;
    const isAlive = Boolean(this.mqtt?.connected && this.mqtt?.ws?.readyState === WebSocket.OPEN);
    if (isAlive) return;
    if (this._reconnectingCloud) return;
    this._reconnectingCloud = true;
    this._emit('connection_status', { state: 'reconnecting', cloud: true, brokerUrl: this._hostBrokerUrl || null });
    try {
      const brokers = this._orderedBrokers(this._hostBrokerUrl);
      if (this.mqtt) {
        try { this.mqtt.close(); } catch {}
      }
      await this.connect(undefined, brokers);
      if (this.mqtt?.connected && this.roomCode) {
        await this.mqtt.subscribe(this._roomTopic(this.roomCode));
        this.mqtt._drainTxQueue?.();
        this._emit('connection_status', { state: 'online', cloud: true, brokerUrl: this.mqtt.brokerUrl });
        if (this.isHost && this._cloudHostRoom) {
          this._hostBrokerUrl = this.mqtt.brokerUrl;
          this._publishCloud(this.roomCode, {
            env: 'h2c',
            from: this.playerId,
            msg: { type: 'host_ready', code: this.roomCode },
          });
          this._broadcastCloudFromHost(this._cloudHostRoom, this._serializeCloudRoom(this._cloudHostRoom));
        }
      }
    } catch {
      // Next watchdog tick or visibility wake will retry cleanly
    } finally {
      this._reconnectingCloud = false;
    }
  }

  async connect(explicitUrl, brokerOverride = null) {
    if (this._useCloudMode() && !explicitUrl) {
      this._shouldReconnect = true;
      const desiredBrokers = brokerOverride || this._orderedBrokers();
      const alreadyOnDesired =
        this.mqtt &&
        this.mqtt.connected &&
        this.mqtt.ws?.readyState === WebSocket.OPEN &&
        (!brokerOverride || brokerOverride.includes(this.mqtt.brokerUrl));
      if (alreadyOnDesired) {
        this.connected = true;
        return this;
      }
      if (!this.mqtt) {
        this.mqtt = new MqttWssClient(
          (topic, packet) => this._handleCloudPacket(topic, packet),
          () => {
            this.connected = false;
            this._emit('disconnected', {});
            if (this._shouldReconnect && this.roomCode) {
              this._emit('connection_status', { state: 'reconnecting', cloud: true, brokerUrl: this._hostBrokerUrl || null });
              if (this._reconnectTimer) clearTimeout(this._reconnectTimer);
              this._reconnectTimer = setTimeout(() => {
                this._reconnectTimer = null;
                this._ensureCloudConnected();
              }, 750);
            }
          }
        );
      } else if (brokerOverride && this.mqtt.connected && !brokerOverride.includes(this.mqtt.brokerUrl)) {
        try { this.mqtt.close(); } catch {}
      }
      await this.mqtt.connect(desiredBrokers);
      this.connected = true;
      this.mqtt._drainTxQueue?.();
      this._emit('connected', { url: this.mqtt.brokerUrl, cloud: true });
      this._emit('connection_status', { state: 'online', cloud: true, brokerUrl: this.mqtt.brokerUrl });
      this._emit('welcome', { type: 'welcome', playerId: this.playerId });
      return this;
    }

    const targetUrl = this._resolveWsUrl(explicitUrl);
    this.wsUrl = targetUrl;
    this._shouldReconnect = true;

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return Promise.resolve(this);
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(targetUrl);
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.connected = true;
        this._reconnectAttempts = 0;
        this._emit('connected', { url: targetUrl });

        while (this._sendQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
          ws.send(this._sendQueue.shift());
        }

        if (this.roomCode && this._lastProfile && !settled) {
          this._sendRaw({ type: 'join_room', code: this.roomCode, profile: this._lastProfile });
        }

        if (!settled) {
          settled = true;
          resolve(this);
        }
      });

      ws.addEventListener('message', (ev) => {
        let msg;
        try {
          msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
        } catch {
          return;
        }
        this._handleServerMessage(msg);
      });

      ws.addEventListener('close', () => {
        const wasConnected = this.connected;
        this.connected = false;
        this.ws = null;
        if (wasConnected) this._emit('disconnected', {});

        if (this._shouldReconnect) {
          const delay = Math.min(4000, 450 * Math.pow(1.6, this._reconnectAttempts++));
          this._reconnectTimer = setTimeout(() => {
            if (this._shouldReconnect) {
              this.connect(this.wsUrl).catch(() => {});
            }
          }, delay);
        }
      });

      ws.addEventListener('error', (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });
  }

  disconnect() {
    this._shouldReconnect = false;
    this._joinAttemptGen++;
    this._clearJoinTimers();
    this._teardownLifecycleHeal();
    this._hostBrokerUrl = null;
    this._pendingJoinCode = null;
    this._pendingJoinProfile = null;
    this._pendingJoinAvatar = null;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this._cloudHostRoom?.match?.countdownTimer) {
      clearTimeout(this._cloudHostRoom.match.countdownTimer);
    }
    this._cloudHostRoom = null;
    this.remoteSnapshots.clear();
    this._matchRoster.clear();
    this._remoteAirborneState.clear();
    this.voicePeerStates.clear();
    this.roomCode = null;
    this.roomState = null;
    if (this.mqtt) {
      this.mqtt.close();
      this.mqtt = null;
    }
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.connected = false;
  }

  _clearJoinTimers() {
    if (this._joinTimeout) {
      clearTimeout(this._joinTimeout);
      this._joinTimeout = null;
    }
    if (this._joinRetry) {
      clearTimeout(this._joinRetry);
      this._joinRetry = null;
    }
    if (Array.isArray(this._joinTimers)) {
      for (const t of this._joinTimers) {
        clearTimeout(t);
        clearInterval(t);
      }
      this._joinTimers = [];
    }
    if (this._joinResolve) {
      const fn = this._joinResolve;
      this._joinResolve = null;
      fn(Boolean(this.roomCode));
    }
  }

  _sendRaw(obj) {
    if (this._useCloudMode()) {
      this._sendCloudCommand(obj);
      return;
    }

    const serialized = JSON.stringify(obj);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(serialized);
    } else {
      if (this._sendQueue.length < 32) {
        this._sendQueue.push(serialized);
      }
      if (!this.ws && this._shouldReconnect) {
        this.connect().catch(() => {});
      }
    }
  }

  // ==========================================================================
  // Cloud Internet Party Room Coordinator (Host-in-Browser over WSS Pub/Sub)
  // ==========================================================================

  _generateRoomCode() {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
    }
    return code;
  }

  _publishCloud(code, packet) {
    if (!this.mqtt || !code) return;
    const isHighFreqState = packet?.env === 'peer' && packet?.msg?.type === 'player_state';
    if (isHighFreqState && (!this.mqtt.connected || (this.mqtt._txQueue?.length || 0) >= 4)) return;
    let coalesceKey = null;
    if (
      Array.isArray(this.mqtt._txQueue) &&
      packet?.env === 'h2c' &&
      !packet?.targetId &&
      (packet?.msg?.type === 'room_settings_updated' || packet?.msg?.type === 'room_state')
    ) {
      coalesceKey = `h2c:${packet.msg.type}`;
    } else if (
      Array.isArray(this.mqtt._txQueue) &&
      packet?.env === 'peer' &&
      packet?.msg?.type === 'voice_state'
    ) {
      coalesceKey = 'peer:voice_state';
    }
    if (coalesceKey) {
      this.mqtt.publish(this._roomTopic(code), packet, 0, coalesceKey);
    } else {
      this.mqtt.publish(this._roomTopic(code), packet, 0);
    }
  }

  _serializeCloudRoom(room, includeAvatars = false) {
    const rules = room.settings?.lobbyRules || {};
    const allowPhoto = rules.allowCustomPhotos !== false;
    const players = [];
    let idx = 0;
    for (const [id, member] of room.members.entries()) {
      if (member.profile.avatarDataUrl) {
        this._cloudAvatarBook.set(id, member.profile.avatarDataUrl);
      }
      const isHost = id === room.hostId;
      const matchPart = this._isCloudHostMatchActive(room) ? room.match?.participants?.get(id) : null;
      const rawRole = matchPart?.playerRole || member.profile.playerRole || 'runner';
      const effectiveRole =
        rules.allowPlayerCops === false && !isHost
          ? 'runner'
          : rawRole === 'cop'
            ? 'cop'
            : 'runner';
      const rawCopVeh = matchPart?.copVehicleId || member.profile.copVehicleId || 'cop_heli';
      const effectiveCopVeh = VALID_CLOUD_COP_IDS.has(rawCopVeh)
        ? rawCopVeh
        : 'cop_heli';
      const effectiveMode =
        effectiveRole === 'cop'
          ? 'car_driver'
          : rules.allowModeChoice === false
            ? rules.universalCharacterMode || 'car_driver'
            : member.profile.characterMode;
      const effectiveVeh =
        rules.allowCarChoice === false
          ? rules.universalVehicleId || 'sedan'
          : VALID_CLOUD_RACER_IDS.has(member.profile.vehicleId)
            ? member.profile.vehicleId
            : 'sedan';
      players.push({
        id,
        name: member.profile.name,
        isHost,
        spawnIndex: idx++,
        playerRole: effectiveRole,
        copVehicleId: effectiveCopVeh,
        characterMode: effectiveMode,
        vehicleId: effectiveVeh,
        primaryColor: member.profile.primaryColor,
        accentColor: member.profile.accentColor,
        avatarId: allowPhoto ? member.profile.avatarId || `net_${id}` : 'default_hero',
        avatarDataUrl: allowPhoto && includeAvatars ? member.profile.avatarDataUrl || null : null,
        ready: Boolean(member.profile.ready),
        voiceState: member.voiceState || null,
      });
    }
    return {
      type: 'room_state',
      code: room.code,
      roomCode: room.code,
      hostId: room.hostId,
      state: room.state,
      settings: room.settings,
      players,
    };
  }

  _hydrateCloudAvatars(players = [], settings = {}) {
    const allowPhoto = settings?.lobbyRules?.allowCustomPhotos !== false;
    return players.map((p) => {
      if (p.avatarDataUrl) this._cloudAvatarBook.set(p.id, p.avatarDataUrl);
      return {
        ...p,
        avatarDataUrl: allowPhoto ? p.avatarDataUrl || this._cloudAvatarBook.get(p.id) || null : null,
      };
    });
  }

  _getCloudMatchMaxSurvival(room) {
    if (!room?.match) return { isLive: false, elapsed: 0, maxAllowed: 0 };
    const isLive = Boolean(
      room.state !== 'countdown' &&
        room.match.liveStartAt > 0 &&
        Date.now() >= room.match.liveStartAt
    );
    if (!isLive) return { isLive: false, elapsed: 0, maxAllowed: 0 };
    const elapsed = clampNum((Date.now() - room.match.liveStartAt) / 1000, 0, 86400, 0);
    return { isLive: true, elapsed, maxAllowed: Math.min(86400, elapsed + 2.0) };
  }

  _isCloudHostMatchActive(room = this._cloudHostRoom) {
    return Boolean(
      room &&
        (room.state === 'countdown' ||
          room.state === 'playing' ||
          (room.match && !room.match.finished))
    );
  }

  _isClientMatchActive() {
    return Boolean(
      this._isCloudHostMatchActive(this._cloudHostRoom) ||
        this._matchRoster.size > 0 ||
        this.roomState?.state === 'countdown' ||
        this.roomState?.state === 'playing'
    );
  }

  _captureMatchRoster(players = []) {
    this._matchRoster.clear();
    if (!Array.isArray(players)) return;
    for (const p of players) {
      if (!p || !p.id) continue;
      this._matchRoster.set(p.id, {
        playerRole: p.playerRole === 'cop' ? 'cop' : 'runner',
        copVehicleId: VALID_CLOUD_COP_IDS.has(p.copVehicleId) ? p.copVehicleId : 'cop_heli',
        alive: p.alive !== false,
      });
    }
  }

  _isParticipantEliminated(playerId) {
    if (!playerId) return false;
    if (this._eliminatedIds?.has(playerId)) return true;
    if (this._cloudHostRoom?.match) {
      const part = this._cloudHostRoom.match.participants?.get(playerId);
      if (part && part.alive === false) return true;
    }
    if (this._isClientMatchActive()) {
      const rosterEntry = this._matchRoster?.get(playerId);
      if (rosterEntry && rosterEntry.alive === false) return true;
      const snap = this.remoteSnapshots?.get(playerId)?.latest;
      if (snap && snap.alive === false) return true;
    }
    return false;
  }

  _isSpatialAbilityTeleported(playerId, evId, evPayload) {
    if (!playerId || !evPayload || !SPATIAL_ORIGIN_BOUNDED_ABILITIES.has(evId)) return false;
    const snap = this.remoteSnapshots?.get(playerId)?.latest;
    let refX = snap && Number.isFinite(snap.x) ? snap.x : null;
    let refZ = snap && Number.isFinite(snap.z) ? snap.z : null;
    if (refX === null || refZ === null) {
      const rosterEntry = this.roomState?.players?.find((p) => p && p.id === playerId);
      const matchPart = this._cloudHostRoom?.match?.participants?.get(playerId);
      const idx = Number.isFinite(matchPart?.spawnIndex)
        ? matchPart.spawnIndex
        : Number.isFinite(rosterEntry?.spawnIndex)
          ? rosterEntry.spawnIndex
          : 0;
      const gridPos = getSpawnGridPos(idx);
      refX = gridPos.x;
      refZ = gridPos.z;
    }
    return Math.hypot((Number(evPayload.x) || 0) - refX, (Number(evPayload.z) || 0) - refZ) > 95;
  }

  _getSenderRefPos(playerId, isLocalSender = false) {
    if (isLocalSender) {
      if (this._lastLocalPos && Number.isFinite(this._lastLocalPos.x) && Number.isFinite(this._lastLocalPos.z)) {
        return this._lastLocalPos;
      }
    } else if (playerId) {
      const snap = this.remoteSnapshots?.get(playerId)?.latest;
      if (snap && Number.isFinite(snap.x) && Number.isFinite(snap.z)) {
        return { x: snap.x, z: snap.z };
      }
    }
    const rosterEntry = playerId ? this.roomState?.players?.find((p) => p && p.id === playerId) : null;
    const matchPart = playerId ? this._cloudHostRoom?.match?.participants?.get(playerId) : null;
    const idx = Number.isFinite(matchPart?.spawnIndex)
      ? matchPart.spawnIndex
      : Number.isFinite(rosterEntry?.spawnIndex)
        ? rosterEntry.spawnIndex
        : 0;
    return getSpawnGridPos(idx);
  }

  _parseBuildingChunkCenter(entry) {
    if (!entry || typeof entry.buildingId !== 'string' || !entry.buildingId.includes(':')) {
      return null;
    }
    const idChunkStr = entry.buildingId.slice(0, entry.buildingId.lastIndexOf(':'));
    const parts = idChunkStr.split(',');
    if (parts.length !== 2 || !/^-?\d+$/.test(parts[0]) || !/^-?\d+$/.test(parts[1])) {
      return null;
    }
    const cx = Number(parts[0]);
    const cz = Number(parts[1]);
    if (!Number.isInteger(cx) || !Number.isInteger(cz)) return null;
    if (typeof entry.chunkKey === 'string' && entry.chunkKey.trim() && entry.chunkKey.trim() !== idChunkStr) {
      return { mismatch: true };
    }
    return { x: cx * 60 + 30, z: cz * 60 + 30, chunkKey: idChunkStr };
  }

  _isBuildingDamageAllowedInRange(playerId, cleanPayload, isLocalSender = false) {
    const refPos = this._getSenderRefPos(playerId, isLocalSender);
    const rawRecentNuke = playerId ? this._recentNukeTargets?.get(playerId) || null : null;
    let recentNuke = rawRecentNuke;
    if (rawRecentNuke && rawRecentNuke.targetId) {
      const isTargetLocal = Boolean(this.playerId && rawRecentNuke.targetId === this.playerId);
      const liveTargetPos = isTargetLocal
        ? this._lastLocalPos
        : this.remoteSnapshots?.get(rawRecentNuke.targetId)?.latest;
      if (liveTargetPos && Number.isFinite(liveTargetPos.x) && Number.isFinite(liveTargetPos.z)) {
        recentNuke = { ...rawRecentNuke, x: liveTargetPos.x, z: liveTargetPos.z };
      }
    }
    const checkEntry = (entry) => {
      if (!entry) return false;
      const nukeOk =
        entry.cause === 'tactical_nuke' &&
        recentNuke &&
        Date.now() - recentNuke.at <= 15000 &&
        Number.isFinite(recentNuke.x) &&
        Number.isFinite(recentNuke.z);
      const inDist = (px, pz, maxD) =>
        Math.hypot(px - refPos.x, pz - refPos.z) <= maxD ||
        (nukeOk && Math.hypot(px - recentNuke.x, pz - recentNuke.z) <= 180);
      const hasCoords = Number.isFinite(entry.x) && Number.isFinite(entry.z);
      const hasImpactCoords = Number.isFinite(entry.impactX) && Number.isFinite(entry.impactZ);
      if (hasCoords && !inDist(entry.x, entry.z, 600)) return false;
      if (hasImpactCoords && !inDist(entry.impactX, entry.impactZ, 600)) return false;
      const cc = this._parseBuildingChunkCenter(entry);
      if (cc?.mismatch) return false;
      if (cc) {
        if (!inDist(cc.x, cc.z, 650)) return false;
      } else {
        if (typeof entry.chunkKey === 'string' && entry.chunkKey.trim()) return false;
        if (!hasCoords && !hasImpactCoords) return false;
      }
      return true;
    };
    if (cleanPayload.buildingId && !checkEntry(cleanPayload)) return false;
    if (Array.isArray(cleanPayload.events)) {
      for (const item of cleanPayload.events) {
        if (!checkEntry(item)) return false;
      }
    }
    return true;
  }

  _resolveNonFlyingY(playerId, rawY, safeVy, safeGroundY, claimedFlying, trackAirborne = true, rawX = undefined, rawZ = undefined, isRunner = false) {
    let tracker = this._remoteAirborneState.get(playerId);
    if (!tracker) {
      tracker = {
        airborneSince: null,
        prevY: null,
        prevVy: null,
        prevGroundY: null,
        prevX: null,
        prevZ: null,
        flatSkipCooldown: 0,
        flatCount: 0,
        oscCount: 0,
        prevDir: 0,
        vyFlipCount: 0,
        wasBallistic: false,
        apexStartAt: null,
        hoverClamped: false,
        groundedSince: null,
        negVyMinY: null,
        posVyMaxY: null,
      };
      if (trackAirborne) this._remoteAirborneState.set(playerId, tracker);
    }
    if (tracker.prevX === undefined) tracker.prevX = null;
    if (tracker.prevZ === undefined) tracker.prevZ = null;
    if (tracker.flatSkipCooldownUntil === undefined) tracker.flatSkipCooldownUntil = 0;
    if (tracker.elevatedGroundSince === undefined) tracker.elevatedGroundSince = null;
    if (tracker.elevatedGroundDist === undefined) tracker.elevatedGroundDist = 0;
    if (tracker.elevatedGroundStationarySince === undefined) tracker.elevatedGroundStationarySince = null;
    if (tracker.elevatedGroundAnchorX === undefined) tracker.elevatedGroundAnchorX = null;
    if (tracker.elevatedGroundAnchorZ === undefined) tracker.elevatedGroundAnchorZ = null;
    if (tracker.elevatedGroundExitSince === undefined) tracker.elevatedGroundExitSince = null;
    if (tracker.elevatedGroundCooldownUntil === undefined) tracker.elevatedGroundCooldownUntil = 0;
    if (tracker.elevatedGroundLatched === undefined) tracker.elevatedGroundLatched = false;
    if (tracker.elevatedGroundEnteredFromBelow === undefined) tracker.elevatedGroundEnteredFromBelow = false;
    if (tracker.elevatedFromFlatEntry === undefined) tracker.elevatedFromFlatEntry = false;
    if (tracker.elevatedFromLowVy === undefined) tracker.elevatedFromLowVy = false;
    if (tracker.elevatedFromSubSugarVy === undefined) tracker.elevatedFromSubSugarVy = false;
    const safeX = rawX !== undefined && rawX !== null && Number.isFinite(Number(rawX)) ? clampNum(rawX, -5000, 5000, 0) : null;
    const safeZ = rawZ !== undefined && rawZ !== null && Number.isFinite(Number(rawZ)) ? clampNum(rawZ, -5000, 5000, 0) : null;
    const roomSettings = this._cloudHostRoom?.settings || this.roomState?.settings;
    const gravityMult = clampNum(roomSettings?.gravityMult, 0.4, 1.6, 1.0);
    const maxApexMs = Math.round(450 / Math.max(0.5, gravityMult));
    const maxAirborneMs = Math.round(2500 / Math.min(1.0, Math.max(0.4, gravityMult)));
    const nowMs = Date.now();
    const clampedY = clampNum(rawY, -20, 45, 0);

    const prevElevatedEnteredFromBelow = Boolean(tracker.elevatedGroundEnteredFromBelow);
    const prevElevatedFromFlat = Boolean(tracker.elevatedFromFlatEntry);
    const prevElevatedFromLowVy = Boolean(tracker.elevatedFromLowVy);
    const prevElevatedFromSubSugarVy = Boolean(tracker.elevatedFromSubSugarVy);
    let effectiveGroundY = clampNum(safeGroundY, -5, 5.05, 0);
    const dxz =
      tracker.prevX !== null && tracker.prevZ !== null && safeX !== null && safeZ !== null
        ? Math.hypot(safeX - tracker.prevX, safeZ - tracker.prevZ)
        : null;
    if (tracker.hoverClamped && effectiveGroundY > (tracker.prevGroundY ?? 0) + 0.5) {
      effectiveGroundY = Math.max(0, tracker.prevGroundY ?? 0);
    }
    const occupyingElevatedSurface =
      effectiveGroundY > 2.2 &&
      (clampedY <= effectiveGroundY + 0.4 ||
        (tracker.hoverClamped && tracker.prevGroundY !== null && tracker.prevGroundY > 2.2));

    const latchHoverClamp = () => {
      if (trackAirborne) {
        if (tracker.elevatedGroundSince !== null || prevElevatedEnteredFromBelow || prevElevatedFromFlat || prevElevatedFromLowVy) {
          tracker.elevatedGroundCooldownUntil = Math.max(tracker.elevatedGroundCooldownUntil || 0, nowMs + 1000);
        }
        tracker.hoverClamped = true;
        tracker.groundedSince = null;
        tracker.wasBallistic = false;
        tracker.apexStartAt = null;
        tracker.flatCount = 0;
        tracker.oscCount = 0;
        tracker.prevDir = 0;
        tracker.vyFlipCount = 0;
        tracker.negVyMinY = null;
        tracker.posVyMaxY = null;
        tracker.prevY = effectiveGroundY;
        tracker.prevVy = safeVy;
        tracker.prevGroundY = effectiveGroundY;
        tracker.prevX = safeX;
        tracker.prevZ = safeZ;
      }
      return effectiveGroundY;
    };

    if (occupyingElevatedSurface) {
      if (trackAirborne) {
        tracker.elevatedGroundExitSince = null;
        if (tracker.prevGroundY !== null && tracker.prevGroundY <= 2.2) {
          tracker.elevatedGroundEnteredFromBelow = true;
          if (
            tracker.prevGroundY <= 0.001
              ? tracker.prevVy === null || tracker.prevVy <= 5.0
              : tracker.prevVy === null || Math.abs(tracker.prevVy) <= 2.0
          ) {
            tracker.elevatedFromFlatEntry = true;
          }
          if (safeVy < 10.0 || (tracker.prevGroundY > 0.001 && (tracker.prevVy === null || tracker.prevVy < 9.5))) {
            tracker.elevatedFromLowVy = true;
          }
          if (safeVy < 11.5 || (tracker.prevGroundY > 0.001 && (tracker.prevVy === null || tracker.prevVy < 12.0))) {
            tracker.elevatedFromSubSugarVy = true;
          }
        }
      }
      let latchElevated =
        tracker.elevatedGroundLatched ||
        (nowMs < (tracker.elevatedGroundCooldownUntil || 0) &&
          (tracker.prevY === null || tracker.prevY < effectiveGroundY - 0.3 || tracker.prevVy === null || tracker.prevVy > -5.0));
      if (
        !latchElevated &&
        tracker.prevGroundY !== null &&
        effectiveGroundY > tracker.prevGroundY + 0.6 &&
        (tracker.prevY === null || tracker.prevY < effectiveGroundY - 0.3)
      ) {
        const minRampDxz = (effectiveGroundY - tracker.prevGroundY) * 2.95;
        if (dxz === null || dxz < minRampDxz) {
          latchElevated = true;
        }
      }
      if (!latchElevated && safeX !== null && safeZ !== null) {
        const anchorX = tracker.elevatedGroundAnchorX;
        const anchorZ = tracker.elevatedGroundAnchorZ;
        const statSince = tracker.elevatedGroundStationarySince;
        if (anchorX === null || anchorZ === null || statSince === null) {
          if (trackAirborne) {
            tracker.elevatedGroundAnchorX = safeX;
            tracker.elevatedGroundAnchorZ = safeZ;
            tracker.elevatedGroundStationarySince = nowMs;
          }
        } else {
          const anchorDist = Math.hypot(safeX - anchorX, safeZ - anchorZ);
          if (anchorDist >= 0.15) {
            if (trackAirborne) {
              tracker.elevatedGroundAnchorX = safeX;
              tracker.elevatedGroundAnchorZ = safeZ;
              tracker.elevatedGroundStationarySince = nowMs;
            }
          } else if (nowMs - statSince >= 250) {
            latchElevated = true;
          }
        }
      }
      if (!latchElevated) {
        const elSince = tracker.elevatedGroundSince !== null ? tracker.elevatedGroundSince : nowMs;
        const wasTrackingElevated =
          (tracker.prevGroundY !== null && tracker.prevGroundY > 2.2) ||
          tracker.elevatedGroundSince !== null;
        const nextDist = wasTrackingElevated ? (tracker.elevatedGroundDist || 0) + (dxz || 0) : 0;
        if (trackAirborne) {
          if (tracker.elevatedGroundSince === null) tracker.elevatedGroundSince = elSince;
          tracker.elevatedGroundDist = nextDist;
        }
        if (nowMs - elSince > 5000 || nextDist > 16.0) {
          latchElevated = true;
        }
      }
      if (latchElevated) {
        if (trackAirborne) {
          tracker.elevatedGroundLatched = true;
          tracker.elevatedGroundCooldownUntil = nowMs + 1000;
        }
        effectiveGroundY = 0;
        return latchHoverClamp();
      }
    } else {
      if (effectiveGroundY > 2.2 && (tracker.elevatedGroundLatched || nowMs < (tracker.elevatedGroundCooldownUntil || 0))) {
        effectiveGroundY = 0;
      }
      const hasElevatedState =
        tracker.elevatedGroundSince !== null ||
        tracker.elevatedGroundLatched ||
        tracker.elevatedGroundEnteredFromBelow ||
        tracker.elevatedFromFlatEntry ||
        tracker.elevatedFromLowVy ||
        (tracker.elevatedGroundDist || 0) > 0;
      if (effectiveGroundY <= 0.1) {
        if (trackAirborne && hasElevatedState) {
          const isBallisticExit = clampedY > effectiveGroundY + 0.4 && safeVy >= 3.0;
          if (
            tracker.elevatedGroundLatched ||
            (tracker.elevatedGroundSince !== null && !tracker.wasBallistic && !isBallisticExit) ||
            tracker.elevatedFromFlatEntry ||
            tracker.elevatedFromLowVy
          ) {
            tracker.elevatedGroundCooldownUntil = Math.max(tracker.elevatedGroundCooldownUntil || 0, nowMs + 1000);
          }
          tracker.elevatedGroundSince = null;
          tracker.elevatedGroundDist = 0;
          tracker.elevatedGroundStationarySince = null;
          tracker.elevatedGroundAnchorX = null;
          tracker.elevatedGroundAnchorZ = null;
          tracker.elevatedGroundExitSince = null;
          tracker.elevatedGroundLatched = false;
          tracker.elevatedGroundEnteredFromBelow = false;
          tracker.elevatedFromFlatEntry = false;
          tracker.elevatedFromLowVy = false;
          tracker.elevatedFromSubSugarVy = false;
        }
      } else if (effectiveGroundY <= 2.2 && hasElevatedState) {
        const exitSince = tracker.elevatedGroundExitSince !== null ? tracker.elevatedGroundExitSince : nowMs;
        const nextDist = (tracker.elevatedGroundDist || 0) + (dxz || 0);
        if (trackAirborne) {
          if (tracker.elevatedGroundExitSince === null) tracker.elevatedGroundExitSince = exitSince;
          tracker.elevatedGroundDist = nextDist;
        }
        if (nowMs - exitSince >= 400) {
          if (trackAirborne) {
            if (tracker.elevatedGroundSince !== null || tracker.elevatedGroundLatched) {
              tracker.elevatedGroundCooldownUntil = Math.max(tracker.elevatedGroundCooldownUntil || 0, nowMs + 1000);
            }
            tracker.elevatedGroundSince = null;
            tracker.elevatedGroundDist = 0;
            tracker.elevatedGroundStationarySince = null;
            tracker.elevatedGroundAnchorX = null;
            tracker.elevatedGroundAnchorZ = null;
            tracker.elevatedGroundExitSince = null;
            tracker.elevatedGroundLatched = false;
            tracker.elevatedGroundEnteredFromBelow = false;
            tracker.elevatedFromFlatEntry = false;
            tracker.elevatedFromLowVy = false;
            tracker.elevatedFromSubSugarVy = false;
          }
        } else if (
          tracker.elevatedGroundLatched ||
          nowMs < (tracker.elevatedGroundCooldownUntil || 0) ||
          (tracker.elevatedGroundSince !== null && (nowMs - tracker.elevatedGroundSince > 5000 || nextDist > 16.0))
        ) {
          if (trackAirborne) {
            tracker.elevatedGroundLatched = true;
            tracker.elevatedGroundCooldownUntil = Math.max(tracker.elevatedGroundCooldownUntil || 0, nowMs + 1000);
          }
          effectiveGroundY = 0;
          if (clampedY > 2.2) {
            return latchHoverClamp();
          }
        }
      }
    }

    if (claimedFlying) {
      return latchHoverClamp();
    }
    const onRampSurface =
      effectiveGroundY > 0.001 &&
      !(effectiveGroundY > 2.2 && !tracker.elevatedGroundEnteredFromBelow && safeVy > 8.0 && (tracker.prevY === null || tracker.prevY < effectiveGroundY - 0.3)) &&
      !(effectiveGroundY > 2.2 && safeVy > 30.5) &&
      (clampedY <= effectiveGroundY + 0.05 || (clampedY <= effectiveGroundY + 0.15 && safeVy >= -1.5));
    const onGroundSurface = (clampedY <= effectiveGroundY + 0.4 && Math.abs(safeVy) < 1.5) || onRampSurface;

    if (tracker.hoverClamped) {
      if (effectiveGroundY > (tracker.prevGroundY ?? 0) + 0.5) {
        effectiveGroundY = Math.max(0, tracker.prevGroundY ?? 0);
      }
      if (onGroundSurface && Math.abs(safeVy) < 1.5) {
        if (!trackAirborne) return clampedY;
        if (tracker.groundedSince === null) {
          tracker.groundedSince = nowMs;
        }
        if (nowMs - tracker.groundedSince >= 300) {
          tracker.hoverClamped = false;
          tracker.airborneSince = null;
          tracker.wasBallistic = false;
          tracker.apexStartAt = null;
          tracker.flatCount = 0;
          tracker.oscCount = 0;
          tracker.prevDir = 0;
          tracker.vyFlipCount = 0;
          tracker.negVyMinY = null;
          tracker.posVyMaxY = null;
          tracker.prevY = clampedY;
          tracker.prevVy = safeVy;
          tracker.prevGroundY = effectiveGroundY;
          tracker.prevX = safeX;
          tracker.prevZ = safeZ;
          return clampedY;
        }
        tracker.prevY = clampedY;
        tracker.prevVy = safeVy;
        tracker.prevGroundY = effectiveGroundY;
        tracker.prevX = safeX;
        tracker.prevZ = safeZ;
        return clampedY;
      }
      if (trackAirborne) {
        tracker.groundedSince = null;
        tracker.prevY = effectiveGroundY;
        tracker.prevVy = safeVy;
        tracker.prevGroundY = effectiveGroundY;
        tracker.prevX = safeX;
        tracker.prevZ = safeZ;
      }
      return effectiveGroundY;
    }

    if (onGroundSurface) {
      if (!trackAirborne) return clampedY;
      if (tracker.airborneSince === null) {
        tracker.groundedSince = nowMs;
        tracker.prevY = clampedY;
        tracker.prevVy = safeVy;
        tracker.prevGroundY = effectiveGroundY;
        tracker.prevX = safeX;
        tracker.prevZ = safeZ;
        tracker.flatCount = 0;
        tracker.oscCount = 0;
        tracker.prevDir = 0;
        tracker.vyFlipCount = 0;
        tracker.wasBallistic = false;
        tracker.apexStartAt = null;
        tracker.negVyMinY = null;
        tracker.posVyMaxY = null;
        return clampedY;
      }
      if (tracker.groundedSince === null) {
        tracker.groundedSince = nowMs;
      }
      const teleportDropToGround =
        !onRampSurface &&
        tracker.prevY !== null &&
        tracker.prevY > effectiveGroundY + 2.0 &&
        tracker.prevVy !== null &&
        tracker.prevVy > -1.5 &&
        Math.abs(safeVy) < 1.5;
      if (teleportDropToGround) {
        return latchHoverClamp();
      }
      const genuineGroundTouch =
        clampedY <= effectiveGroundY + 0.35 &&
        tracker.flatCount === 0 &&
        tracker.prevY !== null &&
        tracker.prevY <= effectiveGroundY + 8.5 &&
        !(tracker.prevY > effectiveGroundY + 2.0 && tracker.prevVy !== null && tracker.prevVy > -2.0) &&
        ((Math.abs(safeVy) < 1.5 &&
          (tracker.prevVy === null || tracker.prevVy <= 0 || tracker.prevY <= effectiveGroundY + 0.4)) ||
          (onRampSurface &&
            (tracker.prevVy === null ||
              tracker.prevVy <= 0 ||
              tracker.prevY <= (tracker.prevGroundY ?? effectiveGroundY) + 0.4)));
      if (nowMs - tracker.groundedSince >= 300 || genuineGroundTouch) {
        tracker.airborneSince = null;
        tracker.wasBallistic = false;
        tracker.apexStartAt = null;
        tracker.flatCount = 0;
        tracker.oscCount = 0;
        tracker.prevDir = 0;
        tracker.vyFlipCount = 0;
      }
      tracker.apexStartAt = null;
      tracker.negVyMinY = null;
      tracker.posVyMaxY = null;
      tracker.prevY = clampedY;
      tracker.prevVy = safeVy;
      tracker.prevGroundY = effectiveGroundY;
      tracker.prevX = safeX;
      tracker.prevZ = safeZ;
      return clampedY;
    }

    if (trackAirborne) tracker.groundedSince = null;

    if (trackAirborne && tracker.airborneSince === null) {
      tracker.airborneSince = nowMs;
    }
    const airborneMs = tracker.airborneSince !== null ? nowMs - tracker.airborneSince : 0;

    const nextWasBallistic =
      tracker.wasBallistic ||
      (safeVy >= 3.0 && (tracker.prevY === null || clampedY >= tracker.prevY - 0.05)) ||
      (tracker.prevVy !== null && tracker.prevVy >= 3.0 && tracker.prevY !== null && clampedY >= tracker.prevY - 0.05);
    if (trackAirborne) tracker.wasBallistic = nextWasBallistic;

    const nextNegMin =
      safeVy < -1.0
        ? tracker.negVyMinY === null
          ? clampedY
          : Math.min(tracker.negVyMinY, clampedY)
        : null;
    const nextPosMax =
      safeVy > 1.0
        ? tracker.posVyMaxY === null
          ? clampedY
          : Math.max(tracker.posVyMaxY, clampedY)
        : null;
    if (trackAirborne) {
      tracker.negVyMinY = nextNegMin;
      tracker.posVyMaxY = nextPosMax;
    }

    const isGroundRebound =
      tracker.prevY !== null &&
      tracker.prevVy !== null &&
      clampedY <= effectiveGroundY + 0.05 &&
      tracker.prevVy < 0 &&
      safeVy > 0 &&
      safeVy <= 8.0;

    if (safeVy > 38) {
      return latchHoverClamp();
    }
    let nextVyFlip = tracker.vyFlipCount || 0;
    if (!isGroundRebound && tracker.prevVy !== null && tracker.prevVy < -1.0 && safeVy > 1.0) {
      if (safeVy - tracker.prevVy > 36 || nextVyFlip >= 1) {
        return latchHoverClamp();
      }
      nextVyFlip += 1;
    }
    if (trackAirborne) tracker.vyFlipCount = nextVyFlip;
    const effPrevVy = tracker.prevVy !== null && tracker.prevVy > 0 ? Math.min(35, tracker.prevVy) : 0;
    const apexHeadroom =
      effPrevVy > 0
        ? (effPrevVy * effPrevVy) / (2 * 38 * gravityMult) + 0.2
        : 0.15;
    const antiGravity =
      (safeVy < -1.0 &&
        tracker.prevY !== null &&
        (clampedY > tracker.prevY + apexHeadroom || (nextNegMin !== null && clampedY > nextNegMin + 0.15))) ||
      (safeVy > 1.0 &&
        clampedY > effectiveGroundY + 0.4 &&
        tracker.prevY !== null &&
        ((tracker.prevVy !== null && tracker.prevVy >= 0 && clampedY < tracker.prevY - 0.15) ||
          (nextPosMax !== null && clampedY < nextPosMax - 0.15)));
    if (antiGravity) {
      return latchHoverClamp();
    }

    let nextOsc = tracker.oscCount;
    let nextDir = tracker.prevDir;
    if (isGroundRebound) {
      nextOsc = 0;
      nextDir = 0;
    } else {
      const dy = tracker.prevY !== null ? clampedY - tracker.prevY : 0;
      const dir = dy > 0.05 ? 1 : dy < -0.05 ? -1 : 0;
      if (dir !== 0) {
        if (nextDir !== 0 && dir !== nextDir) {
          nextOsc += 1;
        }
        nextDir = dir;
      }
    }
    if (trackAirborne) {
      tracker.oscCount = nextOsc;
      tracker.prevDir = nextDir;
    }
    if (nextOsc >= 2) {
      return latchHoverClamp();
    }

    const prevOnGroundSurface =
      tracker.prevGroundY !== null &&
      tracker.prevY !== null &&
      tracker.prevY <= tracker.prevGroundY + 0.4;
    const prevOnRampSurface =
      prevOnGroundSurface && tracker.prevGroundY > 0.001;
    const ledgeRollOff =
      !nextWasBallistic &&
      safeVy < 0 &&
      prevOnGroundSurface &&
      (tracker.prevGroundY > effectiveGroundY + 0.2 || clampedY <= effectiveGroundY + 2.0) &&
      tracker.prevVy !== null &&
      tracker.prevVy <= 0 &&
      clampedY <= tracker.prevY &&
      tracker.prevVy - safeVy >=
        Math.max(
          0.01,
          38 * gravityMult * (Math.max(0, (tracker.prevY - clampedY) - Math.max(0, tracker.prevGroundY - effectiveGroundY)) / Math.max(0.2, Math.abs(safeVy))) * 0.4
        );
    const effBallistic = nextWasBallistic || ledgeRollOff;
    if (trackAirborne && ledgeRollOff) tracker.wasBallistic = true;

    const prevFlatGroundSurface =
      prevOnGroundSurface &&
      !prevOnRampSurface &&
      tracker.prevVy !== null &&
      tracker.prevVy <= 0;
    const hasRampCrossDistance =
      tracker.prevX !== null &&
      tracker.prevZ !== null &&
      safeX !== null &&
      safeZ !== null &&
      Math.hypot(safeX - tracker.prevX, safeZ - tracker.prevZ) >= 12.0;
    const flatRampSkipAllowed =
      prevFlatGroundSurface &&
      (onRampSurface || (hasRampCrossDistance && nowMs >= (tracker.flatSkipCooldownUntil || 0))) &&
      clampedY <= (tracker.prevGroundY ?? 0) + 5.75 &&
      safeVy >= 12.0 &&
      safeVy <= 34.35 &&
      (clampedY <= 4.64 || safeVy <= 33.25);
    const lipBoost = isRunner ? 4.5 : 0;
    const maxPossibleRampVy = 30.0 + lipBoost;
    const maxRampEnergy = 5.0 + (maxPossibleRampVy * maxPossibleRampVy) / (2 * 38 * gravityMult) + 0.15;
    const curEnergy = clampedY + (Math.max(0, safeVy) * Math.max(0, safeVy)) / (2 * 38 * gravityMult);
    const prevGy = tracker.prevGroundY ?? 0;
    const remRampH = Math.max(0, 5.0 - prevGy);
    const sugarGainPossible =
      remRampH > 0.05 &&
      !prevElevatedFromLowVy &&
      !prevElevatedFromSubSugarVy &&
      (!prevElevatedFromFlat || (remRampH >= 1.4 && dxz !== null && dxz >= 14.5));
    const rampMaxExitVy = Math.min(
      maxPossibleRampVy,
      sugarGainPossible ? maxPossibleRampVy : Math.max(1.5, tracker.prevVy ?? 0) + lipBoost
    );
    const enforceRampLaunchBounds = prevGy > 2.2 || clampedY > prevGy + 0.5 || safeVy > 8.0;
    const prevLowRampLaunch =
      prevGy <= 2.2 &&
      !onGroundSurface &&
      clampedY > effectiveGroundY + 0.4 &&
      (clampedY > prevGy + 0.5 || safeVy > 8.0);
    const validPrevOnRamp =
      prevOnRampSurface &&
      !(tracker.prevVy !== null && tracker.prevVy <= 2.0 && safeVy > 8.0) &&
      !(prevGy > 2.2 && !prevElevatedEnteredFromBelow && safeVy > 5.0) &&
      !(enforceRampLaunchBounds && curEnergy > maxRampEnergy) &&
      !(enforceRampLaunchBounds && safeVy > (prevGy > 2.2 ? rampMaxExitVy : maxPossibleRampVy) + 0.25) &&
      !(
        prevLowRampLaunch &&
        (nowMs < (tracker.flatSkipCooldownUntil || 0) ||
          (prevGy <= 0.5 ? dxz === null || dxz < 12.0 : dxz === null || dxz < 7.0) ||
          (tracker.prevVy !== null && tracker.prevVy < 5.0))
      );
    const prevGroundSurface = validPrevOnRamp || prevFlatGroundSurface;
    const maxRampClimbReach = dxz !== null ? Math.min(5.0, prevGy + dxz * 0.36) : prevGy;
    const baseY = validPrevOnRamp ? Math.max(tracker.prevY, maxRampClimbReach) : tracker.prevY;
    const maxExitVy = prevGroundSurface
      ? validPrevOnRamp && enforceRampLaunchBounds && tracker.prevVy !== null
        ? prevGy > 2.2
          ? rampMaxExitVy
          : maxPossibleRampVy
        : Math.min(35, Math.max(1.5, safeVy) + 38 * gravityMult * 0.35)
      : Math.min(35, tracker.prevVy ?? 0);
    const upwardHeightTol =
      (prevFlatGroundSurface && safeVy > 1.5) || (validPrevOnRamp && enforceRampLaunchBounds) ? 0.1 : 0.5;
    const rawUpwardEnergyViolation =
      tracker.prevY !== null &&
      tracker.prevVy !== null &&
      (prevOnGroundSurface || prevGroundSurface || tracker.prevVy > 0) &&
      clampedY > baseY + upwardHeightTol &&
      (prevOnGroundSurface
        ? true
        : (Math.abs(safeVy) < 1.5 || tracker.prevY <= (tracker.prevGroundY ?? 0) + 0.4)) &&
      maxExitVy * maxExitVy - Math.max(0, safeVy) * Math.max(0, safeVy) <
        2 * 38 * gravityMult * (clampedY - baseY) * 0.90 - 1.5;
    const upwardEnergyViolation = rawUpwardEnergyViolation && !flatRampSkipAllowed;
    if (
      trackAirborne &&
      !upwardEnergyViolation &&
      ((rawUpwardEnergyViolation && flatRampSkipAllowed && !onRampSurface) ||
        (validPrevOnRamp && prevLowRampLaunch))
    ) {
      tracker.flatSkipCooldownUntil = nowMs + 1000;
    }
    const downwardApexDrop =
      tracker.prevY !== null &&
      tracker.prevVy !== null &&
      tracker.prevVy <= 0 &&
      clampedY < tracker.prevY - 1.0 &&
      Math.abs(safeVy) < 1.5;
    if (upwardEnergyViolation || downwardApexDrop) {
      return latchHoverClamp();
    }

    let inBallisticApex = false;
    if (Math.abs(safeVy) < 1.5) {
      if (effBallistic && clampedY <= effectiveGroundY + 45.0) {
        const apexStart = tracker.apexStartAt !== null ? tracker.apexStartAt : nowMs;
        if (trackAirborne && tracker.apexStartAt === null) {
          tracker.apexStartAt = apexStart;
        }
        if (nowMs - apexStart <= maxApexMs) {
          inBallisticApex = true;
        } else {
          return latchHoverClamp();
        }
      } else {
        return latchHoverClamp();
      }
    } else if (trackAirborne) {
      tracker.apexStartAt = null;
    }

    const absDy = tracker.prevY !== null ? Math.abs(clampedY - tracker.prevY) : Infinity;
    const avgVy =
      tracker.prevVy !== null
        ? (Math.abs(tracker.prevVy) + Math.abs(safeVy)) * 0.5
        : Math.abs(safeVy);
    const impliedDt = absDy / Math.max(1.0, avgVy);
    const minExpectedDv = Math.max(0.015, Math.min(25.0, 38 * gravityMult * impliedDt * 0.4));
    const notDecelerating = tracker.prevVy !== null && tracker.prevVy - safeVy < minExpectedDv;
    const sameSign =
      tracker.prevVy !== null &&
      ((tracker.prevVy > 1.5 && safeVy > 1.5) || (tracker.prevVy < -1.5 && safeVy < -1.5));
    const upperDt = sameSign
      ? (absDy + 0.01) / Math.max(1.0, Math.min(Math.abs(tracker.prevVy), Math.abs(safeVy)))
      : Infinity;
    const dv = tracker.prevVy !== null ? tracker.prevVy - safeVy : 0;
    const prevWasAirborne =
      tracker.prevY !== null &&
      tracker.prevGroundY !== null &&
      tracker.prevY > tracker.prevGroundY + 0.4;
    const energyViolation =
      sameSign &&
      prevWasAirborne &&
      absDy >= 0.5 &&
      (safeVy > 1.5
        ? tracker.prevVy * tracker.prevVy - safeVy * safeVy <
          2 * 38 * gravityMult * absDy * 0.90 - 1.5
        : safeVy * safeVy - tracker.prevVy * tracker.prevVy <
          2 * 38 * gravityMult * absDy * 0.80 - 2.0);
    const implausiblyTinyStep =
      sameSign &&
      (upperDt < 0.0025 ||
        dv > Math.max(0.12, 38 * gravityMult * upperDt * 2.5) ||
        energyViolation ||
        (absDy < 0.008 && Math.abs(safeVy) >= 2.8 && Math.abs(tracker.prevVy) >= 2.8 && clampedY < 44.9));
    const rampTransition =
      prevOnRampSurface &&
      tracker.prevVy !== null &&
      safeVy > tracker.prevVy &&
      clampedY > tracker.prevY;
    const isFlat =
      !isGroundRebound &&
      !inBallisticApex &&
      !rampTransition &&
      tracker.prevY !== null &&
      ((absDy < 0.004 && Math.abs(dv) < 0.5) || notDecelerating || implausiblyTinyStep);
    const nextFlat = trackAirborne ? (isFlat ? tracker.flatCount + 1 : 0) : tracker.flatCount;
    if (trackAirborne) tracker.flatCount = nextFlat;
    if ((clampedY > effectiveGroundY + 2.5 && airborneMs > maxAirborneMs) || nextFlat >= 2) {
      return latchHoverClamp();
    }

    if (trackAirborne) {
      tracker.prevY = clampedY;
      tracker.prevVy = safeVy;
      tracker.prevGroundY = effectiveGroundY;
      tracker.prevX = safeX;
      tracker.prevZ = safeZ;
    }
    return clampedY;
  }

  _isValidCloudNukeTarget(targetId, senderId) {
    const tId = typeof targetId === 'string' ? targetId.trim() : '';
    if (!tId || (senderId && tId === String(senderId))) return false;
    if (this._isParticipantEliminated(tId)) return false;
    if (this._isClientMatchActive()) {
      if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
        const tPart = this._cloudHostRoom.match.participants?.get(tId);
        return Boolean(tPart && tPart.alive !== false);
      }
      if (this._matchRoster?.size > 0) {
        const tEntry = this._matchRoster.get(tId);
        return Boolean(tEntry && tEntry.alive !== false);
      }
      if (Array.isArray(this.roomState?.players)) {
        const rp = this.roomState.players.find((p) => p && p.id === tId);
        return Boolean(rp && rp.alive !== false);
      }
      return false;
    }
    if (this.isHost && this._cloudHostRoom) {
      return Boolean(this._cloudHostRoom.members?.has(tId));
    }
    if (Array.isArray(this.roomState?.players)) {
      return this.roomState.players.some((p) => p && p.id === tId);
    }
    return false;
  }

  _isSenderAllowedAbility(playerId, abilityId, isLocalSender = false) {
    if (playerId && this._isParticipantEliminated(playerId)) {
      return false;
    }
    if (
      abilityId !== 'cop_missile' &&
      abilityId !== 'cop_siren_surge' &&
      abilityId !== 'cop_surge'
    ) {
      return true;
    }
    const roomSettings = this._cloudHostRoom?.settings || this.roomState?.settings || {};
    const rules = roomSettings.lobbyRules || {};
    const hostId = this._cloudHostRoom?.hostId || this.roomState?.hostId || null;
    const isSenderHost = Boolean(hostId && playerId === hostId) || (isLocalSender && this.isHost);

    const matchPart = playerId ? this._cloudHostRoom?.match?.participants?.get(playerId) : null;
    const matchRosterEntry = playerId ? this._matchRoster?.get(playerId) : null;
    const memberProf = playerId ? this._cloudHostRoom?.members?.get(playerId)?.profile : null;
    const rosterEntry = playerId ? this.roomState?.players?.find((p) => p.id === playerId) : null;
    const snapLatest = playerId ? this.remoteSnapshots.get(playerId)?.latest : null;
    const localProf = isLocalSender ? this._lastProfile : null;

    if (this._isClientMatchActive()) {
      if (this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
        if (!playerId || !this._cloudHostRoom.match.participants?.has(playerId)) return false;
      } else if (this._matchRoster?.size > 0) {
        if (!playerId || !this._matchRoster.has(playerId)) return false;
      }
    }

    const knownProfile =
      matchPart || matchRosterEntry || memberProf || rosterEntry || localProf || snapLatest;
    if (!knownProfile) {
      if (this.roomState || this._cloudHostRoom) return false;
      return true;
    }

    const rawRole =
      matchPart?.playerRole ||
      matchRosterEntry?.playerRole ||
      memberProf?.playerRole ||
      rosterEntry?.playerRole ||
      localProf?.playerRole ||
      snapLatest?.playerRole ||
      'runner';
    const effectiveRole =
      rules.allowPlayerCops === false && !isSenderHost
        ? 'runner'
        : rawRole === 'cop'
          ? 'cop'
          : 'runner';
    const rawCopVeh =
      matchPart?.copVehicleId ||
      matchRosterEntry?.copVehicleId ||
      memberProf?.copVehicleId ||
      rosterEntry?.copVehicleId ||
      localProf?.copVehicleId ||
      snapLatest?.copVehicleId ||
      'cop_heli';
    const effectiveCopVeh = VALID_CLOUD_COP_IDS.has(rawCopVeh) ? rawCopVeh : 'cop_heli';

    if (abilityId === 'cop_missile') {
      return effectiveRole === 'cop' && (effectiveCopVeh === 'cop_heli' || effectiveCopVeh === 'cop_tank');
    }
    return effectiveRole === 'cop' && (effectiveCopVeh === 'cop_cruiser' || effectiveCopVeh === 'cop_swat');
  }

  _computeCloudStandings(room, preferredWinnerTeam = null) {
    if (!room?.match) return [];
    const elapsedSec = Math.max(0, (Date.now() - room.match.liveStartAt) / 1000);
    const list = Array.from(room.match.participants.values()).map((p) => ({
      ...p,
      survivalTime: Number(
        clampNum(p.alive ? Math.max(p.survivalTime || 0, elapsedSec) : p.survivalTime || 0, 0, 86400, 0).toFixed(2)
      ),
    }));
    list.sort((a, b) => {
      if (preferredWinnerTeam) {
        const aWin = (a.playerRole === 'cop' ? 'cop' : 'runner') === preferredWinnerTeam;
        const bWin = (b.playerRole === 'cop' ? 'cop' : 'runner') === preferredWinnerTeam;
        if (aWin !== bWin) return aWin ? -1 : 1;
      }
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (preferredWinnerTeam === 'cop' && (b.copsWrecked || 0) !== (a.copsWrecked || 0)) {
        return (b.copsWrecked || 0) - (a.copsWrecked || 0);
      }
      if (Math.abs(b.survivalTime - a.survivalTime) > 0.001) return b.survivalTime - a.survivalTime;
      return (b.score || 0) - (a.score || 0);
    });
    return list.map((p, idx) => ({
      rank: idx + 1,
      winner: idx === 0,
      crowned: idx === 0,
      id: p.id,
      playerId: p.id,
      name: p.name,
      playerRole: p.playerRole || 'runner',
      copVehicleId: p.copVehicleId || 'cop_heli',
      alive: p.alive,
      survivalTime: Number(clampNum(p.survivalTime, 0, 86400, 0).toFixed(2)),
      score: Math.round(clampNum(p.score, 0, 10000000, 0)),
      copsWrecked: Math.round(clampNum(p.copsWrecked, 0, 100000, 0)),
      eliminatedReason: p.eliminatedReason,
      killerName: p.killerName,
      killerId: p.killerId || null,
    }));
  }

  _evaluateCloudMatchEnd(room) {
    if (!room?.match || room.match.finished) return;
    const participants = Array.from(room.match.participants.values());
    const total = participants.length;
    if (total === 0) return;
    const alive = participants.filter((p) => p.alive);
    const isTeamVsMatch = Boolean(room.match.isTeamVsMatch);

    let shouldFinish = false;
    let winnerTeam = null;
    if (isTeamVsMatch) {
      const aliveRunners = alive.filter((p) => p.playerRole !== 'cop');
      const aliveCops = alive.filter((p) => p.playerRole === 'cop');
      if (aliveRunners.length === 0 || aliveCops.length === 0) {
        shouldFinish = true;
        winnerTeam = aliveRunners.length === 0 && aliveCops.length > 0 ? 'cop' : 'runner';
      }
    } else {
      shouldFinish = (total >= 2 && alive.length <= 1) || alive.length === 0;
    }
    if (!shouldFinish) return;

    const maxElim = participants
      .filter((p) => !p.alive)
      .reduce((mx, p) => Math.max(mx, p.survivalTime || 0), 0);
    const elapsed = Math.max(0, (Date.now() - room.match.liveStartAt) / 1000);
    for (const survivor of alive) {
      survivor.survivalTime = clampNum(
        Math.max(survivor.survivalTime || 0, elapsed, maxElim + 0.05),
        0,
        86400,
        0
      );
    }

    room.match.finished = true;
    room.state = 'results';
    const standings = this._computeCloudStandings(room, winnerTeam);
    const winner = standings[0] || null;
    const msg = {
      type: 'match_results',
      code: room.code,
      roomCode: room.code,
      winnerId: winner ? winner.id : null,
      winnerName: winner ? winner.name : null,
      winnerTeam,
      standings,
      leaderboard: standings,
    };
    this._publishCloud(room.code, { env: 'h2c', from: room.hostId, msg });
    this._handleServerMessage(msg);
  }

  _broadcastCloudFromHost(room, msg, targetId = null) {
    this._publishCloud(room.code, { env: 'h2c', from: room.hostId, targetId, msg });
    if (!targetId || targetId === this.playerId) {
      this._handleServerMessage(msg);
    }
  }

  async _sendCloudCommand(obj) {
    if (!obj || typeof obj !== 'object') return;
    switch (obj.type) {
      case 'leave_room': {
        const oldCode = this._lastCloudCode;
        this._clearJoinTimers();
        if (oldCode && this.mqtt?.connected) {
          this._publishCloud(oldCode, { env: 'c2h', from: this.playerId, cmd: { type: 'leave_room' } });
        }
        if (this._cloudHostRoom?.match?.countdownTimer) {
          clearTimeout(this._cloudHostRoom.match.countdownTimer);
        }
        this._cloudHostRoom = null;
        this._lastCloudCode = null;
        break;
      }

      case 'update_profile': {
        if (!this.roomCode) return;
        const matchActive = this._isClientMatchActive();
        const safePatch = isPlainObject(obj.profile) ? { ...obj.profile } : {};
        if (matchActive) {
          delete safePatch.playerRole;
          delete safePatch.copVehicleId;
        }
        if (this.isHost && this._cloudHostRoom) {
          const me = this._cloudHostRoom.members.get(this.playerId);
          if (me) {
            const prevAv = me.profile.avatarDataUrl;
            me.profile = sanitizeCloudProfile({ ...me.profile, ...safePatch }, me.profile.name);
            me.profile.avatarId = `net_${this.playerId}`;
            if (me.profile.avatarDataUrl && me.profile.avatarDataUrl !== prevAv) {
              this._cloudAvatarBook.set(this.playerId, me.profile.avatarDataUrl);
              this._broadcastCloudFromHost(this._cloudHostRoom, {
                type: 'avatar_sync',
                playerId: this.playerId,
                avatarId: me.profile.avatarId,
                avatarDataUrl: me.profile.avatarDataUrl,
              });
            }
            const st = this._serializeCloudRoom(this._cloudHostRoom);
            this._broadcastCloudFromHost(this._cloudHostRoom, st);
          }
        } else {
          this._publishCloud(this.roomCode, {
            env: 'c2h',
            from: this.playerId,
            cmd: { type: 'update_profile', profile: safePatch },
          });
        }
        break;
      }

      case 'kick_player': {
        if (!this.isHost || !this._cloudHostRoom) return;
        const targetId = String(obj.targetId || '');
        if (!targetId || targetId === this.playerId) return;
        if (this._cloudHostRoom.members.has(targetId)) {
          const kickedMember = this._cloudHostRoom.members.get(targetId);
          const hadVoice = Boolean(kickedMember?.voiceState);
          this._cloudHostRoom.members.delete(targetId);
          this._broadcastCloudFromHost(
            this._cloudHostRoom,
            { type: 'kicked', message: 'Removed from lobby by Lobby Manager.' },
            targetId
          );
          if (hadVoice) {
            this._broadcastCloudFromHost(this._cloudHostRoom, {
              type: 'voice_state',
              playerId: targetId,
              joined: false,
              micMuted: true,
              speaking: false,
              carStereoActive: false,
              trackMap: null,
              left: true,
            });
          }
          this._broadcastCloudFromHost(this._cloudHostRoom, this._serializeCloudRoom(this._cloudHostRoom));
        }
        break;
      }

      case 'update_room_settings': {
        if (this.isHost && this._cloudHostRoom) {
          const rawPatch = isPlainObject(obj.settings) ? obj.settings : obj;
          this._cloudHostRoom.settings = sanitizeCloudRoomSettings(
            this._cloudHostRoom.settings,
            rawPatch
          );
          this._broadcastCloudFromHost(this._cloudHostRoom, {
            type: 'room_settings_updated',
            code: this._cloudHostRoom.code,
            roomCode: this._cloudHostRoom.code,
            settings: this._cloudHostRoom.settings,
          });
          this._broadcastCloudFromHost(this._cloudHostRoom, this._serializeCloudRoom(this._cloudHostRoom));
        }
        break;
      }

      case 'start_match': {
        if (!this.isHost || !this._cloudHostRoom) return;
        const room = this._cloudHostRoom;
        if (room.match?.countdownTimer) clearTimeout(room.match.countdownTimer);
        const rawSeed =
          obj.seed !== undefined && obj.seed !== null && obj.seed !== ''
            ? Number(obj.seed)
            : NaN;
        const parsedSeed = Number.isFinite(rawSeed) ? Math.floor(Math.abs(rawSeed)) : 0;
        const candidateSeed =
          parsedSeed > 0
            ? Math.min(2147483647, parsedSeed)
            : Math.floor(100000 + Math.random() * 900000);
        room.settings = sanitizeCloudRoomSettings(room.settings, { worldSeed: candidateSeed });
        const seed = room.settings.worldSeed;
        room.state = 'countdown';
        this._eliminatedIds.clear();
        this._remoteAirborneState.clear();

        const participants = new Map();
        const serialized = this._serializeCloudRoom(room);
        let initialRunners = 0;
        let initialCops = 0;
        for (const p of serialized.players) {
          if (p.playerRole === 'cop') initialCops++;
          else initialRunners++;
          participants.set(p.id, {
            id: p.id,
            name: p.name,
            spawnIndex: p.spawnIndex,
            playerRole: p.playerRole || 'runner',
            copVehicleId: p.copVehicleId || 'cop_heli',
            alive: true,
            survivalTime: 0,
            score: 0,
            copsWrecked: 0,
            eliminatedReason: null,
            killerName: null,
            killerId: null,
          });
        }

        const countdownSec = 3;
        const now = Date.now();
        const startAt = now + countdownSec * 1000;
        room.match = {
          seed,
          liveStartAt: startAt,
          finished: false,
          isTeamVsMatch: initialRunners >= 1 && initialCops >= 1,
          participants,
          countdownTimer: setTimeout(() => {
            if (room.state === 'countdown' && room.match && !room.match.finished) {
              room.state = 'playing';
              room.match.liveStartAt = Date.now();
              this._broadcastCloudFromHost(room, {
                type: 'match_start',
                code: room.code,
                roomCode: room.code,
                seed,
                settings: room.settings,
                players: serialized.players,
              });
            }
          }, countdownSec * 1000),
        };

        this._broadcastCloudFromHost(room, {
          type: 'match_countdown',
          code: room.code,
          roomCode: room.code,
          seed,
          countdown: countdownSec,
          countdownSec,
          startAt,
          settings: room.settings,
          players: serialized.players,
        });
        break;
      }

      case 'player_state': {
        if (!this.roomCode) return;
        if (this._isClientMatchActive()) {
          if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
            if (!this._cloudHostRoom.match.participants?.has(this.playerId)) return;
          } else if (this._matchRoster?.size > 0 && !this._matchRoster.has(this.playerId)) {
            return;
          }
        }
        const rawSt = isPlainObject(obj.state) ? obj.state : {};
        const cleanOut = this._sanitizeRemotePlayerState(this.playerId, rawSt);
        this._lastLocalPos = { x: cleanOut.x, z: cleanOut.z };
        if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
          const part = this._cloudHostRoom.match.participants.get(this.playerId);
          if (part && part.alive) {
            const { maxAllowed } = this._getCloudMatchMaxSurvival(this._cloudHostRoom);
            part.survivalTime = clampNum(
              Math.max(part.survivalTime, cleanOut.survivalTime),
              0,
              maxAllowed,
              0
            );
            part.score = cleanOut.score;
            part.copsWrecked = cleanOut.copsWrecked;
          }
        }
        this._publishCloud(this.roomCode, {
          env: 'peer',
          from: this.playerId,
          msg: { type: 'player_state', playerId: this.playerId, state: cleanOut },
        });
        break;
      }

      case 'ability_event': {
        if (!this.roomCode) return;
        if (this._isParticipantEliminated(this.playerId)) return;
        if (this._isClientMatchActive()) {
          if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
            const part = this._cloudHostRoom.match.participants?.get(this.playerId);
            if (!part || part.alive === false) return;
          } else if (this._matchRoster?.size > 0) {
            const entry = this._matchRoster.get(this.playerId);
            if (!entry || entry.alive === false) return;
          }
        }
        const evPayload = sanitizeAbilityEventPayload(obj.event);
        if (!evPayload) return;
        const roomSettings = this.isHost ? this._cloudHostRoom?.settings : this.roomState?.settings;
        if (!isAbilityEnabledForEvent(roomSettings, evPayload)) return;
        const evId = evPayload.abilityId || evPayload.kind || evPayload.type;
        if (evId === 'tactical_nuke') {
          const tId = typeof evPayload.targetId === 'string' ? evPayload.targetId.trim() : '';
          if (!this._isValidCloudNukeTarget(tId, this.playerId)) return;
          const tPos = this._getSenderRefPos(tId, false);
          this._recentNukeTargets?.set(this.playerId, { targetId: tId, x: tPos.x, z: tPos.z, at: Date.now() });
        }
        if (!this._isSenderAllowedAbility(this.playerId, evId, true)) return;
        const rosterMe = this.roomState?.players?.find((p) => p.id === this.playerId);
        if (evId === 'cop_missile') {
          const matchPart = this._cloudHostRoom?.match?.participants?.get(this.playerId);
          const matchRosterEntry = this._matchRoster.get(this.playerId);
          const memberProf = this._cloudHostRoom?.members?.get(this.playerId)?.profile;
          const copVeh =
            matchPart?.copVehicleId ||
            matchRosterEntry?.copVehicleId ||
            memberProf?.copVehicleId ||
            rosterMe?.copVehicleId ||
            this._lastProfile?.copVehicleId;
          if (copVeh === 'cop_tank' || copVeh === 'cop_heli') {
            evPayload.sourceUnit = copVeh === 'cop_tank' ? 'tank' : 'heli';
          }
        }
        const ownerName =
          this._cloudHostRoom?.members?.get(this.playerId)?.profile?.name ||
          rosterMe?.name ||
          this._lastProfile?.name ||
          'Player';
        this._publishCloud(this.roomCode, {
          env: 'peer',
          from: this.playerId,
          msg: {
            type: 'ability_event',
            playerId: this.playerId,
            playerName: ownerName,
            event: {
              ...evPayload,
              playerId: this.playerId,
              ownerName,
            },
          },
        });
        break;
      }

      case 'pvp_bump': {
        if (!this.roomCode) return;
        if (this._isParticipantEliminated(this.playerId)) return;
        if (this._isClientMatchActive()) {
          if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
            const part = this._cloudHostRoom.match.participants?.get(this.playerId);
            if (!part || part.alive === false) return;
          } else if (this._matchRoster?.size > 0) {
            const entry = this._matchRoster.get(this.playerId);
            if (!entry || entry.alive === false) return;
          }
        }
        const roomSettings = this.isHost ? this._cloudHostRoom?.settings : this.roomState?.settings;
        if (roomSettings?.lobbyRules?.pvpEnabled === false) return;
        const targetId = typeof obj.targetId === 'string' ? obj.targetId.trim().slice(0, 48) : '';
        if (!targetId || targetId === String(this.playerId)) return;
        if (this._isClientMatchActive()) {
          if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
            const tPart = this._cloudHostRoom.match.participants?.get(targetId);
            if (!tPart || tPart.alive === false) return;
          } else if (this._matchRoster?.size > 0) {
            const tEntry = this._matchRoster.get(targetId);
            if (!tEntry || tEntry.alive === false) return;
          }
        }
        const cleanBump = clampPvpBumpPayload(obj);
        if (!cleanBump) return;
        const rosterMe = this.roomState?.players?.find((p) => p.id === this.playerId);
        const fromName =
          this._cloudHostRoom?.members?.get(this.playerId)?.profile?.name ||
          rosterMe?.name ||
          this._lastProfile?.name ||
          obj.fromName ||
          'Player';
        this._publishCloud(this.roomCode, {
          env: 'peer',
          from: this.playerId,
          msg: {
            type: 'pvp_bump',
            fromId: this.playerId,
            fromName: String(fromName).slice(0, 22),
            targetId,
            ...cleanBump,
          },
        });
        break;
      }

      case 'building_damage': {
        if (!this.roomCode) return;
        if (this._isParticipantEliminated(this.playerId)) return;
        if (this._isClientMatchActive()) {
          if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
            const part = this._cloudHostRoom.match.participants?.get(this.playerId);
            if (!part || part.alive === false) return;
          } else if (this._matchRoster?.size > 0) {
            const entry = this._matchRoster.get(this.playerId);
            if (!entry || entry.alive === false) return;
          }
        }
        const roomSettings = this.isHost
          ? this._cloudHostRoom?.settings
          : this.roomState?.settings;
        if (roomSettings && !roomSettings.destructibleBuildingsEnabled) return;
        const clean = sanitizeBuildingDamagePayload(obj);
        if (!clean) return;
        if (!this._isBuildingDamageAllowedInRange(this.playerId, clean, true)) return;
        const rosterMe = this.roomState?.players?.find((p) => p.id === this.playerId);
        const playerName =
          this._cloudHostRoom?.members?.get(this.playerId)?.profile?.name ||
          rosterMe?.name ||
          this._lastProfile?.name ||
          'Player';
        this._publishCloud(this.roomCode, {
          env: 'peer',
          from: this.playerId,
          msg: {
            type: 'building_damage',
            playerId: this.playerId,
            playerName: String(playerName).slice(0, 22),
            ...clean,
          },
        });
        break;
      }

      case 'sound_sync': {
        if (!this.roomCode || !this.isHost || !this._cloudHostRoom) return;
        const room = this._cloudHostRoom;
        const slot = typeof obj.slot === 'string' ? obj.slot : '';
        if (!VALID_CLOUD_SOUND_SLOTS.has(slot)) return;
        const rawDataUrl = obj.dataUrl;
        let cleanDataUrl = null;
        if (rawDataUrl !== null && rawDataUrl !== undefined && rawDataUrl !== '') {
          if (
            typeof rawDataUrl !== 'string' ||
            rawDataUrl.length > MAX_SOUND_DATA_URL_LEN ||
            !SAFE_AUDIO_DATA_URL_RE.test(rawDataUrl)
          ) {
            return;
          }
          cleanDataUrl = rawDataUrl;
        }
        const cleanLabel =
          typeof obj.label === 'string' && obj.label.trim()
            ? obj.label.trim().slice(0, 32)
            : 'Host Sound';
        if (!room.hostSounds) room.hostSounds = new Map();
        if (cleanDataUrl) {
          room.hostSounds.set(slot, { slot, dataUrl: cleanDataUrl, label: cleanLabel });
        } else {
          room.hostSounds.delete(slot);
        }
        const hostName =
          room.members.get(this.playerId)?.profile?.name || this._lastProfile?.name || 'Host';
        this._broadcastCloudFromHost(room, {
          type: 'sound_sync',
          slot,
          dataUrl: cleanDataUrl,
          label: cleanLabel,
          hostName,
        });
        break;
      }

      case 'sound_sync_clear': {
        if (!this.roomCode || !this.isHost || !this._cloudHostRoom) return;
        const room = this._cloudHostRoom;
        if (room.hostSounds) room.hostSounds.clear();
        this._broadcastCloudFromHost(room, {
          type: 'sound_sync_clear',
          code: room.code,
          roomCode: room.code,
        });
        break;
      }

      case 'horn_event': {
        if (!this.roomCode) return;
        if (this._isParticipantEliminated(this.playerId)) return;
        if (this._isClientMatchActive()) {
          if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
            const part = this._cloudHostRoom.match.participants?.get(this.playerId);
            if (!part || part.alive === false) return;
          } else if (this._matchRoster?.size > 0) {
            const entry = this._matchRoster.get(this.playerId);
            if (!entry || entry.alive === false) return;
          }
        }
        const rosterMe = this.roomState?.players?.find((p) => p.id === this.playerId);
        const playerName =
          this._cloudHostRoom?.members?.get(this.playerId)?.profile?.name ||
          rosterMe?.name ||
          this._lastProfile?.name ||
          'Player';
        this._publishCloud(this.roomCode, {
          env: 'peer',
          from: this.playerId,
          msg: {
            type: 'horn_event',
            playerId: this.playerId,
            playerName,
            x: finiteOr(obj.x, 0),
            z: finiteOr(obj.z, 0),
          },
        });
        break;
      }

      case 'player_eliminated': {
        if (!this.roomCode) return;
        if (this.isHost && this._cloudHostRoom) {
          this._handleCloudEliminationOnHost(this._cloudHostRoom, this.playerId, obj);
        } else {
          this._publishCloud(this.roomCode, { env: 'c2h', from: this.playerId, cmd: obj });
        }
        break;
      }

      case 'return_to_lobby': {
        if (!this.roomCode) return;
        if (this.isHost && this._cloudHostRoom) {
          this._handleCloudReturnLobbyOnHost(this._cloudHostRoom, this.playerId);
        } else {
          this._publishCloud(this.roomCode, { env: 'c2h', from: this.playerId, cmd: obj });
        }
        break;
      }

      case 'rtc_signal': {
        if (!this.roomCode) return;
        const targetId = typeof obj.targetId === 'string' ? obj.targetId.trim().slice(0, 64) : '';
        if (!targetId || targetId === String(this.playerId)) return;
        const clean = sanitizeRtcSignalPayload(obj);
        if (!clean) return;
        this._publishCloud(this.roomCode, {
          env: 'peer',
          from: this.playerId,
          targetId,
          msg: {
            type: 'rtc_signal',
            fromId: this.playerId,
            targetId,
            ...clean,
          },
        });
        break;
      }

      case 'voice_state': {
        if (!this.roomCode) return;
        const clean = sanitizeVoiceStatePayload(obj);
        if (this.isHost && this._cloudHostRoom) {
          const me = this._cloudHostRoom.members.get(this.playerId);
          if (me) me.voiceState = clean;
        }
        this._publishCloud(this.roomCode, {
          env: 'peer',
          from: this.playerId,
          msg: {
            type: 'voice_state',
            playerId: this.playerId,
            ...clean,
          },
        });
        break;
      }

      default:
        break;
    }
  }

  _handleCloudEliminationOnHost(room, pid, cmd) {
    if (!room?.match || room.match.finished) return;
    const part = room.match.participants.get(pid);
    if (!part || !part.alive) return;
    const { elapsed, maxAllowed } = this._getCloudMatchMaxSurvival(room);
    const reportedSurvival = clampNum(cmd.survivalTime, 0, maxAllowed, 0);
    const finalSurvival = reportedSurvival > 0
      ? reportedSurvival
      : Math.min(maxAllowed, Math.max(part.survivalTime || 0, elapsed));
    part.alive = false;
    this._eliminatedIds.add(pid);
    const hostSnap = this.remoteSnapshots.get(pid);
    if (hostSnap?.latest) hostSnap.latest.alive = false;
    part.survivalTime = Number(clampNum(finalSurvival, 0, maxAllowed, 0).toFixed(2));
    part.score = Math.round(clampNum(cmd.score, 0, 10000000, part.score || 0));
    part.copsWrecked = Math.round(clampNum(cmd.copsWrecked, 0, 100000, part.copsWrecked || 0));
    const reason =
      cmd.reason === 'nuked' || cmd.isNuke
        ? 'nuked'
        : cmd.reason === 'drowned' || cmd.reason === 'wrecked' || cmd.reason === 'busted'
          ? cmd.reason
          : 'busted';
    const killerName =
      typeof cmd.killerName === 'string' && cmd.killerName.trim()
        ? cmd.killerName.trim().slice(0, 22)
        : null;
    part.eliminatedReason = reason;
    part.killerName = killerName;
    part.killerId =
      typeof cmd.killerId === 'string' && cmd.killerId.trim()
        ? cmd.killerId.trim().slice(0, 48)
        : null;

    const announcement =
      part.eliminatedReason === 'nuked'
        ? part.killerName
          ? `☢️ ${part.killerName} NUKED ${part.name}!`
          : `☢️ ${part.name} was NUKED!`
        : part.killerName
          ? part.eliminatedReason === 'drowned'
            ? `${part.killerName} slammed ${part.name} into the river!`
            : part.eliminatedReason === 'busted'
              ? `${part.killerName} boxed ${part.name} into the cops — BUSTED!`
              : `${part.killerName} wrecked ${part.name}!`
          : part.eliminatedReason === 'drowned'
            ? `${part.name} drowned in the river!`
            : part.eliminatedReason === 'busted'
              ? `${part.name} got BUSTED by the police!`
              : `${part.name} WRECKED out!`;

    this._broadcastCloudFromHost(room, {
      type: 'player_eliminated',
      playerId: pid,
      playerName: part.name,
      reason: part.eliminatedReason,
      killerName: part.killerName,
      killerId: part.killerId,
      announcement,
      survivalTime: part.survivalTime,
      standings: this._computeCloudStandings(room),
    });
    this._evaluateCloudMatchEnd(room);
  }

  _handleCloudReturnLobbyOnHost(room, requesterId) {
    if (room.state !== 'results' && requesterId !== room.hostId) return;
    if (room.match?.countdownTimer) clearTimeout(room.match.countdownTimer);
    room.match = null;
    room.state = 'lobby';
    this._matchRoster.clear();
    this._eliminatedIds.clear();
    this._remoteAirborneState.clear();
    this._broadcastCloudFromHost(room, { type: 'return_to_lobby', code: room.code, roomCode: room.code });
    this._broadcastCloudFromHost(room, this._serializeCloudRoom(room));
  }

  _handleCloudPacket(topic, packet) {
    if (!packet || typeof packet !== 'object') return;

    // 1. Direct 1-hop peer packets (20Hz position, Mario Kart abilities, PvP slams, Horns)
    if (packet.env === 'peer') {
      if (typeof packet.from !== 'string' || packet.from.trim().length === 0 || packet.from === this.playerId) return;
      if (!isPlainObject(packet.msg) || typeof packet.msg.type !== 'string') return;
      if (!CLOUD_PEER_ALLOWED_TYPES.has(packet.msg.type)) return;
      const hostMatchActive =
        this.isHost && this._cloudHostRoom ? this._isCloudHostMatchActive(this._cloudHostRoom) : false;
      const isKnownMember =
        this.isHost && this._cloudHostRoom
          ? this._cloudHostRoom.members.has(packet.from) &&
            (!hostMatchActive || Boolean(this._cloudHostRoom.match?.participants?.has(packet.from)))
          : Boolean(this.roomState?.players?.some((p) => p && p.id === packet.from)) &&
            (!this._isClientMatchActive() ||
              this._matchRoster.size === 0 ||
              this._matchRoster.has(packet.from));
      if (!isKnownMember) return;

      const peerMsg = { ...packet.msg };
      if (peerMsg.type === 'player_state') {
        peerMsg.playerId = packet.from;
        if (isPlainObject(peerMsg.state)) {
          peerMsg.state = { ...peerMsg.state, id: packet.from, playerId: packet.from };
        }
        if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
          const part = this._cloudHostRoom.match.participants.get(packet.from);
          if (part && part.alive) {
            const { maxAllowed } = this._getCloudMatchMaxSurvival(this._cloudHostRoom);
            part.survivalTime = clampNum(
              Math.max(part.survivalTime, clampNum(peerMsg.state?.survivalTime, 0, maxAllowed, 0)),
              0,
              maxAllowed,
              0
            );
            part.score = Math.round(clampNum(peerMsg.state?.score, 0, 10000000, part.score));
            part.copsWrecked = Math.round(clampNum(peerMsg.state?.copsWrecked, 0, 100000, part.copsWrecked));
          }
        }
      } else if (peerMsg.type === 'ability_event') {
        if (this._isParticipantEliminated(packet.from)) return;
        peerMsg.playerId = packet.from;
        if (isPlainObject(peerMsg.event)) {
          peerMsg.event = { ...peerMsg.event, playerId: packet.from };
        }
      } else if (peerMsg.type === 'pvp_bump') {
        if (this._isParticipantEliminated(packet.from)) return;
        peerMsg.fromId = packet.from;
        peerMsg.playerId = packet.from;
      } else if (peerMsg.type === 'building_damage') {
        if (this._isParticipantEliminated(packet.from)) return;
        peerMsg.playerId = packet.from;
      } else if (peerMsg.type === 'horn_event') {
        if (this._isParticipantEliminated(packet.from)) return;
        peerMsg.playerId = packet.from;
      } else if (peerMsg.type === 'rtc_signal') {
        const targetId =
          typeof peerMsg.targetId === 'string'
            ? peerMsg.targetId.trim()
            : typeof packet.targetId === 'string'
              ? packet.targetId.trim()
              : '';
        if (!targetId || targetId !== String(this.playerId)) return;
        peerMsg.fromId = packet.from;
        peerMsg.targetId = targetId;
      } else if (peerMsg.type === 'voice_state') {
        peerMsg.playerId = packet.from;
        if (this.isHost && this._cloudHostRoom) {
          const member = this._cloudHostRoom.members.get(packet.from);
          if (member) member.voiceState = sanitizeVoiceStatePayload(peerMsg);
        }
      }

      this._handleServerMessage(peerMsg);
      return;
    }

    // 2. Host-to-Client room broadcasts
    if (packet.env === 'h2c') {
      if (this.isHost) return; // Host already applied locally
      if (typeof packet.from !== 'string' || packet.from.trim().length === 0) return;
      if (!isPlainObject(packet.msg)) return;
      if (packet.msg.type === 'host_ready') {
        if (!this.roomCode && this._pendingJoinCode && this._pendingJoinProfile) {
          this._publishCloud(this._pendingJoinCode, {
            env: 'c2h',
            from: this.playerId,
            cmd: { type: 'join_room', code: this._pendingJoinCode, profile: this._pendingJoinProfile },
          });
        }
        return;
      }
      if (packet.targetId && packet.targetId !== this.playerId) return;
      if (this.roomState?.hostId && packet.from !== this.roomState.hostId) return;
      if (
        packet.msg.type === 'room_joined' &&
        (!isPlainObject(packet.msg.room) ||
          typeof packet.msg.room.hostId !== 'string' ||
          !packet.msg.room.hostId ||
          packet.from !== packet.msg.room.hostId)
      ) {
        return;
      }
      if (
        !this.roomState?.hostId &&
        packet.msg.type !== 'room_joined' &&
        packet.msg.type !== 'avatar_sync' &&
        packet.msg.type !== 'error'
      ) {
        return;
      }
      if (
        (packet.msg.type === 'sound_sync' || packet.msg.type === 'sound_sync_clear') &&
        !(this.roomState?.hostId && packet.from === this.roomState.hostId)
      ) {
        return;
      }
      if (packet.msg.type === 'room_joined') {
        this._joinAttemptGen++;
        this._clearJoinTimers();
        this._pendingJoinCode = null;
        this._pendingJoinProfile = null;
        this._hostBrokerUrl = this.mqtt?.brokerUrl || null;
        this._installLifecycleHeal();
      }
      this._handleServerMessage(packet.msg);
      if (packet.msg.type === 'room_joined' && this._pendingJoinAvatar) {
        const av = this._pendingJoinAvatar;
        this._pendingJoinAvatar = null;
        this.updateProfile({ avatarDataUrl: av });
      }
      return;
    }

    // 3. Client-to-Host requests (processed ONLY by the Host's phone/browser!)
    if (packet.env === 'c2h' && this.isHost && this._cloudHostRoom) {
      const room = this._cloudHostRoom;
      const fromId = packet.from;
      const cmd = packet.cmd;
      if (typeof fromId !== 'string' || fromId.trim().length === 0 || !isPlainObject(cmd)) return;

      if (cmd.type === 'join_room') {
        if (room.members.size >= 16 && !room.members.has(fromId)) {
          this._broadcastCloudFromHost(
            room,
            { type: 'error', code: 'ROOM_FULL', message: 'Party room is full (max 16 players).' },
            fromId
          );
          return;
        }
        if (this._isCloudHostMatchActive(room) && !room.match?.participants?.has(fromId)) {
          this._broadcastCloudFromHost(
            room,
            {
              type: 'error',
              code: 'MATCH_IN_PROGRESS',
              message: 'Match already in progress in this party room.',
            },
            fromId
          );
          return;
        }
        const prof = sanitizeCloudProfile(cmd.profile || {}, `Player ${room.members.size + 1}`);
        prof.avatarId = `net_${fromId}`;
        if (prof.avatarDataUrl) {
          this._cloudAvatarBook.set(fromId, prof.avatarDataUrl);
          this._broadcastCloudFromHost(room, {
            type: 'avatar_sync',
            playerId: fromId,
            avatarId: prof.avatarId,
            avatarDataUrl: prof.avatarDataUrl,
          });
        }
        room.members.set(fromId, { id: fromId, profile: prof, voiceState: null });
        // Send each existing member's avatar individually (<30KB per packet) to the new joiner
        for (const [eid, em] of room.members.entries()) {
          if (eid !== fromId && em.profile.avatarDataUrl) {
            this._broadcastCloudFromHost(
              room,
              {
                type: 'avatar_sync',
                playerId: eid,
                avatarId: em.profile.avatarId || `net_${eid}`,
                avatarDataUrl: em.profile.avatarDataUrl,
              },
              fromId
            );
          }
        }
        const serialized = this._serializeCloudRoom(room);
        this._broadcastCloudFromHost(room, serialized);
        this._broadcastCloudFromHost(
          room,
          {
            type: 'room_joined',
            code: room.code,
            roomCode: room.code,
            playerId: fromId,
            isHost: false,
            room: this._serializeCloudRoom(room),
          },
          fromId
        );
        if (
          room.settings?.lobbyRules?.shareHostSounds !== false &&
          room.hostSounds &&
          room.hostSounds.size > 0
        ) {
          const hostName = room.members.get(room.hostId)?.profile?.name || 'Host';
          for (const entry of room.hostSounds.values()) {
            this._broadcastCloudFromHost(
              room,
              {
                type: 'sound_sync',
                slot: entry.slot,
                dataUrl: entry.dataUrl,
                label: entry.label,
                hostName,
              },
              fromId
            );
          }
        }
      } else if (cmd.type === 'update_profile') {
        const m = room.members.get(fromId);
        if (m) {
          const matchActive = this._isCloudHostMatchActive(room);
          const rawPatch = isPlainObject(cmd.profile) ? { ...cmd.profile } : {};
          if (matchActive) {
            delete rawPatch.playerRole;
            delete rawPatch.copVehicleId;
          }
          const prevAv = m.profile.avatarDataUrl;
          m.profile = sanitizeCloudProfile({ ...m.profile, ...rawPatch }, m.profile.name);
          m.profile.avatarId = `net_${fromId}`;
          if (m.profile.avatarDataUrl && m.profile.avatarDataUrl !== prevAv) {
            this._cloudAvatarBook.set(fromId, m.profile.avatarDataUrl);
            this._broadcastCloudFromHost(room, {
              type: 'avatar_sync',
              playerId: fromId,
              avatarId: m.profile.avatarId,
              avatarDataUrl: m.profile.avatarDataUrl,
            });
          }
          this._broadcastCloudFromHost(room, this._serializeCloudRoom(room));
        }
      } else if (cmd.type === 'leave_room') {
        const leavingMember = room.members.get(fromId);
        const hadVoice = Boolean(leavingMember?.voiceState);
        room.members.delete(fromId);
        if (room.match && !room.match.finished) {
          this._handleCloudEliminationOnHost(room, fromId, { reason: 'disconnected', survivalTime: 0 });
        }
        if (hadVoice) {
          this._broadcastCloudFromHost(room, {
            type: 'voice_state',
            playerId: fromId,
            joined: false,
            micMuted: true,
            speaking: false,
            carStereoActive: false,
            trackMap: null,
            left: true,
          });
        }
        this._broadcastCloudFromHost(room, this._serializeCloudRoom(room));
      } else if (cmd.type === 'player_eliminated') {
        this._handleCloudEliminationOnHost(room, fromId, cmd);
      } else if (cmd.type === 'return_to_lobby') {
        this._handleCloudReturnLobbyOnHost(room, fromId);
      }
    }
  }

  _handleServerMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'welcome': {
        this.playerId = msg.playerId || this.playerId;
        this._emit('welcome', msg);
        break;
      }

      case 'avatar_sync': {
        if (msg.playerId && msg.avatarDataUrl && SAFE_AVATAR_RE.test(msg.avatarDataUrl)) {
          this._cloudAvatarBook.set(msg.playerId, msg.avatarDataUrl);
          if (this.roomState?.players) {
            this.roomState.players = this._hydrateCloudAvatars(this.roomState.players, this.roomState.settings);
            this._emit('room_state', this.roomState);
          }
        }
        break;
      }

      case 'kicked': {
        this.roomCode = null;
        this.roomState = null;
        this.isHost = false;
        this._matchLiveStartAt = 0;
        this.remoteSnapshots.clear();
        this._matchRoster.clear();
        this._eliminatedIds.clear();
        this._remoteAirborneState.clear();
        this._recentNukeTargets?.clear();
        this.voicePeerStates.clear();
        this._emit('kicked', msg);
        break;
      }

      case 'room_left': {
        this.roomCode = null;
        this.roomState = null;
        this.isHost = false;
        this._matchLiveStartAt = 0;
        this.remoteSnapshots.clear();
        this._matchRoster.clear();
        this._eliminatedIds.clear();
        this._remoteAirborneState.clear();
        this._recentNukeTargets?.clear();
        this.voicePeerStates.clear();
        this._emit('room_left', msg);
        break;
      }

      case 'player_left':
      case 'player_kicked': {
        const pid = typeof msg.playerId === 'string'
          ? msg.playerId.trim()
          : typeof msg.targetId === 'string'
            ? msg.targetId.trim()
            : typeof msg.id === 'string'
              ? msg.id.trim()
              : '';
        if (pid) {
          this.voicePeerStates.delete(pid);
          this.remoteSnapshots.delete(pid);
        }
        this._emit(msg.type, msg);
        break;
      }

      case 'room_joined': {
        this.roomCode = msg.code || msg.roomCode;
        this._lastCloudCode = this.roomCode;
        this.playerId = msg.playerId || this.playerId;
        this.isHost = Boolean(msg.isHost);
        this._matchLiveStartAt = 0;
        this._matchRoster.clear();
        this._eliminatedIds.clear();
        this._remoteAirborneState.clear();
        this._recentNukeTargets?.clear();
        this.voicePeerStates.clear();
        if (msg.room) {
          if (isPlainObject(msg.room.settings)) {
            msg.room.settings = sanitizeCloudRoomSettings(createDefaultRoomSettings(), msg.room.settings);
          } else if (!msg.room.settings) {
            msg.room.settings = createDefaultRoomSettings();
          }
          if (msg.room.players) {
            msg.room.players = this._hydrateCloudAvatars(msg.room.players, msg.room.settings);
            for (const p of msg.room.players) {
              if (p?.id && p.id !== this.playerId && isPlainObject(p.voiceState)) {
                this.voicePeerStates.set(p.id, { playerId: p.id, ...sanitizeVoiceStatePayload(p.voiceState) });
              }
            }
          }
          this.roomState = msg.room;
        }
        this._emit('room_joined', msg);
        break;
      }

      case 'room_state': {
        this.roomCode = msg.code || msg.roomCode || this.roomCode;
        if (isPlainObject(msg.settings)) {
          const baseSettings = isPlainObject(this.roomState?.settings)
            ? this.roomState.settings
            : createDefaultRoomSettings();
          msg.settings = sanitizeCloudRoomSettings(baseSettings, msg.settings);
        } else if (isPlainObject(this.roomState?.settings)) {
          msg.settings = this.roomState.settings;
        }
        if (msg.state === 'lobby' || msg.state === 'results') {
          this._matchRoster.clear();
          if (msg.state === 'lobby') this._eliminatedIds.clear();
          this._remoteAirborneState.clear();
        }
        if (msg.players) {
          msg.players = this._hydrateCloudAvatars(msg.players, msg.settings);
          if (this._matchRoster.size > 0 && (msg.state === 'countdown' || msg.state === 'playing')) {
            msg.players = msg.players.map((p) => {
              const locked = p?.id ? this._matchRoster.get(p.id) : null;
              return locked ? { ...p, playerRole: locked.playerRole, copVehicleId: locked.copVehicleId } : p;
            });
          }
        }
        this.roomState = msg;
        this.isHost = Boolean(this.playerId && msg.hostId === this.playerId);

        const activeIds = new Set((msg.players || []).map((p) => p.id));
        for (const id of this.remoteSnapshots.keys()) {
          if (!activeIds.has(id)) this.remoteSnapshots.delete(id);
        }
        for (const id of this.voicePeerStates.keys()) {
          if (!activeIds.has(id)) this.voicePeerStates.delete(id);
        }
        if (Array.isArray(msg.players)) {
          for (const p of msg.players) {
            if (p?.id && p.id !== this.playerId && isPlainObject(p.voiceState)) {
              this.voicePeerStates.set(p.id, { playerId: p.id, ...sanitizeVoiceStatePayload(p.voiceState) });
            }
          }
        }

        this._emit('room_state', msg);
        break;
      }

      case 'match_countdown': {
        this._matchLiveStartAt = 0;
        this.remoteSnapshots.clear();
        this._eliminatedIds.clear();
        this._remoteAirborneState.clear();
        if (isPlainObject(msg.settings)) {
          const baseSettings = isPlainObject(this.roomState?.settings)
            ? this.roomState.settings
            : createDefaultRoomSettings();
          msg.settings = sanitizeCloudRoomSettings(baseSettings, msg.settings);
          if (this.roomState) this.roomState.settings = msg.settings;
        }
        if (msg.players) {
          msg.players = this._hydrateCloudAvatars(msg.players, msg.settings);
          this._captureMatchRoster(msg.players);
          if (this.roomState) this.roomState.players = msg.players;
        }
        if (this.roomState) this.roomState.state = 'countdown';
        this._emit('match_countdown', msg);
        break;
      }

      case 'host_promoted': {
        this.isHost = Boolean(this.playerId && msg.hostId === this.playerId);
        this._emit('host_promoted', msg);
        break;
      }

      case 'room_settings_updated': {
        if (isPlainObject(msg.settings)) {
          const baseSettings = isPlainObject(this.roomState?.settings)
            ? this.roomState.settings
            : createDefaultRoomSettings();
          msg.settings = sanitizeCloudRoomSettings(baseSettings, msg.settings);
        }
        if (this.roomState && msg.settings) this.roomState.settings = msg.settings;
        this._emit('room_settings_updated', msg);
        break;
      }

      case 'match_start': {
        this._matchLiveStartAt = Date.now();
        if (isPlainObject(msg.settings)) {
          const baseSettings = isPlainObject(this.roomState?.settings)
            ? this.roomState.settings
            : createDefaultRoomSettings();
          msg.settings = sanitizeCloudRoomSettings(baseSettings, msg.settings);
          if (this.roomState) this.roomState.settings = msg.settings;
        }
        if (Array.isArray(msg.players) && this._matchRoster.size === 0) {
          this._captureMatchRoster(msg.players);
        }
        if (this.roomState) this.roomState.state = 'playing';
        this._emit('match_start', msg);
        break;
      }

      case 'player_state': {
        const st = msg.state;
        const pid = msg.playerId || st?.id;
        if (!isPlainObject(st) || !pid || pid === this.playerId) break;
        const cleanSt = this._sanitizeRemotePlayerState(pid, st);
        this._recordRemoteSnapshot(pid, cleanSt, { alreadySanitized: true });
        this._emit('player_state', cleanSt);
        break;
      }

      case 'ability_event': {
        const rawEv = isPlainObject(msg.event) ? msg.event : isPlainObject(msg) ? msg : null;
        if (!rawEv) break;
        const evPid =
          typeof rawEv.playerId === 'string' && rawEv.playerId
            ? rawEv.playerId
            : typeof msg.playerId === 'string' && msg.playerId
              ? msg.playerId
              : null;
        if (evPid && evPid === this.playerId) break;
        const cleanEv = sanitizeAbilityEventPayload(rawEv);
        if (!cleanEv) break;
        const roomSettings = this._cloudHostRoom?.settings || this.roomState?.settings;
        if (!isAbilityEnabledForEvent(roomSettings, cleanEv)) break;
        const evId = cleanEv.abilityId || cleanEv.kind || cleanEv.type;
        if (evId === 'tactical_nuke') {
          const tId = typeof cleanEv.targetId === 'string' ? cleanEv.targetId.trim() : '';
          if (!this._isValidCloudNukeTarget(tId, evPid)) break;
          if (evPid) {
            const tPos = this._getSenderRefPos(tId, false);
            this._recentNukeTargets?.set(evPid, { targetId: tId, x: tPos.x, z: tPos.z, at: Date.now() });
          }
        }
        if (!this._isSenderAllowedAbility(evPid, evId, false)) break;
        if (evPid && this._isSpatialAbilityTeleported(evPid, evId, cleanEv)) break;
        if (evId === 'cop_missile' && evPid) {
          const matchPart = this._cloudHostRoom?.match?.participants?.get(evPid);
          const matchRosterEntry = this._matchRoster.get(evPid);
          const memberProf = this._cloudHostRoom?.members?.get(evPid)?.profile;
          const rosterEntry = this.roomState?.players?.find((p) => p.id === evPid);
          const copVeh =
            matchPart?.copVehicleId ||
            matchRosterEntry?.copVehicleId ||
            memberProf?.copVehicleId ||
            rosterEntry?.copVehicleId;
          if (copVeh === 'cop_tank' || copVeh === 'cop_heli') {
            cleanEv.sourceUnit = copVeh === 'cop_tank' ? 'tank' : 'heli';
          }
        }
        if (evPid) cleanEv.playerId = evPid;
        const cleanOwner =
          typeof rawEv.ownerName === 'string' && rawEv.ownerName.trim()
            ? rawEv.ownerName.slice(0, 22)
            : typeof msg.playerName === 'string' && msg.playerName.trim()
              ? msg.playerName.slice(0, 22)
              : cleanEv.ownerName;
        if (cleanOwner) cleanEv.ownerName = cleanOwner;
        this._emit('ability_event', cleanEv);
        break;
      }

      case 'pvp_bump': {
        if (msg.fromId && msg.fromId === this.playerId) break;
        if (msg.fromId && this._isParticipantEliminated(msg.fromId)) break;
        const roomSettings = this._cloudHostRoom?.settings || this.roomState?.settings;
        if (roomSettings?.lobbyRules?.pvpEnabled === false) break;
        const fromId = typeof msg.fromId === 'string' ? msg.fromId.slice(0, 48) : '';
        const targetId = typeof msg.targetId === 'string' ? msg.targetId.trim().slice(0, 48) : '';
        if (!targetId || (fromId && targetId === fromId)) break;
        if (this._isClientMatchActive()) {
          if (this.isHost && this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished) {
            const tPart = this._cloudHostRoom.match.participants?.get(targetId);
            if (!tPart || tPart.alive === false) break;
          } else if (this._matchRoster?.size > 0) {
            const tEntry = this._matchRoster.get(targetId);
            if (!tEntry || tEntry.alive === false) break;
          }
        }
        const cleanBump = clampPvpBumpPayload(msg);
        if (!cleanBump) break;
        this._emit('pvp_bump', {
          ...msg,
          fromId: typeof msg.fromId === 'string' ? msg.fromId.slice(0, 48) : msg.fromId,
          targetId,
          ...cleanBump,
        });
        break;
      }

      case 'building_damage': {
        if (msg.playerId && msg.playerId === this.playerId) break;
        if (msg.playerId && this._isParticipantEliminated(msg.playerId)) break;
        const roomSettings = this._cloudHostRoom?.settings || this.roomState?.settings;
        if (roomSettings && !roomSettings.destructibleBuildingsEnabled) break;
        const clean = sanitizeBuildingDamagePayload(msg);
        if (!clean) break;
        const senderPid = typeof msg.playerId === 'string' ? msg.playerId.slice(0, 64) : null;
        if (!this._isBuildingDamageAllowedInRange(senderPid, clean, false)) break;
        this._emit('building_damage', {
          type: 'building_damage',
          playerId: typeof msg.playerId === 'string' ? msg.playerId.slice(0, 64) : null,
          playerName: typeof msg.playerName === 'string' ? msg.playerName.slice(0, 24) : null,
          ...clean,
        });
        break;
      }

      case 'sound_sync': {
        if (!VALID_CLOUD_SOUND_SLOTS.has(msg.slot)) break;
        const rawUrl = msg.dataUrl;
        const cleanUrl =
          rawUrl === null || rawUrl === undefined || rawUrl === ''
            ? null
            : typeof rawUrl === 'string' &&
                rawUrl.length <= MAX_SOUND_DATA_URL_LEN &&
                SAFE_AUDIO_DATA_URL_RE.test(rawUrl)
              ? rawUrl
              : undefined;
        if (cleanUrl === undefined) break;
        this._emit('sound_sync', {
          slot: msg.slot,
          dataUrl: cleanUrl,
          label: typeof msg.label === 'string' ? msg.label.slice(0, 32) : 'Host Sound',
          hostName: typeof msg.hostName === 'string' ? msg.hostName.slice(0, 24) : '',
        });
        break;
      }

      case 'sound_sync_clear': {
        this._emit('sound_sync_clear', msg);
        break;
      }

      case 'horn_event': {
        if (msg.playerId && msg.playerId === this.playerId) break;
        if (msg.playerId && this._isParticipantEliminated(msg.playerId)) break;
        this._emit('horn_event', {
          playerId: msg.playerId || null,
          playerName: typeof msg.playerName === 'string' ? msg.playerName.slice(0, 24) : 'Player',
          x: finiteOr(msg.x, 0),
          z: finiteOr(msg.z, 0),
        });
        break;
      }

      case 'rtc_signal': {
        const fromId = typeof msg.fromId === 'string' ? msg.fromId.trim() : '';
        const targetId = typeof msg.targetId === 'string' ? msg.targetId.trim() : '';
        if (!fromId || fromId === String(this.playerId)) break;
        if (!targetId || targetId !== String(this.playerId)) break;
        const clean = sanitizeRtcSignalPayload(msg);
        if (!clean) break;
        const payload = {
          type: 'rtc_signal',
          fromId,
          targetId,
          ...clean,
        };
        this._emit('rtc_signal', payload);
        if (typeof this.onRtcSignal === 'function') {
          try {
            this.onRtcSignal(payload);
          } catch (err) {
            console.error('[MultiplayerClient] onRtcSignal error:', err);
          }
        }
        break;
      }

      case 'voice_state': {
        const pid = typeof msg.playerId === 'string' ? msg.playerId.trim() : '';
        if (!pid || pid === String(this.playerId)) break;
        const clean = sanitizeVoiceStatePayload(msg);
        const left = parseStrictBool(msg.left) === true;
        const payload = left
          ? { type: 'voice_state', playerId: pid, ...clean, left: true }
          : { type: 'voice_state', playerId: pid, ...clean };
        if (left) {
          this.voicePeerStates.delete(pid);
        } else {
          this.voicePeerStates.set(pid, { playerId: pid, ...clean });
        }
        this._emit('voice_state', payload);
        if (typeof this.onVoiceState === 'function') {
          try {
            this.onVoiceState(payload);
          } catch (err) {
            console.error('[MultiplayerClient] onVoiceState error:', err);
          }
        }
        break;
      }

      case 'player_eliminated': {
        if (msg.playerId) {
          this._eliminatedIds.add(msg.playerId);
          const rosterEntry = this._matchRoster.get(msg.playerId);
          if (rosterEntry) rosterEntry.alive = false;
        }
        const entry = this.remoteSnapshots.get(msg.playerId);
        if (entry?.latest) entry.latest.alive = false;
        this._emit('player_eliminated', msg);
        break;
      }

      case 'match_results': {
        this._matchLiveStartAt = 0;
        this._matchRoster.clear();
        this._remoteAirborneState.clear();
        if (this.roomState) this.roomState.state = 'results';
        this._emit('match_results', msg);
        break;
      }

      case 'return_to_lobby': {
        this._matchLiveStartAt = 0;
        this.remoteSnapshots.clear();
        this._matchRoster.clear();
        this._eliminatedIds.clear();
        this._remoteAirborneState.clear();
        if (this.roomState) this.roomState.state = 'lobby';
        this._emit('return_to_lobby', msg);
        break;
      }

      case 'error': {
        if (
          this._pendingJoinCode &&
          (msg.code === 'MATCH_IN_PROGRESS' || msg.code === 'ROOM_FULL')
        ) {
          this._joinAttemptGen++;
          this._pendingJoinCode = null;
          this._pendingJoinProfile = null;
          this._pendingJoinAvatar = null;
          this._clearJoinTimers();
        }
        this._emit('error', msg);
        break;
      }

      default:
        this._emit(msg.type, msg);
        break;
    }
  }

  _sanitizeRemotePlayerState(playerId, rawState = {}, opts = {}) {
    const state = isPlainObject(rawState) ? rawState : {};
    const matchPart =
      this._cloudHostRoom?.match && !this._cloudHostRoom.match.finished
        ? this._cloudHostRoom.match.participants?.get(playerId) || null
        : null;
    const matchRosterEntry = this._matchRoster?.get(playerId) || null;
    const memberProf = this._cloudHostRoom?.members?.get(playerId)?.profile || null;
    const rosterEntry = this.roomState?.players?.find((p) => p.id === playerId) || null;
    const prev = this.remoteSnapshots.get(playerId)?.latest || null;
    const rules = (this._cloudHostRoom?.settings || this.roomState?.settings)?.lobbyRules || {};
    const hostId = this._cloudHostRoom?.hostId || this.roomState?.hostId || null;
    const isSenderHost = Boolean(hostId && playerId === hostId);
    const matchActive = this._isClientMatchActive();

    const authoritativeRole =
      matchPart?.playerRole ||
      matchRosterEntry?.playerRole ||
      rosterEntry?.playerRole ||
      memberProf?.playerRole ||
      null;
    const rawRole = matchActive
      ? (authoritativeRole || prev?.playerRole || 'runner')
      : (authoritativeRole || state.playerRole || prev?.playerRole || 'runner');
    const effectiveRole =
      rules.allowPlayerCops === false && !isSenderHost
        ? 'runner'
        : rawRole === 'cop'
          ? 'cop'
          : 'runner';

    const authoritativeCopVeh =
      matchPart?.copVehicleId ||
      matchRosterEntry?.copVehicleId ||
      rosterEntry?.copVehicleId ||
      memberProf?.copVehicleId ||
      null;
    const rawCopVeh = matchActive
      ? (authoritativeCopVeh || prev?.copVehicleId || 'cop_heli')
      : (authoritativeCopVeh || state.copVehicleId || prev?.copVehicleId || 'cop_heli');
    const effectiveCopVeh = VALID_CLOUD_COP_IDS.has(rawCopVeh)
      ? rawCopVeh
      : VALID_CLOUD_COP_IDS.has(authoritativeCopVeh)
        ? authoritativeCopVeh
        : 'cop_heli';

    const rawMode = state.characterMode;
    const validRawMode =
      rawMode === 'car_driver' || rawMode === 'photo_car' || rawMode === 'runner'
        ? rawMode
        : prev?.characterMode || rosterEntry?.characterMode || 'car_driver';
    const effectiveMode =
      effectiveRole === 'cop'
        ? 'car_driver'
        : rules.allowModeChoice === false
          ? rules.universalCharacterMode || 'car_driver'
          : validRawMode;

    const rawVeh = state.vehicleId;
    const validRawVeh =
      typeof rawVeh === 'string' && VALID_CLOUD_RACER_IDS.has(rawVeh)
        ? rawVeh
        : prev?.vehicleId && VALID_CLOUD_RACER_IDS.has(prev.vehicleId)
          ? prev.vehicleId
          : rosterEntry?.vehicleId && VALID_CLOUD_RACER_IDS.has(rosterEntry.vehicleId)
            ? rosterEntry.vehicleId
            : 'sedan';
    const effectiveVeh =
      rules.allowCarChoice === false ? rules.universalVehicleId || 'sedan' : validRawVeh;

    const allowPhoto = rules.allowCustomPhotos !== false;
    const effectiveAvatarId = allowPhoto
      ? typeof state.avatarId === 'string' && state.avatarId
        ? state.avatarId.slice(0, 48)
        : prev?.avatarId || rosterEntry?.avatarId || `net_${playerId}`
      : 'default_hero';

    const safeAngle = clampNum(state.angle, -1000, 1000, 0);
    const safeTurretAngle = clampNum(state.turretAngle, -1000, 1000, safeAngle);
    const safeMaxHp = clampNum(state.maxHp, 1, 5000, 100);
    const safeHp = clampNum(state.hp, 0, safeMaxHp, safeMaxHp);
    const rawName =
      typeof state.name === 'string' && state.name.trim()
        ? state.name.trim().slice(0, 22)
        : prev?.name || rosterEntry?.name || 'Player';

    const isFlying = effectiveRole === 'cop' && effectiveCopVeh === 'cop_heli';
    const safeGroundY = isFlying
      ? clampNum(state.groundY, -20, 45, 0)
      : clampNum(state.groundY, -5, 5.05, 0);
    const safeVy = clampNum(state.vy, -400, 400, 0);
    const rawY = clampNum(state.y, -200, 1000, 0);
    const safeY = isFlying
      ? rawY
      : this._resolveNonFlyingY(
          playerId,
          rawY,
          safeVy,
          safeGroundY,
          Boolean(state.flying),
          opts.trackAirborne !== false,
          state.x,
          state.z,
          effectiveRole !== 'cop' && effectiveMode === 'runner'
        );
    let maxAllowedSurvival = 0;
    if (this.isHost && this._cloudHostRoom?.match) {
      maxAllowedSurvival = this._getCloudMatchMaxSurvival(this._cloudHostRoom).maxAllowed;
    } else if (this._matchLiveStartAt > 0) {
      maxAllowedSurvival = Math.min(86400, Math.max(0, (Date.now() - this._matchLiveStartAt) / 1000) + 2.0);
    }

    return {
      id: playerId,
      playerId,
      name: rawName,
      playerRole: effectiveRole,
      copVehicleId: effectiveCopVeh,
      flying: isFlying,
      groundY: safeGroundY,
      turretAngle: safeTurretAngle,
      copMissileCooldown: clampNum(state.copMissileCooldown, 0, 60, 0),
      characterMode: effectiveMode,
      vehicleId: effectiveVeh,
      primaryColor:
        typeof state.primaryColor === 'string'
          ? state.primaryColor.slice(0, 16)
          : prev?.primaryColor || rosterEntry?.primaryColor,
      accentColor:
        typeof state.accentColor === 'string'
          ? state.accentColor.slice(0, 16)
          : prev?.accentColor || rosterEntry?.accentColor,
      avatarId: effectiveAvatarId,
      x: clampNum(state.x, -5000, 5000, 0),
      y: safeY,
      z: clampNum(state.z, -5000, 5000, 0),
      vx: clampNum(state.vx, -400, 400, 0),
      vy: safeVy,
      vz: clampNum(state.vz, -400, 400, 0),
      angle: safeAngle,
      speed: clampNum(state.speed, -400, 400, 0),
      drifting: Boolean(state.drifting),
      scale: clampNum(state.scale, 0.25, 10, 1.0),
      hp: safeHp,
      maxHp: safeMaxHp,
      alive: this._isParticipantEliminated(playerId) ? false : state.alive !== false,
      survivalTime: clampNum(state.survivalTime, 0, maxAllowedSurvival, 0),
      stars: clampNum(state.stars, 0, 5, 1),
      score: clampNum(state.score, 0, 10000000, 0),
      copsWrecked: clampNum(state.copsWrecked, 0, 100000, 0),
      activeBuffs: sanitizeActiveBuffs(state.activeBuffs),
      sentAt: finiteOr(state.sentAt, Date.now()),
    };
  }

  _recordRemoteSnapshot(playerId, state, opts = {}) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let bucket = this.remoteSnapshots.get(playerId);
    const enriched = opts.alreadySanitized
      ? state
      : this._sanitizeRemotePlayerState(playerId, state, { trackAirborne: false });
    if (!bucket) {
      bucket = { history: [], latest: enriched };
      this.remoteSnapshots.set(playerId, bucket);
    }
    bucket.latest = enriched;
    bucket.history.push({ t: now, state: enriched });
    if (bucket.history.length > 14) {
      bucket.history.shift();
    }
  }

  getInterpolatedRemotePlayers(nowMs) {
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const renderTime = now - 115; // 115ms jitter buffer eliminates cellular/Wi-Fi spectator stutter!
    const results = [];

    for (const [id, bucket] of this.remoteSnapshots.entries()) {
      if (id === this.playerId) continue;
      const hist = bucket.history;
      if (hist.length === 0) continue;

      if (hist.length === 1 || renderTime >= hist[hist.length - 1].t) {
        const last = hist[hist.length - 1];
        const extrapSec = Math.min(0.3, Math.max(0, (renderTime - last.t) / 1000));
        const damp = Math.pow(0.94, extrapSec * 10);
        const lvx = (last.state.vx || 0) * damp;
        const lvz = (last.state.vz || 0) * damp;
        results.push({
          ...last.state,
          vx: lvx,
          vz: lvz,
          x: last.state.x + lvx * extrapSec,
          z: last.state.z + lvz * extrapSec,
        });
        continue;
      }

      let a = hist[0];
      let b = hist[hist.length - 1];
      for (let i = 0; i < hist.length - 1; i++) {
        if (hist[i].t <= renderTime && renderTime <= hist[i + 1].t) {
          a = hist[i];
          b = hist[i + 1];
          break;
        }
      }

      const span = Math.max(1, b.t - a.t);
      const t = Math.max(0, Math.min(1, (renderTime - a.t) / span));
      let dAngle = (b.state.angle || 0) - (a.state.angle || 0);
      while (dAngle > Math.PI) dAngle -= Math.PI * 2;
      while (dAngle < -Math.PI) dAngle += Math.PI * 2;

      const ivx = (a.state.vx || 0) + ((b.state.vx || 0) - (a.state.vx || 0)) * t;
      const ivy = (a.state.vy || 0) + ((b.state.vy || 0) - (a.state.vy || 0)) * t;
      const ivz = (a.state.vz || 0) + ((b.state.vz || 0) - (a.state.vz || 0)) * t;

      results.push({
        ...b.state,
        vx: ivx,
        vy: ivy,
        vz: ivz,
        speed: Math.hypot(ivx, ivz),
        x: a.state.x + (b.state.x - a.state.x) * t,
        y: (a.state.y || 0) + ((b.state.y || 0) - (a.state.y || 0)) * t,
        z: a.state.z + (b.state.z - a.state.z) * t,
        angle: (a.state.angle || 0) + dAngle * t,
      });
    }

    return results;
  }

  async createRoom(profile = {}, settings = {}) {
    this._lastProfile = { ...profile };
    await this.connect();

    if (this._useCloudMode()) {
      this._joinAttemptGen++;
      this._clearJoinTimers();
      const code = this._generateRoomCode();
      await this.mqtt.subscribe(this._roomTopic(code));
      const cleanProfile = sanitizeCloudProfile(profile, 'Host');
      cleanProfile.avatarId = `net_${this.playerId}`;

      this._cloudHostRoom = {
        code,
        hostId: this.playerId,
        state: 'lobby',
        settings: sanitizeCloudRoomSettings(createDefaultRoomSettings(), settings),
        members: new Map([[this.playerId, { id: this.playerId, profile: cleanProfile, voiceState: null }]]),
        hostSounds: new Map(), // slot -> { slot, dataUrl, label }
        match: null,
      };
      this.isHost = true;
      this.roomCode = code;
      this._lastCloudCode = code;
      this._hostBrokerUrl = this.mqtt.brokerUrl;
      this._installLifecycleHeal();

      // Announce host presence so any friend already waiting on this code joins immediately
      this._publishCloud(code, {
        env: 'h2c',
        from: this.playerId,
        msg: { type: 'host_ready', code },
      });

      const serialized = this._serializeCloudRoom(this._cloudHostRoom);
      this._handleServerMessage({
        type: 'room_joined',
        code,
        roomCode: code,
        playerId: this.playerId,
        isHost: true,
        room: serialized,
      });
      this._handleServerMessage(serialized);
      return;
    }

    this._sendRaw({ type: 'create_room', profile, settings });
  }

  async joinRoom(code, profile = {}) {
    const cleanCode = String(code || '').trim().toUpperCase();
    this._lastProfile = { ...profile };

    if (this._useCloudMode()) {
      const gen = ++this._joinAttemptGen;
      this._clearJoinTimers();
      this._cloudHostRoom = null;
      this.isHost = false;
      this.roomCode = null;
      this.voicePeerStates.clear();
      this._lastCloudCode = cleanCode;

      // Keep the initial join handshake tiny (<400B) so public WSS relays NEVER drop it;
      // the custom avatar syncs immediately after room_joined succeeds!
      const lightProfile = { ...profile, avatarDataUrl: null };
      this._pendingJoinCode = cleanCode;
      this._pendingJoinProfile = lightProfile;
      this._pendingJoinAvatar = profile?.avatarDataUrl || null;

      const brokers = this._orderedBrokers();
      let anyConnected = false;

      for (let i = 0; i < brokers.length; i++) {
        if (gen !== this._joinAttemptGen || this.roomCode) return;
        const brokerUrl = brokers[i];
        try {
          await this.connect(undefined, [brokerUrl]);
          anyConnected = true;
        } catch {
          continue;
        }
        if (gen !== this._joinAttemptGen || this.roomCode) return;

        try {
          await this.mqtt.subscribe(this._roomTopic(cleanCode));
        } catch {
          continue;
        }
        if (gen !== this._joinAttemptGen || this.roomCode) return;

        const sendJoinReq = () => {
          if (gen !== this._joinAttemptGen || this.roomCode) return;
          this._publishCloud(cleanCode, {
            env: 'c2h',
            from: this.playerId,
            cmd: { type: 'join_room', code: cleanCode, profile: lightProfile },
          });
        };

        sendJoinReq();
        const r1 = setTimeout(sendJoinReq, 800);
        const r2 = setTimeout(sendJoinReq, 1650);
        this._joinTimers.push(r1, r2);

        const waitMs = i === 0 ? 2900 : 2400;
        const joined = await new Promise((resolve) => {
          const finish = (ok) => {
            if (this._joinResolve === finish) this._joinResolve = null;
            clearInterval(poll);
            resolve(ok);
          };
          this._joinResolve = finish;
          const startedAt = Date.now();
          const poll = setInterval(() => {
            if (gen !== this._joinAttemptGen || this.roomCode) {
              finish(Boolean(this.roomCode));
            } else if (Date.now() - startedAt >= waitMs) {
              finish(false);
            }
          }, 80);
          this._joinTimers.push(poll);
        });
        clearTimeout(r1);
        clearTimeout(r2);
        if (joined || gen !== this._joinAttemptGen || this.roomCode) return;
      }

      if (gen === this._joinAttemptGen && !this.roomCode) {
        this._pendingJoinCode = null;
        this._pendingJoinProfile = null;
        this._pendingJoinAvatar = null;
        this._emit('error', {
          type: 'error',
          code: anyConnected ? 'ROOM_NOT_FOUND' : 'RELAY_UNREACHABLE',
          message: anyConnected
            ? `Room "${cleanCode}" not found — make sure the host's lobby screen is open on the same web link (refresh both phones if needed)!`
            : 'Could not reach the internet party relay — check your signal and try again!',
        });
      }
      return;
    }

    await this.connect();
    this._sendRaw({ type: 'join_room', code: cleanCode, profile });
  }

  leaveRoom() {
    this._joinAttemptGen++;
    this._clearJoinTimers();
    this._teardownLifecycleHeal();
    this._hostBrokerUrl = null;
    this._pendingJoinCode = null;
    this._pendingJoinProfile = null;
    this._pendingJoinAvatar = null;
    this.roomCode = null;
    this.roomState = null;
    this.remoteSnapshots.clear();
    this._matchRoster.clear();
    this._remoteAirborneState.clear();
    this.voicePeerStates.clear();
    this._sendRaw({ type: 'leave_room' });
  }

  updateProfile(profile = {}) {
    const patch = isPlainObject(profile) ? { ...profile } : {};
    if (this._isClientMatchActive()) {
      delete patch.playerRole;
      delete patch.copVehicleId;
    }
    this._lastProfile = { ...(this._lastProfile || {}), ...patch };
    this._sendRaw({ type: 'update_profile', profile: this._lastProfile });
  }

  setReady(ready = true) {
    this.updateProfile({ ready: Boolean(ready) });
  }

  updateRoomSettings(settings = {}) {
    this._sendRaw({ type: 'update_room_settings', settings });
  }

  startMatch(seed) {
    this._sendRaw({ type: 'start_match', seed });
  }

  kickPlayer(targetId) {
    if (!this.roomCode || !targetId) return;
    this._sendRaw({ type: 'kick_player', targetId });
  }

  sendPlayerState(player, force = false) {
    if (!player || !this.roomCode || !this.connected) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const playerCount = this.roomState?.players?.length || 2;
    const minIntervalMs = this._useCloudMode()
      ? (playerCount >= 10 ? 185 : 145)
      : (playerCount >= 12 ? 85 : playerCount >= 7 ? 68 : 50);
    if (!force && now - this._lastStateSentAt < minIntervalMs) return;
    this._lastStateSentAt = now;

    const safeAngle = finiteOr(player.angle, 0);
    const safeTurret = finiteOr(player.turretAngle, safeAngle);
    const safeScale = clampNum(player.scale, 0.25, 10, 1);
    const safeMaxHp = Math.round(clampNum(player.maxHp, 1, 5000, 100));
    const safeHp = Math.round(clampNum(player.hp, 0, safeMaxHp, safeMaxHp));
    const rawCopVeh = player.copVehicleId || this._lastProfile?.copVehicleId || 'cop_heli';
    const rawVeh = player.vehicleId ?? this._lastProfile?.vehicleId;

    this._sendRaw({
      type: 'player_state',
      state: {
        name: String(player.name || this._lastProfile?.name || 'Player').slice(0, 16),
        x: Number(finiteOr(player.x, 0).toFixed(2)),
        y: Number(finiteOr(player.y, 0).toFixed(2)),
        z: Number(finiteOr(player.z, 0).toFixed(2)),
        vx: Number(finiteOr(player.vx, 0).toFixed(2)),
        vy: Number(finiteOr(player.vy, 0).toFixed(2)),
        vz: Number(finiteOr(player.vz, 0).toFixed(2)),
        angle: Number(safeAngle.toFixed(3)),
        speed: Number(finiteOr(player.speed, 0).toFixed(2)),
        drifting: Boolean(player.drifting),
        scale: Number(safeScale.toFixed(2)),
        hp: safeHp,
        maxHp: safeMaxHp,
        alive: player.alive !== false,
        survivalTime: Number(clampNum(player.survivalTime, 0, 86400, 0).toFixed(2)),
        stars: clampNum(player.stars, 0, 5, 1),
        score: Math.round(clampNum(player.score, 0, 10000000, 0)),
        copsWrecked: Math.round(clampNum(player.copsWrecked, 0, 100000, 0)),
        playerRole: player.playerRole || this._lastProfile?.playerRole || 'runner',
        copVehicleId: VALID_CLOUD_COP_IDS.has(rawCopVeh) ? rawCopVeh : 'cop_heli',
        flying: Boolean(player.flying),
        groundY: Number(finiteOr(player.groundY, 0).toFixed(2)),
        turretAngle: Number(safeTurret.toFixed(3)),
        copMissileCooldown: Number(Math.max(0, finiteOr(player.copMissileCooldown, 0)).toFixed(2)),
        characterMode: player.characterMode,
        vehicleId:
          typeof rawVeh === 'string' && VALID_CLOUD_RACER_IDS.has(rawVeh) ? rawVeh : undefined,
        primaryColor: player.primaryColor,
        accentColor: player.accentColor,
        avatarId: player.avatarId,
        activeBuffs: sanitizeActiveBuffs(player.activeBuffs),
      },
    });
  }

  sendAbilityEvent(abilityEvent) {
    if (!this.roomCode || !isPlainObject(abilityEvent)) return;
    const clean = sanitizeAbilityEventPayload(abilityEvent);
    if (!clean) return;
    this._sendRaw({ type: 'ability_event', event: clean });
  }

  sendBuildingDamage(damageEvent = {}) {
    if (!this.roomCode || !damageEvent || typeof damageEvent !== 'object') return;
    const input = Array.isArray(damageEvent) ? { events: damageEvent } : damageEvent;
    const clean = sanitizeBuildingDamagePayload(input);
    if (!clean) return;
    this._sendRaw({ type: 'building_damage', ...clean });
  }

  sendPvpBump(bump) {
    if (!this.roomCode || !bump) return;
    this._sendRaw({ type: 'pvp_bump', ...bump });
  }

  syncHostSound(slot, dataUrl, label = '') {
    if (!this.roomCode || !this.isHost) return;
    if (!VALID_CLOUD_SOUND_SLOTS.has(slot)) return;
    this._sendRaw({
      type: 'sound_sync',
      slot,
      dataUrl: dataUrl || null,
      label: typeof label === 'string' ? label.slice(0, 32) : '',
    });
  }

  clearAllHostSounds() {
    if (!this.roomCode || !this.isHost) return;
    this._sendRaw({ type: 'sound_sync_clear' });
  }

  sendHornEvent(payload = {}) {
    if (!this.roomCode) return;
    this._sendRaw({
      type: 'horn_event',
      x: finiteOr(payload?.x, 0),
      z: finiteOr(payload?.z, 0),
    });
  }

  sendRtcSignal({ targetId, signalType, sdp, candidate, candidates, trackMap } = {}) {
    if (!this.roomCode) return false;
    const cleanTarget = typeof targetId === 'string' ? targetId.trim().slice(0, 64) : '';
    if (!cleanTarget || cleanTarget === String(this.playerId)) return false;
    const clean = sanitizeRtcSignalPayload({ signalType, sdp, candidate, candidates, trackMap });
    if (!clean) return false;
    this._sendRaw({
      type: 'rtc_signal',
      targetId: cleanTarget,
      ...clean,
    });
    return true;
  }

  sendVoiceState({ joined, micMuted, speaking, carStereoActive, trackMap } = {}) {
    if (!this.roomCode) return false;
    const clean = sanitizeVoiceStatePayload({ joined, micMuted, speaking, carStereoActive, trackMap });
    this._sendRaw({
      type: 'voice_state',
      ...clean,
    });
    return true;
  }

  getVoicePeerStates() {
    const out = {};
    for (const [pid, st] of this.voicePeerStates.entries()) {
      out[pid] = {
        ...st,
        trackMap: st.trackMap ? { ...st.trackMap } : null,
      };
    }
    return out;
  }

  sendPlayerEliminated(reason, killerName = null, survivalTime = 0, score = 0, copsWrecked = 0, killerId = null) {
    if (!this.roomCode) return;
    this._sendRaw({
      type: 'player_eliminated',
      reason,
      killerName,
      killerId,
      survivalTime: clampNum(survivalTime, 0, 86400, 0),
      score: Math.round(clampNum(score, 0, 10000000, 0)),
      copsWrecked: Math.round(clampNum(copsWrecked, 0, 100000, 0)),
    });
  }

  returnToLobby() {
    if (!this.roomCode) return;
    this._sendRaw({ type: 'return_to_lobby' });
  }
}
