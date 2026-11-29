// Smashy Kart Zero-Dependency HTTP + RFC-6455 WebSocket Party Multiplayer Server (Node v24)
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
} from './public/js/config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, 'public');

const FORBIDDEN_PORTS = new Set([8766, 8767, 8800]);
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD = 2 * 1024 * 1024; // 2MB ceiling for 16-player custom avatar lobbies
const MAX_ROOM_PLAYERS = 16;
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // No 0/O/1/I ambiguity

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
};

function classifyIpv4Priority(ip) {
  if (ip.startsWith('192.168.')) return 1;
  if (ip.startsWith('10.')) return 2;
  const parts = ip.split('.').map(Number);
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return 3;
  if (ip.startsWith('169.254.')) return 9; // Link-local last
  return 5; // e.g., Tailscale 100.x.x.x
}

export function getNetworkInfo(port) {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!Array.isArray(list)) continue;
    for (const iface of list) {
      const isV4 = iface.family === 'IPv4' || iface.family === 4;
      if (!isV4 || iface.internal || !iface.address) continue;
      candidates.push({
        ip: iface.address,
        interface: name,
        priority: classifyIpv4Priority(iface.address),
      });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority || a.ip.localeCompare(b.ip));
  const lanIps = [];
  for (const c of candidates) {
    if (!lanIps.includes(c.ip)) lanIps.push(c.ip);
  }

  const urls = lanIps.map((ip) => `http://${ip}:${port}`);
  const shareBaseUrl = urls[0] || `http://localhost:${port}`;

  return {
    port,
    hostname: os.hostname(),
    lanIps,
    shareBaseUrl,
    urls: urls.length > 0 ? urls : [shareBaseUrl],
  };
}

// Encode unmasked server->client RFC-6455 WebSocket frame (<126, 16-bit, and 64-bit lengths)
function encodeWsFrame(opcode, payloadBuffer) {
  const payload = Buffer.isBuffer(payloadBuffer)
    ? payloadBuffer
    : Buffer.from(String(payloadBuffer || ''), 'utf8');
  const len = payload.length;

  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, payload]);
}

function createClosePayload(code = 1000, reason = '') {
  const reasonBuf = Buffer.from(String(reason).slice(0, 80), 'utf8');
  const buf = Buffer.allocUnsafe(2 + reasonBuf.length);
  buf.writeUInt16BE(code, 0);
  reasonBuf.copy(buf, 2);
  return buf;
}

const COP_VEHICLE_ID_SET = new Set(VALID_COP_VEHICLE_IDS);
const RACER_VEHICLE_ID_SET = new Set(VALID_RACER_VEHICLE_IDS);
const VALID_SOUND_SLOTS = new Set(['boost', 'crash', 'item', 'horn', 'busted', 'nuke']);
const SAFE_AUDIO_DATA_URL_RE = /^data:audio\/(?:wav|mpeg|mp3|ogg|webm|mp4);base64,[A-Za-z0-9+/=]+$/;
const MAX_SOUND_DATA_URL_LEN = 190000;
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

function isPlainObj(val) {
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
  if (!isPlainObj(raw)) return {};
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
  if (!isPlainObj(rawBucket)) return undefined;
  const out = {};
  if (Object.hasOwn(rawBucket, 'team') && isPlainObj(rawBucket.team)) {
    out.team = stripPoisonShallow(rawBucket.team, 16);
  }
  if (Object.hasOwn(rawBucket, 'perVehicle')) {
    if (rawBucket.perVehicle === null) {
      out.perVehicle = null;
    } else if (isPlainObj(rawBucket.perVehicle)) {
      const perOut = {};
      for (const vid of Object.keys(rawBucket.perVehicle)) {
        if (POISON_KEYS.has(vid)) continue;
        const entry = rawBucket.perVehicle[vid];
        if (isPlainObj(entry)) {
          perOut[vid] = stripPoisonShallow(entry, 16);
        }
      }
      out.perVehicle = perOut;
    }
  }
  return out;
}

