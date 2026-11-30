// Automated End-to-End Verification Suite for Smashy Kart: Wanted
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import net from 'node:net';

import {
  WORLD_CONFIG,
  VEHICLES,
  COP_VEHICLES,
  ABILITIES,
  BIOMES,
  DEFAULT_KEYBINDS,
  HUD_LAYOUT_PRESETS,
  createDefaultSettings,
  clampDropRatePct,
  createDefaultItemWeights,
  cloneItemWeights,
  sliderToDropPct,
  dropPctToSlider,
  computeAbilityDropOdds,
  WANTED_LEVELS,
  createDefaultVehicleTuning,
  createDefaultAbilityTuning,
  resolveEffectiveVehicleTuning,
  resolveEffectiveAbilityTuning,
  sanitizeRoomSettingsPayload,
  applyHostSettingsToClient,
} from '../public/js/config.js';
import { World } from '../public/js/world.js';
import { buildVehicleParts, getCopWeaponMuzzleLocalOffset, transformLocalOffset } from '../public/js/models.js';
import { Renderer3D, POV_CAMERA_RIGS } from '../public/js/renderer3d.js';
import { AbilitySystem, NUKE_COUNTDOWN_SEC, COP_MISSILE_SPEED, RPG_ROCKET_SPEED } from '../public/js/abilities.js';
import { SoundManager, SOUND_SLOTS, validateAudioPcmPeak, MEDIA_FILE_ACCEPT } from '../public/js/audio.js';
import {
  VoiceAndStereoManager,
  computeProximityAudio,
  resolvePeerAudioPermissions,
  shouldInitiateWebRtcOffer,
  DEFAULT_ICE_SERVERS,
} from '../public/js/voice.js';
import { Simulation } from '../public/js/physics_ai.js';
import { renderQrCodeSvg, generateQrMatrix, MultiplayerClient } from '../public/js/multiplayer.js';
import { startServer } from '../server.mjs';

function createSampleWavBytes(numSamples = 4500, sampleRate = 11025) {
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    const s = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5;
    buf.writeInt16LE(Math.round(s * 0x7fff), 44 + i * 2);
  }
  return buf;
}

