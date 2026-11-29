// Shared E2E Harness Helpers (Zero-Dependency Node v24 ESM)
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const WORKSPACE_ROOT = path.resolve(__dirname, '../..');
const FORBIDDEN_PORTS = new Set([8766, 8767, 8800]);

export class ContractMissingError extends Error {
  constructor(message) {
    super(`[Contract Missing]: ${message}`);
    this.name = 'ContractMissingError';
  }
}

export function assertContract(cond, message) {
  if (!cond) {
    throw new ContractMissingError(message);
  }
}

export function requireExport(mod, name, label = 'module') {
  assertContract(mod && mod[name] !== undefined, `${label} must export "${name}"`);
  return mod[name];
}

let _cachedMods = null;
export async function loadModules() {
  if (_cachedMods) return _cachedMods;
  const [config, world, models, renderer3d, abilities, physicsAi, multiplayer, server] = await Promise.all([
    import('../../public/js/config.js'),
    import('../../public/js/world.js'),
    import('../../public/js/models.js'),
    import('../../public/js/renderer3d.js'),
    import('../../public/js/abilities.js'),
    import('../../public/js/physics_ai.js'),
    import('../../public/js/multiplayer.js'),
    import('../../server.mjs'),
  ]);
  _cachedMods = { config, world, models, renderer3d, abilities, physicsAi, multiplayer, server };
  return _cachedMods;
}

export async function readPublicText(relPath) {
  const full = path.join(WORKSPACE_ROOT, relPath);
  return fs.readFile(full, 'utf8');
}

// ======================== HTML / CSS / JS STATIC INSPECTORS ========================

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

export function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractHtmlIds(html) {
  const counts = new Map();
  const re = /\bid\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const id = m[1];
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  const duplicates = [];
  for (const [id, c] of counts.entries()) {
    if (c > 1) duplicates.push(id);
  }
  return { ids: Array.from(counts.keys()), duplicates, counts };
}

export function extractElementBlock(html, id) {
  const idPattern = new RegExp(`<([a-zA-Z0-9-]+)\\b[^>]*\\bid\\s*=\\s*["']${escapeRegex(id)}["'][^>]*>`, 'i');
  const m = idPattern.exec(html);
  if (!m) return null;
  const startIdx = m.index;
  const rootTag = m[1].toLowerCase();
  if (VOID_TAGS.has(rootTag) || m[0].endsWith('/>')) {
    return m[0];
  }

  let depth = 1;
  const tagRe = /<\/?([a-zA-Z0-9-]+)(?:\s[^>]*)?\/?>/g;
  tagRe.lastIndex = startIdx + m[0].length;
  let t;
  while ((t = tagRe.exec(html)) !== null) {
    const raw = t[0];
    const tagName = t[1].toLowerCase();
    if (raw.startsWith('</')) {
      depth--;
      if (depth === 0) {
        return html.slice(startIdx, t.index + raw.length);
      }
    } else if (!VOID_TAGS.has(tagName) && !raw.endsWith('/>')) {
      depth++;
    }
  }
  return html.slice(startIdx);
}

export function extractMediaBlocks(css) {
  const blocks = [];
  const re = /@media\s*([^{]+)\{/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const query = m[1].trim();
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    blocks.push({ query, body: css.slice(m.index + m[0].length, i - 1) });
  }
  return blocks;
}

export function extractCssRuleBodies(css, selectorSubstring) {
  const matches = [];
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}@]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const selector = m[1].trim();
    if (selector.includes(selectorSubstring)) {
      matches.push({ selector, body: m[2] });
    }
  }
  return matches;
}

// ======================== SIMULATION & WORLD DRIVERS ========================