function normalizeRoomSettingsPatch(raw) {
  if (!isPlainObj(raw)) return {};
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

  if (Object.hasOwn(raw, 'enabledItems') && isPlainObj(raw.enabledItems)) {
    const cleanItems = {};
    for (const id of ROOM_ABILITY_IDS) {
      if (!Object.hasOwn(raw.enabledItems, id)) continue;
      const b = parseStrictBool(raw.enabledItems[id]);
      if (b !== undefined) cleanItems[id] = b;
    }
    out.enabledItems = cleanItems;
  }

  if (Object.hasOwn(raw, 'itemWeights') && isPlainObj(raw.itemWeights)) {
    const cleanWeights = {};
    for (const id of ROOM_ABILITY_IDS) {
      if (Object.hasOwn(raw.itemWeights, id)) {
        cleanWeights[id] = raw.itemWeights[id];
      }
    }
    out.itemWeights = cleanWeights;
  }

  if (Object.hasOwn(raw, 'lobbyRules') && isPlainObj(raw.lobbyRules)) {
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

  if (Object.hasOwn(raw, 'vehicleTuning') && isPlainObj(raw.vehicleTuning)) {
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

  if (Object.hasOwn(raw, 'abilityTuning') && isPlainObj(raw.abilityTuning)) {
    const atOut = {};
    for (const abId of ABILITY_TUNING_IDS) {
      if (!Object.hasOwn(raw.abilityTuning, abId)) continue;
      const entry = raw.abilityTuning[abId];
      if (entry === null) {
        atOut[abId] = null;
      } else if (isPlainObj(entry)) {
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

function sanitizeRoomSettingsSafe(current, patch) {
  return sanitizeRoomSettingsPayload(
    normalizeRoomSettingsPatch(current),
    normalizeRoomSettingsPatch(patch)
  );
}

function sanitizeActiveBuffs(raw) {
  if (!isPlainObj(raw)) return null;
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
  if (isPlainObj(val)) {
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
  if (!isPlainObj(raw)) return null;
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
    if (Buffer.byteLength(JSON.stringify(clamped), 'utf8') > 16384) return null;
  } catch {
    return null;
  }
  return clamped;
}

function sanitizeBuildingDamageEntry(raw) {
  if (!isPlainObj(raw)) return null;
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
  if (!isPlainObj(raw)) return null;
  const src = isPlainObj(raw.event) ? raw.event : raw;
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

function sanitizeProfile(rawInput = {}, fallbackName = 'Player') {
  const raw = isPlainObj(rawInput) ? rawInput : {};
  const out = {};
  if (typeof raw.name === 'string') {
    out.name = raw.name.trim().slice(0, 22) || fallbackName;
  }
  if (raw.playerRole === 'cop' || raw.playerRole === 'runner') {
    out.playerRole = raw.playerRole;
  }
  if (typeof raw.copVehicleId === 'string' && COP_VEHICLE_ID_SET.has(raw.copVehicleId)) {
    out.copVehicleId = raw.copVehicleId;
  }
  if (
    raw.characterMode === 'car_driver' ||
    raw.characterMode === 'photo_car' ||
    raw.characterMode === 'runner'
  ) {
    out.characterMode = raw.characterMode;
  }
  if (typeof raw.vehicleId === 'string' && RACER_VEHICLE_ID_SET.has(raw.vehicleId)) {
    out.vehicleId = raw.vehicleId;
  }
  if (typeof raw.primaryColor === 'string') {
    out.primaryColor = raw.primaryColor.slice(0, 16);
  }
  if (typeof raw.accentColor === 'string') {
    out.accentColor = raw.accentColor.slice(0, 16);
  }
  if (typeof raw.avatarId === 'string') {
    out.avatarId = raw.avatarId.slice(0, 48);
  }
  if (
    typeof raw.avatarDataUrl === 'string' &&
    raw.avatarDataUrl.length <= 240 * 1024 &&
    /^data:image\/(?:png|webp|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/.test(raw.avatarDataUrl)
  ) {
    out.avatarDataUrl = raw.avatarDataUrl;
  }
  if (raw.ready !== undefined) {
    const b = parseStrictBool(raw.ready);
    if (b !== undefined) out.ready = b;
  }
  return out;
}

function sanitizeTrackMap(raw) {
  if (!isPlainObj(raw)) return null;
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
  if (!isPlainObj(raw)) return null;
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!VALID_SDP_TYPES.has(type)) return null;
  if (signalType === 'offer' && type !== 'offer') return null;
  if (signalType === 'answer' && type !== 'answer' && type !== 'pranswer') return null;
  if (typeof raw.sdp !== 'string' || raw.sdp.length === 0 || raw.sdp.length > 24576) return null;
  return { type, sdp: raw.sdp };
}

function sanitizeIceCandidate(raw) {
  if (raw === null) return null;
  if (!isPlainObj(raw) || typeof raw.candidate !== 'string') return undefined;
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

function sanitizeVoiceState(raw) {
  if (!isPlainObj(raw)) {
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

export function createSmashyServer() {
  const clients = new Map(); // id -> client
  const rooms = new Map();   // code -> room
  let nextClientNum = 1;

  function generateRoomCode() {
    for (let attempt = 0; attempt < 200; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += ROOM_ALPHABET[crypto.randomInt(0, ROOM_ALPHABET.length)];
      }
      if (!rooms.has(code)) return code;
    }
    return `R${crypto.randomInt(100, 999)}`;
  }

  function sendJson(client, obj) {
    if (!client || client.closed || client.socket.destroyed) return;
    try {
      const frame = encodeWsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
      client.socket.write(frame);
    } catch {
      // Ignore write failures on tearing-down sockets
    }
  }

  function broadcastRoom(room, obj, excludeId = null) {
    if (!room) return;
    const raw = Buffer.from(JSON.stringify(obj), 'utf8');
    const frame = encodeWsFrame(0x1, raw);
    for (const member of room.clients.values()) {
      if (excludeId && member.id === excludeId) continue;
      if (!member.closed && !member.socket.destroyed) {
        try {
          member.socket.write(frame);
        } catch {
          // ignore
        }
      }
    }
  }

  function sendToPeer(room, targetId, obj) {
    if (!room || !targetId) return false;
    const target = room.clients.get(targetId);
    if (!target || target.closed || target.socket.destroyed) return false;
    sendJson(target, obj);
    return true;
  }

  function isRoomMatchActive(room) {
    return Boolean(
      room &&
        (room.state === 'countdown' ||
          room.state === 'playing' ||
          (room.match && !room.match.finished))
    );
  }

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

  function parseBuildingChunkCenter(entry) {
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

  function isBuildingDamageEntryInRange(entry, refPos, recentNuke = null, room = null) {
    if (!entry || !refPos) return false;
    let nukeX = recentNuke?.x;
    let nukeZ = recentNuke?.z;
    if (recentNuke?.targetId && room?.clients) {
      const tClient = room.clients.get(recentNuke.targetId);
      if (tClient?._lastPos && Number.isFinite(tClient._lastPos.x) && Number.isFinite(tClient._lastPos.z)) {
        nukeX = tClient._lastPos.x;
        nukeZ = tClient._lastPos.z;
      }
    }
    const nukeOk =
      entry.cause === 'tactical_nuke' &&
      recentNuke &&
      Date.now() - recentNuke.at <= 15000 &&
      Number.isFinite(nukeX) &&
      Number.isFinite(nukeZ);
    const inDist = (px, pz, maxD) =>
      Math.hypot(px - refPos.x, pz - refPos.z) <= maxD ||
      (nukeOk && Math.hypot(px - nukeX, pz - nukeZ) <= 180);
    const hasCoords = Number.isFinite(entry.x) && Number.isFinite(entry.z);
    const hasImpactCoords = Number.isFinite(entry.impactX) && Number.isFinite(entry.impactZ);
    if (hasCoords && !inDist(entry.x, entry.z, 600)) return false;
    if (hasImpactCoords && !inDist(entry.impactX, entry.impactZ, 600)) return false;
    const cc = parseBuildingChunkCenter(entry);
    if (cc?.mismatch) return false;
    if (cc) {
      if (!inDist(cc.x, cc.z, 650)) return false;
    } else {
      if (typeof entry.chunkKey === 'string' && entry.chunkKey.trim()) return false;
      if (!hasCoords && !hasImpactCoords) return false;
    }
    return true;
  }

  function isBuildingDamagePayloadInRange(clean, refPos, recentNuke = null, room = null) {
    if (!clean || !refPos) return false;
    if (clean.buildingId && !isBuildingDamageEntryInRange(clean, refPos, recentNuke, room)) return false;
    if (Array.isArray(clean.events)) {
      for (const item of clean.events) {
        if (!isBuildingDamageEntryInRange(item, refPos, recentNuke, room)) return false;
      }
    }
    return true;
  }

  function resolveNonFlyingServerY(client, rawY, safeVy, safeGroundY, claimedFlying, rawX = undefined, rawZ = undefined, isRunner = false) {
    if (!client._airborneState) {
      client._airborneState = {
        airborneSince: null,
        prevY: null,
        prevVy: null,
        prevGroundY: null,
        prevX: null,
        prevZ: null,
        flatSkipCooldownUntil: 0,
        elevatedGroundSince: null,
        elevatedGroundDist: 0,
        elevatedGroundStationarySince: null,
        elevatedGroundAnchorX: null,
        elevatedGroundAnchorZ: null,
        elevatedGroundExitSince: null,
        elevatedGroundCooldownUntil: 0,
        elevatedGroundLatched: false,
        elevatedGroundEnteredFromBelow: false,
        elevatedFromFlatEntry: false,
        elevatedFromLowVy: false,
        elevatedFromSubSugarVy: false,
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
    }
    const tracker = client._airborneState;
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
    const room = client.roomCode ? rooms.get(client.roomCode) : null;
    const gravityMult = clampNum(room?.settings?.gravityMult, 0.4, 1.6, 1.0);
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
      return effectiveGroundY;
    };

    if (occupyingElevatedSurface) {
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
          tracker.elevatedGroundAnchorX = safeX;
          tracker.elevatedGroundAnchorZ = safeZ;
          tracker.elevatedGroundStationarySince = nowMs;
        } else {
          const anchorDist = Math.hypot(safeX - anchorX, safeZ - anchorZ);
          if (anchorDist >= 0.15) {
            tracker.elevatedGroundAnchorX = safeX;
            tracker.elevatedGroundAnchorZ = safeZ;
            tracker.elevatedGroundStationarySince = nowMs;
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
        if (tracker.elevatedGroundSince === null) tracker.elevatedGroundSince = elSince;
        tracker.elevatedGroundDist = nextDist;
        if (nowMs - elSince > 5000 || nextDist > 16.0) {
          latchElevated = true;
        }
      }
      if (latchElevated) {
        tracker.elevatedGroundLatched = true;
        tracker.elevatedGroundCooldownUntil = nowMs + 1000;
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
        if (hasElevatedState) {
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
        if (tracker.elevatedGroundExitSince === null) tracker.elevatedGroundExitSince = exitSince;
        tracker.elevatedGroundDist = nextDist;
        if (nowMs - exitSince >= 400) {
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
        } else if (
          tracker.elevatedGroundLatched ||
          nowMs < (tracker.elevatedGroundCooldownUntil || 0) ||
          (tracker.elevatedGroundSince !== null && (nowMs - tracker.elevatedGroundSince > 5000 || nextDist > 16.0))
        ) {
          tracker.elevatedGroundLatched = true;
          tracker.elevatedGroundCooldownUntil = Math.max(tracker.elevatedGroundCooldownUntil || 0, nowMs + 1000);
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
      tracker.groundedSince = null;
      tracker.prevY = effectiveGroundY;
      tracker.prevVy = safeVy;
      tracker.prevGroundY = effectiveGroundY;
      tracker.prevX = safeX;
      tracker.prevZ = safeZ;
      return effectiveGroundY;
    }

    if (onGroundSurface) {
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

    tracker.groundedSince = null;

    if (tracker.airborneSince === null) {
      tracker.airborneSince = nowMs;
    }
    const airborneMs = nowMs - tracker.airborneSince;

    if (
      (safeVy >= 3.0 && (tracker.prevY === null || clampedY >= tracker.prevY - 0.05)) ||
      (tracker.prevVy !== null && tracker.prevVy >= 3.0 && tracker.prevY !== null && clampedY >= tracker.prevY - 0.05)
    ) {
      tracker.wasBallistic = true;
    }

    if (safeVy < -1.0) {
      tracker.negVyMinY = tracker.negVyMinY === null ? clampedY : Math.min(tracker.negVyMinY, clampedY);
    } else {
      tracker.negVyMinY = null;
    }
    if (safeVy > 1.0) {
      tracker.posVyMaxY = tracker.posVyMaxY === null ? clampedY : Math.max(tracker.posVyMaxY, clampedY);
    } else {
      tracker.posVyMaxY = null;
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
    if (!isGroundRebound && tracker.prevVy !== null && tracker.prevVy < -1.0 && safeVy > 1.0) {
      if (safeVy - tracker.prevVy > 36 || (tracker.vyFlipCount || 0) >= 1) {
        return latchHoverClamp();
      }
      tracker.vyFlipCount = (tracker.vyFlipCount || 0) + 1;
    }
    const effPrevVy = tracker.prevVy !== null && tracker.prevVy > 0 ? Math.min(35, tracker.prevVy) : 0;
    const apexHeadroom =
      effPrevVy > 0
        ? (effPrevVy * effPrevVy) / (2 * 38 * gravityMult) + 0.2
        : 0.15;
    const antiGravity =
      (safeVy < -1.0 &&
        tracker.prevY !== null &&
        (clampedY > tracker.prevY + apexHeadroom ||
          (tracker.negVyMinY !== null && clampedY > tracker.negVyMinY + 0.15))) ||
      (safeVy > 1.0 &&
        clampedY > effectiveGroundY + 0.4 &&
        tracker.prevY !== null &&
        ((tracker.prevVy !== null && tracker.prevVy >= 0 && clampedY < tracker.prevY - 0.15) ||
          (tracker.posVyMaxY !== null && clampedY < tracker.posVyMaxY - 0.15)));
    if (antiGravity) {
      return latchHoverClamp();
    }

    if (isGroundRebound) {
      tracker.oscCount = 0;
      tracker.prevDir = 0;
    } else {
      const dy = tracker.prevY !== null ? clampedY - tracker.prevY : 0;
      const dir = dy > 0.05 ? 1 : dy < -0.05 ? -1 : 0;
      if (dir !== 0) {
        if (tracker.prevDir !== 0 && dir !== tracker.prevDir) {
          tracker.oscCount += 1;
        }
        tracker.prevDir = dir;
      }
      if (tracker.oscCount >= 2) {
        return latchHoverClamp();
      }
    }

    const prevOnGroundSurface =
      tracker.prevGroundY !== null &&
      tracker.prevY !== null &&
      tracker.prevY <= tracker.prevGroundY + 0.4;
    const prevOnRampSurface =
      prevOnGroundSurface && tracker.prevGroundY > 0.001;

    if (
      !tracker.wasBallistic &&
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
        )
    ) {
      tracker.wasBallistic = true;
    }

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
      if (tracker.wasBallistic && clampedY <= effectiveGroundY + 45.0) {
        if (tracker.apexStartAt === null) {
          tracker.apexStartAt = nowMs;
        }
        if (nowMs - tracker.apexStartAt <= maxApexMs) {
          inBallisticApex = true;
        } else {
          return latchHoverClamp();
        }
      } else {
        return latchHoverClamp();
      }
    } else {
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
    tracker.flatCount = isFlat ? tracker.flatCount + 1 : 0;
    if ((clampedY > effectiveGroundY + 2.5 && airborneMs > maxAirborneMs) || tracker.flatCount >= 2) {
      return latchHoverClamp();
    }

    tracker.prevY = clampedY;
    tracker.prevVy = safeVy;
    tracker.prevGroundY = effectiveGroundY;
    tracker.prevX = safeX;
    tracker.prevZ = safeZ;
    return clampedY;
  }

  function serializeRoomPlayer(client, spawnIndex = 0) {
    const room = client.roomCode ? rooms.get(client.roomCode) : null;
    const rules = room?.settings?.lobbyRules || {};
    const isHost = Boolean(room && room.hostId === client.id);
    const matchPart = isRoomMatchActive(room) ? room?.match?.participants?.get(client.id) : null;
    const rawRole = matchPart?.playerRole || client.profile.playerRole || 'runner';
    const effectiveRole =
      rules.allowPlayerCops === false && !isHost
        ? 'runner'
        : rawRole === 'cop'
          ? 'cop'
          : 'runner';
    const rawCopVeh = matchPart?.copVehicleId || client.profile.copVehicleId || 'cop_heli';
    const effectiveCopVeh = COP_VEHICLE_ID_SET.has(rawCopVeh)
      ? rawCopVeh
      : 'cop_heli';
    const effectiveMode =
      effectiveRole === 'cop'
        ? 'car_driver'
        : rules.allowModeChoice === false
          ? rules.universalCharacterMode || 'car_driver'
          : client.profile.characterMode;
    const effectiveVeh =
      rules.allowCarChoice === false
        ? rules.universalVehicleId || 'sedan'
        : RACER_VEHICLE_ID_SET.has(client.profile.vehicleId)
          ? client.profile.vehicleId
          : 'sedan';
    const allowPhoto = rules.allowCustomPhotos !== false;
    return {
      id: client.id,
      playerId: client.id,
      isHost,
      spawnIndex,
      name: client.profile.name,
      playerRole: effectiveRole,
      copVehicleId: effectiveCopVeh,
      characterMode: effectiveMode,
      vehicleId: effectiveVeh,
      primaryColor: client.profile.primaryColor,
      accentColor: client.profile.accentColor,
      avatarId: allowPhoto ? client.profile.avatarId || client.id : 'default_hero',
      avatarDataUrl: allowPhoto ? client.profile.avatarDataUrl || null : null,
      ready: Boolean(client.profile.ready),
      voiceState: client.voiceState || null,
    };
  }

  function serializeRoom(room) {
    const memberList = Array.from(room.clients.values());
    return {
      code: room.code,
      roomCode: room.code,
      hostId: room.hostId,
      state: room.state,
      settings: room.settings,
      players: memberList.map((c, idx) => serializeRoomPlayer(c, idx)),
    };
  }

  function broadcastRoomState(room) {
    if (!room) return;
    const snapshot = serializeRoom(room);
    broadcastRoom(room, {
      type: 'room_state',
      ...snapshot,
    });
  }

  function computeStandings(room, preferredWinnerTeam = null) {
    if (!room?.match) return [];
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - room.match.liveStartAt) / 1000);
    const list = Array.from(room.match.participants.values()).map((p) => {
      const liveSurvival = p.alive ? Math.max(p.survivalTime, elapsedSec) : p.survivalTime;
      return {
        ...p,
        survivalTime: Number(clampNum(liveSurvival, 0, 86400, 0).toFixed(2)),
      };
    });

    // Sort "Who Lasts Longer" (with winning team prioritized in Cops vs. Runners matches!)
    list.sort((a, b) => {
      if (preferredWinnerTeam) {
        const aWinTeam = (a.playerRole === 'cop' ? 'cop' : 'runner') === preferredWinnerTeam;
        const bWinTeam = (b.playerRole === 'cop' ? 'cop' : 'runner') === preferredWinnerTeam;
        if (aWinTeam !== bWinTeam) return aWinTeam ? -1 : 1;
      }
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (preferredWinnerTeam === 'cop' && (b.copsWrecked || 0) !== (a.copsWrecked || 0)) {
        return (b.copsWrecked || 0) - (a.copsWrecked || 0);
      }
      if (Math.abs(b.survivalTime - a.survivalTime) > 0.001) {
        return b.survivalTime - a.survivalTime;
      }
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
      characterMode: p.characterMode,
      vehicleId: p.vehicleId,
      primaryColor: p.primaryColor,
      accentColor: p.accentColor,
      avatarId: p.avatarId,
      alive: p.alive,
      survivalTime: Number(clampNum(p.survivalTime, 0, 86400, 0).toFixed(2)),
      score: Math.round(clampNum(p.score, 0, 10000000, 0)),
      copsWrecked: Math.round(clampNum(p.copsWrecked, 0, 100000, 0)),
      eliminatedReason: p.eliminatedReason,
      killerName: p.killerName,
      killerId: p.killerId || null,
    }));
  }

  function evaluateMatchEnd(room) {
    if (!room?.match || room.match.finished) return;
    const total = room.match.participants.size;
    if (total === 0) return;

    const participants = Array.from(room.match.participants.values());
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
      // Classic Multiplayer (>=2 players): crown last player standing when <=1 remains alive!
      // Solo room (1 player): finish when 0 remain alive.
      shouldFinish = (total >= 2 && alive.length <= 1) || alive.length === 0;
    }

    if (!shouldFinish) return;

    const maxEliminatedTime = participants
      .filter((p) => !p.alive)
      .reduce((mx, p) => Math.max(mx, p.survivalTime || 0), 0);
    const elapsedSec = Math.max(0, (Date.now() - room.match.liveStartAt) / 1000);
    for (const survivor of alive) {
      survivor.survivalTime = clampNum(
        Math.max(survivor.survivalTime || 0, elapsedSec, maxEliminatedTime + 0.05),
        0,
        86400,
        0
      );
    }

    room.match.finished = true;
    room.state = 'results';
    if (room.match.countdownTimer) {
      clearTimeout(room.match.countdownTimer);
      room.match.countdownTimer = null;
    }

    const standings = computeStandings(room, winnerTeam);
    const winner = standings[0] || null;

    broadcastRoom(room, {
      type: 'match_results',
      code: room.code,
      roomCode: room.code,
      winnerId: winner ? winner.id : null,
      winnerName: winner ? winner.name : null,
      winnerTeam,
      standings,
      leaderboard: standings,
    });
  }

  function removeClientFromRoom(client) {
    client._airborneState = null;
    client._lastPos = null;
    const hadVoiceState = Boolean(client.voiceState);
    client.voiceState = null;
    if (!client.roomCode) return;
    const room = rooms.get(client.roomCode);
    client.roomCode = null;
    if (!room) return;

    room.clients.delete(client.id);

    if (room.clients.size === 0) {
      if (room.match?.countdownTimer) clearTimeout(room.match.countdownTimer);
      rooms.delete(room.code);
      return;
    }

    // Automatic host promotion if host leaves!
    if (room.hostId === client.id) {
      const nextHost = room.clients.values().next().value;
      room.hostId = nextHost.id;
      if (room.hostSounds) room.hostSounds.clear();
      broadcastRoom(room, {
        type: 'sound_sync_clear',
        code: room.code,
        roomCode: room.code,
      });
      broadcastRoom(room, {
        type: 'host_promoted',
        code: room.code,
        hostId: nextHost.id,
        hostName: nextHost.profile.name,
      });
    }

    // If match is underway and disconnected player was still alive, mark eliminated
    if (room.match && !room.match.finished) {
      const part = room.match.participants.get(client.id);
      if (part && part.alive) {
        part.alive = false;
        part.eliminatedReason = 'disconnected';
        part.survivalTime = clampNum(
          Math.max(
            part.survivalTime || 0,
            Math.max(0, (Date.now() - room.match.liveStartAt) / 1000)
          ),
          0,
          86400,
          0
        );
        broadcastRoom(room, {
          type: 'player_eliminated',
          playerId: client.id,
          playerName: part.name,
          reason: 'disconnected',
          killerName: null,
          killerId: null,
          announcement: `${part.name} disconnected!`,
          survivalTime: Number(part.survivalTime.toFixed(2)),
          standings: computeStandings(room),
        });
        evaluateMatchEnd(room);
      }
    }

    if (hadVoiceState) {
      broadcastRoom(room, {
        type: 'voice_state',
        playerId: client.id,
        joined: false,
        micMuted: true,
        speaking: false,
        carStereoActive: false,
        trackMap: null,
        left: true,
      });
    }

    broadcastRoomState(room);
  }

  function formatEliminationAnnouncement(playerName, reason, killerName, isNuke = false) {
    if (reason === 'nuked' || isNuke) {
      return killerName ? `☢️ ${killerName} NUKED ${playerName}!` : `☢️ ${playerName} was NUKED!`;
    }
    if (killerName) {
      if (reason === 'drowned') return `${killerName} slammed ${playerName} into the river!`;
      if (reason === 'busted') return `${killerName} boxed ${playerName} into the cops — BUSTED!`;
      return `${killerName} wrecked ${playerName}!`;
    }
    if (reason === 'drowned') return `${playerName} drowned in the river!`;
    if (reason === 'busted') return `${playerName} got BUSTED by the police!`;
    return `${playerName} WRECKED out!`;
  }

  function handleWsMessage(client, msg) {
    if (!msg || typeof msg !== 'object') return;
    const type = msg.type;

    switch (type) {
      case 'ping': {
        sendJson(client, { type: 'pong', clientTime: msg.clientTime || Date.now(), serverTime: Date.now() });
        break;
      }

      case 'create_room': {
        removeClientFromRoom(client);
        Object.assign(client.profile, sanitizeProfile(msg.profile || msg, client.profile.name));
        const code = generateRoomCode();
        const settings = sanitizeRoomSettingsSafe(createDefaultRoomSettings(), msg.settings);
        const room = {
          code,
          hostId: client.id,
          state: 'lobby',
          settings,
          clients: new Map([[client.id, client]]),
          hostSounds: new Map(), // slot -> { slot, dataUrl, label }
          match: null,
          createdAt: Date.now(),
        };
        rooms.set(code, room);
        client.roomCode = code;

        const serialized = serializeRoom(room);
        sendJson(client, {
          type: 'room_joined',
          code,
          roomCode: code,
          playerId: client.id,
          isHost: true,
          room: serialized,
        });
        broadcastRoomState(room);
        break;
      }

      case 'join_room': {
        const rawCode = String(msg.code || msg.roomCode || '')
          .trim()
          .toUpperCase();
        const room = rooms.get(rawCode);
        if (!room) {
          sendJson(client, { type: 'error', code: 'ROOM_NOT_FOUND', message: `Room "${rawCode}" not found.` });
          return;
        }
        if (room.clients.size >= MAX_ROOM_PLAYERS && !room.clients.has(client.id)) {
          sendJson(client, { type: 'error', code: 'ROOM_FULL', message: `Room "${rawCode}" is full (max 16).` });
          return;
        }
        if (isRoomMatchActive(room) && !room.match?.participants?.has(client.id)) {
          sendJson(client, {
            type: 'error',
            code: 'MATCH_IN_PROGRESS',
            message: `Room "${rawCode}" already has a match in progress.`,
          });
          return;
        }

        if (client.roomCode && client.roomCode !== rawCode) {
          removeClientFromRoom(client);
        }

        Object.assign(client.profile, sanitizeProfile(msg.profile || msg, client.profile.name));
        room.clients.set(client.id, client);
        client.roomCode = rawCode;

        const serialized = serializeRoom(room);
        sendJson(client, {
          type: 'room_joined',
          code: rawCode,
          roomCode: rawCode,
          playerId: client.id,
          isHost: room.hostId === client.id,
          room: serialized,
        });
        broadcastRoomState(room);
        if (
          room.hostId !== client.id &&
          room.settings?.lobbyRules?.shareHostSounds !== false &&
          room.hostSounds &&
          room.hostSounds.size > 0
        ) {
          const hostClient = room.clients.get(room.hostId);
          const hostName = hostClient?.profile?.name || 'Host';
          for (const entry of room.hostSounds.values()) {
            sendJson(client, {
              type: 'sound_sync',
              slot: entry.slot,
              dataUrl: entry.dataUrl,
              label: entry.label,
              hostName,
            });
          }
        }
        break;
      }

      case 'leave_room': {
        removeClientFromRoom(client);
        sendJson(client, { type: 'room_left' });
        break;
      }

      case 'update_profile': {
        const patch = sanitizeProfile(msg.profile || msg, client.profile.name);
        if (client.roomCode) {
          const room = rooms.get(client.roomCode);
          if (isRoomMatchActive(room)) {
            delete patch.playerRole;
            delete patch.copVehicleId;
          }
          Object.assign(client.profile, patch);
          if (room) broadcastRoomState(room);
        } else {
          Object.assign(client.profile, patch);
          sendJson(client, { type: 'profile_ack', profile: client.profile });
        }
        break;
      }

      case 'update_room_settings': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || room.hostId !== client.id) {
          sendJson(client, { type: 'error', code: 'NOT_HOST', message: 'Only the host can update room settings.' });
          return;
        }
        const rawPatch = isPlainObj(msg.settings) ? msg.settings : msg;
        room.settings = sanitizeRoomSettingsSafe(room.settings, rawPatch);
        broadcastRoom(room, {
          type: 'room_settings_updated',
          code: room.code,
          roomCode: room.code,
          settings: room.settings,
        });
        broadcastRoomState(room);
        break;
      }

      case 'kick_player': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || room.hostId !== client.id) return;
        const targetId = String(msg.targetId || '');
        if (!targetId || targetId === client.id) return;
        const targetClient = room.clients.get(targetId);
        if (targetClient) {
          removeClientFromRoom(targetClient);
          sendJson(targetClient, { type: 'kicked', message: 'Removed from lobby by Lobby Manager.' });
        }
        break;
      }

      case 'start_match': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || room.hostId !== client.id) {
          sendJson(client, { type: 'error', code: 'NOT_HOST', message: 'Only the host can start the match.' });
          return;
        }

        if (room.match?.countdownTimer) clearTimeout(room.match.countdownTimer);
        const rawSeed =
          msg.seed !== undefined && msg.seed !== null && msg.seed !== ''
            ? Number(msg.seed)
            : NaN;
        const parsedSeed = Number.isFinite(rawSeed) ? Math.floor(Math.abs(rawSeed)) : 0;
        const candidateSeed =
          parsedSeed > 0
            ? Math.min(2147483647, parsedSeed)
            : Math.floor(100000 + Math.random() * 900000);
        room.settings = sanitizeRoomSettingsSafe(room.settings, { worldSeed: candidateSeed });
        const seed = room.settings.worldSeed;
        room.state = 'countdown';

        const countdownSec = 3;
        const now = Date.now();
        const startAt = now + countdownSec * 1000;
        const participants = new Map();
        const playersPayload = [];

        let idx = 0;
        let initialRunners = 0;
        let initialCops = 0;
        for (const member of room.clients.values()) {
          member._airborneState = null;
          const spawnIndex = idx++;
          member._spawnIndex = spawnIndex;
          member._lastPos = getSpawnGridPos(spawnIndex);
          const serializedPlayer = serializeRoomPlayer(member, spawnIndex);
          if (serializedPlayer.playerRole === 'cop') initialCops++;
          else initialRunners++;
          participants.set(member.id, {
            id: member.id,
            name: serializedPlayer.name,
            spawnIndex,
            playerRole: serializedPlayer.playerRole,
            copVehicleId: serializedPlayer.copVehicleId,
            characterMode: serializedPlayer.characterMode,
            vehicleId: serializedPlayer.vehicleId,
            primaryColor: serializedPlayer.primaryColor,
            accentColor: serializedPlayer.accentColor,
            avatarId: serializedPlayer.avatarId || member.id,
            alive: true,
            survivalTime: 0,
            score: 0,
            copsWrecked: 0,
            stars: room.settings.startStars || 1,
            eliminatedReason: null,
            killerName: null,
            killerId: null,
          });
          playersPayload.push(serializedPlayer);
        }

        room.match = {
          seed,
          createdAt: now,
          liveStartAt: startAt,
          finished: false,
          isTeamVsMatch: initialRunners >= 1 && initialCops >= 1,
          participants,
          countdownTimer: setTimeout(() => {
            if (room.state === 'countdown' && room.match && !room.match.finished) {
              room.state = 'playing';
              room.match.liveStartAt = Date.now();
              broadcastRoom(room, {
                type: 'match_start',
                code: room.code,
                roomCode: room.code,
                seed,
                settings: room.settings,
                players: playersPayload,
              });
            }
          }, countdownSec * 1000),
        };
        room.match.countdownTimer.unref?.();

        broadcastRoom(room, {
          type: 'match_countdown',
          code: room.code,
          roomCode: room.code,
          countdown: countdownSec,
          countdownSec,
          startAt,
          seed,
          settings: room.settings,
          players: playersPayload,
        });
        break;
      }

      case 'player_state': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        const matchActive = isRoomMatchActive(room);
        if (matchActive && !room.match?.participants?.has(client.id)) return;

        const st = isPlainObj(msg.state) ? msg.state : isPlainObj(msg) ? msg : {};
        const rules = room.settings?.lobbyRules || {};
        const isHost = room.hostId === client.id;
        const matchPart = matchActive ? room.match?.participants?.get(client.id) : null;
        const rawRole = matchPart?.playerRole || client.profile.playerRole || 'runner';
        const effectiveRole = rules.allowPlayerCops === false && !isHost ? 'runner' : rawRole === 'cop' ? 'cop' : 'runner';
        const rawCopVeh = matchPart?.copVehicleId || client.profile.copVehicleId || 'cop_heli';
        const effectiveCopVeh = COP_VEHICLE_ID_SET.has(rawCopVeh)
          ? rawCopVeh
          : COP_VEHICLE_ID_SET.has(client.profile.copVehicleId)
            ? client.profile.copVehicleId
            : 'cop_heli';
        const rawMode = st.characterMode;
        const validRawMode =
          rawMode === 'car_driver' || rawMode === 'photo_car' || rawMode === 'runner'
            ? rawMode
            : client.profile.characterMode || 'car_driver';
        const effectiveMode =
          effectiveRole === 'cop'
            ? 'car_driver'
            : rules.allowModeChoice === false
              ? rules.universalCharacterMode || 'car_driver'
              : validRawMode;
        const rawVeh = st.vehicleId;
        const validRawVeh =
          typeof rawVeh === 'string' && RACER_VEHICLE_ID_SET.has(rawVeh)
            ? rawVeh
            : RACER_VEHICLE_ID_SET.has(client.profile.vehicleId)
              ? client.profile.vehicleId
              : 'sedan';
        const effectiveVeh =
          rules.allowCarChoice === false ? rules.universalVehicleId || 'sedan' : validRawVeh;
        const allowPhoto = rules.allowCustomPhotos !== false;
        const effectiveAvatarId = allowPhoto
          ? typeof st.avatarId === 'string'
            ? st.avatarId.slice(0, 48)
            : client.profile.avatarId || client.id
          : 'default_hero';
        const safeAngle = clampNum(st.angle, -1000, 1000, 0);
        const safeTurret = clampNum(st.turretAngle, -1000, 1000, safeAngle);
        const safeMaxHp = clampNum(st.maxHp, 1, 5000, 100);
        const safeHp = clampNum(st.hp, 0, safeMaxHp, safeMaxHp);
        const isFlying = effectiveRole === 'cop' && effectiveCopVeh === 'cop_heli';
        const safeGroundY = isFlying
          ? clampNum(st.groundY, -20, 45, 0)
          : clampNum(st.groundY, -5, 5.05, 0);
        const safeVy = clampNum(st.vy, -400, 400, 0);
        const rawY = clampNum(st.y, -200, 1000, 0);
        const safeY = isFlying
          ? rawY
          : resolveNonFlyingServerY(
              client,
              rawY,
              safeVy,
              safeGroundY,
              Boolean(st.flying),
              st.x,
              st.z,
              effectiveRole !== 'cop' && effectiveMode === 'runner'
            );
        const isMatchLive = Boolean(
          room.match &&
            room.state !== 'countdown' &&
            room.match.liveStartAt > 0 &&
            Date.now() >= room.match.liveStartAt
        );
        const maxAllowedSurvival = isMatchLive
          ? Math.min(86400, Math.max(0, (Date.now() - room.match.liveStartAt) / 1000) + 2.0)
          : 0;
        const activeMatchPart = room.match?.participants?.get(client.id) || null;
        const cleanState = {
          id: client.id,
          playerId: client.id,
          name: client.profile.name,
          playerRole: effectiveRole,
          copVehicleId: effectiveCopVeh,
          flying: isFlying,
          groundY: safeGroundY,
          turretAngle: safeTurret,
          copMissileCooldown: clampNum(st.copMissileCooldown, 0, 60, 0),
          characterMode: effectiveMode,
          vehicleId: effectiveVeh,
          primaryColor:
            typeof st.primaryColor === 'string' ? st.primaryColor.slice(0, 16) : client.profile.primaryColor,
          accentColor:
            typeof st.accentColor === 'string' ? st.accentColor.slice(0, 16) : client.profile.accentColor,
          avatarId: effectiveAvatarId,
          x: clampNum(st.x, -5000, 5000, 0),
          y: safeY,
          z: clampNum(st.z, -5000, 5000, 0),
          vx: clampNum(st.vx, -400, 400, 0),
          vy: safeVy,
          vz: clampNum(st.vz, -400, 400, 0),
          angle: safeAngle,
          speed: clampNum(st.speed, -400, 400, 0),
          drifting: Boolean(st.drifting),
          scale: clampNum(st.scale, 0.25, 10, 1.0),
          hp: safeHp,
          maxHp: safeMaxHp,
          alive: activeMatchPart?.alive === false ? false : st.alive !== false,
          survivalTime: clampNum(st.survivalTime, 0, maxAllowedSurvival, 0),
          stars: clampNum(st.stars, 0, 5, 1),
          score: clampNum(st.score, 0, 10000000, 0),
          copsWrecked: clampNum(st.copsWrecked, 0, 100000, 0),
          activeBuffs: sanitizeActiveBuffs(st.activeBuffs),
          sentAt: Date.now(),
        };
        client._lastPos = { x: cleanState.x, z: cleanState.z };

        if (room.match && room.match.participants.has(client.id)) {
          const part = room.match.participants.get(client.id);
          if (part.alive) {
            part.survivalTime = clampNum(
              Math.max(part.survivalTime, cleanState.survivalTime),
              0,
              maxAllowedSurvival,
              0
            );
            part.score = cleanState.score;
            part.copsWrecked = cleanState.copsWrecked;
            part.stars = cleanState.stars;
          }
        }

        broadcastRoom(
          room,
          {
            type: 'player_state',
            playerId: client.id,
            state: cleanState,
          },
          client.id
        );
        break;
      }

      case 'ability_event': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        if (isRoomMatchActive(room) || room.match) {
          const part = room.match?.participants?.get(client.id);
          if (!part || part.alive === false) return;
        }
        const rawEv = isPlainObj(msg.event) ? msg.event : isPlainObj(msg) ? msg : null;
        const evPayload = sanitizeAbilityEventPayload(rawEv);
        if (!evPayload) return;
        if (!isAbilityEnabledForEvent(room.settings, evPayload)) return;
        const evId = evPayload.abilityId || evPayload.kind || evPayload.type;
        if (evId === 'tactical_nuke') {
          const tId = typeof evPayload.targetId === 'string' ? evPayload.targetId.trim() : '';
          if (!tId || tId === String(client.id)) return;
          if (isRoomMatchActive(room) || room.match) {
            const tPart = room.match?.participants?.get(tId);
            if (!tPart || tPart.alive === false) return;
          } else if (!room.clients.has(tId)) {
            return;
          }
          const tClient = room.clients.get(tId);
          const tPos = tClient?._lastPos || getSpawnGridPos(room.match?.participants?.get(tId)?.spawnIndex ?? tClient?._spawnIndex ?? 0);
          client._recentNukeTarget = { targetId: tId, x: tPos.x, z: tPos.z, at: Date.now() };
        }
        if (SPATIAL_ORIGIN_BOUNDED_ABILITIES.has(evId)) {
          const matchPart = room.match?.participants?.get(client.id);
          const refPos =
            client._lastPos && Number.isFinite(client._lastPos.x) && Number.isFinite(client._lastPos.z)
              ? client._lastPos
              : getSpawnGridPos(matchPart?.spawnIndex ?? client._spawnIndex ?? 0);
          if (Math.hypot(evPayload.x - refPos.x, evPayload.z - refPos.z) > 95) {
            return;
          }
        }
        if (evId === 'cop_missile' || evId === 'cop_siren_surge' || evId === 'cop_surge') {
          const rules = room.settings?.lobbyRules || {};
          const isHost = room.hostId === client.id;
          const matchPart = room.match?.participants?.get(client.id);
          const rawRole = matchPart?.playerRole || client.profile.playerRole || 'runner';
          const effectiveRole =
            rules.allowPlayerCops === false && !isHost
              ? 'runner'
              : rawRole === 'cop'
                ? 'cop'
                : 'runner';
          const rawCopVeh = matchPart?.copVehicleId || client.profile.copVehicleId || 'cop_heli';
          const effectiveCopVeh = COP_VEHICLE_ID_SET.has(rawCopVeh) ? rawCopVeh : 'cop_heli';
          if (evId === 'cop_missile') {
            if (effectiveRole !== 'cop' || (effectiveCopVeh !== 'cop_heli' && effectiveCopVeh !== 'cop_tank')) {
              return;
            }
            evPayload.sourceUnit = effectiveCopVeh === 'cop_tank' ? 'tank' : 'heli';
          } else {
            if (effectiveRole !== 'cop' || (effectiveCopVeh !== 'cop_cruiser' && effectiveCopVeh !== 'cop_swat')) {
              return;
            }
          }
        }
        broadcastRoom(
          room,
          {
            type: 'ability_event',
            playerId: client.id,
            playerName: client.profile.name,
            event: {
              ...evPayload,
              playerId: client.id,
              ownerName: client.profile.name,
            },
          },
          client.id
        );
        break;
      }

      case 'pvp_bump': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        if (isRoomMatchActive(room) || room.match) {
          const part = room.match?.participants?.get(client.id);
          if (!part || part.alive === false) return;
        }
        if (room.settings?.lobbyRules?.pvpEnabled === false) return;
        const targetId = typeof msg.targetId === 'string' ? msg.targetId.trim().slice(0, 48) : '';
        if (!targetId || targetId === String(client.id)) return;
        if (isRoomMatchActive(room) || room.match) {
          const tPart = room.match?.participants?.get(targetId);
          if (!tPart || tPart.alive === false) return;
        } else if (!room.clients.has(targetId)) {
          return;
        }
        const cleanBump = clampPvpBumpPayload(msg);
        if (!cleanBump) return;
        broadcastRoom(
          room,
          {
            type: 'pvp_bump',
            fromId: client.id,
            fromName: client.profile.name,
            targetId,
            ...cleanBump,
          },
          client.id
        );
        break;
      }

      case 'building_damage': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || !room.settings?.destructibleBuildingsEnabled) return;
        if (isRoomMatchActive(room) || room.match) {
          const part = room.match?.participants?.get(client.id);
          if (!part || part.alive === false) return;
        }
        const clean = sanitizeBuildingDamagePayload(msg);
        if (!clean) return;
        const matchPart = room.match?.participants?.get(client.id);
        const refPos =
          client._lastPos && Number.isFinite(client._lastPos.x) && Number.isFinite(client._lastPos.z)
            ? client._lastPos
            : getSpawnGridPos(matchPart?.spawnIndex ?? client._spawnIndex ?? 0);
        if (!isBuildingDamagePayloadInRange(clean, refPos, client._recentNukeTarget, room)) return;
        broadcastRoom(
          room,
          {
            type: 'building_damage',
            playerId: client.id,
            playerName: client.profile.name,
            ...clean,
          },
          client.id
        );
        break;
      }

      case 'sound_sync': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || room.hostId !== client.id) {
          sendJson(client, { type: 'error', code: 'NOT_HOST', message: 'Only the host can sync lobby sounds.' });
          return;
        }
        const slot = typeof msg.slot === 'string' ? msg.slot : '';
        if (!VALID_SOUND_SLOTS.has(slot)) return;
        const rawDataUrl = msg.dataUrl;
        let cleanDataUrl = null;
        if (rawDataUrl !== null && rawDataUrl !== undefined && rawDataUrl !== '') {
          if (
            typeof rawDataUrl !== 'string' ||
            rawDataUrl.length > MAX_SOUND_DATA_URL_LEN ||
            !SAFE_AUDIO_DATA_URL_RE.test(rawDataUrl)
          ) {
            sendJson(client, {
              type: 'error',
              code: 'INVALID_SOUND',
              message: 'Invalid or oversized lobby sound payload.',
            });
            return;
          }
          cleanDataUrl = rawDataUrl;
        }
        const cleanLabel =
          typeof msg.label === 'string' && msg.label.trim()
            ? msg.label.trim().slice(0, 32)
            : 'Host Sound';
        if (!room.hostSounds) room.hostSounds = new Map();
        if (cleanDataUrl) {
          room.hostSounds.set(slot, { slot, dataUrl: cleanDataUrl, label: cleanLabel });
        } else {
          room.hostSounds.delete(slot);
        }
        broadcastRoom(room, {
          type: 'sound_sync',
          slot,
          dataUrl: cleanDataUrl,
          label: cleanLabel,
          hostName: client.profile.name,
        });
        break;
      }

      case 'sound_sync_clear': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || room.hostId !== client.id) {
          sendJson(client, { type: 'error', code: 'NOT_HOST', message: 'Only the host can clear lobby sounds.' });
          return;
        }
        if (room.hostSounds) room.hostSounds.clear();
        broadcastRoom(room, {
          type: 'sound_sync_clear',
          code: room.code,
          roomCode: room.code,
        });
        break;
      }

      case 'horn_event': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        if (isRoomMatchActive(room) || room.match) {
          const part = room.match?.participants?.get(client.id);
          if (!part || part.alive === false) return;
        }
        broadcastRoom(
          room,
          {
            type: 'horn_event',
            playerId: client.id,
            playerName: client.profile.name,
            x: finiteOr(msg.x, 0),
            z: finiteOr(msg.z, 0),
          },
          client.id
        );
        break;
      }

      case 'player_eliminated': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || !room.match) return;

        const part = room.match.participants.get(client.id);
        if (!part || !part.alive) return;

        const reason =
          msg.reason === 'nuked' || msg.isNuke
            ? 'nuked'
            : msg.reason === 'drowned' || msg.reason === 'wrecked' || msg.reason === 'busted'
              ? msg.reason
              : 'busted';
        const killerName = typeof msg.killerName === 'string' && msg.killerName.trim()
          ? msg.killerName.trim().slice(0, 22)
          : null;
        const killerId = typeof msg.killerId === 'string' && msg.killerId.trim()
          ? msg.killerId.trim().slice(0, 48)
          : null;
        const isMatchLive = Boolean(
          room.state !== 'countdown' &&
            room.match.liveStartAt > 0 &&
            Date.now() >= room.match.liveStartAt
        );
        const elapsed = isMatchLive ? clampNum((Date.now() - room.match.liveStartAt) / 1000, 0, 86400, 0) : 0;
        const maxAllowedSurvival = isMatchLive ? Math.min(86400, elapsed + 2.0) : 0;
        const reportedSurvival = clampNum(msg.survivalTime, 0, maxAllowedSurvival, 0);
        const finalSurvival = reportedSurvival > 0
          ? reportedSurvival
          : Math.min(maxAllowedSurvival, Math.max(part.survivalTime, elapsed));

        part.alive = false;
        part.survivalTime = Number(clampNum(finalSurvival, 0, maxAllowedSurvival, 0).toFixed(2));
        const cleanScore = finiteOr(msg.score, null);
        if (cleanScore !== null) part.score = Math.round(clampNum(cleanScore, 0, 10000000, 0));
        const cleanCops = finiteOr(msg.copsWrecked, null);
        if (cleanCops !== null) part.copsWrecked = Math.round(clampNum(cleanCops, 0, 100000, 0));
        part.eliminatedReason = reason;
        part.killerName = killerName;
        part.killerId = killerId;

        const announcement = formatEliminationAnnouncement(part.name, reason, killerName, Boolean(msg.isNuke));
        broadcastRoom(room, {
          type: 'player_eliminated',
          playerId: client.id,
          playerName: part.name,
          reason,
          killerName,
          killerId,
          announcement,
          survivalTime: part.survivalTime,
          standings: computeStandings(room),
        });

        evaluateMatchEnd(room);
        break;
      }

      case 'return_to_lobby': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        if (room.state !== 'results' && room.hostId !== client.id) return;
        if (room.match?.countdownTimer) clearTimeout(room.match.countdownTimer);
        room.match = null;
        room.state = 'lobby';
        for (const member of room.clients.values()) {
          member._airborneState = null;
          member._lastPos = null;
        }
        broadcastRoom(room, {
          type: 'return_to_lobby',
          code: room.code,
          roomCode: room.code,
        });
        broadcastRoomState(room);
        break;
      }

      case 'rtc_signal': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || !room.clients.has(client.id)) return;
        const targetId = typeof msg.targetId === 'string' ? msg.targetId.trim().slice(0, 64) : '';
        if (!targetId || targetId === client.id || !room.clients.has(targetId)) return;
        const signalType = typeof msg.signalType === 'string' ? msg.signalType : '';
        if (!VALID_RTC_SIGNAL_TYPES.has(signalType)) return;
        const out = {
          type: 'rtc_signal',
          fromId: client.id,
          targetId,
          signalType,
        };
        if (signalType === 'offer' || signalType === 'answer') {
          const cleanSdp = sanitizeSdpPayload(msg.sdp, signalType);
          if (!cleanSdp) return;
          out.sdp = cleanSdp;
          if (msg.trackMap !== undefined) {
            const tm = sanitizeTrackMap(msg.trackMap);
            if (tm) out.trackMap = tm;
          }
        } else if (signalType === 'ice') {
          const cand = sanitizeIceCandidate(msg.candidate);
          if (cand === undefined) return;
          out.candidate = cand;
        } else if (signalType === 'ice_batch') {
          if (!Array.isArray(msg.candidates) || msg.candidates.length === 0) return;
          const cleanList = [];
          const maxInspect = Math.min(msg.candidates.length, 256);
          for (let i = 0; i < maxInspect && cleanList.length < 64; i++) {
            const cand = sanitizeIceCandidate(msg.candidates[i]);
            if (cand !== undefined) cleanList.push(cand);
          }
          if (cleanList.length === 0) return;
          out.candidates = cleanList;
        } else if (signalType === 'track_map') {
          const tm = sanitizeTrackMap(msg.trackMap);
          if (!tm) return;
          out.trackMap = tm;
        }
        if (Buffer.byteLength(JSON.stringify(out), 'utf8') > MAX_RTC_SIGNAL_BYTES) return;
        sendToPeer(room, targetId, out);
        break;
      }

      case 'voice_state': {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || !room.clients.has(client.id)) return;
        const cleanVoice = sanitizeVoiceState(msg);
        client.voiceState = cleanVoice;
        broadcastRoom(
          room,
          {
            type: 'voice_state',
            playerId: client.id,
            ...cleanVoice,
          },
          client.id
        );
        break;
      }

      default:
        break;
    }
  }

  function closeClient(client, code = 1000, reason = '') {
    if (!client || client.closed) return;
    client.closed = true;
    clients.delete(client.id);
    removeClientFromRoom(client);
    if (!client.socket.destroyed) {
      try {
        client.socket.write(encodeWsFrame(0x8, createClosePayload(code, reason)));
        client.socket.end();
      } catch {
        client.socket.destroy();
      }
    }
  }

  function consumeWsFrames(client, chunk) {
    client.readBuf = client.readBuf.length === 0 ? chunk : Buffer.concat([client.readBuf, chunk]);

    while (client.readBuf.length >= 2 && !client.closed) {
      const buf = client.readBuf;
      const b0 = buf[0];
      const b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      const len7 = b1 & 0x7f;

      let offset = 2;
      let payloadLen = len7;

      if (len7 === 126) {
        if (buf.length < 4) break;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (len7 === 127) {
        if (buf.length < 10) break;
        const hi = buf.readUInt32BE(2);
        const lo = buf.readUInt32BE(6);
        payloadLen = hi * 0x100000000 + lo;
        offset = 10;
      }

      if (payloadLen > MAX_WS_PAYLOAD) {
        closeClient(client, 1009, 'Payload too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const frameTotal = offset + maskLen + payloadLen;
      if (buf.length < frameTotal) break;

      const payload = Buffer.from(buf.subarray(offset + maskLen, frameTotal));
      if (masked) {
        const m0 = buf[offset];
        const m1 = buf[offset + 1];
        const m2 = buf[offset + 2];
        const m3 = buf[offset + 3];
        const mask = [m0, m1, m2, m3];
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i & 3];
        }
      }

      client.readBuf = buf.subarray(frameTotal);

      // Control frames (Close 0x8, Ping 0x9, Pong 0xA)
      if (opcode === 0x8) {
        closeClient(client, 1000, 'Normal closure');
        return;
      }
      if (opcode === 0x9) {
        if (!client.socket.destroyed) {
          client.socket.write(encodeWsFrame(0xA, payload));
        }
        continue;
      }
      if (opcode === 0xA) {
        client.lastPong = Date.now();
        continue;
      }

      // Data frames (Continuation 0x0, Text 0x1, Binary 0x2)
      if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        client.fragmentBytes += payload.length;
        if (client.fragmentBytes > MAX_WS_PAYLOAD) {
          closeClient(client, 1009, 'Fragmented message too large');
          return;
        }
        client.fragments.push(payload);

        if (fin) {
          const fullBuf =
            client.fragments.length === 1 ? client.fragments[0] : Buffer.concat(client.fragments);
          client.fragments = [];
          client.fragmentBytes = 0;

          try {
            const parsed = JSON.parse(fullBuf.toString('utf8'));
            handleWsMessage(client, parsed);
          } catch {
            sendJson(client, { type: 'error', code: 'BAD_JSON', message: 'Malformed JSON message' });
          }
        }
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const hostHeader = req.headers.host || 'localhost';
      const parsedUrl = new URL(req.url || '/', `http://${hostHeader}`);
      const pathname = parsedUrl.pathname;

      if (pathname === '/api/network-info' && (req.method === 'GET' || req.method === 'HEAD')) {
        const addr = server.address();
        const activePort = typeof addr === 'object' && addr ? addr.port : 4567;
        const info = getNetworkInfo(activePort);
        const body = JSON.stringify(info);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      const rawPathPart = String(req.url || '/').split('?')[0];
      let decodedRaw;
      let relPath;
      try {
        decodedRaw = decodeURIComponent(rawPathPart);
        relPath = decodeURIComponent(pathname);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }
      if (decodedRaw.includes('..') || decodedRaw.includes('\0') || relPath.includes('\0')) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (relPath === '/' || relPath === '') relPath = '/index.html';

      const targetPath = path.resolve(PUBLIC_DIR, `.${relPath}`);
      if (targetPath !== PUBLIC_DIR && !targetPath.startsWith(PUBLIC_DIR + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      let stat;
      try {
        stat = await fs.stat(targetPath);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const finalFile = stat.isDirectory() ? path.join(targetPath, 'index.html') : targetPath;
      const ext = path.extname(finalFile).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      let fileBytes;
      try {
        fileBytes = await fs.readFile(finalFile);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': fileBytes.length,
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : fileBytes);
    } catch {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('Internal Server Error');
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const upgradeHeader = String(req.headers.upgrade || '').toLowerCase();
    const wsKey = req.headers['sec-websocket-key'];
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (upgradeHeader !== 'websocket' || !wsKey || (parsedUrl.pathname !== '/ws' && parsedUrl.pathname !== '/')) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const acceptKey = crypto
      .createHash('sha1')
      .update(wsKey.trim() + WS_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${acceptKey}`,
        '\r\n',
      ].join('\r\n')
    );
    socket.setNoDelay(true);

    const num = nextClientNum++;
    const id = `p_${num}_${crypto.randomBytes(3).toString('hex')}`;
    const client = {
      id,
      socket,
      roomCode: null,
      closed: false,
      lastPong: Date.now(),
      readBuf: Buffer.alloc(0),
      fragments: [],
      fragmentBytes: 0,
      voiceState: null,
      profile: {
        name: `Player ${num}`,
        playerRole: 'runner',
        copVehicleId: 'cop_heli',
        characterMode: 'car_driver',
        vehicleId: 'sedan',
        primaryColor: '#ef4444',
        accentColor: '#fef08a',
        avatarId: 'default_hero',
        avatarDataUrl: null,
        ready: true,
      },
    };
    clients.set(id, client);

    sendJson(client, {
      type: 'welcome',
      playerId: id,
      serverTime: Date.now(),
    });

    if (head && head.length > 0) {
      consumeWsFrames(client, head);
    }

    socket.on('data', (chunk) => consumeWsFrames(client, chunk));
    socket.on('close', () => closeClient(client));
    socket.on('end', () => closeClient(client));
    socket.on('error', () => closeClient(client));
  });

  // RFC-6455 Ping keepalive every 20s
  const keepAliveTimer = setInterval(() => {
    const now = Date.now();
    const pingFrame = encodeWsFrame(0x9, Buffer.from('sk'));
    for (const client of clients.values()) {
      if (now - client.lastPong > 65000) {
        closeClient(client, 1001, 'Ping timeout');
        continue;
      }
      if (!client.socket.destroyed) {
        try {
          client.socket.write(pingFrame);
        } catch {
          closeClient(client);
        }
      }
    }
  }, 20000);
  keepAliveTimer.unref?.();

  server.on('close', () => {
    clearInterval(keepAliveTimer);
    for (const client of clients.values()) {
      client.socket.destroy();
    }
    clients.clear();
    rooms.clear();
  });

  return { server, clients, rooms };
}

export function startServer(customPort, customHost = '0.0.0.0') {
  const rawPort =
    customPort !== undefined
      ? Number(customPort)
      : process.env.PORT !== undefined && process.env.PORT !== ''
        ? Number(process.env.PORT)
        : 4567;
  const safePort = Number.isFinite(rawPort) && !FORBIDDEN_PORTS.has(rawPort) ? rawPort : 4567;
  const host = process.env.HOST || customHost || '0.0.0.0';

  const { server, clients, rooms } = createSmashyServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(safePort, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : safePort;
      const netInfo = getNetworkInfo(boundPort);
      resolve({ server, port: boundPort, netInfo, clients, rooms });
    });
  });
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  startServer()
    .then(({ port, netInfo }) => {
      console.log(`Smashy Kart server listening on http://0.0.0.0:${port}`);
      console.log(`Shareable Phone Wi-Fi URL: ${netInfo.shareBaseUrl}`);
    })
    .catch((err) => {
      console.error('Failed to start Smashy Kart server:', err);
      process.exitCode = 1;
    });
}