function httpGet(url) {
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

// Minimal RFC-6455 masked client helper for testing server.mjs in Node without external packages
function connectTestWs(port) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      socket.write(
        `GET /ws HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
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

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const header = buf.subarray(0, idx).toString('utf8');
        if (!header.includes('101')) {
          reject(new Error(`Unexpected handshake: ${header}`));
          return;
        }
        upgraded = true;
        buf = buf.subarray(idx + 4);
        resolve(api);
      }

      while (buf.length >= 2) {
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
        const payload = buf.subarray(offset, offset + len).toString('utf8');
        buf = buf.subarray(offset + len);
        try {
          pushMsg(JSON.parse(payload));
        } catch {
          // ignore non-json
        }
      }
    });

    socket.on('error', reject);

    const api = {
      send(obj) {
        const payload = Buffer.from(JSON.stringify(obj), 'utf8');
        const mask = crypto.randomBytes(4);
        let header;
        if (payload.length < 126) {
          header = Buffer.alloc(6);
          header[0] = 0x81;
          header[1] = 0x80 | payload.length;
          mask.copy(header, 2);
        } else if (payload.length < 65536) {
          header = Buffer.alloc(8);
          header[0] = 0x81;
          header[1] = 0x80 | 126;
          header.writeUInt16BE(payload.length, 2);
          mask.copy(header, 4);
        } else {
          header = Buffer.alloc(14);
          header[0] = 0x81;
          header[1] = 0x80 | 127;
          header.writeBigUInt64BE(BigInt(payload.length), 2);
          mask.copy(header, 10);
        }
        const masked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
        socket.write(Buffer.concat([header, masked]));
      },
      waitFor(pred, timeoutMs = 4000) {
        const existingIdx = messages.findIndex(pred);
        if (existingIdx !== -1) {
          return Promise.resolve(messages.splice(existingIdx, 1)[0]);
        }
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('Timed out waiting for WS message')), timeoutMs);
          waiters.push({
            pred,
            resolve: (val) => {
              clearTimeout(t);
              res(val);
            },
          });
        });
      },
      close() {
        socket.destroy();
      },
    };
  });
}

async function expectNoWsMsg(client, pred, timeoutMs = 150, label = "unexpected WS message") {
  let got = null;
  try {
    got = await client.waitFor(pred, timeoutMs);
  } catch {
    return;
  }
  throw new Error(`Received ${label}: ${JSON.stringify(got)}`);
}

async function runAllChecks() {
  console.log('1. Checking 4800x4800 (2x bigger) seeded Smashy Road world, Airport runways & Sugar boxes...');
  assert.equal(WORLD_CONFIG.WORLD_SIZE, 4800, 'World must be 2x bigger (4800x4800)');
  assert.equal(WORLD_CONFIG.HALF_WORLD, 2400);
  for (const biomeId of Object.keys(BIOMES)) {
    const wA = new World(424242, biomeId, { itemBoxDensity: 1.3 });
    const wB = new World(424242, biomeId, { itemBoxDensity: 1.3 });
    const chunksA = wA.getVisibleChunks(0, 0);
    const chunksB = wB.getVisibleChunks(0, 0);
    assert.equal(chunksA.length, chunksB.length, `Chunk count mismatch in ${biomeId}`);
    assert.equal(chunksA[0].buildings.length, chunksB[0].buildings.length, 'Non-deterministic buildings');
  }

  const world = new World(777123, 'city', { itemBoxDensity: 1.4 });
  const spawns = Array.from({ length: 16 }, (_, i) => world.findSpawnPoint(i));
  const spawnKeys = new Set();
  for (let i = 0; i < spawns.length; i++) {
    const key = `${spawns[i].x},${spawns[i].z}`;
    assert.equal(spawnKeys.has(key), false, `Spawn ${i} overlaps an earlier player slot`);
    spawnKeys.add(key);
    const g = world.getGroundHeight(spawns[i].x, spawns[i].z);
    assert.notEqual(g.surface, 'water', `Spawn ${i} landed in water`);
    const hit = world.resolveBuildingCollision({ ...spawns[i], y: 0, vx: 0, vz: 0, radius: 2.1 });
    assert.equal(hit.hit, false, `Spawn ${i} overlaps a building`);
  }

  // Verify off-screen directional edge/corner waypoint projection in all 4 directions (including behind camera!)
  const mockRenderer = new Renderer3D(null);
  mockRenderer.resize(390, 844, 1);
  mockRenderer.setCamera({ x: 0, y: 0, z: 0, vx: 0, vz: 0, angle: 0 }, 'chase', 0, 1);
  const pad = { left: 60, right: 60, top: 100, bottom: 100 };
  const wpOnScreen = mockRenderer.projectWaypoint(0, 2, 5, pad);
  assert.equal(wpOnScreen.onScreen, true, 'Close friend in front should be onScreen');
  const wpBehind = mockRenderer.projectWaypoint(0, 2, -400, { left: 10, right: 10, top: 76, bottom: 12 });
  assert.equal(wpBehind.onScreen, false, 'Friend 400m behind should be offScreen');
  assert.equal(Math.round(wpBehind.y), 844 - 12, 'Friend directly behind in chase cam must pin flush to bottom edge');
  const wpFarEast = mockRenderer.projectWaypoint(-400, 2, 20, { left: 10, right: 10, top: 76, bottom: 12 });
  assert.equal(wpFarEast.onScreen, false);
  assert.ok(wpFarEast.x >= 10 && wpFarEast.x <= 380, 'Off-screen X must stay clamped inside outer rim');

  // Verify First-Person Point-of-View ('pov') camera mode & self-cutout suppression ID
  mockRenderer.setCamera({ id: 'local', x: 0, y: 0, z: 0, vx: 0, vz: 40, angle: 0, sugarActive: true }, 'pov', 0, 1, { povFov: 78 });
  assert.equal(mockRenderer.currentCameraMode, 'pov');
  assert.equal(mockRenderer.povFocusId, 'local');
  const wpAheadPov = mockRenderer.projectWaypoint(0, 1.8, 25, { left: 10, right: 10, top: 76, bottom: 12 });
  assert.equal(wpAheadPov.onScreen, true, 'Road 25m ahead must project cleanly into First-Person POV view');

  console.log('2. Checking all 12 vehicle blueprints (exterior + zero-clipping First-Person Hood POV + attract camera)...');
  for (const v of VEHICLES) {
    const parts = buildVehicleParts(v.id, v.color, v.accent, 0.5);
    assert.ok(parts.length >= 8, `Vehicle ${v.id} has too few voxel parts`);

    const rig = POV_CAMERA_RIGS[v.id];
    assert.ok(rig && Number.isFinite(rig.eyeY) && Number.isFinite(rig.fwdZ), `Missing POV_CAMERA_RIGS for ${v.id}`);
    const povParts = buildVehicleParts(v.id, v.color, v.accent, 0.5, { povSelf: true, steer: 0.4, time: 1.0 });
    assert.ok(povParts.length >= 4, `Vehicle ${v.id} POV hood has too few parts`);
    const minSafeZ = rig.fwdZ + 0.36;
    for (const p of povParts) {
      const partBackZ = p.oz - p.sz * 0.5;
      assert.ok(
        partBackZ >= minSafeZ - 0.02,
        `Vehicle ${v.id} POV part clips near plane (partBackZ=${partBackZ.toFixed(2)} < minSafeZ=${minSafeZ.toFixed(2)})`
      );
    }
  }
  assert.ok(POV_CAMERA_RIGS.photo_car && POV_CAMERA_RIGS.runner, 'photo_car and runner POV rigs must exist');
  for (const cv of COP_VEHICLES) {
    const extParts = buildVehicleParts(cv.id, cv.color, cv.accent, 0.5);
    assert.ok(extParts.length >= 8, `Cop vehicle ${cv.id} exterior has too few parts`);
    const cRig = POV_CAMERA_RIGS[cv.id];
    assert.ok(cRig && Number.isFinite(cRig.eyeY) && Number.isFinite(cRig.fwdZ), `Missing POV_CAMERA_RIGS for ${cv.id}`);
    const cPovParts = buildVehicleParts(cv.id, cv.color, cv.accent, 0.5, { povSelf: true, steer: 0.3, time: 1.0 });
    assert.ok(cPovParts.length >= 3, `Cop vehicle ${cv.id} POV has too few parts`);
    const minSafeCopZ = cRig.fwdZ + 0.36;
    for (const p of cPovParts) {
      const partBackZ = p.oz - p.sz * 0.5;
      assert.ok(
        partBackZ >= minSafeCopZ - 0.02,
        `Cop vehicle ${cv.id} POV part clips near plane (partBackZ=${partBackZ.toFixed(2)} < minSafeZ=${minSafeCopZ.toFixed(2)})`
      );
    }
  }

  mockRenderer.setCamera({ id: 'local', x: 0, y: 0, z: 0, vx: 0, vz: 25, angle: 0 }, 'attract', 0, 0.5);
  assert.equal(mockRenderer.povFocusId, null, 'Attract showcase camera must keep roof face cutout visible');
  mockRenderer.setGraphicsQuality('performance');
  mockRenderer.setGraphicsQuality('high');

  // Verify Claw HUD preset & Default Keybinds
  assert.ok(HUD_LAYOUT_PRESETS.claw.brake.yPct <= 30, 'Claw preset must place Brake at top pointer-finger zone');
  assert.ok(HUD_LAYOUT_PRESETS.claw.useItem.yPct <= 30, 'Claw preset must place Use Item at top pointer-finger zone');
  assert.ok(DEFAULT_KEYBINDS.brake.includes('KeyS'), 'Default Brake keybind must include KeyS');

  console.log('3. Checking Mario Kart AbilitySystem + all 3 locked character modes...');
  const settings = createDefaultSettings();
  const abilities = new AbilitySystem(settings);
  const sim = new Simulation(world, abilities, settings);

  for (const mode of ['car_driver', 'photo_car', 'runner']) {
    sim.resetRun(777123, { ...settings, characterMode: mode });
    assert.equal(sim.localPlayer.characterMode, mode);
    for (let step = 0; step < 30; step++) {
      sim.update(1 / 60, { left: step < 15, right: step >= 15, brake: false, useItem: false, horn: false }, step / 60);
    }
    assert.equal(sim.localPlayer.characterMode, mode, 'Character mode must stay locked during run');
    assert.ok(sim.localPlayer.speed > 5, `${mode} failed to accelerate`);
  }

  // Test all 10 abilities (including Tactical Nuke, Twin-Rocket RPG & 3x Sugar Rush!) firing cleanly
  assert.ok(ABILITIES.some((a) => a.id === 'tactical_nuke'), 'Tactical Nuke must be in ABILITIES');
  assert.ok(ABILITIES.some((a) => a.id === 'sugar_rush'), 'Sugar Rush must be in ABILITIES');
  abilities.reset();
  sim.localPlayer.items.heldItem = 'homing_rocket';
  sim.localPlayer.items.charges = 1;
  const rpgRes = abilities.useHeldItem(sim.localPlayer, {
    world,
    cops: sim.cops,
    traffic: sim.traffic,
    localPlayer: sim.localPlayer,
    remotePlayers: [],
    onEvent: () => {},
  });
  assert.equal(rpgRes.used, true);
  const rpgRockets = abilities.getProjectiles().filter((p) => p.type === 'rpg_rocket' || p.type === 'homing_rocket');
  assert.equal(rpgRockets.length, 2, 'Twin-Rocket RPG must launch TWO rockets simultaneously');

  for (const ab of ABILITIES) {
    sim.localPlayer.items.heldItem = ab.id;
    sim.localPlayer.items.charges = ab.charges || 1;
    const res = abilities.useHeldItem(sim.localPlayer, {
      world,
      cops: sim.cops,
      traffic: sim.traffic,
      localPlayer: sim.localPlayer,
      remotePlayers: [],
      onEvent: () => {},
    });
    assert.equal(res.used, true, `Ability ${ab.id} failed to activate`);
  }
  assert.ok(sim.localPlayer.sugarActive || sim.localPlayer.items.sugarTimer >= 0, 'Sugar Rush state tracked');

  console.log('3b. Checking 0.1%–1000% ability drop probability math, 500% box density, & 500% Sugar Box spawn rate...');
  assert.equal(clampDropRatePct(0.01), 0.1);
  assert.equal(clampDropRatePct(0.1), 0.1);
  assert.equal(clampDropRatePct(500), 500);
  assert.equal(clampDropRatePct(1000), 1000);
  assert.equal(clampDropRatePct(2500), 1000);

  assert.equal(sliderToDropPct(0), 0.1, 'sliderToDropPct(0) must equal 0.1');
  assert.equal(sliderToDropPct(20), 5, 'sliderToDropPct(20) must equal 5');
  assert.equal(sliderToDropPct(50), 100, 'sliderToDropPct(50) must equal 100');
  assert.equal(sliderToDropPct(80), 500, 'sliderToDropPct(80) must equal 500');
  assert.equal(sliderToDropPct(100), 1000, 'sliderToDropPct(100) must equal 1000');

  assert.equal(dropPctToSlider(0.1), 0);
  assert.equal(dropPctToSlider(5), 20);
  assert.equal(dropPctToSlider(100), 50);
  assert.equal(dropPctToSlider(500), 80);
  assert.equal(dropPctToSlider(1000), 100);

  const defWeights = createDefaultItemWeights();
  for (const ab of ABILITIES) {
    assert.equal(defWeights[ab.id], 100, `Default weight for ${ab.id} must be 100`);
  }
  const defaultOdds = computeAbilityDropOdds(settings.enabledItems, defWeights);
  const oddsSum = Object.values(defaultOdds).reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(oddsSum - 100) < 1e-6, `computeAbilityDropOdds must sum to ~100%, got ${oddsSum}`);

  // Verify World 500% itemBoxDensity (>= 2.5x boxes vs 100%) & 500% sugarBoxRate (>80% sugar boxes) & non-overlapping (x,z)
  const world100 = new World(777123, 'city', { itemBoxDensity: 1.0, sugarBoxRate: 1.0 });
  const world500 = new World(777123, 'city', { itemBoxDensity: 5.0, sugarBoxRate: 5.0 });
  const worldZeroSugar = new World(777123, 'city', { itemBoxDensity: 1.2, sugarBoxRate: 0.0 });

  const boxes100 = world100.getVisibleChunks(0, 0).flatMap((c) => c.itemBoxes);
  const boxes500 = world500.getVisibleChunks(0, 0).flatMap((c) => c.itemBoxes);
  const boxesZeroSugar = worldZeroSugar.getVisibleChunks(0, 0).flatMap((c) => c.itemBoxes);

  assert.ok(
    boxes500.length >= boxes100.length * 2.5,
    `itemBoxDensity 5.0 (${boxes500.length}) must spawn >= 2.5x boxes vs 1.0 (${boxes100.length})`
  );
  const sugar500Count = boxes500.filter((b) => b.boxType === 'sugar').length;
  const sugar500Ratio = sugar500Count / Math.max(1, boxes500.length);
  assert.ok(
    sugar500Ratio > 0.8,
    `sugarBoxRate 5.0 must produce >80% sugar boxes, got ${(sugar500Ratio * 100).toFixed(1)}%`
  );
  assert.equal(
    boxesZeroSugar.filter((b) => b.boxType === 'sugar').length,
    0,
    'sugarBoxRate 0.0 must produce 0% sugar boxes'
  );

  const coordSet500 = new Set();
  for (const bx of boxes500) {
    const cKey = `${bx.x.toFixed(2)},${bx.z.toFixed(2)}`;
    assert.equal(coordSet500.has(cKey), false, `Overlapping item box at (${cKey}) in 500% world`);
    coordSet500.add(cKey);
  }

  // Verify AbilitySystem weighted pickup rolling: homing_rocket: 1000 & all others 0.1 -> >95% homing_rocket!
  const extremeWeights = {};
  const minWeights = {};
  for (const ab of ABILITIES) {
    extremeWeights[ab.id] = ab.id === 'homing_rocket' ? 1000 : 0.1;
    minWeights[ab.id] = 0.1;
  }
  const weightedAbilities = new AbilitySystem({
    ...createDefaultSettings(),
    itemWeights: cloneItemWeights(extremeWeights),
  });
  let rpgRolls = 0;
  for (let i = 0; i < 100; i++) {
    const dummyPlayer = { id: 'tester', items: weightedAbilities.createPlayerItemState() };
    assert.equal(weightedAbilities.triggerItemBox(dummyPlayer, 0), true);
    weightedAbilities.updatePlayerItemState(dummyPlayer, 2.0, {});
    if (dummyPlayer.items.heldItem === 'homing_rocket') rpgRolls++;
  }
  assert.ok(
    rpgRolls > 95,
    `Expected >95 homing_rocket rolls out of 100 at 1000% vs 0.1%, got ${rpgRolls}`
  );

  // Verify all enabled abilities at 0.1% still roll cleanly without divide-by-zero
  const allPointOneAbilities = new AbilitySystem({
    ...createDefaultSettings(),
    itemWeights: cloneItemWeights(minWeights),
  });
  const pointOnePlayer = { id: 'tester2', items: allPointOneAbilities.createPlayerItemState() };
  assert.equal(allPointOneAbilities.triggerItemBox(pointOnePlayer, 0.5), true);
  allPointOneAbilities.updatePlayerItemState(pointOnePlayer, 2.0, {});
  assert.ok(ABILITIES.some((a) => a.id === pointOnePlayer.items.heldItem));

  console.log('3c. Checking aiCopsEnabled:false, Playable Police Team (Heli flight & Tank), & 2.0s soft-tracking missiles...');
  assert.deepEqual(
    COP_VEHICLES.map((c) => c.id),
    ['cop_cruiser', 'cop_swat', 'cop_heli', 'cop_tank'],
    'COP_VEHICLES must expose all 4 playable Police units'
  );
  const heliDef = COP_VEHICLES.find((c) => c.id === 'cop_heli');
  const tankDef = COP_VEHICLES.find((c) => c.id === 'cop_tank');
  assert.equal(heliDef.flying, true);
  assert.equal(heliDef.hasMissile, true);
  assert.equal(heliDef.missileCooldown, 2.0);
  assert.equal(tankDef.hasMissile, true);
  assert.equal(tankDef.missileCooldown, 2.0);
  assert.equal(tankDef.maxHp, 220);
  assert.equal(tankDef.mass, 2.6);

  // Verify aiCopsEnabled: false spawns 0 AI police, keeps wantedStars === 0, emits zero star_up events, and never triggers AI arrest progress
  sim.resetRun(777123, { ...settings, playerRole: 'runner', aiCopsEnabled: false, autoAccelerate: false });
  assert.equal(sim.cops.length, 0, 'aiCopsEnabled: false must spawn 0 initial AI cops');
  assert.equal(sim.wantedStars, 0, 'aiCopsEnabled: false must set wantedStars === 0 at resetRun');
  let starUpCount = 0;
  for (let step = 0; step < 520; step++) {
    const evs = sim.update(0.05, {}, (step + 1) * 0.05);
    if (evs.some((e) => e.type === 'star_up')) starUpCount++;
  }
  assert.equal(sim.cops.length, 0, 'aiCopsEnabled: false must keep 0 AI cops during gameplay');
  assert.equal(sim.wantedStars, 0, 'aiCopsEnabled: false must keep wantedStars === 0 past 25s');
  assert.equal(starUpCount, 0, 'aiCopsEnabled: false must emit zero star_up events');
  assert.equal(sim.localPlayer.bustedProgress, 0, 'aiCopsEnabled: false must keep bustedProgress at 0');

  // Verify playing as Cop with aiCopsEnabled: true also suppresses star_up wanted toasts
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_cruiser', aiCopsEnabled: true, autoAccelerate: false });
  let copStarUpCount = 0;
  for (let step = 0; step < 500; step++) {
    const evs = sim.update(0.05, {}, (step + 1) * 0.05);
    if (evs.some((e) => e.type === 'star_up')) copStarUpCount++;
  }
  assert.equal(copStarUpCount, 0, 'playerRole: cop must suppress star_up wanted toasts');

  // Verify cop_heli flies cleanly over downtown buildings AND rivers without colliding or drowning!
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_heli', aiCopsEnabled: false });
  assert.equal(sim.localPlayer.playerRole, 'cop');
  assert.equal(sim.localPlayer.copVehicleId, 'cop_heli');
  assert.equal(sim.localPlayer.flying, true);
  assert.ok(sim.localPlayer.y >= 11.0, `cop_heli must hover >= 11m, got y=${sim.localPlayer.y}`);

  // Place cop_heli directly above non-bridge river water (gx = 1 -> x = 60, cz = 5 -> river center)
  const riverZ = world.getRiverCenterZ(60, 5);
  assert.equal(world.getGroundHeight(60, riverZ).surface, 'water', 'Test coordinate must be open river water');
  sim.localPlayer.x = 60;
  sim.localPlayer.z = riverZ;
  for (let step = 0; step < 20; step++) {
    sim.update(1 / 60, { left: false, right: false, brake: false }, step / 60);
  }
  assert.equal(sim.localPlayer.alive, true, 'cop_heli must fly over river water without drowning');
  assert.ok(sim.localPlayer.y >= 11.0, 'cop_heli must stay airborne above river');

  // Place cop_heli directly through a building footprint and confirm no wall slowdown/damage
  const anyBuilding = world.getVisibleChunks(0, 0).flatMap((c) => c.buildings)[0];
  assert.ok(anyBuilding, 'Expected at least one building in visible chunks');
  sim.localPlayer.x = anyBuilding.x;
  sim.localPlayer.z = anyBuilding.z;
  const hpBeforeFlyOver = sim.localPlayer.hp;
  sim.update(1 / 60, { left: false, right: false, brake: false }, 1.0);
  assert.equal(sim.localPlayer.hp, hpBeforeFlyOver, 'cop_heli must fly cleanly over buildings without collision damage');

  // Verify strict 2.0s missile cooldown for BOTH cop_heli and cop_tank + light turn-rate cap (<= 1.2 rad/s) + 10m break-lock!
  for (const unitId of ['cop_heli', 'cop_tank']) {
    abilities.reset();
    sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: unitId, aiCopsEnabled: false });
    const copP = sim.localPlayer;
    const ctx = {
      world,
      cops: [],
      traffic: [],
      localPlayer: copP,
      remotePlayers: [{ id: 'runner_target', name: 'Runner', playerRole: 'runner', alive: true, x: 18, y: 0, z: 34, radius: 2.1 }],
      onEvent: () => {},
    };

    const shot1 = abilities.fireCopMissile(copP, ctx);
    assert.equal(shot1.used, true, `${unitId} initial missile shot must fire`);
    assert.equal(copP.copMissileCooldown, 2.0, `${unitId} must set strict 2.0s cooldown`);
    assert.ok(shot1.projectile && shot1.projectile.maxTurnRate <= 1.2, 'Missile maxTurnRate must be <= 1.2 rad/s');

    // Measure actual turn rate over 0.1s step toward off-axis runner in forward cone (dist ~38.5m > 10m)
    const ang0 = shot1.projectile.angle;
    abilities.updateProjectiles(0.1, ctx);
    const turnRateObserved = Math.abs(shot1.projectile.angle - ang0) / 0.1;
    assert.ok(
      turnRateObserved > 0 && turnRateObserved <= 1.2001,
      `${unitId} missile turn rate (${turnRateObserved.toFixed(3)} rad/s) must be gentle (>0 and <= 1.2 rad/s)`
    );

    // At 0.5s elapsed (1.5s cooldown remaining), 2nd shot MUST be rejected!
    abilities.updatePlayerItemState(copP, 0.5, ctx);
    const shotEarly = abilities.fireCopMissile(copP, ctx);
    assert.equal(shotEarly.used, false, `${unitId} 2nd missile shot at 0.5s must be rejected by 2.0s cooldown`);

    // Advance another 1.55s (2.05s total elapsed) -> next shot MUST succeed!
    abilities.updatePlayerItemState(copP, 1.55, ctx);
    const shotReady = abilities.fireCopMissile(copP, ctx);
    assert.equal(shotReady.used, true, `${unitId} missile shot at 2.05s must succeed`);
  }

  // Verify terminal 10m break-lock: missile stops turning once target is within <= 10m horizontally
  abilities.reset();
  const closeCtx = {
    world,
    cops: [],
    traffic: [],
    localPlayer: sim.localPlayer,
    remotePlayers: [{ id: 'close_runner', name: 'Juker', playerRole: 'runner', alive: true, x: 4, y: 0, z: 7, radius: 2.0 }],
    onEvent: () => {},
  };
  sim.localPlayer.x = 0;
  sim.localPlayer.z = 0;
  sim.localPlayer.angle = 0;
  sim.localPlayer.turretAngle = 0;
  sim.localPlayer.copMissileCooldown = 0;
  const closeShot = abilities.fireCopMissile(sim.localPlayer, closeCtx);
  const preBreakAng = closeShot.projectile.angle;
  abilities.updateProjectiles(0.05, closeCtx);
  assert.equal(closeShot.projectile.angle, preBreakAng, 'Cop missile must stop homing inside 10m horizontal distance');

  // Verify Instant Heli & Tank Missile Reload toggle (default false, 0s rapid fire + unlimited active missiles by default, Cruiser/SWAT keep 2.0s cooldown)
  assert.equal(settings.instantCopMissileReload, false, 'instantCopMissileReload must default to false');
  assert.equal(settings.abilityTuning?.cop_missile?.unlimitedActive, true, 'cop_missile.unlimitedActive must default to true');
  for (const unitId of ['cop_heli', 'cop_tank']) {
    abilities.reset();
    sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: unitId, aiCopsEnabled: false, instantCopMissileReload: true });
    const copP = sim.localPlayer;
    const rapidCtx = { world, cops: [], traffic: [], localPlayer: copP, remotePlayers: [], onEvent: () => {} };
    for (let s = 0; s < 5; s++) {
      const shot = abilities.fireCopMissile(copP, rapidCtx);
      assert.equal(shot.used, true, `${unitId} instant-reload shot #${s + 1} must fire immediately`);
      assert.equal(shot.fired, true, `${unitId} instant-reload shot #${s + 1} must report fired: true`);
      assert.equal(shot.cooldown, 0, `${unitId} instant-reload shot #${s + 1} must report 0 cooldown`);
      assert.equal(copP.copMissileCooldown, 0, `${unitId} copMissileCooldown must remain 0`);
    }
    assert.equal(
      abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length,
      5,
      `${unitId} must spawn all 5 back-to-back missiles`
    );
  }

  // Follow-up #1: Firing 65 times back-to-back with instantCopMissileReload: true must keep ALL 65 missiles active & airborne (NO 48/96 cap!)
  abilities.reset();
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_heli', aiCopsEnabled: false, instantCopMissileReload: true });
  sim.localPlayer.x = 0;
  sim.localPlayer.y = 11.5;
  sim.localPlayer.z = 0;
  sim.localPlayer.angle = 0;
  const capCtx = { world, cops: [], traffic: [], localPlayer: sim.localPlayer, remotePlayers: [], onEvent: () => {} };
  const initialPositions = [];
  for (let s = 0; s < 65; s++) {
    const shot = abilities.fireCopMissile(sim.localPlayer, capCtx);
    assert.equal(shot.used, true, `Instant-reload rapid shot #${s + 1} must fire`);
    assert.equal(sim.localPlayer.copMissileCooldown, 0);
    initialPositions.push({ id: shot.projectile.id, x: shot.projectile.x, z: shot.projectile.z });
  }
  const activeCopMissiles = abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length;
  assert.equal(activeCopMissiles, 65, `Unlimited missiles must keep all 65 active, got ${activeCopMissiles}`);
  assert.ok(abilities.getProjectiles().length >= 65, `Total projectile count must be >= 65 with no 48/96 cap, got ${abilities.getProjectiles().length}`);
  for (let f = 0; f < 15; f++) {
    abilities.updateProjectiles(1 / 60, capCtx);
  }
  const airborneAfter = abilities.getProjectiles().filter((p) => p.type === 'cop_missile');
  assert.equal(airborneAfter.length, 65, `All 65 missiles must remain airborne after 15 frames, got ${airborneAfter.length}`);
  for (const pos0 of initialPositions) {
    const pNow = airborneAfter.find((p) => p.id === pos0.id);
    assert.ok(pNow && Math.hypot(pNow.x - pos0.x, pNow.z - pos0.z) > 10, 'Each unlimited missile must advance forward in flight');
  }

  // Cruiser & SWAT Siren Surge must keep normal 2.0s cooldown even when instantCopMissileReload: true
  for (const groundCopId of ['cop_cruiser', 'cop_swat']) {
    abilities.reset();
    sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: groundCopId, aiCopsEnabled: false, instantCopMissileReload: true });
    const surgeCtx = { world, cops: [], traffic: [], localPlayer: sim.localPlayer, remotePlayers: [], onEvent: () => {} };
    const surge1 = abilities.fireCopMissile(sim.localPlayer, surgeCtx);
    assert.equal(surge1.used, true, `${groundCopId} initial Siren Surge must activate`);
    assert.equal(sim.localPlayer.copMissileCooldown, 2.0, `${groundCopId} must keep 2.0s cooldown even with instantCopMissileReload: true`);
    const surge2 = abilities.fireCopMissile(sim.localPlayer, surgeCtx);
    assert.equal(surge2.used, false, `${groundCopId} immediate 2nd Siren Surge must be blocked by 2.0s cooldown`);
  }

  // Verify Missile & RPG speeds (104 > max car speed 58, < 3x Sugar Rush speed; scales cleanly at 1.45x lobby speed)
  const maxCarBaseSpeed = Math.max(...VEHICLES.map((v) => v.speed));
  assert.equal(COP_MISSILE_SPEED, 104, 'COP_MISSILE_SPEED must be 104');
  assert.equal(RPG_ROCKET_SPEED, 104, 'RPG_ROCKET_SPEED must be 104');
  assert.ok(COP_MISSILE_SPEED > maxCarBaseSpeed, `Missile speed (${COP_MISSILE_SPEED}) must exceed max car speed (${maxCarBaseSpeed})`);
  assert.ok(COP_MISSILE_SPEED < maxCarBaseSpeed * 2.35, `Missile speed (${COP_MISSILE_SPEED}) must remain slower than 3x Sugar Rush (${(maxCarBaseSpeed * 2.35).toFixed(1)})`);

  abilities.reset();
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_heli', aiCopsEnabled: false, instantCopMissileReload: true, speedMult: 1.0 });
  const stdShot = abilities.fireCopMissile(sim.localPlayer, { world, cops: [], traffic: [], localPlayer: sim.localPlayer, remotePlayers: [], onEvent: () => {} });
  assert.equal(stdShot.projectile?.speed, 104, 'Cop missile must spawn at speed 104 under 1.0x speedMult');

  abilities.reset();
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_heli', aiCopsEnabled: false, instantCopMissileReload: true, speedMult: 1.45 });
  const fastShot = abilities.fireCopMissile(sim.localPlayer, { world, cops: [], traffic: [], localPlayer: sim.localPlayer, remotePlayers: [], onEvent: () => {} });
  assert.ok(
    fastShot.projectile?.speed > maxCarBaseSpeed * 1.45 && fastShot.projectile?.speed < maxCarBaseSpeed * 1.45 * 2.35,
    `Scaled 1.45x missile speed (${fastShot.projectile?.speed}) must outpace 1.45x cars while staying slower than 1.45x 3x Sugar Rush`
  );

  // Verify rapid-tap input queue (useItemCount) never drops same-frame multi-taps or consecutive-frame taps
  abilities.reset();
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_heli', aiCopsEnabled: false, instantCopMissileReload: true });
  sim.update(1 / 60, { useItem: true, useItemCount: 3 }, 0.016);
  sim.update(1 / 60, { useItem: true, useItemCount: 1 }, 0.032);
  sim.update(1 / 60, { useItem: true, useItemCount: 1 }, 0.048);
  assert.equal(
    abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length,
    5,
    'Rapid queued taps (3 same-frame + 2 consecutive frames) must fire all 5 missiles without dropping any'
  );

  // Team Match regression: Human Cop cop_missile must skip teammate Human Cops (lock-on, direct hit, & blast damage) while still hitting Runners
  abilities.reset();
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_tank', aiCopsEnabled: false, instantCopMissileReload: true });
  sim.localPlayer.x = 0;
  sim.localPlayer.y = 0;
  sim.localPlayer.z = 0;
  sim.localPlayer.angle = 0;
  sim.localPlayer.turretAngle = 0;
  const teamCopMate = { id: 'cop_mate', name: 'TeammateCop', playerRole: 'cop', copVehicleId: 'cop_cruiser', x: 0, y: 0, z: 18, radius: 2.2, scale: 1.0, alive: true };
  const teamRunnerEnemy = { id: 'runner_enemy', name: 'RunnerEnemy', playerRole: 'runner', vehicleId: 'kart', x: 10, y: 0, z: 42, radius: 2.0, scale: 1.0, alive: true };
  const teamCtx = { world, cops: [], traffic: [], localPlayer: sim.localPlayer, remotePlayers: [teamCopMate, teamRunnerEnemy], onEvent: () => {} };
  const teamLockTargets = abilities._collectCopMissileTargets(sim.localPlayer.id, teamCtx, 'cop');
  assert.equal(teamLockTargets.some((t) => t.entity === teamCopMate), false, 'cop_missile targets must exclude teammate Human Cop');
  assert.equal(teamLockTargets.some((t) => t.entity === teamRunnerEnemy), true, 'cop_missile targets must include enemy Runner');
  const teamShot = abilities.fireCopMissile(sim.localPlayer, teamCtx);
  assert.equal(teamShot.fired, true);
  assert.notEqual(teamShot.projectile?.preferredTargetId, teamCopMate.id, 'cop_missile must not acquire initial lock on teammate Cop');
  for (let f = 0; f < 16; f++) {
    abilities.updateProjectiles(1 / 60, teamCtx);
  }
  assert.equal(
    abilities.getProjectiles().some((p) => p.id === teamShot.projectile.id),
    true,
    'cop_missile must pass through teammate Human Cop without detonating on friendly direct hit'
  );

  // Remote Cop missile must neither direct-hit nor blast-damage local teammate Human Cop, while damaging local Runner
  abilities.reset();
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_cruiser', aiCopsEnabled: false });
  sim.localPlayer.x = 0;
  sim.localPlayer.y = 1.0;
  sim.localPlayer.z = 12;
  sim.localPlayer.vx = 0;
  sim.localPlayer.vz = 0;
  const copHpBefore = sim.localPlayer.hp;
  const remoteCopShooter = { id: 'cop_shooter', name: 'CopShooter', playerRole: 'cop', copVehicleId: 'cop_tank', x: 0, y: 0, z: 0, vx: 0, vz: 0, angle: 0, alive: true };
  const friendlyBlastEvents = [];
  const friendlyRxCtx = {
    world,
    cops: [],
    traffic: [],
    localPlayer: sim.localPlayer,
    remotePlayers: [remoteCopShooter, teamRunnerEnemy],
    onEvent: (ev) => friendlyBlastEvents.push(ev),
  };
  abilities.spawnNetworkAbilityEvent(
    { abilityId: 'cop_missile', playerId: 'cop_shooter', sourceUnit: 'tank', x: 0, y: 1.0, z: 10, angle: 0, speed: 104 },
    friendlyRxCtx
  );
  for (let f = 0; f < 6; f++) {
    abilities.updateProjectiles(1 / 60, friendlyRxCtx);
  }
  assert.equal(sim.localPlayer.hp, copHpBefore, 'Remote teammate cop_missile must not direct-hit local Human Cop');
  abilities.detonateExplosion(0, 1.0, 12, 8, 'cop_shooter', 'CopShooter', null, friendlyRxCtx, {
    maxPlayerDamage: 36,
    powerMult: 1.0,
    ownerRole: 'cop',
    skipAiCops: true,
    isCopAttack: true,
    cause: 'cop_missile',
  });
  assert.equal(sim.localPlayer.hp, copHpBefore, 'cop_missile blast must deal 0 damage to teammate Human Cop');
  assert.equal(friendlyBlastEvents.some((e) => e.type === 'pvp_slam'), false, 'cop_missile blast must not emit pvp_slam against teammate Cop');

  // Verify enemy Runner IS damaged by the same cop_missile explosion
  sim.resetRun(777123, { ...settings, playerRole: 'runner', aiCopsEnabled: false });
  sim.localPlayer.x = 0;
  sim.localPlayer.y = 1.0;
  sim.localPlayer.z = 12;
  const runnerHpBefore = sim.localPlayer.hp;
  const enemyBlastEvents = [];
  abilities.detonateExplosion(0, 1.0, 12, 8, 'cop_shooter', 'CopShooter', null, {
    world,
    cops: [],
    traffic: [],
    localPlayer: sim.localPlayer,
    remotePlayers: [remoteCopShooter],
    onEvent: (ev) => enemyBlastEvents.push(ev),
  }, {
    maxPlayerDamage: 36,
    powerMult: 1.0,
    ownerRole: 'cop',
    skipAiCops: true,
    isCopAttack: true,
    cause: 'cop_missile',
  });
  assert.ok(sim.localPlayer.hp < runnerHpBefore, 'cop_missile blast must damage enemy Runner');
  assert.equal(enemyBlastEvents.some((e) => e.type === 'pvp_slam'), true, 'cop_missile blast must emit pvp_slam against enemy Runner');

  // Remote cop_missile speed clamp honors moving/boosted sender (senderForwardSpeed + 28) while clamping stationary spoof
  abilities.reset();
  const boostedShooter = { id: 'cop_boosted', playerRole: 'cop', copVehicleId: 'cop_heli', x: 0, y: 11, z: 0, vx: 0, vz: 100, speed: 100, angle: 0, alive: true };
  abilities.spawnNetworkAbilityEvent(
    { abilityId: 'cop_missile', playerId: 'cop_boosted', sourceUnit: 'heli', x: 0, y: 11, z: 0, angle: 0, speed: 128 },
    { world, isParty: true, remotePlayers: [boostedShooter] }
  );
  const boostedNetMissile = abilities.getProjectiles().find((p) => p.ownerId === 'cop_boosted');
  assert.equal(boostedNetMissile?.speed, 128, 'Remote cop_missile must allow boosted sender forwardSpeed + 28 (128)');

  sim.updateSettings(settings);

  console.log('3d. Checking Tactical Nuke (0.1%–1000% odds, 2x real-player kill multiplier, 5.0s live tracking, Party vs Solo NPC ban)...');
  assert.equal(ABILITIES.length, 10, 'ABILITIES must contain all 10 items including Tactical Nuke');
  assert.equal(ABILITIES[0].id, 'tactical_nuke', 'tactical_nuke must be featured at index 0 of ABILITIES');
  assert.equal(NUKE_COUNTDOWN_SEC, 5.0, 'NUKE_COUNTDOWN_SEC must be exactly 5.0 seconds');
  assert.equal(createDefaultSettings().nukeKillDoubleOdds, true, 'nukeKillDoubleOdds must default to true');

  // Verify 0.1%–1000% drop rate & nukeKillDoubleOdds doubling weight on real-player kills (0 -> 1 -> 2)
  const nukeOdds0 = computeAbilityDropOdds(settings.enabledItems, defWeights, { playerKills: 0, nukeKillDoubleOdds: true });
  const nukeOdds1 = computeAbilityDropOdds(settings.enabledItems, defWeights, { playerKills: 1, nukeKillDoubleOdds: true });
  const nukeOdds2 = computeAbilityDropOdds(settings.enabledItems, defWeights, { playerKills: 2, nukeKillDoubleOdds: true });
  const nukeOddsOff = computeAbilityDropOdds(settings.enabledItems, defWeights, { playerKills: 2, nukeKillDoubleOdds: false });
  assert.ok(nukeOdds1.tactical_nuke > nukeOdds0.tactical_nuke * 1.8, '1 real-player kill must double Tactical Nuke weight');
  assert.ok(nukeOdds2.tactical_nuke > nukeOdds1.tactical_nuke * 1.7, '2 real-player kills must quadruple Tactical Nuke weight');
  assert.ok(Math.abs(nukeOddsOff.tactical_nuke - nukeOdds0.tactical_nuke) < 1e-6, 'nukeKillDoubleOdds: false must preserve base odds');

  const nuke1000Weights = {};
  for (const ab of ABILITIES) nuke1000Weights[ab.id] = ab.id === 'tactical_nuke' ? 1000 : 0.1;
  const nuke1000Odds = computeAbilityDropOdds(settings.enabledItems, nuke1000Weights);
  assert.ok(nuke1000Odds.tactical_nuke > 99, `1000% Nuke Chaos must yield >99% Tactical Nuke odds, got ${nuke1000Odds.tactical_nuke.toFixed(2)}%`);

  // Verify AbilitySystem pickup rolling multiplies Nuke odds by 2^playerKills while ignoring AI copsWrecked
  const nukeRollAbilities = new AbilitySystem({ ...createDefaultSettings(), nukeKillDoubleOdds: true });
  let nukeHits0 = 0;
  let nukeHits6 = 0;
  for (let i = 0; i < 200; i++) {
    const p0 = { id: 'p0', playerKills: 0, copsWrecked: 50, items: nukeRollAbilities.createPlayerItemState() };
    nukeRollAbilities.triggerItemBox(p0, 0);
    nukeRollAbilities.updatePlayerItemState(p0, 2.0, {});
    if (p0.items.heldItem === 'tactical_nuke') nukeHits0++;

    const p6 = { id: 'p6', playerKills: 6, copsWrecked: 0, items: nukeRollAbilities.createPlayerItemState() };
    nukeRollAbilities.triggerItemBox(p6, 0);
    nukeRollAbilities.updatePlayerItemState(p6, 2.0, {});
    if (p6.items.heldItem === 'tactical_nuke') nukeHits6++;
  }
  assert.ok(
    nukeHits6 > nukeHits0 + 40,
    `6 real-player kills (64x Nuke weight) must dramatically increase Nuke rolls (${nukeHits6} vs ${nukeHits0})`
  );

  // Party mode: refuses to target NPCs when no alive real player exists (does NOT consume Nuke)
  abilities.reset();
  const partyLauncher = {
    id: 'p_launcher',
    name: 'Tanner',
    alive: true,
    x: 0,
    y: 0,
    z: 0,
    angle: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    hp: 100,
    maxHp: 100,
    items: abilities.createPlayerItemState(),
  };
  partyLauncher.items.heldItem = 'tactical_nuke';
  partyLauncher.items.charges = 1;
  const partyCop = { id: 'cop_1', type: 'cruiser', x: 10, y: 0, z: 10, alive: true, wrecked: false, radius: 2.0 };
  const partyNpc = { id: 'npc_1', type: 'sedan', x: 12, y: 0, z: 12, alive: true, wrecked: false, radius: 1.95 };
  const noTargetEvs = [];
  const partyNoTargetRes = abilities.useHeldItem(partyLauncher, {
    world,
    cops: [partyCop],
    traffic: [partyNpc],
    localPlayer: partyLauncher,
    remotePlayers: [{ id: 'p_dead', name: 'Eliminated', alive: false, x: 15, y: 0, z: 15 }],
    isParty: true,
    onEvent: (ev) => noTargetEvs.push(ev),
  });
  assert.equal(partyNoTargetRes.used, false, 'Party mode must refuse to target NPCs when no alive real player exists');
  assert.equal(partyNoTargetRes.reason, 'no_real_target');
  assert.equal(partyLauncher.items.heldItem, 'tactical_nuke', 'Refused Party Nuke must not consume heldItem');
  assert.equal(partyLauncher.items.charges, 1, 'Refused Party Nuke must preserve charge');
  assert.ok(noTargetEvs.some((e) => e.type === 'nuke_no_target'), 'Refused Party Nuke must emit nuke_no_target');

  // Party mode: refuses explicit cop click even when an alive real player is present
  const partyVictim = {
    id: 'p_victim',
    name: 'Friend',
    alive: true,
    x: 30,
    y: 0,
    z: 40,
    vx: 0,
    vy: 0,
    vz: 0,
    hp: 100,
    maxHp: 100,
    radius: 2.1,
    items: abilities.createPlayerItemState(),
  };
  const partyCopReject = abilities.useHeldItem(partyLauncher, {
    world,
    cops: [partyCop],
    traffic: [partyNpc],
    localPlayer: partyLauncher,
    remotePlayers: [partyVictim],
    isParty: true,
    targetId: 'cop_1',
    targetKind: 'cop',
    onEvent: () => {},
  });
  assert.equal(partyCopReject.used, false, 'Party mode must NEVER target AI cops even when explicitly clicked');
  assert.equal(partyLauncher.items.heldItem, 'tactical_nuke');

  // Party mode: locks onto alive real player, tracks moving player over exact 5.0s countdown, & guarantees 100% lethal hit!
  const partyFireEvs = [];
  const partyFireRes = abilities.useHeldItem(partyLauncher, {
    world,
    cops: [partyCop],
    traffic: [partyNpc],
    localPlayer: partyLauncher,
    remotePlayers: [partyVictim],
    isParty: true,
    targetId: 'p_victim',
    targetKind: 'player',
    onEvent: (ev) => partyFireEvs.push(ev),
  });
  assert.equal(partyFireRes.used, true, 'Party Nuke must fire on locked real player');
  assert.equal(partyFireRes.netEvent?.targetId, 'p_victim');
  assert.equal(partyFireRes.netEvent?.targetKind, 'player');
  assert.ok(partyLauncher.items.nukeSafeTimer >= 6.0, 'Launcher must get nukeSafeTimer protection');
  assert.ok(partyFireEvs.some((e) => e.type === 'nuke_incoming' && e.countdown === 5.0));

  const victimAbilities = new AbilitySystem(createDefaultSettings());
  const victimEvs = [];
  const victimCtx = {
    world,
    cops: [],
    traffic: [],
    localPlayer: partyVictim,
    remotePlayers: [partyLauncher],
    isParty: true,
    time: 10.0,
    onEvent: (ev) => victimEvs.push(ev),
  };
  victimAbilities.spawnNetworkAbilityEvent(partyFireRes.netEvent, victimCtx);
  const inboundNuke = victimAbilities.getProjectiles().find((p) => p.type === 'tactical_nuke');
  assert.ok(inboundNuke, 'Victim client must spawn inbound tactical_nuke projectile');
  assert.equal(inboundNuke.countdown, 5.0, 'Inbound Nuke countdown must start at 5.0s');

  for (let s = 0; s < 19; s++) {
    partyVictim.x += 10;
    partyVictim.z += 8;
    victimCtx.time += 0.25;
    victimAbilities.updateProjectiles(0.25, victimCtx);
  }
  assert.equal(partyVictim.hp, 100, 'Nuke must NOT detonate before full 5.0s countdown completes');
  assert.equal(inboundNuke.x, partyVictim.x, 'Inbound Nuke must live-track moving victim X');
  assert.equal(inboundNuke.z, partyVictim.z, 'Inbound Nuke must live-track moving victim Z');

  partyVictim.x += 10;
  partyVictim.z += 8;
  victimCtx.time += 0.25;
  victimAbilities.updateProjectiles(0.25, victimCtx);
  assert.equal(partyVictim.hp, 0, 'Locked Tactical Nuke must guarantee 100% lethal hit (hp === 0) on moving player');
  assert.equal(partyVictim.lastBumpedBy?.reason, 'nuked', 'Victim lastBumpedBy.reason must be nuked');
  assert.equal(partyVictim.lastBumpedBy?.id, 'p_launcher', 'Victim lastBumpedBy.id must credit launcher');
  assert.ok(victimEvs.some((e) => e.type === 'nuke_detonate'), 'Nuke detonation must emit nuke_detonate');
  assert.ok(victimAbilities.getProjectiles().some((p) => p.type === 'nuke_cloud'), 'Nuke detonation must spawn nuke_cloud');

  // Solo mode: CAN target an AI cop ('cop_1'), tracks moving cop over exact 5.0s, spawns nuke_cloud, & wrecks cop!
  abilities.reset();
  sim.resetRun(777123, { ...settings, playerRole: 'runner', aiCopsEnabled: true, isParty: false });
  assert.ok(sim.cops.length >= 1, 'Solo mode with aiCopsEnabled: true must spawn initial AI cops');
  const soloCop = sim.cops[0];
  assert.equal(soloCop.id, 'cop_1', 'First spawned AI cop must have stable ID cop_1');
  sim.localPlayer.items.heldItem = 'tactical_nuke';
  sim.localPlayer.items.charges = 1;
  const soloNukeFire = sim.fireTargetedNuke('cop_1', 'cop');
  assert.equal(soloNukeFire.used, true, 'Solo mode must allow targeting AI cop cop_1');
  const soloNukeProj = abilities.getProjectiles().find((p) => p.type === 'tactical_nuke');
  assert.ok(soloNukeProj && soloNukeProj.targetId === 'cop_1' && soloNukeProj.targetKind === 'cop');

  const soloNukeCtx = {
    world,
    cops: sim.cops,
    traffic: sim.traffic,
    localPlayer: sim.localPlayer,
    remotePlayers: [],
    isParty: false,
    time: 1.0,
    onEvent: () => {},
  };
  for (let s = 0; s < 19; s++) {
    soloCop.x += 4;
    soloCop.z -= 3;
    abilities.updateProjectiles(0.25, soloNukeCtx);
  }
  assert.equal(soloCop.wrecked, false, 'Solo cop must remain alive until exact 5.0s impact');
  assert.equal(soloNukeProj.x, soloCop.x, 'Solo Nuke must live-track moving cop X');
  assert.equal(soloNukeProj.z, soloCop.z, 'Solo Nuke must live-track moving cop Z');

  abilities.updateProjectiles(0.25, soloNukeCtx);
  assert.equal(soloCop.wrecked, true, 'Solo Tactical Nuke must wreck locked cop_1 at 5.0s');
  assert.equal(sim.localPlayer.playerKills, 0, 'Wrecking AI cops must NEVER increment real-player kills');
  assert.ok(abilities.getProjectiles().some((p) => p.type === 'nuke_cloud'), 'Solo Nuke detonation must spawn nuke_cloud');

  console.log('3e. Checking R7 rapid-tap 20+ & 60+ missile spawning, zero self-detonation near buildings, & tap buffering...');
  for (const unitId of ['cop_tank', 'cop_heli']) {
    const nearBuilding = world.getVisibleChunks(0, 0).flatMap((c) => c.buildings)[0];
    assert.ok(nearBuilding, 'Expected city building for launch-clearance test');

    // 20+ rapid taps (24 same-frame + 5 single-frame = 29 missiles) right next to a building
    abilities.reset();
    sim.resetRun(777123, {
      ...settings,
      playerRole: 'cop',
      copVehicleId: unitId,
      aiCopsEnabled: false,
      civilianOnlyAi: true,
      trafficDensity: 0,
      instantCopMissileReload: true,
    });
    sim.localPlayer.x = nearBuilding.minX - 2.2;
    sim.localPlayer.z = (nearBuilding.minZ + nearBuilding.maxZ) * 0.5;
    sim.localPlayer.angle = Math.PI; // grazing alongside building on -Z road
    sim.localPlayer.turretAngle = Math.PI;
    sim.update(1 / 60, { useItem: true, useItemCount: 24 }, 0.016);
    for (let k = 0; k < 5; k++) {
      sim.update(1 / 60, { useItem: true, useItemCount: 1 }, 0.032 + k * (1 / 60));
    }
    const spawned29 = abilities.getProjectiles().filter((p) => p.type === 'cop_missile');
    assert.equal(spawned29.length, 29, `${unitId} must spawn all 29 rapid-tap missiles without dropping any`);
    const flightFrames = unitId === 'cop_heli' ? 14 : 20;
    for (let f = 0; f < flightFrames; f++) {
      sim.update(1 / 60, {}, 0.2 + f * (1 / 60));
    }
    const flying29 = abilities.getProjectiles().filter((p) => p.type === 'cop_missile');
    assert.equal(flying29.length, 29, `${unitId} must keep all 29 rapid-tap missiles airborne for ${flightFrames} frames near buildings`);

    // 60+ rapid-tap burst (64 missiles) via Simulation.update
    abilities.reset();
    sim.resetRun(777123, {
      ...settings,
      playerRole: 'cop',
      copVehicleId: unitId,
      aiCopsEnabled: false,
      civilianOnlyAi: true,
      trafficDensity: 0,
      instantCopMissileReload: true,
    });
    sim.localPlayer.x = 0;
    sim.localPlayer.z = 0;
    sim.localPlayer.angle = 0;
    sim.localPlayer.turretAngle = 0;
    sim.update(1 / 60, { useItem: true, useItemCount: 64 }, 0.016);
    assert.equal(
      abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length,
      64,
      `${unitId} must spawn all 64 rapid-tap missiles in one burst`,
    );
    for (let f = 0; f < 15; f++) {
      sim.update(1 / 60, {}, 0.05 + f * (1 / 60));
    }
    assert.equal(
      abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length,
      64,
      `${unitId} must keep all 64 burst missiles flying without splicing or self-detonating`,
    );
  }

  // Verify _missileTapBufferTimer buffers early tap near end of 0.4s cooldown and auto-fires once ready
  abilities.reset();
  const bufSettings = {
    ...settings,
    playerRole: 'cop',
    copVehicleId: 'cop_tank',
    aiCopsEnabled: false,
    civilianOnlyAi: true,
    trafficDensity: 0,
    instantCopMissileReload: false,
    abilityTuning: {
      ...createDefaultAbilityTuning(),
      cop_missile: { ...createDefaultAbilityTuning().cop_missile, reloadSec: 0.4 },
    },
  };
  sim.resetRun(777123, bufSettings);
  sim.update(1 / 60, { useItem: true, useItemCount: 1 }, 0.016);
  assert.equal(abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length, 1);
  for (let f = 0; f < 18; f++) {
    sim.update(1 / 60, {}, 0.03 + f * (1 / 60)); // ~0.30s elapsed -> ~0.10s left (< 0.22s buffer window)
  }
  sim.update(1 / 60, { useItem: true, useItemCount: 1 }, 0.35);
  assert.ok(sim._missileTapBufferTimer > 0, 'Early tap near end of reload must arm _missileTapBufferTimer');
  for (let f = 0; f < 10; f++) {
    sim.update(1 / 60, {}, 0.37 + f * (1 / 60));
  }
  assert.equal(
    abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length,
    2,
    'Buffered missile tap must auto-fire cleanly when cooldown completes',
  );

  console.log('3f. Checking R7 tank turret/barrel & heli side-pod muzzle offsets, hitbox clearance, & pitch sign...');
  const tankScale = 1.5;
  const tankMuzzle = getCopWeaponMuzzleLocalOffset('cop_tank', tankScale);
  assert.equal(tankMuzzle.useTurretAngle, true, 'Tank muzzle must use turretAngle');
  assert.ok(tankMuzzle.z > 3.95 * tankScale, 'Tank muzzle Z must clear barrel tip');
  assert.ok(tankMuzzle.z > 2.75 * tankScale, 'Tank muzzle Z must clear scaled tank hitbox radius');

  abilities.reset();
  const tankYaw = Math.PI * 0.4;
  const tankShooter = {
    id: 'cop_tank_muzzle',
    name: 'Tank',
    playerRole: 'cop',
    copVehicleId: 'cop_tank',
    alive: true,
    x: 20,
    y: 0,
    z: -15,
    angle: 0,
    turretAngle: tankYaw,
    scale: tankScale,
    baseRadius: 2.75,
    radius: 2.75 * tankScale,
    vx: 0,
    vz: 0,
    copMissileCooldown: 0,
    items: abilities.createPlayerItemState(),
  };
  const tankShot = abilities.fireCopMissile(tankShooter, { world, cops: [], traffic: [], localPlayer: tankShooter, remotePlayers: [] });
  assert.equal(tankShot.fired, true);
  const expTankOff = transformLocalOffset(tankMuzzle.x, tankMuzzle.y, tankMuzzle.z, tankYaw, 0, 0);
  assert.ok(Math.abs(tankShot.projectile.x - (tankShooter.x + expTankOff.x)) < 1e-6);
  assert.ok(Math.abs(tankShot.projectile.z - (tankShooter.z + expTankOff.z)) < 1e-6);
  assert.ok(Math.abs(tankShot.projectile.angle - tankYaw) < 1e-6, 'Tank missile angle must match turretAngle');
  assert.ok(Math.hypot(tankShot.projectile.x - tankShooter.x, tankShot.projectile.z - tankShooter.z) > tankShooter.radius);

  const heliScale = 1.4;
  const heliYaw = 0.5;
  const heliShooter = {
    id: 'cop_heli_muzzle',
    name: 'Heli',
    playerRole: 'cop',
    copVehicleId: 'cop_heli',
    alive: true,
    x: -10,
    y: 11.5,
    z: 12,
    angle: heliYaw,
    scale: heliScale,
    baseRadius: 2.2,
    radius: 2.2 * heliScale,
    vx: 0,
    vz: 0,
    copMissileCooldown: 0,
    items: abilities.createPlayerItemState(),
  };
  const hShot1 = abilities.fireCopMissile(heliShooter, { world, cops: [], traffic: [], localPlayer: heliShooter, remotePlayers: [] });
  heliShooter.copMissileCooldown = 0;
  const hShot2 = abilities.fireCopMissile(heliShooter, { world, cops: [], traffic: [], localPlayer: heliShooter, remotePlayers: [] });
  assert.equal(hShot1.projectile.podSide, 1);
  assert.equal(hShot2.projectile.podSide, -1, 'Heli missiles must alternate side pods');
  for (const hs of [hShot1, hShot2]) {
    const mOff = getCopWeaponMuzzleLocalOffset('cop_heli', heliScale, hs.projectile.podSide);
    const wOff = transformLocalOffset(mOff.x, mOff.y, mOff.z, heliYaw, 0, 0);
    assert.ok(Math.abs(hs.projectile.x - (heliShooter.x + wOff.x)) < 1e-6);
    assert.ok(Math.abs(hs.projectile.z - (heliShooter.z + wOff.z)) < 1e-6);
    const distFromCenter = Math.hypot(hs.projectile.x - heliShooter.x, hs.projectile.z - heliShooter.z);
    assert.ok(distFromCenter > heliShooter.radius, 'Heli missile must spawn cleanly outside scaled hitbox radius');
    assert.ok(hs.projectile.vy < 0 && hs.projectile.pitch > 0, 'Downward heli missile pitch must be positive (-atan2(vy, horiz))');
    assert.ok(Math.abs(hs.projectile.pitch - (-Math.atan2(hs.projectile.vy, Math.hypot(hs.projectile.vx, hs.projectile.vz)))) < 1e-6);
  }

  console.log('3g. Checking R7 team-wide & per-vehicle Racer/Cop tuning + AI police isolation...');
  const vt = createDefaultVehicleTuning();
  vt.racers.team = { speedMult: 1.3, driftMult: 1.2, massMult: 1.5, scaleMult: 1.4, hpMult: 2.0 };
  vt.racers.perVehicle.kart = { speedMult: 1.6, driftMult: 1.4, massMult: 1.2, scaleMult: 1.1, hpMult: 2.5 };
  vt.cops.team = { speedMult: 1.2, driftMult: 1.1, massMult: 1.3, scaleMult: 1.25, hpMult: 1.5, missileReloadSec: 0.6, missileSpeedMult: 1.4, missileHomingMult: 1.8 };
  vt.cops.perVehicle.cop_tank = { hpMult: 2.5, missileReloadSec: 0.3, missileSpeedMult: 1.7, missileHomingMult: 2.0 };

  const tunedSettings = { ...settings, vehicleTuning: vt };
  sim.resetRun(777123, { ...tunedSettings, playerRole: 'runner', vehicleId: 'sedan', aiCopsEnabled: false });
  assert.equal(sim.localPlayer.maxHp, 200, 'Sedan inherits racers.team.hpMult=2.0');
  assert.ok(Math.abs(sim.localPlayer.baseSpeed - 44 * 1.3) < 0.01);
  assert.ok(Math.abs(sim.localPlayer.radius - 2.1 * 1.4) < 0.01);
  assert.ok(Math.abs(sim.localPlayer.mass - 1.0 * 1.5) < 0.01);
  assert.ok(Math.abs(resolveEffectiveVehicleTuning(tunedSettings, 'runner', 'sedan').driftMult - 1.2) < 1e-6);

  sim.resetRun(777123, { ...tunedSettings, playerRole: 'runner', vehicleId: 'kart', aiCopsEnabled: false });
  assert.equal(sim.localPlayer.maxHp, Math.round(85 * 2.5), 'Kart uses perVehicle.hpMult=2.5');
  assert.ok(Math.abs(sim.localPlayer.baseSpeed - 47 * 1.6) < 0.01);

  sim.resetRun(777123, { ...tunedSettings, playerRole: 'cop', copVehicleId: 'cop_tank', aiCopsEnabled: false });
  assert.equal(sim.localPlayer.maxHp, Math.round(220 * 2.5), 'cop_tank uses perVehicle.hpMult=2.5');
  const tankFireTuned = abilities.fireCopMissile(sim.localPlayer, { world, cops: [], traffic: [], localPlayer: sim.localPlayer, remotePlayers: [] });
  assert.ok(Math.abs(sim.localPlayer.copMissileCooldown - 0.3) < 1e-6, 'cop_tank uses perVehicle missileReloadSec=0.3');
  assert.ok(tankFireTuned.projectile.speed > COP_MISSILE_SPEED * 1.4, 'cop_tank uses perVehicle missileSpeedMult=1.7');
  assert.ok(tankFireTuned.projectile.turnRate > 2.0, 'cop_tank uses perVehicle missileHomingMult=2.0');

  sim.resetRun(777123, { ...tunedSettings, playerRole: 'cop', copVehicleId: 'cop_heli', aiCopsEnabled: false });
  assert.equal(sim.localPlayer.maxHp, Math.round(135 * 1.5), 'cop_heli inherits cops.team.hpMult=1.5');
  abilities.fireCopMissile(sim.localPlayer, { world, cops: [], traffic: [], localPlayer: sim.localPlayer, remotePlayers: [] });
  assert.ok(Math.abs(sim.localPlayer.copMissileCooldown - 0.6) < 1e-6, 'cop_heli inherits cops.team missileReloadSec=0.6');

  // AI Police isolation: extreme vehicleTuning.cops must NOT mutate AI police stats!
  const extremeCopVt = createDefaultVehicleTuning();
  extremeCopVt.cops.team = { speedMult: 2.0, driftMult: 1.8, massMult: 2.5, scaleMult: 2.0, hpMult: 3.0, missileReloadSec: 0.2, missileSpeedMult: 2.0, missileHomingMult: 2.0 };
  sim.resetRun(777123, { ...settings, playerRole: 'runner', aiCopsEnabled: true, civilianOnlyAi: false, startStars: 1, vehicleTuning: extremeCopVt });
  for (let s = 0; s < 40; s++) sim.update(0.05, {}, (s + 1) * 0.05);
  assert.ok(sim.cops.length > 0, 'AI cops must spawn when aiCopsEnabled: true and civilianOnlyAi: false');
  for (const aiCop of sim.cops) {
    assert.equal(aiCop.scale, 1.0, 'AI police scale must stay 1.0 regardless of vehicleTuning.cops');
    if (aiCop.type === 'cruiser') {
      assert.equal(aiCop.maxHp, 45, 'AI cruiser maxHp must remain COP_SPECS.cruiser.maxHp (45)');
      assert.ok(Math.abs(aiCop.baseSpeed - 47 * WANTED_LEVELS[0].speedMult) < 0.05, 'AI cruiser speed must remain governed by COP_SPECS + wanted level');
    }
  }

  console.log('3h. Checking R7 civilianOnlyAi mode (suppresses AI cops & outlaws while keeping civilian traffic)...');
  sim.resetRun(777123, { ...settings, playerRole: 'runner', aiCopsEnabled: true, civilianOnlyAi: true, startStars: 5, trafficDensity: 1.2 });
  assert.equal(sim.cops.length, 0);
  assert.equal(sim.wantedStars, 0);
  const civRunnerEvents = [];
  for (let s = 0; s < 120; s++) {
    civRunnerEvents.push(...sim.update(0.05, {}, (s + 1) * 0.05));
  }
  assert.equal(sim.cops.length, 0, 'civilianOnlyAi: true must keep 0 AI cops for runner');
  assert.equal(sim.wantedStars, 0);
  assert.equal(sim.localPlayer.bustedProgress, 0);
  assert.equal(civRunnerEvents.some((e) => e.type === 'star_up'), false);
  assert.ok(sim.traffic.length > 0, 'civilianOnlyAi: true must keep civilian traffic active');
  assert.ok(sim.traffic.every((c) => !c.isOutlaw), 'civilianOnlyAi: true must spawn zero outlaw racers');

  // Solo Cop with civilianOnlyAi: true also spawns civilian traffic only (no outlaws, no AI cops)
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_heli', aiCopsEnabled: true, civilianOnlyAi: true, trafficDensity: 1.2 });
  for (let s = 0; s < 100; s++) sim.update(0.05, {}, (s + 1) * 0.05);
  assert.equal(sim.cops.length, 0);
  assert.ok(sim.traffic.length > 0 && sim.traffic.every((c) => !c.isOutlaw), 'Solo cop with civilianOnlyAi: true must have civilian traffic only');

  // Mid-run toggle from normal solo cop (with outlaws) -> civilianOnlyAi: true clears outlaws
  sim.resetRun(777123, { ...settings, playerRole: 'cop', copVehicleId: 'cop_heli', aiCopsEnabled: true, civilianOnlyAi: false, trafficDensity: 1.2 });
  for (let s = 0; s < 40; s++) sim.update(0.05, {}, (s + 1) * 0.05);
  assert.ok(sim.traffic.some((c) => c.isOutlaw), 'Solo cop with civilianOnlyAi: false spawns outlaws');
  sim.updateSettings({ civilianOnlyAi: true });
  assert.equal(sim.cops.length, 0);
  assert.ok(sim.traffic.every((c) => !c.isOutlaw), 'Mid-run toggle civilianOnlyAi: true must purge outlaw racers');

  console.log('3i. Checking R7 all 9 editable abilities measurably affect gameplay...');
  const baseAbMap = createDefaultAbilityTuning();
  const tunedAbMap = {
    cop_missile: { speedMult: 1.5, homingMult: 1.8, radiusMult: 1.6, powerMult: 1.7, reloadSec: 0.7, unlimitedActive: true },
    homing_rocket: { speedMult: 1.5, homingMult: 1.6, radiusMult: 1.7, powerMult: 1.5 },
    super_horn: { radiusMult: 1.7, powerMult: 1.6, durationMult: 1.5 },
    bomb_toss: { speedMult: 1.5, radiusMult: 1.6, powerMult: 1.5, fuseMult: 1.6 },
    tactical_nuke: { speedMult: 1.4, radiusMult: 1.5, powerMult: 1.6, countdownMult: 0.5 },
    lightning_zap: { radiusMult: 1.6, powerMult: 1.5, durationMult: 1.5 },
    sugar_rush: { speedMult: 1.4, powerMult: 1.5, durationMult: 1.5 },
    star_power: { speedMult: 1.35, powerMult: 1.5, durationMult: 1.5 },
    mega_giant: { speedMult: 1.3, scaleMult: 1.4, powerMult: 1.5, durationMult: 1.5 },
  };
  const abBaseSys = new AbilitySystem({ ...createDefaultSettings(), abilityTuning: baseAbMap });
  const abTunedSys = new AbilitySystem({ ...createDefaultSettings(), abilityTuning: tunedAbMap });
  const mkPlayer = (id, role = 'runner') => ({
    id, name: id, playerRole: role, copVehicleId: 'cop_heli', alive: true,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, angle: 0, baseSpeed: 44, maxSpeed: 44,
    baseRadius: 2.1, radius: 2.1, baseScale: 1.0, scale: 1.0, scaleMult: 1.0,
    hp: 100, maxHp: 100, copMissileCooldown: 0, items: abBaseSys.createPlayerItemState(),
  });

  // 1. cop_missile
  const pCmB = mkPlayer('cmB', 'cop');
  const pCmT = mkPlayer('cmT', 'cop');
  const rCmB = abBaseSys.fireCopMissile(pCmB, { world });
  const rCmT = abTunedSys.fireCopMissile(pCmT, { world });
  assert.ok(rCmT.projectile.speed > rCmB.projectile.speed);
  assert.ok(rCmT.projectile.turnRate > rCmB.projectile.turnRate);
  assert.ok(rCmT.projectile.blastRadius > rCmB.projectile.blastRadius);
  assert.ok(rCmT.projectile.damage > rCmB.projectile.damage);
  assert.ok(pCmT.copMissileCooldown < pCmB.copMissileCooldown);

  // 2. homing_rocket
  const pHrB = mkPlayer('hrB'); pHrB.items.heldItem = 'homing_rocket'; pHrB.items.charges = 1;
  const pHrT = mkPlayer('hrT'); pHrT.items.heldItem = 'homing_rocket'; pHrT.items.charges = 1;
  abBaseSys.useHeldItem(pHrB, { world });
  abTunedSys.useHeldItem(pHrT, { world });
  const rkB = abBaseSys.getProjectiles().find((p) => p.type === 'rpg_rocket');
  const rkT = abTunedSys.getProjectiles().find((p) => p.type === 'rpg_rocket');
  assert.ok(rkT.speed > rkB.speed && rkT.turnRate > rkB.turnRate && rkT.blastRadius > rkB.blastRadius && rkT.maxPlayerDamage > rkB.maxPlayerDamage);

  // 3. super_horn (boundary cop at 26m is hit only by tuned 34m shockwave, not default 20m)
  const pShB = mkPlayer('shB'); pShB.items.heldItem = 'super_horn'; pShB.items.charges = 1;
  const pShT = mkPlayer('shT'); pShT.items.heldItem = 'super_horn'; pShT.items.charges = 1;
  const copShB = { id: 'cShB', type: 'cruiser', x: 26, y: 0, z: 0, vx: 0, vz: 0, alive: true, wrecked: false, radius: 2.0 };
  const copShT = { id: 'cShT', type: 'cruiser', x: 26, y: 0, z: 0, vx: 0, vz: 0, alive: true, wrecked: false, radius: 2.0 };
  abBaseSys.useHeldItem(pShB, { world, cops: [copShB] });
  abTunedSys.useHeldItem(pShT, { world, cops: [copShT] });
  assert.equal(copShB.vx, 0, 'Default 20m Super Horn must miss cop at 26m');
  assert.ok(copShT.vx > 0, 'Tuned 34m Super Horn must blast cop at 26m');

  // 4. bomb_toss
  const pBtB = mkPlayer('btB'); pBtB.items.heldItem = 'bomb_toss'; pBtB.items.charges = 1;
  const pBtT = mkPlayer('btT'); pBtT.items.heldItem = 'bomb_toss'; pBtT.items.charges = 1;
  abBaseSys.useHeldItem(pBtB, { world });
  abTunedSys.useHeldItem(pBtT, { world });
  const bmB = abBaseSys.getProjectiles().find((p) => p.type === 'bobomb');
  const bmT = abTunedSys.getProjectiles().find((p) => p.type === 'bobomb');
  assert.ok(bmT.vz > bmB.vz && bmT.blastRadius > bmB.blastRadius && bmT.fuseTimer > bmB.fuseTimer && bmT.maxPlayerDamage > bmB.maxPlayerDamage);

  // 5. tactical_nuke
  const pTnB = mkPlayer('tnB'); pTnB.items.heldItem = 'tactical_nuke'; pTnB.items.charges = 1;
  const pTnT = mkPlayer('tnT'); pTnT.items.heldItem = 'tactical_nuke'; pTnT.items.charges = 1;
  const nukeTgt = { id: 'n_tgt', alive: true, x: 20, y: 0, z: 20, radius: 2.0 };
  abBaseSys.useHeldItem(pTnB, { world, remotePlayers: [nukeTgt] });
  abTunedSys.useHeldItem(pTnT, { world, remotePlayers: [nukeTgt] });
  const nkB = abBaseSys.getProjectiles().find((p) => p.type === 'tactical_nuke');
  const nkT = abTunedSys.getProjectiles().find((p) => p.type === 'tactical_nuke');
  assert.ok(nkT.blastRadius > nkB.blastRadius && nkT.countdown < nkB.countdown && nkT.powerMult > nkB.powerMult && nkT.speedMult > nkB.speedMult);

  // 6. lightning_zap
  const pLzB = mkPlayer('lzB'); pLzB.items.heldItem = 'lightning_zap'; pLzB.items.charges = 1;
  const pLzT = mkPlayer('lzT'); pLzT.items.heldItem = 'lightning_zap'; pLzT.items.charges = 1;
  const copLzB = { id: 'cLzB', type: 'cruiser', x: 95, y: 0, z: 0, alive: true, wrecked: false, radius: 2.0, shrunkTimer: 0 };
  const copLzT = { id: 'cLzT', type: 'cruiser', x: 95, y: 0, z: 0, alive: true, wrecked: false, radius: 2.0, shrunkTimer: 0 };
  abBaseSys.useHeldItem(pLzB, { world, cops: [copLzB] });
  abTunedSys.useHeldItem(pLzT, { world, cops: [copLzT] });
  assert.equal(copLzB.shrunkTimer, 0, 'Default 75m Lightning must miss cop at 95m');
  assert.ok(copLzT.shrunkTimer > 6.5, 'Tuned 120m Lightning must zap cop at 95m with scaled duration');

  // 7, 8, 9. sugar_rush, star_power, mega_giant
  for (const [abId, durKey, spdKey, pwrKey] of [
    ['sugar_rush', 'sugarTimer', 'sugarSpeedFactor', 'sugarPowerMult'],
    ['star_power', 'starTimer', 'starSpeedFactor', 'starPowerMult'],
    ['mega_giant', 'megaTimer', 'megaSpeedFactor', 'megaPowerMult'],
  ]) {
    const pB = mkPlayer('b_' + abId); pB.items.heldItem = abId; pB.items.charges = 1;
    const pT = mkPlayer('t_' + abId); pT.items.heldItem = abId; pT.items.charges = 1;
    abBaseSys.useHeldItem(pB, { world });
    abTunedSys.useHeldItem(pT, { world });
    assert.ok(pT[durKey] > pB[durKey], `${abId} durationMult must increase ${durKey}`);
    assert.ok(pT[spdKey] > pB[spdKey], `${abId} speedMult must increase ${spdKey}`);
    assert.ok(pT[pwrKey] > pB[pwrKey], `${abId} powerMult must increase ${pwrKey}`);
    if (abId === 'mega_giant') {
      assert.ok(pT.scale > pB.scale && pT.radius > pB.radius, 'mega_giant scaleMult must increase scale & radius');
    }
  }

  console.log('3j. Checking R7 destructible buildings (OFF vs ON, level scaling, explosion events, rubble collision bypass, >265 chunk eviction persistence, & round reset)...');
  const dWorldOff = new World(777123, 'city', { destructibleBuildingsEnabled: false });
  const targetBOff = dWorldOff.getVisibleChunks(0, 0).flatMap((c) => c.buildings)[0];
  assert.ok(targetBOff, 'Expected building for destructible test');
  const offDmg = dWorldOff.damageBuilding(targetBOff, 9999);
  assert.equal(offDmg.damaged, false, 'destructibleBuildingsEnabled: false must prevent building damage');
  const bCx = (targetBOff.minX + targetBOff.maxX) * 0.5;
  const bCz = (targetBOff.minZ + targetBOff.maxZ) * 0.5;
  assert.equal(dWorldOff.resolveBuildingCollision({ x: bCx, y: 0, z: bCz, vx: 0, vz: 0, radius: 2.0 }).hit, true);

  // Destruction level scaling (0.5x vs 2.5x = 5x HP loss)
  const dWorldLow = new World(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 0.5 });
  const dWorldHigh = new World(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 2.5 });
  const bLow = dWorldLow.getVisibleChunks(0, 0).flatMap((c) => c.buildings)[0];
  const bHigh = dWorldHigh.getVisibleChunks(0, 0).flatMap((c) => c.buildings)[0];
  const rLow = dWorldLow.damageBuilding(bLow, 20);
  const rHigh = dWorldHigh.damageBuilding(bHigh, 20);
  assert.ok(Math.abs((rHigh.maxHp - rHigh.hp) - 5 * (rLow.maxHp - rLow.hp)) < 1e-6, 'buildingDestructionLevel must scale HP loss proportionally');

  // Explosion emits building_damage, collapses building to passable rubble, persists across >265 chunk evictions, and resets on world.reset
  const dWorld = new World(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 2.0 });
  const dAb = new AbilitySystem({ ...createDefaultSettings(), destructibleBuildingsEnabled: true, buildingDestructionLevel: 2.0 });
  const targetB = dWorld.getVisibleChunks(0, 0).flatMap((c) => c.buildings)[0];
  const tbX = (targetB.minX + targetB.maxX) * 0.5;
  const tbZ = (targetB.minZ + targetB.maxZ) * 0.5;
  const bEvents = [];
  dAb.detonateExplosion(tbX, 1, tbZ, 25, 'tester', 'Tester', null, {
    world: dWorld,
    cops: [],
    traffic: [],
    onEvent: (ev) => bEvents.push(ev),
  }, { powerMult: 10, buildingPower: 2000, cause: 'tactical_nuke' });
  const dmgEvt = bEvents.find((e) => e.type === 'building_damage' && e.buildingId === targetB.id);
  assert.ok(dmgEvt && dmgEvt.destroyed === true, 'Explosion must emit building_damage with destroyed: true');
  assert.equal(dWorld.getBuildingState(targetB).destroyed, true);
  assert.equal(dWorld.resolveBuildingCollision({ x: tbX, y: 0, z: tbZ, vx: 0, vz: 0, radius: 2.0 }).hit, false, 'Destroyed rubble must bypass collision');

  // Evict targetB's chunk by visiting >265 distant chunks
  for (let gx = -38; gx <= 38; gx += 6) {
    for (let gz = -38; gz <= 38; gz += 6) {
      if (Math.abs(gx) <= 3 && Math.abs(gz) <= 3) continue;
      dWorld.update(1 / 60, gx * 60, gz * 60);
    }
  }
  assert.equal(dWorld.chunks.has(targetB.chunkKey), false, 'Original chunk must be evicted after visiting >265 distant chunks');
  dWorld.update(1 / 60, tbX, tbZ);
  assert.equal(dWorld.getBuildingState(targetB).destroyed, true, 'Destroyed state must persist across chunk eviction');
  assert.equal(dWorld.resolveBuildingCollision({ x: tbX, y: 0, z: tbZ, vx: 0, vz: 0, radius: 2.0 }).hit, false);

  const epochBeforeReset = dWorld.resetEpoch;
  dWorld.reset(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 2.0 });
  assert.equal(dWorld.resetEpoch, epochBeforeReset + 1);
  assert.equal(dWorld.getBuildingState(targetB).destroyed, false);
  assert.equal(dWorld.resolveBuildingCollision({ x: tbX, y: 0, z: tbZ, vx: 0, vz: 0, radius: 2.0 }).hit, true, 'Round reset must restore solid collision');

  console.log('4. Checking QR code generator...');
  const qr = generateQrMatrix('http://192.168.1.35:4567/?room=KART');
  assert.ok(qr.size >= 25);
  const svg = renderQrCodeSvg('http://192.168.1.35:4567/?room=KART');
  assert.ok(svg.startsWith('<svg') && svg.includes('<path'));

  console.log('4b. Checking SoundManager lobby sound overlay, compact WAV export, & payload validation...');
  assert.equal(createDefaultSettings().lobbyRules.shareHostSounds, true, 'shareHostSounds must default to true');
  const sm = new SoundManager(0.85);
  const sampleWavBytes = createSampleWavBytes(4500, 11025);
  const sampleHornWav = `data:audio/wav;base64,${sampleWavBytes.toString('base64')}`;
  sm.customRecords.set('horn', {
    slot: 'horn',
    blob: new Blob([sampleWavBytes], { type: 'audio/wav' }),
    buffer: null,
    duration: 0.41,
    label: 'Tanner Airhorn',
    updatedAt: Date.now(),
  });
  const exportedHorn = await sm.exportSlotForNetwork('horn');
  assert.ok(exportedHorn && exportedHorn.dataUrl.startsWith('data:audio/wav;base64,'));
  assert.equal(exportedHorn.slot, 'horn');
  assert.ok(exportedHorn.dataUrl.length <= 190000, 'Exported lobby sound must stay under 190k chars');
  const exportedAll = await sm.exportAllCustomSoundsForNetwork();
  assert.equal(exportedAll.length, 1);
  assert.equal(await sm.setLobbySound('horn', exportedHorn.dataUrl, 'Host Airhorn'), true);
  assert.equal(sm.getLobbySoundCount(), 1);
  assert.equal(await sm.setLobbySound('horn', 'data:text/html;base64,PHNjcmlwdD4=', 'Bad'), false);
  assert.equal(sm.getLobbySoundCount(), 1, 'Invalid lobby sound must not corrupt valid slot');
  sm.setLobbyOverride(true, 'Tanner');
  assert.equal(sm.lobbyOverrideEnabled, true);
  assert.equal(sm.lobbyHostName, 'Tanner');
  sm.clearLobbySounds();
  assert.equal(sm.getLobbySoundCount(), 0);
  assert.equal(sm.lobbyOverrideEnabled, false);
  assert.equal(sm.hasCustomSound('horn'), true, 'Clearing lobby sounds must preserve personal saved sounds');

  // Verify custom 'nuke' sound slot (5.0s export, lobby overlay, & cloud relay sound/settings/nuked sync)
  assert.ok(SOUND_SLOTS.includes('nuke'), 'SOUND_SLOTS must include nuke');
  sm.customRecords.set('nuke', {
    slot: 'nuke',
    blob: new Blob([sampleWavBytes], { type: 'audio/wav' }),
    buffer: null,
    duration: 0.41,
    label: 'Tanner Nuke Siren',
    updatedAt: Date.now(),
  });
  const exportedNuke = await sm.exportSlotForNetwork('nuke');
  assert.ok(exportedNuke && exportedNuke.slot === 'nuke' && exportedNuke.dataUrl.startsWith('data:audio/wav;base64,'));
  assert.equal(await sm.setLobbySound('nuke', exportedNuke.dataUrl, 'Host Nuke Siren'), true);
  sm.clearLobbySounds();

  const cloudHost = new MultiplayerClient({ forceCloud: true });
  cloudHost.isHost = true;
  cloudHost.roomCode = 'NUKE';
  cloudHost.mqtt = { connected: false, publish: () => {} };
  cloudHost._cloudHostRoom = {
    code: 'NUKE',
    hostId: cloudHost.playerId,
    state: 'lobby',
    settings: {},
    members: new Map([[cloudHost.playerId, { id: cloudHost.playerId, profile: { name: 'Tanner' } }]]),
    hostSounds: new Map(),
    match: null,
  };
  let cloudNukeSoundEvt = null;
  cloudHost.on('sound_sync', (m) => {
    if (m.slot === 'nuke') cloudNukeSoundEvt = m;
  });
  await cloudHost._sendCloudCommand({
    type: 'update_room_settings',
    settings: { nukeKillDoubleOdds: false, instantCopMissileReload: true, itemWeights: { tactical_nuke: 1000 } },
  });
  assert.equal(cloudHost._cloudHostRoom.settings.nukeKillDoubleOdds, false, 'Cloud relay must sync nukeKillDoubleOdds');
  assert.equal(cloudHost._cloudHostRoom.settings.instantCopMissileReload, true, 'Cloud relay must sync instantCopMissileReload');
  assert.equal(cloudHost._cloudHostRoom.settings.itemWeights?.tactical_nuke, 1000, 'Cloud relay must sync itemWeights.tactical_nuke');
  await cloudHost._sendCloudCommand({
    type: 'sound_sync',
    slot: 'nuke',
    dataUrl: exportedNuke.dataUrl,
    label: 'Cloud Nuke Voice',
  });
  assert.equal(cloudHost._cloudHostRoom.hostSounds.get('nuke')?.label, 'Cloud Nuke Voice', 'Cloud host must cache nuke sound slot');
  assert.equal(cloudNukeSoundEvt?.slot, 'nuke', 'Cloud client must accept and emit sound_sync for nuke slot');

  console.log('4c. Checking VoiceAndStereoManager, computeProximityAudio, resolvePeerAudioPermissions, validateAudioPcmPeak, & MEDIA_FILE_ACCEPT...');
  assert.ok(typeof MEDIA_FILE_ACCEPT === 'string' && MEDIA_FILE_ACCEPT.includes('audio/*') && MEDIA_FILE_ACCEPT.includes('video/*'));
  for (const ext of ['.mov', '.mp4', '.m4v', '.webm']) {
    assert.ok(MEDIA_FILE_ACCEPT.includes(ext), `MEDIA_FILE_ACCEPT must include ${ext}`);
  }
  assert.equal(validateAudioPcmPeak(new Float32Array(64)), false, 'Silent PCM buffer must fail peak check');
  assert.equal(validateAudioPcmPeak([]), false, 'Empty PCM buffer must fail peak check');
  assert.equal(validateAudioPcmPeak(new Float32Array([0, 0.05, -0.02])), true, 'Audible PCM buffer must pass peak check');

  assert.ok(Array.isArray(DEFAULT_ICE_SERVERS) && DEFAULT_ICE_SERVERS.length >= 1, 'DEFAULT_ICE_SERVERS must include public STUN');
  assert.equal(shouldInitiateWebRtcOffer('a_peer', 'b_peer'), true);
  assert.equal(shouldInitiateWebRtcOffer('b_peer', 'a_peer'), false);

  const proxClose = computeProximityAudio({ listenerPos: { x: 0, y: 0, z: 0 }, sourcePos: { x: 3, y: 0, z: 0 }, camRightX: 1, camRightZ: 0, maxDistanceMeters: 60 });
  assert.equal(proxClose.gain, 1, 'Inside 5m proximity must have full gain 1.0');
  assert.ok(Math.abs(proxClose.pan - 1) < 1e-6, 'Source directly on camRight must pan +1');
  const proxLeft = computeProximityAudio({ listenerPos: { x: 0, y: 0, z: 0 }, sourcePos: { x: -25, y: 0, z: 0 }, camRightX: 1, camRightZ: 0, maxDistanceMeters: 60 });
  assert.ok(proxLeft.gain > 0 && proxLeft.gain < 1, 'Mid-distance proximity must smoothly attenuate');
  assert.ok(Math.abs(proxLeft.pan - (-1)) < 1e-6, 'Source directly left of camRight must pan -1');
  const proxFar = computeProximityAudio({ listenerPos: { x: 0, y: 0, z: 0 }, sourcePos: { x: 60, y: 0, z: 0 }, maxDistanceMeters: 60 });
  assert.equal(proxFar.gain, 0, 'At maxDistanceMeters proximity gain must drop to 0');
  const proxMax200 = computeProximityAudio({ listenerPos: { x: 0, y: 0, z: 0 }, sourcePos: { x: 150, y: 0, z: 0 }, maxDistanceMeters: 200 });
  assert.ok(proxMax200.gain > 0 && proxMax200.gain < 1, '200m proximity must still be audible at 150m');

  const permMuted = resolvePeerAudioPermissions({ voiceMode: 'party', allowCarStereo: true, peerMuted: true });
  assert.deepEqual(permMuted, { hearVoice: false, hearCarStereo: false, voiceScale: 0, stereoScale: 0 }, 'Per-player mute must mute both voice and car stereo');
  const permVoiceOff = resolvePeerAudioPermissions({ voiceMode: 'off', allowCarStereo: true, localAlive: true, remoteAlive: true });
  assert.equal(permVoiceOff.hearVoice, false, 'voiceMode off must disable voice');
  assert.equal(permVoiceOff.hearCarStereo, true, 'Car Stereo must remain enabled when voiceMode is off');
  const permTeamSame = resolvePeerAudioPermissions({ voiceMode: 'teams', localPlayerRole: 'cop', remotePlayerRole: 'cop' });
  const permTeamDiff = resolvePeerAudioPermissions({ voiceMode: 'teams', localPlayerRole: 'cop', remotePlayerRole: 'runner' });
  assert.equal(permTeamSame.hearVoice, true);
  assert.equal(permTeamDiff.hearVoice, false);
  const permSpecClosed = resolvePeerAudioPermissions({ voiceMode: 'party', allowOpenSpectatorVoice: false, localAlive: true, remoteAlive: false });
  const permSpecToSpec = resolvePeerAudioPermissions({ voiceMode: 'party', allowOpenSpectatorVoice: false, localAlive: false, remoteAlive: false });
  const permSpecOpen = resolvePeerAudioPermissions({ voiceMode: 'party', allowOpenSpectatorVoice: true, localAlive: true, remoteAlive: false });
  assert.equal(permSpecClosed.hearVoice, false, 'Spectator voice must be hidden from alive players when allowOpenSpectatorVoice is false');
  assert.equal(permSpecToSpec.hearVoice, true, 'Spectators must hear other spectators');
  assert.equal(permSpecOpen.hearVoice, true, 'allowOpenSpectatorVoice must allow spectators to talk to alive players');

  const voiceMgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: cloudHost, autoBindMultiplayer: false });
  const snap0 = voiceMgr.getUiSnapshot();
  assert.equal(snap0.joined, false);
  assert.equal(snap0.micMode, 'open');
  voiceMgr.setMicMode('ptt');
  assert.equal(voiceMgr.getUiSnapshot().effectiveMicTx, false, 'PTT idle must gate mic TX');
  voiceMgr.setPttActive(true);
  assert.equal(voiceMgr.getUiSnapshot().effectiveMicTx, false, 'Not joined must keep effectiveMicTx false');
  voiceMgr.setPeerMuted('peer_mute_test', true);
  assert.equal(voiceMgr.isPeerMuted('peer_mute_test'), true);
  assert.ok(voiceMgr.getUiSnapshot().mutedPeerIds.includes('peer_mute_test'));
  voiceMgr.destroy();

  console.log('5. Checking HTTP static server, path traversal guard (negative check), & 2-phone Party WebSocket match...');
  const srv = await startServer(0, '127.0.0.1');
  try {
    const port = srv.port;
    const homeRes = await httpGet(`http://127.0.0.1:${port}/`);
    assert.equal(homeRes.status, 200);
    assert.ok(homeRes.body.includes('SMASHY KART'));
    assert.equal(homeRes.body.includes('id="hud-item-slot"'), false, 'Front-middle mystery box must be gone');
    assert.ok(homeRes.body.includes('id="settings-modal"'), 'Personal Settings modal must exist');
    assert.ok(homeRes.body.includes('id="btn-use-item"'), 'Side clickable item box must exist');
    assert.ok(homeRes.body.includes('id="btn-brake"'), 'Visible Brake button must exist');
    assert.ok(homeRes.body.includes('id="hud-layout-editor"'), 'Customizable Claw HUD layout editor must exist');
    assert.ok(homeRes.body.includes('id="keybinds-list"'), 'Keyboard keybind remapper must exist');
    assert.ok(homeRes.body.includes('id="nuke-flash"'), 'Nuke flash overlay must exist');
    assert.ok(homeRes.body.includes('id="nuke-target-hint"'), 'Nuke target hint must exist');
    assert.ok(homeRes.body.includes('id="nuke-countdown-banner"'), 'Nuke countdown banner must exist');
    assert.ok(homeRes.body.includes('data-rpreset="nuke1000"'), '1000% Nuke Chaos preset chip must exist');
    assert.ok(homeRes.body.includes('id="chk-instant-cop-reload"'), 'World Settings instant missile reload toggle must exist');
    assert.ok(homeRes.body.includes('id="perm-instant-cop-reload"'), 'Lobby Host Manager instant missile reload toggle must exist');
    assert.ok(homeRes.body.includes('id="fleet-missile-hint-pill"'), 'Garage Police Fleet missile hint pill must exist');
    assert.ok(homeRes.body.includes('icon-180.png'), 'iOS apple-touch-icon PNG must be linked');

    const iconRes = await httpGet(`http://127.0.0.1:${port}/icon-180.png`);
    assert.equal(iconRes.status, 200, 'icon-180.png must serve 200 OK');
    const swRes = await httpGet(`http://127.0.0.1:${port}/sw.js`);
    assert.equal(swRes.status, 200, 'sw.js must serve 200 OK');
    assert.ok(swRes.body.includes("CACHE_NAME = 'smashy-kart-shell-v10'"), 'sw.js CACHE_NAME must be bumped to smashy-kart-shell-v10');
    assert.equal(swRes.body.includes('smashy-kart-shell-v6'), false, 'sw.js must not reference stale v6 cache');
    assert.equal(swRes.body.includes('smashy-kart-shell-v5'), false, 'sw.js must not reference stale v5 cache');
    assert.ok(swRes.body.includes('./js/voice.js'), 'sw.js PRECACHE_ASSETS must include ./js/voice.js');

    const mainJsRes = await httpGet(`http://127.0.0.1:${port}/js/main.js`);
    assert.equal(mainJsRes.status, 200);

    // Negative check: path traversal outside public/ must be rejected
    const badRes = await httpGet(`http://127.0.0.1:${port}/../server.mjs`);
    assert.ok(badRes.status === 403 || badRes.status === 404, `Expected 403/404, got ${badRes.status}`);

    // Negative check: malformed WebSocket Host header must return 400 without crashing server
    await new Promise((res, rej) => {
      const s = net.createConnection({ host: '127.0.0.1', port }, () => {
        s.write('GET /ws HTTP/1.1\r\nHost: :::bad host:::\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
      });
      s.on('data', (d) => {
        assert.ok(d.toString('utf8').includes('400'));
        s.destroy();
        res();
      });
      s.on('error', rej);
    });

    const netRes = await httpGet(`http://127.0.0.1:${port}/api/network-info`);
    assert.equal(netRes.status, 200);
    const netJson = JSON.parse(netRes.body);
    assert.equal(netJson.port, port);

    // Two phones connect, sync custom photo dataUrl, start match, bump each other, and crown last survivor
    const p1 = await connectTestWs(port);
    const p2 = await connectTestWs(port);
    await p1.waitFor((m) => m.type === 'welcome');
    await p2.waitFor((m) => m.type === 'welcome');

    const fakeAvatar = 'data:image/png;base64,' + 'A'.repeat(18000); // >126 bytes exercises 16-bit WS frame
    p1.send({
      type: 'create_room',
      profile: { name: 'Tanner', characterMode: 'photo_car', vehicleId: 'muscle', avatarDataUrl: fakeAvatar, ready: true },
      settings: { biome: 'city' },
    });
    const created = await p1.waitFor((m) => m.type === 'room_joined');
    assert.equal(created.code.length, 4);
    assert.equal(created.room.settings.instantCopMissileReload, false, 'LAN room settings must default instantCopMissileReload to false');

    p2.send({
      type: 'join_room',
      code: created.code,
      profile: { name: 'Friend', characterMode: 'runner', vehicleId: 'kart', avatarDataUrl: fakeAvatar, ready: true },
    });
    const p2Joined = await p2.waitFor((m) => m.type === 'room_joined');
    const syncedRoom = await p1.waitFor((m) => m.type === 'room_state' && m.players?.length === 2);
    assert.equal(syncedRoom.players[1].avatarDataUrl.length, fakeAvatar.length);

    // Verify 16 players can join one room + Lobby Manager universal lock overrides guest car/mode!
    const extraClients = [];
    for (let k = 3; k <= 16; k++) {
      const ck = await connectTestWs(port);
      await ck.waitFor((m) => m.type === 'welcome');
      ck.send({
        type: 'join_room',
        code: created.code,
        profile: { name: `P${k}`, characterMode: 'runner', vehicleId: 'f1', ready: true },
      });
      await ck.waitFor((m) => m.type === 'room_joined');
      extraClients.push(ck);
    }
    const full16 = await p1.waitFor((m) => m.type === 'room_state' && m.players?.length === 16);
    assert.equal(full16.players.length, 16, 'Room must hold 16 players');

    // Host locks Same Car ('monster') + Same Mode ('car_driver') + Equal 125% Speed + 500% Drop Rates + Instant Cop Missile Reload!
    p1.send({
      type: 'update_room_settings',
      settings: {
        itemBoxDensity: 5.0,
        sugarBoxRate: 4.5,
        nukeKillDoubleOdds: false,
        instantCopMissileReload: true,
        itemWeights: {
          tactical_nuke: 1000,
          homing_rocket: 1000,
          lightning_zap: 0.1,
        },
        lobbyRules: {
          lockStats: true,
          allowCarChoice: false,
          allowModeChoice: false,
          universalVehicleId: 'monster',
          universalCharacterMode: 'car_driver',
          universalSpeedMult: 1.25,
        },
      },
    });
    const lockedRoom = await p2.waitFor(
      (m) => m.type === 'room_state' && m.settings?.lobbyRules?.allowCarChoice === false
    );
    assert.ok(lockedRoom.players.every((pl) => pl.vehicleId === 'monster' && pl.characterMode === 'car_driver'));
    assert.equal(lockedRoom.settings.itemBoxDensity, 5.0, 'Room must sync itemBoxDensity: 5.0 to guests');
    assert.equal(lockedRoom.settings.sugarBoxRate, 4.5, 'Room must sync sugarBoxRate: 4.5 to guests');
    assert.equal(lockedRoom.settings.nukeKillDoubleOdds, false, 'Room must sync nukeKillDoubleOdds: false to all 16 players');
    assert.equal(lockedRoom.settings.instantCopMissileReload, true, 'Room must sync instantCopMissileReload: true to all 16 players');
    assert.equal(lockedRoom.settings.itemWeights?.tactical_nuke, 1000, 'Room must sync tactical_nuke: 1000');
    assert.equal(lockedRoom.settings.itemWeights?.homing_rocket, 1000, 'Room must sync homing_rocket: 1000');
    assert.equal(lockedRoom.settings.itemWeights?.lightning_zap, 0.1, 'Room must sync lightning_zap: 0.1');
    assert.equal(lockedRoom.settings.itemWeights?.sugar_rush, 100, 'Unspecified room weights must default to 100');

    // Verify 16-player room sync of aiCopsEnabled: false, playerRole: 'cop' ('cop_heli'), & allowPlayerCops lock!
    p2.send({ type: 'update_profile', profile: { playerRole: 'cop', copVehicleId: 'cop_heli' } });
    const copProfileRoom = await p1.waitFor(
      (m) => m.type === 'room_state' && m.players?.find((pl) => pl.name === 'Friend')?.playerRole === 'cop'
    );
    const p2InRoom = copProfileRoom.players.find((pl) => pl.name === 'Friend');
    assert.equal(p2InRoom.playerRole, 'cop');
    assert.equal(p2InRoom.copVehicleId, 'cop_heli');

    // Host toggles aiCopsEnabled: false & allowPlayerCops: false -> forces guest p2 back to 'runner'!
    p1.send({
      type: 'update_room_settings',
      settings: {
        aiCopsEnabled: false,
        lobbyRules: {
          ...lockedRoom.settings.lobbyRules,
          allowPlayerCops: false,
        },
      },
    });
    const noCopRoom = await p2.waitFor(
      (m) => m.type === 'room_state' && m.settings?.aiCopsEnabled === false && m.settings?.lobbyRules?.allowPlayerCops === false
    );
    assert.equal(noCopRoom.settings.aiCopsEnabled, false, 'Room must sync aiCopsEnabled: false across all 16 players');
    assert.equal(
      noCopRoom.players.find((pl) => pl.name === 'Friend')?.playerRole,
      'runner',
      'allowPlayerCops: false must force guests to runner'
    );

    // Re-enable allowPlayerCops: true and reset p2 to 'runner' for classic 2p match flow below
    p2.send({ type: 'update_profile', profile: { playerRole: 'runner' } });
    p1.send({
      type: 'update_room_settings',
      settings: {
        aiCopsEnabled: true,
        instantCopMissileReload: false,
        lobbyRules: {
          ...lockedRoom.settings.lobbyRules,
          allowPlayerCops: true,
        },
      },
    });
    const resetRoom = await p2.waitFor(
      (m) =>
        m.type === 'room_state' &&
        m.settings?.lobbyRules?.allowPlayerCops === true &&
        m.settings?.instantCopMissileReload === false
    );
    assert.equal(resetRoom.settings.instantCopMissileReload, false, 'Room must sync instantCopMissileReload: false back to guests');

    // Verify LAN WS host sanitization & sync for vehicleTuning, civilianOnlyAi, abilityTuning, destructibleBuildingsEnabled, buildingDestructionLevel, prototype stripping, unknown vehicle rejection, NOT_HOST, & building_damage relay
    const dirtyPatch = JSON.parse(JSON.stringify({
      civilianOnlyAi: true,
      destructibleBuildingsEnabled: true,
      buildingDestructionLevel: 99,
      vehicleTuning: {
        racers: {
          team: { hpMult: 99, speedMult: 1.35 },
          perVehicle: { kart: { hpMult: 2.1 }, ufo: { hpMult: 2.9 } },
        },
        cops: {
          team: { hpMult: 1.5, missileReloadSec: 0.5 },
          perVehicle: { cop_tank: { missileSpeedMult: 1.6 } },
        },
      },
      abilityTuning: {
        cop_missile: { speedMult: 1.4, unlimitedActive: true },
        tactical_nuke: { radiusMult: 99, powerMult: 1.5, countdownMult: 0.5 },
      },
    }));
    Object.defineProperty(dirtyPatch, '__proto__', { value: { polluted: true }, enumerable: true, configurable: true });

    p1.send({ type: 'update_room_settings', settings: dirtyPatch });
    const r7Updated = await p2.waitFor(
      (m) => m.type === 'room_settings_updated' && m.settings?.civilianOnlyAi === true && m.settings?.destructibleBuildingsEnabled === true
    );
    const r7State = await p2.waitFor(
      (m) => m.type === 'room_state' && m.settings?.civilianOnlyAi === true && m.settings?.destructibleBuildingsEnabled === true
    );
    assert.equal(r7Updated.settings.buildingDestructionLevel, 3.0, 'LAN server must clamp buildingDestructionLevel to 3.0');
    assert.equal(r7Updated.settings.vehicleTuning.racers.team.hpMult, 3.0, 'LAN server must clamp racers.team.hpMult to 3.0');
    assert.equal(r7Updated.settings.vehicleTuning.racers.perVehicle.kart?.hpMult, 2.1);
    assert.equal(Object.hasOwn(r7Updated.settings.vehicleTuning.racers.perVehicle, 'ufo'), false, 'LAN server must reject unknown vehicle ufo');
    assert.equal(r7Updated.settings.vehicleTuning.cops.perVehicle.cop_tank?.missileSpeedMult, 1.6);
    assert.equal(r7Updated.settings.abilityTuning.tactical_nuke.radiusMult, 2.5, 'LAN server must clamp abilityTuning radiusMult to 2.5');
    assert.equal(r7Updated.settings.abilityTuning.cop_missile.unlimitedActive, true);
    assert.equal(({}).polluted, undefined, 'LAN sanitizer must strip __proto__');
    assert.equal(r7State.settings.buildingDestructionLevel, 3.0);

    // Guest applies host settings via applyHostSettingsToClient
    const guestApplied = applyHostSettingsToClient(createDefaultSettings(), r7Updated.settings, { isHost: false });
    assert.equal(guestApplied.civilianOnlyAi, true);
    assert.equal(guestApplied.destructibleBuildingsEnabled, true);
    assert.equal(guestApplied.buildingDestructionLevel, 3.0);
    assert.equal(guestApplied.vehicleTuning.racers.perVehicle.kart.hpMult, 2.1);
    assert.equal(guestApplied.abilityTuning.tactical_nuke.radiusMult, 2.5);

    // Non-host guest update_room_settings MUST be rejected with NOT_HOST
    p2.send({ type: 'update_room_settings', settings: { civilianOnlyAi: false } });
    const notHostErr = await p2.waitFor((m) => m.type === 'error' && m.code === 'NOT_HOST');
    assert.equal(notHostErr.code, 'NOT_HOST', 'Non-host update_room_settings must return NOT_HOST');

    // building_damage relay p1 -> p2
    p1.send({ type: 'building_damage', buildingId: '0,0:b0', chunkKey: '0,0', damage: 80, damageFrac: 0.75, destroyed: true, x: 10, y: 0, z: 12 });
    const bdRecv = await p2.waitFor((m) => m.type === 'building_damage' && m.buildingId === '0,0:b0');
    assert.equal(bdRecv.destroyed, true);
    assert.equal(bdRecv.damageFrac, 0.75);

    for (const ck of extraClients) ck.close();
    await p1.waitFor((m) => m.type === 'room_state' && m.players?.length === 2);

    // Verify Lobby Owner sound_sync broadcast (including 'nuke' slot!), late-join replay, guest forgery rejection, & horn_event relay!
    p1.send({ type: 'sound_sync', slot: 'horn', dataUrl: sampleHornWav, label: 'Tanner Airhorn' });
    const guestSound = await p2.waitFor((m) => m.type === 'sound_sync' && m.slot === 'horn');
    assert.equal(guestSound.dataUrl, sampleHornWav, 'Guest must receive exact Host sound_sync WAV payload');
    assert.equal(guestSound.label, 'Tanner Airhorn');
    assert.equal(guestSound.hostName, 'Tanner');

    p1.send({ type: 'sound_sync', slot: 'nuke', dataUrl: sampleHornWav, label: 'Tanner Nuke Siren' });
    const guestNukeSound = await p2.waitFor((m) => m.type === 'sound_sync' && m.slot === 'nuke');
    assert.equal(guestNukeSound.dataUrl, sampleHornWav, 'Guest must receive exact Host nuke sound_sync WAV payload');
    assert.equal(guestNukeSound.label, 'Tanner Nuke Siren');

    // Late-joining Guest #3 must automatically receive cached Host sound_sync (horn + nuke) on join_room!
    const p3 = await connectTestWs(port);
    await p3.waitFor((m) => m.type === 'welcome');
    p3.send({
      type: 'join_room',
      code: created.code,
      profile: { name: 'LateJoiner', characterMode: 'car_driver', vehicleId: 'sedan', ready: true },
    });
    await p3.waitFor((m) => m.type === 'room_joined');
    const lateSound = await p3.waitFor((m) => m.type === 'sound_sync' && m.slot === 'horn');
    assert.equal(lateSound.dataUrl, sampleHornWav, 'Late-joining guest must receive cached Host sound_sync');
    assert.equal(lateSound.hostName, 'Tanner');
    const lateNukeSound = await p3.waitFor((m) => m.type === 'sound_sync' && m.slot === 'nuke');
    assert.equal(lateNukeSound.dataUrl, sampleHornWav, 'Late-joining guest must receive cached Host nuke sound_sync');

    // Negative security check: Guest forging sound_sync or sound_sync_clear MUST be rejected!
    p2.send({ type: 'sound_sync', slot: 'boost', dataUrl: sampleHornWav, label: 'Forged Boost' });
    const forgeErr = await p2.waitFor((m) => m.type === 'error' && m.code === 'NOT_HOST');
    assert.equal(forgeErr.code, 'NOT_HOST', 'Non-host sound_sync must be rejected with NOT_HOST');
    p2.send({ type: 'sound_sync_clear' });
    const forgeClearErr = await p2.waitFor((m) => m.type === 'error' && m.code === 'NOT_HOST');
    assert.equal(forgeClearErr.code, 'NOT_HOST', 'Non-host sound_sync_clear must be rejected with NOT_HOST');

    // Live horn_event relays from any room member to all other members
    p1.send({ type: 'horn_event', x: 12.5, z: -34.25 });
    const hornP2 = await p2.waitFor((m) => m.type === 'horn_event');
    const hornP3 = await p3.waitFor((m) => m.type === 'horn_event');
    assert.equal(hornP2.playerName, 'Tanner');
    assert.equal(hornP2.x, 12.5);
    assert.equal(hornP2.z, -34.25);
    assert.equal(hornP3.playerName, 'Tanner');

    // Host clearing lobby sounds notifies guests cleanly
    p1.send({ type: 'sound_sync_clear' });
    await p2.waitFor((m) => m.type === 'sound_sync_clear');

    p3.close();
    await p1.waitFor((m) => m.type === 'room_state' && m.players?.length === 2);

    p1.send({ type: 'start_match', seed: 888999 });
    const cd1 = await p1.waitFor((m) => m.type === 'match_countdown');
    const cd2 = await p2.waitFor((m) => m.type === 'match_countdown');
    assert.equal(cd1.seed, 888999);
    assert.equal(cd2.seed, 888999);
    assert.equal(cd2.settings.civilianOnlyAi, true, 'match_countdown.settings must carry civilianOnlyAi');
    assert.equal(cd2.settings.destructibleBuildingsEnabled, true, 'match_countdown.settings must carry destructibleBuildingsEnabled');
    assert.equal(cd2.settings.buildingDestructionLevel, 3.0);
    assert.equal(cd2.settings.vehicleTuning.racers.perVehicle.kart?.hpMult, 2.1);
    assert.equal(cd2.settings.abilityTuning.tactical_nuke.radiusMult, 2.5);

    p1.send({ type: 'pvp_bump', targetId: p2Joined.playerId, fromName: 'Tanner', vx: 25, vy: 5, vz: 10 });
    const bumpRecv = await p2.waitFor((m) => m.type === 'pvp_bump');
    assert.equal(bumpRecv.vx, 25);

    p2.send({ type: 'player_eliminated', reason: 'nuked', killerName: 'Tanner', killerId: created.playerId, survivalTime: 41.2, score: 1200, copsWrecked: 4 });
    const elimRecv = await p1.waitFor((m) => m.type === 'player_eliminated');
    assert.equal(elimRecv.reason, 'nuked', 'LAN server must preserve nuked elimination reason');
    assert.equal(elimRecv.killerId, created.playerId, 'LAN server must relay killerId for 2x Nuke odds');
    assert.ok(elimRecv.announcement.includes('☢️') && elimRecv.announcement.includes('NUKED'), 'LAN server must format Nuke announcement');
    const results = await p1.waitFor((m) => m.type === 'match_results');
    assert.equal(results.winnerName, 'Tanner');
    assert.equal(results.standings[0].name, 'Tanner');

    // Verify Asymmetric Cops vs. Runners match end: Police Officer eliminating Runner crowns Police Team ('winnerTeam: cop')!
    p1.send({ type: 'return_to_lobby' });
    await p2.waitFor((m) => m.type === 'return_to_lobby');
    p1.send({ type: 'update_profile', profile: { playerRole: 'cop', copVehicleId: 'cop_tank' } });
    p2.send({ type: 'update_profile', profile: { playerRole: 'runner', vehicleId: 'kart' } });
    await p2.waitFor(
      (m) =>
        m.type === 'room_state' &&
        m.players?.some((pl) => pl.name === 'Tanner' && pl.playerRole === 'cop' && pl.copVehicleId === 'cop_tank')
    );
    p1.send({ type: 'start_match', seed: 777555 });
    await p1.waitFor((m) => m.type === 'match_countdown');
    await p2.waitFor((m) => m.type === 'match_countdown');
    p2.send({ type: 'player_eliminated', reason: 'wrecked', killerName: 'Tanner', survivalTime: 18.4, score: 620, copsWrecked: 1 });
    const copWinResults = await p1.waitFor((m) => m.type === 'match_results' && m.winnerTeam === 'cop');
    assert.equal(copWinResults.winnerTeam, 'cop', 'Eliminating all runners must crown winnerTeam: cop');
    assert.equal(copWinResults.winnerName, 'Tanner');

    // 5b. LAN WS Voice Settings Sync, Targeted rtc_signal, voice_state & Eliminated Spectator Bypass
    p1.send({ type: 'return_to_lobby' });
    await Promise.all([
      p1.waitFor((m) => m.type === 'return_to_lobby'),
      p2.waitFor((m) => m.type === 'return_to_lobby'),
    ]);
    p1.send({ type: 'update_profile', profile: { playerRole: 'runner', vehicleId: 'sedan' } });
    p2.send({ type: 'update_profile', profile: { playerRole: 'runner', vehicleId: 'kart' } });
    await p1.waitFor((m) => m.type === 'room_state' && m.players?.length === 2 && m.players.every((pl) => pl.playerRole === 'runner'));

    const p3Voice = await connectTestWs(port);
    const p3Welcome = await p3Voice.waitFor((m) => m.type === 'welcome');
    p3Voice.send({
      type: 'join_room',
      code: created.code,
      profile: { name: 'SpectatorTest', characterMode: 'car_driver', vehicleId: 'sedan', ready: true },
    });
    await p3Voice.waitFor((m) => m.type === 'room_joined');
    await p1.waitFor((m) => m.type === 'room_state' && m.players?.length === 3);

    const pOther = await connectTestWs(port);
    await pOther.waitFor((m) => m.type === 'welcome');
    pOther.send({
      type: 'create_room',
      profile: { name: 'Outsider', characterMode: 'car_driver', vehicleId: 'sedan', ready: true },
      settings: { biome: 'city' },
    });
    const otherCreated = await pOther.waitFor((m) => m.type === 'room_joined');

    // Host voice settings sync & clamping
    p1.send({
      type: 'update_room_settings',
      settings: {
        voiceMode: 'proximity',
        voiceProximityMeters: 120,
        allowOpenSpectatorVoice: true,
        allowCarStereo: false,
      },
    });
    const voiceSyncP2 = await p2.waitFor((m) => m.type === 'room_settings_updated' && m.settings?.voiceMode === 'proximity');
    const voiceSyncP3 = await p3Voice.waitFor((m) => m.type === 'room_settings_updated' && m.settings?.voiceMode === 'proximity');
    assert.equal(voiceSyncP2.settings.voiceProximityMeters, 120);
    assert.equal(voiceSyncP2.settings.allowOpenSpectatorVoice, true);
    assert.equal(voiceSyncP2.settings.allowCarStereo, false);
    assert.equal(voiceSyncP3.settings.voiceProximityMeters, 120);

    p1.send({
      type: 'update_room_settings',
      settings: { voiceMode: 'invalid_voice_mode', voiceProximityMeters: 999 },
    });
    const voiceClampHigh = await p2.waitFor((m) => m.type === 'room_settings_updated' && m.settings?.voiceProximityMeters === 200);
    assert.equal(voiceClampHigh.settings.voiceMode, 'proximity', 'Invalid voiceMode must be rejected and preserve previous valid mode');
    assert.equal(sanitizeRoomSettingsPayload({}, { voiceMode: 'invalid_voice_mode' }).voiceMode, 'off', 'Invalid voiceMode with no prior mode must default to off');

    p1.send({
      type: 'update_room_settings',
      settings: { voiceMode: 'teams', voiceProximityMeters: 5, allowOpenSpectatorVoice: false, allowCarStereo: true },
    });
    const voiceClampLow = await p2.waitFor((m) => m.type === 'room_settings_updated' && m.settings?.voiceMode === 'teams');
    assert.equal(voiceClampLow.settings.voiceProximityMeters, 20, 'voiceProximityMeters must clamp to min 20');
    assert.equal(voiceClampLow.settings.allowOpenSpectatorVoice, false);
    assert.equal(voiceClampLow.settings.allowCarStereo, true);

    const guestVoiceApplied = applyHostSettingsToClient(
      { ...createDefaultSettings(), voiceMicMode: 'ptt', carStereoEnabled: false, mutedPeerIds: ['noisy_peer'] },
      voiceClampLow.settings,
      { isHost: false }
    );
    assert.equal(guestVoiceApplied.voiceMode, 'teams');
    assert.equal(guestVoiceApplied.voiceProximityMeters, 20);
    assert.equal(guestVoiceApplied.voiceMicMode, 'ptt', 'Host settings must preserve personal voiceMicMode');
    assert.equal(guestVoiceApplied.carStereoEnabled, false, 'Host settings must preserve personal carStereoEnabled');
    assert.deepEqual(guestVoiceApplied.mutedPeerIds, ['noisy_peer'], 'Host settings must preserve personal mutedPeerIds');

    // Targeted rtc_signal relay & sender/room/self-target validation
    p1.send({
      type: 'rtc_signal',
      fromId: 'forged_sender',
      targetId: p2Joined.playerId,
      signalType: 'offer',
      sdp: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' },
      trackMap: { micStreamId: 'mic_p1', stereoStreamId: 'stereo_p1' },
    });
    const rtcOfferP2 = await p2.waitFor((m) => m.type === 'rtc_signal' && m.signalType === 'offer');
    assert.equal(rtcOfferP2.fromId, created.playerId, 'Server must overwrite rtc_signal fromId with authentic sender');
    assert.equal(rtcOfferP2.targetId, p2Joined.playerId);
    assert.equal(rtcOfferP2.trackMap?.micStreamId, 'mic_p1');

    p2.send({
      type: 'rtc_signal',
      targetId: created.playerId,
      signalType: 'ice_batch',
      candidates: [{ candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 50000 typ host', sdpMid: '0', sdpMLineIndex: 0 }],
    });
    const rtcIceP1 = await p1.waitFor((m) => m.type === 'rtc_signal' && m.signalType === 'ice_batch');
    assert.equal(rtcIceP1.fromId, p2Joined.playerId);
    assert.equal(rtcIceP1.candidates?.length, 1);

    // Self-target and cross-room rtc_signal must be rejected
    p1.send({
      type: 'rtc_signal',
      targetId: created.playerId,
      signalType: 'ice',
      candidate: { candidate: 'candidate:self 1 udp 1 127.0.0.1 50001 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    });
    p1.send({
      type: 'rtc_signal',
      targetId: otherCreated.playerId,
      signalType: 'offer',
      sdp: { type: 'offer', sdp: 'v=0\r\n' },
    });
    await expectNoWsMsg(p3Voice, (m) => m.type === 'rtc_signal', 120, 'unrelated peer rtc_signal');
    await expectNoWsMsg(p1, (m) => m.type === 'rtc_signal' && m.fromId === created.playerId, 120, 'self-targeted rtc_signal');
    await expectNoWsMsg(pOther, (m) => m.type === 'rtc_signal', 120, 'cross-room rtc_signal');

    // voice_state broadcast with playerId overwrite
    p2.send({
      type: 'voice_state',
      playerId: 'forged_p1',
      joined: true,
      micMuted: false,
      speaking: true,
      carStereoActive: true,
      trackMap: { micStreamId: 'm2', stereoStreamId: 's2' },
    });
    const vsP1 = await p1.waitFor((m) => m.type === 'voice_state' && m.playerId === p2Joined.playerId);
    const vsP3 = await p3Voice.waitFor((m) => m.type === 'voice_state' && m.playerId === p2Joined.playerId);
    assert.equal(vsP1.joined, true);
    assert.equal(vsP1.micMuted, false);
    assert.equal(vsP1.speaking, true);
    assert.equal(vsP1.carStereoActive, true);
    assert.equal(vsP1.trackMap?.stereoStreamId, 's2');
    assert.equal(vsP3.playerId, p2Joined.playerId);
    await expectNoWsMsg(p2, (m) => m.type === 'voice_state' && m.playerId === p2Joined.playerId, 120, 'echoed self voice_state');

    // Eliminated spectator allowed to signal & send voice_state while blocked from gameplay events
    p1.send({ type: 'start_match', seed: 555666 });
    await Promise.all([
      p1.waitFor((m) => m.type === 'match_countdown' && m.seed === 555666),
      p2.waitFor((m) => m.type === 'match_countdown' && m.seed === 555666),
      p3Voice.waitFor((m) => m.type === 'match_countdown' && m.seed === 555666),
    ]);
    p2.send({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 0, score: 100, copsWrecked: 0 });
    await p1.waitFor((m) => m.type === 'player_eliminated' && m.playerId === p2Joined.playerId);

    // Eliminated p2 gameplay events must be blocked
    p2.send({ type: 'horn_event', x: 99, z: 99 });
    p2.send({ type: 'ability_event', event: { abilityId: 'super_horn', x: 0, z: 0 } });
    p2.send({ type: 'pvp_bump', targetId: created.playerId, vx: 10, vy: 2, vz: 10 });
    p3Voice.send({ type: 'horn_event', x: 77, z: 88 });
    const p3Horn = await p1.waitFor((m) => m.type === 'horn_event' && m.playerId === p3Welcome.playerId);
    assert.equal(p3Horn.x, 77);
    await expectNoWsMsg(p1, (m) => m.type === 'horn_event' && m.playerId === p2Joined.playerId, 120, 'eliminated horn_event');
    await expectNoWsMsg(p1, (m) => m.type === 'ability_event' && m.playerId === p2Joined.playerId, 120, 'eliminated ability_event');
    await expectNoWsMsg(p1, (m) => m.type === 'pvp_bump' && m.fromId === p2Joined.playerId, 120, 'eliminated pvp_bump');

    // Eliminated p2 voice signaling & voice_state must STILL be relayed
    p2.send({
      type: 'rtc_signal',
      targetId: created.playerId,
      signalType: 'ice',
      candidate: { candidate: 'candidate:spec 1 udp 1 127.0.0.1 50002 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    });
    p2.send({
      type: 'voice_state',
      joined: true,
      micMuted: true,
      speaking: false,
      carStereoActive: false,
    });
    const specRtc = await p1.waitFor((m) => m.type === 'rtc_signal' && m.fromId === p2Joined.playerId && m.signalType === 'ice');
    assert.equal(specRtc.fromId, p2Joined.playerId);
    const specVs = await p1.waitFor((m) => m.type === 'voice_state' && m.playerId === p2Joined.playerId && m.micMuted === true);
    assert.equal(specVs.joined, true);

    p3Voice.close();
    pOther.close();
    p1.close();
    p2.close();
  } finally {
    srv.server.closeAllConnections?.();
    await new Promise((res) => srv.server.close(res));
  }

  console.log('ALL SMASHY KART VERIFICATION CHECKS PASSED!');
}

runAllChecks().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