export async function createSimHarness(settingsPatch = {}, opts = {}) {
  const mods = await loadModules();
  const { createDefaultSettings } = mods.config;
  const { World } = mods.world;
  const { AbilitySystem } = mods.abilities;
  const { Simulation } = mods.physicsAi;

  const base = createDefaultSettings();
  const settings = {
    ...base,
    ...(settingsPatch || {}),
    enabledItems: { ...base.enabledItems, ...(settingsPatch?.enabledItems || {}) },
    itemWeights: { ...base.itemWeights, ...(settingsPatch?.itemWeights || {}) },
    lobbyRules: { ...base.lobbyRules, ...(settingsPatch?.lobbyRules || {}) },
  };
  const seed = opts.seed ?? settings.worldSeed ?? 777123;
  const biome = opts.biome ?? settings.biome ?? 'city';

  const world = new World(seed, biome, settings);
  const abilities = new AbilitySystem(settings);
  const sim = new Simulation(world, abilities, settings);
  sim.resetRun(seed, settings, opts.rosterPlayers || []);
  return { mods, settings, world, abilities, sim };
}

export function stepSim(sim, ticks = 1, input = {}, dt = 1 / 60, startTime = 0) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    const t = startTime + (i + 1) * dt;
    const stepInput = typeof input === 'function' ? input(i, t) : input;
    const evs = sim.update(dt, stepInput, t);
    if (Array.isArray(evs) && evs.length) events.push(...evs);
  }
  return events;
}

export function findCityBuildings(world, minCount = 1, cxRange = [-2, 2], czRange = [-2, 2]) {
  const found = [];
  const seen = new Set();
  for (let cz = czRange[0]; cz <= czRange[1]; cz++) {
    for (let cx = cxRange[0]; cx <= cxRange[1]; cx++) {
      const chunks = world.getVisibleChunks(cx * 60, cz * 60);
      for (const ch of chunks) {
        if (ch.buildings && ch.buildings.length > 0) {
          for (const b of ch.buildings) {
            if (!seen.has(b.id)) {
              seen.add(b.id);
              found.push({ building: b, chunk: ch });
            }
          }
        }
      }
      if (found.length >= minCount) return found;
    }
  }
  return found;
}

export function makeTargetPlayer(id, x, y, z, opts = {}) {
  return {
    id,
    name: opts.name || `Rival_${id}`,
    playerRole: opts.playerRole || 'runner',
    copVehicleId: opts.copVehicleId || 'cop_heli',
    x,
    y,
    z,
    vx: opts.vx || 0,
    vy: opts.vy || 0,
    vz: opts.vz || 0,
    angle: opts.angle || 0,
    radius: opts.radius || 2.1,
    scale: opts.scale || 1.0,
    hp: opts.hp ?? 200,
    maxHp: opts.maxHp ?? 200,
    alive: opts.alive !== false,
    starActive: Boolean(opts.starActive),
    megaActive: Boolean(opts.megaActive),
    items: opts.items || {
      starTimer: opts.starActive ? 5 : 0,
      megaTimer: opts.megaActive ? 5 : 0,
      shrunkTimer: 0,
      nukeSafeTimer: 0,
    },
  };
}

export function makeSyntheticCop(id, x, z, opts = {}) {
  return {
    id,
    type: opts.type || 'cruiser',
    x,
    y: opts.y || 0,
    z,
    vx: opts.vx || 0,
    vy: opts.vy || 0,
    vz: opts.vz || 0,
    angle: opts.angle || 0,
    radius: opts.radius || 2.1,
    hp: opts.hp ?? 45,
    maxHp: opts.maxHp ?? 45,
    alive: true,
    wrecked: false,
    zapTimer: 0,
    shrunkTimer: 0,
    stunTimer: 0,
    speedMultZap: 1,
  };
}

export async function waitUntil(pred, timeoutMs = 4000, intervalMs = 20, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await pred();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ======================== HTTP & RFC-6455 LAN WS HELPERS ========================

export function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
      });
    }).on('error', reject);
  });
}

