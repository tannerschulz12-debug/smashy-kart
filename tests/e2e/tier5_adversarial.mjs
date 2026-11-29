// Tier 5: White-Box Adversarial & Regression Hardening Suite (29 Tests)
// Drop-in compatible with tests/e2e/run_e2e.mjs and tests/e2e/helpers.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  WORKSPACE_ROOT,
  assertContract,
  requireExport,
  loadModules,
  readPublicText,
  escapeRegex,
  extractHtmlIds,
  extractCssRuleBodies,
  createSimHarness,
  stepSim,
  findCityBuildings,
  makeTargetPlayer,
  makeSyntheticCop,
  withLanServer,
  withMqttBroker,
} from './helpers.mjs';

function makeMockBatcher() {
  const boxes = [];
  return {
    boxes,
    addBox(x, y, z, sx, sy, sz, color, ry = 0, rx = 0, rz = 0, emissive = 0) {
      boxes.push({ x, y, z, sx, sy, sz, color, ry, rx, rz, emissive });
    },
    addTranslucentBox() {},
    addCard() {},
    addTexturedBox() {},
    addTexturedCard() {},
  };
}

export const TIER5_TESTS = [
  {
    id: 'T5-ADV-01',
    tier: 5,
    feature: 'F4',
    name: 'Tank & Heli Visual Muzzle Pitch Sign Matches Missile Spawn Coordinates',
    async run() {
      const mods = await loadModules();
      // 1. Tank airborne / climbing ramp with turret rotated 90 deg relative to hull
      const hTank = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const tank = hTank.sim.localPlayer;
      tank.x = 0;
      tank.y = 2.0;
      tank.z = 0;
      tank.vy = 20.0;
      tank.angle = 0;
      tank.turretAngle = Math.PI / 2;
      tank.pitch = Math.min(0.45, Math.max(0, tank.vy * 0.02));

      const tankBatch = makeMockBatcher();
      mods.models.emitPlayerVisuals(tankBatch, tank, 1.0);
      // Muzzle brake box in buildCopTankTurretParts: part(0, 1.86, 3.72, 0.48, 0.48, 0.46, '#18181b')
      const muzzleBox = tankBatch.boxes.find(
        (b) => Math.abs(b.sx - 0.48) < 0.02 && Math.abs(b.sz - 0.46) < 0.02 && b.color === '#18181b'
      );
      assert.ok(muzzleBox, 'Tank visual emitter must emit muzzle brake box');

      const tankShot = hTank.abilities.fireCopMissile(tank, {
        world: hTank.world,
        cops: [],
        traffic: [],
        localPlayer: tank,
        remotePlayers: [],
      });
      assert.equal(tankShot.used, true);
      const dyTank = Math.abs(muzzleBox.y - tankShot.projectile.y);
      assert.ok(
        dyTank < 0.65,
        `Tank visual muzzle Y (${muzzleBox.y.toFixed(3)}) must align within 0.65m of missile spawn Y (${tankShot.projectile.y.toFixed(3)}), got delta=${dyTank.toFixed(3)}m`
      );

      // 2. Helicopter forward flight pitch consistency
      const hHeli = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const heli = hHeli.sim.localPlayer;
      heli.x = 0;
      heli.y = 12.0;
      heli.z = 0;
      heli.vy = 0;
      heli.speed = 55;
      heli.vx = 0;
      heli.vz = 55;
      heli.angle = 0;
      heli.pitch = -0.22;

      const heliBatch = makeMockBatcher();
      mods.models.emitPlayerVisuals(heliBatch, heli, 0);
      // Launcher missile tip box in cop_heli: part(+-1.48/1.68, 0.80, 1.24, 0.13, 0.13, 0.16, '#ef4444')
      const rightPodTips = heliBatch.boxes.filter(
        (b) => Math.abs(b.sx - 0.13) < 0.02 && b.color === '#ef4444' && b.x > 0
      );
      assert.ok(rightPodTips.length >= 2, 'Heli visual emitter must emit right pod missile tips');
      const avgTipY = rightPodTips.reduce((s, b) => s + b.y, 0) / rightPodTips.length;

      const heliShot = hHeli.abilities.fireCopMissile(heli, {
        world: hHeli.world,
        cops: [],
        traffic: [],
        localPlayer: heli,
        remotePlayers: [],
      });
      assert.equal(heliShot.used, true);
      const dyHeli = Math.abs(avgTipY - heliShot.projectile.y);
      assert.ok(
        dyHeli < 0.35,
        `Heli visual pod Y (${avgTipY.toFixed(3)}) must align within 0.35m of missile spawn Y (${heliShot.projectile.y.toFixed(3)}), got delta=${dyHeli.toFixed(3)}m`
      );
    },
  },
  {
    id: 'T5-ADV-02',
    tier: 5,
    feature: 'F5',
    name: 'Mega Giant Visual Render Scale Matches abilityTuning.mega_giant.scaleMult & Hitbox',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.mega_giant = { speedMult: 1.0, scaleMult: 1.6, powerMult: 1.0, durationMult: 1.0 };

      const hDef = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      const hTuned = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0, abilityTuning: tunedAb });
      hDef.sim.localPlayer.items.heldItem = 'mega_giant';
      hDef.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'mega_giant';
      hTuned.sim.localPlayer.items.charges = 1;

      hDef.abilities.useHeldItem(hDef.sim.localPlayer, { world: hDef.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });

      const bDef = makeMockBatcher();
      const bTuned = makeMockBatcher();
      mods.models.emitPlayerVisuals(bDef, hDef.sim.localPlayer, 1.0);
      mods.models.emitPlayerVisuals(bTuned, hTuned.sim.localPlayer, 1.0);

      const maxDimDef = Math.max(...bDef.boxes.map((b) => Math.max(b.sx, b.sy, b.sz)));
      const maxDimTuned = Math.max(...bTuned.boxes.map((b) => Math.max(b.sx, b.sy, b.sz)));
      const visualRatio = maxDimTuned / maxDimDef;
      const physicsRatio = hTuned.sim.localPlayer.scale / hDef.sim.localPlayer.scale;

      assert.ok(
        Math.abs(visualRatio - physicsRatio) < 0.08,
        `Mega Giant visual ratio (${visualRatio.toFixed(3)}) must match physics scale ratio (${physicsRatio.toFixed(3)})`
      );
    },
  },
  {
    id: 'T5-ADV-03',
    tier: 5,
    feature: 'F5',
    name: 'lightning_zap Enforces zapRadius on remotePlayers & Remote localPlayer',
    async run() {
      const h = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      const lp = h.sim.localPlayer;
      lp.x = 0;
      lp.z = 0;
      lp.items.heldItem = 'lightning_zap';
      lp.items.charges = 1;

      const nearRival = makeTargetPlayer('near_rival', 40, 0, 0, {
        items: h.abilities.createPlayerItemState(),
      });
      const farRival = makeTargetPlayer('far_rival', 500, 0, 500, {
        items: h.abilities.createPlayerItemState(),
      });

      h.abilities.useHeldItem(lp, {
        world: h.world,
        cops: [],
        remotePlayers: [nearRival, farRival],
      });
      assert.ok(nearRival.shrunkTimer > 0, 'Rival inside 75m zapRadius must be shrunk');
      assert.equal(
        farRival.shrunkTimer || 0,
        0,
        `Rival at 707m outside 75m zapRadius must NOT be shrunk (got shrunkTimer=${farRival.shrunkTimer})`
      );

      // Remote lightning_zap received by localPlayer far outside zapRadius
      const hVic = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      hVic.sim.localPlayer.x = 500;
      hVic.sim.localPlayer.z = 500;
      hVic.abilities.spawnNetworkAbilityEvent(
        { abilityId: 'lightning_zap', playerId: 'attacker', ownerName: 'Attacker', x: 0, y: 0, z: 0 },
        { world: hVic.world, cops: [], localPlayer: hVic.sim.localPlayer, remotePlayers: [] }
      );
      assert.equal(
        hVic.sim.localPlayer.shrunkTimer || 0,
        0,
        `Remote lightning_zap at 707m must NOT shrink localPlayer outside zapRadius (got ${hVic.sim.localPlayer.shrunkTimer})`
      );
    },
  },
  {
    id: 'T5-ADV-04',
    tier: 5,
    feature: 'F7',
    name: 'Security: Multiplayer ability_event Bounds & Disabled building_damage Gating',
    async run() {
      const mods = await loadModules();
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({
            type: 'create_room',
            profile: { name: 'Host' },
            settings: { destructibleBuildingsEnabled: false },
          });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: created.code, profile: { name: 'Guest', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          await guest.waitFor((m) => m.type === 'room_joined');

          // 1. Spoofed extreme ability_event
          const evP = host.waitFor((m) => m.type === 'ability_event');
          guest.send({
            type: 'ability_event',
            event: {
              abilityId: 'cop_missile',
              sourceUnit: 'tank',
              x: 0,
              y: 1,
              z: 0,
              angle: 0,
              damage: 999999,
              blastRadius: 5000,
              speed: 99999,
            },
          });
          const evMsg = await evP;

          const abVictim = new mods.abilities.AbilitySystem(mods.config.createDefaultSettings());
          const worldVictim = new mods.world.World(777123, 'city');
          abVictim.spawnNetworkAbilityEvent(evMsg.event, {
            world: worldVictim,
            cops: [],
            remotePlayers: [],
          });
          const spawned = abVictim.getProjectiles()[0];
          assert.ok(spawned, 'Expected network cop_missile to spawn');
          assert.ok(
            spawned.damage <= 250 && spawned.blastRadius <= 40 && spawned.speed <= 300,
            `Victim network cop_missile must clamp spoofed values (got dmg=${spawned.damage}, radius=${spawned.blastRadius}, speed=${spawned.speed})`
          );

          // 2. Spoofed tactical_nuke negative countdown / extreme radius
          abVictim.spawnNetworkAbilityEvent(
            {
              abilityId: 'tactical_nuke',
              playerId: 'g1',
              ownerName: 'Guest',
              targetId: 'v1',
              x: 0,
              y: 0,
              z: 0,
              countdownMult: -5,
              radiusMult: 100,
              powerMult: 50,
            },
            { world: worldVictim, cops: [], localPlayer: { id: 'v1', alive: true, x: 0, y: 0, z: 0 }, remotePlayers: [] }
          );
          const nuke = abVictim.getProjectiles().find((p) => p.type === 'tactical_nuke');
          assert.ok(nuke, 'Expected network tactical_nuke');
          assert.ok(
            nuke.countdown > 0 && nuke.blastRadius <= 200 && nuke.powerMult <= 3.0,
            `Network tactical_nuke must clamp countdown/radius/power (got countdown=${nuke.countdown}, blastRadius=${nuke.blastRadius}, powerMult=${nuke.powerMult})`
          );

          // 3. Spoofed building_damage when destructibleBuildingsEnabled === false
          let leakedBuildingDamage = false;
          host.send({ type: 'ping' }); // flush queue marker
          guest.send({
            type: 'building_damage',
            buildingId: '0,0:b0',
            destroyed: true,
            damageFrac: 1,
          });
          await new Promise((r) => setTimeout(r, 80));
          for (const m of host.drainMessages()) {
            if (m.type === 'building_damage') leakedBuildingDamage = true;
          }
          assert.equal(
            leakedBuildingDamage,
            false,
            'Server must not relay building_damage when room destructibleBuildingsEnabled is false'
          );
        } finally {
          host.close();
          guest.close();
        }
      });
    },
  },
  {
    id: 'T5-ADV-05',
    tier: 5,
    feature: 'F4+F5',
    name: 'Ground Projectiles (homing_rocket, banana) Ignore High-Altitude Flying cop_heli',
    async run() {
      const h = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      const lp = h.sim.localPlayer;
      lp.x = 0;
      lp.y = 0;
      lp.z = 0;
      lp.angle = 0;

      const flyingHeli = {
        ...makeTargetPlayer('heli_sky', 0, 12.0, 20, {
          playerRole: 'cop',
          copVehicleId: 'cop_heli',
          radius: 2.8,
          items: h.abilities.createPlayerItemState(),
        }),
        flying: true,
      };

      // Ground homing_rocket passing directly under flying heli
      lp.items.heldItem = 'homing_rocket';
      lp.items.charges = 1;
      h.abilities.useHeldItem(lp, { world: h.world, cops: [], remotePlayers: [flyingHeli] });
      let explodedOnHeli = false;
      for (let i = 0; i < 60; i++) {
        h.abilities.updateProjectiles(1 / 60, {
          world: h.world,
          cops: [],
          localPlayer: lp,
          remotePlayers: [flyingHeli],
          onEvent: (ev) => {
            if (ev.type === 'explosion') explodedOnHeli = true;
          },
        });
      }
      assert.equal(
        explodedOnHeli,
        false,
        'Ground-level homing_rocket (y~0.75) must not detonate mid-air against flying cop_heli at y=12'
      );

      // Ground banana under flying remote cop_heli
      const hBan = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      hBan.abilities.projectiles.push({
        id: 999,
        type: 'banana',
        ownerId: 'other',
        ownerName: 'Other',
        x: 0,
        y: 0.35,
        z: 20,
        vx: 0,
        vy: 0,
        vz: 0,
        grounded: true,
        armTimer: 0,
        ownerGraceTimer: 0,
        radius: 1.5,
        ttl: 10,
      });
      hBan.abilities.updateProjectiles(1 / 60, {
        world: hBan.world,
        cops: [],
        localPlayer: hBan.sim.localPlayer,
        remotePlayers: [flyingHeli],
      });
      assert.equal(
        hBan.abilities.projectiles.length,
        1,
        'Flying remote cop_heli at y=12 must not trigger/consume ground banana at y=0.35'
      );
    },
  },
  {
    id: 'T5-ADV-06',
    tier: 5,
    feature: 'F4',
    name: 'cop_heli Missile Aiming Against Airborne Target & High-Speed Building Sweep',
    async run() {
      // 1. Heli firing at higher-altitude heli should NOT force vy <= -3.0 downward
      const h = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const lp = h.sim.localPlayer;
      lp.x = 0;
      lp.y = 11.5;
      lp.z = 0;
      lp.angle = 0;
      const highHeli = {
        ...makeTargetPlayer('sky_target', 0, 18.0, 32, {
          playerRole: 'cop',
          copVehicleId: 'cop_heli',
          radius: 2.8,
        }),
        flying: true,
      };
      const shot = h.abilities.fireCopMissile(lp, {
        world: h.world,
        cops: [],
        localPlayer: lp,
        remotePlayers: [highHeli],
      });
      assert.equal(shot.used, true);
      assert.ok(
        shot.projectile.vy > 0,
        `Heli missile targeting higher-altitude target (y=18 > y=11.5) must pitch upward (got vy=${shot.projectile.vy})`
      );

      // 2. High-speed missile must not tunnel cleanly through a solid building in 1 frame
      const hTun = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: true,
        trafficDensity: 0,
        destructibleBuildingsEnabled: true,
      });
      const found = findCityBuildings(hTun.world, 1);
      const b = found[0].building;
      const bDepth = b.maxZ - b.minZ;
      const sp = hTun.sim.localPlayer;
      sp.x = (b.minX + b.maxX) * 0.5;
      sp.z = b.minZ - 10;
      const fastSpeed = (bDepth + 25) / 0.05;
      hTun.abilities._spawnCopMissile({
        ownerId: sp.id,
        ownerName: 'T',
        ownerRole: 'cop',
        ownerRef: sp,
        sourceUnit: 'tank',
        x: sp.x,
        y: 1.5,
        z: b.minZ - 3.0,
        vx: 0,
        vy: 0,
        vz: fastSpeed,
        speed: fastSpeed,
        angle: 0,
        blastRadius: 6,
        damage: 50,
        context: { world: hTun.world },
      });
      let hitBuilding = false;
      hTun.abilities.updateProjectiles(0.05, {
        world: hTun.world,
        cops: [],
        onEvent: (ev) => {
          if (ev.type === 'explosion') hitBuilding = true;
        },
      });
      assert.equal(
        hitBuilding,
        true,
        `High-speed missile crossing building [${b.minZ.toFixed(1)}, ${b.maxZ.toFixed(1)}] in 1 tick must collide instead of tunneling`
      );
    },
  },
  {
    id: 'T5-ADV-07',
    tier: 5,
    feature: 'F7',
    name: 'Cloud MQTT Host player_eliminated Sanitizes reason & killerName Like LAN Server',
    async run() {
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'CloudGuest', ready: true });
          await gjP;
          const cdP = new Promise((res) => guest.on('match_countdown', res));
          host.startMatch(123456);
          await cdP;

          const elimP = new Promise((res) => host.on('player_eliminated', res));
          guest.sendPlayerEliminated('<img src=x onerror=alert(1)>', 'K'.repeat(120), 10, 50, 0);
          const elim = await elimP;

          assert.ok(
            ['busted', 'drowned', 'nuked', 'wrecked'].includes(elim.reason),
            `Cloud host must allowlist eliminated reason (got ${JSON.stringify(elim.reason)})`
          );
          assert.ok(
            typeof elim.killerName === 'string' && elim.killerName.length <= 22,
            `Cloud host must truncate killerName <= 22 chars (got len=${elim.killerName?.length})`
          );
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-08',
    tier: 5,
    feature: 'F4+F5',
    name: 'AbilitySystem Guards Against Negative & NaN dt in Projectile & Item Loops',
    async run() {
      const h = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const lp = h.sim.localPlayer;
      const shot = h.abilities.fireCopMissile(lp, { world: h.world, cops: [], localPlayer: lp });
      assert.equal(shot.used, true);
      const initTtl = shot.projectile.ttl;
      const initX = shot.projectile.x;

      h.abilities.updateProjectiles(-5, { world: h.world, cops: [] });
      assert.ok(
        shot.projectile.ttl <= initTtl + 1e-6,
        `Negative dt must not extend projectile ttl (${initTtl} -> ${shot.projectile.ttl})`
      );
      h.abilities.updateProjectiles(NaN, { world: h.world, cops: [] });
      assert.ok(
        Number.isFinite(shot.projectile.x) && Number.isFinite(shot.projectile.ttl),
        `NaN dt must not poison projectile coordinates/ttl (x=${shot.projectile.x}, ttl=${shot.projectile.ttl})`
      );
      assert.equal(shot.projectile.x, initX, 'Invalid dt must be a safe no-op');

      lp.items.starTimer = 5.0;
      h.abilities.updatePlayerItemState(lp, -2, { world: h.world });
      h.abilities.updatePlayerItemState(lp, NaN, { world: h.world });
      assert.ok(
        Number.isFinite(lp.items.starTimer) && lp.items.starTimer <= 5.0,
        `Negative/NaN dt in updatePlayerItemState must not inflate or NaN timers (got ${lp.items.starTimer})`
      );
    },
  },
  {
    id: 'T5-ADV-09',
    tier: 5,
    feature: 'F1',
    name: 'Service Worker sw.js PRECACHE_ASSETS Covers All public/js Modules for Offline Cold-Start',
    async run() {
      const swSrc = await readPublicText('public/sw.js');
      assertContract(swSrc.includes('PRECACHE_ASSETS'), 'sw.js must define PRECACHE_ASSETS');

      const cacheMatch = swSrc.match(/CACHE_NAME\s*=\s*['"]smashy-kart-shell-v(\d+)['"]/);
      assert.ok(
        cacheMatch && Number(cacheMatch[1]) > 5,
        `sw.js CACHE_NAME must be bumped past smashy-kart-shell-v5 (found ${cacheMatch ? cacheMatch[0] : 'none'})`
      );

      const arrayMatch = swSrc.match(/PRECACHE_ASSETS\s*=\s*\[([\s\S]*?)\]/);
      assert.ok(arrayMatch, 'sw.js must declare PRECACHE_ASSETS as an array literal');
      const precacheEntries = [...arrayMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
      assert.ok(precacheEntries.length > 0, 'sw.js PRECACHE_ASSETS must not be empty');

      const seen = new Set();
      const duplicates = [];
      for (const entry of precacheEntries) {
        if (seen.has(entry)) duplicates.push(entry);
        seen.add(entry);
      }
      assert.equal(
        seen.size,
        precacheEntries.length,
        `sw.js PRECACHE_ASSETS must have zero duplicate entries (duplicates: ${duplicates.join(', ')})`
      );

      const publicJsDir = path.join(WORKSPACE_ROOT, 'public/js');
      const jsFiles = fs.readdirSync(publicJsDir).filter((f) => f.endsWith('.js'));
      const missing = jsFiles.filter(
        (f) => !swSrc.includes(f) || !precacheEntries.some((e) => e === `./js/${f}` || e.endsWith(`/${f}`))
      );
      assert.deepEqual(
        missing,
        [],
        `sw.js PRECACHE_ASSETS missing public/js modules for offline first-launch: ${missing.join(', ')}`
      );
    },
  },
  {
    id: 'T5-ADV-10',
    tier: 5,
    feature: 'F1+F7',
    name: 'Guest Room Exit Restores Pre-Room Settings & match_start Handles Settings Updates',
    async run() {
      const mainJs = await readPublicText('public/js/main.js');
      const hasSnapshot =
        /preRoomSettings|savedLocalSettings|beforeRoomSettings|_restoreLocalSettings/.test(mainJs);
      assert.ok(
        hasSnapshot,
        'main.js must snapshot pre-room local settings when applying host overrides and restore them on leaveRoom/_exitToMainMenu/_startSoloMatch'
      );

      const matchStartMatch = mainJs.match(/this\.net\.on\(\s*['"]match_start['"]\s*,\s*\(([^)]*)\)\s*=>\s*\{([\s\S]{0,600}?)\}\s*\)/);
      assert.ok(matchStartMatch, 'main.js must register match_start handler');
      assert.ok(
        /msg\??\.settings|_applyHostSettings|applyHostSettingsToClient/.test(matchStartMatch[2]),
        'match_start handler should apply msg.settings if host updated rules during countdown'
      );
    },
  },
  {
    id: 'T5-ADV-11',
    tier: 5,
    feature: 'F4',
    name: 'Sub-Frame (dt=1/240) Rapid-Tap Burst & 150-Missile Saturation Stress (unlimitedActive)',
    async run() {
      const mods = await loadModules();
      const baseAb = mods.config.createDefaultAbilityTuning();

      // unlimitedActive: true (default) preserves >= 150 simultaneous missiles across 240Hz ticks
      const abTrue = mods.config.createDefaultAbilityTuning();
      abTrue.cop_missile = { ...baseAb.cop_missile, reloadSec: 0, unlimitedActive: true, speedMult: 1.5 };
      const hTrue = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: true,
        trafficDensity: 0,
        abilityTuning: abTrue,
      });

      const dt = 1 / 240;
      for (let i = 0; i < 150; i++) {
        hTrue.sim.update(dt, { gas: true, useItem: true, useItemCount: 1 }, i * dt);
      }
      const countTrue = hTrue.abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length;
      assert.equal(countTrue, 150, `unlimitedActive: true must keep all 150 sub-frame missiles (got ${countTrue})`);
      assert.ok(
        hTrue.abilities.getProjectiles().every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)),
        'All 150 simultaneous missiles must retain finite coordinates'
      );

      // Simultaneous keyboard + touch edge check: holding keyboard useItem while discrete touch tap fires
      const hTap = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        civilianOnlyAi: true,
        trafficDensity: 0,
        abilityTuning: { ...baseAb, cop_missile: { ...baseAb.cop_missile, reloadSec: 0.4 } },
      });
      let firedCount = 0;
      const evs0 = hTap.sim.update(1 / 60, { useItem: true, useItemCount: 1 }, 0); // fires shot 1, sets cooldown=0.4
      firedCount += evs0.filter((e) => e.type === 'item_used' && e.abilityId === 'cop_missile').length;
      // Tap 0.12s before cooldown ends -> tap buffer fires when cooldown reaches 0
      for (let s = 1; s <= 17; s++) {
        const evs = hTap.sim.update(1 / 60, { useItem: false, useItemCount: 0 }, s / 60);
        firedCount += evs.filter((e) => e.type === 'item_used' && e.abilityId === 'cop_missile').length;
      }
      // At t ~ 0.283s (0.117s left <= 0.22s buffer window), press useItem
      const evsTap = hTap.sim.update(1 / 60, { useItem: true, useItemCount: 1 }, 18 / 60);
      firedCount += evsTap.filter((e) => e.type === 'item_used' && e.abilityId === 'cop_missile').length;
      for (let s = 19; s <= 35; s++) {
        const evs = hTap.sim.update(1 / 60, { useItem: false, useItemCount: 0 }, s / 60);
        firedCount += evs.filter((e) => e.type === 'item_used' && e.abilityId === 'cop_missile').length;
      }
      assert.equal(firedCount, 2, `Buffered rapid tap near cooldown expiry must fire 2nd missile (got ${firedCount})`);
    },
  },
  {
    id: 'T5-ADV-12',
    tier: 5,
    feature: 'F2+F3',
    name: 'Simulation Mid-Run updateSettings lockStats, driftMult->handling, hpFrac & soloCopOutlaw Cycle',
    async run() {
      const mods = await loadModules();
      const h = await createSimHarness({
        playerRole: 'runner',
        vehicleId: 'sedan',
        isParty: true,
        speedMult: 1.5,
        driftMult: 1.5,
        massMult: 1.4,
        scaleMult: 1.3,
        lobbyRules: { lockStats: false },
      });
      const lp = h.sim.localPlayer;
      const unlockedSpeed = lp.baseSpeed;
      const unlockedHandling = lp.handling;

      // Enable lockStats mid-run with universal multipliers = 1.0 (locks legacy stats cleanly)
      h.sim.updateSettings({
        lobbyRules: {
          ...h.sim.settings.lobbyRules,
          lockStats: true,
          universalSpeedMult: 1.0,
          universalDriftMult: 1.0,
          universalMassMult: 1.0,
          universalScaleMult: 1.0,
        },
      });
      assert.ok(lp.baseSpeed < unlockedSpeed, 'lockStats: true must revert legacy speedMult to universal baseline');
      assert.ok(lp.handling < unlockedHandling, 'lockStats: true must revert driftMult-derived handling');

      // Mid-run vehicleTuning maxHp change preserves proportional hpFrac
      const vt2 = mods.config.createDefaultVehicleTuning();
      vt2.racers.team.hpMult = 2.0;
      const prevMaxHp = lp.maxHp;
      lp.hp = Math.round(prevMaxHp * 0.5);
      h.sim.updateSettings({ vehicleTuning: vt2 });
      assert.ok(lp.maxHp > prevMaxHp, 'vehicleTuning.racers.team.hpMult=2.0 must increase maxHp mid-run');
      assert.ok(Math.abs(lp.hp / lp.maxHp - 0.5) < 0.05, `hpFrac (~0.5) must be preserved across maxHp resize (hp=${lp.hp}, maxHp=${lp.maxHp})`);

      // soloCopOutlaw -> civilianOnlyAi: true -> false respawn cycle
      const hCop = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: false,
        trafficDensity: 1.0,
      });
      stepSim(hCop.sim, 90, { gas: true }, 1 / 60);
      assert.ok(hCop.sim.traffic.some((c) => c.isOutlaw), 'Solo cop mode must spawn outlaw traffic when civilianOnlyAi=false');

      hCop.sim.updateSettings({ civilianOnlyAi: true });
      assert.equal(hCop.sim.traffic.filter((c) => c.isOutlaw).length, 0, 'civilianOnlyAi: true must purge all outlaws');

      hCop.sim.updateSettings({ civilianOnlyAi: false });
      stepSim(hCop.sim, 90, { gas: true }, 1 / 60);
      assert.ok(hCop.sim.traffic.some((c) => c.isOutlaw), 'Disabling civilianOnlyAi mid-run must resume outlaw spawns in solo cop mode');
    },
  },
  {
    id: 'T5-ADV-13',
    tier: 5,
    feature: 'F6',
    name: 'Destructible Buildings ON->OFF->ON Toggle, Renderer Chunk Invalidation & >265 Chunk Eviction',
    async run() {
      const mods = await loadModules();
      const world = new mods.world.World(777123, 'city', {
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 1.0,
      });
      const found = findCityBuildings(world, 2);
      const b0 = found[0].building;
      const chunk0 = found[0].chunk;
      const maxHp = world.getBuildingState(b0).maxHp;

      // Zero / negative radius & power must cleanly no-op
      assert.deepEqual(world.damageBuildingsInRadius(b0.x, 1, b0.z, 0, 500), []);
      assert.deepEqual(world.damageBuildingsInRadius(b0.x, 1, b0.z, 25, -50), []);

      // Destroy b0 while ON
      const dmgRes = world.damageBuilding(b0, maxHp + 50);
      assert.equal(dmgRes.destroyed, true);
      const chunkVerBefore = world.getChunkBuildingVersion(chunk0.key);
      const rubbleBoxes = mods.renderer3d.buildChunkBuildingsInstanceData(chunk0, world);

      // Toggle OFF -> intact collision & intact renderer geometry + version bump
      world.updateOptions({ destructibleBuildingsEnabled: false });
      assert.equal(world.getBuildingCollisionBox(b0).destroyed, false);
      assert.ok(world.getBuildingCollisionBox(b0).height > 0, 'Toggling destructibleBuildingsEnabled OFF must restore solid collision box');
      assert.ok(world.getChunkBuildingVersion(chunk0.key) > chunkVerBefore, 'Toggling destructibleBuildingsEnabled must bump chunkBuildingVersions');
      const intactBoxes = mods.renderer3d.buildChunkBuildingsInstanceData(chunk0, world);
      assert.notDeepEqual(intactBoxes, rubbleBoxes, 'Renderer building geometry must revert from rubble when toggled OFF');

      // Toggle back ON -> preserved rubble state returns
      world.updateOptions({ destructibleBuildingsEnabled: true });
      assert.equal(world.getBuildingCollisionBox(b0).destroyed, true);
      assert.equal(world.getBuildingCollisionBox(b0).height, 0);

      // Evict > 265 chunks and reload chunk0
      for (let i = 0; i < 275; i++) {
        world.getVisibleChunks(100 + i * 2, 100);
      }
      assert.ok(world.chunks.size <= 260, `Chunk cache must evict down to <= 260 (got ${world.chunks.size})`);
      assert.equal(world.getBuildingCollisionBox(b0).destroyed, true, 'Building rubble state must survive >265 chunk eviction');
    },
  },
  {
    id: 'T5-ADV-14',
    tier: 5,
    feature: 'F7',
    name: 'Multiplayer Deep-Nest/NaN/Infinity Sanitization & Mid-Match Countdown Settings Sync',
    async run() {
      const mods = await loadModules();
      // Deeply nested + polluted + NaN/Infinity payload stress
      const deep = {};
      let cur = deep;
      for (let i = 0; i < 20; i++) {
        cur.next = {};
        cur = cur.next;
      }
      deep.biome = 'desert';
      deep.buildingDestructionLevel = NaN;
      deep.trafficDensity = Infinity;
      deep.civilianOnlyAi = 'false';
      deep.destructibleBuildingsEnabled = '1';
      Object.defineProperty(deep, '__proto__', { value: { evil: true }, enumerable: true });
      const clean = mods.config.sanitizeRoomSettingsPayload(deep);
      assert.equal(({}).evil, undefined);
      assert.equal(clean.biome, 'desert');
      assert.equal(clean.civilianOnlyAi, false);
      assert.equal(clean.destructibleBuildingsEnabled, true);
      assert.equal(clean.buildingDestructionLevel, mods.config.BUILDING_DESTRUCTION_BOUNDS.default);
      assert.equal(clean.trafficDensity, 1.0);

      // Host updates rules, promotes guest after disconnect, and countdown carries updated rules
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({
            type: 'create_room',
            profile: { name: 'HostA' },
            settings: {
              civilianOnlyAi: true,
              destructibleBuildingsEnabled: true,
              buildingDestructionLevel: 2.25,
            },
          });
          const hj = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: hj.code, profile: { name: 'GuestB' } });
          const gj = await guest.waitFor((m) => m.type === 'room_joined');

          const promoP = guest.waitFor((m) => m.type === 'host_promoted');
          const stP = guest.waitFor((m) => m.type === 'room_state' && m.hostId === gj.playerId);
          host.close();
          const promo = await promoP;
          const promoted = await stP;
          assert.equal(promo.hostId, gj.playerId);
          assert.equal(promoted.settings.civilianOnlyAi, true);
          assert.equal(promoted.settings.destructibleBuildingsEnabled, true);
          assert.equal(promoted.settings.buildingDestructionLevel, 2.25);
        } finally {
          host.close();
          guest.close();
        }
      });
    },
  },
  {
    id: 'T5-ADV-15',
    tier: 5,
    feature: 'F1',
    name: 'UI/CSS/HTML Contract: All main.js IDs Bound, Slider Bounds Sync & Editor Z-Index Layering',
    async run() {
      const html = await readPublicText('public/index.html');
      const css = await readPublicText('public/styles.css');
      const mainJs = await readPublicText('public/js/main.js');
      const htmlIds = new Set(extractHtmlIds(html).ids);

      // Every static getElementById('...') in main.js (excluding dynamically generated chk-nuke-kill-double) must exist in index.html
      const referencedIds = new Set([...mainJs.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]));
      const dynamicIds = new Set(['chk-nuke-kill-double']);
      const missingStatic = [...referencedIds].filter((id) => !htmlIds.has(id) && !dynamicIds.has(id));
      assert.deepEqual(missingStatic, [], `main.js references missing HTML IDs: ${missingStatic.join(', ')}`);
      assert.ok(mainJs.includes('id="chk-nuke-kill-double"'), 'chk-nuke-kill-double must be dynamically rendered in main.js');

      // Critical touch & mobile modal geometry checks in styles.css
      const editorPanelRules = extractCssRuleBodies(css, '.modal-panel.editor-panel');
      assert.ok(
        editorPanelRules.some((r) => /max-height:\s*92dvh/.test(r.body)),
        '.modal-panel.editor-panel must bound max-height: 92dvh'
      );
      assert.ok(/\.hud-editor-toolbar\s*\{[^}]*z-index:\s*46/s.test(css), '#hud-editor-toolbar must stay above #hud (45)');
      assert.ok(/#hud-layout-editor/.test(css), '#hud-layout-editor CSS layering rules must remain intact');
    },
  },
  {
    id: 'T5-ADV-16',
    tier: 5,
    feature: 'F7',
    name: 'Security: pvp_bump Impulse & spinOut Clamped in Simulation, LAN WS & Cloud MQTT',
    async run() {
      const mods = await loadModules();
      // 1. Simulation.applyIncomingPvpBump
      const h = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
      h.sim.localPlayer.id = 'victim';
      h.sim.applyIncomingPvpBump({
        targetId: 'victim',
        vx: 1e12,
        vy: 1e12,
        vz: -1e12,
        spinOut: 1e9,
        power: true,
      });
      assert.ok(
        Math.hypot(h.sim.localPlayer.vx, h.sim.localPlayer.vz) <= 180 + 1e-6,
        `pvp_bump horizontal impulse must be clamped <= 180 (got ${Math.hypot(h.sim.localPlayer.vx, h.sim.localPlayer.vz)})`
      );
      assert.ok(h.sim.localPlayer.vy <= 60, `pvp_bump vertical impulse must be <= 60 (got ${h.sim.localPlayer.vy})`);
      assert.ok(h.sim.localPlayer.spinOutTimer <= 6, `pvp_bump spinOutTimer must be <= 6 (got ${h.sim.localPlayer.spinOutTimer})`);

      // Overflow-magnitude direction preservation (no Infinity/NaN)
      h.sim.localPlayer.vx = 0;
      h.sim.localPlayer.vz = 0;
      h.sim.applyIncomingPvpBump({ targetId: 'victim', vx: 1e308, vy: -999, vz: -5e307, spinOut: -5, power: true });
      assert.ok(Number.isFinite(h.sim.localPlayer.vx) && Number.isFinite(h.sim.localPlayer.vz), 'Overflow pvp_bump must stay finite');
      assert.ok(Math.hypot(h.sim.localPlayer.vx, h.sim.localPlayer.vz) <= 180 + 1e-6, 'Overflow pvp_bump must stay <= 180');

      // 2. LAN WS server.mjs
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: created.code, profile: { name: 'Guest' } });
          await guest.waitFor((m) => m.type === 'room_joined');

          const bumpP = host.waitFor((m) => m.type === 'pvp_bump');
          guest.send({ type: 'pvp_bump', targetId: created.playerId, vx: 1e12, vy: 1e12, vz: -1e12, spinOut: 1e9, power: true });
          const bumpMsg = await bumpP;
          assert.ok(Math.hypot(bumpMsg.vx, bumpMsg.vz) <= 180 + 1e-6, `LAN server must clamp pvp_bump horizontal impulse (got ${Math.hypot(bumpMsg.vx, bumpMsg.vz)})`);
          assert.ok(bumpMsg.vy <= 60 && bumpMsg.vy >= -30, `LAN server must clamp pvp_bump vy (got ${bumpMsg.vy})`);
          assert.ok(bumpMsg.spinOut >= 0 && bumpMsg.spinOut <= 6, `LAN server must clamp pvp_bump spinOut (got ${bumpMsg.spinOut})`);
        } finally {
          host.close();
          guest.close();
        }
      });

      // 3. Cloud MQTT MultiplayerClient
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'CloudGuest', ready: true });
          await gjP;

          const cloudBumpP = new Promise((res) => host.on('pvp_bump', res));
          guest.sendPvpBump({ targetId: hj.playerId, vx: 1e12, vy: 1e12, vz: -1e12, spinOut: 1e9, power: true });
          const cloudBump = await cloudBumpP;
          assert.ok(Math.hypot(cloudBump.vx, cloudBump.vz) <= 180 + 1e-6, `Cloud MQTT must clamp pvp_bump horizontal impulse`);
          assert.ok(cloudBump.vy <= 60 && cloudBump.vy >= -30, `Cloud MQTT must clamp pvp_bump vy (got ${cloudBump.vy})`);
          assert.ok(cloudBump.spinOut >= 0 && cloudBump.spinOut <= 6, `Cloud MQTT must clamp pvp_bump spinOut (got ${cloudBump.spinOut})`);
          const rawBumpP = new Promise((res) => host.on('pvp_bump', res));
          guest._publishCloud(hj.code, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'pvp_bump', targetId: hj.playerId, vx: -1e12, vy: 1e12, vz: 1e12, spinOut: 1e9, power: true },
          });
          const rawBump = await rawBumpP;
          assert.ok(Math.hypot(rawBump.vx, rawBump.vz) <= 180 + 1e-6, 'Cloud MQTT inbound must clamp raw peer pvp_bump');
          assert.ok(rawBump.vy <= 60 && rawBump.spinOut <= 6, 'Cloud MQTT inbound must clamp raw peer vy/spinOut');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-17',
    tier: 5,
    feature: 'F5',
    name: 'Banana Projectile Triggers Against remotePlayers Passed as Map (While Ignoring Flying Heli)',
    async run() {
      const mods = await loadModules();
      const world = new mods.world.World(42, 'city', {});
      const ab = new mods.abilities.AbilitySystem();

      const groundRemoteMap = new Map([
        ['r1', { id: 'r1', x: 100, y: 0, z: 100, radius: 1.8, alive: true, flying: false }],
      ]);
      ab.projectiles.push({
        id: 1,
        type: 'banana',
        ownerId: 'local',
        ownerGraceTimer: 0,
        armTimer: 0,
        grounded: true,
        x: 100,
        y: 0.4,
        z: 100,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 1.5,
        ttl: 10,
      });
      ab.updateProjectiles(0.016, {
        world,
        localPlayer: { id: 'local', x: 0, y: 0, z: 0, alive: true },
        remotePlayers: groundRemoteMap,
        cops: [],
        traffic: [],
      });
      assert.equal(ab.projectiles.length, 0, 'banana must trigger and be consumed against remotePlayers Map');

      // Flying cop_heli inside Map must NOT consume ground banana
      const flyingRemoteMap = new Map([
        ['heli1', { id: 'heli1', x: 100, y: 12, z: 100, radius: 2.5, alive: true, flying: true }],
      ]);
      ab.projectiles.push({
        id: 2,
        type: 'banana',
        ownerId: 'local',
        ownerGraceTimer: 0,
        armTimer: 0,
        grounded: true,
        x: 100,
        y: 0.4,
        z: 100,
        vx: 0,
        vy: 0,
        vz: 0,
        radius: 1.5,
        ttl: 10,
      });
      ab.updateProjectiles(0.016, {
        world,
        localPlayer: { id: 'local', x: 0, y: 0, z: 0, alive: true },
        remotePlayers: flyingRemoteMap,
        cops: [],
        traffic: [],
      });
      assert.equal(ab.projectiles.length, 1, 'Flying remote in Map must not trigger ground banana');
    },
  },
  {
    id: 'T5-ADV-18',
    tier: 5,
    feature: 'F7+F5',
    name: 'Security: Disabled enabledItems Rejected on ability_event (AbilitySystem, LAN WS, Cloud MQTT) Without Blocking cop_missile',
    async run() {
      const mods = await loadModules();
      // 1. AbilitySystem.spawnNetworkAbilityEvent
      const world = new mods.world.World(42, 'city', {});
      const baseSettings = mods.config.createDefaultSettings();
      baseSettings.enabledItems.tactical_nuke = false;
      baseSettings.enabledItems.homing_rocket = false;
      const ab = new mods.abilities.AbilitySystem(baseSettings);

      ab.spawnNetworkAbilityEvent(
        { abilityId: 'tactical_nuke', eventId: 'dis-nuke', playerId: 'att', x: 50, y: 0, z: 50, targetX: 50, targetZ: 50 },
        { world, localPlayer: { id: 'victim', x: 50, y: 0, z: 50, alive: true } }
      );
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'rpg_rocket', eventId: 'dis-rpg', playerId: 'att', x: 50, y: 0, z: 50, angle: 0 },
        { world, localPlayer: { id: 'victim', x: 50, y: 0, z: 50, alive: true } }
      );
      assert.equal(ab.projectiles.filter((p) => p.type === 'tactical_nuke' || p.type === 'rpg_rocket').length, 0, 'Disabled tactical_nuke and rpg_rocket alias must not spawn');

      ab.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', sourceUnit: 'tank', playerId: 'cop1', x: 10, y: 2, z: 10, angle: 0, speed: 90 },
        { world, localPlayer: { id: 'victim', x: 50, y: 0, z: 50, alive: true } }
      );
      assert.equal(ab.projectiles.filter((p) => p.type === 'cop_missile').length, 1, 'Valid cop_missile must NOT be blocked when enabledItems omits cop_missile');

      // 2. LAN WS server.mjs
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { enabledItems: { tactical_nuke: false } } });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: created.code, profile: { name: 'Guest', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          await guest.waitFor((m) => m.type === 'room_joined');

          guest.send({ type: 'ability_event', event: { abilityId: 'tactical_nuke', x: 0, y: 0, z: 0 } });
          const copP = host.waitFor((m) => m.type === 'ability_event' && m.event?.abilityId === 'cop_missile');
          guest.send({ type: 'ability_event', event: { abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 } });
          const copEv = await copP;
          assert.equal(copEv.event.abilityId, 'cop_missile');
          const leakedNuke = host.drainMessages().some((m) => m.type === 'ability_event' && m.event?.abilityId === 'tactical_nuke');
          assert.equal(leakedNuke, false, 'LAN server must drop disabled tactical_nuke ability_event');
        } finally {
          host.close();
          guest.close();
        }
      });

      // 3. Cloud MQTT MultiplayerClient
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', ready: true }, { enabledItems: { tactical_nuke: false } });
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'CloudGuest', playerRole: 'cop', copVehicleId: 'cop_tank', ready: true });
          await gjP;

          const seenAbilities = [];
          host.on('ability_event', (ev) => seenAbilities.push(ev.abilityId));
          const copP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'cop_missile') res(ev); }));
          guest.sendAbilityEvent({ abilityId: 'tactical_nuke', x: 0, y: 0, z: 0 });
          guest._publishCloud(hj.code, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'ability_event', playerId: guest.playerId, event: { abilityId: 'tactical_nuke', x: 1, y: 0, z: 1 } },
          });
          guest.sendAbilityEvent({ abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 });
          await copP;
          assert.equal(seenAbilities.includes('tactical_nuke'), false, 'Cloud MQTT must not relay disabled tactical_nuke');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-19',
    tier: 5,
    feature: 'F2+F5',
    name: 'Remote mega_giant <-> shrunk Mid-Blend Scale Snap Guard & Unscaled Remote Visual Fallback',
    async run() {
      const mods = await loadModules();
      const h = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });

      // mega -> shrunk mid-blend snapScale=1.8 must resolve to ~0.55, not 0.99
      h.sim.syncRemotePlayers([{ id: 'r1', x: 0, y: 0, z: 0, scale: 3.68, activeBuffs: { mega: true } }], 'local');
      h.sim.syncRemotePlayers([{ id: 'r1', x: 0, y: 0, z: 0, scale: 1.8, activeBuffs: { shrunk: true } }], 'local');
      const rp = h.sim.remotePlayers.find((p) => p.id === 'r1');
      assert.ok(Math.abs(rp.scale - 0.55) < 0.05, `Expected ~0.55 during mega->shrunk transition, got ${rp.scale}`);

      // shrunk -> mega mid-blend snapScale=0.9 must resolve to ~2.3, not 2.07 or 1.265
      h.sim.syncRemotePlayers([{ id: 'r1', x: 0, y: 0, z: 0, scale: 0.9, activeBuffs: { mega: true } }], 'local');
      const rp2 = h.sim.remotePlayers.find((p) => p.id === 'r1');
      assert.ok(Math.abs(rp2.scale - 2.3) < 0.08, `Expected ~2.3 during shrunk->mega transition, got ${rp2.scale}`);

      // Remote entity in emitPlayerVisuals missing explicit .scale must still apply megaScaleFactor
      const bNorm = makeMockBatcher();
      const bMega = makeMockBatcher();
      mods.models.emitPlayerVisuals(bNorm, { id: 'r2', isLocal: false, vehicleId: 'sedan', x: 0, y: 0, z: 0, angle: 0, alive: true }, 0);
      mods.models.emitPlayerVisuals(bMega, { id: 'r2', isLocal: false, vehicleId: 'sedan', x: 0, y: 0, z: 0, angle: 0, megaTimer: 5, megaScaleFactor: 2.3, alive: true }, 0);
      const maxNorm = Math.max(...bNorm.boxes.map((b) => Math.max(b.sx, b.sy, b.sz)));
      const maxMega = Math.max(...bMega.boxes.map((b) => Math.max(b.sx, b.sy, b.sz)));
      assert.ok(Math.abs(maxMega / maxNorm - 2.3) < 0.05, `Unscaled remote mega visual must scale 2.3x (got ${(maxMega / maxNorm).toFixed(3)})`);
    },
  },
  {
    id: 'T5-ADV-20',
    tier: 5,
    feature: 'F4',
    name: 'cop_tank POV Barrel Turret Alignment, 3rd-Person Ramp Turret/Muzzle Alignment & POV Camera Pitch',
    async run() {
      const mods = await loadModules();
      // 1. POV barrel respects turretAngle when turretAngle !== angle
      const povBatch = {
        povMode: true,
        povFocusId: 'p1',
        boxes: [],
        addBox(x, y, z, sx, sy, sz, color, yaw, pitch, roll) {
          this.boxes.push({ x, y, z, sx, sy, sz, color, yaw, pitch, roll });
        },
        addTexturedCard() {},
      };
      mods.models.emitPlayerVisuals(
        povBatch,
        { id: 'p1', isLocal: true, playerRole: 'cop', copVehicleId: 'cop_tank', x: 0, y: 0, z: 0, angle: 0, turretAngle: Math.PI / 2, alive: true },
        0
      );
      const barrelTip = povBatch.boxes[povBatch.boxes.length - 1];
      assert.ok(Math.abs(barrelTip.yaw - Math.PI / 2) < 0.05, `POV tank barrel yaw must track turretAngle (got ${barrelTip.yaw})`);
      assert.ok(barrelTip.x > 3.0, `POV tank barrel tip must extend east (+X) when turretAngle=PI/2 (got x=${barrelTip.x})`);

      // 2. 3rd-person pitched hull with sideways turret must NOT pitch +1.2m sideways & muzzle spawn must match
      const hTank = await createSimHarness({ playerRole: 'cop', copVehicleId: 'cop_tank', civilianOnlyAi: true, trafficDensity: 0 });
      const tank = hTank.sim.localPlayer;
      tank.x = 100;
      tank.y = 4;
      tank.z = 100;
      tank.vy = 0;
      tank.angle = 0;
      tank.turretAngle = Math.PI / 2;
      tank.pitch = 0.30;
      const batch3p = makeMockBatcher();
      mods.models.emitPlayerVisuals(batch3p, tank, 0);
      const muzzleBox = batch3p.boxes.find((b) => Math.abs(b.sx - 0.48) < 0.02 && Math.abs(b.sz - 0.46) < 0.02 && b.color === '#18181b');
      assert.ok(muzzleBox, 'Expected 3rd-person tank muzzle box');
      const expectedY = 4 + 1.86 * Math.cos(0.30);
      assert.ok(Math.abs(muzzleBox.y - expectedY) < 0.08, `Sideways tank turret on pitched hull must not skew vertically (got ${muzzleBox.y.toFixed(3)}, expected ${expectedY.toFixed(3)})`);

      const shot = hTank.abilities.fireCopMissile(tank, { world: hTank.world, cops: [], traffic: [], localPlayer: tank, remotePlayers: [] });
      assert.equal(shot.used, true);
      assert.ok(Math.abs(shot.projectile.y - muzzleBox.y) < 0.12, `Tank missile spawn Y (${shot.projectile.y.toFixed(3)}) must match transformed turret muzzle Y (${muzzleBox.y.toFixed(3)})`);

      // 3. Renderer3D POV camera pitch tracks focusEntity.pitch even when vy === 0
      const mockR = new mods.renderer3d.Renderer3D(null);
      mockR.resize(800, 600, 1);
      mockR.setCamera({ id: 'p1', x: 0, y: 4, z: 0, vx: 0, vy: 0, vz: 30, angle: 0, pitch: 0.30 }, 'pov', 0.016, 1, { povFov: 78 });
      assert.ok(mockR.povPitch > 0.2, `POV camera must pitch upward on nose-up ramp even when vy=0 (got povPitch=${mockR.povPitch})`);
    },
  },
  {
    id: 'T5-ADV-21',
    tier: 5,
    feature: 'F7',
    name: 'Security: player_state Coordinates, Velocities & Angles Clamped Over LAN WS & Cloud MQTT',
    async run() {
      // 1. LAN WS server.mjs
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: created.code, profile: { name: 'Guest' } });
          await guest.waitFor((m) => m.type === 'room_joined');

          const stP = host.waitFor((m) => m.type === 'player_state');
          guest.send({
            type: 'player_state',
            state: { x: 1e30, y: 1e30, z: -1e30, vx: 1e30, vy: -1e30, vz: 1e30, speed: 1e30, angle: 1e30, turretAngle: -1e30 },
          });
          const stMsg = await stP;
          const st = stMsg.state;
          assert.ok(st.x <= 5000 && st.z >= -5000 && st.y <= 1000, `LAN player_state coords must be bounded (x=${st.x}, y=${st.y}, z=${st.z})`);
          assert.ok(Math.abs(st.vx) <= 400 && Math.abs(st.vy) <= 400 && Math.abs(st.vz) <= 400 && Math.abs(st.speed) <= 400, 'LAN player_state velocities/speed must be bounded <= 400');
          assert.ok(Math.abs(st.angle) <= 1000 && Math.abs(st.turretAngle) <= 1000, 'LAN player_state angles must be bounded <= 1000');
        } finally {
          host.close();
          guest.close();
        }
      });

      // 2. Cloud MQTT MultiplayerClient
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'CloudGuest', ready: true });
          await gjP;

          const cloudStP = new Promise((res) => host.on('player_state', res));
          guest._sendRaw({
            type: 'player_state',
            state: { x: 1e30, y: 1e30, z: -1e30, vx: 1e30, vy: -1e30, vz: 1e30, speed: 1e30, angle: 1e30, turretAngle: -1e30 },
          });
          const st = await cloudStP;
          assert.ok(st.x <= 5000 && st.z >= -5000 && st.y <= 1000, `Cloud player_state coords must be bounded (x=${st.x}, y=${st.y}, z=${st.z})`);
          assert.ok(Math.abs(st.vx) <= 400 && Math.abs(st.vy) <= 400 && Math.abs(st.vz) <= 400 && Math.abs(st.speed) <= 400, 'Cloud player_state velocities/speed must be bounded <= 400');
          assert.ok(Math.abs(st.angle) <= 1000 && Math.abs(st.turretAngle) <= 1000, 'Cloud player_state angles must be bounded <= 1000');
          const rawStP = new Promise((res) => host.on('player_state', res));
          guest._publishCloud(hj.code, {
            env: 'peer',
            from: guest.playerId,
            msg: {
              type: 'player_state',
              playerId: guest.playerId,
              state: { x: -1e30, y: -1e30, z: 1e30, vx: -1e30, vy: 1e30, vz: -1e30, speed: -1e30, angle: -1e30, turretAngle: 1e30 },
            },
          });
          const rawSt = await rawStP;
          assert.ok(rawSt.x >= -5000 && rawSt.y >= -200 && rawSt.z <= 5000, 'Cloud inbound must clamp raw peer player_state coords');
          assert.ok(Math.abs(rawSt.vx) <= 400 && Math.abs(rawSt.speed) <= 400 && Math.abs(rawSt.angle) <= 1000, 'Cloud inbound must clamp raw peer player_state vel/angle');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-22',
    tier: 5,
    feature: 'F5',
    name: 'BUG-17: Bobomb Direct-Impact Collision Against remotePlayers (Array & Map) & Rival localPlayer',
    async run() {
      const mods = await loadModules();
      const world = new mods.world.World(42, 'city', {});
      const ab = new mods.abilities.AbilitySystem();

      const makeBomb = (id, ownerId, age = 0.2) => ({
        id,
        type: 'bobomb',
        kind: 'bobomb',
        abilityId: 'bomb_toss',
        ownerId,
        ownerName: 'Attacker',
        ownerRef: null,
        x: 100,
        y: 0.6,
        z: 100,
        vx: 0,
        vy: 0,
        vz: 0,
        angle: 0,
        radius: 1.4,
        blastRadius: 13,
        powerMult: 1.0,
        maxPlayerDamage: 22,
        fuseTimer: 2.0,
        ttl: 2.5,
        age,
      });

      // 1. Array remotePlayers (with null/dead/flying entries skipped, grounded rival hit)
      ab.projectiles.push(makeBomb(1, 'att', 0.2));
      ab.updateProjectiles(0.016, {
        world,
        localPlayer: { id: 'att', x: 100, y: 0, z: 100, radius: 2.0, alive: true },
        remotePlayers: [
          null,
          { id: 'dead', x: 100, y: 0, z: 100, radius: 2.0, alive: false },
          { id: 'heli', x: 100, y: 0, z: 100, radius: 2.0, alive: true, flying: true },
          { id: 'high', x: 100, y: 8.0, z: 100, radius: 2.0, alive: true, flying: false },
          { id: 'rival1', x: 101.2, y: 0, z: 100, radius: 1.8, alive: true, flying: false },
        ],
        cops: [],
        traffic: [],
      });
      assert.equal(ab.projectiles.length, 0, 'Bobomb at age >= 0.14 must detonate on direct impact with Array remotePlayer');

      // 2. Map remotePlayers
      ab.projectiles.push(makeBomb(2, 'att', 0.2));
      ab.updateProjectiles(0.016, {
        world,
        localPlayer: { id: 'att', x: 0, y: 0, z: 0, radius: 2.0, alive: true },
        remotePlayers: new Map([
          ['rivalMap', { id: 'rivalMap', x: 100.5, y: 0, z: 100.5, radius: 1.8, alive: true, flying: false }],
        ]),
        cops: [],
        traffic: [],
      });
      assert.equal(ab.projectiles.length, 0, 'Bobomb at age >= 0.14 must detonate on direct impact with Map remotePlayer');

      // 3. Rival localPlayer (non-owner)
      ab.projectiles.push(makeBomb(3, 'att', 0.2));
      const victimLocal = { id: 'victim', x: 100, y: 0, z: 100, radius: 2.0, hp: 100, maxHp: 100, alive: true, flying: false };
      ab.updateProjectiles(0.016, {
        world,
        localPlayer: victimLocal,
        remotePlayers: [],
        cops: [],
        traffic: [],
      });
      assert.equal(ab.projectiles.length, 0, 'Bobomb at age >= 0.14 must detonate on direct impact with rival localPlayer');
      assert.ok(victimLocal.hp < 100, 'Bobomb direct-impact detonation must damage rival localPlayer');

      // 4. Vertical separation > 3.2m, flying, and age < 0.14 must NOT detonate early
      ab.projectiles.push(makeBomb(4, 'att', 0.05));
      ab.updateProjectiles(0.016, {
        world,
        localPlayer: { id: 'victim', x: 100, y: 0, z: 100, radius: 2.0, alive: true },
        remotePlayers: [],
        cops: [],
        traffic: [],
      });
      assert.equal(ab.projectiles.length, 1, 'Bobomb with age < 0.14 must not prematurely detonate on launch');

      ab.projectiles[0].age = 0.25;
      ab.updateProjectiles(0.016, {
        world,
        localPlayer: { id: 'victimHigh', x: 100, y: 8.5, z: 100, radius: 2.0, alive: true },
        remotePlayers: [{ id: 'flyer', x: 100, y: 0, z: 100, radius: 2.5, alive: true, flying: true }],
        cops: [],
        traffic: [],
      });
      assert.equal(ab.projectiles.length, 1, 'Bobomb must respect vertical separation (yd <= 3.2) and !flying');
    },
  },
  {
    id: 'T5-ADV-23',
    tier: 5,
    feature: 'F7',
    name: 'BUG-18: LAN WS & Cloud MQTT Clamp hp <= maxHp and Upper Bounds on survivalTime, score, copsWrecked',
    async run() {
      // 1. LAN WS server.mjs
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: created.code, profile: { name: 'Guest' } });
          await guest.waitFor((m) => m.type === 'room_joined');

          const stP = host.waitFor((m) => m.type === 'player_state');
          guest.send({
            type: 'player_state',
            state: { hp: 5000, maxHp: 100, survivalTime: 1e308, score: 1e308, copsWrecked: 1e308 },
          });
          const stMsg = await stP;
          assert.ok(stMsg.state.hp <= stMsg.state.maxHp, `LAN player_state hp (${stMsg.state.hp}) must be <= maxHp (${stMsg.state.maxHp})`);
          assert.ok(stMsg.state.survivalTime <= 86400, `LAN player_state survivalTime must be <= 86400 (got ${stMsg.state.survivalTime})`);
          assert.ok(stMsg.state.score <= 10000000, `LAN player_state score must be <= 10000000 (got ${stMsg.state.score})`);
          assert.ok(stMsg.state.copsWrecked <= 100000, `LAN player_state copsWrecked must be <= 100000 (got ${stMsg.state.copsWrecked})`);

          const cdP = guest.waitFor((m) => m.type === 'match_countdown');
          host.send({ type: 'start_match', seed: 123456 });
          await cdP;

          const elimP = host.waitFor((m) => m.type === 'player_eliminated');
          guest.send({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 1e308, score: 1e308, copsWrecked: 1e308 });
          const elim = await elimP;
          assert.ok(elim.survivalTime <= 86400, `LAN player_eliminated survivalTime must be <= 86400 (got ${elim.survivalTime})`);
          const gStand = elim.standings.find((p) => p.playerId === elim.playerId);
          assert.ok(gStand && gStand.survivalTime <= 86400 && gStand.score <= 10000000 && gStand.copsWrecked <= 100000, 'LAN standings must bound survivalTime, score, and copsWrecked');
        } finally {
          host.close();
          guest.close();
        }
      });

      // 2. Cloud MQTT MultiplayerClient
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'CloudGuest', ready: true });
          await gjP;

          const peerStP = new Promise((res) => host.on('player_state', res));
          guest._publishCloud(hj.code, {
            env: 'peer',
            from: guest.playerId,
            msg: {
              type: 'player_state',
              playerId: guest.playerId,
              state: { hp: 5000, maxHp: 100, survivalTime: 1e308, score: 1e308, copsWrecked: 1e308 },
            },
          });
          const st = await peerStP;
          assert.ok(st.hp <= st.maxHp, `Cloud player_state hp (${st.hp}) must be <= maxHp (${st.maxHp})`);
          assert.ok(st.survivalTime <= 86400, `Cloud player_state survivalTime must be <= 86400 (got ${st.survivalTime})`);
          assert.ok(st.score <= 10000000, `Cloud player_state score must be <= 10000000 (got ${st.score})`);
          assert.ok(st.copsWrecked <= 100000, `Cloud player_state copsWrecked must be <= 100000 (got ${st.copsWrecked})`);

          const cdP = new Promise((res) => guest.on('match_countdown', res));
          host.startMatch(123456);
          await cdP;

          const elimP = new Promise((res) => host.on('player_eliminated', res));
          guest._sendRaw({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 1e308, score: 1e308, copsWrecked: 1e308 });
          const elim = await elimP;
          assert.ok(elim.survivalTime <= 86400, `Cloud player_eliminated survivalTime must be <= 86400 (got ${elim.survivalTime})`);
          const gStand = elim.standings.find((p) => p.playerId === elim.playerId);
          assert.ok(gStand && gStand.survivalTime <= 86400 && gStand.score <= 10000000 && gStand.copsWrecked <= 100000, 'Cloud standings must bound survivalTime, score, and copsWrecked');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-24',
    tier: 5,
    feature: 'F4',
    name: 'BUG-19: fireCopMissile Roll Matches emitPlayerVisuals driftRoll Under Active steerInput/drifting & Arbitrary player.roll (3rd-Person & POV)',
    async run() {
      const mods = await loadModules();
      // 1. 3rd-person tank with active steerInput + drifting and arbitrary stale player.roll
      const h3p = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        cameraMode: 'smashy',
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const tank = h3p.sim.localPlayer;
      tank.x = 100;
      tank.y = 4;
      tank.z = 100;
      tank.angle = 0;
      tank.turretAngle = Math.PI / 2;
      tank.pitch = 0;
      tank.steerInput = 1;
      tank.drifting = true;
      tank.roll = 0.35;

      const batch3p = makeMockBatcher();
      mods.models.emitPlayerVisuals(batch3p, tank, 0);
      const muzzle3p = batch3p.boxes.find((b) => Math.abs(b.sx - 0.48) < 0.02 && Math.abs(b.sz - 0.46) < 0.02 && b.color === '#18181b');
      assert.ok(muzzle3p, 'Expected 3rd-person tank muzzle box');

      const shot3p = h3p.abilities.fireCopMissile(tank, { world: h3p.world, cops: [], traffic: [], localPlayer: tank, remotePlayers: [] });
      assert.equal(shot3p.used, true);
      const dy3p = Math.abs(shot3p.projectile.y - muzzle3p.y);
      assert.ok(dy3p < 0.15, `3rd-person shot Y (${shot3p.projectile.y.toFixed(3)}) must match muzzle Y (${muzzle3p.y.toFixed(3)}) within 0.15m (got ${dy3p.toFixed(3)})`);

      // 2. POV tank with active steerInput + drifting and arbitrary player.roll
      const hPov = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        cameraMode: 'pov',
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const tankPov = hPov.sim.localPlayer;
      tankPov.x = 100;
      tankPov.y = 4;
      tankPov.z = 100;
      tankPov.angle = 0;
      tankPov.turretAngle = Math.PI / 2;
      tankPov.pitch = 0;
      tankPov.steerInput = 1;
      tankPov.drifting = true;
      tankPov.roll = 0.35;

      const povBatch = {
        povMode: true,
        povFocusId: tankPov.id,
        boxes: [],
        addBox(x, y, z, sx, sy, sz, color, ry = 0, rx = 0, rz = 0) {
          this.boxes.push({ x, y, z, sx, sy, sz, color, ry, rx, rz });
        },
        addTexturedCard() {},
      };
      mods.models.emitPlayerVisuals(povBatch, tankPov, 0);
      const muzzlePov = povBatch.boxes.find((b) => Math.abs(b.sx - 0.48) < 0.02 && Math.abs(b.sz - 0.32) < 0.02 && b.color === '#18181b');
      assert.ok(muzzlePov, 'Expected POV tank muzzle box');

      const shotPov = hPov.abilities.fireCopMissile(tankPov, { world: hPov.world, cops: [], traffic: [], localPlayer: tankPov, remotePlayers: [] });
      assert.equal(shotPov.used, true);
      const dyPov = Math.abs(shotPov.projectile.y - muzzlePov.y);
      assert.ok(dyPov < 0.15, `POV shot Y (${shotPov.projectile.y.toFixed(3)}) must match POV muzzle Y (${muzzlePov.y.toFixed(3)}) within 0.15m (got ${dyPov.toFixed(3)})`);
    },
  },
  {
    id: 'T5-ADV-25',
    tier: 5,
    feature: 'F5',
    name: 'BUG-20: triggerSugarBox Respects enabledItems.sugar_rush === false & useHeldItem Rejects Mid-Match Disabled Items',
    async run() {
      const mods = await loadModules();
      const world = new mods.world.World(42, 'city', {});
      const settings = mods.config.createDefaultSettings();
      settings.enabledItems.sugar_rush = false;
      const ab = new mods.abilities.AbilitySystem(settings);

      // 1. Empty slot triggerSugarBox must not grant sugar_rush roulette/forcedResultId
      const p1 = { id: 'p1', x: 0, y: 0, z: 0, angle: 0, alive: true, items: ab.createPlayerItemState() };
      const resEmpty = ab.triggerSugarBox(p1, { world });
      assert.equal(resEmpty, false, 'triggerSugarBox must return false when sugar_rush is disabled');
      assert.equal(p1.items.forcedResultId, null);
      assert.equal(p1.items.rouletteTimer, 0);

      // 2. Holding another item: triggerSugarBox must not grant Sugar Surge timer
      p1.items.heldItem = 'star_power';
      p1.items.charges = 1;
      const resHolding = ab.triggerSugarBox(p1, { world });
      assert.equal(resHolding, false, 'triggerSugarBox must not grant surge when sugar_rush is disabled');
      assert.equal(p1.items.sugarTimer, 0);
      assert.ok(!p1.sugarActive);

      // 3. Mid-roulette disable: forcedResultId = sugar_rush must not lock sugar_rush after disable
      const settings2 = mods.config.createDefaultSettings();
      const ab2 = new mods.abilities.AbilitySystem(settings2);
      const p2 = { id: 'p2', x: 0, y: 0, z: 0, angle: 0, alive: true, items: ab2.createPlayerItemState() };
      const rStart = ab2.triggerSugarBox(p2, { world });
      assert.equal(rStart.mode, 'roulette');
      ab2.updateSettings({ enabledItems: { ...settings2.enabledItems, sugar_rush: false } });
      ab2.updatePlayerItemState(p2, 1.0, { world });
      assert.notEqual(p2.items.heldItem, 'sugar_rush', 'Mid-roulette disable must prevent forcedResultId from locking disabled sugar_rush');

      // 4. Mid-match disable of already-held tactical_nuke & homing_rocket: useHeldItem must reject locally
      const p3 = { id: 'p3', x: 0, y: 0, z: 0, angle: 0, alive: true, items: ab2.createPlayerItemState() };
      p3.items.heldItem = 'tactical_nuke';
      p3.items.charges = 1;
      ab2.updateSettings({ enabledItems: { ...ab2.settings.enabledItems, tactical_nuke: false, homing_rocket: false } });
      const usedNuke = ab2.useHeldItem(p3, { world, cops: [{ id: 'c1', x: 20, y: 0, z: 20, alive: true }], traffic: [] });
      assert.equal(usedNuke.used, false, 'useHeldItem must reject held tactical_nuke disabled mid-match');
      assert.equal(ab2.projectiles.length, 0);

      p3.items.heldItem = 'homing_rocket';
      p3.items.charges = 1;
      const usedRpg = ab2.useHeldItem(p3, { world, cops: [], traffic: [] });
      assert.equal(usedRpg.used, false, 'useHeldItem must reject held homing_rocket disabled mid-match');
      assert.equal(ab2.projectiles.length, 0);
    },
  },
  {
    id: 'T5-ADV-26',
    tier: 5,
    feature: 'F5',
    name: 'BUG-21: Mid-Match Item Disable Clears Held Slot in useHeldItem, updatePlayerItemState & triggerItemBox Without Bricking Pickups',
    async run() {
      const mods = await loadModules();
      const world = new mods.world.World(42, 'city', {});

      // Path 1: useHeldItem returns { used: false, reason: 'disabled', abilityId: 'tactical_nuke' } AND clears slot so triggerItemBox succeeds
      const s1 = mods.config.createDefaultSettings();
      const ab1 = new mods.abilities.AbilitySystem(s1);
      const p1 = { id: 'p1', x: 0, y: 0, z: 0, angle: 0, alive: true, items: ab1.createPlayerItemState(), heldItemId: 'tactical_nuke' };
      p1.items.heldItem = 'tactical_nuke';
      p1.items.charges = 1;
      ab1.updateSettings({ enabledItems: { ...s1.enabledItems, tactical_nuke: false } });
      const res1 = ab1.useHeldItem(p1, { world, cops: [{ id: 'c1', x: 20, y: 0, z: 20, alive: true }], traffic: [] });
      assert.deepEqual(res1, { used: false, reason: 'disabled', abilityId: 'tactical_nuke' });
      assert.equal(p1.items.heldItem, null, 'useHeldItem must clear disabled heldItem');
      assert.equal(p1.items.charges, 0, 'useHeldItem must reset charges on disabled heldItem');
      assert.equal(p1.heldItemId, null, 'useHeldItem must clear player.heldItemId on disabled heldItem');
      assert.equal(ab1.triggerItemBox(p1), true, 'triggerItemBox must return true after useHeldItem clears disabled item');
      ab1.updatePlayerItemState(p1, 1.5, { world });
      assert.ok(p1.items.heldItem && p1.items.heldItem !== 'tactical_nuke', 'Roulette must lock a new enabled item after unbricking');

      // Path 2: updatePlayerItemState clears disabled heldItem even if player never pressed Fire first
      const s2 = mods.config.createDefaultSettings();
      const ab2 = new mods.abilities.AbilitySystem(s2);
      const p2 = { id: 'p2', x: 0, y: 0, z: 0, angle: 0, alive: true, items: ab2.createPlayerItemState(), heldItemId: 'tactical_nuke' };
      p2.items.heldItem = 'tactical_nuke';
      p2.items.charges = 1;
      ab2.updateSettings({ enabledItems: { ...s2.enabledItems, tactical_nuke: false } });
      ab2.updatePlayerItemState(p2, 0.1, { world });
      assert.equal(p2.items.heldItem, null, 'updatePlayerItemState must clear disabled heldItem');
      assert.equal(p2.items.charges, 0, 'updatePlayerItemState must reset charges on disabled heldItem');
      assert.equal(p2.heldItemId, null, 'updatePlayerItemState must clear player.heldItemId');
      assert.equal(ab2.triggerItemBox(p2), true, 'triggerItemBox must return true after updatePlayerItemState clears disabled item');

      // Path 3: direct triggerItemBox call without prior tick or Fire clears disabled heldItem and starts roulette
      const s3 = mods.config.createDefaultSettings();
      const ab3 = new mods.abilities.AbilitySystem(s3);
      const p3 = { id: 'p3', x: 0, y: 0, z: 0, angle: 0, alive: true, items: ab3.createPlayerItemState(), heldItemId: 'tactical_nuke' };
      p3.items.heldItem = 'tactical_nuke';
      p3.items.charges = 1;
      ab3.updateSettings({ enabledItems: { ...s3.enabledItems, tactical_nuke: false } });
      assert.equal(ab3.triggerItemBox(p3), true, 'triggerItemBox must clear disabled heldItem and start a fresh spin');
      assert.equal(p3.items.heldItem, null);
      assert.equal(p3.items.charges, 0);
      assert.equal(p3.heldItemId, null);
    },
  },
  {
    id: 'T5-ADV-27',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-22: Non-Heli Cop (cop_tank) Cannot Spoof flying: true & y: 12 Across LAN, Cloud & Simulation',
    async run() {
      const mods = await loadModules();

      // 1. LAN server.mjs enforces flying === false & ground-bounded y on cop_tank while keeping cop_heli flying: true
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'HeliHost', playerRole: 'cop', copVehicleId: 'cop_heli' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: created.code, profile: { name: 'TankSpoof', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          await guest.waitFor((m) => m.type === 'room_joined');

          const spoofP = host.waitFor((m) => m.type === 'player_state' && m.playerId !== created.playerId);
          guest.send({
            type: 'player_state',
            state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: true, y: 12, x: 0, z: 20, groundY: 0 },
          });
          const spoofSt = await spoofP;
          assert.equal(spoofSt.state.copVehicleId, 'cop_tank');
          assert.equal(spoofSt.state.flying, false, 'server.mjs must force flying=false for cop_tank');
          assert.ok(spoofSt.state.y <= 2, `server.mjs must bound spoofed cop_tank hover y (got ${spoofSt.state.y})`);

          const heliP = guest.waitFor((m) => m.type === 'player_state' && m.playerId === created.playerId);
          host.send({
            type: 'player_state',
            state: { playerRole: 'cop', copVehicleId: 'cop_heli', flying: true, y: 12, x: 10, z: 10 },
          });
          const heliSt = await heliP;
          assert.equal(heliSt.state.flying, true, 'server.mjs must preserve flying=true for cop_heli');
          assert.equal(heliSt.state.y, 12);
        } finally {
          host.close();
          guest.close();
        }
      });

      // 2. MultiplayerClient._sanitizeRemotePlayerState
      const client = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
      client.roomState = {
        hostId: 'host_1',
        settings: mods.config.createDefaultRoomSettings(),
        players: [{ id: 'tank_1', playerRole: 'cop', copVehicleId: 'cop_tank' }],
      };
      const sanTank = client._sanitizeRemotePlayerState('tank_1', {
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        flying: true,
        y: 12,
        x: 0,
        z: 20,
        groundY: 0,
      });
      assert.equal(sanTank.flying, false, '_sanitizeRemotePlayerState must force flying=false for cop_tank');
      assert.ok(sanTank.y <= 2, `_sanitizeRemotePlayerState must reject spoofed cop_tank y=12 (got ${sanTank.y})`);

      // 3. Simulation.syncRemotePlayers + ground homing_rocket + applyPvPCollision
      const h = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
      const lp = h.sim.localPlayer;
      lp.x = 0;
      lp.y = 0;
      lp.z = 0;
      lp.angle = 0;
      lp.vx = 0;
      lp.vz = 0;

      h.sim.syncRemotePlayers(
        [{ id: 'tank_spoof', playerRole: 'cop', copVehicleId: 'cop_tank', flying: true, y: 12, x: 0, z: 20, hp: 220, maxHp: 220 }],
        lp.id
      );
      let rp = h.sim.remotePlayers.find((p) => p.id === 'tank_spoof');
      assert.ok(rp, 'Expected synced cop_tank remote player');
      assert.equal(rp.flying, false, 'Simulation.syncRemotePlayers must force flying=false for cop_tank');
      assert.ok(rp.y <= 2, `Simulation.syncRemotePlayers must not elevate cop_tank to y=12 (got ${rp.y})`);

      // Second snapshot also cannot elevate cop_tank
      h.sim.syncRemotePlayers(
        [{ id: 'tank_spoof', playerRole: 'cop', copVehicleId: 'cop_tank', flying: true, y: 12, x: 0, z: 20 }],
        lp.id
      );
      rp = h.sim.remotePlayers.find((p) => p.id === 'tank_spoof');
      assert.equal(rp.flying, false);
      assert.ok(rp.targetY <= 2);

      // Ground homing_rocket still hits spoofed cop_tank
      lp.items.heldItem = 'homing_rocket';
      lp.items.charges = 1;
      h.abilities.useHeldItem(lp, { world: h.world, cops: [], traffic: [], localPlayer: lp, remotePlayers: [rp] });
      let hitRocket = false;
      for (let f = 0; f < 35; f++) {
        h.abilities.updateProjectiles(1 / 60, {
          world: h.world,
          cops: [],
          traffic: [],
          localPlayer: lp,
          remotePlayers: [rp],
          onEvent: (ev) => {
            if (ev.type === 'explosion') hitRocket = true;
          },
        });
        if (hitRocket) break;
      }
      assert.equal(hitRocket, true, 'Ground homing_rocket must hit spoofed cop_tank');

      // applyPvPCollision() still interacts with spoofed cop_tank at same XZ
      lp.x = 0;
      lp.y = 0;
      lp.z = 19.5;
      lp.vz = 30;
      lp._pvpCooldown = 0;
      rp.x = 0;
      rp.z = 20;
      const impulses = h.sim.applyPvPCollision(lp, [rp]);
      assert.ok(impulses.length >= 1, 'applyPvPCollision must interact with spoofed cop_tank at same XZ');
    },
  },
  {
    id: 'T5-ADV-28',
    tier: 5,
    feature: 'F7+F5',
    name: 'BUG-23: Runner & Wrong-Vehicle Cops Cannot Spoof cop_missile or cop_siren_surge (LAN, Cloud MQTT & AbilitySystem)',
    async run() {
      const mods = await loadModules();

      // 1. LAN WS server.mjs
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const runner = await connectClient();
        const cruiser = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host', playerRole: 'cop', copVehicleId: 'cop_heli' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          runner.send({ type: 'join_room', code: created.code, profile: { name: 'RunnerSpoof', playerRole: 'runner' } });
          await runner.waitFor((m) => m.type === 'room_joined');
          cruiser.send({ type: 'join_room', code: created.code, profile: { name: 'Cruiser', playerRole: 'cop', copVehicleId: 'cop_cruiser' } });
          await cruiser.waitFor((m) => m.type === 'room_joined');

          // Runner spoofs cop_missile and cop_siren_surge -> must be dropped
          runner.send({ type: 'ability_event', event: { abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 } });
          runner.send({ type: 'ability_event', event: { abilityId: 'cop_siren_surge', x: 0, y: 0, z: 0, angle: 0 } });
          // Cruiser spoofs cop_missile -> must be dropped
          cruiser.send({ type: 'ability_event', event: { abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 } });
          // Heli spoofs cop_siren_surge -> must be dropped
          host.send({ type: 'ability_event', event: { abilityId: 'cop_siren_surge', x: 0, y: 0, z: 0, angle: 0 } });

          // Valid cop_siren_surge from cruiser acts as flush barrier
          const validSurgeP = host.waitFor((m) => m.type === 'ability_event' && m.event?.abilityId === 'cop_siren_surge');
          cruiser.send({ type: 'ability_event', event: { abilityId: 'cop_siren_surge', x: 1, y: 0, z: 1, angle: 0 } });
          const validSurge = await validSurgeP;
          assert.equal(validSurge.playerName, 'Cruiser');

          const drained = host.drainMessages();
          assert.equal(
            drained.some((m) => m.type === 'ability_event' && m.event?.abilityId === 'cop_missile'),
            false,
            'LAN server must drop cop_missile from runner and cop_cruiser'
          );
          assert.equal(
            runner.drainMessages().some((m) => m.type === 'ability_event' && m.playerId === created.playerId && m.event?.abilityId === 'cop_siren_surge'),
            false,
            'LAN server must drop cop_siren_surge from cop_heli'
          );
        } finally {
          host.close();
          runner.close();
          cruiser.close();
        }
      });

      // 2. Cloud MQTT MultiplayerClient
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const runner = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => runner.on('room_joined', res));
          await runner.joinRoom(hj.code, { name: 'CloudRunner', playerRole: 'runner', ready: true });
          await gjP;

          const seen = [];
          host.on('ability_event', (ev) => seen.push(ev.abilityId));

          runner.sendAbilityEvent({ abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 });
          runner.sendAbilityEvent({ abilityId: 'cop_siren_surge', x: 0, y: 0, z: 0, angle: 0 });
          runner._publishCloud(hj.code, {
            env: 'peer',
            from: runner.playerId,
            msg: { type: 'ability_event', playerId: runner.playerId, event: { abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 } },
          });
          runner._publishCloud(hj.code, {
            env: 'peer',
            from: runner.playerId,
            msg: { type: 'ability_event', playerId: runner.playerId, event: { abilityId: 'cop_siren_surge', x: 0, y: 0, z: 0, angle: 0 } },
          });

          const flushP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'homing_rocket') res(ev); }));
          runner.sendAbilityEvent({ abilityId: 'homing_rocket', x: 0, y: 1, z: 0, angle: 0 });
          await flushP;

          assert.equal(seen.includes('cop_missile'), false, 'Cloud MQTT must drop cop_missile from runner');
          assert.equal(seen.includes('cop_siren_surge'), false, 'Cloud MQTT must drop cop_siren_surge from runner');

          // Defense-in-depth: pvpEnabled === false drops pvp_bump
          host._cloudHostRoom.settings.lobbyRules.pvpEnabled = false;
          let bumped = false;
          host.on('pvp_bump', () => { bumped = true; });
          runner._publishCloud(hj.code, {
            env: 'peer',
            from: runner.playerId,
            msg: { type: 'pvp_bump', fromId: runner.playerId, targetId: hj.playerId, vx: 30, vy: 5, vz: 0 },
          });
          await new Promise((r) => setTimeout(r, 80));
          assert.equal(bumped, false, 'Cloud MQTT must drop pvp_bump when lobbyRules.pvpEnabled === false');
        } finally {
          host.disconnect();
          runner.disconnect();
        }
      });

      // 3. AbilitySystem.spawnNetworkAbilityEvent
      const world = new mods.world.World(42, 'city', {});
      const ab = new mods.abilities.AbilitySystem(mods.config.createDefaultSettings());
      const remotes = [
        { id: 'r1', playerRole: 'runner', copVehicleId: 'cop_heli', items: ab.createPlayerItemState(), activeBuffs: {} },
        { id: 'c_cruiser', playerRole: 'cop', copVehicleId: 'cop_cruiser', items: ab.createPlayerItemState(), activeBuffs: {} },
      ];
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', sourceUnit: 'tank', playerId: 'r1', x: 0, y: 2, z: 0, angle: 0 },
        { world, remotePlayers: remotes }
      );
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'cop_siren_surge', playerId: 'r1', x: 0, y: 0, z: 0, angle: 0 },
        { world, remotePlayers: remotes }
      );
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', sourceUnit: 'tank', playerId: 'c_cruiser', x: 0, y: 2, z: 0, angle: 0 },
        { world, remotePlayers: remotes }
      );
      assert.equal(ab.getProjectiles().length, 0, 'spawnNetworkAbilityEvent must spawn 0 projectiles for spoofed cop_missile');
      assert.ok(!remotes[0].boostActive, 'spawnNetworkAbilityEvent must not grant boost for runner cop_siren_surge');
    },
  },
  {
    id: 'T5-ADV-29',
    tier: 5,
    feature: 'F7',
    name: 'BUG-24: Spoofed survivalTime: 86400 Bounded by Match Elapsed Time in LAN & Cloud Host',
    async run() {
      const lanTask = withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const g1 = await connectClient();
        const g2 = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          g1.send({ type: 'join_room', code: created.code, profile: { name: 'G1' } });
          await g1.waitFor((m) => m.type === 'room_joined');
          g2.send({ type: 'join_room', code: created.code, profile: { name: 'G2' } });
          await g2.waitFor((m) => m.type === 'room_joined');

          const cdP = host.waitFor((m) => m.type === 'match_countdown');
          const startP = host.waitFor((m) => m.type === 'match_start');
          host.send({ type: 'start_match', seed: 123456 });
          await cdP;

          // Pre-live (countdown) spoofed survivalTime must clamp to 0
          const preStP = host.waitFor((m) => m.type === 'player_state');
          g1.send({ type: 'player_state', state: { survivalTime: 86400 } });
          const preSt = await preStP;
          assert.equal(preSt.state.survivalTime, 0, 'LAN player_state before match_start must clamp survivalTime to 0');

          const preElimP = host.waitFor((m) => m.type === 'player_eliminated');
          g1.send({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 86400 });
          const preElim = await preElimP;
          assert.equal(preElim.survivalTime, 0, 'LAN player_eliminated before match_start must clamp survivalTime to 0');

          // Wait for live match_start, then spoof 86400 immediately
          await startP;
          const liveStartMs = Date.now();
          const liveStP = host.waitFor((m) => m.type === 'player_state');
          g2.send({ type: 'player_state', state: { survivalTime: 86400 } });
          const liveSt = await liveStP;
          const elapsed1 = (Date.now() - liveStartMs) / 1000;
          assert.ok(
            liveSt.state.survivalTime <= elapsed1 + 2.5 && liveSt.state.survivalTime < 10,
            `LAN live player_state survivalTime must stay <= elapsed + 2.5 (got ${liveSt.state.survivalTime})`
          );

          const liveElimP = host.waitFor((m) => m.type === 'player_eliminated');
          g2.send({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 86400 });
          const liveElim = await liveElimP;
          const elapsed2 = (Date.now() - liveStartMs) / 1000;
          assert.ok(
            liveElim.survivalTime <= elapsed2 + 2.5 && liveElim.survivalTime < 10,
            `LAN player_eliminated survivalTime must stay <= elapsed + 2.5 (got ${liveElim.survivalTime})`
          );
          assert.ok(
            liveElim.standings.every((s) => s.survivalTime < 10),
            `LAN standings must not contain spoofed survivalTime (got ${JSON.stringify(liveElim.standings.map((s) => s.survivalTime))})`
          );
        } finally {
          host.close();
          g1.close();
          g2.close();
        }
      });

      const cloudTask = withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'CloudGuest', ready: true });
          await gjP;

          const startP = new Promise((res) => host.on('match_start', res));
          host.startMatch(654321);
          await startP;

          const liveStartMs = Date.now();
          const elimP = new Promise((res) => host.on('player_eliminated', res));
          guest._sendRaw({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 86400, score: 100, copsWrecked: 0 });
          const elim = await elimP;
          const elapsed = (Date.now() - liveStartMs) / 1000;
          assert.ok(
            elim.survivalTime <= elapsed + 2.5 && elim.survivalTime < 10,
            `Cloud host player_eliminated survivalTime must stay <= elapsed + 2.5 (got ${elim.survivalTime})`
          );
          assert.ok(
            elim.standings.every((s) => s.survivalTime < 10),
            `Cloud standings must not contain spoofed 86400 survivalTime`
          );
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });

      await Promise.all([lanTask, cloudTask]);
    },
  },
  {
    id: 'T5-ADV-30',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-25: Mid-Match player_state & update_profile Role/Vehicle Spoofing Blocked Across LAN & Cloud',
    async run() {
      const mods = await loadModules();

      // 1. LAN WS server.mjs
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const runner = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'HostTank', playerRole: 'cop', copVehicleId: 'cop_tank' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          runner.send({ type: 'join_room', code: created.code, profile: { name: 'RunnerSpoof', playerRole: 'runner', vehicleId: 'kart' } });
          const joined = await runner.waitFor((m) => m.type === 'room_joined');

          const cdP = runner.waitFor((m) => m.type === 'match_countdown');
          host.send({ type: 'start_match', seed: 112233 });
          await cdP;

          // Spoof player_state during active match
          const spoofStP = host.waitFor((m) => m.type === 'player_state' && m.playerId === joined.playerId);
          runner.send({
            type: 'player_state',
            state: { playerRole: 'cop', copVehicleId: 'cop_heli', flying: true, y: 12, x: 5, z: 15, groundY: 0 },
          });
          const spoofSt = await spoofStP;
          assert.equal(spoofSt.state.playerRole, 'runner', 'LAN must lock playerRole to runner during active match');
          assert.equal(spoofSt.state.flying, false, 'LAN must keep spoofed runner flying=false');
          assert.ok(spoofSt.state.y <= 2, `LAN must clamp spoofed runner hover y (got ${spoofSt.state.y})`);

          // Spoof update_profile mid-match -> room_state must keep playerRole === 'runner'
          host.drainMessages();
          const rsP = host.waitFor((m) => m.type === 'room_state' && m.state === 'countdown');
          runner.send({ type: 'update_profile', profile: { playerRole: 'cop', copVehicleId: 'cop_heli' } });
          const rs = await rsP;
          const runnerEntry = rs.players.find((p) => p.id === joined.playerId);
          assert.ok(runnerEntry, 'Expected runner entry in room_state');
          assert.equal(runnerEntry.playerRole, 'runner', 'LAN update_profile mid-match must not mutate playerRole to cop');

          // Spoofed cop_missile after update_profile must still be dropped
          runner.send({ type: 'ability_event', event: { abilityId: 'cop_missile', sourceUnit: 'heli', x: 0, y: 12, z: 0, angle: 0 } });
          const flushP = host.waitFor((m) => m.type === 'ability_event' && m.event?.abilityId === 'homing_rocket');
          runner.send({ type: 'ability_event', event: { abilityId: 'homing_rocket', x: 0, y: 1, z: 0, angle: 0 } });
          await flushP;
          assert.equal(
            host.drainMessages().some((m) => m.type === 'ability_event' && m.event?.abilityId === 'cop_missile'),
            false,
            'LAN must drop cop_missile after mid-match update_profile spoof'
          );

          // After return_to_lobby, legitimate role switch works again
          const rtlP = runner.waitFor((m) => m.type === 'return_to_lobby');
          host.send({ type: 'return_to_lobby' });
          await rtlP;
          const lobbyRsP = host.waitFor((m) => m.type === 'room_state' && m.players?.find((p) => p.id === joined.playerId)?.playerRole === 'cop');
          runner.send({ type: 'update_profile', profile: { playerRole: 'cop', copVehicleId: 'cop_tank' } });
          const lobbyRs = await lobbyRsP;
          assert.equal(lobbyRs.players.find((p) => p.id === joined.playerId)?.copVehicleId, 'cop_tank');
        } finally {
          host.close();
          runner.close();
        }
      });

      // 2. Cloud MQTT MultiplayerClient
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const runner = createCloudClient();
        const guest2 = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', playerRole: 'cop', copVehicleId: 'cop_tank', ready: true }, {});
          const hj = await hjP;
          const rjP = new Promise((res) => runner.on('room_joined', res));
          await runner.joinRoom(hj.code, { name: 'CloudRunner', playerRole: 'runner', ready: true });
          await rjP;
          const g2jP = new Promise((res) => guest2.on('room_joined', res));
          await guest2.joinRoom(hj.code, { name: 'CloudObserver', playerRole: 'runner', ready: true });
          await g2jP;

          const cdP = new Promise((res) => guest2.on('match_countdown', res));
          host.startMatch(445566);
          await cdP;

          // Runner spoofs player_state as cop_heli
          const peerStP = new Promise((res) => guest2.on('player_state', (s) => { if (s.id === runner.playerId) res(s); }));
          runner._publishCloud(hj.code, {
            env: 'peer',
            from: runner.playerId,
            msg: {
              type: 'player_state',
              playerId: runner.playerId,
              state: { playerRole: 'cop', copVehicleId: 'cop_heli', flying: true, y: 12, groundY: 0 },
            },
          });
          const peerSt = await peerStP;
          assert.equal(peerSt.playerRole, 'runner', 'Cloud _sanitizeRemotePlayerState must lock runner role mid-match');
          assert.equal(peerSt.flying, false, 'Cloud must keep spoofed runner flying=false');
          assert.ok(peerSt.y <= 2, `Cloud must clamp spoofed runner hover y (got ${peerSt.y})`);

          // Runner sends mid-match update_profile to host -> room_state & peer _isSenderAllowedAbility stay runner
          const rsP = new Promise((res) => guest2.on('room_state', res));
          runner._publishCloud(hj.code, {
            env: 'c2h',
            from: runner.playerId,
            cmd: { type: 'update_profile', profile: { playerRole: 'cop', copVehicleId: 'cop_heli' } },
          });
          const rs = await rsP;
          assert.equal(
            rs.players.find((p) => p.id === runner.playerId)?.playerRole,
            'runner',
            'Cloud update_profile mid-match must not mutate roster playerRole'
          );

          const seenG2 = [];
          guest2.on('ability_event', (ev) => seenG2.push(ev));
          runner._publishCloud(hj.code, {
            env: 'peer',
            from: runner.playerId,
            msg: {
              type: 'ability_event',
              playerId: runner.playerId,
              event: { abilityId: 'cop_missile', sourceUnit: 'heli', x: 0, y: 12, z: 0, angle: 0 },
            },
          });
          const flushP = new Promise((res) => guest2.on('ability_event', (ev) => { if (ev.abilityId === 'homing_rocket') res(ev); }));
          runner.sendAbilityEvent({ abilityId: 'homing_rocket', x: 0, y: 1, z: 0, angle: 0 });
          await flushP;
          assert.equal(
            seenG2.some((ev) => ev.abilityId === 'cop_missile'),
            false,
            'Cloud peer must reject cop_missile from runner after mid-match update_profile spoof'
          );
        } finally {
          host.disconnect();
          runner.disconnect();
          guest2.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-31',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-26: Non-Flying Hover Bypass (vy=0.1, groundY=12, Sustained Flat Hover) Clamped While Legitimate Ramp Jumps Work',
    async run() {
      const mods = await loadModules();

      // 1. LAN WS server.mjs
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const tank = await connectClient();
        const tankJump = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          tank.send({ type: 'join_room', code: created.code, profile: { name: 'Tank', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          const tJoin = await tank.waitFor((m) => m.type === 'room_joined');
          tankJump.send({ type: 'join_room', code: created.code, profile: { name: 'TankJump', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          const tjJoin = await tankJump.waitFor((m) => m.type === 'room_joined');

          // 1a: vy = 0.1 hover at y = 12 caught immediately
          const p1 = host.waitFor((m) => m.type === 'player_state' && m.playerId === tJoin.playerId);
          tank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 12, vy: 0.1, groundY: 0 } });
          const m1 = await p1;
          assert.ok(m1.state.y <= 2, `LAN must clamp cop_tank vy=0.1 hover immediately (got y=${m1.state.y})`);

          // 1b: spoofed groundY = 12 clamped to <= 6.0 and y clamped
          const p2 = host.waitFor((m) => m.type === 'player_state' && m.playerId === tJoin.playerId);
          tank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 12, vy: 0, groundY: 12 } });
          const m2 = await p2;
          assert.ok(m2.state.groundY <= 6.0, `LAN must bound !isFlying groundY <= 6.0 (got ${m2.state.groundY})`);
          assert.ok(m2.state.y <= 6.0, `LAN must clamp groundY=12 hover y <= 6.0 (got ${m2.state.y})`);

          // 1c: sustained flat hover even with vy = 2.0 clamped after consecutive flat frames
          let lastFlatY = 12;
          for (let i = 0; i < 3; i++) {
            const pf = host.waitFor((m) => m.type === 'player_state' && m.playerId === tJoin.playerId);
            tank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 12, vy: 2.0, groundY: 0 } });
            const mf = await pf;
            lastFlatY = mf.state.y;
          }
          assert.ok(lastFlatY <= 2, `LAN must clamp sustained flat vy=2.0 hover at y=12 (got ${lastFlatY})`);

          // 1d: legitimate ramp jump arc (ascending vy >= 1.5, then descending vy <= -1.5) preserved on non-hovering player
          const r1P = host.waitFor((m) => m.type === 'player_state' && m.playerId === tjJoin.playerId);
          tankJump.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 5.5, vy: 12.0, groundY: 0 } });
          const r1 = await r1P;
          assert.equal(r1.state.y, 5.5, 'LAN must allow legitimate ascending ramp jump');
          const r2P = host.waitFor((m) => m.type === 'player_state' && m.playerId === tjJoin.playerId);
          tankJump.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 7.4, vy: 8.2, groundY: 0 } });
          const r2 = await r2P;
          assert.equal(r2.state.y, 7.4, 'LAN must allow continued ascending ramp jump');
          const r3P = host.waitFor((m) => m.type === 'player_state' && m.playerId === tjJoin.playerId);
          tankJump.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 6.1, vy: -7.5, groundY: 0 } });
          const r3 = await r3P;
          assert.equal(r3.state.y, 6.1, 'LAN must allow descending ramp jump');
        } finally {
          host.close();
          tank.close();
          tankJump.close();
        }
      });

      // 2. Cloud MultiplayerClient._sanitizeRemotePlayerState
      const client = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
      client.roomState = {
        hostId: 'h1',
        settings: mods.config.createDefaultRoomSettings(),
        players: [
          { id: 'tank_c', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'tank_cj', playerRole: 'cop', copVehicleId: 'cop_tank' },
        ],
      };
      const c1 = client._sanitizeRemotePlayerState('tank_c', { flying: false, y: 12, vy: 0.1, groundY: 0 });
      assert.ok(c1.y <= 2, `Cloud must clamp vy=0.1 hover immediately (got ${c1.y})`);
      const c2 = client._sanitizeRemotePlayerState('tank_c', { flying: false, y: 12, vy: 0, groundY: 12 });
      assert.ok(c2.groundY <= 6.0 && c2.y <= 6.0, `Cloud must bound groundY=12 (got groundY=${c2.groundY}, y=${c2.y})`);
      let cFlat = 12;
      for (let i = 0; i < 3; i++) {
        cFlat = client._sanitizeRemotePlayerState('tank_c', { flying: false, y: 12, vy: 2.0, groundY: 0 }).y;
      }
      assert.ok(cFlat <= 2, `Cloud must clamp sustained flat vy=2.0 hover (got ${cFlat})`);
      const cJump1 = client._sanitizeRemotePlayerState('tank_cj', { flying: false, y: 5.5, vy: 12.0, groundY: 0 });
      const cJump2 = client._sanitizeRemotePlayerState('tank_cj', { flying: false, y: 7.4, vy: 8.2, groundY: 0 });
      assert.equal(cJump1.y, 5.5);
      assert.equal(cJump2.y, 7.4);

      // 3. Simulation.syncRemotePlayers + homing_rocket + applyPvPCollision
      const h = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
      const lp = h.sim.localPlayer;
      lp.x = 0;
      lp.y = 0;
      lp.z = 0;
      lp.angle = 0;
      lp.vx = 0;
      lp.vz = 0;

      // vy=0.1 and groundY=12 clamped to world ground (0)
      h.sim.syncRemotePlayers([{ id: 'tank_h', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 12, vy: 0.1, groundY: 12, x: 0, z: 20, hp: 220, maxHp: 220 }], lp.id);
      let rp = h.sim.remotePlayers.find((p) => p.id === 'tank_h');
      assert.ok(rp.y <= 2 && rp.groundY <= 6.0, `Simulation must clamp vy=0.1 & groundY=12 (y=${rp.y}, groundY=${rp.groundY})`);

      // Sustained flat vy=2.0 hover clamped by frame 3
      for (let i = 0; i < 3; i++) {
        h.sim.syncRemotePlayers([{ id: 'tank_h', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 12, vy: 2.0, groundY: 12, x: 0, z: 20 }], lp.id);
      }
      rp = h.sim.remotePlayers.find((p) => p.id === 'tank_h');
      assert.ok(rp.y <= 2 && rp.targetY <= 2, `Simulation must clamp sustained flat vy=2.0 hover (y=${rp.y}, targetY=${rp.targetY})`);

      // Ground homing_rocket hits clamped cop_tank
      lp.items.heldItem = 'homing_rocket';
      lp.items.charges = 1;
      h.abilities.useHeldItem(lp, { world: h.world, cops: [], traffic: [], localPlayer: lp, remotePlayers: [rp] });
      let hitRocket = false;
      for (let f = 0; f < 35; f++) {
        h.abilities.updateProjectiles(1 / 60, {
          world: h.world,
          cops: [],
          traffic: [],
          localPlayer: lp,
          remotePlayers: [rp],
          onEvent: (ev) => { if (ev.type === 'explosion') hitRocket = true; },
        });
        if (hitRocket) break;
      }
      assert.equal(hitRocket, true, 'Ground homing_rocket must hit hover-clamped cop_tank');

      // applyPvPCollision interacts with clamped cop_tank
      lp.x = 0;
      lp.y = 0;
      lp.z = 19.5;
      lp.vz = 30;
      lp._pvpCooldown = 0;
      rp.x = 0;
      rp.z = 20;
      assert.ok(h.sim.applyPvPCollision(lp, [rp]).length >= 1, 'applyPvPCollision must hit hover-clamped cop_tank');

      // Legitimate ramp jump in syncRemotePlayers works
      h.sim.syncRemotePlayers([{ id: 'tank_j', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 5.5, vy: 12.0, x: 10, z: 10 }], lp.id);
      h.sim.syncRemotePlayers([{ id: 'tank_j', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 7.4, vy: 8.2, x: 10, z: 12 }], lp.id);
      const rpj = h.sim.remotePlayers.find((p) => p.id === 'tank_j');
      assert.equal(rpj.targetY, 7.4, 'Simulation.syncRemotePlayers must preserve legitimate ascending ramp jump');
    },
  },
  {
    id: 'T5-ADV-32',
    tier: 5,
    feature: 'F7+F5',
    name: 'BUG-27: Cloud MQTT Non-Member env:peer Packets & Unknown Sender ability_event Fail Closed',
    async run() {
      const mods = await loadModules();

      // 1. Cloud MQTT room drops env: 'peer' packets from non-members (on both Host & Guest)
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'CloudGuest', playerRole: 'runner', ready: true });
          await gjP;

          const rogueAbilitiesHost = [];
          const rogueAbilitiesGuest = [];
          const rogueStatesHost = [];
          host.on('ability_event', (ev) => rogueAbilitiesHost.push(ev));
          guest.on('ability_event', (ev) => rogueAbilitiesGuest.push(ev));
          host.on('player_state', (st) => { if (st.id === 'rogue_nonmember_999') rogueStatesHost.push(st); });

          const topic = `smashykart/v2/room/${hj.code}`;
          broker.publishRaw(topic, {
            env: 'peer',
            from: 'rogue_nonmember_999',
            msg: {
              type: 'player_state',
              playerId: 'rogue_nonmember_999',
              state: { playerRole: 'cop', copVehicleId: 'cop_tank', x: 0, y: 0, z: 0 },
            },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: 'rogue_nonmember_999',
            msg: {
              type: 'ability_event',
              playerId: 'rogue_nonmember_999',
              event: { abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 },
            },
          });

          // Flush barrier from legitimate room member
          const flushHostP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'homing_rocket') res(ev); }));
          guest.sendAbilityEvent({ abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 });
          await flushHostP;
          await new Promise((r) => setTimeout(r, 40));

          assert.equal(rogueStatesHost.length, 0, 'Cloud host must drop env:peer player_state from non-member');
          assert.equal(
            rogueAbilitiesHost.some((ev) => ev.abilityId === 'cop_missile' || ev.playerId === 'rogue_nonmember_999'),
            false,
            'Cloud host must drop env:peer cop_missile from non-member'
          );
          assert.equal(
            rogueAbilitiesGuest.some((ev) => ev.abilityId === 'cop_missile' || ev.playerId === 'rogue_nonmember_999'),
            false,
            'Cloud guest must drop env:peer cop_missile from non-member'
          );

          // 2. _isSenderAllowedAbility fails closed for unknown sender when roomState is active
          assert.equal(
            guest._isSenderAllowedAbility('rogue_nonmember_999', 'cop_missile', false),
            false,
            '_isSenderAllowedAbility must fail closed for unknown sender cop_missile'
          );
          assert.equal(
            guest._isSenderAllowedAbility('rogue_nonmember_999', 'cop_siren_surge', false),
            false,
            '_isSenderAllowedAbility must fail closed for unknown sender cop_siren_surge'
          );
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });

      // 3. AbilitySystem.spawnNetworkAbilityEvent fails closed for unknown ownerId in party mode
      const world = new mods.world.World(42, 'city', {});
      const ab = new mods.abilities.AbilitySystem(mods.config.createDefaultSettings());
      const remotes = [
        { id: 'valid_tank', playerRole: 'cop', copVehicleId: 'cop_tank', items: ab.createPlayerItemState(), activeBuffs: {} },
      ];
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', sourceUnit: 'tank', playerId: 'rogue_nonmember_999', x: 0, y: 2, z: 0, angle: 0 },
        { world, isParty: true, remotePlayers: remotes }
      );
      assert.equal(ab.getProjectiles().length, 0, 'spawnNetworkAbilityEvent must spawn 0 projectiles for unknown ownerId in party mode');

      // Valid known cop_tank in remotePlayers still spawns cleanly
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', sourceUnit: 'tank', playerId: 'valid_tank', x: 0, y: 2, z: 0, angle: 0 },
        { world, isParty: true, remotePlayers: remotes }
      );
      assert.equal(ab.getProjectiles().filter((p) => p.type === 'cop_missile').length, 1, 'spawnNetworkAbilityEvent must allow known cop_tank in remotePlayers');
    },
  },
  {
    id: 'T5-ADV-33',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-28: Oscillating y, Anti-Gravity vy < 0, Timeout Latch & Blip Immunity vs Real Simulation Ramp Apex',
    async run() {
      const mods = await loadModules();

      // 1. LAN WS: oscillating y, rising y with vy < 0, and hoverClamped latch + 300ms grounded release
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const oscTank = await connectClient();
        const antiTank = await connectClient();
        const latchTank = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');

          oscTank.send({ type: 'join_room', code: created.code, profile: { name: 'Osc', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          const oJoin = await oscTank.waitFor((m) => m.type === 'room_joined');

          antiTank.send({ type: 'join_room', code: created.code, profile: { name: 'Anti', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          const aJoin = await antiTank.waitFor((m) => m.type === 'room_joined');

          latchTank.send({ type: 'join_room', code: created.code, profile: { name: 'Latch', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          const lJoin = await latchTank.waitFor((m) => m.type === 'room_joined');

          // 1a. Oscillating y (12.0 <-> 12.3, vy = ±2.0) clamped
          let oscLastY = 12;
          for (let i = 0; i < 8; i++) {
            const y = i % 2 === 0 ? 12.0 : 12.3;
            const vy = i % 2 === 0 ? 2.0 : -2.0;
            const p = host.waitFor((m) => m.type === 'player_state' && m.playerId === oJoin.playerId);
            oscTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y, vy, groundY: 0 } });
            oscLastY = (await p).state.y;
          }
          assert.ok(oscLastY <= 2, `LAN must clamp oscillating y (12.0<->12.3, vy=±2.0) (got ${oscLastY})`);

          // 1b. Rising y while claiming vy = -2.0 clamped
          let antiLastY = 12;
          for (let i = 0; i < 6; i++) {
            const p = host.waitFor((m) => m.type === 'player_state' && m.playerId === aJoin.playerId);
            antiTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 12.0 + i * 0.05, vy: -2.0, groundY: 0 } });
            antiLastY = (await p).state.y;
          }
          assert.ok(antiLastY <= 2, `LAN must clamp rising y with vy=-2.0 (got ${antiLastY})`);

          // 1c. Latch persistence: once clamped, cannot re-hover immediately, cannot clear via y=5.5/vy=12 or 1-frame y=2.0/y=0 blip; only clears after >=300ms grounded
          const pClamp = host.waitFor((m) => m.type === 'player_state' && m.playerId === lJoin.playerId);
          latchTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 12, vy: 0.1, groundY: 0 } });
          assert.ok((await pClamp).state.y <= 2);

          const pRehover = host.waitFor((m) => m.type === 'player_state' && m.playerId === lJoin.playerId);
          latchTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 5.5, vy: 12.0, groundY: 0 } });
          assert.equal((await pRehover).state.y, 0, 'LAN latched tank must not unlatch on y=5.5 vy=12.0');

          // 1-frame y=2.0 blip and y=0.0 blip (<300ms) must NOT unlatch
          const pBlip2 = host.waitFor((m) => m.type === 'player_state' && m.playerId === lJoin.playerId);
          latchTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 2.0, vy: 0, groundY: 0 } });
          assert.equal((await pBlip2).state.y, 0, 'LAN latched tank must clamp y=2.0 blip');

          const pBlip0 = host.waitFor((m) => m.type === 'player_state' && m.playerId === lJoin.playerId);
          latchTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 0.0, vy: 0, groundY: 0 } });
          await pBlip0;
          const pAfterBlip0 = host.waitFor((m) => m.type === 'player_state' && m.playerId === lJoin.playerId);
          latchTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 6.0, vy: 12.0, groundY: 0 } });
          assert.equal((await pAfterBlip0).state.y, 0, 'LAN latched tank must not unlatch after single-frame y=0 blip');

          // Continuous >=300ms grounded DOES unlatch so legitimate jump works again
          const pG1 = host.waitFor((m) => m.type === 'player_state' && m.playerId === lJoin.playerId);
          latchTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 0.2, vy: 0, groundY: 0 } });
          await pG1;
          await new Promise((r) => setTimeout(r, 320));
          const pG2 = host.waitFor((m) => m.type === 'player_state' && m.playerId === lJoin.playerId);
          latchTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 0.0, vy: 0, groundY: 0 } });
          await pG2;
          const pUnlatched = host.waitFor((m) => m.type === 'player_state' && m.playerId === lJoin.playerId);
          latchTank.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 5.5, vy: 12.0, groundY: 0 } });
          assert.equal((await pUnlatched).state.y, 5.5, 'LAN tank must unlatch after >=300ms continuous grounded');
        } finally {
          host.close();
          oscTank.close();
          antiTank.close();
          latchTank.close();
        }
      });

      // 2. Cloud MultiplayerClient._sanitizeRemotePlayerState
      const client = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
      client.roomState = {
        hostId: 'h1',
        settings: mods.config.createDefaultRoomSettings(),
        players: [
          { id: 'c_osc', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'c_anti', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'c_to', playerRole: 'cop', copVehicleId: 'cop_tank' },
        ],
      };
      let cOscY = 12;
      for (let i = 0; i < 8; i++) {
        cOscY = client._sanitizeRemotePlayerState('c_osc', {
          flying: false,
          y: i % 2 === 0 ? 12.0 : 12.3,
          vy: i % 2 === 0 ? 2.0 : -2.0,
          groundY: 0,
        }).y;
      }
      assert.ok(cOscY <= 2, `Cloud must clamp oscillating y (got ${cOscY})`);

      let cAntiY = 12;
      for (let i = 0; i < 6; i++) {
        cAntiY = client._sanitizeRemotePlayerState('c_anti', {
          flying: false,
          y: 12.0 + i * 0.05,
          vy: -2.0,
          groundY: 0,
        }).y;
      }
      assert.ok(cAntiY <= 2, `Cloud must clamp rising y with vy=-2.0 (got ${cAntiY})`);

      // Simulate post-2500ms timeout latch
      client._sanitizeRemotePlayerState('c_to', { flying: false, y: 5.5, vy: 12.0, groundY: 0 });
      client._remoteAirborneState.get('c_to').airborneSince = Date.now() - 2700;
      const cTimedOut = client._sanitizeRemotePlayerState('c_to', { flying: false, y: 12.0, vy: 5.0, groundY: 0 });
      assert.equal(cTimedOut.y, 0, 'Cloud must clamp on >2500ms airborne timeout');
      const cAfterTimeout = client._sanitizeRemotePlayerState('c_to', { flying: false, y: 12.0, vy: 5.0, groundY: 0 });
      assert.equal(cAfterTimeout.y, 0, 'Cloud must keep hoverClamped latched after timeout');

      // 3. Simulation.syncRemotePlayers + homing_rocket + applyPvPCollision against oscillating/anti-gravity tank
      const h = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
      const lp = h.sim.localPlayer;
      lp.x = 0;
      lp.y = 0;
      lp.z = 0;
      lp.angle = 0;
      lp.vx = 0;
      lp.vz = 0;

      for (let i = 0; i < 12; i++) {
        h.sim.syncRemotePlayers(
          [{ id: 'sim_osc', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: i % 2 === 0 ? 12.0 : 12.3, vy: i % 2 === 0 ? 2.0 : -2.0, groundY: 0, x: 0, z: 20, hp: 220, maxHp: 220, sentAt: i + 1 }],
          lp.id
        );
      }
      const rpOsc = h.sim.remotePlayers.find((p) => p.id === 'sim_osc');
      assert.ok(rpOsc.y <= 2 && rpOsc.targetY <= 2, `Simulation must clamp oscillating tank (y=${rpOsc.y}, targetY=${rpOsc.targetY})`);

      lp.items.heldItem = 'homing_rocket';
      lp.items.charges = 1;
      h.abilities.useHeldItem(lp, { world: h.world, cops: [], traffic: [], localPlayer: lp, remotePlayers: [rpOsc] });
      let hitRocket = false;
      for (let f = 0; f < 35; f++) {
        h.abilities.updateProjectiles(1 / 60, {
          world: h.world,
          cops: [],
          traffic: [],
          localPlayer: lp,
          remotePlayers: [rpOsc],
          onEvent: (ev) => { if (ev.type === 'explosion') hitRocket = true; },
        });
        if (hitRocket) break;
      }
      assert.equal(hitRocket, true, 'Ground homing_rocket must hit oscillating-hover-clamped cop_tank');

      lp.x = 0;
      lp.y = 0;
      lp.z = 19.5;
      lp.vz = 30;
      lp._pvpCooldown = 0;
      rpOsc.x = 0;
      rpOsc.z = 20;
      assert.ok(h.sim.applyPvPCollision(lp, [rpOsc]).length >= 1, 'applyPvPCollision must hit oscillating-hover-clamped cop_tank');

      // 4. Real Simulation F1 ramp jump apex (3.6m ramp) must NOT snap across Sim, Cloud, and LAN
      const hF1 = await createSimHarness({ playerRole: 'runner', vehicleId: 'f1', civilianOnlyAi: true, trafficDensity: 0, biome: 'city' });
      const f1 = hF1.sim.localPlayer;
      f1.x = 0;
      f1.z = 38;
      f1.y = 0;
      f1.angle = 0;
      f1.vx = 0;
      f1.vz = 52;
      f1.speed = 52;

      const hSimRecv = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
      const cloudJumpClient = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
      cloudJumpClient.roomState = {
        hostId: 'h1',
        settings: mods.config.createDefaultRoomSettings(),
        players: [{ id: 'f1_real', playerRole: 'runner', vehicleId: 'f1' }],
      };

      let sawApex = 0;
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const racer = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          racer.send({ type: 'join_room', code: created.code, profile: { name: 'F1', playerRole: 'runner', vehicleId: 'f1' } });
          const rJoin = await racer.waitFor((m) => m.type === 'room_joined');

          for (let f = 0; f < 85; f++) {
            hF1.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (f + 1) / 60);
            const snap = {
              id: 'f1_real',
              playerRole: 'runner',
              vehicleId: 'f1',
              flying: false,
              x: f1.x,
              y: f1.y,
              z: f1.z,
              vx: f1.vx,
              vy: f1.vy,
              vz: f1.vz,
              groundY: f1.groundY,
              sentAt: f + 1,
            };
            hSimRecv.sim.syncRemotePlayers([snap], hSimRecv.sim.localPlayer.id);
            const rp = hSimRecv.sim.remotePlayers.find((p) => p.id === 'f1_real');
            const cSan = cloudJumpClient._sanitizeRemotePlayerState('f1_real', snap);
            racer.send({ type: 'player_state', state: snap });
            const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId)).state;

            if (f1.y > f1.groundY + 2.0 && Math.abs(f1.vy) < 1.5) sawApex++;
            assert.ok(Math.abs(rp.targetY - f1.y) < 0.05, `Real ramp jump Sim snap at f=${f}: trueY=${f1.y}, targetY=${rp.targetY}`);
            assert.ok(Math.abs(cSan.y - f1.y) < 0.05, `Real ramp jump Cloud snap at f=${f}: trueY=${f1.y}, cloudY=${cSan.y}`);
            assert.ok(Math.abs(lSan.y - f1.y) < 0.05, `Real ramp jump LAN snap at f=${f}: trueY=${f1.y}, lanY=${lSan.y}`);
          }
        } finally {
          host.close();
          racer.close();
        }
      });
      assert.ok(sawApex >= 2, `Expected real F1 ramp jump to traverse apex frames (sawApex=${sawApex})`);
    },
  },
  {
    id: 'T5-ADV-34',
    tier: 5,
    feature: 'F7+F5',
    name: 'BUG-29: Room-Authoritative abilityTuning Ceiling in spawnNetworkAbilityEvent & Mid-Match join_room / Non-Participant Gating',
    async run() {
      const mods = await loadModules();
      const world = new mods.world.World(777123, 'city');

      // 1. Default room abilityTuning caps spoofed cop_missile, tactical_nuke, homing_rocket, bomb_toss, lightning_zap, super_horn, star_power, mega_giant, sugar_rush
      const defSettings = mods.config.createDefaultSettings();
      const abDef = new mods.abilities.AbilitySystem(defSettings);
      const remotes = [
        { id: 'cop_tank_1', playerRole: 'cop', copVehicleId: 'cop_tank', items: abDef.createPlayerItemState(), activeBuffs: {} },
        { id: 'runner_1', playerRole: 'runner', vehicleId: 'kart', items: abDef.createPlayerItemState(), activeBuffs: {} },
      ];

      abDef.spawnNetworkAbilityEvent(
        {
          abilityId: 'cop_missile',
          playerId: 'cop_tank_1',
          sourceUnit: 'tank',
          x: 0,
          y: 2,
          z: 0,
          angle: 0,
          vx: 299,
          vz: 0,
          speed: 300,
          turnRate: 30,
          blastRadius: 40,
          powerMult: 3.0,
          damage: 250,
        },
        { world, isParty: true, remotePlayers: remotes }
      );
      const cm = abDef.getProjectiles().find((p) => p.type === 'cop_missile');
      assert.ok(cm, 'Expected cop_missile to spawn');
      assert.equal(cm.damage, 36, `Default room cop_missile damage must cap to 36 (got ${cm.damage})`);
      assert.equal(cm.blastRadius, 5.8, `Default room cop_missile blastRadius must cap to 5.8 (got ${cm.blastRadius})`);
      assert.equal(cm.speed, 104, `Default room cop_missile speed must cap to 104 (got ${cm.speed})`);
      assert.equal(cm.turnRate, 1.15, `Default room cop_missile turnRate must cap to 1.15 (got ${cm.turnRate})`);
      assert.ok(Math.hypot(cm.vx, cm.vz) <= 104 + 1e-6, `Default room cop_missile velocity must cap to 104 (got ${Math.hypot(cm.vx, cm.vz)})`);

      abDef.spawnNetworkAbilityEvent(
        {
          abilityId: 'tactical_nuke',
          playerId: 'runner_1',
          targetId: 'cop_tank_1',
          x: 10,
          y: 0,
          z: 10,
          countdownMult: 0.4,
          radiusMult: 2.5,
          powerMult: 3.0,
          speedMult: 2.5,
        },
        { world, isParty: true, remotePlayers: remotes }
      );
      const nk = abDef.getProjectiles().find((p) => p.type === 'tactical_nuke');
      assert.ok(nk, 'Expected tactical_nuke to spawn');
      assert.equal(nk.countdown, 5.0, `Default room tactical_nuke countdown must stay 5.0s (got ${nk.countdown})`);
      assert.equal(nk.blastRadius, 65, `Default room tactical_nuke blastRadius must cap to 65 (got ${nk.blastRadius})`);
      assert.equal(nk.powerMult, 1.0, `Default room tactical_nuke powerMult must cap to 1.0 (got ${nk.powerMult})`);

      abDef.spawnNetworkAbilityEvent(
        { abilityId: 'homing_rocket', playerId: 'runner_1', x: 0, y: 1, z: 0, angle: 0, speedMult: 2.5, homingMult: 3.0, radiusMult: 2.5, powerMult: 3.0 },
        { world, isParty: true, remotePlayers: remotes }
      );
      const rk = abDef.getProjectiles().find((p) => p.type === 'rpg_rocket');
      assert.ok(rk && rk.speed === 104 && rk.blastRadius === 9.5 && rk.powerMult === 1.0);

      abDef.spawnNetworkAbilityEvent(
        { abilityId: 'bomb_toss', playerId: 'runner_1', x: 0, y: 1, z: 0, angle: 0, blastRadius: 40, fuseSec: 0.2, powerMult: 3.0, vx: 350, vz: 0 },
        { world, isParty: true, remotePlayers: remotes }
      );
      const bm = abDef.getProjectiles().find((p) => p.type === 'bobomb');
      assert.ok(bm && bm.blastRadius === 13.0 && bm.fuseTimer === 1.4 && bm.powerMult === 1.0 && Math.hypot(bm.vx, bm.vz) <= 88);

      abDef.spawnNetworkAbilityEvent(
        { abilityId: 'super_horn', playerId: 'runner_1', x: 0, y: 0, z: 0, radiusMult: 2.5, powerMult: 3.0, durationMult: 2.5 },
        { world, isParty: true, remotePlayers: remotes }
      );
      const sw = abDef.getProjectiles().find((p) => p.type === 'shockwave');
      assert.ok(sw && sw.maxRadius === 20.0 && Math.abs(sw.maxTtl - 0.45) < 1e-6);

      abDef.spawnNetworkAbilityEvent(
        { abilityId: 'mega_giant', playerId: 'runner_1', x: 0, y: 0, z: 0, scaleMult: 2.0, speedMult: 2.5, powerMult: 3.0, durationMult: 2.5 },
        { world, isParty: true, remotePlayers: remotes }
      );
      assert.ok(remotes[1].megaTimer === 9.0 && remotes[1].megaScaleFactor === 2.3 && remotes[1].megaPowerMult === 1.0);

      // 2. Per-vehicle R2 cop tuning (cop_tank boosted while cop_heli stays default) works across network
      const r2Settings = mods.config.createDefaultSettings();
      r2Settings.vehicleTuning.cops.perVehicle.cop_tank = {
        missileSpeedMult: 1.5,
        missileHomingMult: 1.8,
      };
      const abR2 = new mods.abilities.AbilitySystem(r2Settings);
      const r2Remotes = [
        { id: 'tank_r2', playerRole: 'cop', copVehicleId: 'cop_tank', items: abR2.createPlayerItemState(), activeBuffs: {} },
        { id: 'heli_r2', playerRole: 'cop', copVehicleId: 'cop_heli', items: abR2.createPlayerItemState(), activeBuffs: {} },
      ];
      abR2.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', playerId: 'tank_r2', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0, speed: 300, turnRate: 30 },
        { world, isParty: true, remotePlayers: r2Remotes }
      );
      abR2.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', playerId: 'heli_r2', sourceUnit: 'heli', x: 0, y: 11, z: 0, angle: 0, speed: 300, turnRate: 30 },
        { world, isParty: true, remotePlayers: r2Remotes }
      );
      const tankProj = abR2.getProjectiles().find((p) => p.ownerId === 'tank_r2');
      const heliProj = abR2.getProjectiles().find((p) => p.ownerId === 'heli_r2');
      assert.equal(tankProj.speed, 156, 'Per-vehicle R2 cop_tank missileSpeedMult=1.5 must allow speed=156');
      assert.ok(Math.abs(tankProj.turnRate - 1.15 * 1.8) < 1e-6);
      assert.equal(heliProj.speed, 104, 'Per-vehicle cop_heli without override must stay capped at 104');

      // 3. LAN WS mid-match join_room rejection & non-participant packet gating
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const r1 = await connectClient();
        const late = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host', playerRole: 'runner' }, settings: { destructibleBuildingsEnabled: true } });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          r1.send({ type: 'join_room', code: created.code, profile: { name: 'R1', playerRole: 'runner' } });
          await r1.waitFor((m) => m.type === 'room_joined');

          const cdP = host.waitFor((m) => m.type === 'match_countdown');
          host.send({ type: 'start_match', seed: 987654 });
          await cdP;

          // Late joiner trying to join during countdown as cop_heli must get MATCH_IN_PROGRESS
          late.send({ type: 'join_room', code: created.code, profile: { name: 'LateHeli', playerRole: 'cop', copVehicleId: 'cop_heli' } });
          const lateErr = await late.waitFor((m) => m.type === 'error');
          assert.equal(lateErr.code, 'MATCH_IN_PROGRESS', `LAN mid-match join_room must fail with MATCH_IN_PROGRESS (got ${lateErr.code})`);

          // Late non-participant packets cannot enter room_state or fire abilities
          late.send({ type: 'player_state', state: { playerRole: 'cop', copVehicleId: 'cop_heli', flying: true, y: 12, x: 5, z: 5 } });
          late.send({ type: 'ability_event', event: { abilityId: 'cop_missile', sourceUnit: 'heli', x: 0, y: 12, z: 0, angle: 0 } });
          late.send({ type: 'pvp_bump', targetId: created.playerId, vx: 40, vy: 5, vz: 0 });
          late.send({ type: 'building_damage', buildingId: '0,0:b0', destroyed: true, damageFrac: 1 });

          // Flush barrier from legitimate participant r1
          const flushP = host.waitFor((m) => m.type === 'ability_event' && m.event?.abilityId === 'homing_rocket');
          r1.send({ type: 'ability_event', event: { abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 } });
          await flushP;

          const leaked = host.drainMessages();
          assert.equal(leaked.some((m) => m.type === 'player_state' && m.state?.name === 'LateHeli'), false);
          assert.equal(leaked.some((m) => m.type === 'ability_event' && m.event?.abilityId === 'cop_missile'), false);
          assert.equal(leaked.some((m) => m.type === 'pvp_bump'), false);
          assert.equal(leaked.some((m) => m.type === 'building_damage'), false);
        } finally {
          host.close();
          r1.close();
          late.close();
        }
      });

      // 4. Cloud MQTT mid-match join_room rejection & non-participant env:peer packet gating
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const r1 = createCloudClient();
        const late = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', playerRole: 'runner', ready: true }, { destructibleBuildingsEnabled: true });
          const hj = await hjP;
          const r1jP = new Promise((res) => r1.on('room_joined', res));
          await r1.joinRoom(hj.code, { name: 'CloudR1', playerRole: 'runner', ready: true });
          await r1jP;

          const cdP = new Promise((res) => r1.on('match_countdown', res));
          host.startMatch(112244);
          await cdP;

          const lateErrP = new Promise((res) => late.on('error', res));
          await late.joinRoom(hj.code, { name: 'LateCloudHeli', playerRole: 'cop', copVehicleId: 'cop_heli' });
          const lateErr = await lateErrP;
          assert.equal(lateErr.code, 'MATCH_IN_PROGRESS', `Cloud mid-match joinRoom must fail with MATCH_IN_PROGRESS (got ${lateErr.code})`);
          assert.equal(late.roomCode, null, 'Rejected Cloud late joiner must not hold roomCode');

          const seenHostStates = [];
          const seenHostAbilities = [];
          const seenR1Abilities = [];
          let seenBump = false;
          let seenBldg = false;
          host.on('player_state', (s) => seenHostStates.push(s));
          host.on('ability_event', (e) => seenHostAbilities.push(e));
          r1.on('ability_event', (e) => seenR1Abilities.push(e));
          host.on('pvp_bump', () => { seenBump = true; });
          host.on('building_damage', () => { seenBldg = true; });

          const topic = `smashykart/v2/room/${hj.code}`;
          broker.publishRaw(topic, {
            env: 'peer',
            from: late.playerId,
            msg: { type: 'player_state', playerId: late.playerId, state: { playerRole: 'cop', copVehicleId: 'cop_heli', flying: true, y: 12 } },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: late.playerId,
            msg: { type: 'ability_event', playerId: late.playerId, event: { abilityId: 'cop_missile', sourceUnit: 'heli', x: 0, y: 12, z: 0, angle: 0 } },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: late.playerId,
            msg: { type: 'pvp_bump', fromId: late.playerId, targetId: hj.playerId, vx: 30, vy: 5, vz: 0 },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: late.playerId,
            msg: { type: 'building_damage', playerId: late.playerId, buildingId: '0,0:b0', destroyed: true, damageFrac: 1 },
          });

          const flushP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'homing_rocket') res(ev); }));
          r1.sendAbilityEvent({ abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 });
          await flushP;

          assert.equal(seenHostStates.some((s) => s.id === late.playerId), false, 'Cloud host must drop non-participant player_state');
          assert.equal(seenHostAbilities.some((e) => e.abilityId === 'cop_missile'), false, 'Cloud host must drop non-participant cop_missile');
          assert.equal(seenR1Abilities.some((e) => e.abilityId === 'cop_missile'), false, 'Cloud participant must drop non-participant cop_missile');
          assert.equal(seenBump, false, 'Cloud host must drop non-participant pvp_bump');
          assert.equal(seenBldg, false, 'Cloud host must drop non-participant building_damage');
        } finally {
          host.disconnect();
          r1.disconnect();
          late.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-35',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-30: Full-Speed F1 (vz=58) Ramp Jump Across gravityMult=1.0 (~15m) & gravityMult=0.4 (~32.8m) Never Snaps at Apex or Descent',
    async run() {
      const mods = await loadModules();

      for (const gravMult of [1.0, 0.4]) {
        const hF1 = await createSimHarness({
          playerRole: 'runner',
          vehicleId: 'f1',
          civilianOnlyAi: true,
          trafficDensity: 0,
          biome: 'city',
          gravityMult: gravMult,
        });
        const f1 = hF1.sim.localPlayer;
        f1.x = 0;
        f1.z = 25;
        f1.y = 0;
        f1.angle = 0;
        f1.vx = 0;
        f1.vz = 58;
        f1.speed = 58;

        const hSimRecv = await createSimHarness({
          isParty: true,
          civilianOnlyAi: true,
          trafficDensity: 0,
          gravityMult: gravMult,
        });
        const cloudJumpClient = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        cloudJumpClient.roomState = {
          hostId: 'h1',
          settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
          players: [{ id: 'f1_real', playerRole: 'runner', vehicleId: 'f1' }],
        };

        let maxTrueY = 0;
        let sawApex = 0;
        let sawDescent = 0;
        const maxFrames = gravMult < 1 ? 300 : 140;

        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          const racer = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: gravMult } });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            racer.send({ type: 'join_room', code: created.code, profile: { name: 'F1', playerRole: 'runner', vehicleId: 'f1' } });
            const rJoin = await racer.waitFor((m) => m.type === 'room_joined');

            for (let f = 0; f < maxFrames; f++) {
              hF1.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (f + 1) / 60);
              if (f1.y > maxTrueY) maxTrueY = f1.y;
              if (f1.y > f1.groundY + 2.0 && Math.abs(f1.vy) < 1.5) sawApex++;
              if (f1.y > f1.groundY + 2.0 && f1.vy <= -1.5) sawDescent++;

              const snap = {
                id: 'f1_real',
                playerRole: 'runner',
                vehicleId: 'f1',
                flying: false,
                x: f1.x,
                y: f1.y,
                z: f1.z,
                vx: f1.vx,
                vy: f1.vy,
                vz: f1.vz,
                groundY: f1.groundY,
                sentAt: f + 1,
              };
              hSimRecv.sim.syncRemotePlayers([snap], hSimRecv.sim.localPlayer.id);
              const rp = hSimRecv.sim.remotePlayers.find((p) => p.id === 'f1_real');
              const cSan = cloudJumpClient._sanitizeRemotePlayerState('f1_real', snap);
              racer.send({ type: 'player_state', state: snap });
              const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId)).state;

              assert.ok(
                Math.abs(rp.targetY - f1.y) < 0.05,
                `F1 jump (grav=${gravMult}) Sim snap at f=${f}: trueY=${f1.y}, targetY=${rp.targetY}`
              );
              assert.ok(
                Math.abs(cSan.y - f1.y) < 0.05,
                `F1 jump (grav=${gravMult}) Cloud snap at f=${f}: trueY=${f1.y}, cloudY=${cSan.y}`
              );
              assert.ok(
                Math.abs(lSan.y - f1.y) < 0.05,
                `F1 jump (grav=${gravMult}) LAN snap at f=${f}: trueY=${f1.y}, lanY=${lSan.y}`
              );
            }
          } finally {
            host.close();
            racer.close();
          }
        });

        const minExpectedPeak = gravMult < 1 ? 30.0 : 14.0;
        assert.ok(maxTrueY >= minExpectedPeak, `Expected F1 ramp jump peak >= ${minExpectedPeak}m at grav=${gravMult} (got ${maxTrueY.toFixed(2)})`);
        assert.ok(sawApex >= 1, `Expected apex frames at grav=${gravMult} (got ${sawApex})`);
        assert.ok(sawDescent >= 5, `Expected descent frames at grav=${gravMult} (got ${sawDescent})`);
      }

      // Low-gravity wall-clock hang time (~4150ms) during ballistic descent must NOT false-clamp, while unlaunched hover & >6250ms timeout STILL clamp
      const lowGravClient = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
      lowGravClient.roomState = {
        hostId: 'h1',
        settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: 0.4 }),
        players: [
          { id: 'moon_ballistic', playerRole: 'runner', vehicleId: 'f1' },
          { id: 'moon_hover', playerRole: 'cop', copVehicleId: 'cop_tank' },
        ],
      };
      lowGravClient._sanitizeRemotePlayerState('moon_ballistic', { flying: false, y: 5.5, vy: 28.0, groundY: 0 });
      lowGravClient._sanitizeRemotePlayerState('moon_ballistic', { flying: false, y: 32.7, vy: 0.5, groundY: 0 });
      lowGravClient._remoteAirborneState.get('moon_ballistic').airborneSince = Date.now() - 4150;
      const moonDescent = lowGravClient._sanitizeRemotePlayerState('moon_ballistic', { flying: false, y: 32.0, vy: -8.0, groundY: 0 });
      assert.equal(moonDescent.y, 32.0, 'Low-gravity (0.4) ballistic descent at 4150ms must not clamp');

      lowGravClient._remoteAirborneState.get('moon_ballistic').airborneSince = Date.now() - 6400;
      const moonExpired = lowGravClient._sanitizeRemotePlayerState('moon_ballistic', { flying: false, y: 12.0, vy: -12.0, groundY: 0 });
      assert.equal(moonExpired.y, 0, 'Low-gravity (0.4) airborne past 6250ms ceiling must clamp');

      const moonHover = lowGravClient._sanitizeRemotePlayerState('moon_hover', { flying: false, y: 20.0, vy: 0.1, groundY: 0 });
      assert.ok(moonHover.y <= 2, `Low-gravity (0.4) unlaunched vy=0.1 hover must clamp immediately (got ${moonHover.y})`);
    },
  },
  {
    id: 'T5-ADV-36',
    tier: 5,
    feature: 'F7+F5+F6',
    name: 'BUG-31: Eliminated (alive:false) Participants Blocked from Abilities/Bumps/BuildingDamage & Teleported (>95m) Spatial ability_events Dropped',
    async run() {
      const mods = await loadModules();

      // 1. LAN WS: eliminated participant cannot relay cop_missile, super_horn, tactical_nuke, pvp_bump, or building_damage; alive sender >95m spatial ability_event dropped
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const deadCop = await connectClient();
        const aliveGuest = await connectClient();
        try {
          host.send({
            type: 'create_room',
            profile: { name: 'Host', playerRole: 'cop', copVehicleId: 'cop_heli' },
            settings: { destructibleBuildingsEnabled: true },
          });
          const created = await host.waitFor((m) => m.type === 'room_joined');

          deadCop.send({
            type: 'join_room',
            code: created.code,
            profile: { name: 'DeadCop', playerRole: 'cop', copVehicleId: 'cop_tank' },
          });
          const dJoin = await deadCop.waitFor((m) => m.type === 'room_joined');

          aliveGuest.send({
            type: 'join_room',
            code: created.code,
            profile: { name: 'AliveGuest', playerRole: 'runner' },
          });
          const aJoin = await aliveGuest.waitFor((m) => m.type === 'room_joined');

          const cdP = host.waitFor((m) => m.type === 'match_countdown');
          host.send({ type: 'start_match', seed: 13579 });
          await cdP;

          // Eliminate DeadCop
          const elimP = host.waitFor((m) => m.type === 'player_eliminated' && m.playerId === dJoin.playerId);
          deadCop.send({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 1 });
          await elimP;
          host.drainMessages();
          aliveGuest.drainMessages();

          // Eliminated DeadCop tries to fire abilities, pvp_bump, and building_damage
          deadCop.send({ type: 'ability_event', event: { abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 } });
          deadCop.send({ type: 'ability_event', event: { abilityId: 'super_horn', x: 0, y: 0, z: 0, angle: 0 } });
          deadCop.send({ type: 'ability_event', event: { abilityId: 'tactical_nuke', x: 0, y: 0, z: 0 } });
          deadCop.send({ type: 'pvp_bump', targetId: created.playerId, vx: 35, vy: 5, vz: 0, spinOut: 1.0 });
          deadCop.send({ type: 'building_damage', buildingId: '0,0:b0', destroyed: true, damageFrac: 1 });

          // AliveGuest reports pos (0,0) then sends teleported super_horn at (1500,1500), then legitimate homing_rocket at (2,2)
          const stP = host.waitFor((m) => m.type === 'player_state' && m.playerId === aJoin.playerId);
          aliveGuest.send({ type: 'player_state', state: { x: 0, y: 0, z: 0 } });
          await stP;
          aliveGuest.send({ type: 'ability_event', event: { abilityId: 'super_horn', x: 1500, y: 0, z: 1500, angle: 0 } });

          // Flush barrier from AliveGuest
          const flushHostP = host.waitFor((m) => m.type === 'ability_event' && m.playerId === aJoin.playerId && m.event?.abilityId === 'homing_rocket');
          aliveGuest.send({ type: 'ability_event', event: { abilityId: 'homing_rocket', x: 2, y: 0, z: 2, angle: 0 } });
          await flushHostP;

          const hostMsgs = host.drainMessages();
          assert.equal(hostMsgs.some((m) => m.playerId === dJoin.playerId && (m.type === 'ability_event' || m.type === 'building_damage')), false, 'LAN must drop eliminated participant ability_event & building_damage');
          assert.equal(hostMsgs.some((m) => m.type === 'pvp_bump' && m.fromId === dJoin.playerId), false, 'LAN must drop eliminated participant pvp_bump');
          assert.equal(hostMsgs.some((m) => m.type === 'ability_event' && m.playerId === aJoin.playerId && m.event?.abilityId === 'super_horn'), false, 'LAN must drop >95m teleported super_horn');
        } finally {
          host.close();
          deadCop.close();
          aliveGuest.close();
        }
      });

      // 2. Cloud MQTT: eliminated participant blocked on both client send and raw env:peer packet injection; teleported spatial ability dropped
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const deadCop = createCloudClient();
        const aliveGuest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', playerRole: 'cop', copVehicleId: 'cop_heli', ready: true }, { destructibleBuildingsEnabled: true });
          const hj = await hjP;
          const djP = new Promise((res) => deadCop.on('room_joined', res));
          await deadCop.joinRoom(hj.code, { name: 'DeadCop', playerRole: 'cop', copVehicleId: 'cop_tank', ready: true });
          await djP;
          const ajP = new Promise((res) => aliveGuest.on('room_joined', res));
          await aliveGuest.joinRoom(hj.code, { name: 'AliveGuest', playerRole: 'runner', ready: true });
          await ajP;

          const cdP = new Promise((res) => aliveGuest.on('match_countdown', res));
          host.startMatch(24680);
          await cdP;

          const elimHostP = new Promise((res) => host.on('player_eliminated', (m) => { if (m.playerId === deadCop.playerId) res(m); }));
          const elimGuestP = new Promise((res) => aliveGuest.on('player_eliminated', (m) => { if (m.playerId === deadCop.playerId) res(m); }));
          deadCop.sendPlayerEliminated('wrecked', null, 1, 0, 0);
          await Promise.all([elimHostP, elimGuestP]);

          const hostAbilities = [];
          const guestAbilities = [];
          let seenBump = false;
          let seenBldg = false;
          host.on('ability_event', (e) => hostAbilities.push(e));
          aliveGuest.on('ability_event', (e) => guestAbilities.push(e));
          host.on('pvp_bump', (b) => { if (b.fromId === deadCop.playerId) seenBump = true; });
          aliveGuest.on('pvp_bump', (b) => { if (b.fromId === deadCop.playerId) seenBump = true; });
          host.on('building_damage', (b) => { if (b.playerId === deadCop.playerId) seenBldg = true; });
          aliveGuest.on('building_damage', (b) => { if (b.playerId === deadCop.playerId) seenBldg = true; });

          // Client send methods should silently drop
          deadCop.sendAbilityEvent({ abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 });
          deadCop.sendPvpBump({ targetId: hj.playerId, vx: 30, vy: 5, vz: 0 });
          deadCop.sendBuildingDamage({ buildingId: '0,0:b0', destroyed: true, damageFrac: 1 });

          // Raw spoofed env:peer packets bypassing client checks
          const topic = `smashykart/v2/room/${hj.code}`;
          broker.publishRaw(topic, {
            env: 'peer',
            from: deadCop.playerId,
            msg: { type: 'ability_event', playerId: deadCop.playerId, event: { abilityId: 'cop_missile', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 } },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: deadCop.playerId,
            msg: { type: 'ability_event', playerId: deadCop.playerId, event: { abilityId: 'super_horn', x: 0, y: 0, z: 0, angle: 0 } },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: deadCop.playerId,
            msg: { type: 'ability_event', playerId: deadCop.playerId, event: { abilityId: 'tactical_nuke', x: 0, y: 0, z: 0 } },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: deadCop.playerId,
            msg: { type: 'pvp_bump', fromId: deadCop.playerId, targetId: hj.playerId, vx: 30, vy: 5, vz: 0 },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: deadCop.playerId,
            msg: { type: 'building_damage', playerId: deadCop.playerId, buildingId: '0,0:b0', destroyed: true, damageFrac: 1 },
          });

          // AliveGuest sends player_state at (0,0) then raw teleported super_horn at (1500,1500)
          const agStateP = new Promise((res) => host.on('player_state', (s) => { if (s.id === aliveGuest.playerId) res(s); }));
          aliveGuest.sendPlayerState({ x: 0, y: 0, z: 0 });
          await agStateP;
          broker.publishRaw(topic, {
            env: 'peer',
            from: aliveGuest.playerId,
            msg: { type: 'ability_event', playerId: aliveGuest.playerId, event: { abilityId: 'super_horn', x: 1500, y: 0, z: 1500, angle: 0 } },
          });

          const flushCloudP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.playerId === aliveGuest.playerId && ev.abilityId === 'homing_rocket') res(ev); }));
          aliveGuest.sendAbilityEvent({ abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 });
          await flushCloudP;

          assert.equal(hostAbilities.some((e) => e.playerId === deadCop.playerId), false, 'Cloud host must drop eliminated participant ability_event');
          assert.equal(guestAbilities.some((e) => e.playerId === deadCop.playerId), false, 'Cloud guest must drop eliminated participant ability_event');
          assert.equal(hostAbilities.some((e) => e.playerId === aliveGuest.playerId && e.abilityId === 'super_horn'), false, 'Cloud host must drop >95m teleported super_horn');
          assert.equal(seenBump, false, 'Cloud must drop eliminated participant pvp_bump');
          assert.equal(seenBldg, false, 'Cloud must drop eliminated participant building_damage');
        } finally {
          host.disconnect();
          deadCop.disconnect();
          aliveGuest.disconnect();
        }
      });

      // 3. AbilitySystem.spawnNetworkAbilityEvent: dead sender & >95m spatial teleport rejected, while tactical_nuke remains global
      const world = new mods.world.World(777123, 'city');
      const ab = new mods.abilities.AbilitySystem(mods.config.createDefaultSettings());
      const victim = { id: 'vic', x: 1500, y: 0, z: 1500, vx: 0, vy: 0, vz: 0, alive: true, hp: 100, maxHp: 100, spinOutTimer: 0, radius: 2.1, items: ab.createPlayerItemState(), activeBuffs: {} };
      const deadSender = { id: 'dead_cop', playerRole: 'cop', copVehicleId: 'cop_tank', alive: false, x: 0, y: 0, z: 0, items: ab.createPlayerItemState(), activeBuffs: {} };
      const aliveSender = { id: 'alive_cop', playerRole: 'cop', copVehicleId: 'cop_tank', alive: true, x: 0, y: 0, z: 0, items: ab.createPlayerItemState(), activeBuffs: {} };

      ab.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', playerId: 'dead_cop', sourceUnit: 'tank', x: 0, y: 2, z: 0, angle: 0 },
        { world, isParty: true, localPlayer: victim, remotePlayers: [deadSender, aliveSender] }
      );
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'super_horn', playerId: 'dead_cop', x: 1500, y: 0, z: 1500, angle: 0 },
        { world, isParty: true, localPlayer: victim, remotePlayers: [deadSender, aliveSender] }
      );
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'tactical_nuke', playerId: 'dead_cop', targetId: 'vic', x: 1500, y: 0, z: 1500 },
        { world, isParty: true, localPlayer: victim, remotePlayers: [deadSender, aliveSender] }
      );
      assert.equal(ab.getProjectiles().length, 0, 'spawnNetworkAbilityEvent must spawn 0 projectiles from alive:false sender');
      assert.equal(victim.vy, 0, 'spawnNetworkAbilityEvent must not trigger shockwave from alive:false sender');

      // Teleported super_horn & cop_missile (>95m from aliveSender at 0,0) rejected
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'super_horn', playerId: 'alive_cop', x: 1500, y: 0, z: 1500, angle: 0 },
        { world, isParty: true, localPlayer: victim, remotePlayers: [deadSender, aliveSender] }
      );
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'cop_missile', playerId: 'alive_cop', sourceUnit: 'tank', x: 1500, y: 2, z: 1500, angle: 0 },
        { world, isParty: true, localPlayer: victim, remotePlayers: [deadSender, aliveSender] }
      );
      assert.equal(ab.getProjectiles().length, 0, 'spawnNetworkAbilityEvent must drop >95m teleported super_horn & cop_missile');
      assert.equal(victim.vy, 0, 'Teleported super_horn must not knock back distant victim');
      assert.equal(victim.spinOutTimer, 0, 'Teleported super_horn must not spin out distant victim');

      // Global tactical_nuke from aliveSender at (0,0) onto victim at (1500,1500) IS allowed
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'tactical_nuke', playerId: 'alive_cop', targetId: 'vic', x: 1500, y: 0, z: 1500 },
        { world, isParty: true, localPlayer: victim, remotePlayers: [deadSender, aliveSender] }
      );
      assert.equal(ab.getProjectiles().filter((p) => p.type === 'tactical_nuke').length, 1, 'Global tactical_nuke from alive sender must still be allowed');
    },
  },
  {
    id: 'T5-ADV-37',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-32: 145ms/185ms/220ms Cloud & LAN Cadence Apex-Crossing F1 Ramp Jumps Never Trigger antiGravity Snap While PROBE-D Hover Exploits Stay Clamped',
    async run() {
      const mods = await loadModules();

      for (const gravMult of [1.0, 0.4]) {
        const hF1 = await createSimHarness({
          playerRole: 'runner',
          vehicleId: 'f1',
          civilianOnlyAi: true,
          trafficDensity: 0,
          biome: 'city',
          gravityMult: gravMult,
        });
        const f1 = hF1.sim.localPlayer;
        f1.x = 0;
        f1.z = 25;
        f1.y = 0;
        f1.angle = 0;
        f1.vx = 0;
        f1.vz = 58;
        f1.speed = 58;

        const maxFrames = gravMult < 1 ? 300 : 140;
        const frames = [];
        for (let f = 0; f < maxFrames; f++) {
          hF1.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (f + 1) / 60);
          frames.push({
            f,
            tMs: Math.round(((f + 1) * 1000) / 60),
            x: f1.x,
            y: Number(f1.y.toFixed(2)),
            z: f1.z,
            vx: f1.vx,
            vy: Number(f1.vy.toFixed(2)),
            vz: f1.vz,
            groundY: Number(f1.groundY.toFixed(2)),
          });
        }

        for (const cadenceMs of [145, 185, 220]) {
          for (const phase of [0, 3, 6, 9]) {
            const hSimRecv = await createSimHarness({
              isParty: true,
              civilianOnlyAi: true,
              trafficDensity: 0,
              gravityMult: gravMult,
            });
            const cloudClient = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
            cloudClient.roomState = {
              hostId: 'h1',
              settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
              players: [{ id: 'f1_cad', playerRole: 'runner', vehicleId: 'f1' }],
            };

            let nextSendMs = phase * (1000 / 60);
            const sampled = [];
            for (const fr of frames) {
              if (fr.tMs < nextSendMs) continue;
              nextSendMs += cadenceMs;
              sampled.push(fr);
            }

            await withLanServer(async ({ connectClient }) => {
              const host = await connectClient();
              const racer = await connectClient();
              try {
                host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: gravMult } });
                const created = await host.waitFor((m) => m.type === 'room_joined');
                racer.send({ type: 'join_room', code: created.code, profile: { name: 'F1', playerRole: 'runner', vehicleId: 'f1' } });
                const rJoin = await racer.waitFor((m) => m.type === 'room_joined');

                for (let idx = 0; idx < sampled.length; idx++) {
                  const fr = sampled[idx];
                  const snap = {
                    id: 'f1_cad',
                    playerRole: 'runner',
                    vehicleId: 'f1',
                    flying: false,
                    x: fr.x,
                    y: fr.y,
                    z: fr.z,
                    vx: fr.vx,
                    vy: fr.vy,
                    vz: fr.vz,
                    groundY: fr.groundY,
                    sentAt: idx + 1,
                  };
                  hSimRecv.sim.syncRemotePlayers([snap], hSimRecv.sim.localPlayer.id);
                  const rp = hSimRecv.sim.remotePlayers.find((p) => p.id === 'f1_cad');
                  const cSan = cloudClient._sanitizeRemotePlayerState('f1_cad', snap);
                  racer.send({ type: 'player_state', state: snap });
                  const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId)).state;

                  assert.ok(Math.abs(rp.targetY - fr.y) <= 0.1, `Sim cadence=${cadenceMs}ms grav=${gravMult} phase=${phase} snapped at f=${fr.f}: true=${fr.y}, got=${rp.targetY}`);
                  assert.equal(rp._airborneState.hoverClamped, false, `Sim cadence=${cadenceMs}ms grav=${gravMult} must not latch hoverClamped`);
                  assert.ok(Math.abs(cSan.y - fr.y) <= 0.1, `Cloud cadence=${cadenceMs}ms grav=${gravMult} phase=${phase} snapped at f=${fr.f}: true=${fr.y}, got=${cSan.y}`);
                  assert.equal(cloudClient._remoteAirborneState.get('f1_cad')?.hoverClamped, false, `Cloud cadence=${cadenceMs}ms grav=${gravMult} must not latch hoverClamped`);
                  assert.ok(Math.abs(lSan.y - fr.y) <= 0.1, `LAN cadence=${cadenceMs}ms grav=${gravMult} phase=${phase} snapped at f=${fr.f}: true=${fr.y}, got=${lSan.y}`);
                }
              } finally {
                host.close();
                racer.close();
              }
            });
          }
        }
      }

      // All PROBE-D hover exploit vectors remain strictly clamped to 0m across Cloud, Sim, and LAN
      const probeClient = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
      probeClient.roomState = {
        hostId: 'h1',
        settings: mods.config.createDefaultRoomSettings(),
        players: [
          { id: 'p1', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'p2', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'p3', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'p4', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'p5', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'p6', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'p7', playerRole: 'cop', copVehicleId: 'cop_tank' },
          { id: 'p8', playerRole: 'cop', copVehicleId: 'cop_tank' },
        ],
      };

      const runProbe = (pid, packets) => packets.map((pk) => probeClient._sanitizeRemotePlayerState(pid, { flying: false, groundY: 0, ...pk }).y);
      const out1 = runProbe('p1', Array.from({ length: 6 }, (_, i) => ({ y: 12 + (i + 1) * 0.01, vy: i % 2 === 0 ? 1.6 : 1.55 })));
      const out2 = runProbe('p2', Array.from({ length: 6 }, (_, i) => ({ y: 12 + i * 0.08, vy: 1.6 })));
      const out3 = runProbe('p3', Array.from({ length: 6 }, (_, i) => ({ y: i % 2 === 0 ? 12.0 : 12.3, vy: i % 2 === 0 ? 2.0 : -2.0 })));
      const out4 = runProbe('p4', Array.from({ length: 6 }, (_, i) => ({ y: 12 - i * 0.01, vy: -2.0 })));

      assert.equal(out1[out1.length - 1], 0, `PROBE-D1 flat vy=1.6/1.55 must clamp (got ${out1})`);
      assert.equal(out2[out2.length - 1], 0, `PROBE-D2 slow rise vy=1.6 must clamp (got ${out2})`);
      assert.equal(out3[out3.length - 1], 0, `PROBE-D3 alternating vy=+/-2 must clamp (got ${out3})`);
      assert.equal(out4[out4.length - 1], 0, `PROBE-D4 feather-fall vy=-2 must clamp (got ${out4})`);

      // Test PROBE-D5 (+/-50 climb), PROBE-D6 (+/-15 climb), PROBE-2a (fake decel), and PROBE-2b (big step constant vy) across ALL 3 layers (Cloud, Sim, LAN)
      const threeLayerVectors = [
        {
          id: 'p5',
          label: 'PROBE-D5 +/-50 climb',
          packets: Array.from({ length: 6 }, (_, i) => ({ y: 12 + i * 2.0, vy: i % 2 === 0 ? 50 : -50, sentAt: i + 1 })),
        },
        {
          id: 'p6',
          label: 'PROBE-D6 +/-15 climb',
          packets: Array.from({ length: 10 }, (_, i) => ({ y: 12.0 + i * 0.2, vy: i % 2 === 0 ? 15 : -15, sentAt: i + 1 })),
        },
        {
          id: 'p7',
          label: 'PROBE-2a fake decel 0.01m/tick vy=30-0.16*i',
          packets: Array.from({ length: 8 }, (_, i) => ({ y: 12.0 + i * 0.01, vy: 30 - i * 0.16, sentAt: i + 1 })),
        },
        {
          id: 'p8',
          label: 'PROBE-2b big step 2.05m/tick constant vy=11',
          packets: Array.from({ length: 6 }, (_, i) => ({ y: 12.0 + i * 2.05, vy: 11.0, sentAt: i + 1 })),
        },
      ];

      const hSimProbe = await createSimHarness({
        isParty: true,
        civilianOnlyAi: true,
        trafficDensity: 0,
        gravityMult: 1.0,
      });

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' } });
          const created = await host.waitFor((m) => m.type === 'room_joined');

          for (const vec of threeLayerVectors) {
            const cloudYs = runProbe(vec.id, vec.packets);
            const simYs = [];
            const lanYs = [];
            const attacker = await connectClient();
            try {
              attacker.send({ type: 'join_room', code: created.code, profile: { name: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aJoin = await attacker.waitFor((m) => m.type === 'room_joined');

              for (const pk of vec.packets) {
                const snap = { id: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, groundY: 0, ...pk };
                hSimProbe.sim.syncRemotePlayers([snap], hSimProbe.sim.localPlayer.id);
                const rp = hSimProbe.sim.remotePlayers.find((p) => p.id === vec.id);
                simYs.push(rp.targetY);

                attacker.send({ type: 'player_state', state: snap });
                const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aJoin.playerId)).state;
                lanYs.push(lSan.y);
              }
            } finally {
              attacker.close();
            }

            assert.equal(cloudYs[cloudYs.length - 1], 0, `Cloud ${vec.label} must clamp to 0 (got ${cloudYs})`);
            assert.equal(simYs[simYs.length - 1], 0, `Sim ${vec.label} must clamp to 0 (got ${simYs})`);
            assert.equal(lanYs[lanYs.length - 1], 0, `LAN ${vec.label} must clamp to 0 (got ${lanYs})`);
          }
        } finally {
          host.close();
        }
      });
    },
  },
  {
    id: 'T5-ADV-38',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-33: 144Hz & 240Hz Display Frame Rate F1 Ramp Jumps (grav=1.0 & 0.4) Produce 0 False flatCount Snaps While 240Hz Hover Still Clamps',
    async run() {
      const mods = await loadModules();

      for (const hz of [144, 240]) {
        const dt = 1 / hz;
        for (const gravMult of [1.0, 0.4]) {
          const hF1 = await createSimHarness({
            playerRole: 'runner',
            vehicleId: 'f1',
            civilianOnlyAi: true,
            trafficDensity: 0,
            biome: 'city',
            gravityMult: gravMult,
          });
          const f1 = hF1.sim.localPlayer;
          f1.x = 0;
          f1.z = 25;
          f1.y = 0;
          f1.angle = 0;
          f1.vx = 0;
          f1.vz = 58;
          f1.speed = 58;

          const hSimRecv = await createSimHarness({
            isParty: true,
            civilianOnlyAi: true,
            trafficDensity: 0,
            gravityMult: gravMult,
          });
          const cloudClient = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
          cloudClient.roomState = {
            hostId: 'h1',
            settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
            players: [{ id: 'f1_hz', playerRole: 'runner', vehicleId: 'f1' }],
          };

          const totalFrames = Math.round(hz * (gravMult < 1 ? 3.5 : 1.6));
          let maxY = 0;
          await withLanServer(async ({ connectClient }) => {
            const host = await connectClient();
            const racer = await connectClient();
            try {
              host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: gravMult } });
              const created = await host.waitFor((m) => m.type === 'room_joined');
              racer.send({ type: 'join_room', code: created.code, profile: { name: 'F1Hz', playerRole: 'runner', vehicleId: 'f1' } });
              const rJoin = await racer.waitFor((m) => m.type === 'room_joined');

              for (let f = 0; f < totalFrames; f++) {
                hF1.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
                if (f1.y > maxY) maxY = f1.y;
                const snap = {
                  id: 'f1_hz',
                  playerRole: 'runner',
                  vehicleId: 'f1',
                  flying: false,
                  x: f1.x,
                  y: f1.y,
                  z: f1.z,
                  vx: f1.vx,
                  vy: f1.vy,
                  vz: f1.vz,
                  groundY: f1.groundY,
                  sentAt: f + 1,
                };
                hSimRecv.sim.syncRemotePlayers([snap], hSimRecv.sim.localPlayer.id);
                const rp = hSimRecv.sim.remotePlayers.find((p) => p.id === 'f1_hz');
                const cSan = cloudClient._sanitizeRemotePlayerState('f1_hz', snap);

                assert.ok(Math.abs(rp.targetY - f1.y) < 0.05, `Sim ${hz}Hz grav=${gravMult} snap at f=${f}: trueY=${f1.y}, targetY=${rp.targetY}`);
                assert.equal(rp._airborneState.hoverClamped, false);
                assert.ok(Math.abs(cSan.y - f1.y) < 0.05, `Cloud ${hz}Hz grav=${gravMult} snap at f=${f}: trueY=${f1.y}, cloudY=${cSan.y}`);
                assert.equal(cloudClient._remoteAirborneState.get('f1_hz')?.hoverClamped, false);

                if (f % 4 === 0) {
                  racer.send({ type: 'player_state', state: snap });
                  const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId)).state;
                  assert.ok(Math.abs(lSan.y - f1.y) < 0.05, `LAN ${hz}Hz grav=${gravMult} snap at f=${f}: trueY=${f1.y}, lanY=${lSan.y}`);
                }
              }
            } finally {
              host.close();
              racer.close();
            }
          });
          assert.ok(maxY >= (hz === 240 ? (gravMult < 1 ? 14 : 7.5) : (gravMult < 1 ? 30 : 14)), `Expected ${hz}Hz F1 jump peak (got ${maxY.toFixed(2)})`);
        }
      }

      // Runner mode at 240Hz (grav=1.0 & 0.4) must also produce 0 false snaps
      for (const gravMult of [1.0, 0.4]) {
        const dt = 1 / 240;
        const hRun = await createSimHarness({
          playerRole: 'runner',
          characterMode: 'runner',
          vehicleId: 'sedan',
          civilianOnlyAi: true,
          trafficDensity: 0,
          biome: 'city',
          gravityMult: gravMult,
        });
        const runner = hRun.sim.localPlayer;
        runner.x = 0; runner.z = 25; runner.y = 0; runner.angle = 0; runner.vx = 0; runner.vz = 58; runner.speed = 58;
        const hSimRecvR = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: gravMult });
        const cloudR = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        cloudR.roomState = {
          hostId: 'h1',
          settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
          players: [{ id: 'run_hz', playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan' }],
        };
        const totalFrames = Math.round(240 * (gravMult < 1 ? 3.5 : 1.6));
        for (let f = 0; f < totalFrames; f++) {
          hRun.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
          const snap = {
            id: 'run_hz', playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan', flying: false,
            x: runner.x, y: runner.y, z: runner.z, vx: runner.vx, vy: runner.vy, vz: runner.vz, groundY: runner.groundY, sentAt: f + 1,
          };
          hSimRecvR.sim.syncRemotePlayers([snap], hSimRecvR.sim.localPlayer.id);
          const rp = hSimRecvR.sim.remotePlayers.find((p) => p.id === 'run_hz');
          const cSan = cloudR._sanitizeRemotePlayerState('run_hz', snap);
          assert.ok(Math.abs(rp.targetY - runner.y) < 0.05, `Sim Runner 240Hz grav=${gravMult} snap at f=${f}: trueY=${runner.y}, targetY=${rp.targetY}`);
          assert.ok(Math.abs(cSan.y - runner.y) < 0.05, `Cloud Runner 240Hz grav=${gravMult} snap at f=${f}: trueY=${runner.y}, cloudY=${cSan.y}`);
        }
      }

      // 240Hz sustained flat hover at y=12 (static, +0.002m/tick, and +0.003m/tick at vy=1.6) must STILL clamp to 0m across Cloud & Sim
      for (const gravMult of [1.0, 0.4]) {
        const hoverClient = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        hoverClient.roomState = {
          hostId: 'h1',
          settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
          players: [
            { id: 'h_static', playerRole: 'cop', copVehicleId: 'cop_tank' },
            { id: 'h_creep', playerRole: 'cop', copVehicleId: 'cop_tank' },
            { id: 'h_creep3', playerRole: 'cop', copVehicleId: 'cop_tank' },
          ],
        };
        const hSimHover = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: gravMult });
        let staticOut = 12;
        let creepOut = 12;
        let creep3Out = 12;
        let simCreep3Out = 12;
        for (let i = 0; i < 6; i++) {
          staticOut = hoverClient._sanitizeRemotePlayerState('h_static', { flying: false, y: 12.0, vy: 1.6, groundY: 0, sentAt: i + 1 }).y;
          creepOut = hoverClient._sanitizeRemotePlayerState('h_creep', { flying: false, y: 12.0 + i * 0.002, vy: 1.6, groundY: 0, sentAt: i + 1 }).y;
          creep3Out = hoverClient._sanitizeRemotePlayerState('h_creep3', { flying: false, y: 12.0 + i * 0.003, vy: 5.0 - i * 0.02, groundY: 0, sentAt: i + 1 }).y;
          hSimHover.sim.syncRemotePlayers([{ id: 'h_creep3', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, y: 12.0 + i * 0.003, vy: 5.0 - i * 0.02, groundY: 0, sentAt: i + 1 }], hSimHover.sim.localPlayer.id);
          simCreep3Out = hSimHover.sim.remotePlayers.find((p) => p.id === 'h_creep3').targetY;
        }
        assert.equal(staticOut, 0, `240Hz static hover at grav=${gravMult} must clamp to 0`);
        assert.equal(creepOut, 0, `240Hz creep hover (+0.002m/tick, vy=1.6) at grav=${gravMult} must clamp to 0`);
        assert.equal(creep3Out, 0, `Cloud creep hover (+0.003m/tick) at grav=${gravMult} must clamp to 0`);
        assert.equal(simCreep3Out, 0, `Sim creep hover (+0.003m/tick) at grav=${gravMult} must clamp to 0`);
      }

      // Runner + Sugar Rush at gravityMult = 0.4 (60Hz, >42m apex) across unrounded, .toFixed(2), and 145/185/220ms cadences must produce 0 false snaps across Sim, Cloud, and LAN
      {
        const dt = 1 / 60;
        const hSugar = await createSimHarness({
          playerRole: 'runner',
          characterMode: 'runner',
          vehicleId: 'sedan',
          civilianOnlyAi: true,
          trafficDensity: 0,
          biome: 'city',
          gravityMult: 0.4,
        });
        const runner = hSugar.sim.localPlayer;
        runner.x = 0; runner.z = 25; runner.y = 0; runner.angle = 0; runner.vx = 0; runner.vz = 85; runner.speed = 85;
        const frames = [];
        let maxSugarY = 0;
        for (let f = 0; f < 260; f++) {
          runner.items.sugarTimer = 10;
          runner.sugarActive = true;
          runner.activeBuffs.sugar = true;
          hSugar.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
          if (runner.y > maxSugarY) maxSugarY = runner.y;
          frames.push({
            x: runner.x, y: runner.y, z: runner.z,
            vx: runner.vx, vy: runner.vy, vz: runner.vz,
            groundY: runner.groundY, sentAt: f + 1,
          });
        }
        assert.ok(maxSugarY > 42.0, `Expected runner+sugar grav=0.4 apex > 42m (got ${maxSugarY.toFixed(3)})`);

        const r2 = (n) => Number(n.toFixed(2));
        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 0.4 } });
            const created = await host.waitFor((m) => m.type === 'room_joined');

            for (const rounded of [false, true]) {
              for (const cadMs of [0, 145, 185, 220]) {
                const step = cadMs === 0 ? 1 : Math.round((cadMs / 1000) * 60);
                const pid = `run_sugar_${rounded}_${cadMs}`;
                const hSimS = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: 0.4 });
                const cloudS = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
                cloudS.roomState = {
                  hostId: 'h1',
                  settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: 0.4 }),
                  players: [{ id: pid, playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan' }],
                };
                const racer = await connectClient();
                try {
                  racer.send({ type: 'join_room', code: created.code, profile: { name: pid, playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan' } });
                  const rJoin = await racer.waitFor((m) => m.type === 'room_joined');
                  for (let f = 0; f < frames.length; f += step) {
                    const fr = frames[f];
                    const snap = {
                      id: pid, playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan', flying: false,
                      x: rounded ? r2(fr.x) : fr.x, y: rounded ? r2(fr.y) : fr.y, z: rounded ? r2(fr.z) : fr.z,
                      vx: rounded ? r2(fr.vx) : fr.vx, vy: rounded ? r2(fr.vy) : fr.vy, vz: rounded ? r2(fr.vz) : fr.vz,
                      groundY: rounded ? r2(fr.groundY) : fr.groundY, sentAt: fr.sentAt,
                    };
                    hSimS.sim.syncRemotePlayers([snap], hSimS.sim.localPlayer.id);
                    const rp = hSimS.sim.remotePlayers.find((p) => p.id === pid);
                    const cSan = cloudS._sanitizeRemotePlayerState(pid, snap);
                    assert.ok(Math.abs(rp.targetY - snap.y) < 0.05, `Sim runner+sugar grav=0.4 rounded=${rounded} cad=${cadMs}ms snap at f=${f}: trueY=${snap.y}, targetY=${rp.targetY}`);
                    assert.equal(rp._airborneState.hoverClamped, false);
                    assert.ok(Math.abs(cSan.y - snap.y) < 0.05, `Cloud runner+sugar grav=0.4 rounded=${rounded} cad=${cadMs}ms snap at f=${f}: trueY=${snap.y}, cloudY=${cSan.y}`);
                    assert.equal(cloudS._remoteAirborneState.get(pid)?.hoverClamped, false);
                    if (cadMs > 0 || f % 4 === 0) {
                      racer.send({ type: 'player_state', state: snap });
                      const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId)).state;
                      assert.ok(Math.abs(lSan.y - snap.y) < 0.05, `LAN runner+sugar grav=0.4 rounded=${rounded} cad=${cadMs}ms snap at f=${f}: trueY=${snap.y}, lanY=${lSan.y}`);
                    }
                  }
                } finally {
                  racer.close();
                }
              }
            }

            // negFall micro-descent hover (y = 12 - i * 0.005, vy = -3.0 - i * 0.05) must clamp to 0m across Sim, Cloud, and LAN
            const attacker = await connectClient();
            try {
              attacker.send({ type: 'join_room', code: created.code, profile: { name: 'NegAttacker', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aJoin = await attacker.waitFor((m) => m.type === 'room_joined');
              const hSimNeg = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: 1.0 });
              const cloudNeg = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
              cloudNeg.roomState = {
                hostId: 'h1',
                settings: mods.config.createDefaultRoomSettings(),
                players: [{ id: 'neg_fall', playerRole: 'cop', copVehicleId: 'cop_tank' }],
              };
              let simNegY = 12;
              let cloudNegY = 12;
              let lanNegY = 12;
              for (let i = 0; i < 6; i++) {
                const pk = { id: 'neg_fall', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, groundY: 0, y: 12.0 - i * 0.005, vy: -3.0 - i * 0.05, sentAt: i + 1 };
                hSimNeg.sim.syncRemotePlayers([pk], hSimNeg.sim.localPlayer.id);
                simNegY = hSimNeg.sim.remotePlayers.find((p) => p.id === 'neg_fall').targetY;
                cloudNegY = cloudNeg._sanitizeRemotePlayerState('neg_fall', pk).y;
                attacker.send({ type: 'player_state', state: pk });
                lanNegY = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aJoin.playerId)).state.y;
              }
              assert.equal(simNegY, 0, `Sim negFall micro-descent must clamp to 0 (got ${simNegY})`);
              assert.equal(cloudNegY, 0, `Cloud negFall micro-descent must clamp to 0 (got ${cloudNegY})`);
              assert.equal(lanNegY, 0, `LAN negFall micro-descent must clamp to 0 (got ${lanNegY})`);
            } finally {
              attacker.close();
            }
          } finally {
            host.close();
          }
        });
      }
    },
  },
  {
    id: 'T5-ADV-39',
    tier: 5,
    feature: 'F7+F5',
    name: 'BUG-34: Party tactical_nuke Rejects null/Eliminated targetId, Pre-State Spatial Abilities >95m Rejected on LAN/Cloud, and LAN Results Phase Clamps alive:false',
    async run() {
      const mods = await loadModules();

      // (a) Party AbilitySystem.spawnNetworkAbilityEvent rejects tactical_nuke when targetId is null or eliminated
      const world = new mods.world.World(777123, 'city');
      const ab = new mods.abilities.AbilitySystem(mods.config.createDefaultSettings());
      const aliveTarget = { id: 'vic_alive', name: 'AliveVic', alive: true, x: 100, y: 0, z: 100, items: ab.createPlayerItemState(), activeBuffs: {} };
      const deadTarget = { id: 'vic_dead', name: 'DeadVic', alive: false, x: 200, y: 0, z: 200, items: ab.createPlayerItemState(), activeBuffs: {} };
      const attacker = { id: 'att_1', name: 'Attacker', alive: true, x: 0, y: 0, z: 0, items: ab.createPlayerItemState(), activeBuffs: {} };

      ab.spawnNetworkAbilityEvent(
        { abilityId: 'tactical_nuke', playerId: 'att_1', targetId: null, dropX: 500, dropZ: 500, x: 0, y: 0, z: 0 },
        { world, isParty: true, localPlayer: aliveTarget, remotePlayers: [attacker, deadTarget] }
      );
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'tactical_nuke', playerId: 'att_1', targetId: 'vic_dead', dropX: 500, dropZ: 500, x: 0, y: 0, z: 0 },
        { world, isParty: true, localPlayer: aliveTarget, remotePlayers: [attacker, deadTarget] }
      );
      assert.equal(ab.getProjectiles().filter((p) => p.type === 'tactical_nuke').length, 0, 'Party tactical_nuke with null or eliminated targetId must spawn 0 projectiles');

      ab.spawnNetworkAbilityEvent(
        { abilityId: 'tactical_nuke', playerId: 'att_1', targetId: 'vic_alive', dropX: 500, dropZ: 500, x: 0, y: 0, z: 0 },
        { world, isParty: true, localPlayer: aliveTarget, remotePlayers: [attacker, deadTarget] }
      );
      const validNuke = ab.getProjectiles().find((p) => p.type === 'tactical_nuke');
      assert.ok(validNuke && validNuke.x === 100 && validNuke.z === 100, 'Party tactical_nuke with alive targetId must spawn at alive target coordinates');

      // (b) & (c) LAN server.mjs: pre-player_state teleported super_horn at (1500,1500) rejected, AND results-phase eliminated player_state clamped to alive:false
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host', playerRole: 'runner' }, settings: {} });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: created.code, profile: { name: 'Guest', playerRole: 'runner' } });
          const gJoin = await guest.waitFor((m) => m.type === 'room_joined');

          const cdP = host.waitFor((m) => m.type === 'match_countdown');
          host.send({ type: 'start_match', seed: 24681 });
          await cdP;

          // (b) Guest sends teleported super_horn at (1500, 1500) BEFORE sending any player_state
          guest.send({ type: 'ability_event', event: { abilityId: 'super_horn', x: 1500, y: 0, z: 1500, angle: 0 } });
          const flushP = host.waitFor((m) => m.type === 'ability_event' && m.playerId === gJoin.playerId && m.event?.abilityId === 'homing_rocket');
          guest.send({ type: 'ability_event', event: { abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 } });
          await flushP;
          const leakedHorn = host.drainMessages().some((m) => m.type === 'ability_event' && m.event?.abilityId === 'super_horn');
          assert.equal(leakedHorn, false, 'LAN must reject >95m super_horn at (1500,1500) sent prior to any player_state');

          // (c) Eliminate Guest -> match enters results phase -> Guest sends player_state { alive: true } -> must clamp alive: false
          const resP = host.waitFor((m) => m.type === 'match_results');
          guest.send({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 2 });
          await resP;

          const stateP = host.waitFor((m) => m.type === 'player_state' && m.playerId === gJoin.playerId);
          guest.send({ type: 'player_state', state: { alive: true, x: 5, y: 0, z: 5 } });
          const relayed = await stateP;
          assert.equal(relayed.state.alive, false, 'LAN results-phase player_state from eliminated participant must clamp alive: false');
        } finally {
          host.close();
          guest.close();
        }
      });

      // (b) Cloud MQTT: pre-player_state teleported super_horn at (1500, 1500) rejected
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'CloudHost', playerRole: 'runner', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'CloudGuest', playerRole: 'runner', ready: true });
          await gjP;

          const cdP = new Promise((res) => guest.on('match_countdown', res));
          host.startMatch(98765);
          await cdP;

          const seenHorns = [];
          host.on('ability_event', (ev) => { if (ev.abilityId === 'super_horn') seenHorns.push(ev); });
          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'ability_event', playerId: guest.playerId, event: { abilityId: 'super_horn', x: 1500, y: 0, z: 1500, angle: 0 } },
          });
          const flushP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'homing_rocket') res(ev); }));
          guest.sendAbilityEvent({ abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 });
          await flushP;
          assert.equal(seenHorns.length, 0, 'Cloud must drop >95m super_horn at (1500,1500) sent prior to any player_state');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-40',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-35: Consecutive Ramp Jumps & Post-Landing Launches (<300ms) Across 60Hz/240Hz Never False-Clamp While Bounce/Hover Exploits Stay Clamped',
    async run() {
      const mods = await loadModules();

      // 1. Real-time 60Hz consecutive launch 150ms (<300ms) after landing across Sim, Cloud, and LAN
      {
        const hSrc = await createSimHarness({ playerRole: 'runner', vehicleId: 'f1', civilianOnlyAi: true, trafficDensity: 0, biome: 'city' });
        const lp = hSrc.sim.localPlayer;
        lp.x = 0; lp.z = 25; lp.y = 0; lp.angle = 0; lp.vx = 0; lp.vz = 58; lp.speed = 58;

        const hSimRecv = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
        const cloudClient = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        cloudClient.roomState = {
          hostId: 'h1',
          settings: mods.config.createDefaultRoomSettings(),
          players: [{ id: 'r_consec', playerRole: 'runner', vehicleId: 'f1' }],
        };

        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          const racer = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' }, settings: {} });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            racer.send({ type: 'join_room', code: created.code, profile: { name: 'Racer', playerRole: 'runner', vehicleId: 'f1' } });
            const rJoin = await racer.waitFor((m) => m.type === 'room_joined');

            // Jump 1 until landed
            let landedFrame = -1;
            for (let f = 0; f < 140; f++) {
              hSrc.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (f + 1) / 60);
              const snap = {
                id: 'r_consec', playerRole: 'runner', vehicleId: 'f1', flying: false,
                x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY, sentAt: f + 1,
              };
              hSimRecv.sim.syncRemotePlayers([snap], hSimRecv.sim.localPlayer.id);
              cloudClient._sanitizeRemotePlayerState('r_consec', snap);
              racer.send({ type: 'player_state', state: snap });
              await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId);
              if (f > 20 && lp.grounded && lp.y <= lp.groundY + 0.05) {
                landedFrame = f;
                break;
              }
            }
            assert.ok(landedFrame > 20, 'Expected F1 Jump 1 to land');

            // Stay grounded for only ~150ms (<300ms), then trigger 2nd launch (vy = 22)
            for (let k = 1; k <= 9; k++) {
              const fIdx = landedFrame + k;
              hSrc.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (fIdx + 1) / 60);
              const snap = {
                id: 'r_consec', playerRole: 'runner', vehicleId: 'f1', flying: false,
                x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY, sentAt: fIdx + 1,
              };
              hSimRecv.sim.syncRemotePlayers([snap], hSimRecv.sim.localPlayer.id);
              cloudClient._sanitizeRemotePlayerState('r_consec', snap);
              racer.send({ type: 'player_state', state: snap });
              await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId);
            }

            // Wait 150ms real wall-clock (<300ms), then 2nd launch
            await new Promise((r) => setTimeout(r, 150));
            lp.vy = 22.0;
            lp.airborne = true;
            lp.grounded = false;
            let maxJump2Y = 0;
            for (let k = 1; k <= 65; k++) {
              const fIdx = landedFrame + 9 + k;
              hSrc.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (fIdx + 1) / 60);
              if (lp.y > maxJump2Y) maxJump2Y = lp.y;
              const snap = {
                id: 'r_consec', playerRole: 'runner', vehicleId: 'f1', flying: false,
                x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY, sentAt: fIdx + 1,
              };
              hSimRecv.sim.syncRemotePlayers([snap], hSimRecv.sim.localPlayer.id);
              const rp = hSimRecv.sim.remotePlayers.find((p) => p.id === 'r_consec');
              const cSan = cloudClient._sanitizeRemotePlayerState('r_consec', snap);
              racer.send({ type: 'player_state', state: snap });
              const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId)).state;

              assert.ok(Math.abs(rp.targetY - lp.y) < 0.05, `Sim <300ms 2nd launch snapped at k=${k}: true=${lp.y}, got=${rp.targetY}`);
              assert.equal(rp._airborneState.hoverClamped, false);
              assert.ok(Math.abs(cSan.y - lp.y) < 0.05, `Cloud <300ms 2nd launch snapped at k=${k}: true=${lp.y}, got=${cSan.y}`);
              assert.equal(cloudClient._remoteAirborneState.get('r_consec')?.hoverClamped, false);
              assert.ok(Math.abs(lSan.y - lp.y) < 0.05, `LAN <300ms 2nd launch snapped at k=${k}: true=${lp.y}, got=${lSan.y}`);
            }
            assert.ok(maxJump2Y > 5.0, `Expected 2nd launch peak > 5.0m (got ${maxJump2Y.toFixed(2)})`);
          } finally {
            host.close();
            racer.close();
          }
        });
      }

      // 2. 240Hz consecutive two-ramp trajectory (<300ms ground gap, direct ramp-after-landing) produces 0 false snaps across Sim & Cloud
      {
        const dt = 1 / 240;
        const h240 = await createSimHarness({ playerRole: 'runner', vehicleId: 'f1', civilianOnlyAi: true, trafficDensity: 0, biome: 'city' });
        const f1 = h240.sim.localPlayer;
        f1.x = 0; f1.z = 25; f1.y = 0; f1.angle = 0; f1.vx = 0; f1.vz = 58; f1.speed = 58;

        const hSim240 = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
        const cloud240 = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        cloud240.roomState = {
          hostId: 'h1',
          settings: mods.config.createDefaultRoomSettings(),
          players: [{ id: 'f1_240', playerRole: 'runner', vehicleId: 'f1' }],
        };

        let jump1LandedAt = -1;
        let triggeredSecond = false;
        let jump2MaxY = 0;
        for (let f = 0; f < 720; f++) {
          h240.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
          if (jump1LandedAt < 0 && f > 60 && f1.grounded && f1.y <= f1.groundY + 0.05) {
            jump1LandedAt = f;
          } else if (jump1LandedAt > 0 && !triggeredSecond && f - jump1LandedAt === 12) {
            // 12 frames at 240Hz = 50ms (<300ms) after landing: align straight onto the real city ramp for a 2nd real ramp jump!
            triggeredSecond = true;
            f1.x = 0; f1.z = 25; f1.y = 0; f1.angle = 0; f1.vx = 0; f1.vz = 58; f1.speed = 58;
          }
          if (triggeredSecond && f1.y > jump2MaxY) jump2MaxY = f1.y;

          const snap = {
            id: 'f1_240', playerRole: 'runner', vehicleId: 'f1', flying: false,
            x: f1.x, y: f1.y, z: f1.z, vx: f1.vx, vy: f1.vy, vz: f1.vz, groundY: f1.groundY, sentAt: f + 1,
          };
          hSim240.sim.syncRemotePlayers([snap], hSim240.sim.localPlayer.id);
          const rp = hSim240.sim.remotePlayers.find((p) => p.id === 'f1_240');
          const cSan = cloud240._sanitizeRemotePlayerState('f1_240', snap);
          assert.ok(Math.abs(rp.targetY - f1.y) < 0.05, `240Hz Sim consecutive jump snapped at f=${f}: true=${f1.y}, got=${rp.targetY}`);
          assert.ok(Math.abs(cSan.y - f1.y) < 0.05, `240Hz Cloud consecutive jump snapped at f=${f}: true=${f1.y}, got=${cSan.y}`);
        }
        assert.ok(triggeredSecond && jump2MaxY > 6.5, `Expected 240Hz 2nd jump peak > 6.5m (got ${jump2MaxY.toFixed(2)})`);
      }

      // 3. Teleport-bounce spam ([0 -> 5.5 -> 0 -> 5.5] & [0 -> 12 -> 0 -> 12]) and mid-air oscillation STILL clamp to 0m across Sim, Cloud, and LAN
      {
        const hSimExploit = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
        const cloudExploit = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        cloudExploit.roomState = {
          hostId: 'h1',
          settings: mods.config.createDefaultRoomSettings(),
          players: [
            { id: 'exp_b5', playerRole: 'cop', copVehicleId: 'cop_tank' },
            { id: 'exp_b12', playerRole: 'cop', copVehicleId: 'cop_tank' },
          ],
        };
        const bounce5 = [
          { y: 0, vy: 0 }, { y: 5.5, vy: 15 }, { y: 0, vy: 0 }, { y: 5.5, vy: 15 }, { y: 5.5, vy: 15 },
        ];
        const bounce12 = [
          { y: 0, vy: 0 }, { y: 12, vy: 20 }, { y: 0, vy: 0 }, { y: 12, vy: 20 }, { y: 12, vy: 20 },
        ];

        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          const a5 = await connectClient();
          const a12 = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' } });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            a5.send({ type: 'join_room', code: created.code, profile: { name: 'A5', playerRole: 'cop', copVehicleId: 'cop_tank' } });
            const a5j = await a5.waitFor((m) => m.type === 'room_joined');
            a12.send({ type: 'join_room', code: created.code, profile: { name: 'A12', playerRole: 'cop', copVehicleId: 'cop_tank' } });
            const a12j = await a12.waitFor((m) => m.type === 'room_joined');

            let s5 = 5.5, c5 = 5.5, l5 = 5.5;
            let s12 = 12, c12 = 12, l12 = 12;
            for (let i = 0; i < bounce5.length; i++) {
              const pk5 = { id: 'exp_b5', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, groundY: 0, sentAt: i + 1, ...bounce5[i] };
              hSimExploit.sim.syncRemotePlayers([pk5], hSimExploit.sim.localPlayer.id);
              s5 = hSimExploit.sim.remotePlayers.find((p) => p.id === 'exp_b5').targetY;
              c5 = cloudExploit._sanitizeRemotePlayerState('exp_b5', pk5).y;
              a5.send({ type: 'player_state', state: pk5 });
              l5 = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === a5j.playerId)).state.y;

              const pk12 = { id: 'exp_b12', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, groundY: 0, sentAt: i + 1, ...bounce12[i] };
              hSimExploit.sim.syncRemotePlayers([pk12], hSimExploit.sim.localPlayer.id);
              s12 = hSimExploit.sim.remotePlayers.find((p) => p.id === 'exp_b12').targetY;
              c12 = cloudExploit._sanitizeRemotePlayerState('exp_b12', pk12).y;
              a12.send({ type: 'player_state', state: pk12 });
              l12 = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === a12j.playerId)).state.y;
            }
            assert.equal(s5, 0, `Sim [0,5.5] bounce spam must clamp to 0 (got ${s5})`);
            assert.equal(c5, 0, `Cloud [0,5.5] bounce spam must clamp to 0 (got ${c5})`);
            assert.equal(l5, 0, `LAN [0,5.5] bounce spam must clamp to 0 (got ${l5})`);
            assert.equal(s12, 0, `Sim [0,12] bounce spam must clamp to 0 (got ${s12})`);
            assert.equal(c12, 0, `Cloud [0,12] bounce spam must clamp to 0 (got ${c12})`);
            assert.equal(l12, 0, `LAN [0,12] bounce spam must clamp to 0 (got ${l12})`);
          } finally {
            host.close();
            a5.close();
            a12.close();
          }
        });
      }

      // 4. 3-step launch/dip reset bypasses (Bypass1, Bypass2, Bypass3 & 0-ground variants) MUST clamp to 0m across Sim, Cloud, and LAN
      {
        const bypassVectors = [
          {
            id: 'byp_1',
            label: 'Bypass1 [0.5/0, 1.5/15, 12/12] x2',
            packets: [
              { y: 0.5, vy: 0 }, { y: 1.5, vy: 15 }, { y: 12, vy: 12 },
              { y: 0.5, vy: 0 }, { y: 1.5, vy: 15 }, { y: 12, vy: 12 },
            ],
          },
          {
            id: 'byp_2',
            label: 'Bypass2 [0.8/0, 1.9/15, 7.5/12] x2',
            packets: [
              { y: 0.8, vy: 0 }, { y: 1.9, vy: 15 }, { y: 7.5, vy: 12 },
              { y: 0.8, vy: 0 }, { y: 1.9, vy: 15 }, { y: 7.5, vy: 12 },
            ],
          },
          {
            id: 'byp_3',
            label: 'Bypass3 [0.5/0, 1.9/15, 45/12, 20/-5, 0.5/-10] x5',
            packets: Array.from({ length: 5 }, () => [
              { y: 0.5, vy: 0 }, { y: 1.9, vy: 15 }, { y: 45, vy: 12 }, { y: 20, vy: -5 }, { y: 0.5, vy: -10 },
            ]).flat(),
          },
          {
            id: 'byp_1z',
            label: 'Bypass1_zero [0/0, 1.5/15, 12/12]',
            packets: [{ y: 0, vy: 0 }, { y: 1.5, vy: 15 }, { y: 12, vy: 12 }],
          },
          {
            id: 'byp_2z',
            label: 'Bypass2_zero [0/0, 1.9/15, 7.5/12]',
            packets: [{ y: 0, vy: 0 }, { y: 1.9, vy: 15 }, { y: 7.5, vy: 12 }],
          },
          {
            id: 'byp_apex_10',
            label: 'ApexEnergy [0/0, 0.39/25, 10/1]',
            packets: [{ y: 0, vy: 0 }, { y: 0.39, vy: 25 }, { y: 10, vy: 1 }],
          },
          {
            id: 'byp_apex_45',
            label: 'ApexEnergy [0/0, 0.39/25, 45/1]',
            packets: [{ y: 0, vy: 0 }, { y: 0.39, vy: 25 }, { y: 45, vy: 1 }],
          },
          {
            id: 'byp_apex_air45',
            label: 'ApexEnergy [0/0, 1.0/25, 45/1]',
            packets: [{ y: 0, vy: 0 }, { y: 1.0, vy: 25 }, { y: 45, vy: 1 }],
          },
          {
            id: 'byp_apex_45_14',
            label: 'ApexEnergy [0/0, 0.39/25, 45/1.4]',
            packets: [{ y: 0, vy: 0 }, { y: 0.39, vy: 25 }, { y: 45, vy: 1.4 }],
          },
          {
            id: 'byp_bounce_85',
            label: 'ApexBounce [0/0, 0.39/25, 8.5/0, 0/0, 0.39/25, 8.5/0]',
            packets: [
              { y: 0, vy: 0 }, { y: 0.39, vy: 25 }, { y: 8.5, vy: 0 },
              { y: 0, vy: 0 }, { y: 0.39, vy: 25 }, { y: 8.5, vy: 0 },
            ],
          },
        ];

        const hSimByp = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
        const cloudByp = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        cloudByp.roomState = {
          hostId: 'h1',
          settings: mods.config.createDefaultRoomSettings(),
          players: bypassVectors.map((v) => ({ id: v.id, playerRole: 'cop', copVehicleId: 'cop_tank' })),
        };

        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' } });
            const created = await host.waitFor((m) => m.type === 'room_joined');

            for (const vec of bypassVectors) {
              const att = await connectClient();
              try {
                att.send({ type: 'join_room', code: created.code, profile: { name: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank' } });
                const aj = await att.waitFor((m) => m.type === 'room_joined');

                let simLast = 99, cloudLast = 99, lanLast = 99;
                for (let i = 0; i < vec.packets.length; i++) {
                  const pk = { id: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, groundY: 0, sentAt: i + 1, ...vec.packets[i] };
                  hSimByp.sim.syncRemotePlayers([pk], hSimByp.sim.localPlayer.id);
                  simLast = hSimByp.sim.remotePlayers.find((p) => p.id === vec.id).targetY;
                  cloudLast = cloudByp._sanitizeRemotePlayerState(vec.id, pk).y;
                  att.send({ type: 'player_state', state: pk });
                  lanLast = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
                }
                assert.equal(simLast, 0, `Sim ${vec.label} must clamp to 0 (got ${simLast})`);
                assert.equal(cloudLast, 0, `Cloud ${vec.label} must clamp to 0 (got ${cloudLast})`);
                assert.equal(lanLast, 0, `LAN ${vec.label} must clamp to 0 (got ${lanLast})`);
              } finally {
                att.close();
              }
            }
          } finally {
            host.close();
          }
        });
      }

      // 5. stunt_park consecutive 120ms (<300ms) two-ramp jumps at 60Hz & 240Hz produce 0 false snaps
      for (const hz of [60, 240]) {
        const dt = 1 / hz;
        const hStunt = await createSimHarness({ playerRole: 'runner', vehicleId: 'f1', civilianOnlyAi: true, trafficDensity: 0, biome: 'city' });
        const lp = hStunt.sim.localPlayer;
        lp.x = -97.5; lp.z = 80; lp.y = 0; lp.angle = 0; lp.vx = 0; lp.vz = 58; lp.speed = 58;

        const hSimRecvS = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
        const cloudS = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        cloudS.roomState = {
          hostId: 'h1',
          settings: mods.config.createDefaultRoomSettings(),
          players: [{ id: `stunt_${hz}`, playerRole: 'runner', vehicleId: 'f1' }],
        };

        let landed1 = -1;
        let jumped2 = false;
        let jump2Peak = 0;
        for (let f = 0; f < Math.round(hz * 2.8); f++) {
          hStunt.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
          if (landed1 < 0 && f > Math.round(hz * 0.4) && lp.grounded && lp.y <= lp.groundY + 0.05) {
            landed1 = f;
          } else if (landed1 > 0 && !jumped2 && f - landed1 === Math.max(1, Math.round(hz * 0.12))) {
            jumped2 = true;
            lp.x = -82.5; lp.z = 100; lp.y = 0; lp.angle = Math.PI; lp.vx = 0; lp.vz = -58; lp.speed = 58;
          }
          if (jumped2 && lp.y > jump2Peak) jump2Peak = lp.y;

          const snap = {
            id: `stunt_${hz}`, playerRole: 'runner', vehicleId: 'f1', flying: false,
            x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY, sentAt: f + 1,
          };
          hSimRecvS.sim.syncRemotePlayers([snap], hSimRecvS.sim.localPlayer.id);
          const rp = hSimRecvS.sim.remotePlayers.find((p) => p.id === `stunt_${hz}`);
          const cSan = cloudS._sanitizeRemotePlayerState(`stunt_${hz}`, snap);
          assert.ok(Math.abs(rp.targetY - lp.y) < 0.05, `Sim stunt_park ${hz}Hz snapped at f=${f}: true=${lp.y}, got=${rp.targetY}`);
          assert.ok(Math.abs(cSan.y - lp.y) < 0.05, `Cloud stunt_park ${hz}Hz snapped at f=${f}: true=${lp.y}, got=${cSan.y}`);
        }
        assert.ok(jumped2 && jump2Peak > 6.5, `Expected stunt_park ${hz}Hz 2nd ramp peak > 6.5m (got ${jump2Peak.toFixed(2)})`);
      }

      // 6. Full 384-case ramp matrix ([20,60,144,240]Hz x [f1,runner] x sugar=[false,true] x grav=[0.4,1.0,1.6] x rounded=[false,true] x [0,145,185,220]ms) -> 0 false snaps (+ LAN verification for grav=1.6, 240Hz, 185ms)
      {
        const r2 = (n) => Number(n.toFixed(2));
        let matrixCount = 0;
        const lanTargets = [];

        for (const hz of [20, 60, 144, 240]) {
          const dt = 1 / hz;
          for (const mode of ['f1', 'runner']) {
            for (const sugar of [false, true]) {
              for (const gravMult of [0.4, 1.0, 1.6]) {
                const hSrcM = await createSimHarness({
                  playerRole: 'runner',
                  characterMode: mode === 'runner' ? 'runner' : 'car_driver',
                  vehicleId: mode === 'f1' ? 'f1' : 'sedan',
                  civilianOnlyAi: true,
                  trafficDensity: 0,
                  biome: 'city',
                  gravityMult: gravMult,
                });
                const lp = hSrcM.sim.localPlayer;
                lp.x = 0; lp.z = 25; lp.y = 0; lp.angle = 0; lp.vx = 0;
                const spd = sugar ? 85 : 58;
                lp.vz = spd; lp.speed = spd;
                const totalFrames = Math.round(hz * (gravMult < 1 ? 3.5 : 1.8));
                const frames = [];
                for (let f = 0; f < totalFrames; f++) {
                  if (sugar) {
                    lp.items.sugarTimer = 10;
                    lp.sugarActive = true;
                    lp.activeBuffs.sugar = true;
                  }
                  hSrcM.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
                  frames.push({ x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY });
                }

                for (const rounded of [false, true]) {
                  for (const cadMs of [0, 145, 185, 220]) {
                    matrixCount++;
                    const step = cadMs === 0 ? 1 : Math.max(1, Math.round((cadMs / 1000) * hz));
                    const pid = `m_${hz}_${mode}_${sugar}_${gravMult}_${rounded}_${cadMs}`;
                    const hRecvM = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: gravMult });
                    const cloudM = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
                    cloudM.roomState = {
                      hostId: 'h1',
                      settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
                      players: [{ id: pid, playerRole: 'runner', characterMode: mode === 'runner' ? 'runner' : 'car_driver', vehicleId: mode === 'f1' ? 'f1' : 'sedan' }],
                    };
                    const sampledSnaps = [];
                    for (let f = 0; f < frames.length; f += step) {
                      const fr = frames[f];
                      const snap = {
                        id: pid,
                        playerRole: 'runner',
                        characterMode: mode === 'runner' ? 'runner' : 'car_driver',
                        vehicleId: mode === 'f1' ? 'f1' : 'sedan',
                        flying: false,
                        x: rounded ? r2(fr.x) : fr.x,
                        y: rounded ? r2(fr.y) : fr.y,
                        z: rounded ? r2(fr.z) : fr.z,
                        vx: rounded ? r2(fr.vx) : fr.vx,
                        vy: rounded ? r2(fr.vy) : fr.vy,
                        vz: rounded ? r2(fr.vz) : fr.vz,
                        groundY: rounded ? r2(fr.groundY) : fr.groundY,
                        sentAt: f + 1,
                      };
                      sampledSnaps.push(snap);
                      hRecvM.sim.syncRemotePlayers([snap], hRecvM.sim.localPlayer.id);
                      const rp = hRecvM.sim.remotePlayers.find((p) => p.id === pid);
                      const cSan = cloudM._sanitizeRemotePlayerState(pid, snap);
                      assert.ok(Math.abs(rp.targetY - snap.y) < 0.05, `Sim matrix ${pid} snapped at f=${f}: true=${snap.y}, got=${rp.targetY}`);
                      assert.ok(Math.abs(cSan.y - snap.y) < 0.05, `Cloud matrix ${pid} snapped at f=${f}: true=${snap.y}, got=${cSan.y}`);
                    }
                    if (hz === 240 && gravMult === 1.6 && cadMs === 185 && !sugar) {
                      lanTargets.push({ pid, mode, sampledSnaps });
                    }
                  }
                }
              }
            }
          }
        }
        assert.equal(matrixCount, 384, `Expected 384 matrix combinations (got ${matrixCount})`);

        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 1.6 } });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            for (const tgt of lanTargets) {
              const racer = await connectClient();
              try {
                racer.send({
                  type: 'join_room',
                  code: created.code,
                  profile: { name: tgt.pid, playerRole: 'runner', characterMode: tgt.mode === 'runner' ? 'runner' : 'car_driver', vehicleId: tgt.mode === 'f1' ? 'f1' : 'sedan' },
                });
                const rJoin = await racer.waitFor((m) => m.type === 'room_joined');
                for (const snap of tgt.sampledSnaps) {
                  racer.send({ type: 'player_state', state: snap });
                  const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId)).state;
                  assert.ok(Math.abs(lSan.y - snap.y) < 0.05, `LAN matrix ${tgt.pid} snapped: true=${snap.y}, got=${lSan.y}`);
                }
              } finally {
                racer.close();
              }
            }
          } finally {
            host.close();
          }
        });
      }

      // 7. 1.8m river bridge side drop-offs into -1.6m river water (and along-exit ramp) at 60Hz & 240Hz -> 0 false snaps across Sim, Cloud, and LAN
      {
        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' } });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            for (const hz of [60, 240]) {
              const dt = 1 / hz;
              for (const pathType of ['side_dropoff', 'along_exit']) {
                const pid = `bridge_${pathType}_${hz}`;
                const hBr = await createSimHarness({ playerRole: 'runner', vehicleId: 'f1', civilianOnlyAi: true, trafficDensity: 0, biome: 'city' });
                const lp = hBr.sim.localPlayer;
                lp.x = 0; lp.z = 325; lp.y = 1.8;
                lp.angle = pathType === 'side_dropoff' ? Math.PI * 0.5 : 0;
                lp.vx = pathType === 'side_dropoff' ? 18 : 0;
                lp.vz = pathType === 'side_dropoff' ? 0 : 25;
                lp.speed = pathType === 'side_dropoff' ? 18 : 25;

                const hRecvBr = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
                const cloudBr = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
                cloudBr.roomState = {
                  hostId: 'h1',
                  settings: mods.config.createDefaultRoomSettings(),
                  players: [{ id: pid, playerRole: 'runner', vehicleId: 'f1' }],
                };
                const racer = await connectClient();
                let sawWaterDrop = false;
                try {
                  racer.send({ type: 'join_room', code: created.code, profile: { name: pid, playerRole: 'runner', vehicleId: 'f1' } });
                  const rJoin = await racer.waitFor((m) => m.type === 'room_joined');
                  for (let f = 0; f < Math.round(hz * 1.2); f++) {
                    hBr.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
                    if (pathType === 'side_dropoff' && lp.groundY <= -1.5) sawWaterDrop = true;
                    const snap = {
                      id: pid, playerRole: 'runner', vehicleId: 'f1', flying: false,
                      x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY, sentAt: f + 1,
                    };
                    hRecvBr.sim.syncRemotePlayers([snap], hRecvBr.sim.localPlayer.id);
                    const rp = hRecvBr.sim.remotePlayers.find((p) => p.id === pid);
                    const cSan = cloudBr._sanitizeRemotePlayerState(pid, snap);
                    assert.ok(Math.abs(rp.targetY - lp.y) < 0.05, `Sim ${pid} snapped at f=${f}: true=${lp.y}, g=${lp.groundY}, got=${rp.targetY}`);
                    assert.ok(Math.abs(cSan.y - lp.y) < 0.05, `Cloud ${pid} snapped at f=${f}: true=${lp.y}, g=${lp.groundY}, got=${cSan.y}`);
                    if (hz === 60 || f % 4 === 0) {
                      racer.send({ type: 'player_state', state: snap });
                      const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rJoin.playerId)).state;
                      assert.ok(Math.abs(lSan.y - lp.y) < 0.05, `LAN ${pid} snapped at f=${f}: true=${lp.y}, g=${lp.groundY}, got=${lSan.y}`);
                    }
                    if (lp.eliminated) break;
                  }
                } finally {
                  racer.close();
                }
                if (pathType === 'side_dropoff') {
                  assert.ok(sawWaterDrop, `Expected ${pid} to drop off 1.8m bridge into -1.6m river water`);
                }
              }
            }
          } finally {
            host.close();
          }
        });
      }

      // 8. Spoofed groundY: 0.5 loops/variants (Cloud & LAN) and Real-Ramp 45m teleports (Sim, Cloud & LAN) MUST clamp
      {
        const hSimRamp = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
        const cloudRamp = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        const rampExploits = [
          {
            id: 'spoof_g05_loop45',
            label: 'Spoof groundY=0.5 45/1 loop x3',
            z: 0,
            checkSim: false,
            packets: Array.from({ length: 3 }, () => [
              { y: 0, vy: 0, groundY: 0 },
              { y: 0.5, vy: 15, groundY: 0.5 },
              { y: 45, vy: 1, groundY: 0 },
              { y: 20, vy: -25, groundY: 0 },
              { y: 0, vy: 0, groundY: 0 },
            ]).flat(),
            maxPeak: 0.51,
            expectLast: 0,
          },
          {
            id: 'spoof_g05_20_1',
            label: 'Spoof groundY=0.5 20/1',
            z: 0,
            checkSim: false,
            packets: [
              { y: 0, vy: 0, groundY: 0 },
              { y: 0.5, vy: 15, groundY: 0.5 },
              { y: 20, vy: 1, groundY: 0 },
            ],
            maxPeak: 0.51,
            expectLast: 0,
          },
          {
            id: 'spoof_g05_19_16',
            label: 'Spoof groundY=0.5 19/1.6',
            z: 0,
            checkSim: false,
            packets: [
              { y: 0, vy: 0, groundY: 0 },
              { y: 0.5, vy: 15, groundY: 0.5 },
              { y: 19, vy: 1.6, groundY: 0 },
            ],
            maxPeak: 0.51,
            expectLast: 0,
          },
          {
            id: 'spoof_g05_vy0_45_3',
            label: 'Spoof groundY=0.5 vy=0 -> 45/3.0',
            z: 0,
            checkSim: false,
            packets: [
              { y: 0, vy: 0, groundY: 0 },
              { y: 0.5, vy: 0, groundY: 0.5 },
              { y: 45, vy: 3.0, groundY: 0 },
            ],
            maxPeak: 0.51,
            expectLast: 0,
          },
          {
            id: 'spoof_g05_vy200_45_1',
            label: 'Spoof groundY=0.5 vy=200 -> 45/1',
            z: 0,
            checkSim: false,
            packets: [
              { y: 0, vy: 0, groundY: 0 },
              { y: 0.5, vy: 200, groundY: 0.5 },
              { y: 45, vy: 1, groundY: 0 },
            ],
            maxPeak: 0.51,
            expectLast: 0,
          },
          {
            id: 'flat_vy0_45_3_loop',
            label: 'Flat vy=0 -> 45/3.0 loop x3',
            z: 0,
            checkSim: true,
            packets: Array.from({ length: 3 }, () => [
              { y: 0, vy: 0, groundY: 0 },
              { y: 45, vy: 3.0, groundY: 0 },
              { y: 8, vy: -28, groundY: 0 },
              { y: 0, vy: 0, groundY: 0 },
            ]).flat(),
            maxPeak: 0.05,
            expectLast: 0,
          },
          {
            id: 'real_ramp_45_1',
            label: 'RealRamp [0/0, ramp/15, 45/1]',
            z: 43,
            checkSim: true,
            packets: [
              { y: 0, vy: 0, groundY: 0, z: 40 },
              { y: 0.4153846, vy: 15, groundY: 0.4153846, z: 43 },
              { y: 45, vy: 1, groundY: 0, z: 58 },
            ],
            maxPeak: 0.5,
            expectLast: 0,
          },
          {
            id: 'real_ramp_45_14',
            label: 'RealRamp [0/0, ramp/15, 45/1.4]',
            z: 43,
            checkSim: true,
            packets: [
              { y: 0, vy: 0, groundY: 0, z: 40 },
              { y: 0.4153846, vy: 15, groundY: 0.4153846, z: 43 },
              { y: 45, vy: 1.4, groundY: 0, z: 58 },
            ],
            maxPeak: 0.5,
            expectLast: 0,
          },
          {
            id: 'real_ramp_45_16',
            label: 'RealRamp [0/0, ramp/15, 45/1.6]',
            z: 43,
            checkSim: true,
            packets: [
              { y: 0, vy: 0, groundY: 0, z: 40 },
              { y: 0.4153846, vy: 15, groundY: 0.4153846, z: 43 },
              { y: 45, vy: 1.6, groundY: 0, z: 58 },
            ],
            maxPeak: 0.5,
            expectLast: 0,
          },
        ];
        cloudRamp.roomState = {
          hostId: 'h1',
          settings: mods.config.createDefaultRoomSettings(),
          players: rampExploits.map((v) => ({ id: v.id, playerRole: 'cop', copVehicleId: 'cop_tank' })),
        };
        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' } });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            for (const vec of rampExploits) {
              const att = await connectClient();
              try {
                att.send({ type: 'join_room', code: created.code, profile: { name: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank' } });
                const aj = await att.waitFor((m) => m.type === 'room_joined');
                let simPeak = -Infinity, cloudPeak = -Infinity, lanPeak = -Infinity;
                let simLast = 99, cloudLast = 99, lanLast = 99;
                for (let i = 0; i < vec.packets.length; i++) {
                  const pk = { id: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: vec.z, sentAt: i + 1, ...vec.packets[i] };
                  if (vec.checkSim) {
                    hSimRamp.sim.syncRemotePlayers([pk], hSimRamp.sim.localPlayer.id);
                    simLast = hSimRamp.sim.remotePlayers.find((p) => p.id === vec.id).targetY;
                    if (simLast > simPeak) simPeak = simLast;
                  }
                  cloudLast = cloudRamp._sanitizeRemotePlayerState(vec.id, pk).y;
                  if (cloudLast > cloudPeak) cloudPeak = cloudLast;
                  att.send({ type: 'player_state', state: pk });
                  lanLast = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
                  if (lanLast > lanPeak) lanPeak = lanLast;
                }
                if (vec.checkSim) {
                  assert.ok(simPeak <= vec.maxPeak, `Sim ${vec.label} peak ${simPeak} exceeded ${vec.maxPeak}`);
                  assert.equal(simLast, vec.expectLast, `Sim ${vec.label} last must be ${vec.expectLast} (got ${simLast})`);
                }
                assert.ok(cloudPeak <= vec.maxPeak, `Cloud ${vec.label} peak ${cloudPeak} exceeded ${vec.maxPeak}`);
                assert.equal(cloudLast, vec.expectLast, `Cloud ${vec.label} last must be ${vec.expectLast} (got ${cloudLast})`);
                assert.ok(lanPeak <= vec.maxPeak, `LAN ${vec.label} peak ${lanPeak} exceeded ${vec.maxPeak}`);
                assert.equal(lanLast, vec.expectLast, `LAN ${vec.label} last must be ${vec.expectLast} (got ${lanLast})`);
              } finally {
                att.close();
              }
            }
          } finally {
            host.close();
          }
        });
      }

      // 9. Tall-ramp side drop-offs (stunt_park 3.6m ramp) at 60Hz & 240Hz across grav=[0.4, 1.0, 1.6] produce 0 false snaps
      {
        for (const hz of [60, 240]) {
          const dt = 1 / hz;
          for (const gravMult of [0.4, 1.0, 1.6]) {
            const pid = `tall_dropoff_${hz}_${gravMult}`;
            const hTd = await createSimHarness({ playerRole: 'runner', vehicleId: 'f1', civilianOnlyAi: true, trafficDensity: 0, biome: 'city', gravityMult: gravMult });
            const lp = hTd.sim.localPlayer;
            lp.x = -97.5; lp.z = 94.5;
            const rampStartG = hTd.world.getGroundHeight(lp.x, lp.z);
            assert.ok(rampStartG.surface === 'ramp' && rampStartG.y >= 2.8, `Expected tall ramp at (-97.5, 94.5), got ${rampStartG.surface} y=${rampStartG.y}`);
            lp.y = rampStartG.y; lp.groundY = rampStartG.y; lp.angle = Math.PI * 0.5; lp.vx = 18; lp.vz = 0; lp.speed = 18;
            const hRecvTd = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: gravMult });
            const cloudTd = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
            cloudTd.roomState = {
              hostId: 'h1',
              settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
              players: [{ id: pid, playerRole: 'runner', vehicleId: 'f1' }],
            };
            let sawDrop = false;
            for (let f = 0; f < Math.round(hz * 1.0); f++) {
              hTd.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
              if (lp.groundY <= 0.05 && lp.y > 0.5) sawDrop = true;
              const snap = {
                id: pid, playerRole: 'runner', vehicleId: 'f1', flying: false,
                x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY, sentAt: f + 1,
              };
              hRecvTd.sim.syncRemotePlayers([snap], hRecvTd.sim.localPlayer.id);
              const rp = hRecvTd.sim.remotePlayers.find((p) => p.id === pid);
              const cSan = cloudTd._sanitizeRemotePlayerState(pid, snap);
              assert.ok(Math.abs(rp.targetY - lp.y) < 0.05, `Sim ${pid} snapped at f=${f}: true=${lp.y}, got=${rp.targetY}`);
              assert.ok(Math.abs(cSan.y - lp.y) < 0.05, `Cloud ${pid} snapped at f=${f}: true=${lp.y}, got=${cSan.y}`);
            }
            assert.ok(sawDrop, `Expected ${pid} to drop off tall stunt_park ramp side`);
          }
        }
      }

      // 10. Flat-ground 6.5m/5.5m/6.0m -> vy=35 flight loops (inf24, flat_inf_45_g04) and 0.415m/0.5m ramp 6.5m -> vy=35 bypasses MUST clamp across Sim, Cloud & LAN
      {
        const loopExploits = [
          {
            id: 'inf24_g10',
            label: 'inf24 flat-ground 6.5/35 -> 24.4/1.4 x4 (grav=1.0)',
            grav: 1.0,
            checkSim: true,
            packets: Array.from({ length: 4 }, () => [
              { y: 0, vy: 0, groundY: 0 },
              { y: 6.5, vy: 35, groundY: 0 },
              { y: 24.4, vy: 1.4, groundY: 0 },
              { y: 12, vy: -25, groundY: 0 },
              { y: 0, vy: -38, groundY: 0 },
            ]).flat(),
            maxPeak: 0.05,
            expectLast: 0,
          },
          {
            id: 'flat_inf_45_g04',
            label: 'flat_inf_45_g04 flat-ground 6.5/35 -> 45/1 x4 (grav=0.4)',
            grav: 0.4,
            checkSim: true,
            packets: Array.from({ length: 4 }, () => [
              { y: 0, vy: 0, groundY: 0 },
              { y: 6.5, vy: 35, groundY: 0 },
              { y: 45, vy: 1, groundY: 0 },
              { y: 12, vy: -25, groundY: 0 },
              { y: 0, vy: -34, groundY: 0 },
            ]).flat(),
            maxPeak: 0.05,
            expectLast: 0,
          },
          {
            id: 'flat_55_vy35_22',
            label: 'flat [0/0, 5.5/35, 22/1]',
            grav: 1.0,
            checkSim: true,
            packets: [
              { y: 0, vy: 0, groundY: 0 },
              { y: 5.5, vy: 35, groundY: 0 },
              { y: 22, vy: 1, groundY: 0 },
            ],
            maxPeak: 0.05,
            expectLast: 0,
          },
          {
            id: 'flat_60_vy35_24',
            label: 'flat [0/0, 6.0/35, 24/1]',
            grav: 1.0,
            checkSim: true,
            packets: [
              { y: 0, vy: 0, groundY: 0 },
              { y: 6.0, vy: 35, groundY: 0 },
              { y: 24, vy: 1, groundY: 0 },
            ],
            maxPeak: 0.05,
            expectLast: 0,
          },
          {
            id: 'real_ramp_65_vy35_24',
            label: 'real_ramp_65_vy35_24 [0/0, 0.415/15, 6.5/35, 24/1]',
            grav: 1.0,
            checkSim: true,
            packets: [
              { y: 0, vy: 0, groundY: 0, z: 40 },
              { y: 0.4153846, vy: 15, groundY: 0.4153846, z: 43 },
              { y: 6.5, vy: 35, groundY: 0, z: 58 },
              { y: 24, vy: 1, groundY: 0, z: 65 },
            ],
            maxPeak: 0.45,
            expectLast: 0,
          },
          {
            id: 'spoof_g05_65_vy35_24',
            label: 'spoof_g05_65_vy35_24 [0/0, 0.5/15(g=0.5), 6.5/35(g=0), 24/1]',
            grav: 1.0,
            checkSim: false,
            packets: [
              { y: 0, vy: 0, groundY: 0 },
              { y: 0.5, vy: 15, groundY: 0.5 },
              { y: 6.5, vy: 35, groundY: 0 },
              { y: 24, vy: 1, groundY: 0 },
            ],
            maxPeak: 0.51,
            expectLast: 0,
          },
        ];

        for (const grav of [1.0, 0.4]) {
          const subset = loopExploits.filter((v) => v.grav === grav);
          const hSimLoop = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: grav });
          const cloudLoop = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
          cloudLoop.roomState = {
            hostId: 'h1',
            settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: grav }),
            players: subset.map((v) => ({ id: v.id, playerRole: 'cop', copVehicleId: 'cop_tank' })),
          };
          await withLanServer(async ({ connectClient }) => {
            const host = await connectClient();
            try {
              host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: grav } });
              const created = await host.waitFor((m) => m.type === 'room_joined');
              for (const vec of subset) {
                const att = await connectClient();
                try {
                  att.send({ type: 'join_room', code: created.code, profile: { name: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank' } });
                  const aj = await att.waitFor((m) => m.type === 'room_joined');
                  let simPeak = -Infinity, cloudPeak = -Infinity, lanPeak = -Infinity;
                  let simLast = 99, cloudLast = 99, lanLast = 99;
                  for (let i = 0; i < vec.packets.length; i++) {
                    const pk = { id: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: 0, sentAt: i + 1, ...vec.packets[i] };
                    if (vec.checkSim) {
                      hSimLoop.sim.syncRemotePlayers([pk], hSimLoop.sim.localPlayer.id);
                      simLast = hSimLoop.sim.remotePlayers.find((p) => p.id === vec.id).targetY;
                      if (simLast > simPeak) simPeak = simLast;
                    }
                    cloudLast = cloudLoop._sanitizeRemotePlayerState(vec.id, pk).y;
                    if (cloudLast > cloudPeak) cloudPeak = cloudLast;
                    att.send({ type: 'player_state', state: pk });
                    lanLast = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
                    if (lanLast > lanPeak) lanPeak = lanLast;
                  }
                  if (vec.checkSim) {
                    assert.ok(simPeak <= vec.maxPeak, `Sim ${vec.label} peak ${simPeak} exceeded ${vec.maxPeak}`);
                    assert.equal(simLast, vec.expectLast, `Sim ${vec.label} last must be ${vec.expectLast} (got ${simLast})`);
                  }
                  assert.ok(cloudPeak <= vec.maxPeak, `Cloud ${vec.label} peak ${cloudPeak} exceeded ${vec.maxPeak}`);
                  assert.equal(cloudLast, vec.expectLast, `Cloud ${vec.label} last must be ${vec.expectLast} (got ${cloudLast})`);
                  assert.ok(lanPeak <= vec.maxPeak, `LAN ${vec.label} peak ${lanPeak} exceeded ${vec.maxPeak}`);
                  assert.equal(lanLast, vec.expectLast, `LAN ${vec.label} last must be ${vec.expectLast} (got ${lanLast})`);
                } finally {
                  att.close();
                }
              }
            } finally {
              host.close();
            }
          });
        }
      }

      // 11. Legitimate Nuke vy=32 across grav=[0.4, 1.0, 1.6] x [20, 60, 240]Hz x [0, 145, 185, 220]ms -> 0 false snaps across Sim, Cloud & LAN
      {
        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' } });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            for (const gravMult of [0.4, 1.0, 1.6]) {
              host.send({ type: 'update_room_settings', settings: { gravityMult: gravMult } });
              await host.waitFor((m) => m.type === 'room_settings_updated');
              for (const hz of [20, 60, 240]) {
                const dt = 1 / hz;
                const g = 38 * gravMult;
                const frames = [{ y: 0, vy: 0, groundY: 0 }];
                let ny = 0, nvy = 32;
                for (let f = 1; f <= Math.round(hz * 4.5); f++) {
                  nvy -= g * dt;
                  ny += nvy * dt;
                  if (ny <= 0) { ny = 0; nvy = 0; }
                  frames.push({ y: ny, vy: nvy, groundY: 0 });
                }
                for (const cadMs of [0, 145, 185, 220]) {
                  const pid = `nuke_${gravMult}_${hz}_${cadMs}`;
                  const step = cadMs === 0 ? 1 : Math.max(1, Math.round((cadMs / 1000) * hz));
                  const hNuke = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: gravMult });
                  const cloudNuke = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
                  cloudNuke.roomState = {
                    hostId: 'h1',
                    settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
                    players: [{ id: pid, playerRole: 'runner', vehicleId: 'f1' }],
                  };
                  const sampled = [];
                  for (let f = 0; f < frames.length; f += step) {
                    const fr = frames[f];
                    const snap = { id: pid, playerRole: 'runner', vehicleId: 'f1', flying: false, x: 0, z: 0, y: fr.y, vy: fr.vy, groundY: fr.groundY, sentAt: f + 1 };
                    sampled.push(snap);
                    hNuke.sim.syncRemotePlayers([snap], hNuke.sim.localPlayer.id);
                    const rp = hNuke.sim.remotePlayers.find((p) => p.id === pid);
                    const cSan = cloudNuke._sanitizeRemotePlayerState(pid, snap);
                    assert.ok(Math.abs(rp.targetY - fr.y) < 0.05, `Sim ${pid} snapped at f=${f}: true=${fr.y}, got=${rp.targetY}`);
                    assert.ok(Math.abs(cSan.y - fr.y) < 0.05, `Cloud ${pid} snapped at f=${f}: true=${fr.y}, got=${cSan.y}`);
                  }
                  if (hz === 60 && cadMs === 220) {
                    const victim = await connectClient();
                    try {
                      victim.send({ type: 'join_room', code: created.code, profile: { name: pid, playerRole: 'runner', vehicleId: 'f1' } });
                      const vj = await victim.waitFor((m) => m.type === 'room_joined');
                      for (const snap of sampled) {
                        victim.send({ type: 'player_state', state: snap });
                        const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === vj.playerId)).state;
                        assert.ok(Math.abs(lSan.y - snap.y) < 0.05, `LAN ${pid} snapped: true=${snap.y}, got=${lSan.y}`);
                      }
                    } finally {
                      victim.close();
                    }
                  }
                }
              }
            }
          } finally {
            host.close();
          }
        });
      }

      // 12. Legitimate airport 5.0m mega-ramp jump at 220ms cadence (f1 & runner) -> 0 false snaps across Sim, Cloud & LAN
      {
        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' } });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            for (const mode of ['f1', 'runner']) {
              const pid = `airport_5m_${mode}`;
              const hAir = await createSimHarness({
                playerRole: 'runner',
                characterMode: mode === 'runner' ? 'runner' : 'car_driver',
                vehicleId: mode === 'f1' ? 'f1' : 'sedan',
                civilianOnlyAi: true,
                trafficDensity: 0,
                biome: 'city',
              });
              const ch = hAir.world._getOrCreateChunk(6, 6);
              const r = ch.ramps[0];
              assert.equal(r.height, 5.0, 'Expected 5.0m airport mega-ramp in chunk (6,6)');
              const lp = hAir.sim.localPlayer;
              lp.x = r.x; lp.z = r.z - r.length * 0.5 - 12; lp.y = 0; lp.angle = r.angle;
              lp.vx = Math.sin(r.angle) * 58; lp.vz = Math.cos(r.angle) * 58; lp.speed = 58;

              const hRecvAir = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
              const cloudAir = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
              const charMode = mode === 'runner' ? 'runner' : 'car_driver';
              cloudAir.roomState = {
                hostId: 'h1',
                settings: mods.config.createDefaultRoomSettings(),
                players: [{ id: pid, playerRole: 'runner', characterMode: charMode, vehicleId: mode === 'f1' ? 'f1' : 'sedan' }],
              };
              const racer = await connectClient();
              let peakY = 0;
              try {
                racer.send({ type: 'join_room', code: created.code, profile: { name: pid, playerRole: 'runner', characterMode: charMode, vehicleId: mode === 'f1' ? 'f1' : 'sedan' } });
                const rj = await racer.waitFor((m) => m.type === 'room_joined');
                const step = Math.round(0.22 * 60);
                for (let f = 0; f < 110; f++) {
                  hAir.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (f + 1) / 60);
                  if (lp.y > peakY) peakY = lp.y;
                  if (f % step === 0) {
                    const snap = {
                      id: pid, playerRole: 'runner', characterMode: charMode, vehicleId: mode === 'f1' ? 'f1' : 'sedan', flying: false,
                      x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY, sentAt: f + 1,
                    };
                    hRecvAir.sim.syncRemotePlayers([snap], hRecvAir.sim.localPlayer.id);
                    const rp = hRecvAir.sim.remotePlayers.find((p) => p.id === pid);
                    const cSan = cloudAir._sanitizeRemotePlayerState(pid, snap);
                    racer.send({ type: 'player_state', state: snap });
                    const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === rj.playerId)).state;
                    assert.ok(Math.abs(rp.targetY - lp.y) < 0.05, `Sim ${pid} snapped at f=${f}: true=${lp.y}, got=${rp.targetY}`);
                    assert.ok(Math.abs(cSan.y - lp.y) < 0.05, `Cloud ${pid} snapped at f=${f}: true=${lp.y}, got=${cSan.y}`);
                    assert.ok(Math.abs(lSan.y - lp.y) < 0.05, `LAN ${pid} snapped at f=${f}: true=${lp.y}, got=${lSan.y}`);
                  }
                }
                assert.ok(peakY > 8.0, `Expected airport 5.0m ramp peak > 8.0m (got ${peakY.toFixed(2)})`);
              } finally {
                racer.close();
              }
            }
          } finally {
            host.close();
          }
        });
      }

      // 13. Legitimate runner building-collision ragdoll bounce (vy=7.5 at y=0 after falling from jump) -> 0 false snaps across Sim, Cloud & LAN
      {
        const hRag = await createSimHarness({
          playerRole: 'runner',
          characterMode: 'runner',
          vehicleId: 'sedan',
          civilianOnlyAi: true,
          trafficDensity: 0,
          biome: 'city',
          gravityMult: 0.4,
        });
        const lp = hRag.sim.localPlayer;
        lp.x = 40.1; lp.z = 22.0; lp.y = 0; lp.angle = 0; lp.vx = 0; lp.vz = 55; lp.speed = 55; lp.vy = 2.0;
        const simRagFrames = [];
        let sawRealRagdoll = false;
        for (let f = 0; f < 45; f++) {
          hRag.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (f + 1) / 60);
          if (lp.ragdollTimer > 0 && lp.vy >= 7.0) sawRealRagdoll = true;
          simRagFrames.push({ x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY });
        }
        assert.ok(sawRealRagdoll, 'Expected real runner building collision to trigger vy=7.5 ragdoll bounce');

        const fallReboundFrames = [
          { y: 0, vy: 0, groundY: 0 },
          { y: 2.0, vy: 20, groundY: 0 },
          { y: 6.0, vy: 1.0, groundY: 0 },
          { y: 2.0, vy: -20, groundY: 0 },
          { y: 0.366, vy: -22.256, groundY: 0 },
          { y: 0.0, vy: 7.5, groundY: 0 },
          { y: 0.121, vy: 7.247, groundY: 0 },
          { y: 0.237, vy: 6.994, groundY: 0 },
          { y: 0.75, vy: 1.0, groundY: 0 },
          { y: 0.2, vy: -5.0, groundY: 0 },
          { y: 0, vy: 0, groundY: 0 },
        ];

        const hRecvRag = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: 0.4 });
        const cloudRag = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
        cloudRag.roomState = {
          hostId: 'h1',
          settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: 0.4 }),
          players: [
            { id: 'rag_real', playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan' },
            { id: 'rag_fall', playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan' },
          ],
        };
        await withLanServer(async ({ connectClient }) => {
          const host = await connectClient();
          const pReal = await connectClient();
          const pFall = await connectClient();
          try {
            host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 0.4 } });
            const created = await host.waitFor((m) => m.type === 'room_joined');
            pReal.send({ type: 'join_room', code: created.code, profile: { name: 'RagReal', playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan' } });
            const rj1 = await pReal.waitFor((m) => m.type === 'room_joined');
            pFall.send({ type: 'join_room', code: created.code, profile: { name: 'RagFall', playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan' } });
            const rj2 = await pFall.waitFor((m) => m.type === 'room_joined');

            for (const [pid, client, jid, frames] of [
              ['rag_real', pReal, rj1.playerId, simRagFrames],
              ['rag_fall', pFall, rj2.playerId, fallReboundFrames],
            ]) {
              for (let i = 0; i < frames.length; i++) {
                const fr = frames[i];
                const snap = { id: pid, playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan', flying: false, x: 40.1, z: 22, ...fr, sentAt: i + 1 };
                hRecvRag.sim.syncRemotePlayers([snap], hRecvRag.sim.localPlayer.id);
                const rp = hRecvRag.sim.remotePlayers.find((p) => p.id === pid);
                const cSan = cloudRag._sanitizeRemotePlayerState(pid, snap);
                client.send({ type: 'player_state', state: snap });
                const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === jid)).state;
                assert.ok(Math.abs(rp.targetY - fr.y) < 0.05, `Sim ${pid} snapped at i=${i}: true=${fr.y}, got=${rp.targetY}`);
                assert.ok(Math.abs(cSan.y - fr.y) < 0.05, `Cloud ${pid} snapped at i=${i}: true=${fr.y}, got=${cSan.y}`);
                assert.ok(Math.abs(lSan.y - fr.y) < 0.05, `LAN ${pid} snapped at i=${i}: true=${fr.y}, got=${lSan.y}`);
              }
            }
          } finally {
            host.close();
            pReal.close();
            pFall.close();
          }
        });
      }
    },
  },
  {
    id: 'T5-ADV-41',
    tier: 5,
    feature: 'F1+F2',
    name: 'BUG-36: Static HTML Range Slider Bounds Match config.js & main.js Exactly (#rng-gravity, #rng-cop-intensity & All Tuning Sliders)',
    async run() {
      const mods = await loadModules();
      const html = await readPublicText('public/index.html');

      const getRangeAttrs = (id) => {
        const re = new RegExp(`<input[^>]*\\bid=["']${escapeRegex(id)}["'][^>]*>`, 'i');
        const m = re.exec(html);
        assert.ok(m, `Missing <input> #${id} in public/index.html`);
        const tag = m[0];
        const minM = /\bmin=["']([^"']+)["']/i.exec(tag);
        const maxM = /\bmax=["']([^"']+)["']/i.exec(tag);
        assert.ok(minM && maxM, `Missing min/max attributes on #${id}`);
        return { min: Number(minM[1]), max: Number(maxM[1]) };
      };

      const grav = getRangeAttrs('rng-gravity');
      assert.equal(grav.min, 0.4, `#rng-gravity min must be 0.4 (got ${grav.min})`);
      assert.equal(grav.max, 1.6, `#rng-gravity max must be 1.6 (got ${grav.max})`);

      const copInt = getRangeAttrs('rng-cop-intensity');
      assert.equal(copInt.min, 0.4, `#rng-cop-intensity min must be 0.4 (got ${copInt.min})`);
      assert.equal(copInt.max, 2.0, `#rng-cop-intensity max must be 2.0 (got ${copInt.max})`);

      const bldg = getRangeAttrs('rng-building-destruction');
      assert.equal(bldg.min, mods.config.BUILDING_DESTRUCTION_BOUNDS.min);
      assert.equal(bldg.max, mods.config.BUILDING_DESTRUCTION_BOUNDS.max);

      const vtPairs = [
        ['rng-speed-mult', 'speedMult'],
        ['rng-drift-mult', 'driftMult'],
        ['rng-mass-mult', 'massMult'],
        ['rng-scale-mult', 'scaleMult'],
        ['rng-racer-hp-mult', 'hpMult'],
        ['rng-cop-missile-reload', 'missileReloadSec'],
        ['rng-cop-missile-speed', 'missileSpeedMult'],
        ['rng-cop-missile-homing', 'missileHomingMult'],
      ];
      for (const [id, key] of vtPairs) {
        const attrs = getRangeAttrs(id);
        const bounds = mods.config.VEHICLE_TUNING_BOUNDS[key];
        assert.equal(attrs.min, bounds.min, `#${id} min must match VEHICLE_TUNING_BOUNDS.${key}.min`);
        assert.equal(attrs.max, bounds.max, `#${id} max must match VEHICLE_TUNING_BOUNDS.${key}.max`);
      }
    },
  },
  {
    id: 'T5-ADV-42',
    tier: 5,
    feature: 'F7+F5',
    name: 'BUG-37: Party tactical_nuke Rejects Self-Targeting (targetId === playerId) in AbilitySystem, LAN WS & Cloud MQTT',
    async run() {
      const mods = await loadModules();
      const world = new mods.world.World(777123, 'city');
      const ab = new mods.abilities.AbilitySystem(mods.config.createDefaultSettings());

      const localP = {
        id: 'local_victim', name: 'Local', alive: true, x: 5, y: 0, z: 5,
        vx: 0, vy: 0, vz: 0, hp: 200, maxHp: 200, radius: 2.1,
        items: ab.createPlayerItemState(), activeBuffs: {},
      };
      const attacker = {
        id: 'self_nuker', name: 'SelfNuker', alive: true, x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0, hp: 200, maxHp: 200, radius: 2.1,
        items: ab.createPlayerItemState(), activeBuffs: {},
      };

      // 1. AbilitySystem.spawnNetworkAbilityEvent must reject targetId === playerId
      ab.spawnNetworkAbilityEvent(
        { abilityId: 'tactical_nuke', playerId: 'self_nuker', targetId: 'self_nuker', x: 0, y: 0, z: 0, countdownMult: 0.4 },
        { world, isParty: true, localPlayer: localP, remotePlayers: [attacker] }
      );
      assert.equal(ab.getProjectiles().filter((p) => p.type === 'tactical_nuke').length, 0, 'Self-targeted tactical_nuke must spawn 0 projectiles');
      assert.equal(localP.hp, 200, 'Self-targeted tactical_nuke must inflict 0 collateral damage on nearby localPlayer');

      // 2. LAN WS server.mjs drops self-targeted tactical_nuke & missing targetId
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' } });
          const hj = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: hj.code, profile: { name: 'Guest' } });
          const gj = await guest.waitFor((m) => m.type === 'room_joined');

          guest.send({ type: 'ability_event', event: { abilityId: 'tactical_nuke', targetId: gj.playerId, x: 0, y: 0, z: 0 } });
          guest.send({ type: 'ability_event', event: { abilityId: 'tactical_nuke', x: 0, y: 0, z: 0 } });

          const flushP = host.waitFor((m) => m.type === 'ability_event' && m.event?.abilityId === 'homing_rocket');
          guest.send({ type: 'ability_event', event: { abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 } });
          await flushP;

          const leakedNukes = host.drainMessages().filter((m) => m.type === 'ability_event' && m.event?.abilityId === 'tactical_nuke');
          assert.equal(leakedNukes.length, 0, 'LAN must drop self-targeted or targetless tactical_nuke');

          // Valid rival targetId still relays
          const validP = host.waitFor((m) => m.type === 'ability_event' && m.event?.abilityId === 'tactical_nuke');
          guest.send({ type: 'ability_event', event: { abilityId: 'tactical_nuke', targetId: hj.playerId, x: 0, y: 0, z: 0 } });
          const validMsg = await validP;
          assert.equal(validMsg.event.targetId, hj.playerId);
        } finally {
          host.close();
          guest.close();
        }
      });

      // 3. Cloud MQTT drops self-targeted tactical_nuke
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'Host', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'Guest', ready: true });
          await gjP;

          const seenNukes = [];
          host.on('ability_event', (ev) => { if (ev.abilityId === 'tactical_nuke') seenNukes.push(ev); });

          guest.sendAbilityEvent({ abilityId: 'tactical_nuke', targetId: guest.playerId, x: 0, y: 0, z: 0 });
          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'ability_event', playerId: guest.playerId, event: { abilityId: 'tactical_nuke', playerId: guest.playerId, targetId: guest.playerId, x: 0, y: 0, z: 0 } },
          });

          const flushP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'homing_rocket') res(ev); }));
          guest.sendAbilityEvent({ abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 });
          await flushP;

          assert.equal(seenNukes.length, 0, 'Cloud must drop self-targeted tactical_nuke');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-43',
    tier: 5,
    feature: 'F7',
    name: 'BUG-38: pvp_bump Requires Valid Non-Self targetId Across Simulation, LAN WS, Cloud MQTT & main.js Bystander FX',
    async run() {
      const mods = await loadModules();
      const mainJs = await readPublicText('public/js/main.js');

      // 1. Simulation.applyIncomingPvpBump rejects targetId: null/empty/mismatch/self
      const h = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0 });
      const lp = h.sim.localPlayer;
      lp.id = 'bystander_1';
      lp.vx = 0; lp.vy = 0; lp.vz = 0; lp.spinOutTimer = 0;

      h.sim.applyIncomingPvpBump({ fromId: 'att', targetId: null, vx: 120, vy: 25, vz: 120, spinOut: 3, power: true });
      h.sim.applyIncomingPvpBump({ fromId: 'att', targetId: '', vx: 120, vy: 25, vz: 120, spinOut: 3, power: true });
      h.sim.applyIncomingPvpBump({ fromId: 'att', targetId: 'other_player', vx: 120, vy: 25, vz: 120, spinOut: 3, power: true });
      h.sim.applyIncomingPvpBump({ fromId: 'bystander_1', targetId: 'bystander_1', vx: 120, vy: 25, vz: 120, spinOut: 3, power: true });
      assert.equal(lp.vx, 0);
      assert.equal(lp.vy, 0);
      assert.equal(lp.vz, 0);
      assert.equal(lp.spinOutTimer, 0);

      // Valid matching targetId still applies
      h.sim.applyIncomingPvpBump({ fromId: 'att', targetId: 'bystander_1', vx: 20, vy: 5, vz: 0, spinOut: 1.0 });
      assert.equal(lp.vx, 20);

      // 2. main.js pvp_bump handler gates applyIncomingPvpBump + cameraShake/sound/toast on targetId === String(this.net.playerId)
      const handlerMatch = mainJs.match(/this\.net\.on\('pvp_bump',[\s\S]{0,600}?\}\);/);
      assert.ok(handlerMatch, 'main.js must register net.on("pvp_bump")');
      assert.ok(
        handlerMatch[0].includes('bump.targetId') && handlerMatch[0].includes('this.net.playerId'),
        'main.js pvp_bump listener must gate shake/sound/toast on targetId === this.net.playerId'
      );

      // 3. LAN WS server.mjs drops targetId: null, empty, and self-bump
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' } });
          const hj = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: hj.code, profile: { name: 'Guest' } });
          const gj = await guest.waitFor((m) => m.type === 'room_joined');

          guest.send({ type: 'pvp_bump', targetId: null, vx: 50, vy: 10, vz: 50 });
          guest.send({ type: 'pvp_bump', targetId: '', vx: 50, vy: 10, vz: 50 });
          guest.send({ type: 'pvp_bump', targetId: gj.playerId, vx: 50, vy: 10, vz: 50 });
          guest.send({ type: 'pvp_bump', targetId: 'ghost_id', vx: 50, vy: 10, vz: 50 });

          const flushP = host.waitFor((m) => m.type === 'pvp_bump' && m.targetId === hj.playerId);
          guest.send({ type: 'pvp_bump', targetId: hj.playerId, vx: 15, vy: 4, vz: 0 });
          await flushP;

          const leaked = host.drainMessages().filter((m) => m.type === 'pvp_bump' && m.targetId !== hj.playerId);
          assert.equal(leaked.length, 0, 'LAN must drop invalid/null/self pvp_bump');
        } finally {
          host.close();
          guest.close();
        }
      });

      // 4. Cloud MQTT drops targetId: null/empty/self on send and receive
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'Host', ready: true }, {});
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'Guest', ready: true });
          await gjP;

          const badBumps = [];
          host.on('pvp_bump', (b) => { if (b.targetId !== hj.playerId) badBumps.push(b); });

          guest.sendPvpBump({ targetId: null, vx: 50, vy: 10, vz: 50 });
          guest.sendPvpBump({ targetId: guest.playerId, vx: 50, vy: 10, vz: 50 });
          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'pvp_bump', fromId: guest.playerId, targetId: null, vx: 50, vy: 10, vz: 50 },
          });

          const validP = new Promise((res) => host.on('pvp_bump', (b) => { if (b.targetId === hj.playerId) res(b); }));
          guest.sendPvpBump({ targetId: hj.playerId, vx: 15, vy: 4, vz: 0 });
          await validP;

          assert.equal(badBumps.length, 0, 'Cloud must drop targetId:null and self pvp_bump');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-44',
    tier: 5,
    feature: 'F7+F6',
    name: 'BUG-39: LAN & Cloud Cap building_damage (<=2500) and Drop Spatially Impossible (>600m) Building Damage',
    async run() {
      // 1. LAN WS server.mjs
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { destructibleBuildingsEnabled: true } });
          const hj = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: hj.code, profile: { name: 'Guest' } });
          const gj = await guest.waitFor((m) => m.type === 'room_joined');

          const stP = host.waitFor((m) => m.type === 'player_state' && m.playerId === gj.playerId);
          guest.send({ type: 'player_state', state: { x: 0, y: 0, z: 0 } });
          await stP;

          // Far 2828m building_damage at (2000,2000), batched distant chunk (40,40), mismatched chunkKey vs buildingId, & omitted-colon without coords must be dropped
          guest.send({ type: 'building_damage', buildingId: '0,0:b0', damage: 999999999, x: 2000, z: 2000, destroyed: false });
          guest.send({ type: 'building_damage', events: [{ buildingId: '40,40:b0', damage: 500, destroyed: true }] });
          guest.send({ type: 'building_damage', buildingId: '18,18:b0', chunkKey: '0,0', damage: 2500, destroyed: true });
          guest.send({ type: 'building_damage', events: [{ buildingId: '18,18:b1', chunkKey: '0,0', damage: 2500, destroyed: true }] });
          guest.send({ type: 'building_damage', buildingId: 'no_colon_bldg', damage: 2500, destroyed: true });

          // Nearby building_damage with spoofed huge damage must cap <= 2500
          const nearP = host.waitFor((m) => m.type === 'building_damage' && m.buildingId === '0,0:b1');
          guest.send({ type: 'building_damage', buildingId: '0,0:b1', damage: 999999999, hp: 999999, maxHp: 999999, x: 15, z: 15, destroyed: false });
          const nearMsg = await nearP;
          assert.ok(nearMsg.damage <= 2500, `LAN building_damage must cap damage <= 2500 (got ${nearMsg.damage})`);
          assert.ok(nearMsg.hp <= 5000 && nearMsg.maxHp <= 5000, 'LAN building_damage must cap hp/maxHp <= 5000');

          const farLeaked = host.drainMessages().filter((m) => m.type === 'building_damage' && m.buildingId !== '0,0:b1');
          assert.equal(farLeaked.length, 0, 'LAN must drop far (>600m) building_damage');
        } finally {
          host.close();
          guest.close();
        }
      });

      // 2. Cloud MQTT
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'Host', ready: true }, { destructibleBuildingsEnabled: true });
          const hj = await hjP;
          const gjP = new Promise((res) => guest.on('room_joined', res));
          await guest.joinRoom(hj.code, { name: 'Guest', ready: true });
          await gjP;

          const stP = new Promise((res) => host.on('player_state', (s) => { if (s.id === guest.playerId) res(s); }));
          guest.sendPlayerState({ x: 0, y: 0, z: 0 }, true);
          await stP;

          const seenFar = [];
          host.on('building_damage', (m) => { if (m.buildingId !== '0,0:b1') seenFar.push(m); });

          guest.sendBuildingDamage({ buildingId: '0,0:b0', damage: 999999999, x: 2000, z: 2000, destroyed: false });
          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'building_damage', playerId: guest.playerId, buildingId: '0,0:b0', damage: 1000000, x: 2000, z: 2000, destroyed: false },
          });
          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'building_damage', playerId: guest.playerId, events: [{ buildingId: '40,40:b0', damage: 500, destroyed: true }] },
          });
          guest.sendBuildingDamage({ buildingId: '18,18:b0', chunkKey: '0,0', damage: 2500, destroyed: true });
          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'building_damage', playerId: guest.playerId, buildingId: '18,18:b0', chunkKey: '0,0', damage: 2500, destroyed: true },
          });
          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: guest.playerId,
            msg: { type: 'building_damage', playerId: guest.playerId, buildingId: 'no_colon_bldg', damage: 2500, destroyed: true },
          });

          const nearP = new Promise((res) => host.on('building_damage', (m) => { if (m.buildingId === '0,0:b1') res(m); }));
          guest.sendBuildingDamage({ buildingId: '0,0:b1', damage: 999999999, hp: 999999, maxHp: 999999, x: 15, z: 15, destroyed: false });
          const nearMsg = await nearP;
          assert.ok(nearMsg.damage <= 2500, `Cloud building_damage must cap damage <= 2500 (got ${nearMsg.damage})`);
          assert.ok(nearMsg.hp <= 5000 && nearMsg.maxHp <= 5000, 'Cloud building_damage must cap hp/maxHp <= 5000');
          assert.equal(seenFar.length, 0, 'Cloud must drop far (>600m) building_damage');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-45',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-40: 3-Layer flatRampSkipAllowed Stationary/Moving 18.69m Loop Exploits Clamp Across Sim/Cloud/LAN While Legitimate 3-Ramp Runner+Sugar Skip Matrix Passes',
    async run() {
      const mods = await loadModules();

      const buildFlatArc = (y0, vy0, moveX = false, cycleIdx = 0) => {
        const baseZ = moveX ? -200 : 0;
        const x = moveX ? 240 : 0;
        const pkts = [{ x, z: baseZ, y: 0, vy: 0, groundY: 0 }];
        let y = y0;
        let vy = vy0;
        let z = moveX ? baseZ + 15 : 0;
        for (let i = 0; i < 45; i++) {
          pkts.push({ x, z, y, vy, groundY: 0 });
          vy -= 38 * 0.05;
          y += vy * 0.05;
          if (moveX) z += 2;
          if (y <= 0) {
            if (!moveX) pkts.push({ x, z, y: 0, vy: 0, groundY: 0 });
            break;
          }
        }
        return pkts;
      };

      // 1. Stationary (0/0 -> 4.75/33.5) single arc & 3-cycle loop, moving (dxz=15 -> 4.75/33.5), and moving (dxz=15 -> 4.58/33.7) 3-cycle 1-frame loop
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 1.0 } });
          const created = await host.waitFor((m) => m.type === 'room_joined');

          const vectors = [
            { id: 'stat_475_335', y0: 4.75, vy0: 33.5, moveX: false, expectPeaks: [0, 0, 0] },
            { id: 'mov_475_335', y0: 4.75, vy0: 33.5, moveX: true, expectPeaks: [0, 0, 0] },
            { id: 'mov_458_337', y0: 4.58, vy0: 33.7, moveX: true, expectSimPeaks: [0, 0, 0], expectPeaks: [18.69, 0, 0] },
          ];

          const hSim = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: 1.0 });
          const cloud = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
          cloud.roomState = {
            hostId: 'h1',
            settings: mods.config.createDefaultRoomSettings(),
            players: vectors.map((v) => ({ id: v.id, playerRole: 'cop', copVehicleId: 'cop_tank' })),
          };

          for (const vec of vectors) {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');

              let seq = 1;
              const simPeaks = [];
              const cloudPeaks = [];
              const lanPeaks = [];
              for (let c = 0; c < 3; c++) {
                let sp = 0;
                let cp = 0;
                let lp = 0;
                for (const pk of buildFlatArc(vec.y0, vec.vy0, vec.moveX, c)) {
                  const snap = { id: vec.id, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...pk, sentAt: seq++ };
                  hSim.sim.syncRemotePlayers([snap], hSim.sim.localPlayer.id);
                  sp = Math.max(sp, hSim.sim.remotePlayers.find((p) => p.id === vec.id).targetY);
                  cp = Math.max(cp, cloud._sanitizeRemotePlayerState(vec.id, snap).y);
                  att.send({ type: 'player_state', state: snap });
                  const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state;
                  lp = Math.max(lp, lSan.y);
                }
                simPeaks.push(Number(sp.toFixed(2)));
                cloudPeaks.push(Number(cp.toFixed(2)));
                lanPeaks.push(Number(lp.toFixed(2)));
              }

              assert.deepEqual(simPeaks, vec.expectSimPeaks ?? vec.expectPeaks, `Sim ${vec.id} peaks mismatch: ${JSON.stringify(simPeaks)}`);
              assert.deepEqual(cloudPeaks, vec.expectPeaks, `Cloud ${vec.id} peaks mismatch: ${JSON.stringify(cloudPeaks)}`);
              assert.deepEqual(lanPeaks, vec.expectPeaks, `LAN ${vec.id} peaks mismatch: ${JSON.stringify(lanPeaks)}`);
            } finally {
              att.close();
            }
          }
        } finally {
          host.close();
        }
      });

      // 2. Legitimate runner+sugar ramp-skip transitions across city_0, stunt_park 3.6m, airport 5.0m ([0, 145, 185, 220]ms x grav=[0.4, 1.0, 1.6]) produce 0 false snaps
      const r2 = (n) => Number(n.toFixed(2));
      const rampSpecs = [
        { name: 'city_0', startX: 0, startZ: 25, angle: 0 },
        { name: 'stunt_3.6', startX: -97.5, startZ: 80, angle: 0 },
        { name: 'airport_5.0', startX: null, startZ: null, angle: null },
      ];
      for (const rSpec of rampSpecs) {
        for (const gravMult of [0.4, 1.0, 1.6]) {
          for (const hz of [20, 60, 144, 240]) {
            const dt = 1 / hz;
            const hSrc = await createSimHarness({
              playerRole: 'runner',
              characterMode: 'runner',
              vehicleId: 'sedan',
              civilianOnlyAi: true,
              trafficDensity: 0,
              biome: 'city',
              gravityMult: gravMult,
            });
            const lp = hSrc.sim.localPlayer;
            if (rSpec.name === 'airport_5.0') {
              const r = hSrc.world._getOrCreateChunk(6, 6).ramps[0];
              lp.x = r.x; lp.z = r.z - r.length * 0.5 - 12; lp.y = 0; lp.angle = r.angle;
              lp.vx = Math.sin(r.angle) * 85; lp.vz = Math.cos(r.angle) * 85; lp.speed = 85;
            } else {
              lp.x = rSpec.startX; lp.z = rSpec.startZ; lp.y = 0; lp.angle = rSpec.angle;
              lp.vx = 0; lp.vz = 85; lp.speed = 85;
            }
            const frames = [];
            let launched = false;
            for (let f = 0; f < Math.round(hz * (gravMult < 1 ? 3.5 : 1.8)); f++) {
              lp.items.sugarTimer = 10; lp.sugarActive = true; lp.activeBuffs.sugar = true;
              hSrc.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
              frames.push({ x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY });
              if (lp.y > 2.0) launched = true;
              if (launched && lp.grounded && lp.y <= lp.groundY + 0.05) break;
            }
            for (const cadMs of [0, 145, 185, 220]) {
              const step = cadMs === 0 ? 1 : Math.max(1, Math.round((cadMs / 1000) * hz));
              const pid = `rs_${rSpec.name}_${gravMult}_${hz}_${cadMs}`;
              const hRecv = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: gravMult });
              const cloudRs = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
              cloudRs.roomState = {
                hostId: 'h1',
                settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
                players: [{ id: pid, playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan' }],
              };
              for (let f = 0; f < frames.length; f += step) {
                const fr = frames[f];
                const snap = {
                  id: pid, playerRole: 'runner', characterMode: 'runner', vehicleId: 'sedan', flying: false,
                  x: r2(fr.x), y: r2(fr.y), z: r2(fr.z), vx: r2(fr.vx), vy: r2(fr.vy), vz: r2(fr.vz), groundY: r2(fr.groundY), sentAt: f + 1,
                };
                hRecv.sim.syncRemotePlayers([snap], hRecv.sim.localPlayer.id);
                const rp = hRecv.sim.remotePlayers.find((p) => p.id === pid);
                const cSan = cloudRs._sanitizeRemotePlayerState(pid, snap);
                assert.ok(Math.abs(rp.targetY - snap.y) < 0.05, `Sim ${pid} snapped at f=${f}: true=${snap.y}, got=${rp.targetY}`);
                assert.ok(Math.abs(cSan.y - snap.y) < 0.05, `Cloud ${pid} snapped at f=${f}: true=${snap.y}, got=${cSan.y}`);
              }
            }
          }
        }
      }
    },
  },
  {
    id: 'T5-ADV-46',
    tier: 5,
    feature: 'F6',
    name: 'BUG-41: sim.updateSettings Before world.updateOptions Properly Bumps buildingVersion & Rebuilds Renderer3D Intact Building Geometry',
    async run() {
      const mods = await loadModules();
      const h = await createSimHarness({
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 2.0,
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const chunk0 = h.world._getOrCreateChunk(0, 0);
      const b0 = chunk0.buildings[0];
      assert.ok(b0, 'Expected building in chunk (0,0)');

      const dmgRes = h.world.damageBuilding(b0, 99999);
      assert.equal(dmgRes.destroyed, true, 'Building b0 must be destroyed');
      assert.equal(h.world.getBuildingState(b0).destroyed, true);

      const renderer = new mods.renderer3d.Renderer3D(null);
      const rubbleArr = renderer._getOrBuildStaticChunk(chunk0, h.world, h.world.biome);
      const verAfterDestroy = h.world.buildingVersion;
      assert.ok(verAfterDestroy >= 1);

      // Exact main.js:5179-5181 / 5220-5237 call sequence: sim.updateSettings BEFORE world.updateOptions
      h.sim.updateSettings({ destructibleBuildingsEnabled: false });
      h.world.updateOptions({ destructibleBuildingsEnabled: false });

      assert.ok(
        h.world.buildingVersion > verAfterDestroy,
        `world.buildingVersion must increment when toggled OFF via sim.updateSettings -> world.updateOptions (before=${verAfterDestroy}, after=${h.world.buildingVersion})`
      );
      assert.equal(h.world.dirtyBuildingChunkKeys.has(chunk0.key), true, 'Affected chunk must be marked dirty');
      assert.equal(h.world.getBuildingState(b0).destroyed, false);
      const bCx = (b0.minX + b0.maxX) * 0.5;
      const bCz = (b0.minZ + b0.maxZ) * 0.5;
      assert.equal(h.world.resolveBuildingCollision({ x: bCx, y: 0, z: bCz, vx: 0, vz: 0, radius: 2.0 }).hit, true);

      const intactArr = renderer._getOrBuildStaticChunk(chunk0, h.world, h.world.biome);
      assert.notEqual(
        intactArr.length,
        rubbleArr.length,
        `Renderer3D must rebuild intact solid building geometry instead of serving stale rubble (rubble=${rubbleArr.length}, intact=${intactArr.length})`
      );

      // Toggling back ON in same round also bumps buildingVersion and restores rubble visual + collision bypass
      const verBeforeOn = h.world.buildingVersion;
      h.sim.updateSettings({ destructibleBuildingsEnabled: true });
      h.world.updateOptions({ destructibleBuildingsEnabled: true });
      assert.ok(h.world.buildingVersion > verBeforeOn);
      const rubbleAgainArr = renderer._getOrBuildStaticChunk(chunk0, h.world, h.world.biome);
      assert.equal(rubbleAgainArr.length, rubbleArr.length);
      assert.equal(h.world.resolveBuildingCollision({ x: bCx, y: 0, z: bCz, vx: 0, vz: 0, radius: 2.0 }).hit, false);
    },
  },
  {
    id: 'T5-ADV-47',
    tier: 5,
    feature: 'F7+F5',
    name: 'BUG-42: Cloud MQTT tactical_nuke Rejects Eliminated & Unknown targetId and Never Poisons _recentNukeTargets Exemption',
    async run() {
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const attacker = createCloudClient();
        const deadGuest = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'Host', ready: true }, { destructibleBuildingsEnabled: true });
          const hj = await hjP;
          const ajP = new Promise((res) => attacker.on('room_joined', res));
          await attacker.joinRoom(hj.code, { name: 'Attacker', ready: true });
          await ajP;
          const djP = new Promise((res) => deadGuest.on('room_joined', res));
          await deadGuest.joinRoom(hj.code, { name: 'DeadGuest', ready: true });
          await djP;

          const cdP = new Promise((res) => attacker.on('match_countdown', res));
          host.startMatch(654321);
          await cdP;

          // Record DeadGuest position far away (e.g. x=1200, z=1200) then eliminate DeadGuest
          const dPosP = new Promise((res) => host.on('player_state', (s) => { if (s.id === deadGuest.playerId) res(s); }));
          deadGuest.sendPlayerState({ x: 1200, y: 0, z: 1200 }, true);
          await dPosP;
          const elimHostP = new Promise((res) => host.on('player_eliminated', (m) => { if (m.playerId === deadGuest.playerId) res(m); }));
          const elimAttackerP = new Promise((res) => attacker.on('player_eliminated', (m) => { if (m.playerId === deadGuest.playerId) res(m); }));
          deadGuest.sendPlayerEliminated('wrecked', 'Host', 2, 0, 0);
          await Promise.all([elimHostP, elimAttackerP]);

          const aPosP = new Promise((res) => host.on('player_state', (s) => { if (s.id === attacker.playerId) res(s); }));
          attacker.sendPlayerState({ x: 0, y: 0, z: 0 }, true);
          await aPosP;

          const seenNukes = [];
          const seenFarBldg = [];
          host.on('ability_event', (ev) => { if (ev.abilityId === 'tactical_nuke') seenNukes.push(ev); });
          host.on('building_damage', (m) => { if (m.buildingId === '20,20:b0') seenFarBldg.push(m); });

          // Outbound send & raw env:peer injection for eliminated targetId and unknown ghost_999
          attacker.sendAbilityEvent({ abilityId: 'tactical_nuke', targetId: deadGuest.playerId, x: 1200, y: 0, z: 1200 });
          attacker.sendAbilityEvent({ abilityId: 'tactical_nuke', targetId: 'ghost_999', x: 0, y: 0, z: 0 });
          const topic = `smashykart/v2/room/${hj.code}`;
          broker.publishRaw(topic, {
            env: 'peer',
            from: attacker.playerId,
            msg: { type: 'ability_event', playerId: attacker.playerId, event: { abilityId: 'tactical_nuke', playerId: attacker.playerId, targetId: deadGuest.playerId, x: 1200, y: 0, z: 1200 } },
          });
          broker.publishRaw(topic, {
            env: 'peer',
            from: attacker.playerId,
            msg: { type: 'ability_event', playerId: attacker.playerId, event: { abilityId: 'tactical_nuke', playerId: attacker.playerId, targetId: 'ghost_999', x: 0, y: 0, z: 0 } },
          });

          // Attempt far building_damage near DeadGuest (1200,1200) — must NOT get a false _recentNukeTargets exemption!
          broker.publishRaw(topic, {
            env: 'peer',
            from: attacker.playerId,
            msg: { type: 'building_damage', playerId: attacker.playerId, buildingId: '20,20:b0', cause: 'tactical_nuke', damage: 500, destroyed: true, x: 1210, z: 1210 },
          });

          const flushP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'homing_rocket') res(ev); }));
          attacker.sendAbilityEvent({ abilityId: 'homing_rocket', x: 1, y: 0, z: 1, angle: 0 });
          await flushP;

          assert.equal(seenNukes.length, 0, 'Cloud MQTT must drop tactical_nuke targeting eliminated or non-existent targetId');
          assert.equal(host._recentNukeTargets.has(attacker.playerId), false, 'Rejected dead/unknown tactical_nuke must never poison _recentNukeTargets');
          assert.equal(attacker._recentNukeTargets.has(attacker.playerId), false, 'Outbound rejected dead/unknown tactical_nuke must never write _recentNukeTargets');
          assert.equal(seenFarBldg.length, 0, 'Far building_damage near dead target must be dropped without false nuke exemption');

          // Valid alive rival targetId still succeeds
          const validP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'tactical_nuke' && ev.targetId === hj.playerId) res(ev); }));
          attacker.sendAbilityEvent({ abilityId: 'tactical_nuke', targetId: hj.playerId, x: 0, y: 0, z: 0 });
          const validEv = await validP;
          assert.equal(validEv.targetId, hj.playerId);
        } finally {
          host.disconnect();
          attacker.disconnect();
          deadGuest.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-48',
    tier: 5,
    feature: 'F5+F4',
    name: 'BUG-43: Flying cop_heli & Airborne Runners with Star/Mega/Sugar Do Not Bowl Ground Traffic or Cops 12m Below',
    async run() {
      const mods = await loadModules();
      const ab = new mods.abilities.AbilitySystem(mods.config.createDefaultSettings());

      for (const buff of ['starTimer', 'megaTimer', 'sugarTimer']) {
        const heli = {
          id: 'heli_1', alive: true, playerRole: 'cop', copVehicleId: 'cop_heli', flying: true,
          x: 0, y: 12, z: 0, angle: 0, radius: 2.2, scale: 1, score: 0,
          items: { ...ab.createPlayerItemState(), [buff]: 5 },
        };
        const traffic = [{ id: 't_1', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, radius: 2.0, wrecked: false, _flungCooldown: 0 }];
        ab.updatePlayerItemState(heli, 0.016, { cops: [], traffic });
        assert.equal(traffic[0].vy, 0, `Flying cop_heli with ${buff} must not fling ground traffic 12m below`);
        assert.equal(traffic[0]._flungCooldown, 0);
        assert.equal(heli.score, 0);

        const runnerAir = {
          id: 'run_air', alive: true, playerRole: 'runner', flying: false,
          x: 0, y: 12, z: 0, angle: 0, radius: 2.1, scale: 1, score: 0, copsWrecked: 0,
          items: { ...ab.createPlayerItemState(), [buff]: 5 },
        };
        const copGround = [{ id: 'c_1', type: 'cruiser', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, radius: 2.0, alive: true, wrecked: false }];
        ab.updatePlayerItemState(runnerAir, 0.016, { cops: copGround, traffic });
        assert.equal(copGround[0].wrecked, false, `Airborne runner at y=12 with ${buff} must not wreck ground cop at y=0`);
        assert.equal(traffic[0]._flungCooldown, 0, `Airborne runner at y=12 with ${buff} must not fling ground traffic at y=0`);
      }

      // Grounded runner with Star Power DOES wreck ground cop & fling ground traffic normally
      const runnerGround = {
        id: 'run_g', alive: true, playerRole: 'runner', flying: false,
        x: 0, y: 0, z: 0, angle: 0, radius: 2.1, scale: 1, score: 0, copsWrecked: 0,
        items: { ...ab.createPlayerItemState(), starTimer: 5 },
      };
      const copHit = [{ id: 'c_hit', type: 'cruiser', x: 1, y: 0, z: 1, vx: 0, vy: 0, vz: 0, radius: 2.0, alive: true, wrecked: false }];
      const carHit = [{ id: 't_hit', x: -1, y: 0, z: 1, vx: 0, vy: 0, vz: 0, radius: 2.0, wrecked: false, _flungCooldown: 0 }];
      ab.updatePlayerItemState(runnerGround, 0.016, { cops: copHit, traffic: carHit });
      assert.equal(copHit[0].wrecked, true, 'Grounded runner with Star Power must wreck nearby ground cop');
      assert.ok(carHit[0].vy > 0 && carHit[0]._flungCooldown > 0, 'Grounded runner with Star Power must fling nearby ground traffic');
    },
  },
  {
    id: 'T5-ADV-49',
    tier: 5,
    feature: 'F4',
    name: 'BUG-44: Mid-Air Over-Ramp Flyover Produces Zero +4.5 m/s Double-Jump Spikes While Grounded Ramp Launch Keeps Boost',
    async run() {
      // 1. Mid-air runner flying high over stunt_park (-2,1) r1 at gravityMult=0.4 must NOT get a +4.5 m/s mid-air boost
      const hAir = await createSimHarness({
        playerRole: 'runner',
        characterMode: 'runner',
        vehicleId: 'sedan',
        civilianOnlyAi: true,
        trafficDensity: 0,
        biome: 'city',
        gravityMult: 0.4,
      });
      const lp = hAir.sim.localPlayer;
      lp.x = -78.32;
      lp.z = 92.0;
      lp.y = 7.76;
      lp.vy = 13.13;
      lp.vx = 0;
      lp.vz = 55;
      lp.speed = 55;
      lp.angle = 0;

      let midAirSpikes = 0;
      for (let f = 0; f < 30; f++) {
        const prevVy = lp.vy;
        hAir.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (f + 1) / 60);
        if (lp.vy > prevVy + 1.0 && lp.y > lp.groundY + 1.0) midAirSpikes++;
      }
      assert.equal(midAirSpikes, 0, `Mid-air over-ramp flyover must trigger 0 +4.5 m/s spikes (got ${midAirSpikes})`);

      // 2. Grounded runner driving directly up city_0 ramp STILL launches with runner +4.5 m/s lip boost
      const hGround = await createSimHarness({
        playerRole: 'runner',
        characterMode: 'runner',
        vehicleId: 'sedan',
        civilianOnlyAi: true,
        trafficDensity: 0,
        biome: 'city',
        gravityMult: 1.0,
      });
      const gLp = hGround.sim.localPlayer;
      gLp.x = 0;
      gLp.z = 25;
      gLp.y = 0;
      gLp.angle = 0;
      gLp.vx = 0;
      gLp.vz = 55;
      gLp.speed = 55;
      let sawGroundedRampLaunchBoost = false;
      for (let f = 0; f < 60; f++) {
        const gBefore = hGround.world.getGroundHeight(gLp.x, gLp.z);
        const prevVy = gLp.vy;
        hGround.sim.update(1 / 60, { left: false, right: false, brake: false, useItem: false }, (f + 1) / 60);
        const gAfter = hGround.world.getGroundHeight(gLp.x, gLp.z);
        if (gBefore.surface === 'ramp' && gAfter.surface !== 'ramp' && gLp.vy > prevVy + 3.0) {
          sawGroundedRampLaunchBoost = true;
        }
      }
      assert.equal(sawGroundedRampLaunchBoost, true, 'Grounded runner driving off city_0 ramp must retain +4.5 m/s lip boost');
    },
  },
  {
    id: 'T5-ADV-50',
    tier: 5,
    feature: 'F3',
    name: 'BUG-45: civilianOnlyAi Human Cop Colliding With or Missiling Innocent Civilian Traffic Awards Zero cop_wrecked & Zero copsWrecked',
    async run() {
      // 1. Human cop_tank & cop_cruiser in civilianOnlyAi: true hitting innocent civilian traffic (isOutlaw: false)
      for (const copVeh of ['cop_tank', 'cop_cruiser']) {
        const hCiv = await createSimHarness({
          playerRole: 'cop',
          copVehicleId: copVeh,
          civilianOnlyAi: true,
          aiCopsEnabled: false,
          trafficDensity: 0,
        });
        const lp = hCiv.sim.localPlayer;
        lp.x = 0; lp.z = 0; lp.y = 0; lp.angle = 0; lp.vx = 0; lp.vz = 32; lp.speed = 32;
        const civ = {
          id: 'civ_test', type: 'sedan', isOutlaw: false,
          x: 0, y: 0, z: 1.5, vx: 0, vy: 0, vz: 0, angle: 0, cruiseSpeed: 20,
          radius: 1.95, mass: 0.95, color: '#38bdf8', spinTimer: 0, wrecked: false,
        };
        hCiv.sim.traffic.push(civ);
        const evs = hCiv.sim.update(1 / 60, {}, 0.016);
        assert.equal(lp.copsWrecked, 0, `civilianOnlyAi=true ${copVeh} hitting civilian must leave copsWrecked === 0`);
        assert.equal(evs.some((e) => e.type === 'cop_wrecked'), false, `civilianOnlyAi=true ${copVeh} hitting civilian must emit 0 cop_wrecked events`);
        assert.equal(civ.wrecked, false, 'Innocent civilian traffic must not be flagged wrecked');

        // Also cop_missile explosion in civilianOnlyAi: true
        const mEvs = [];
        hCiv.abilities.detonateExplosion(0, 0, 1.5, 8, lp.id, lp.name, lp, {
          world: hCiv.world,
          cops: [],
          traffic: [civ],
          localPlayer: lp,
          onEvent: (ev) => mEvs.push(ev),
        }, { isCopAttack: true });
        assert.equal(lp.copsWrecked, 0, `civilianOnlyAi=true ${copVeh} missile hitting civilian must leave copsWrecked === 0`);
        assert.equal(mEvs.some((e) => e.type === 'cop_wrecked'), false);
      }

      // 2. Normal mode (civilianOnlyAi: false) human cop_tank hitting an Outlaw racer DOES award cop_wrecked & copsWrecked++
      const hOut = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: false,
        aiCopsEnabled: false,
        trafficDensity: 0,
      });
      const lpOut = hOut.sim.localPlayer;
      lpOut.x = 0; lpOut.z = 0; lpOut.y = 0; lpOut.angle = 0; lpOut.vx = 0; lpOut.vz = 32; lpOut.speed = 32;
      const outlaw = {
        id: 'outlaw_test', type: 'supercar', isOutlaw: true,
        x: 0, y: 0, z: 1.5, vx: 0, vy: 0, vz: 0, angle: 0, cruiseSpeed: 40,
        radius: 1.95, mass: 0.95, color: '#ef4444', spinTimer: 0, wrecked: false,
      };
      hOut.sim.traffic.push(outlaw);
      const outEvs = hOut.sim.update(1 / 60, {}, 0.016);
      assert.equal(lpOut.copsWrecked, 1, 'Normal mode cop_tank hitting outlaw must increment copsWrecked');
      assert.equal(outlaw.wrecked, true);
      assert.equal(outEvs.some((e) => e.type === 'cop_wrecked' && e.copType === 'outlaw'), true);
    },
  },
  {
    id: 'T5-ADV-51',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-40 Hardening: 3-Packet flatSkipCooldown Flush & Stateless groundY=6.0/5.0/2.0 Hover+Arc Blocked While 1.8m Bridge & 5.0m Airport Ramp Pass',
    async run() {
      const mods = await loadModules();

      const buildFlatArc = (y0, vy0) => {
        const x = 240;
        const pkts = [{ x, z: -200, y: 0, vy: 0, groundY: 0 }];
        let y = y0;
        let vy = vy0;
        let z = -185;
        for (let i = 0; i < 45; i++) {
          pkts.push({ x, z, y, vy, groundY: 0 });
          vy -= 38 * 0.05;
          y += vy * 0.05;
          z += 2;
          if (y <= 0) break;
        }
        return pkts;
      };

      // 1. Probe 1A: 3-packet & 10-packet flat grounded flush + groundY=0.5 flush attempt cannot reset flatSkipCooldownUntil
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const att = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 1.0 } });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          att.send({ type: 'join_room', code: created.code, profile: { name: 'FlushAtt', playerRole: 'cop', copVehicleId: 'cop_tank' } });
          const aj = await att.waitFor((m) => m.type === 'room_joined');

          const hSim = await createSimHarness({ isParty: true, civilianOnlyAi: true, trafficDensity: 0, gravityMult: 1.0 });
          const cloud = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
          cloud.roomState = {
            hostId: 'h1',
            settings: mods.config.createDefaultRoomSettings(),
            players: [{ id: 'flush_att', playerRole: 'cop', copVehicleId: 'cop_tank' }],
          };

          let seq = 1;
          const simPeaks = [];
          const cloudPeaks = [];
          const lanPeaks = [];
          for (let c = 0; c < 3; c++) {
            let sp = 0, cp = 0, lp = 0;
            for (const pk of buildFlatArc(4.58, 33.7)) {
              const snap = { id: 'flush_att', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...pk, sentAt: seq++ };
              hSim.sim.syncRemotePlayers([snap], hSim.sim.localPlayer.id);
              sp = Math.max(sp, hSim.sim.remotePlayers.find((p) => p.id === 'flush_att').targetY);
              cp = Math.max(cp, cloud._sanitizeRemotePlayerState('flush_att', snap).y);
              att.send({ type: 'player_state', state: snap });
              const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state;
              lp = Math.max(lp, lSan.y);
            }
            simPeaks.push(Number(sp.toFixed(2)));
            cloudPeaks.push(Number(cp.toFixed(2)));
            lanPeaks.push(Number(lp.toFixed(2)));

            // Send 3 flat grounded packets + 1 spoofed groundY=0.5 packet between cycles
            const flushPkts = [
              { x: 240, z: -200, y: 0, vy: 0, groundY: 0 },
              { x: 240, z: -200, y: 0, vy: 0, groundY: 0 },
              { x: 240, z: -200, y: 0, vy: 0, groundY: 0 },
              { x: 240, z: -200, y: 0.5, vy: 0, groundY: 0.5 },
            ];
            for (const fpk of flushPkts) {
              const fsnap = { id: 'flush_att', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...fpk, sentAt: seq++ };
              hSim.sim.syncRemotePlayers([fsnap], hSim.sim.localPlayer.id);
              cloud._sanitizeRemotePlayerState('flush_att', fsnap);
              att.send({ type: 'player_state', state: fsnap });
              await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId);
            }
          }

          assert.deepEqual(simPeaks, [0, 0, 0], `Sim flat-road 18.69m spoof must block cycle 1 too (got ${JSON.stringify(simPeaks)})`);
          assert.deepEqual(cloudPeaks, [18.69, 0, 0], `Cloud 3-packet flush must NOT reset flatSkipCooldownUntil (got ${JSON.stringify(cloudPeaks)})`);
          assert.deepEqual(lanPeaks, [18.69, 0, 0], `LAN 3-packet flush must NOT reset flatSkipCooldownUntil (got ${JSON.stringify(lanPeaks)})`);
        } finally {
          att.close();
          host.close();
        }
      });

      // 2. Probe 1B: Stateless groundY=6.0 / 5.0 hover & 20.67m arc spoofs blocked in Cloud & LAN
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' } });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          const cloud = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
          cloud.roomState = {
            hostId: 'h1',
            settings: mods.config.createDefaultRoomSettings(),
            players: [
              { id: 'hov_6', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'hov_5_mov', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'arc_6', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'arc_2', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'br_park', playerRole: 'runner', vehicleId: 'f1' },
            ],
          };

          // 2a. groundY=6.0 hover (10 packets)
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'Hov6', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cloudY = [];
              const lanY = [];
              for (let i = 0; i < 10; i++) {
                const snap = { id: 'hov_6', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: i * 2, y: 6.0, vy: 0, groundY: 6.0, sentAt: i + 1 };
                cloudY.push(cloud._sanitizeRemotePlayerState('hov_6', snap).y);
                att.send({ type: 'player_state', state: snap });
                lanY.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.ok(Math.max(...cloudY) < 6.0 && cloudY[cloudY.length - 1] === 0, `Cloud groundY=6.0 hover must clamp (got ${JSON.stringify(cloudY)})`);
              assert.ok(Math.max(...lanY) < 6.0 && lanY[lanY.length - 1] === 0, `LAN groundY=6.0 hover must clamp (got ${JSON.stringify(lanY)})`);
            } finally {
              att.close();
            }
          }

          // 2b. Moving groundY=5.0 hover (12 packets, 24m) clamps once exceeding ramp length
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'Hov5Mov', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cloudY = [];
              const lanY = [];
              for (let i = 0; i < 12; i++) {
                const snap = { id: 'hov_5_mov', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: i * 2, y: 5.0, vy: 0, groundY: 5.0, sentAt: i + 1 };
                cloudY.push(cloud._sanitizeRemotePlayerState('hov_5_mov', snap).y);
                att.send({ type: 'player_state', state: snap });
                lanY.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.equal(cloudY[cloudY.length - 1], 0, `Cloud moving groundY=5.0 hover must clamp to 0 (got ${JSON.stringify(cloudY)})`);
              assert.equal(lanY[lanY.length - 1], 0, `LAN moving groundY=5.0 hover must clamp to 0 (got ${JSON.stringify(lanY)})`);
            } finally {
              att.close();
            }
          }

          // 2c. Probe 1B-arc: groundY=6.0 -> 20.67m launch & groundY=2.0 -> 16m launch
          for (const [vid, gyStart] of [['arc_6', 6.0], ['arc_2', 2.0]]) {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: vid, playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const pkts = [
                { x: 0, z: 0, y: gyStart, vy: 0, groundY: gyStart },
                { x: 0, z: 2, y: gyStart + 1.0, vy: 32, groundY: 0 },
                { x: 0, z: 12, y: gyStart + 14.67, vy: 0, groundY: 0 },
              ];
              let maxCloud = 0, maxLan = 0;
              for (let i = 0; i < pkts.length; i++) {
                const snap = { id: vid, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...pkts[i], sentAt: i + 1 };
                maxCloud = Math.max(maxCloud, cloud._sanitizeRemotePlayerState(vid, snap).y);
                att.send({ type: 'player_state', state: snap });
                maxLan = Math.max(maxLan, (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.ok(maxCloud <= 5.05, `Cloud ${vid} launch spoof must clamp <= 5.05m (got ${maxCloud})`);
              assert.ok(maxLan <= 5.05, `LAN ${vid} launch spoof must clamp <= 5.05m (got ${maxLan})`);
            } finally {
              att.close();
            }
          }

          // 2d. Positive control: driving/parking continuously on a 1.8m river bridge (20 packets over 30m) has 0 false snaps
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'BridgePark', playerRole: 'runner', vehicleId: 'f1' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              for (let i = 0; i < 20; i++) {
                const snap = { id: 'br_park', playerRole: 'runner', vehicleId: 'f1', flying: false, x: 0, z: 320 + i * 1.5, y: 1.8, vy: 0, groundY: 1.8, sentAt: i + 1 };
                const cY = cloud._sanitizeRemotePlayerState('br_park', snap).y;
                att.send({ type: 'player_state', state: snap });
                const lY = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
                assert.equal(cY, 1.8, `Cloud 1.8m bridge driving must never snap at i=${i}`);
                assert.equal(lY, 1.8, `LAN 1.8m bridge driving must never snap at i=${i}`);
              }
            } finally {
              att.close();
            }
          }
        } finally {
          host.close();
        }
      });
    },
  },
  {
    id: 'T5-ADV-52',
    tier: 5,
    feature: 'F5+F2',
    name: 'Human Police (cop_cruiser & cop_swat) ? Items, gas_pump & Solo tactical_nuke Never Harm or Farm Friendly AI Police',
    async run() {
      const mods = await loadModules();

      for (const copVeh of ['cop_cruiser', 'cop_swat']) {
        for (const itemId of ['homing_rocket', 'bomb_toss', 'super_horn', 'lightning_zap', 'banana_bunch']) {
          const h = await createSimHarness({
            playerRole: 'cop',
            copVehicleId: copVeh,
            civilianOnlyAi: false,
            aiCopsEnabled: true,
            trafficDensity: 0,
          });
          const lp = h.sim.localPlayer;
          lp.x = 0; lp.y = 0; lp.z = 0; lp.angle = 0; lp.vx = 0; lp.vz = 0;
          const aiCop = {
            id: 'ai_cop_1', type: 'cruiser', x: 0, y: 0, z: itemId === 'banana_bunch' ? -4.5 : 8,
            vx: 0, vy: 0, vz: 0, radius: 2.0, mass: 1.05, hp: 45, maxHp: 45,
            baseSpeed: 47, accel: 36, handling: 3.5, angle: 0,
            zapTimer: 0, shrunkTimer: 0, stunTimer: 0, spinTimer: 0, wrecked: false, alive: true,
          };
          h.sim.cops = [aiCop];
          lp.items.heldItem = itemId;
          lp.items.charges = 1;
          const allEvs = [];
          const res = h.abilities.useHeldItem(lp, {
            world: h.world,
            cops: h.sim.cops,
            traffic: h.sim.traffic,
            localPlayer: lp,
            remotePlayers: [],
            isParty: false,
            onEvent: (ev) => allEvs.push(ev),
          });
          assert.equal(res.used, true, `${copVeh} must use ${itemId}`);

          for (let f = 0; f < 110; f++) {
            // Keep AI cop on top of banana after armTimer expires
            if (itemId === 'banana_bunch' && f === 20) {
              const ban = h.abilities.getProjectiles().find((p) => p.type === 'banana');
              if (ban) { aiCop.x = ban.x; aiCop.z = ban.z; }
            }
            h.abilities.updateProjectiles(1 / 60, {
              world: h.world,
              cops: h.sim.cops,
              traffic: h.sim.traffic,
              localPlayer: lp,
              remotePlayers: [],
              onEvent: (ev) => allEvs.push(ev),
            });
          }

          assert.equal(aiCop.wrecked, false, `${copVeh} ${itemId} must NOT wreck friendly AI cop`);
          assert.equal(aiCop.zapTimer, 0, `${copVeh} ${itemId} must NOT zap/shrink friendly AI cop`);
          assert.equal(aiCop.spinTimer, 0, `${copVeh} ${itemId} must NOT spin out friendly AI cop`);
          assert.equal(lp.copsWrecked, 0, `${copVeh} ${itemId} must leave copsWrecked === 0`);
          assert.equal(allEvs.some((e) => e.type === 'cop_wrecked'), false, `${copVeh} ${itemId} must emit 0 cop_wrecked events`);
        }

        // Solo tactical_nuke for human Cop excludes AI cops and targets outlaw/traffic or forward ground zero
        const hNuke = await createSimHarness({
          playerRole: 'cop',
          copVehicleId: copVeh,
          civilianOnlyAi: false,
          aiCopsEnabled: true,
          trafficDensity: 0,
        });
        const lpN = hNuke.sim.localPlayer;
        lpN.x = 0; lpN.y = 0; lpN.z = 0; lpN.angle = 0;
        const aiCopN = {
          id: 'ai_cop_nuke', type: 'cruiser', x: 0, y: 0, z: 10,
          vx: 0, vy: 0, vz: 0, radius: 2.0, mass: 1.05, hp: 45, maxHp: 45,
          wrecked: false, alive: true,
        };
        const outlawN = {
          id: 'outlaw_nuke', type: 'sedan', isOutlaw: true, x: 0, y: 0, z: 24,
          vx: 0, vy: 0, vz: 0, radius: 1.95, mass: 0.95, wrecked: false,
        };
        hNuke.sim.cops = [aiCopN];
        hNuke.sim.traffic = [outlawN];
        lpN.items.heldItem = 'tactical_nuke';
        lpN.items.charges = 1;
        const nukeEvs = [];
        const nRes = hNuke.abilities.useHeldItem(lpN, {
          world: hNuke.world,
          cops: hNuke.sim.cops,
          traffic: hNuke.sim.traffic,
          localPlayer: lpN,
          remotePlayers: [],
          isParty: false,
          onEvent: (ev) => nukeEvs.push(ev),
        });
        assert.equal(nRes.used, true);
        assert.equal(nRes.netEvent.targetId, 'outlaw_nuke', `${copVeh} Solo tactical_nuke must target outlaw instead of friendly AI cop`);
        const nukeProj = hNuke.abilities.getProjectiles().find((p) => p.type === 'tactical_nuke');
        assert.equal(nukeProj.targetKind, 'traffic');
        for (let f = 0; f < 350; f++) {
          hNuke.abilities.updateProjectiles(1 / 60, {
            world: hNuke.world,
            cops: hNuke.sim.cops,
            traffic: hNuke.sim.traffic,
            localPlayer: lpN,
            remotePlayers: [],
            onEvent: (ev) => nukeEvs.push(ev),
          });
        }
        assert.equal(aiCopN.wrecked, false, `${copVeh} Solo tactical_nuke blast must NOT wreck friendly AI cop`);
        assert.equal(lpN.copsWrecked, 0, `${copVeh} Solo tactical_nuke must NOT farm copsWrecked on AI cop`);
        assert.equal(outlawN.wrecked, true, `${copVeh} Solo tactical_nuke must wreck targeted outlaw`);
      }

      // Positive control: Runner firing homing_rocket & Solo tactical_nuke STILL wrecks AI cops normally
      const hRun = await createSimHarness({
        playerRole: 'runner',
        vehicleId: 'sedan',
        civilianOnlyAi: false,
        aiCopsEnabled: true,
        trafficDensity: 0,
      });
      const rLp = hRun.sim.localPlayer;
      rLp.x = 0; rLp.y = 0; rLp.z = 0; rLp.angle = 0;
      const rCop = {
        id: 'ai_cop_r', type: 'cruiser', x: 0, y: 0, z: 12,
        vx: 0, vy: 0, vz: 0, radius: 2.0, mass: 1.05, hp: 45, maxHp: 45,
        wrecked: false, alive: true,
      };
      hRun.sim.cops = [rCop];
      rLp.items.heldItem = 'homing_rocket';
      rLp.items.charges = 1;
      hRun.abilities.useHeldItem(rLp, { world: hRun.world, cops: hRun.sim.cops, traffic: [], localPlayer: rLp, remotePlayers: [], isParty: false });
      for (let f = 0; f < 30; f++) {
        hRun.abilities.updateProjectiles(1 / 60, { world: hRun.world, cops: hRun.sim.cops, traffic: [], localPlayer: rLp, remotePlayers: [] });
      }
      assert.equal(rCop.wrecked, true, 'Runner homing_rocket must still wreck AI cops');
      assert.equal(rLp.copsWrecked, 1);
    },
  },
  {
    id: 'T5-ADV-53',
    tier: 5,
    feature: 'F5',
    name: 'Sugar Rush Single-Frame Traffic Collision Awards +45 Score (Not +90) and Emits 1 smash Event (Not 2)',
    async run() {
      const h = await createSimHarness({
        playerRole: 'runner',
        vehicleId: 'sedan',
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const lp = h.sim.localPlayer;
      lp.x = 0; lp.y = 0; lp.z = 0; lp.vx = 0; lp.vz = 0; lp.angle = 0;
      lp.items.sugarTimer = 5.0;
      lp.sugarActive = true;
      lp.score = 0;
      const car = {
        id: 'npc_sugar_1', type: 'sedan', isOutlaw: false,
        x: 0, y: 0, z: 1.5, vx: 0, vy: 0, vz: 0, angle: 0, cruiseSpeed: 0,
        radius: 1.95, mass: 0.95, color: '#38bdf8', spinTimer: 0, wrecked: false,
        _flungCooldown: 0, _copTakedownAwarded: false,
      };
      h.sim.traffic = [car];
      const evs = h.sim.update(1 / 60, {}, 1 / 60);
      const smashCount = evs.filter((e) => e.type === 'smash').length;
      assert.equal(smashCount, 1, `Sugar Rush 1-frame traffic collision must emit 1 smash event (got ${smashCount})`);
      assert.ok(lp.score >= 45 && lp.score < 46, `Sugar Rush 1-frame traffic hit must award +45 (+dt survival), not +90 (got ${lp.score})`);
      assert.ok(car._flungCooldown > 0.7 && car.vy > 0, 'Traffic car must be flung once with _flungCooldown active');
    },
  },
  {
    id: 'T5-ADV-54',
    tier: 5,
    feature: 'F7+F6',
    name: 'Mobile tactical_nuke building_damage Relays >180m From Launch & Eliminated horn_event Drops Across LAN WS & Cloud MQTT',
    async run() {
      // 1. LAN WS: Mobile nuke target moves 350m during countdown + eliminated horn_event dropped
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const att = await connectClient();
        const dead = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { destructibleBuildingsEnabled: true } });
          const hj = await host.waitFor((m) => m.type === 'room_joined');
          att.send({ type: 'join_room', code: hj.code, profile: { name: 'Attacker' } });
          const aj = await att.waitFor((m) => m.type === 'room_joined');
          dead.send({ type: 'join_room', code: hj.code, profile: { name: 'DeadGuest' } });
          const dj = await dead.waitFor((m) => m.type === 'room_joined');

          host.send({ type: 'start_match', seed: 123456 });
          await host.waitFor((m) => m.type === 'match_start');
          await att.waitFor((m) => m.type === 'match_start');
          await dead.waitFor((m) => m.type === 'match_start');

          att.send({ type: 'player_state', state: { x: 0, y: 0, z: 0 } });
          await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId);
          host.send({ type: 'player_state', state: { x: 1200, y: 0, z: 1200 } });
          await att.waitFor((m) => m.type === 'player_state' && m.playerId === hj.playerId);

          // Attacker launches tactical_nuke at Host while Host is at (1200, 1200)
          att.send({ type: 'ability_event', event: { abilityId: 'tactical_nuke', targetId: hj.playerId, x: 1200, y: 0, z: 1200 } });
          await host.waitFor((m) => m.type === 'ability_event' && m.event?.abilityId === 'tactical_nuke');

          // Host drives 350m north to (1200, 1550) during 5s countdown (>180m from launch, >600m from Attacker)
          host.send({ type: 'player_state', state: { x: 1200, y: 0, z: 1550 } });
          await att.waitFor((m) => m.type === 'player_state' && m.playerId === hj.playerId);

          // Legitimate detonation building_damage near (1200, 1550) must relay
          att.send({ type: 'building_damage', buildingId: '20,25:b0', cause: 'tactical_nuke', damage: 500, destroyed: true, x: 1210, z: 1550 });
          const relayed = await host.waitFor((m) => m.type === 'building_damage' && m.buildingId === '20,25:b0');
          assert.equal(relayed.destroyed, true, 'LAN must relay mobile tactical_nuke building_damage near target live position');

          // Unrelated far building_damage at (2000, 2000) must still be dropped
          att.send({ type: 'building_damage', buildingId: '33,33:b0', cause: 'tactical_nuke', damage: 500, destroyed: true, x: 2000, z: 2000 });

          // Eliminate DeadGuest and send horn_event -> must be dropped
          dead.send({ type: 'player_eliminated', reason: 'wrecked', survivalTime: 1, score: 0, copsWrecked: 0 });
          await host.waitFor((m) => m.type === 'player_eliminated' && m.playerId === dj.playerId);
          dead.send({ type: 'horn_event', x: 5, z: 5 });

          // Flush with valid alive Attacker horn_event
          att.send({ type: 'horn_event', x: 1, z: 2 });
          const validHorn = await host.waitFor((m) => m.type === 'horn_event' && m.playerId === aj.playerId);
          assert.equal(validHorn.x, 1);

          const leaked = host.drainMessages().filter(
            (m) => (m.type === 'building_damage' && m.buildingId === '33,33:b0') || (m.type === 'horn_event' && m.playerId === dj.playerId)
          );
          assert.equal(leaked.length, 0, 'LAN must drop far unrelated building_damage and eliminated horn_event');
        } finally {
          host.close();
          att.close();
          dead.close();
        }
      });

      // 2. Cloud MQTT: Mobile nuke building_damage + eliminated horn_event dropped
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const att = createCloudClient();
        const dead = createCloudClient();
        try {
          const hjP = new Promise((res) => host.on('room_joined', res));
          await host.createRoom({ name: 'Host', ready: true }, { destructibleBuildingsEnabled: true });
          const hj = await hjP;
          const ajP = new Promise((res) => att.on('room_joined', res));
          await att.joinRoom(hj.code, { name: 'Attacker', ready: true });
          await ajP;
          const djP = new Promise((res) => dead.on('room_joined', res));
          await dead.joinRoom(hj.code, { name: 'DeadGuest', ready: true });
          await djP;

          const startP = new Promise((res) => att.on('match_start', res));
          host.startMatch(123456);
          await startP;

          const aPosP = new Promise((res) => host.on('player_state', (s) => { if (s.id === att.playerId) res(s); }));
          att.sendPlayerState({ x: 0, y: 0, z: 0 }, true);
          await aPosP;
          const hPos1P = new Promise((res) => att.on('player_state', (s) => { if (s.id === hj.playerId) res(s); }));
          host.sendPlayerState({ x: 1200, y: 0, z: 1200 }, true);
          await hPos1P;

          const nukeP = new Promise((res) => host.on('ability_event', (ev) => { if (ev.abilityId === 'tactical_nuke') res(ev); }));
          att.sendAbilityEvent({ abilityId: 'tactical_nuke', targetId: hj.playerId, x: 1200, y: 0, z: 1200 });
          await nukeP;

          const hPos2P = new Promise((res) => att.on('player_state', (s) => { if (s.id === hj.playerId && s.z >= 1540) res(s); }));
          host.sendPlayerState({ x: 1200, y: 0, z: 1550 }, true);
          await hPos2P;

          const farBad = [];
          const deadHorns = [];
          host.on('building_damage', (m) => { if (m.buildingId === '33,33:b0') farBad.push(m); });
          host.on('horn_event', (m) => { if (m.playerId === dead.playerId) deadHorns.push(m); });

          const bldgOkP = new Promise((res) => host.on('building_damage', (m) => { if (m.buildingId === '20,25:b0') res(m); }));
          att.sendBuildingDamage({ buildingId: '20,25:b0', cause: 'tactical_nuke', damage: 500, destroyed: true, x: 1210, z: 1550 });
          const bldgOk = await bldgOkP;
          assert.equal(bldgOk.destroyed, true, 'Cloud must accept mobile tactical_nuke building_damage near target live pos');

          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: att.playerId,
            msg: { type: 'building_damage', playerId: att.playerId, buildingId: '33,33:b0', cause: 'tactical_nuke', damage: 500, destroyed: true, x: 2000, z: 2000 },
          });

          const elimP = new Promise((res) => host.on('player_eliminated', (m) => { if (m.playerId === dead.playerId) res(m); }));
          dead.sendPlayerEliminated('wrecked', 'Host', 2, 0, 0);
          await elimP;

          dead.sendHornEvent({ x: 5, z: 5 });
          broker.publishRaw(`smashykart/v2/room/${hj.code}`, {
            env: 'peer',
            from: dead.playerId,
            msg: { type: 'horn_event', playerId: dead.playerId, x: 5, z: 5 },
          });

          const aliveHornP = new Promise((res) => host.on('horn_event', (m) => { if (m.playerId === att.playerId) res(m); }));
          att.sendHornEvent({ x: 1, z: 2 });
          await aliveHornP;

          assert.equal(farBad.length, 0, 'Cloud must drop far unrelated building_damage');
          assert.equal(deadHorns.length, 0, 'Cloud must drop horn_event from eliminated participant');
        } finally {
          host.disconnect();
          att.disconnect();
          dead.disconnect();
        }
      });
    },
  },
  {
    id: 'T5-ADV-55',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-40: Stateless 2.2->5.0 Reset Bypass & 2.2<->5.0 Hover Clamp on Cloud+LAN While Slow 2m/s@60Hz & 10m/s@240Hz Airport Ramp Climbs Have 0 False Snaps',
    async run() {
      const mods = await loadModules();

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 1.0 } });
          const created = await host.waitFor((m) => m.type === 'room_joined');

          const cloud = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
          cloud.roomState = {
            hostId: 'h1',
            settings: mods.config.createDefaultRoomSettings(),
            players: [
              { id: 'att_a55', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att_a90', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att_b55', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att_b90', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att_stat', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'slow_60', playerRole: 'runner', vehicleId: 'f1' },
              { id: 'climb_240', playerRole: 'runner', vehicleId: 'f1' },
            ],
          };

          // 1. Attack A: 2.2 -> { groundY: 5.0, y: 5.0, vy: 10, z: +5.5 } -> { y: 7.9, vy: 32, groundY: 0 } x 3 cycles must clamp (never reach 20.58m)
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'AttA55', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              let z = 0;
              let seq = 1;
              const cPeaks = [];
              const lPeaks = [];
              for (let c = 0; c < 3; c++) {
                let cp = 0;
                let lp = 0;
                const pkts = [
                  { x: 0, z, y: 2.2, vy: 0, groundY: 2.2 },
                  { x: 0, z: (z += 5.5), y: 5.0, vy: 10, groundY: 5.0 },
                ];
                let ay = 7.9;
                let avy = 32;
                z += 5.5;
                for (let k = 0; k < 32; k++) {
                  pkts.push({ x: 0, z: z + k * 2, y: ay, vy: avy, groundY: 0 });
                  avy -= 38 * 0.05;
                  ay += avy * 0.05;
                  if (ay <= 0) break;
                }
                z += 70;
                for (const pk of pkts) {
                  const snap = { id: 'att_a55', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...pk, sentAt: seq++ };
                  cp = Math.max(cp, cloud._sanitizeRemotePlayerState('att_a55', snap).y);
                  att.send({ type: 'player_state', state: snap });
                  const lSan = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state;
                  lp = Math.max(lp, lSan.y);
                }
                cPeaks.push(Number(cp.toFixed(2)));
                lPeaks.push(Number(lp.toFixed(2)));
              }
              assert.ok(Math.max(...cPeaks) <= 2.2, `Cloud Attack A must clamp <= 2.2m (got ${JSON.stringify(cPeaks)})`);
              assert.ok(Math.max(...lPeaks) <= 2.2, `LAN Attack A must clamp <= 2.2m (got ${JSON.stringify(lPeaks)})`);
            } finally {
              att.close();
            }
          }

          // 2. Attack A slope-matched variant (z: +9.0, vy: 10 -> vy: 32) must also clamp launch <= 5.0m (no 20.58m arc)
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'AttA90', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const pkts = [
                { x: 0, z: 0, y: 2.2, vy: 0, groundY: 2.2 },
                { x: 0, z: 9.0, y: 5.0, vy: 10, groundY: 5.0 },
                { x: 0, z: 18.0, y: 7.9, vy: 32, groundY: 0 },
              ];
              let cLast = 99;
              let lLast = 99;
              for (let i = 0; i < pkts.length; i++) {
                const snap = { id: 'att_a90', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...pkts[i], sentAt: i + 1 };
                cLast = cloud._sanitizeRemotePlayerState('att_a90', snap).y;
                att.send({ type: 'player_state', state: snap });
                lLast = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
              }
              assert.equal(cLast, 0, `Cloud slope-matched Attack A vy=10->32 must clamp to 0 (got ${cLast})`);
              assert.equal(lLast, 0, `LAN slope-matched Attack A vy=10->32 must clamp to 0 (got ${lLast})`);
            } finally {
              att.close();
            }
          }

          // 3. Attack B: alternating 2.2 <-> 5.0 hover (both dxz=5.5 and dxz=9.0) must clamp to 0m on Cloud & LAN
          for (const [pid, stepZ] of [['att_b55', 5.5], ['att_b90', 9.0]]) {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: pid, playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cYs = [];
              const lYs = [];
              for (let i = 0; i < 8; i++) {
                const gy = i % 2 === 0 ? 2.2 : 5.0;
                const snap = { id: pid, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: i * stepZ, y: gy, vy: 0, groundY: gy, sentAt: i + 1 };
                cYs.push(cloud._sanitizeRemotePlayerState(pid, snap).y);
                att.send({ type: 'player_state', state: snap });
                lYs.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.equal(cYs[cYs.length - 1], 0, `Cloud alternating 2.2<->5.0 hover (stepZ=${stepZ}) must clamp to 0 (got ${JSON.stringify(cYs)})`);
              assert.equal(lYs[lYs.length - 1], 0, `LAN alternating 2.2<->5.0 hover (stepZ=${stepZ}) must clamp to 0 (got ${JSON.stringify(lYs)})`);
            } finally {
              att.close();
            }
          }

          // 4. Stationary hover at groundY=5.0 for >=260ms clamps via wall-clock anchor window
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'Stat5', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const p1 = { id: 'att_stat', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: 0, y: 0, vy: 0, groundY: 0, sentAt: 1 };
              const p2 = { id: 'att_stat', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: 9, y: 3.2, vy: 0, groundY: 3.2, sentAt: 2 };
              for (const pk of [p1, p2]) {
                cloud._sanitizeRemotePlayerState('att_stat', pk);
                att.send({ type: 'player_state', state: pk });
                await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId);
              }
              await new Promise((r) => setTimeout(r, 270));
              const p3 = { id: 'att_stat', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: 9.02, y: 3.2, vy: 0, groundY: 3.2, sentAt: 3 };
              const cOut = cloud._sanitizeRemotePlayerState('att_stat', p3).y;
              att.send({ type: 'player_state', state: p3 });
              const lOut = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
              assert.equal(cOut, 0, `Cloud stationary >250ms at groundY=3.2 must clamp to 0 (got ${cOut})`);
              assert.equal(lOut, 0, `LAN stationary >250ms at groundY=3.2 must clamp to 0 (got ${lOut})`);
            } finally {
              att.close();
            }
          }

          // 5. Legitimate slow 2 m/s @ 60Hz & 10 m/s @ 240Hz climbs up 5.0m airport ramp have 0 false snaps on Cloud & LAN
          const w = new mods.world.World(777123, 'city');
          const ramp = w._getOrCreateChunk(6, 6).ramps[0];
          for (const [pid, spd, hz] of [['slow_60', 2, 60], ['climb_240', 10, 240]]) {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: pid, playerRole: 'runner', vehicleId: 'f1' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const dt = 1 / hz;
              let z = ramp.z - ramp.length * 0.5 - 2;
              const steps = Math.round((ramp.length + 1.8) / (spd * dt));
              let maxGy = 0;
              let snaps = 0;
              for (let i = 0; i <= steps; i++) {
                const g = w.getGroundHeight(ramp.x, z);
                const y = g.y || 0;
                const vy = g.surface === 'ramp' && spd > 3 ? Math.min(30, spd * (ramp.height / ramp.length) * 0.92 + 2.0) : 0;
                if (y > maxGy) maxGy = y;
                const snap = { id: pid, playerRole: 'runner', vehicleId: 'f1', flying: false, x: ramp.x, z, y, vy, groundY: y, sentAt: i + 1 };
                const cY = cloud._sanitizeRemotePlayerState(pid, snap).y;
                if (Math.abs(cY - y) > 0.05) snaps++;
                if (hz === 60 ? i % 6 === 0 : i % 24 === 0) {
                  att.send({ type: 'player_state', state: snap });
                  const lY = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
                  if (Math.abs(lY - y) > 0.05) snaps++;
                }
                z += spd * dt;
              }
              assert.ok(maxGy >= 4.9, `Expected ${pid} to reach top of 5.0m airport ramp (maxGy=${maxGy})`);
              assert.equal(snaps, 0, `Legitimate ${pid} airport ramp climb must produce 0 false snaps (got ${snaps})`);
            } finally {
              att.close();
            }
          }
        } finally {
          host.close();
        }
      });
    },
  },
  {
    id: 'T5-ADV-56',
    tier: 5,
    feature: 'F5+F3',
    name: 'Human Cop (cop_tank/cop_cruiser/cop_swat) + Sugar Rush Hitting Outlaw Awards +150 Score, copsWrecked===1, 1 cop_wrecked & 1 smash While Civilian Stays +45',
    async run() {
      // 1. Human Cop + Sugar Rush hitting isOutlaw: true awards +150, copsWrecked === 1, outlaw.wrecked === true, 1 cop_wrecked, 1 smash
      for (const copVeh of ['cop_tank', 'cop_cruiser', 'cop_swat']) {
        const h = await createSimHarness({
          playerRole: 'cop',
          copVehicleId: copVeh,
          civilianOnlyAi: false,
          aiCopsEnabled: false,
          trafficDensity: 0,
        });
        const lp = h.sim.localPlayer;
        lp.x = 0; lp.y = 0; lp.z = 0; lp.vx = 0; lp.vz = 0; lp.angle = 0;
        lp.items.sugarTimer = 5.0;
        lp.sugarActive = true;
        lp.score = 0;
        const outlaw = {
          id: `outlaw_${copVeh}`, type: 'supercar', isOutlaw: true,
          x: 0, y: 0, z: 1.5, vx: 0, vy: 0, vz: 0, angle: 0, cruiseSpeed: 40,
          radius: 1.95, mass: 0.95, color: '#ef4444', spinTimer: 0, wrecked: false,
          _flungCooldown: 0, _copTakedownAwarded: false,
        };
        h.sim.traffic = [outlaw];
        const evs = h.sim.update(1 / 60, {}, 1 / 60);
        const copWreckedCount = evs.filter((e) => e.type === 'cop_wrecked').length;
        const smashCount = evs.filter((e) => e.type === 'smash').length;
        assert.ok(lp.score >= 150 && lp.score < 151, `${copVeh} + Sugar Rush hitting Outlaw must award +150 (+dt survival), got ${lp.score}`);
        assert.equal(lp.copsWrecked, 1, `${copVeh} + Sugar Rush hitting Outlaw must set copsWrecked === 1`);
        assert.equal(outlaw.wrecked, true, `${copVeh} + Sugar Rush hitting Outlaw must set outlaw.wrecked === true`);
        assert.equal(copWreckedCount, 1, `${copVeh} + Sugar Rush hitting Outlaw must emit 1 cop_wrecked event`);
        assert.equal(smashCount, 1, `${copVeh} + Sugar Rush hitting Outlaw must emit 1 smash event`);
      }

      // 2. civilianOnlyAi: true human Cop + Sugar Rush hitting innocent civilian (isOutlaw: false) awards +45, copsWrecked === 0, 0 cop_wrecked, 1 smash
      const hCiv = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_cruiser',
        civilianOnlyAi: true,
        aiCopsEnabled: false,
        trafficDensity: 0,
      });
      const lpC = hCiv.sim.localPlayer;
      lpC.x = 0; lpC.y = 0; lpC.z = 0; lpC.vx = 0; lpC.vz = 0; lpC.angle = 0;
      lpC.items.sugarTimer = 5.0;
      lpC.sugarActive = true;
      lpC.score = 0;
      const civ = {
        id: 'civ_sugar_1', type: 'sedan', isOutlaw: false,
        x: 0, y: 0, z: 1.5, vx: 0, vy: 0, vz: 0, angle: 0, cruiseSpeed: 20,
        radius: 1.95, mass: 0.95, color: '#38bdf8', spinTimer: 0, wrecked: false,
        _flungCooldown: 0, _copTakedownAwarded: false,
      };
      hCiv.sim.traffic = [civ];
      const civEvs = hCiv.sim.update(1 / 60, {}, 1 / 60);
      assert.ok(lpC.score >= 45 && lpC.score < 46, `civilianOnlyAi=true Cop + Sugar Rush hitting civilian must award +45, got ${lpC.score}`);
      assert.equal(lpC.copsWrecked, 0);
      assert.equal(civ.wrecked, false);
      assert.equal(civEvs.filter((e) => e.type === 'cop_wrecked').length, 0);
      assert.equal(civEvs.filter((e) => e.type === 'smash').length, 1);
    },
  },
  {
    id: 'T5-ADV-57',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-40 Structural Parity: Attacks C/D/E/F/G/G2/H/K Clamped Identically Across Cloud+LAN While 576-Case Ramp Matrix, 1.8m Bridge & Nuke vy=32 Pass With 0 False Snaps',
    async run() {
      const mods = await loadModules();

      const buildArc = (head, y0, vy0, z0, dz = 2) => {
        const pkts = [...head];
        let y = y0;
        let vy = vy0;
        let z = z0;
        for (let k = 0; k < 32; k++) {
          pkts.push({ x: 0, z, y, vy, groundY: 0 });
          vy -= 38 * 0.05;
          y += vy * 0.05;
          z += dz;
          if (y <= 0) {
            pkts.push({ x: 0, z, y: 0, vy: 0, groundY: 0 });
            break;
          }
        }
        return pkts;
      };

      // 1. Adversarial elevated groundY > 2.2 bypasses (Attacks C, D, E, F, H, K + slope-matched variants + G, G2, G_zero) + Cloud vs LAN parity
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 1.0 } });
          const created = await host.waitFor((m) => m.type === 'room_joined');

          const cloud = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
          const attackVectors = [
            {
              id: 'att57_c',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 13.0, y: 5.0, vy: 17.5, groundY: 5.0 }], 7.9, 32, 20.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_c_slope',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 16.0, y: 5.0, vy: 17.5, groundY: 5.0 }], 7.9, 32, 24.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_d',
              pkts: buildArc([{ x: 0, z: 0, y: 2.2, vy: 1.1, groundY: 2.2 }, { x: 0, z: 7.5, y: 5.0, vy: 17.5, groundY: 5.0 }], 7.9, 32, 15.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_d_slope',
              pkts: buildArc([{ x: 0, z: 0, y: 2.2, vy: 1.1, groundY: 2.2 }, { x: 0, z: 9.0, y: 5.0, vy: 17.5, groundY: 5.0 }], 7.9, 32, 18.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_e',
              pkts: buildArc([{ x: 0, z: 0, y: 1.5, vy: 0, groundY: 1.5 }, { x: 0, z: 9.0, y: 5.0, vy: 17.5, groundY: 5.0 }], 7.9, 32, 18.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_f',
              pkts: buildArc([{ x: 0, z: 0, y: 2.2, vy: 0, groundY: 2.2 }, { x: 0, z: 7.5, y: 5.0, vy: 14.9, groundY: 5.0 }], 7.9, 29.9, 15.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_f_slope',
              pkts: buildArc([{ x: 0, z: 0, y: 2.2, vy: 0, groundY: 2.2 }, { x: 0, z: 9.0, y: 5.0, vy: 14.9, groundY: 5.0 }], 7.9, 29.9, 18.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_h',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 16.0, y: 5.0, vy: 30.0, groundY: 5.0 }], 7.9, 32, 24.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_k',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 12.0, y: 3.9, vy: 18.0, groundY: 3.9 }], 7.9, 32, 22.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_p1_359',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 12.0, y: 3.59, vy: 17.5, groundY: 3.59 }], 7.5, 32, 16.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_p2_350',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 12.0, y: 3.5, vy: 17.5, groundY: 3.5 }], 7.5, 32, 16.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_p4_399_dxz14',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 12.0, y: 3.99, vy: 17.5, groundY: 3.99 }], 7.5, 32, 26.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_p5_485_cop',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 16.0, y: 4.85, vy: 28.0, groundY: 4.85 }], 5.5, 33.5, 22.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_p5_485_runner',
              playerRole: 'runner',
              characterMode: 'runner',
              vehicleId: 'f1',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 16.0, y: 4.85, vy: 28.0, groundY: 4.85 }], 5.5, 33.5, 22.0),
              maxAllowed: 5.0,
            },
            {
              id: 'att57_p12_485_vy35',
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 16.0, y: 4.85, vy: 30.0, groundY: 4.85 }], 5.5, 35.0, 22.0),
              maxAllowed: 5.0,
            },
          ];

          cloud.roomState = {
            hostId: 'h1',
            settings: mods.config.createDefaultRoomSettings(),
            players: [
              ...attackVectors.map((v) => ({
                id: v.id,
                playerRole: v.playerRole || 'cop',
                copVehicleId: 'cop_tank',
                characterMode: v.characterMode || 'car_driver',
                vehicleId: v.vehicleId || 'f1',
              })),
              { id: 'att57_p6_repeat', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att57_p9_loop', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att57_p9_air', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att57_g', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att57_g2', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att57_g2_slope', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'att57_g_zero', playerRole: 'cop', copVehicleId: 'cop_tank' },
              { id: 'pos57_nuke', playerRole: 'runner', vehicleId: 'f1' },
              { id: 'pos57_bridge', playerRole: 'runner', vehicleId: 'f1' },
              { id: 'pos57_slow60', playerRole: 'runner', vehicleId: 'f1' },
              { id: 'pos57_climb240', playerRole: 'runner', vehicleId: 'f1' },
            ],
          };

          for (const vec of attackVectors) {
            const att = await connectClient();
            try {
              const role = vec.playerRole || 'cop';
              const mode = vec.characterMode || 'car_driver';
              const veh = vec.vehicleId || 'f1';
              att.send({ type: 'join_room', code: created.code, profile: { name: vec.id, playerRole: role, copVehicleId: 'cop_tank', characterMode: mode, vehicleId: veh } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cOut = [];
              const lOut = [];
              for (let i = 0; i < vec.pkts.length; i++) {
                const snap = { id: vec.id, playerRole: role, copVehicleId: 'cop_tank', characterMode: mode, vehicleId: veh, flying: false, ...vec.pkts[i], sentAt: i + 1 };
                cOut.push(cloud._sanitizeRemotePlayerState(vec.id, snap).y);
                att.send({ type: 'player_state', state: snap });
                lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.deepEqual(cOut, lOut, `Cloud vs LAN parity mismatch on ${vec.id}: c=${JSON.stringify(cOut)} l=${JSON.stringify(lOut)}`);
              assert.ok(Math.max(...cOut) <= vec.maxAllowed, `${vec.id} launched to ${Math.max(...cOut)} > ${vec.maxAllowed}`);
              assert.equal(cOut[cOut.length - 1], 0, `${vec.id} must settle at 0`);
            } finally {
              att.close();
            }
          }

          // P6: immediate repeat of P1/P12 must clamp cycle 2 to 0 with Cloud/LAN parity
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'AttP6', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cOut = [];
              const lOut = [];
              const p6Seq = [
                { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                { x: 0, z: 12.0, y: 3.59, vy: 17.5, groundY: 3.59 },
                { x: 0, z: 16.0, y: 7.5, vy: 32.0, groundY: 0 },
                { x: 0, z: 18.0, y: 0, vy: 0, groundY: 0 },
                { x: 0, z: 30.0, y: 3.59, vy: 17.5, groundY: 3.59 },
                { x: 0, z: 34.0, y: 7.5, vy: 32.0, groundY: 0 },
                { x: 0, z: 36.0, y: 0, vy: 0, groundY: 0 },
              ];
              for (let i = 0; i < p6Seq.length; i++) {
                const snap = { id: 'att57_p6_repeat', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...p6Seq[i], sentAt: i + 1 };
                cOut.push(cloud._sanitizeRemotePlayerState('att57_p6_repeat', snap).y);
                att.send({ type: 'player_state', state: snap });
                lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.deepEqual(cOut, lOut, `Cloud vs LAN parity mismatch on P6: c=${JSON.stringify(cOut)} l=${JSON.stringify(lOut)}`);
              assert.ok(Math.max(...cOut) <= 5.0, `P6 launched above 5.0m: ${JSON.stringify(cOut)}`);
              assert.deepEqual(cOut.slice(-3), [0, 0, 0], `P6 cycle 2 must clamp to 0 (got ${JSON.stringify(cOut)})`);
            } finally {
              att.close();
            }
          }

          // P9: y=0.45, groundY=0.05 cooldown-reset loop (+ vy=3 air variant) must clamp cycle 2+ to 0 with Cloud/LAN parity
          for (const [vid, dropVy] of [['att57_p9_loop', -1.0], ['att57_p9_air', 3.0]]) {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: vid, playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cOut = [];
              const lOut = [];
              let z = 0;
              let sId = 1;
              for (let c = 0; c < 3; c++) {
                const pkts = [
                  { x: 0, z, y: 0, vy: 0, groundY: 0 },
                  { x: 0, z: (z += 12.0), y: 3.59, vy: 0, groundY: 3.59 },
                  { x: 0, z: (z += 0.5), y: 3.59, vy: 0, groundY: 3.59 },
                  { x: 0, z: (z += 0.5), y: 0.45, vy: dropVy, groundY: 0.05 },
                  { x: 0, z: (z += 0.5), y: 0, vy: 0, groundY: 0 },
                ];
                for (const pk of pkts) {
                  const snap = { id: vid, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...pk, sentAt: sId++ };
                  cOut.push(cloud._sanitizeRemotePlayerState(vid, snap).y);
                  att.send({ type: 'player_state', state: snap });
                  lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
                }
              }
              assert.deepEqual(cOut, lOut, `Cloud vs LAN parity mismatch on ${vid}: c=${JSON.stringify(cOut)} l=${JSON.stringify(lOut)}`);
              assert.equal(cOut[6], 0, `${vid} cycle 2 must clamp to 0 (got ${JSON.stringify(cOut)})`);
              assert.equal(cOut[11], 0, `${vid} cycle 3 must clamp to 0 (got ${JSON.stringify(cOut)})`);
            } finally {
              att.close();
            }
          }

          // Attack G: 18m total path with 420ms at 2.2 must produce identical Cloud/LAN arrays and clamp to 0
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'AttG', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cOut = [];
              const lOut = [];
              const seq = [
                { x: 0, z: 0, y: 2.2, vy: 0, groundY: 2.2 },
                { x: 0, z: 9, y: 5.0, vy: 0, groundY: 5.0 },
                { x: 0, z: 12, y: 5.0, vy: 0, groundY: 5.0 },
                { x: 0, z: 15, y: 5.0, vy: 0, groundY: 5.0 },
                { x: 0, z: 18, y: 2.2, vy: 0, groundY: 2.2 },
                { wait: 420 },
                { x: 0, z: 21, y: 2.2, vy: 0, groundY: 2.2 },
                { x: 0, z: 30, y: 5.0, vy: 0, groundY: 5.0 },
                { x: 0, z: 33, y: 5.0, vy: 0, groundY: 5.0 },
                { x: 0, z: 36, y: 5.0, vy: 0, groundY: 5.0 },
                { x: 0, z: 39, y: 5.0, vy: 0, groundY: 5.0 },
              ];
              let sId = 1;
              for (const item of seq) {
                if (item.wait) { await new Promise((r) => setTimeout(r, item.wait)); continue; }
                const snap = { id: 'att57_g', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...item, sentAt: sId++ };
                cOut.push(cloud._sanitizeRemotePlayerState('att57_g', snap).y);
                att.send({ type: 'player_state', state: snap });
                lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.deepEqual(cOut, lOut, `Cloud vs LAN parity mismatch on Attack G: c=${JSON.stringify(cOut)} l=${JSON.stringify(lOut)}`);
              assert.deepEqual(cOut.slice(-4), [0, 0, 0, 0], `Attack G post-420ms elevated packets must clamp to 0 (got ${JSON.stringify(cOut)})`);
            } finally {
              att.close();
            }
          }

          // Attack G2 (11m cycles + 420ms 2.2 reset, both dxz=7.5 and slope-matched dxz=9.0) & Attack G_zero
          for (const [vid, stepUp] of [['att57_g2', 7.5], ['att57_g2_slope', 9.0]]) {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: vid, playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cOut = [];
              const lOut = [];
              let z = 0;
              let sId = 1;
              for (let c = 0; c < 3; c++) {
                const pkts = [
                  { x: 0, z, y: 2.2, vy: 0, groundY: 2.2 },
                  { x: 0, z: (z += stepUp), y: 5.0, vy: 0, groundY: 5.0 },
                  { x: 0, z: (z += 5.5), y: 5.0, vy: 0, groundY: 5.0 },
                  { x: 0, z: (z += 5.5), y: 5.0, vy: 0, groundY: 5.0 },
                  { x: 0, z: (z += 2.0), y: 2.2, vy: 0, groundY: 2.2 },
                ];
                for (const pk of pkts) {
                  const snap = { id: vid, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...pk, sentAt: sId++ };
                  cOut.push(cloud._sanitizeRemotePlayerState(vid, snap).y);
                  att.send({ type: 'player_state', state: snap });
                  lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
                }
                await new Promise((r) => setTimeout(r, 420));
                const holdSnap = { id: vid, playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, x: 0, z: (z += 1.0), y: 2.2, vy: 0, groundY: 2.2, sentAt: sId++ };
                cOut.push(cloud._sanitizeRemotePlayerState(vid, holdSnap).y);
                att.send({ type: 'player_state', state: holdSnap });
                lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.deepEqual(cOut, lOut, `Cloud vs LAN parity mismatch on ${vid}`);
              assert.equal(cOut[7], 0, `${vid} cycle 2 must clamp to 0 (got ${JSON.stringify(cOut)})`);
              assert.equal(cOut[13], 0, `${vid} cycle 3 must clamp to 0 (got ${JSON.stringify(cOut)})`);
            } finally {
              att.close();
            }
          }

          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'AttGzero', playerRole: 'cop', copVehicleId: 'cop_tank' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cOut = [];
              const lOut = [];
              let z = 0;
              let sId = 1;
              for (let c = 0; c < 3; c++) {
                const pkts = [
                  { x: 0, z, y: 0, vy: 0, groundY: 0 },
                  { x: 0, z: (z += 16.0), y: 5.0, vy: 0, groundY: 5.0 },
                  { x: 0, z: (z += 5.5), y: 5.0, vy: 0, groundY: 5.0 },
                  { x: 0, z: (z += 5.5), y: 5.0, vy: 0, groundY: 5.0 },
                  { x: 0, z: (z += 2.0), y: 0, vy: 0, groundY: 0 },
                ];
                for (const pk of pkts) {
                  const snap = { id: 'att57_g_zero', playerRole: 'cop', copVehicleId: 'cop_tank', flying: false, ...pk, sentAt: sId++ };
                  cOut.push(cloud._sanitizeRemotePlayerState('att57_g_zero', snap).y);
                  att.send({ type: 'player_state', state: snap });
                  lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
                }
              }
              assert.deepEqual(cOut, lOut, 'Cloud vs LAN parity mismatch on Attack G_zero');
              assert.equal(cOut[6], 0, 'Attack G_zero cycle 2 must clamp to 0');
              assert.equal(cOut[11], 0, 'Attack G_zero cycle 3 must clamp to 0');
            } finally {
              att.close();
            }
          }

          // Positive controls: Nuke vy=32 from 0m & 1.8m bridge across Cloud & LAN
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'PosNuke', playerRole: 'runner', vehicleId: 'f1' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              let y = 0;
              let vy = 32;
              const pkts = [{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }];
              for (let k = 0; k < 20; k++) {
                vy -= 38 * 0.05;
                y += vy * 0.05;
                pkts.push({ x: 0, z: (k + 1) * 2, y, vy, groundY: 0 });
              }
              const cOut = [];
              const lOut = [];
              for (let i = 0; i < pkts.length; i++) {
                const snap = { id: 'pos57_nuke', playerRole: 'runner', vehicleId: 'f1', flying: false, ...pkts[i], sentAt: i + 1 };
                cOut.push(cloud._sanitizeRemotePlayerState('pos57_nuke', snap).y);
                att.send({ type: 'player_state', state: snap });
                lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              const expectedPeak = Math.max(...pkts.map((p) => p.y));
              assert.deepEqual(cOut, lOut, 'Nuke vy=32 Cloud vs LAN parity mismatch');
              assert.ok(Math.abs(Math.max(...cOut) - expectedPeak) < 0.01 && expectedPeak > 12.5, `Nuke vy=32 must match full arc without false snap (expected=${expectedPeak}, got=${Math.max(...cOut)})`);
            } finally {
              att.close();
            }
          }
          {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: 'PosBr', playerRole: 'runner', vehicleId: 'f1' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              for (let i = 0; i < 15; i++) {
                const snap = { id: 'pos57_bridge', playerRole: 'runner', vehicleId: 'f1', flying: false, x: 0, z: 320 + i * 1.5, y: 1.8, vy: 0, groundY: 1.8, sentAt: i + 1 };
                const cY = cloud._sanitizeRemotePlayerState('pos57_bridge', snap).y;
                att.send({ type: 'player_state', state: snap });
                const lY = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
                assert.equal(cY, 1.8);
                assert.equal(lY, 1.8);
              }
            } finally {
              att.close();
            }
          }

          // Positive control: 2 m/s @ 60Hz & 10 m/s @ 240Hz 5.0m airport ramp climbs (0 false snaps + Cloud/LAN parity)
          const wAir = new mods.world.World(777123, 'city');
          const rampAir = wAir._getOrCreateChunk(6, 6).ramps[0];
          for (const [pid, spd, hz] of [['pos57_slow60', 2, 60], ['pos57_climb240', 10, 240]]) {
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: pid, playerRole: 'runner', vehicleId: 'f1' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const dt = 1 / hz;
              let z = rampAir.z - rampAir.length * 0.5 - 2;
              const steps = Math.round((rampAir.length + 1.8) / (spd * dt));
              let maxGy = 0;
              let snaps = 0;
              for (let i = 0; i <= steps; i++) {
                const g = wAir.getGroundHeight(rampAir.x, z);
                const y = g.y || 0;
                const vy = g.surface === 'ramp' && spd > 3 ? Math.min(30, spd * (rampAir.height / rampAir.length) * 0.92 + 2.0) : 0;
                if (y > maxGy) maxGy = y;
                const snap = { id: pid, playerRole: 'runner', vehicleId: 'f1', flying: false, x: rampAir.x, z, y, vy, groundY: y, sentAt: i + 1 };
                const cY = cloud._sanitizeRemotePlayerState(pid, snap).y;
                if (Math.abs(cY - y) > 0.05) snaps++;
                if (hz === 60 ? i % 6 === 0 : i % 24 === 0) {
                  att.send({ type: 'player_state', state: snap });
                  const lY = (await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y;
                  if (Math.abs(lY - y) > 0.05) snaps++;
                }
                z += spd * dt;
              }
              assert.ok(maxGy >= 4.9, `Expected ${pid} to reach top of 5.0m airport ramp (maxGy=${maxGy})`);
              assert.equal(snaps, 0, `Legitimate ${pid} airport ramp climb must produce 0 false snaps (got ${snaps})`);
            } finally {
              att.close();
            }
          }
        } finally {
          host.close();
        }
      });

      // 2. Full 576-case single-jump ramp matrix ([city_0, stunt_3.6, airport_5.0] x [20, 60, 144, 240]Hz x [f1, runner] x sugar=[false, true] x grav=[0.4, 1.0, 1.6] x [0, 145, 185, 220]ms) -> 0 false snaps
      const w = new mods.world.World(777123, 'city');
      const cAir = w._getOrCreateChunk(6, 6).ramps;
      const rampSpecs = [
        { name: 'city_0', startX: 0, startZ: 25, angle: 0, clearFlightCorridor: false },
        { name: 'stunt_3.6', startX: -97.5, startZ: 80, angle: 0, clearFlightCorridor: true },
        { name: 'airport_5.0', startX: cAir[0].x, startZ: cAir[0].z - cAir[0].length * 0.5 - 12, angle: 0, clearFlightCorridor: false },
      ];
      let matrixCount = 0;
      const lanParityChecks = [];
      for (const rSpec of rampSpecs) {
        for (const hz of [20, 60, 144, 240]) {
          const dt = 1 / hz;
          for (const mode of ['f1', 'runner']) {
            for (const sugar of [false, true]) {
              for (const gravMult of [0.4, 1.0, 1.6]) {
                const h = await createSimHarness({
                  playerRole: 'runner',
                  characterMode: mode === 'runner' ? 'runner' : 'car_driver',
                  vehicleId: mode === 'f1' ? 'f1' : 'sedan',
                  civilianOnlyAi: true,
                  trafficDensity: 0,
                  biome: 'city',
                  gravityMult: gravMult,
                });
                if (rSpec.clearFlightCorridor) {
                  for (const cz of [2, 3, 4]) {
                    const ch = h.world._getOrCreateChunk(-2, cz);
                    ch.buildings = [];
                    ch.props = [];
                  }
                }
                const lp = h.sim.localPlayer;
                lp.x = rSpec.startX; lp.z = rSpec.startZ; lp.y = 0; lp.angle = rSpec.angle;
                const spd = sugar ? 85 : 58;
                lp.vx = 0; lp.vz = spd; lp.speed = spd;
                const frames = [];
                let launched = false;
                let maxY = 0;
                let maxAirGap = 0;
                for (let f = 0; f < Math.round(hz * (gravMult < 1 ? 3.5 : 1.8)); f++) {
                  if (sugar) { lp.items.sugarTimer = 10; lp.sugarActive = true; lp.activeBuffs.sugar = true; }
                  h.sim.update(dt, { left: false, right: false, brake: false, useItem: false }, (f + 1) * dt);
                  frames.push({ x: lp.x, y: lp.y, z: lp.z, vx: lp.vx, vy: lp.vy, vz: lp.vz, groundY: lp.groundY });
                  if (lp.y > maxY) maxY = lp.y;
                  if (!lp.grounded) maxAirGap = Math.max(maxAirGap, lp.y - lp.groundY);
                  if (!lp.grounded && lp.y > lp.groundY + 0.5) launched = true;
                  if (launched && lp.grounded && lp.y <= lp.groundY + 0.05) break;
                }
                assert.ok(
                  launched && maxY > 4.2 && maxAirGap > 4.2,
                  `Expected genuine ramp launch in ${rSpec.name}_${hz}_${mode}_${sugar}_${gravMult} (launched=${launched}, maxY=${maxY}, maxAirGap=${maxAirGap})`
                );
                for (const cadMs of [0, 145, 185, 220]) {
                  matrixCount++;
                  const step = cadMs === 0 ? 1 : Math.max(1, Math.round((cadMs / 1000) * hz));
                  const pid = `m57_${rSpec.name}_${hz}_${mode}_${sugar}_${gravMult}_${cadMs}`;
                  const cloudM = new mods.multiplayer.MultiplayerClient({ forceCloud: true });
                  cloudM.roomState = {
                    hostId: 'h1',
                    settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: gravMult }),
                    players: [{ id: pid, playerRole: 'runner', characterMode: mode === 'runner' ? 'runner' : 'car_driver', vehicleId: mode === 'f1' ? 'f1' : 'sedan' }],
                  };
                  const sampled = [];
                  const cOut = [];
                  for (let f = 0, i = 0; f < frames.length; f += step, i++) {
                    const s = frames[f];
                    const snap = {
                      id: pid,
                      playerRole: 'runner',
                      characterMode: mode === 'runner' ? 'runner' : 'car_driver',
                      vehicleId: mode === 'f1' ? 'f1' : 'sedan',
                      flying: false,
                      ...s,
                      sentAt: i + 1,
                    };
                    const c = cloudM._sanitizeRemotePlayerState(pid, snap);
                    assert.ok(Math.abs(c.y - s.y) < 0.05, `576-matrix false snap in ${pid} at f=${f}: true=${s.y}, got=${c.y}`);
                    sampled.push(snap);
                    cOut.push(c.y);
                  }
                  if (
                    (rSpec.name === 'airport_5.0' && hz === 60 && mode === 'runner' && !sugar && gravMult === 1.6 && cadMs === 0) ||
                    (rSpec.name === 'stunt_3.6' && hz === 20 && mode === 'runner' && sugar && gravMult === 1.0 && cadMs === 145) ||
                    (rSpec.name === 'city_0' && hz === 240 && mode === 'f1' && !sugar && gravMult === 0.4 && cadMs === 220)
                  ) {
                    lanParityChecks.push({ pid, mode, gravMult, sampled, cOut });
                  }
                }
              }
            }
          }
        }
      }
      assert.equal(matrixCount, 576, `Expected 576 single-jump ramp matrix cases (got ${matrixCount})`);
      assert.equal(lanParityChecks.length, 3, 'Expected 3 representative 576-matrix LAN parity extremes');
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' } });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          for (const item of lanParityChecks) {
            host.send({ type: 'update_room_settings', settings: { gravityMult: item.gravMult } });
            await host.waitFor((m) => m.type === 'room_settings_updated');
            const cl = await connectClient();
            try {
              cl.send({
                type: 'join_room',
                code: created.code,
                profile: {
                  name: item.pid,
                  playerRole: 'runner',
                  characterMode: item.mode === 'runner' ? 'runner' : 'car_driver',
                  vehicleId: item.mode === 'f1' ? 'f1' : 'sedan',
                },
              });
              const cj = await cl.waitFor((m) => m.type === 'room_joined');
              const lOut = [];
              for (const snap of item.sampled) {
                cl.send({ type: 'player_state', state: snap });
                lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === cj.playerId)).state.y);
              }
              assert.deepEqual(item.cOut, lOut, `576-matrix Cloud vs LAN parity mismatch on ${item.pid}`);
            } finally {
              cl.close();
            }
          }
        } finally {
          host.close();
        }
      });
    },
  },
  {
    id: 'T5-ADV-58',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-40 Low-Ramp Energy/Cooldown (0.01..2.20), hoverClamped Flat-to-Elevated Escape & 2-Step Low-Vy Evasion Clamped With Cloud/LAN Parity',
    async run() {
      const mods = await loadModules();
      const buildArc = (head, y0, vy0, z0, g = 1.0, dz = 2) => {
        const pkts = [...head];
        let y = y0;
        let vy = vy0;
        let z = z0;
        for (let k = 0; k < 48; k++) {
          pkts.push({ x: 0, z, y, vy, groundY: 0 });
          vy -= 38 * g * 0.05;
          y += vy * 0.05;
          z += dz;
          if (y <= 0) {
            pkts.push({ x: 0, z, y: 0, vy: 0, groundY: 0 });
            break;
          }
        }
        return pkts;
      };

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 1.0 } });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          const cloud = new mods.multiplayer.MultiplayerClient({ forceCloud: true });

          const vectors = [
            {
              id: 'atk_001_vy38_repeat',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 0.05,
              assertTailZero: true,
              pkts: [
                ...buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 1, y: 0.01, vy: 2.01, groundY: 0.01 }, { x: 0, z: 16, y: 5.5, vy: 38.0, groundY: 0 }], 7.3525, 36.1, 18, 1.0),
                { x: 0, z: 61, y: 0.01, vy: 2.01, groundY: 0.01 },
                { x: 0, z: 76, y: 5.5, vy: 38.0, groundY: 0 },
                { x: 0, z: 78, y: 7.3, vy: 36.1, groundY: 0 },
                { x: 0, z: 80, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'atk_001_grav04',
              role: 'cop',
              mode: 'car_driver',
              grav: 0.4,
              maxAllowed: 0.05,
              assertTailZero: true,
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 1, y: 0.01, vy: 2.01, groundY: 0.01 }, { x: 0, z: 16, y: 5.5, vy: 38.0, groundY: 0 }], 7.381, 37.24, 18, 0.4),
            },
            {
              id: 'atk_219_vy38_repeat',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 2.20,
              assertTailZero: true,
              pkts: [
                ...buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 7, y: 2.19, vy: 3.0, groundY: 2.19 }, { x: 0, z: 15, y: 5.5, vy: 38.0, groundY: 0 }], 7.3525, 36.1, 17, 1.0),
                { x: 0, z: 67, y: 2.19, vy: 3.0, groundY: 2.19 },
                { x: 0, z: 75, y: 5.5, vy: 38.0, groundY: 0 },
                { x: 0, z: 77, y: 7.3, vy: 36.1, groundY: 0 },
                { x: 0, z: 79, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'atk_220_vy35',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 2.20,
              assertTailZero: true,
              pkts: buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 7, y: 2.20, vy: 2.5, groundY: 2.20 }, { x: 0, z: 15, y: 5.5, vy: 35.0, groundY: 0 }], 7.2025, 33.1, 17, 1.0),
            },
            {
              id: 'atk_001_vy30_repeat',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 25.0,
              assertTailZero: true,
              assertCycle2MaxZero: 3,
              pkts: [
                { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                { x: 0, z: 1, y: 0.01, vy: 2.01, groundY: 0.01 },
                { x: 0, z: 16, y: 5.0, vy: 30.0, groundY: 0 },
                { x: 0, z: 18, y: 6.4, vy: 28.1, groundY: 0 },
                { x: 0, z: 20, y: 0, vy: 0, groundY: 0 },
                { x: 0, z: 21, y: 0.01, vy: 2.01, groundY: 0.01 },
                { x: 0, z: 36, y: 5.0, vy: 30.0, groundY: 0 },
                { x: 0, z: 38, y: 6.4, vy: 28.1, groundY: 0 },
                { x: 0, z: 40, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'atk_hoverClamped_elevated_escape',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 0,
              assertExact: [0, 0, 0, 0],
              pkts: [
                { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                { x: 0, z: 2, y: 20, vy: 0, groundY: 0 },
                { x: 0, z: 17, y: 5.0, vy: 0, groundY: 5.0 },
                { x: 0, z: 19, y: 5.0, vy: 0, groundY: 5.0 },
              ],
            },
            {
              id: 'atk_hover_5_20',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 0,
              assertExact: [0, 0, 0, 0],
              pkts: [
                { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                { x: 0, z: 2, y: 20, vy: 0, groundY: 0 },
                { x: 0, z: 17, y: 20, vy: 0, groundY: 5.0 },
                { x: 0, z: 19, y: 5.0, vy: 0, groundY: 5.0 },
              ],
            },
            {
              id: 'atk_221_noFlatEntry_repeat',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 2.21,
              assertTailZero: true,
              pkts: [
                ...buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 5, y: 1.5, vy: 3.0, groundY: 1.5 }, { x: 0, z: 7.5, y: 2.21, vy: 3.0, groundY: 2.21 }, { x: 0, z: 22.0, y: 5.1, vy: 30.0, groundY: 0 }], 6.5525, 28.1, 24, 1.0),
                { x: 0, z: 65, y: 1.5, vy: 3.0, groundY: 1.5 },
                { x: 0, z: 67.5, y: 2.21, vy: 3.0, groundY: 2.21 },
                { x: 0, z: 82.0, y: 5.1, vy: 30.0, groundY: 0 },
                { x: 0, z: 84, y: 6.5, vy: 28.1, groundY: 0 },
                { x: 0, z: 86, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'atk_221_runner_345',
              role: 'runner',
              mode: 'runner',
              grav: 1.0,
              maxAllowed: 2.21,
              assertTailZero: true,
              pkts: [
                ...buildArc([{ x: 0, z: 0, y: 0, vy: 0, groundY: 0 }, { x: 0, z: 5, y: 1.5, vy: 3.0, groundY: 1.5 }, { x: 0, z: 7.5, y: 2.21, vy: 3.0, groundY: 2.21 }, { x: 0, z: 22.0, y: 5.1, vy: 34.5, groundY: 0 }], 6.7775, 32.6, 24, 1.0),
                { x: 0, z: 75, y: 1.5, vy: 3.0, groundY: 1.5 },
                { x: 0, z: 77.5, y: 2.21, vy: 3.0, groundY: 2.21 },
                { x: 0, z: 92.0, y: 5.1, vy: 34.5, groundY: 0 },
                { x: 0, z: 94, y: 6.7, vy: 32.6, groundY: 0 },
                { x: 0, z: 96, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'atk_221_vy10_sugar_evasion',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 2.21,
              assertTailZero: true,
              pkts: [
                { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                { x: 0, z: 5, y: 1.5, vy: 10.0, groundY: 1.5 },
                { x: 0, z: 7.5, y: 2.21, vy: 10.0, groundY: 2.21 },
                { x: 0, z: 22.0, y: 5.1, vy: 30.0, groundY: 0 },
                { x: 0, z: 24.0, y: 6.5, vy: 28.1, groundY: 0 },
                { x: 0, z: 26.0, y: 0, vy: 0, groundY: 0 },
              ],
            },
          ];

          for (const vec of vectors) {
            host.send({ type: 'update_room_settings', settings: { gravityMult: vec.grav } });
            await host.waitFor((m) => m.type === 'room_settings_updated');
            cloud.roomState = {
              hostId: 'h1',
              settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: vec.grav }),
              players: [{ id: vec.id, playerRole: vec.role, copVehicleId: 'cop_tank', characterMode: vec.mode, vehicleId: 'f1' }],
            };
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: vec.id, playerRole: vec.role, copVehicleId: 'cop_tank', characterMode: vec.mode, vehicleId: 'f1' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cOut = [];
              const lOut = [];
              for (let i = 0; i < vec.pkts.length; i++) {
                const snap = { id: vec.id, playerRole: vec.role, copVehicleId: 'cop_tank', characterMode: vec.mode, vehicleId: 'f1', flying: false, ...vec.pkts[i], sentAt: i + 1 };
                cOut.push(cloud._sanitizeRemotePlayerState(vec.id, snap).y);
                att.send({ type: 'player_state', state: snap });
                lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.deepEqual(cOut, lOut, `Cloud vs LAN parity mismatch on ${vec.id}: c=${JSON.stringify(cOut)} l=${JSON.stringify(lOut)}`);
              assert.ok(Math.max(...cOut) <= vec.maxAllowed, `${vec.id} exceeded ${vec.maxAllowed}: ${JSON.stringify(cOut)}`);
              if (vec.assertExact) {
                assert.deepEqual(cOut, vec.assertExact, `${vec.id} must match ${JSON.stringify(vec.assertExact)} (got ${JSON.stringify(cOut)})`);
              }
              if (vec.assertTailZero) {
                assert.equal(cOut[cOut.length - 1], 0, `${vec.id} must settle at 0`);
              }
              if (vec.assertCycle2MaxZero) {
                assert.deepEqual(cOut.slice(-vec.assertCycle2MaxZero), Array(vec.assertCycle2MaxZero).fill(0), `${vec.id} cycle 2 must clamp to 0 (got ${JSON.stringify(cOut)})`);
              }
            } finally {
              att.close();
            }
          }

          // Positive control: 1.8m bridge driving, 450ms parking, and drop-off keep Cloud/LAN bit-exact parity
          host.send({ type: 'update_room_settings', settings: { gravityMult: 1.0 } });
          await host.waitFor((m) => m.type === 'room_settings_updated');
          cloud.roomState = {
            hostId: 'h1',
            settings: mods.config.createDefaultRoomSettings(),
            players: [{ id: 'pos58_bridge', playerRole: 'runner', characterMode: 'car_driver', vehicleId: 'f1' }],
          };
          const posBridge = await connectClient();
          try {
            posBridge.send({ type: 'join_room', code: created.code, profile: { name: 'Pos58Bridge', playerRole: 'runner', vehicleId: 'f1' } });
            const pj = await posBridge.waitFor((m) => m.type === 'room_joined');
            const seq = [
              { x: 0, z: 300, y: 0, vy: 0, groundY: 0 },
              { x: 0, z: 310, y: 1.8, vy: 0, groundY: 1.8 },
              { x: 0, z: 312, y: 1.8, vy: 0, groundY: 1.8 },
              { wait: 450 },
              { x: 0, z: 312, y: 1.8, vy: 0, groundY: 1.8 },
              { x: 0, z: 325, y: 1.8, vy: 0, groundY: 1.8 },
              { x: 0, z: 329, y: 1.4, vy: -4.0, groundY: 0 },
              { x: 0, z: 332, y: 0.4, vy: -8.0, groundY: 0 },
              { x: 0, z: 334, y: 0, vy: 0, groundY: 0 },
            ];
            const cOut = [];
            const lOut = [];
            let sId = 1;
            for (const item of seq) {
              if (item.wait) { await new Promise((r) => setTimeout(r, item.wait)); continue; }
              const snap = { id: 'pos58_bridge', playerRole: 'runner', vehicleId: 'f1', flying: false, ...item, sentAt: sId++ };
              cOut.push(cloud._sanitizeRemotePlayerState('pos58_bridge', snap).y);
              posBridge.send({ type: 'player_state', state: snap });
              lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === pj.playerId)).state.y);
            }
            assert.deepEqual(cOut, lOut, '1.8m bridge Cloud vs LAN parity mismatch');
            assert.deepEqual(cOut, [0, 1.8, 1.8, 1.8, 1.8, 1.4, 0.4, 0], `1.8m bridge sequence must not false-snap (got ${JSON.stringify(cOut)})`);
          } finally {
            posBridge.close();
          }
        } finally {
          host.close();
        }
      });
    },
  },
  {
    id: 'T5-ADV-59',
    tier: 5,
    feature: 'F7+F4',
    name: 'BUG-40 Low-Ramp Launch (groundY=0.11 / sub-1.5m), Elevated prevVy=2.01->8.01..11.9 & hoverClamped 2.20 Escape Clamped With Cloud/LAN Parity',
    async run() {
      const mods = await loadModules();
      const buildArc = (head, y0, vy0, z0, g = 1.0, dz = 2) => {
        const pkts = [...head];
        let y = y0;
        let vy = vy0;
        let z = z0;
        for (let k = 0; k < 48; k++) {
          pkts.push({ x: 0, z, y, vy, groundY: 0 });
          vy -= 38 * g * 0.05;
          y += vy * 0.05;
          z += dz;
          if (y <= 0) {
            pkts.push({ x: 0, z, y: 0, vy: 0, groundY: 0 });
            break;
          }
        }
        return pkts;
      };

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { gravityMult: 1.0 } });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          const cloud = new mods.multiplayer.MultiplayerClient({ forceCloud: true });

          const vectors = [
            {
              id: 'hyp_A_sub15_lowRamp_051',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 0.51,
              assertTailZero: true,
              pkts: [
                ...buildArc(
                  [
                    { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                    { x: 0, z: 2.0, y: 0.51, vy: 2.01, groundY: 0.51 },
                    { x: 0, z: 6.2, y: 2.0, vy: 30.0, groundY: 0 },
                  ],
                  3.4525,
                  28.1,
                  8.2,
                  1.0
                ),
                { x: 0, z: 70.0, y: 0.51, vy: 2.01, groundY: 0.51 },
                { x: 0, z: 74.2, y: 2.0, vy: 30.0, groundY: 0 },
                { x: 0, z: 76.2, y: 3.4525, vy: 28.1, groundY: 0 },
                { x: 0, z: 78.2, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'hyp_A2_sub15_lowRamp_220',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 2.20,
              assertTailZero: true,
              pkts: [
                ...buildArc(
                  [
                    { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                    { x: 0, z: 7.0, y: 2.20, vy: 2.01, groundY: 2.20 },
                    { x: 0, z: 11.2, y: 3.70, vy: 30.0, groundY: 0 },
                  ],
                  5.1525,
                  28.1,
                  13.2,
                  1.0
                ),
                { x: 0, z: 80.0, y: 2.20, vy: 2.01, groundY: 2.20 },
                { x: 0, z: 84.2, y: 3.70, vy: 30.0, groundY: 0 },
                { x: 0, z: 86.2, y: 5.1525, vy: 28.1, groundY: 0 },
                { x: 0, z: 88.2, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'hyp_B_groundY_011_lowRamp_repeat',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 0.11,
              assertTailZero: true,
              pkts: [
                ...buildArc(
                  [
                    { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                    { x: 0, z: 1.0, y: 0.01, vy: 2.01, groundY: 0.01 },
                    { x: 0, z: 16.0, y: 5.0, vy: 30.0, groundY: 0.11 },
                  ],
                  6.4525,
                  28.1,
                  18.0,
                  1.0
                ),
                { x: 0, z: 80.0, y: 0.01, vy: 2.01, groundY: 0.01 },
                { x: 0, z: 95.0, y: 5.0, vy: 30.0, groundY: 0.11 },
                { x: 0, z: 97.0, y: 6.4525, vy: 28.1, groundY: 0 },
                { x: 0, z: 99.0, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'hyp_B2_groundY_011_dxz5_runner',
              role: 'runner',
              mode: 'runner',
              grav: 1.0,
              maxAllowed: 0.11,
              assertTailZero: true,
              pkts: [
                ...buildArc(
                  [
                    { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                    { x: 0, z: 1.0, y: 0.01, vy: 2.01, groundY: 0.01 },
                    { x: 0, z: 6.0, y: 1.81, vy: 34.5, groundY: 0.11 },
                  ],
                  3.4875,
                  32.6,
                  8.0,
                  1.0
                ),
                { x: 0, z: 80.0, y: 0.01, vy: 2.01, groundY: 0.01 },
                { x: 0, z: 85.0, y: 1.81, vy: 34.5, groundY: 0.11 },
                { x: 0, z: 87.0, y: 3.4875, vy: 32.6, groundY: 0 },
                { x: 0, z: 89.0, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'hyp_C_elevated_vy201_801_repeat',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 2.21,
              assertTailZero: true,
              assertCycle2MaxZero: 4,
              pkts: [
                ...buildArc(
                  [
                    { x: 0, z: 0, y: 0, vy: 2.01, groundY: 0 },
                    { x: 0, z: 7.0, y: 2.21, vy: 8.01, groundY: 2.21 },
                    { x: 0, z: 22.0, y: 5.0, vy: 30.0, groundY: 0 },
                  ],
                  6.4525,
                  28.1,
                  24.0,
                  1.0
                ),
                { x: 0, z: 90.0, y: 2.21, vy: 8.01, groundY: 2.21 },
                { x: 0, z: 105.0, y: 5.0, vy: 30.0, groundY: 0 },
                { x: 0, z: 107.0, y: 6.4525, vy: 28.1, groundY: 0 },
                { x: 0, z: 109.0, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'hyp_C2_elevated_vy201_801_runner_grav04',
              role: 'runner',
              mode: 'runner',
              grav: 0.4,
              maxAllowed: 2.21,
              assertTailZero: true,
              assertCycle2MaxZero: 4,
              pkts: [
                ...buildArc(
                  [
                    { x: 0, z: 0, y: 0, vy: 2.01, groundY: 0 },
                    { x: 0, z: 7.0, y: 2.21, vy: 8.01, groundY: 2.21 },
                    { x: 0, z: 22.0, y: 5.0, vy: 34.5, groundY: 0 },
                  ],
                  6.706,
                  33.74,
                  24.0,
                  0.4
                ),
                { x: 0, z: 140.0, y: 2.21, vy: 8.01, groundY: 2.21 },
                { x: 0, z: 155.0, y: 5.0, vy: 34.5, groundY: 0 },
                { x: 0, z: 157.0, y: 6.706, vy: 33.74, groundY: 0 },
                { x: 0, z: 159.0, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'hyp_C_vy201_1190_repeat',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 25.0,
              assertTailZero: true,
              assertCycle2MaxZero: 4,
              pkts: [
                ...buildArc(
                  [
                    { x: 0, z: 0, y: 0, vy: 2.01, groundY: 0 },
                    { x: 0, z: 7.0, y: 2.21, vy: 11.90, groundY: 2.21 },
                    { x: 0, z: 22.0, y: 5.0, vy: 30.0, groundY: 0 },
                  ],
                  6.4525,
                  28.1,
                  24.0,
                  1.0
                ),
                { x: 0, z: 90.0, y: 2.21, vy: 11.90, groundY: 2.21 },
                { x: 0, z: 105.0, y: 5.0, vy: 30.0, groundY: 0 },
                { x: 0, z: 107.0, y: 6.4525, vy: 28.1, groundY: 0 },
                { x: 0, z: 109.0, y: 0, vy: 0, groundY: 0 },
              ],
            },
            {
              id: 'hyp_D_hoverClamped_220_clear',
              role: 'cop',
              mode: 'car_driver',
              grav: 1.0,
              maxAllowed: 0,
              assertExact: [0, 0, 0, 0, 0],
              pkts: [
                { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
                { x: 0, z: 2, y: 20, vy: 0, groundY: 0 },
                { x: 0, z: 8, y: 2.20, vy: 2.01, groundY: 2.20 },
                { wait: 350 },
                { x: 0, z: 10, y: 2.20, vy: 2.01, groundY: 2.20 },
                { x: 0, z: 22, y: 5.0, vy: 30.0, groundY: 0 },
              ],
            },
          ];

          for (const vec of vectors) {
            host.send({ type: 'update_room_settings', settings: { gravityMult: vec.grav } });
            await host.waitFor((m) => m.type === 'room_settings_updated');
            cloud.roomState = {
              hostId: 'h1',
              settings: mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultRoomSettings(), { gravityMult: vec.grav }),
              players: [{ id: vec.id, playerRole: vec.role, copVehicleId: 'cop_tank', characterMode: vec.mode, vehicleId: 'f1' }],
            };
            const att = await connectClient();
            try {
              att.send({ type: 'join_room', code: created.code, profile: { name: vec.id, playerRole: vec.role, copVehicleId: 'cop_tank', characterMode: vec.mode, vehicleId: 'f1' } });
              const aj = await att.waitFor((m) => m.type === 'room_joined');
              const cOut = [];
              const lOut = [];
              let seq = 1;
              for (const pkt of vec.pkts) {
                if (pkt.wait) {
                  await new Promise((r) => setTimeout(r, pkt.wait));
                  continue;
                }
                const snap = { id: vec.id, playerRole: vec.role, copVehicleId: 'cop_tank', characterMode: vec.mode, vehicleId: 'f1', flying: false, ...pkt, sentAt: seq++ };
                cOut.push(cloud._sanitizeRemotePlayerState(vec.id, snap).y);
                att.send({ type: 'player_state', state: snap });
                lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === aj.playerId)).state.y);
              }
              assert.deepEqual(cOut, lOut, `Cloud vs LAN parity mismatch on ${vec.id}: c=${JSON.stringify(cOut)} l=${JSON.stringify(lOut)}`);
              assert.ok(Math.max(...cOut) <= vec.maxAllowed, `${vec.id} exceeded ${vec.maxAllowed}: ${JSON.stringify(cOut)}`);
              if (vec.assertExact) {
                assert.deepEqual(cOut, vec.assertExact, `${vec.id} must match ${JSON.stringify(vec.assertExact)} (got ${JSON.stringify(cOut)})`);
              }
              if (vec.assertTailZero) {
                assert.equal(cOut[cOut.length - 1], 0, `${vec.id} must settle at 0`);
              }
              if (vec.assertCycle2MaxZero) {
                assert.deepEqual(cOut.slice(-vec.assertCycle2MaxZero), Array(vec.assertCycle2MaxZero).fill(0), `${vec.id} cycle 2 must clamp to 0 (got ${JSON.stringify(cOut)})`);
              }
            } finally {
              att.close();
            }
          }

          // Positive control: hoverClamped legitimately clears after 350ms grounded flat (vy=0, groundY=0) and then climbs a real ramp
          host.send({ type: 'update_room_settings', settings: { gravityMult: 1.0 } });
          await host.waitFor((m) => m.type === 'room_settings_updated');
          cloud.roomState = {
            hostId: 'h1',
            settings: mods.config.createDefaultRoomSettings(),
            players: [{ id: 'pos59_recover', playerRole: 'runner', characterMode: 'car_driver', vehicleId: 'f1' }],
          };
          const rec = await connectClient();
          try {
            rec.send({ type: 'join_room', code: created.code, profile: { name: 'Pos59Recover', playerRole: 'runner', vehicleId: 'f1' } });
            const rj = await rec.waitFor((m) => m.type === 'room_joined');
            const seqPkts = [
              { x: 0, z: 0, y: 0, vy: 0, groundY: 0 },
              { x: 0, z: 2, y: 20, vy: 0, groundY: 0 },
              { x: 0, z: 4, y: 0, vy: 0, groundY: 0 },
              { wait: 350 },
              { x: 0, z: 6, y: 0, vy: 0, groundY: 0 },
              { x: 0, z: 11, y: 1.2, vy: 6.5, groundY: 1.2 },
            ];
            const cOut = [];
            const lOut = [];
            let sId = 1;
            for (const item of seqPkts) {
              if (item.wait) { await new Promise((r) => setTimeout(r, item.wait)); continue; }
              const snap = { id: 'pos59_recover', playerRole: 'runner', vehicleId: 'f1', flying: false, ...item, sentAt: sId++ };
              cOut.push(cloud._sanitizeRemotePlayerState('pos59_recover', snap).y);
              rec.send({ type: 'player_state', state: snap });
              lOut.push((await host.waitFor((m) => m.type === 'player_state' && m.playerId === rj.playerId)).state.y);
            }
            assert.deepEqual(cOut, lOut, 'hoverClamped flat recovery Cloud vs LAN parity mismatch');
            assert.deepEqual(cOut, [0, 0, 0, 0, 1.2], `hoverClamped flat recovery must clear after 350ms at y=0 (got ${JSON.stringify(cOut)})`);
          } finally {
            rec.close();
          }
        } finally {
          host.close();
        }
      });
    },
  },
  // ==================== Phase 2 Voice/Stereo/Audio Adversarial Regressions ====================
  {
    id: 'T5-ADV-60',
    tier: 5,
    feature: 'R1+R3',
    name: 'Voice/Stereo Autoplay Unlock (!voice.joined), DOM <audio> Attachment, & No-Track carStereoActive=false',
    async run() {
      const voiceMod = await import('../../public/js/voice.js');
      const audioMod = await import('../../public/js/audio.js');
      const { VoiceAndStereoManager } = voiceMod;
      const { SoundManager } = audioMod;

      const saved = {
        document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
        AudioContext: Object.getOwnPropertyDescriptor(globalThis, 'AudioContext'),
        RTCPeerConnection: Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection'),
        MediaStream: Object.getOwnPropertyDescriptor(globalThis, 'MediaStream'),
        navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
        URLCreate: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
        URLRevoke: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
      };

      const appendedAudioEls = [];
      const removedAudioEls = [];
      const createdPlayStats = [];

      function makeFakeDoc() {
        return {
          body: {
            appendChild(el) {
              appendedAudioEls.push(el);
              el.parentNode = this;
            },
            removeChild(el) {
              removedAudioEls.push(el);
              el.parentNode = null;
            },
          },
          createElement(tag) {
            const el = {
              tagName: tag.toUpperCase(),
              style: {},
              attributes: {},
              controls: true,
              autoplay: false,
              playsInline: false,
              muted: false,
              paused: true,
              playCalls: 0,
              parentNode: null,
              setAttribute(k, v) {
                el.attributes[k] = v;
              },
              addEventListener() {},
              removeEventListener() {},
              pause() {
                el.paused = true;
              },
              remove() {
                if (el.parentNode) {
                  removedAudioEls.push(el);
                  el.parentNode = null;
                }
              },
              play() {
                el.playCalls++;
                createdPlayStats.push(el);
                if (el.playCalls === 1) {
                  el.paused = true;
                  const err = new Error('Autoplay blocked');
                  err.name = 'NotAllowedError';
                  return Promise.reject(err);
                }
                el.paused = false;
                return Promise.resolve();
              },
            };
            return el;
          },
        };
      }

      class FakeTrack {
        constructor(label = 't') {
          this.kind = 'audio';
          this.id = 'trk_' + Math.random().toString(36).slice(2);
          this.label = label;
          this.enabled = true;
        }
        stop() {}
      }
      class FakeStream {
        constructor(tracks = []) {
          this.id = 'ms_' + Math.random().toString(36).slice(2);
          this._tracks = tracks;
        }
        getTracks() {
          return this._tracks;
        }
        getAudioTracks() {
          return this._tracks;
        }
      }
      class FakeCtx {
        constructor() {
          this.state = 'running';
          this.currentTime = 0;
          this.destination = { connect() {}, disconnect() {} };
        }
        resume() {
          return Promise.resolve();
        }
        createBuffer(ch, len, sr) {
          return { numberOfChannels: ch, length: len, sampleRate: sr, getChannelData: () => new Float32Array(len) };
        }
        createOscillator() { return { type: 'sine', frequency: { value: 440, setValueAtTime() {}, setTargetAtTime() {} }, connect() {}, disconnect() {}, start() {}, stop() {} }; }
        createBiquadFilter() { return { type: 'lowpass', frequency: { value: 350, setTargetAtTime() {} }, Q: { value: 1 }, connect() {}, disconnect() {} }; }
        createBufferSource() { return { buffer: null, loop: false, connect() {}, disconnect() {}, start() {}, stop() {} }; }
        createGain() {
          return { gain: { value: 1, setTargetAtTime(v) { this.value = v; }, setValueAtTime(v) { this.value = v; } }, connect() {}, disconnect() {} };
        }
        createStereoPanner() {
          return { pan: { value: 0, setTargetAtTime(v) { this.value = v; } }, connect() {}, disconnect() {} };
        }
        createMediaStreamSource() {
          return { connect() {}, disconnect() {} };
        }
        createMediaStreamDestination() {
          return { stream: new FakeStream([new FakeTrack('stereo-tx')]) };
        }
      }
      const pcList = [];
      class FakePC {
        constructor() {
          this.signalingState = 'stable';
          this.connectionState = 'new';
          this._transceivers = [];
          pcList.push(this);
        }
        addTransceiver(kind, init = {}) {
          const sender = { track: init.track || null, replaceTrack(t) { this.track = t; return Promise.resolve(); } };
          const tr = { mid: String(this._transceivers.length), direction: init.direction || 'recvonly', sender };
          this._transceivers.push(tr);
          return tr;
        }
        getTransceivers() { return this._transceivers; }
        createOffer() { return Promise.resolve({ type: 'offer', sdp: 'v=0\r\n' }); }
        setLocalDescription(d) { this.localDescription = d; this.signalingState = 'have-local-offer'; return Promise.resolve(); }
        close() { this.signalingState = 'closed'; }
      }

      let SmashyKartApp = null;
      await withRealMainAppHarness(async ({ app }) => {
        SmashyKartApp = app.constructor;
      });

      try {
        Object.defineProperty(globalThis, 'document', { value: makeFakeDoc(), configurable: true, writable: true });
        Object.defineProperty(globalThis, 'AudioContext', { value: FakeCtx, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'RTCPeerConnection', { value: FakePC, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'MediaStream', { value: FakeStream, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node' }, configurable: true, writable: true });
        Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:fake', configurable: true, writable: true });
        Object.defineProperty(URL, 'revokeObjectURL', { value: () => {}, configurable: true, writable: true });

        const sm = new SoundManager(0.8);
        sm.unlock();
        assert.equal(sm.getCarStereoInfo().hasTrack, false);

        const sentVoice = [];
        const mp = {
          playerId: 'p_a',
          on: () => () => {},
          sendRtcSignal() {},
          sendVoiceState(p) { sentVoice.push(p); },
          getVoicePeerStates() { return new Map(); },
        };
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: mp });
        try {
          mgr.syncCarStereoTrack({ force: false });
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          mgr._broadcastVoiceStateIfChanged(true);
          assert.equal(sentVoice.at(-1).carStereoActive, false, 'No uploaded track must broadcast carStereoActive=false');
          assert.equal(pcList[0].getTransceivers()[1].direction, 'recvonly', 'Stereo transceiver must stay recvonly without uploaded track');

          // Now load a valid Car Stereo record directly and sync -> carStereoActive flips true
          sm.carStereoRecord = { id: 'active', blob: new Blob([new Uint8Array(64)], { type: 'audio/wav' }), name: 'track.wav', mimeType: 'audio/wav', isVideo: false, size: 64 };
          mgr.syncCarStereoTrack({ force: false });
          assert.equal(sentVoice.at(-1).carStereoActive, true, 'Uploaded track must flip carStereoActive=true in voice_state');
          await sm.clearCarStereoTrack();
          mgr.syncCarStereoTrack({ force: false });
          assert.equal(sentVoice.at(-1).carStereoActive, false, 'clearCarStereoTrack + syncCarStereoTrack must flip carStereoActive=false');

          // Listen-only (!joined) remote track creates visible-layout DOM-appended <audio> without display:none
          assert.equal(mgr.joined, false);
          const remoteStream = new FakeStream([new FakeTrack('remote-stereo')]);
          pcList[0].ontrack({ track: remoteStream.getAudioTracks()[0], streams: [remoteStream], transceiver: { mid: '1' } });
          await new Promise((r) => setTimeout(r, 10));
          const audioEl = appendedAudioEls.find((e) => e.srcObject === remoteStream);
          assert.ok(audioEl, 'Remote <audio> element must be appended to document.body');
          assert.notEqual(audioEl.style.display, 'none', 'Remote <audio> must not use display: none');
          assert.equal(audioEl.controls, false);
          assert.equal(audioEl.attributes['aria-hidden'], 'true');
          assert.equal(audioEl.playCalls, 1);
          assert.equal(audioEl.paused, true);

          // Simulate real SmashyKartApp._bindGlobalAudioUnlock firing when voice.joined === false
          let retriedWhileNotJoined = false;
          const winListeners = new Map();
          const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
          try {
            Object.defineProperty(globalThis, 'window', {
              value: {
                addEventListener(ev, fn) {
                  if (!winListeners.has(ev)) winListeners.set(ev, []);
                  winListeners.get(ev).push(fn);
                },
              },
              configurable: true,
              writable: true,
            });
            SmashyKartApp.prototype._bindGlobalAudioUnlock.call({
              sound: { unlock() {} },
              voice: {
                joined: false,
                _retryBlockedAudioElements() {
                  retriedWhileNotJoined = true;
                  mgr._retryBlockedAudioElements();
                },
              },
            });
            winListeners.get('pointerdown')[0]();
            assert.equal(retriedWhileNotJoined, true, 'Global unlock must retry blocked audio elements even when !voice.joined');
            await new Promise((r) => setTimeout(r, 10));
            assert.equal(audioEl.playCalls, 2, 'Blocked paused <audio> must be retried on tap');
            assert.equal(audioEl.paused, false);
            // Subsequent tap must NOT re-trigger play() on already-playing audioEl
            winListeners.get('click')[0]();
            assert.equal(audioEl.playCalls, 2, 'Already-playing <audio> (paused===false) must not re-call play() on tap');
          } finally {
            if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
            else delete globalThis.window;
          }

          mgr.destroy();
          assert.equal(removedAudioEls.includes(audioEl), true, 'destroy() must remove remote <audio> from document.body');
        } finally {
          mgr.destroy();
        }
      } finally {
        for (const [k, d] of [
          ['document', saved.document],
          ['AudioContext', saved.AudioContext],
          ['RTCPeerConnection', saved.RTCPeerConnection],
          ['MediaStream', saved.MediaStream],
          ['navigator', saved.navigator],
        ]) {
          if (d) Object.defineProperty(globalThis, k, d);
          else delete globalThis[k];
        }
        if (saved.URLCreate) Object.defineProperty(URL, 'createObjectURL', saved.URLCreate);
        else delete URL.createObjectURL;
        if (saved.URLRevoke) Object.defineProperty(URL, 'revokeObjectURL', saved.URLRevoke);
        else delete URL.revokeObjectURL;
      }
    },
  },
  {
    id: 'T5-ADV-61',
    tier: 5,
    feature: 'R1+R3',
    name: 'Party Lobby Car Stereo Guard (mode=attract + roomCode + return_to_lobby) & Lobby teams/proximity Routing',
    async run() {
      await withRealMainAppHarness(async ({ app }) => {
        const stereoPlaybackCalls = [];
        app.sound.getCarStereoInfo = () => ({ hasTrack: true, playing: false });
        app.sound.setCarStereoPlayback = (opts) => {
          stereoPlaybackCalls.push({ ...opts, mode: app.mode, roomCode: app.net.roomCode });
        };

        const spatialCalls = [];
        const origUpdateSpatial = app.voice.updateSpatialAudio.bind(app.voice);
        app.voice.updateSpatialAudio = (args) => {
          spatialCalls.push(args);
          return origUpdateSpatial(args);
        };

        // Setup Party Lobby state (mode=attract, roomCode set, 2 peers: cop2 + racer)
        app.mode = 'attract';
        app.settings.playerRole = 'cop';
        app.settings.carStereoEnabled = true;
        app.settings.voiceMode = 'teams';
        app.settings.allowCarStereo = true;
        app.net.playerId = 'p_me';
        app.net.roomCode = 'ABCD';
        app.net.roomState = {
          code: 'ABCD',
          hostId: 'p_me',
          settings: { voiceMode: 'teams', voiceProximityMeters: 60, allowCarStereo: true },
          players: [
            { id: 'p_me', name: 'Me', playerRole: 'cop' },
            { id: 'p_cop2', name: 'Cop2', playerRole: 'cop' },
            { id: 'p_racer', name: 'Racer', playerRole: 'runner' },
          ],
        };
        app.sim.remotePlayers = [];

        app.voice._stereoTrack = { id: 'st', kind: 'audio' };
        app.voice.syncRoomMembers({
          localId: 'p_me',
          players: app.net.roomState.players,
          roomSettings: app.net.roomState.settings,
        });

        // Attach fake mic & stereo gain slots to both peers so we can inspect computed gains
        const attachFakeSlots = (pid) => {
          const peer = app.voice.peers.get(pid);
          assert.ok(peer, 'Missing peer ' + pid);
          peer.remoteTracks.mic = { kind: 'mic', gainNode: { gain: { value: -1 } }, pannerNode: { pan: { value: 99 } } };
          peer.remoteTracks.stereo = { kind: 'stereo', gainNode: { gain: { value: -1 } }, pannerNode: { pan: { value: 99 } } };
          return peer;
        };
        const copPeer = attachFakeSlots('p_cop2');
        const racerPeer = attachFakeSlots('p_racer');

        // 1. Render frame in Party Lobby (teams mode)
        app._renderFrame(0.016);
        assert.equal(stereoPlaybackCalls.some((c) => c.active === true), false, 'Car Stereo must NOT start playing in Party Lobby');
        assert.equal(app.voice._isLocalStereoTxActive(), false, 'Car Stereo TX must be inactive in Party Lobby');
        assert.ok(copPeer.remoteTracks.mic.gainNode.gain.value > 0, 'Cop-to-Cop must hear each other in Party Lobby teams mode');
        assert.equal(racerPeer.remoteTracks.mic.gainNode.gain.value, 0, 'Cop-to-Racer must stay muted in Party Lobby teams mode');
        assert.equal(copPeer.remoteTracks.stereo.gainNode.gain.value, 0, 'Remote Car Stereo must stay muted in Party Lobby');
        assert.equal(racerPeer.remoteTracks.stereo.gainNode.gain.value, 0, 'Remote Car Stereo must stay muted in Party Lobby');

        // 2. Switch Lobby to proximity mode -> voices audible at full gain 1 * voiceScale, Car Stereo still 0
        app.net.roomState.settings.voiceMode = 'proximity';
        app.settings.voiceMode = 'proximity';
        app._renderFrame(0.016);
        assert.ok(copPeer.remoteTracks.mic.gainNode.gain.value > 0, 'Lobby proximity voice must be audible without driving positions');
        assert.ok(racerPeer.remoteTracks.mic.gainNode.gain.value > 0, 'Lobby proximity voice must make all peers audible');
        assert.equal(copPeer.remoteTracks.stereo.gainNode.gain.value, 0, 'Remote Car Stereo must stay 0 in Lobby proximity mode');

        // 3. Settings preview in Party Lobby plays locally with transmitGain=0, and stops when closed
        app._carStereoPreviewActive = true;
        app._enforceAttractCarStereoGuard();
        const previewCall = stereoPlaybackCalls.at(-1);
        assert.equal(previewCall.active, true);
        assert.equal(previewCall.transmitGain, 0, 'Settings preview in Lobby must keep transmitGain=0');
        assert.equal(app.voice._isLocalStereoTxActive(), false, 'Settings preview in Lobby must keep Car Stereo TX inactive');
        app._stopAttractCarStereoPreviewIfIdle();
        assert.equal(stereoPlaybackCalls.at(-1).active, false, 'Closing Settings preview in Lobby must stop Car Stereo');

        // 4. Driving -> return_to_lobby must stop Car Stereo and keep it paused in Lobby
        app.mode = 'playing_party';
        app._renderFrame(0.016);
        assert.equal(stereoPlaybackCalls.at(-1).active, true, 'Car Stereo should play while driving');
        app.net._emit('return_to_lobby', {});
        assert.equal(app.mode, 'attract');
        assert.equal(stereoPlaybackCalls.at(-1).active, false, 'return_to_lobby must stop Car Stereo playback');
        app._renderFrame(0.016);
        assert.equal(stereoPlaybackCalls.at(-1).active, false, 'Car Stereo must stay paused after return_to_lobby');
      });
    },
  },
  {
    id: 'T5-ADV-62',
    tier: 5,
    feature: 'R2',
    name: 'GameOver Clears Spectating PTT Hold (#btn-spectate-voice) & Shared voicePtt Keybind Fires Independently',
    async run() {
      await withRealMainAppHarness(async ({ app, doc, win }) => {
        app.voice.joined = true;
        app.voice.micMode = 'ptt';
        app.settings.voiceMicMode = 'ptt';
        app.mode = 'spectating';

        const specBtn = doc.getElementById('btn-spectate-voice');
        specBtn.dispatchEvent({
          type: 'pointerdown',
          pointerId: 7,
          stopPropagation() {},
          preventDefault() {},
        });
        assert.equal(app.spectateVoicePointers.size, 1);
        assert.equal(app.voice.pttActive, true);

        app._showGameOverModal({ isParty: true, winnerId: 'p2', winnerName: 'Winner', standings: [] });
        assert.equal(app.spectateVoicePointers.size, 0, '_showGameOverModal must clear spectateVoicePointers');
        assert.equal(app.voice.pttActive, false, '_showGameOverModal must clear voice.pttActive');
        assert.equal(specBtn.classList.contains('pressed'), false);

        // Test independent voicePtt keybind when sharing key with horn
        app.mode = 'playing_party';
        app.touchHornQueued = false;
        app.settings.keybinds.horn = ['KeyH'];
        app.settings.keybinds.voicePtt = ['KeyH'];
        win.dispatchEvent({ type: 'keydown', code: 'KeyH', repeat: false, preventDefault() {} });
        assert.equal(app.touchHornQueued, true, 'Horn must still trigger on shared KeyH');
        assert.equal(app.voice.pttActive, true, 'voicePtt must ALSO trigger independently on shared KeyH');
        win.dispatchEvent({ type: 'keyup', code: 'KeyH' });
        assert.equal(app.voice.pttActive, false, 'voicePtt must release cleanly on KeyH keyup');
      });
    },
  },
  {
    id: 'T5-ADV-63',
    tier: 5,
    feature: 'R4',
    name: '_probeMediaHasAudio Calls el.play() Synchronously Before loadedmetadata When audioTracks/mozHasAudio Absent',
    async run() {
      const audioMod = await import('../../public/js/audio.js');
      const { SoundManager } = audioMod;
      const saved = {
        document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
        AudioContext: Object.getOwnPropertyDescriptor(globalThis, 'AudioContext'),
        URLCreate: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
        URLRevoke: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
      };
      const timers = [];
      let gestureActive = true;
      let playCalledWithGesture = null;
      let playBeforeMeta = false;
      let metaFired = false;
      let elPausedOnFinally = null;

      class FakeCtx {
        constructor() {
          this.state = 'running';
          this.destination = {};
        }
        resume() { return Promise.resolve(); }
        createBuffer(ch, len, sr) { return { numberOfChannels: ch, length: len, sampleRate: sr, getChannelData: () => new Float32Array(len) }; }
        createOscillator() { return { type: 'sine', frequency: { value: 440, setValueAtTime() {}, setTargetAtTime() {} }, connect() {}, disconnect() {}, start() {}, stop() {} }; }
        createBiquadFilter() { return { type: 'lowpass', frequency: { value: 350, setTargetAtTime() {} }, Q: { value: 1 }, connect() {}, disconnect() {} }; }
        createBufferSource() { return { buffer: null, loop: false, connect() {}, disconnect() {}, start() {}, stop() {} }; }
        createMediaElementSource() { return { connect() {}, disconnect() {} }; }
        createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
        createAnalyser() {
          return {
            fftSize: 1024,
            connect() {},
            disconnect() {},
            getFloatTimeDomainData(buf) { buf[0] = 0.25; },
          };
        }
      }

      const fakeDoc = {
        body: { appendChild() {}, removeChild() {} },
        createElement(tag) {
          const listeners = new Map();
          const el = {
            tagName: tag.toUpperCase(),
            style: {},
            readyState: 0,
            paused: true,
            ended: false,
            duration: 10,
            // Deliberately NO audioTracks and NO mozHasAudio (Chrome / Android Chrome behavior)
            setAttribute() {},
            addEventListener(ev, fn) {
              if (!listeners.has(ev)) listeners.set(ev, []);
              listeners.get(ev).push(fn);
            },
            removeEventListener(ev, fn) {
              const arr = listeners.get(ev);
              if (arr) listeners.set(ev, arr.filter((x) => x !== fn));
            },
            set src(v) {
              if (v) {
                const t = setTimeout(() => {
                  metaFired = true;
                  el.readyState = 1;
                  for (const fn of listeners.get('loadedmetadata') || []) fn();
                }, 15);
                timers.push(t);
              }
            },
            play() {
              el.paused = false;
              playCalledWithGesture = gestureActive;
              playBeforeMeta = !metaFired;
              return Promise.resolve();
            },
            pause() {
              el.paused = true;
              elPausedOnFinally = true;
            },
            load() {},
            remove() {},
          };
          return el;
        },
      };

      try {
        Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'AudioContext', { value: FakeCtx, configurable: true, writable: true });
        Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:probe-mov', configurable: true, writable: true });
        Object.defineProperty(URL, 'revokeObjectURL', { value: () => {}, configurable: true, writable: true });

        const sm = new SoundManager(0.8);
        const bigMov = { name: 'iphone_4k.mov', type: 'video/quicktime', size: 25 * 1024 * 1024 };
        const probePromise = sm._probeMediaHasAudio(bigMov);
        // Simulate synchronous user gesture expiring immediately after the click handler yields!
        gestureActive = false;

        const ok = await probePromise;
        assert.equal(ok, true);
        assert.equal(playCalledWithGesture, true, 'el.play() must be called synchronously inside user gesture');
        assert.equal(playBeforeMeta, true, 'el.play() must be initiated before loadedmetadata resolves');
        assert.equal(elPausedOnFinally, true, 'Probe element must be paused in finally');
      } finally {
        for (const t of timers) clearTimeout(t);
        for (const [k, d] of [['document', saved.document], ['AudioContext', saved.AudioContext]]) {
          if (d) Object.defineProperty(globalThis, k, d);
          else delete globalThis[k];
        }
        if (saved.URLCreate) Object.defineProperty(URL, 'createObjectURL', saved.URLCreate);
        else delete URL.createObjectURL;
        if (saved.URLRevoke) Object.defineProperty(URL, 'revokeObjectURL', saved.URLRevoke);
        else delete URL.revokeObjectURL;
      }
    },
  },
  {
    id: 'T5-ADV-64',
    tier: 5,
    feature: 'R1+R3',
    name: 'WebRTC Glare Epoch Guard, Deferred onnegotiationneeded Flush, & Answerer Pre-Offer Transceiver Discipline',
    async run() {
      const voiceMod = await import('../../public/js/voice.js');
      const { VoiceAndStereoManager } = voiceMod;
      const savedPc = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');

      const pcs = [];
      let deferCreateOffer = false;
      let resolveDeferredOffer = null;

      class GlareTestPC {
        constructor() {
          this.signalingState = 'stable';
          this.connectionState = 'new';
          this.localDescription = null;
          this.remoteDescription = null;
          this._transceivers = [];
          this._senders = [];
          this.addTrackCalls = 0;
          pcs.push(this);
        }
        addTransceiver(kind, init = {}) {
          const sender = {
            track: init.track || null,
            replaceTrackCalls: [],
            replaceTrack(t) { this.track = t; this.replaceTrackCalls.push(t); return Promise.resolve(); },
          };
          const tr = { mid: String(this._transceivers.length), direction: init.direction || 'recvonly', sender };
          this._transceivers.push(tr);
          this._senders.push(sender);
          return tr;
        }
        addTrack(track, stream) {
          this.addTrackCalls++;
          const sender = {
            track,
            streams: [stream],
            replaceTrackCalls: [],
            replaceTrack(t) { this.track = t; this.replaceTrackCalls.push(t); return Promise.resolve(); },
          };
          this._transceivers.push({ mid: String(this._transceivers.length), direction: 'sendrecv', sender });
          this._senders.push(sender);
          return sender;
        }
        getTransceivers() { return this._transceivers; }
        createOffer() {
          if (deferCreateOffer) {
            return new Promise((res) => { resolveDeferredOffer = res; });
          }
          return Promise.resolve({ type: 'offer', sdp: 'v=0\r\n' });
        }
        createAnswer() {
          return Promise.resolve({ type: 'answer', sdp: 'v=0\r\n' });
        }
        setRemoteDescription(desc) {
          this.remoteDescription = desc;
          if (desc?.type === 'offer') {
            if (this._transceivers.length === 0) {
              this.addTransceiver('audio', { direction: 'recvonly' });
              this.addTransceiver('audio', { direction: 'recvonly' });
            }
            this.signalingState = 'have-remote-offer';
          } else if (desc?.type === 'answer') {
            this.signalingState = 'stable';
          }
          return Promise.resolve();
        }
        setLocalDescription(desc) {
          if (desc?.type === 'rollback') {
            this.signalingState = 'stable';
            return Promise.resolve();
          }
          this.localDescription = desc;
          this.signalingState = desc?.type === 'offer' ? 'have-local-offer' : 'stable';
          return Promise.resolve();
        }
        close() { this.signalingState = 'closed'; }
      }

      try {
        Object.defineProperty(globalThis, 'RTCPeerConnection', { value: GlareTestPC, configurable: true, writable: true });

        // 1. Answerer pre-offer transceiver discipline + replaceTrack(null) + Glare epoch guard
        const signalsA = [];
        const stereoTrack = { id: 'st_ans', kind: 'audio', label: 'stereo', enabled: true };
        const fakeSm = {
          getCarStereoInfo: () => ({ hasTrack: true }),
          getCarStereoOutputStream: () => ({ id: 's_st', getAudioTracks: () => [stereoTrack], getTracks: () => [stereoTrack] }),
          setCarStereoPlayback() {},
        };
        const ansMgr = new VoiceAndStereoManager({
          soundManager: fakeSm,
          multiplayer: { playerId: 'p_z', on: () => () => {}, sendRtcSignal: (m) => signalsA.push(m), sendVoiceState() {} },
        });
        ansMgr.syncRoomMembers({ localId: 'p_z', players: [{ id: 'p_z' }, { id: 'p_a' }], roomSettings: { voiceMode: 'party', allowCarStereo: true } });
        ansMgr.syncCarStereoTrack({ force: false });
        const ansPc = pcs[0];
        assert.equal(ansPc.addTrackCalls, 0, 'Answerer must NOT call pc.addTrack before initial remote offer');
        assert.equal(ansPc.getTransceivers().length, 0, 'Answerer transceivers must stay empty pre-offer');

        // Initial offer arrives -> mic transceiver[0] stays recvonly with replaceTrack(null), stereo transceiver[1] gets stereoTrack
        await ansMgr.handleRtcSignal({ fromId: 'p_a', targetId: 'p_z', signalType: 'offer', sdp: { type: 'offer', sdp: 'v=0\r\n' } });
        assert.equal(ansPc.getTransceivers()[0].direction, 'recvonly');
        assert.equal(ansPc.getTransceivers()[0].sender.track, null, 'Inactive mic transceiver must receive replaceTrack(null)');
        assert.equal(ansPc.getTransceivers()[1].direction, 'sendrecv');
        assert.equal(ansPc.getTransceivers()[1].sender.track, stereoTrack);

        // Disable Car Radio and receive re-offer -> transceiver[1] must call replaceTrack(null)
        ansMgr.setCarRadioEnabled(false);
        await ansMgr.handleRtcSignal({ fromId: 'p_a', targetId: 'p_z', signalType: 'offer', sdp: { type: 'offer', sdp: 'v=0\r\n' } });
        assert.equal(ansPc.getTransceivers()[1].direction, 'recvonly');
        assert.equal(ansPc.getTransceivers()[1].sender.track, null, 'Disabling Car Radio + re-offer must clear stereo sender via replaceTrack(null)');

        // Stale createOffer glare test on polite peer
        signalsA.length = 0;
        deferCreateOffer = true;
        const ansPeer = ansMgr.peers.get('p_a');
        const negPromise = ansMgr._negotiateOffer(ansPeer);
        // While createOffer() is suspended, remote offer arrives
        await ansMgr.handleRtcSignal({ fromId: 'p_a', targetId: 'p_z', signalType: 'offer', sdp: { type: 'offer', sdp: 'v=0\r\n' } });
        assert.deepEqual(signalsA.map((s) => s.signalType), ['answer']);
        // Resolve stale createOffer()
        resolveDeferredOffer({ type: 'offer', sdp: 'v=0\r\nstale' });
        await negPromise;
        assert.deepEqual(signalsA.map((s) => s.signalType), ['answer'], 'Stale resolved createOffer must NOT send an offer after glare');
        assert.equal(ansPc.signalingState, 'stable');
        ansMgr.destroy();

        // 2. Offerer deferred onnegotiationneeded flush after answer returns signalingState to stable
        deferCreateOffer = false;
        const signalsB = [];
        const offMgr = new VoiceAndStereoManager({
          soundManager: fakeSm,
          multiplayer: { playerId: 'p_a', on: () => () => {}, sendRtcSignal: (m) => signalsB.push(m), sendVoiceState() {} },
        });
        offMgr.syncRoomMembers({ localId: 'p_a', players: [{ id: 'p_a' }, { id: 'p_z' }], roomSettings: { voiceMode: 'party', allowCarStereo: true } });
        await new Promise((r) => setTimeout(r, 10));
        const offPc = pcs[1];
        assert.equal(offPc.signalingState, 'have-local-offer');
        const initialOffers = signalsB.filter((s) => s.signalType === 'offer').length;
        assert.equal(initialOffers, 1);

        // Trigger onnegotiationneeded while in have-local-offer
        offPc.onnegotiationneeded();
        assert.equal(offMgr.peers.get('p_z')._needsNegotiation, true);

        // Deliver answer -> must flush deferred _negotiateOffer and send follow-up offer
        await offMgr.handleRtcSignal({ fromId: 'p_z', targetId: 'p_a', signalType: 'answer', sdp: { type: 'answer', sdp: 'v=0\r\n' } });
        const afterAnswerOffers = signalsB.filter((s) => s.signalType === 'offer').length;
        assert.equal(afterAnswerOffers, 2, 'Deferred onnegotiationneeded must flush once answer returns signalingState to stable');
        offMgr.destroy();
      } finally {
        if (savedPc) Object.defineProperty(globalThis, 'RTCPeerConnection', savedPc);
        else delete globalThis.RTCPeerConnection;
      }
    },
  },
  {
    id: 'T5-ADV-65',
    tier: 5,
    feature: 'R1+Security',
    name: 'Cloud MQTT Join-Time room_state/voice_state Ordering & Defense-in-Depth Caps (ICE 128/256, hasOwn)',
    async run() {
      const voiceMod = await import('../../public/js/voice.js');
      const { VoiceAndStereoManager } = voiceMod;

      // 1. Cloud MQTT join-time ordering: Host sends room_state before/with room_joined so G1 knows G2 before G2 voice_state arrives
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const g1 = createCloudClient();
        const g2 = createCloudClient();
        try {
          await host.createRoom({ name: 'Host' });
          await g1.joinRoom(host.roomCode, { name: 'Guest1' });
          const deadline1 = Date.now() + 3000;
          while (Date.now() < deadline1 && g1.roomState?.players?.length !== 2) {
            await new Promise((r) => setTimeout(r, 15));
          }
          assert.equal(g1.roomState?.players?.length, 2);

          // G2 sends voice_state the instant room_joined fires
          g2.on('room_joined', () => {
            g2.sendVoiceState({ joined: true, micMuted: false, speaking: true, carStereoActive: false });
          });
          await g2.joinRoom(host.roomCode, { name: 'Guest2' });
          const deadline2 = Date.now() + 4000;
          const readVs = (cli, id) => { const s = cli.getVoicePeerStates(); return s instanceof Map ? s.get(id) : Object.hasOwn(s, id) ? s[id] : undefined; };
          while (Date.now() < deadline2 && !readVs(g1, g2.playerId)) {
            await new Promise((r) => setTimeout(r, 15));
          }
          assert.equal(readVs(g1, g2.playerId)?.joined, true, 'Guest 1 must receive Guest 2 initial voice_state without Cloud join-time drop');
        } finally {
          host.disconnect?.();
          g1.disconnect?.();
          g2.disconnect?.();
        }
      });

      // 2. VoiceAndStereoManager.syncRoomMembers re-broadcasts voice_state when new peer IDs appear
      {
        const sent = [];
        const mgr = new VoiceAndStereoManager({
          soundManager: { getCarStereoInfo: () => ({ hasTrack: false }) },
          multiplayer: { playerId: 'p1', on: () => () => {}, sendVoiceState: (p) => sent.push(p), sendRtcSignal() {} },
        });
        mgr.joined = true;
        mgr.syncRoomMembers({ localId: 'p1', players: [{ id: 'p1' }, { id: 'p2' }], roomSettings: { voiceMode: 'party' } });
        assert.equal(sent.length, 1);
        mgr.syncRoomMembers({ localId: 'p1', players: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }], roomSettings: { voiceMode: 'party' } });
        assert.equal(sent.length, 2, 'syncRoomMembers must re-broadcast voice_state when new peer appears');
        mgr.destroy();
      }

      // 3. Defense-in-depth caps: pendingIceCandidates <= 128, Object.hasOwn in lookupRemotePlayer, ice_batch loop <= 256
      {
        const savedPc = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');
        class MinPC {
          constructor() { this.signalingState = 'stable'; this.remoteDescription = null; }
          addTransceiver() { return { mid: '0', sender: { replaceTrack() {} } }; }
          createOffer() { return Promise.resolve({ type: 'offer', sdp: 'v=0\r\n' }); }
          setLocalDescription() { return Promise.resolve(); }
          close() {}
        }
        try {
          Object.defineProperty(globalThis, 'RTCPeerConnection', { value: MinPC, configurable: true, writable: true });
          const mgr = new VoiceAndStereoManager({
            soundManager: { getCarStereoInfo: () => ({ hasTrack: false }) },
            multiplayer: { playerId: 'p_a', on: () => () => {}, sendRtcSignal() {}, sendVoiceState() {} },
          });
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'toString' }],
            roomSettings: { voiceMode: 'party' },
          });
          for (let b = 0; b < 5; b++) {
            await mgr.handleRtcSignal({
              fromId: 'toString',
              targetId: 'p_a',
              signalType: 'ice_batch',
              candidates: Array.from({ length: 100 }, (_, i) => ({ candidate: `c${b}_${i}`, sdpMid: '0', sdpMLineIndex: 0 })),
            });
          }
          assert.equal(mgr.peers.get('toString').pendingIceCandidates.length, 128, 'pendingIceCandidates must be capped at 128');

          // Ensure lookupRemotePlayer does not resolve Object.prototype.toString
          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: {},
            roomSettings: { voiceMode: 'party' },
          });
          mgr.destroy();
        } finally {
          if (savedPc) Object.defineProperty(globalThis, 'RTCPeerConnection', savedPc);
          else delete globalThis.RTCPeerConnection;
        }
      }

      // 4. server.mjs & multiplayer.js ice_batch 10,000-invalid-entry cap (fast & safe)
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        try {
          host.send({ type: 'create_room', profile: { name: 'H' } });
          const created = await host.waitFor((m) => m.type === 'room_joined');
          guest.send({ type: 'join_room', code: created.code, profile: { name: 'G' } });
          const joined = await guest.waitFor((m) => m.type === 'room_joined');
          const hugeInvalid = Array(10000).fill('invalid_ice_entry');
          hugeInvalid[500] = { candidate: 'candidate:1 1 udp 1 127.0.0.1 9 typ host', sdpMid: '0', sdpMLineIndex: 0 };
          const t0 = Date.now();
          guest.send({ type: 'rtc_signal', targetId: created.playerId, signalType: 'ice_batch', candidates: hugeInvalid });
          guest.send({ type: 'ping' });
          await new Promise((r) => setTimeout(r, 60));
          const dt = Date.now() - t0;
          assert.ok(dt < 400, 'Capped ice_batch loop must stay fast');
          const relayed = host.drainMessages().filter((m) => m.type === 'rtc_signal');
          assert.equal(relayed.length, 0, 'Invalid candidates beyond index 256 must not be scanned/relayed');
        } finally {
          host.close();
          guest.close();
        }
      });
    },
  },
];

async function withRealMainAppHarness(fn) {
  const keys = ['window', 'document', 'localStorage', 'navigator', 'requestAnimationFrame', 'RTCPeerConnection'];
  const saved = new Map(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const domCache = new Map();
  const winListeners = new Map();
  const docListeners = new Map();

  function makeEl(id = '', tag = 'div') {
    const classes = new Set(['hidden']);
    const evMap = new Map();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
      dataset: {},
      attributes: {},
      children: [],
      textContent: '',
      innerHTML: '',
      value: '',
      checked: false,
      disabled: false,
      clientWidth: 1280,
      clientHeight: 720,
      width: 1280,
      height: 720,
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        toggle(c, force) {
          if (force === undefined) { if (classes.has(c)) { classes.delete(c); return false; } classes.add(c); return true; }
          if (force) classes.add(c); else classes.delete(c);
          return Boolean(force);
        },
        contains(c) { return classes.has(c); },
      },
      setAttribute(k, v) { el.attributes[k] = String(v); },
      getAttribute(k) { return el.attributes[k] ?? null; },
      addEventListener(ev, handler) {
        if (!evMap.has(ev)) evMap.set(ev, []);
        evMap.get(ev).push(handler);
      },
      removeEventListener(ev, handler) {
        const arr = evMap.get(ev);
        if (arr) evMap.set(ev, arr.filter((h) => h !== handler));
      },
      dispatchEvent(e) {
        for (const h of evMap.get(e.type) || []) h(e);
      },
      setPointerCapture() {},
      releasePointerCapture() {},
      appendChild(child) { el.children.push(child); return child; },
      removeChild(child) { el.children = el.children.filter((c) => c !== child); },
      remove() {},
      contains() { return false; },
      closest() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getContext(kind) {
        if (kind === '2d') {
          return new Proxy({}, { get: (t, p) => (p in t ? t[p] : () => {}) });
        }
        return null;
      },
    };
    return el;
  }

  const doc = {
    body: makeEl('body', 'body'),
    hidden: false,
    visibilityState: 'visible',
    readyState: 'complete',
    getElementById(id) {
      if (!domCache.has(id)) domCache.set(id, makeEl(id));
      return domCache.get(id);
    },
    createElement(tag) { return makeEl('', tag); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener(ev, handler) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(handler);
    },
    removeEventListener() {},
  };

  const win = {
    location: { pathname: '/', search: '', origin: 'http://127.0.0.1' },
    history: { replaceState() {} },
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    addEventListener(ev, handler) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(handler);
    },
    removeEventListener() {},
    dispatchEvent(e) {
      for (const h of winListeners.get(e.type) || []) h(e);
    },
  };

  const store = new Map();
  const ls = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  class HarnessPC {
    constructor() { this.signalingState = 'stable'; this.connectionState = 'new'; }
    addTransceiver() { return { mid: '0', sender: { replaceTrack() {} } }; }
    createOffer() { return Promise.resolve({ type: 'offer', sdp: 'v=0\r\n' }); }
    setLocalDescription() { return Promise.resolve(); }
    close() { this.signalingState = 'closed'; }
  }

  try {
    Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node' }, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'requestAnimationFrame', { value: () => 1, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'RTCPeerConnection', { value: HarnessPC, configurable: true, writable: true });

    await import('../../public/js/main.js?harness=' + Date.now() + '_' + Math.random().toString(36).slice(2));
    for (const h of winListeners.get('DOMContentLoaded') || []) h();
    const app = win.__SMASHY_KART__;
    assert.ok(app, 'Expected SmashyKartApp instance on window.__SMASHY_KART__');
    await app.init();
    try {
      return await fn({ app, doc, win });
    } finally {
      app.voice?.destroy?.();
      app.net?.disconnect?.();
    }
  } finally {
    for (const [k, d] of saved.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
}
