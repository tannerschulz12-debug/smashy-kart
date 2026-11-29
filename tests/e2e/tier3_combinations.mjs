// Tier 3: Cross-Feature Combinations (10 Pairwise / Multi-Feature Tests)
import assert from 'node:assert/strict';
import {
  assertContract,
  requireExport,
  loadModules,
  readPublicText,
  createSimHarness,
  stepSim,
  findCityBuildings,
  makeTargetPlayer,
  withLanServer,
  withMqttBroker,
  waitUntil,
} from './helpers.mjs';

export const TIER3_TESTS = [
  {
    id: 'T3-01',
    tier: 3,
    feature: 'F3+F4+F6',
    name: 'Civilian-Only AI + Human Cop Tank Rapid-Tap + Destructible Buildings',
    async run() {
      const mods = await loadModules();
      requireExport(mods.models, 'getCopWeaponMuzzleLocalOffset', 'models.js');
      const { world, abilities, sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: true,
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 2.5,
        instantCopMissileReload: true,
        trafficDensity: 1.0,
      });
      assertContract(typeof world.damageBuilding === 'function', 'World missing damageBuilding()');

      const [entry] = findCityBuildings(world, 1, [0, 2], [0, 2]);
      assert.ok(entry);
      const b = entry.building;
      const bx = (b.minX + b.maxX) * 0.5;
      const bz = (b.minZ + b.maxZ) * 0.5;

      // Place tank 22m south of building facing north (+Z, angle = 0)
      const lp = sim.localPlayer;
      lp.x = bx;
      lp.z = b.minZ - 22;
      lp.y = 0;
      lp.angle = 0;
      lp.turretAngle = 0;

      const evs = stepSim(sim, 1, { useItemCount: 10 }, 1 / 60);
      const fired = evs.filter((e) => e.type === 'item_used' && e.abilityId === 'cop_missile');
      assert.equal(fired.length, 10, 'All 10 rapid-tap tank missiles must fire');

      // Step 0.8s so missiles impact the building
      stepSim(sim, 48, { gas: true }, 1 / 60, 1 / 60);

      assert.equal(sim.cops.length, 0, 'Zero AI cops under civilianOnlyAi');
      assert.ok(sim.traffic.every((c) => !c.isOutlaw), 'Zero outlaw AI racers under civilianOnlyAi');
      assert.equal(world.getBuildingState(b).destroyed, true, '10 tank missiles at 2.5x destruction must demolish building');
      assert.equal(world.resolveBuildingCollision({ x: bx, y: 0, z: bz, vx: 0, vz: 0, radius: lp.radius }).hit, false, 'Tank must drive cleanly through rubble');
    },
  },
  {
    id: 'T3-02',
    tier: 3,
    feature: 'F2+F7',
    name: 'Per-Vehicle Cop Tuning + Host lockStats + LAN WS Sync -> Guest Simulation',
    async run() {
      const mods = await loadModules();
      const sanitizePayload = requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const defVt = requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js')();

      const hostPatch = {
        lobbyRules: { lockStats: true },
        vehicleTuning: {
          ...defVt,
          cops: {
            team: defVt.cops.team,
            perVehicle: {
              cop_heli: { speedMult: 1.4, hpMult: 1.5, missileReloadSec: 0.6, missileSpeedMult: 1.3, missileHomingMult: 1.2 },
            },
          },
        },
      };

      let syncedSettings = null;
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();

        host.send({ type: 'create_room', profile: { name: 'Host' }, settings: hostPatch });
        const joined = await host.waitFor((m) => m.type === 'room_joined');

        guest.send({
          type: 'join_room',
          code: joined.code,
          profile: { name: 'GuestHeli', playerRole: 'cop', copVehicleId: 'cop_heli' },
        });
        const gJoin = await guest.waitFor((m) => m.type === 'room_joined');
        syncedSettings = gJoin.room.settings;
      });

      const { world, abilities, sim } = await createSimHarness({
        ...sanitizePayload(mods.config.createDefaultSettings(), syncedSettings),
        isParty: true,
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        instantCopMissileReload: false,
      });

      const heliSpec = mods.config.COP_VEHICLES.find((c) => c.id === 'cop_heli');
      assert.equal(sim.localPlayer.maxHp, Math.round(heliSpec.maxHp * 1.5));
      assert.ok(Math.abs(sim.localPlayer.baseSpeed - heliSpec.speed * 1.4) < 0.25);

      const res = abilities.fireCopMissile(sim.localPlayer, { world });
      assert.equal(res.fired, true);
      assert.ok(Math.abs(sim.localPlayer.copMissileCooldown - 0.6) < 0.02);
      assert.ok(res.projectile.speed > mods.abilities.COP_MISSILE_SPEED * 1.2);
    },
  },
  {
    id: 'T3-03',
    tier: 3,
    feature: 'F2+F4+F5',
    name: 'Mega Giant + Racer scaleMult Override + Launcher/Hitbox Clearance',
    async run() {
      const mods = await loadModules();
      const def = mods.config.createDefaultSettings();
      const monsterSpec = mods.config.VEHICLES.find((v) => v.id === 'monster');
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');

      const { world, abilities, sim } = await createSimHarness({
        ...def,
        playerRole: 'runner',
        vehicleId: 'monster',
        civilianOnlyAi: true,
        trafficDensity: 0,
        vehicleTuning: {
          ...def.vehicleTuning,
          racers: {
            team: def.vehicleTuning.racers.team,
            perVehicle: { monster: { scaleMult: 1.4 } },
          },
        },
        abilityTuning: {
          ...def.abilityTuning,
          mega_giant: { ...def.abilityTuning.mega_giant, scaleMult: 1.3 },
        },
      });

      const lp = sim.localPlayer;
      lp.x = 0;
      lp.z = 0;
      const baseRadius = lp.radius;
      assert.ok(Math.abs(baseRadius - monsterSpec.radius * 1.4) < 0.1, `Expected monster radius scaled by 1.4 (${baseRadius} vs ${monsterSpec.radius * 1.4})`);

      lp.items.heldItem = 'mega_giant';
      lp.items.charges = 1;
      abilities.useHeldItem(lp, { world });
      stepSim(sim, 30, { gas: true }, 1 / 60);

      // Should grow by mega_giant (~2.3 * 1.3) relative to baseScale, NOT double-multiplying baseScale^2
      assert.ok(lp.scale > 2.5 && lp.scale < 5.0, `Expected composed Mega Giant scale in (2.5, 5.0), got ${lp.scale}`);

      lp.items.heldItem = 'homing_rocket';
      lp.items.charges = 1;
      const hpBefore = lp.hp;
      const rocketRes = abilities.useHeldItem(lp, { world });
      assert.equal(rocketRes.used, true);

      const evs = stepSim(sim, 8, { gas: true }, 1 / 60);
      assert.equal(evs.filter((e) => e.type === 'explosion').length, 0, 'Twin RPG must clear enlarged Mega Giant hitbox');
      assert.equal(lp.hp, hpBefore);
    },
  },
  {
    id: 'T3-04',
    tier: 3,
    feature: 'F5+F6',
    name: 'Tactical Nuke & Bob-omb Tuned Radii Damage Destructible Buildings',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const def = mods.config.createDefaultSettings();
      const tunedAb = {
        ...def.abilityTuning,
        bomb_toss: { speedMult: 1.0, radiusMult: 1.6, powerMult: 1.8, fuseMult: 0.5 },
        tactical_nuke: { speedMult: 1.5, radiusMult: 1.4, powerMult: 1.6, countdownMult: 0.25 },
      };

      const { world, abilities, sim } = await createSimHarness({
        ...def,
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 1.5,
        abilityTuning: tunedAb,
      });
      assertContract(typeof world.damageBuildingsInRadius === 'function', 'World missing damageBuildingsInRadius()');

      const entries = findCityBuildings(world, 3, [-1, 1], [-1, 1]);
      assert.ok(entries.length >= 2);
      const b0 = entries[0].building;
      const b1 = entries[1].building;
      const bx = (b0.minX + b0.maxX) * 0.5;
      const bz = (b0.minZ + b0.maxZ) * 0.5;

      // Throw a tuned Bob-omb toward b1 from its east side (outside b0 blast reach)
      const b1z = (b1.minZ + b1.maxZ) * 0.5;
      sim.localPlayer.x = b1.maxX + 18;
      sim.localPlayer.y = 0;
      sim.localPlayer.z = b1z;
      sim.localPlayer.vx = 0;
      sim.localPlayer.vz = 0;
      sim.localPlayer.angle = -Math.PI / 2;
      sim.localPlayer.items.heldItem = 'bomb_toss';
      sim.localPlayer.items.charges = 1;
      abilities.useHeldItem(sim.localPlayer, { world, remotePlayers: [] });
      const vBeforeBomb = world.buildingVersion || 0;
      for (let i = 0; i < 42; i++) {
        abilities.updateProjectiles(1 / 60, { world, localPlayer: sim.localPlayer, remotePlayers: [] });
      }
      assert.ok((world.buildingVersion || 0) > vBeforeBomb, 'Bob-omb detonation must damage destructible buildings');
      assert.ok(world.getBuildingState(b1).damageFrac > 0, 'Bob-omb detonation must damage target building');

      // Drop a tuned tactical nuke centered near b0
      const target = makeTargetPlayer('nuke_tgt', bx, 0, bz);
      sim.localPlayer.items.heldItem = 'tactical_nuke';
      sim.localPlayer.items.charges = 1;
      abilities.useHeldItem(sim.localPlayer, { world, remotePlayers: [target] });

      const vBefore = world.buildingVersion || 0;
      for (let i = 0; i < 120; i++) {
        abilities.updateProjectiles(1 / 60, { world, localPlayer: sim.localPlayer, remotePlayers: [target] });
      }
      assert.ok((world.buildingVersion || 0) > vBefore, 'Tactical Nuke detonation must damage destructible buildings');
      assert.ok(world.getBuildingState(b0).damageFrac > 0);
    },
  },
  {
    id: 'T3-05',
    tier: 3,
    feature: 'F1+F2+F3+F5+F6+F7',
    name: 'Settings JSON Roundtrip -> LAN Host Broadcast -> Guest Apply',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const def = mods.config.createDefaultSettings();
      def.civilianOnlyAi = true;
      def.destructibleBuildingsEnabled = true;
      def.buildingDestructionLevel = 2.4;
      def.vehicleTuning.racers.team.hpMult = 1.6;
      def.abilityTuning.super_horn.radiusMult = 1.7;

      // Simulate localStorage persistence roundtrip
      const persisted = JSON.parse(JSON.stringify(def));

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        host.send({ type: 'create_room', profile: { name: 'Host' }, settings: persisted });
        const joined = await host.waitFor((m) => m.type === 'room_joined');

        guest.send({ type: 'join_room', code: joined.code, profile: { name: 'Guest' } });
        const gJoin = await guest.waitFor((m) => m.type === 'room_joined');

        const rs = gJoin.room.settings;
        assert.equal(rs.civilianOnlyAi, true);
        assert.equal(rs.destructibleBuildingsEnabled, true);
        assert.equal(rs.buildingDestructionLevel, 2.4);
        assert.equal(rs.vehicleTuning.racers.team.hpMult, 1.6);
        assert.equal(rs.abilityTuning.super_horn.radiusMult, 1.7);
      });
    },
  },
  {
    id: 'T3-06',
    tier: 3,
    feature: 'F2+F4+F5+F7',
    name: 'Heli cop_missile Per-Vehicle Homing/Speed + abilityTuning + MQTT Sync',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const def = mods.config.createDefaultSettings();

      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        let guestUpd = null;
        guest.on('room_settings_updated', (m) => { guestUpd = m; });

        await host.createRoom({ name: 'Host' });
        await guest.joinRoom(host.roomCode, { name: 'GuestHeli', playerRole: 'cop', copVehicleId: 'cop_heli' });

        host.updateRoomSettings({
          vehicleTuning: {
            ...def.vehicleTuning,
            cops: {
              ...def.vehicleTuning.cops,
              perVehicle: { cop_heli: { missileHomingMult: 1.6, missileSpeedMult: 1.25 } },
            },
          },
          abilityTuning: {
            ...def.abilityTuning,
            cop_missile: { ...def.abilityTuning.cop_missile, powerMult: 1.5, radiusMult: 1.3 },
          },
        });

        await waitUntil(() => guestUpd !== null, 4000, 20, 'MQTT guest settings');
        const guestSim = await createSimHarness({
          ...guestUpd.settings,
          playerRole: 'cop',
          copVehicleId: 'cop_heli',
          instantCopMissileReload: true,
        });
        const lp = guestSim.sim.localPlayer;
        lp.x = 0;
        lp.y = 11.5;
        lp.z = 0;
        lp.angle = 0;

        const target = makeTargetPlayer('tgt', 12, 0, 45, { hp: 200, maxHp: 200 });
        const res = guestSim.abilities.fireCopMissile(lp, { world: guestSim.world, remotePlayers: [target] });
        assert.equal(res.fired, true);
        assert.ok(Math.abs(res.projectile.x) > 1.2, 'Must spawn from side pod');
        assert.ok((res.projectile.maxTurnRate || res.projectile.turnRate) > 1.15 * 1.3, 'Must apply 1.6x homing turnRate');
        assert.ok(res.projectile.damage > 36 * 1.3, 'Must apply 1.5x powerMult damage');
      });
    },
  },
  {
    id: 'T3-07',
    tier: 3,
    feature: 'F2+F6',
    name: 'Destructible Buildings + Heavy Tank Ramming + Chunk Eviction + Renderer Invalidation',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      const def = mods.config.createDefaultSettings();

      const { world, sim } = await createSimHarness({
        ...def,
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 3.0,
        civilianOnlyAi: true,
        vehicleTuning: {
          ...def.vehicleTuning,
          cops: {
            team: { ...def.vehicleTuning.cops.team, massMult: 1.7, speedMult: 1.5 },
            perVehicle: {},
          },
        },
      });
      assertContract(typeof world.damageBuilding === 'function', 'World missing damageBuilding()');

      const [entry] = findCityBuildings(world, 1, [0, 1], [0, 1]);
      const b = entry.building;
      const bx = (b.minX + b.maxX) * 0.5;
      const bz = (b.minZ + b.maxZ) * 0.5;

      // Ram tank straight into building wall at high speed
      const lp = sim.localPlayer;
      lp.x = bx;
      lp.z = b.minZ - lp.radius - 1.5;
      lp.y = 0;
      lp.angle = 0;
      lp.vx = 0;
      lp.vz = 75;

      const v0 = world.buildingVersion || 0;
      stepSim(sim, 12, { gas: true }, 1 / 60);
      assert.ok((world.buildingVersion || 0) > v0, 'High-speed heavy tank ram must damage destructible building');
      assert.ok(world.getBuildingState(b).damageFrac > 0);

      // Evict chunks & return
      for (let gx = -38; gx <= 38; gx += 6) {
        for (let gz = -38; gz <= 38; gz += 6) {
          if (Math.abs(gx) <= 3 && Math.abs(gz) <= 3) continue;
          world.getVisibleChunks(gx * 60, gz * 60);
        }
      }
      world.getVisibleChunks(bx, bz);
      assert.ok(world.getBuildingState(b).damageFrac > 0, 'Ram damage must survive chunk eviction');

      const rendererJs = await readPublicText('public/js/renderer3d.js');
      assertContract(/resetEpoch/.test(rendererJs), 'Renderer3D must include resetEpoch in static cache key');
    },
  },
  {
    id: 'T3-08',
    tier: 3,
    feature: 'F2+F3',
    name: 'Human Cop vs AI Police Separation Under Mixed Lobby (aiCopsEnabled: true)',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      const def = mods.config.createDefaultSettings();

      const customVt = {
        racers: { team: { ...def.vehicleTuning.racers.team, hpMult: 1.5 }, perVehicle: {} },
        cops: { team: { ...def.vehicleTuning.cops.team, hpMult: 1.8, speedMult: 1.3 }, perVehicle: {} },
      };

      const roster = [
        { id: 'host_cop', name: 'HostTank', playerRole: 'cop', copVehicleId: 'cop_tank', spawnIndex: 0, isLocal: true },
        { id: 'guest_run', name: 'GuestSedan', playerRole: 'runner', vehicleId: 'sedan', spawnIndex: 1 },
      ];
      const hHost = await createSimHarness(
        {
          ...def,
          isParty: true,
          playerId: 'host_cop',
          playerRole: 'cop',
          copVehicleId: 'cop_tank',
          aiCopsEnabled: true,
          civilianOnlyAi: false,
          copIntensity: 1.0,
          vehicleTuning: customVt,
        },
        { rosterPlayers: roster }
      );
      const hBaseline = await createSimHarness({
        ...def,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        copIntensity: 1.0,
      });

      const tankSpec = mods.config.COP_VEHICLES.find((c) => c.id === 'cop_tank');
      assert.equal(hHost.sim.localPlayer.maxHp, Math.round(tankSpec.maxHp * 1.8));
      assert.ok(Math.abs(hHost.sim.localPlayer.baseSpeed - tankSpec.speed * 1.3) < 0.25);
      assert.ok(hHost.sim.cops.length >= 1 && hBaseline.sim.cops.length >= 1);
      assert.equal(hHost.sim.cops[0].maxHp, hBaseline.sim.cops[0].maxHp, 'AI cops in mixed lobby must retain baseline COP_SPECS HP');
    },
  },
  {
    id: 'T3-09',
    tier: 3,
    feature: 'F4+F5+F6',
    name: 'Cop Missile vs Star Power Target Near Destructible Building',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const def = mods.config.createDefaultSettings();

      const { world, abilities } = await createSimHarness({
        ...def,
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 2.0,
        abilityTuning: {
          ...def.abilityTuning,
          cop_missile: { ...def.abilityTuning.cop_missile, powerMult: 1.5, radiusMult: 1.5 },
          star_power: { ...def.abilityTuning.star_power, durationMult: 1.5 },
        },
      });
      assertContract(typeof world.damageBuilding === 'function', 'World missing damageBuilding()');

      const [entry] = findCityBuildings(world, 1);
      const b = entry.building;
      const runner = makeTargetPlayer('star_runner', b.minX - 2, 0, (b.minZ + b.maxZ) * 0.5, {
        hp: 100,
        maxHp: 100,
        starActive: true,
      });
      const cop = makeTargetPlayer('cop_shooter', b.minX - 20, 0, (b.minZ + b.maxZ) * 0.5, {
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        angle: Math.PI / 2,
      });
      cop.turretAngle = Math.PI / 2;
      const res = abilities.fireCopMissile(cop, { world, localPlayer: runner });
      assert.equal(res.fired, true);

      const vBefore = world.buildingVersion || 0;
      for (let i = 0; i < 20; i++) {
        abilities.updateProjectiles(1 / 60, { world, localPlayer: runner });
      }
      assert.equal(runner.hp, 100, 'Star Power must still protect runner from missile damage');
      assert.ok((world.buildingVersion || 0) > vBefore, 'Missile blast near building must still damage destructible building');
      assert.ok(world.getBuildingState(b).damageFrac > 0, 'Missile blast near building must damage building b');
    },
  },
  {
    id: 'T3-10',
    tier: 3,
    feature: 'F2+F3+F7',
    name: 'allowPlayerCops: false + Guest Cop Tuning + Civilian-Only AI',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();

        host.send({
          type: 'create_room',
          profile: { name: 'Host' },
          settings: {
            civilianOnlyAi: true,
            lobbyRules: { allowPlayerCops: false },
          },
        });
        const joined = await host.waitFor((m) => m.type === 'room_joined');

        guest.send({
          type: 'join_room',
          code: joined.code,
          profile: { name: 'WannabeCop', playerRole: 'cop', copVehicleId: 'cop_tank' },
        });
        const gJoin = await guest.waitFor((m) => m.type === 'room_joined');
        const me = gJoin.room.players.find((p) => p.id === gJoin.playerId);
        assert.equal(me.playerRole, 'runner', 'Server must force guest role to runner when allowPlayerCops=false');
        assert.equal(gJoin.room.settings.civilianOnlyAi, true);

        const { sim } = await createSimHarness({
          ...gJoin.room.settings,
          playerRole: me.playerRole,
          vehicleId: 'sedan',
        });
        assert.equal(sim.localPlayer.playerRole, 'runner');
        assert.equal(sim.cops.length, 0);
      });
    },
  },
];