export function connectWs(port, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.createConnection({ host, port }, () => {
      socket.write(
        `GET /ws HTTP/1.1\r\n` +
        `Host: ${host}:${port}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });

    let upgraded = false;
    let buf = Buffer.alloc(0);
    const messages = [];
    const waiters = [];

    const pushMsg = (obj) => {
      for (let i = 0; i < waiters.length; i++) {
        if (waiters[i].pred(obj)) {
          const w = waiters.splice(i, 1)[0];
          w.resolve(obj);
          return;
        }
      }
      messages.push(obj);
    };

    const writeFrame = (opcode, payloadBuf) => {
      const mask = crypto.randomBytes(4);
      let header;
      if (payloadBuf.length < 126) {
        header = Buffer.alloc(6);
        header[0] = 0x80 | opcode;
        header[1] = 0x80 | payloadBuf.length;
        mask.copy(header, 2);
      } else if (payloadBuf.length < 65536) {
        header = Buffer.alloc(8);
        header[0] = 0x80 | opcode;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payloadBuf.length, 2);
        mask.copy(header, 4);
      } else {
        header = Buffer.alloc(14);
        header[0] = 0x80 | opcode;
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(payloadBuf.length), 2);
        mask.copy(header, 10);
      }
      const masked = Buffer.alloc(payloadBuf.length);
      for (let i = 0; i < payloadBuf.length; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
      if (!socket.destroyed) socket.write(Buffer.concat([header, masked]));
    };

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const header = buf.subarray(0, idx).toString('utf8');
        if (!header.includes('101')) {
          reject(new Error(`Unexpected WS handshake: ${header}`));
          return;
        }
        upgraded = true;
        buf = buf.subarray(idx + 4);
        resolve(api);
      }

      while (buf.length >= 2) {
        const b0 = buf[0];
        const opcode = b0 & 0x0f;
        const b1 = buf[1];
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        if (buf.length < offset + len) return;
        const raw = buf.subarray(offset, offset + len);
        buf = buf.subarray(offset + len);
        if (opcode === 0x9) {
          writeFrame(0xA, raw);
          continue;
        }
        if (opcode === 0x8) {
          socket.destroy();
          return;
        }
        try {
          pushMsg(JSON.parse(raw.toString('utf8')));
        } catch {
          // ignore non-json
        }
      }
    });

    socket.on('error', (err) => {
      if (!upgraded) reject(err);
    });

    const api = {
      send(obj) {
        writeFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
      },
      sendRawText(text) {
        writeFrame(0x1, Buffer.from(String(text), 'utf8'));
      },
      waitFor(pred, timeoutMs = 4000) {
        const existingIdx = messages.findIndex(pred);
        if (existingIdx !== -1) {
          return Promise.resolve(messages.splice(existingIdx, 1)[0]);
        }
        return new Promise((res, rej) => {
          const t = setTimeout(() => {
            const idx = waiters.findIndex((w) => w.resolve === wrappedResolve);
            if (idx !== -1) waiters.splice(idx, 1);
            rej(new Error('Timed out waiting for WS message'));
          }, timeoutMs);
          const wrappedResolve = (val) => {
            clearTimeout(t);
            res(val);
          };
          waiters.push({ pred, resolve: wrappedResolve });
        });
      },
      drainMessages() {
        return messages.splice(0, messages.length);
      },
      close() {
        waiters.splice(0);
        socket.destroy();
      },
    };
  });
}

export async function withLanServer(fn) {
  const mods = await loadModules();
  const { startServer } = mods.server;
  const srv = await startServer(0, '127.0.0.1');
  assert.ok(!FORBIDDEN_PORTS.has(srv.port), `Forbidden port bound: ${srv.port}`);
  const trackedClients = [];
  const connectClient = async () => {
    const ws = await connectWs(srv.port, '127.0.0.1');
    trackedClients.push(ws);
    await ws.waitFor((m) => m.type === 'welcome');
    return ws;
  };
  try {
    return await fn({ ...srv, connectClient, mods });
  } finally {
    for (const c of trackedClients) {
      try { c.close(); } catch {}
    }
    await new Promise((res) => srv.server.close(() => res()));
  }
}

// ======================== IN-PROCESS RFC-6455 WS + MQTT 3.1.1 BROKER ========================

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeWsServerFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function encodeMqttVarLenBuf(len) {
  const out = [];
  let x = len;
  do {
    let b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) b |= 0x80;
    out.push(b);
  } while (x > 0);
  return Buffer.from(out);
}

function decodeMqttVarLenBuf(buf, offset) {
  let mult = 1;
  let val = 0;
  let bytesRead = 0;
  for (let i = 0; i < 4; i++) {
    if (offset + i >= buf.length) return null;
    const b = buf[offset + i];
    val += (b & 0x7f) * mult;
    bytesRead++;
    if ((b & 0x80) === 0) return { value: val, bytesRead };
    mult *= 128;
  }
  return null;
}

export async function startMqttWsBroker() {
  const sockets = new Set();
  const topicSubs = new Map();

  const server = http.createServer((req, res) => {
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket, head) => {
    const wsKey = req.headers['sec-websocket-key'];
    if (!wsKey) {
      socket.destroy();
      return;
    }
    const acceptKey = crypto.createHash('sha1').update(wsKey.trim() + WS_GUID).digest('base64');
    const proto = String(req.headers['sec-websocket-protocol'] || '');
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
    ];
    if (proto.toLowerCase().includes('mqtt')) {
      headers.push('Sec-WebSocket-Protocol: mqtt');
    }
    headers.push('\r\n');
    socket.write(headers.join('\r\n'));
    socket.setNoDelay(true);

    const client = {
      socket,
      wsBuf: Buffer.alloc(0),
      mqttBuf: Buffer.alloc(0),
      subs: new Set(),
      sendMqtt(pktBuf) {
        if (!socket.destroyed) {
          socket.write(encodeWsServerFrame(0x2, pktBuf));
        }
      },
    };
    sockets.add(client);

    const cleanup = () => {
      sockets.delete(client);
      for (const topic of client.subs) {
        const set = topicSubs.get(topic);
        if (set) {
          set.delete(client);
          if (set.size === 0) topicSubs.delete(topic);
        }
      }
      client.subs.clear();
    };

    const handleMqttPackets = () => {
      while (client.mqttBuf.length >= 2) {
        const typeFlags = client.mqttBuf[0];
        const pktType = typeFlags & 0xf0;
        const rem = decodeMqttVarLenBuf(client.mqttBuf, 1);
        if (!rem) break;
        const totalLen = 1 + rem.bytesRead + rem.value;
        if (client.mqttBuf.length < totalLen) break;

        const bodyStart = 1 + rem.bytesRead;
        const body = client.mqttBuf.subarray(bodyStart, totalLen);
        client.mqttBuf = client.mqttBuf.subarray(totalLen);

        if (pktType === 0x10) {
          client.sendMqtt(Buffer.from([0x20, 0x02, 0x00, 0x00]));
        } else if (pktType === 0x80) {
          const pidHi = body[0];
          const pidLo = body[1];
          let pos = 2;
          const granted = [];
          while (pos + 2 <= body.length) {
            const tLen = body.readUInt16BE(pos);
            pos += 2;
            const topic = body.subarray(pos, pos + tLen).toString('utf8');
            pos += tLen + 1;
            if (!topicSubs.has(topic)) topicSubs.set(topic, new Set());
            topicSubs.get(topic).add(client);
            client.subs.add(topic);
            granted.push(0x00);
          }
          client.sendMqtt(Buffer.from([0x90, 2 + granted.length, pidHi, pidLo, ...granted]));
        } else if (pktType === 0x30) {
          const tLen = body.readUInt16BE(0);
          let pos = 2 + tLen;
          const topicBuf = body.subarray(2, pos);
          const topic = topicBuf.toString('utf8');
          const qos = (typeFlags >> 1) & 0x03;
          if (qos > 0) {
            const pidHi = body[pos];
            const pidLo = body[pos + 1];
            pos += 2;
            if (qos === 1) {
              client.sendMqtt(Buffer.from([0x40, 0x02, pidHi, pidLo]));
            }
          }
          const payload = body.subarray(pos);
          const outBody = Buffer.concat([
            Buffer.from([(tLen >> 8) & 0xff, tLen & 0xff]),
            topicBuf,
            payload,
          ]);
          const outPkt = Buffer.concat([Buffer.from([0x30]), encodeMqttVarLenBuf(outBody.length), outBody]);
          const subs = topicSubs.get(topic);
          if (subs) {
            for (const sub of subs) {
              sub.sendMqtt(outPkt);
            }
          }
        } else if (pktType === 0xC0) {
          client.sendMqtt(Buffer.from([0xD0, 0x00]));
        } else if (pktType === 0xE0) {
          socket.destroy();
          cleanup();
          return;
        }
      }
    };

    const consumeWs = (chunk) => {
      client.wsBuf = client.wsBuf.length === 0 ? chunk : Buffer.concat([client.wsBuf, chunk]);
      while (client.wsBuf.length >= 2) {
        const b0 = client.wsBuf[0];
        const b1 = client.wsBuf[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (client.wsBuf.length < 4) return;
          len = client.wsBuf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (client.wsBuf.length < 10) return;
          len = Number(client.wsBuf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (client.wsBuf.length < offset + maskLen + len) return;
        const payload = Buffer.from(client.wsBuf.subarray(offset + maskLen, offset + maskLen + len));
        if (masked) {
          const m = [
            client.wsBuf[offset],
            client.wsBuf[offset + 1],
            client.wsBuf[offset + 2],
            client.wsBuf[offset + 3],
          ];
          for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
        }
        client.wsBuf = client.wsBuf.subarray(offset + maskLen + len);

        if (opcode === 0x8) {
          socket.destroy();
          cleanup();
          return;
        }
        if (opcode === 0x9) {
          if (!socket.destroyed) socket.write(encodeWsServerFrame(0xA, payload));
          continue;
        }
        if (opcode === 0xA) continue;
        client.mqttBuf = client.mqttBuf.length === 0 ? payload : Buffer.concat([client.mqttBuf, payload]);
        handleMqttPackets();
      }
    };

    if (head && head.length > 0) consumeWs(head);
    socket.on('data', consumeWs);
    socket.on('close', cleanup);
    socket.on('end', cleanup);
    socket.on('error', cleanup);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  assert.ok(!FORBIDDEN_PORTS.has(port), `Forbidden port bound: ${port}`);

  return {
    server,
    port,
    url: `ws://127.0.0.1:${port}/mqtt`,
    publishRaw(topic, jsonObj) {
      const tBuf = Buffer.from(topic, 'utf8');
      const pBuf = Buffer.from(typeof jsonObj === 'string' ? jsonObj : JSON.stringify(jsonObj), 'utf8');
      const outBody = Buffer.concat([
        Buffer.from([(tBuf.length >> 8) & 0xff, tBuf.length & 0xff]),
        tBuf,
        pBuf,
      ]);
      const outPkt = Buffer.concat([Buffer.from([0x30]), encodeMqttVarLenBuf(outBody.length), outBody]);
      const subs = topicSubs.get(topic);
      if (subs) {
        for (const sub of subs) sub.sendMqtt(outPkt);
      }
    },
    async close() {
      for (const c of Array.from(sockets)) {
        try { c.socket.destroy(); } catch {}
      }
      sockets.clear();
      topicSubs.clear();
      await new Promise((res) => server.close(() => res()));
    },
  };
}

export async function withMqttBroker(fn) {
  const mods = await loadModules();
  const broker = await startMqttWsBroker();
  const clients = [];
  const createCloudClient = (extraOpts = {}) => {
    const c = new mods.multiplayer.MultiplayerClient({
      forceCloud: true,
      cloudBrokers: [broker.url],
      ...extraOpts,
    });
    clients.push(c);
    return c;
  };
  try {
    return await fn({ broker, createCloudClient, mods });
  } finally {
    for (const c of clients) {
      try { c.disconnect(); } catch {}
    }
    await broker.close();
  }
}
