// Tier 4: Real-World End-to-End Application Scenarios (6 Scenarios)
import assert from 'node:assert/strict';
import {
  assertContract,
  requireExport,
  loadModules,
  readPublicText,
  extractHtmlIds,
  extractElementBlock,
  extractMediaBlocks,
  createSimHarness,
  stepSim,
  findCityBuildings,
  makeTargetPlayer,
  makeSyntheticCop,
  withLanServer,
  withMqttBroker,
  waitUntil,
} from './helpers.mjs';

export const TIER4_TESTS = [
  {
    id: 'T4-01',
    tier: 4,
    feature: 'F1+F2+F3+F4+F6',
    name: 'Solo Cop Chase (Custom Tank & Heli, Destructible City, Round Reset)',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      requireExport(mods.models, 'getCopWeaponMuzzleLocalOffset', 'models.js');
      const def = mods.config.createDefaultSettings();

      const customSettings = {
        ...def,
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: false,
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 1.5,
        instantCopMissileReload: false,
        vehicleTuning: {
          ...def.vehicleTuning,
          cops: {
            team: { ...def.vehicleTuning.cops.team, speedMult: 1.25, hpMult: 1.5 },
            perVehicle: {
              cop_tank: { missileReloadSec: 0.5, missileSpeedMult: 1.3 },
              cop_heli: { missileReloadSec: 0.5, missileSpeedMult: 1.3 },
            },
          },
        },
      };

      const { world, abilities, sim } = await createSimHarness(customSettings);
      assertContract(typeof world.damageBuilding === 'function', 'World missing damageBuilding()');
      assertContract(Number.isInteger(world.resetEpoch), 'World missing resetEpoch');

      // 1. Tank spawns with tuned HP/speed and outlaw traffic active
      const tankSpec = mods.config.COP_VEHICLES.find((c) => c.id === 'cop_tank');
      assert.equal(sim.localPlayer.maxHp, Math.round(tankSpec.maxHp * 1.5));
      assert.ok(sim.traffic.some((c) => c.isOutlaw), 'Solo cop with civilianOnlyAi: false must spawn outlaw racers');

      // 2. Rotate turret and fire tank missile
      sim.localPlayer.x = 0;
      sim.localPlayer.z = 0;
      sim.localPlayer.turretAngle = Math.PI / 4;
      const rTank = abilities.fireCopMissile(sim.localPlayer, { world, traffic: sim.traffic });
      assert.equal(rTank.fired, true);
      assert.ok(Math.abs(sim.localPlayer.copMissileCooldown - 0.5) < 0.02);

      // 3. Switch to Heli and verify alternating side-pod launches
      const heliHarness = await createSimHarness({ ...customSettings, copVehicleId: 'cop_heli', instantCopMissileReload: true });
      heliHarness.sim.localPlayer.x = 0;
      heliHarness.sim.localPlayer.y = 11.5;
      heliHarness.sim.localPlayer.z = 0;
      heliHarness.sim.localPlayer.angle = 0;
      const h1 = heliHarness.abilities.fireCopMissile(heliHarness.sim.localPlayer, { world: heliHarness.world });
      const h2 = heliHarness.abilities.fireCopMissile(heliHarness.sim.localPlayer, { world: heliHarness.world });
      assert.equal(Math.sign(h1.projectile.x), -Math.sign(h2.projectile.x));

      // 4. Demolish building into rubble, verify passable, then reset round
      const [entry] = findCityBuildings(world, 1);
      const b = entry.building;
      const bx = (b.minX + b.maxX) * 0.5;
      const bz = (b.minZ + b.maxZ) * 0.5;
      world.damageBuilding(b, 99999);
      assert.equal(world.resolveBuildingCollision({ x: bx, y: 0, z: bz, vx: 0, vz: 0, radius: 2.0 }).hit, false);

      const epochBefore = world.resetEpoch;
      world.reset(777123, 'city', customSettings);
      sim.resetRun(777123, customSettings);
      assert.equal(world.resetEpoch, epochBefore + 1);
      assert.equal(world.getBuildingState(b).destroyed, false);
      assert.equal(world.resolveBuildingCollision({ x: bx, y: 0, z: bz, vx: 0, vz: 0, radius: 2.0 }).hit, true);
    },
  },
  {
    id: 'T4-02',
    tier: 4,
    feature: 'F2+F3+F4+F5+F6+F7',
    name: 'Friend Racer vs Host Cop Lobby (LAN WS + Offline Cloud MQTT)',
    async run() {
      const mods = await loadModules();
      const sanitizePayload = requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const def = mods.config.createDefaultSettings();

      const roomPatch = {
        civilianOnlyAi: true,
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 1.5,
        instantCopMissileReload: true,
        vehicleTuning: {
          racers: { team: { ...def.vehicleTuning.racers.team, hpMult: 1.4 }, perVehicle: {} },
          cops: { team: def.vehicleTuning.cops.team, perVehicle: { cop_heli: { missileReloadSec: 0.4, missileSpeedMult: 1.25 } } },
        },
        abilityTuning: {
          ...def.abilityTuning,
          super_horn: { radiusMult: 1.5, powerMult: 1.3, durationMult: 1.2 },
        },
      };

      // Part A: LAN WS end-to-end
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();

        host.send({
          type: 'create_room',
          profile: { name: 'HostCop', playerRole: 'cop', copVehicleId: 'cop_heli' },
          settings: roomPatch,
        });
        const hJoin = await host.waitFor((m) => m.type === 'room_joined');

        guest.send({
          type: 'join_room',
          code: hJoin.code,
          profile: { name: 'FriendKart', playerRole: 'runner', vehicleId: 'kart' },
        });
        const gJoin = await guest.waitFor((m) => m.type === 'room_joined');

        host.send({ type: 'start_match', seed: 424242 });
        const mcHost = await host.waitFor((m) => m.type === 'match_countdown');
        const mcGuest = await guest.waitFor((m) => m.type === 'match_countdown');

        assert.equal(mcGuest.settings.civilianOnlyAi, true);
        assert.equal(mcGuest.settings.destructibleBuildingsEnabled, true);
        assert.equal(mcGuest.settings.vehicleTuning.racers.team.hpMult, 1.4);

        const hostHarness = await createSimHarness(
          {
            ...sanitizePayload(def, mcHost.settings),
            isParty: true,
            playerId: hJoin.playerId,
            playerRole: 'cop',
            copVehicleId: 'cop_heli',
          },
          { seed: mcHost.seed, rosterPlayers: mcHost.players }
        );
        const guestHarness = await createSimHarness(
          {
            ...sanitizePayload(def, mcGuest.settings),
            isParty: true,
            playerId: gJoin.playerId,
            playerRole: 'runner',
            vehicleId: 'kart',
          },
          { seed: mcGuest.seed, rosterPlayers: mcGuest.players }
        );

        assert.equal(hostHarness.sim.cops.length, 0);
        assert.equal(guestHarness.sim.cops.length, 0);
        assert.equal(guestHarness.sim.localPlayer.maxHp, Math.round(85 * 1.4));

        // Host fires rapid missile and relays ability_event -> Guest spawns projectile
        const fireRes = hostHarness.abilities.fireCopMissile(hostHarness.sim.localPlayer, { world: hostHarness.world });
        assert.equal(fireRes.fired, true);
        host.send({ type: 'ability_event', event: fireRes.netEvent });
        const gAbility = await guest.waitFor((m) => m.type === 'ability_event');
        guestHarness.abilities.spawnNetworkAbilityEvent(gAbility.event, {
          world: guestHarness.world,
          localPlayer: guestHarness.sim.localPlayer,
          remotePlayers: guestHarness.sim.remotePlayers,
        });
        assert.ok(guestHarness.abilities.getProjectiles().some((p) => p.type === 'cop_missile'));

        // Guest eliminated -> match_results crowns Host Cop
        guest.send({ type: 'player_eliminated', reason: 'wrecked', killerName: 'HostCop', killerId: hJoin.playerId, survivalTime: 12.5 });
        const results = await host.waitFor((m) => m.type === 'match_results');
        assert.equal(results.winnerTeam, 'cop');
        assert.equal(results.winnerId, hJoin.playerId);
      });

      // Part B: Offline Cloud MQTT end-to-end
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        let mcGuest = null;
        let abGuest = null;
        let resultsHost = null;

        guest.on('match_countdown', (m) => { mcGuest = m; });
        guest.on('ability_event', (m) => { abGuest = m; });
        host.on('match_results', (m) => { resultsHost = m; });

        await host.createRoom({ name: 'CloudCop', playerRole: 'cop', copVehicleId: 'cop_heli' }, roomPatch);
        await guest.joinRoom(host.roomCode, { name: 'CloudKart', playerRole: 'runner', vehicleId: 'kart' });

        host.startMatch(313131);
        await waitUntil(() => mcGuest !== null, 4000, 20, 'MQTT match_countdown');
        assert.equal(mcGuest.settings.civilianOnlyAi, true);
        assert.equal(mcGuest.settings.vehicleTuning.racers.team.hpMult, 1.4);

        host.sendAbilityEvent({ abilityId: 'cop_missile', sourceUnit: 'heli', x: 0, y: 11, z: 0, vx: 0, vy: -10, vz: 90, speed: 120, angle: 0 });
        await waitUntil(() => abGuest !== null, 4000, 20, 'MQTT ability_event');
        assert.equal(abGuest.abilityId, 'cop_missile');

        guest.sendPlayerEliminated('wrecked', 'CloudCop', 9.0, 0, 0, host.playerId);
        await waitUntil(() => resultsHost !== null, 4000, 20, 'MQTT match_results');
        assert.equal(resultsHost.winnerTeam, 'cop');
        assert.equal(resultsHost.winnerId, host.playerId);
      });
    },
  },
  {
    id: 'T4-03',
    tier: 4,
    feature: 'F4+F5+F6',
    name: 'Chaotic Destructible Downtown Battle & Chunk-Eviction Persistence',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const def = mods.config.createDefaultSettings();

      const { world, abilities, sim } = await createSimHarness({
        ...def,
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 2.0,
        abilityTuning: {
          ...def.abilityTuning,
          homing_rocket: { ...def.abilityTuning.homing_rocket, radiusMult: 1.5, powerMult: 1.5 },
          bomb_toss: { ...def.abilityTuning.bomb_toss, radiusMult: 1.5, powerMult: 1.6, fuseMult: 0.4 },
          tactical_nuke: { ...def.abilityTuning.tactical_nuke, radiusMult: 1.4, powerMult: 1.5, countdownMult: 0.25 },
        },
      });
      assertContract(typeof world.damageBuildingsInRadius === 'function', 'World missing damageBuildingsInRadius()');

      const entries = findCityBuildings(world, 3, [0, 1], [0, 1]);
      assert.ok(entries.length >= 2);
      const b0 = entries[0].building;
      const bx = (b0.minX + b0.maxX) * 0.5;
      const bz = (b0.minZ + b0.maxZ) * 0.5;

      // Drop nuke & bob-omb into downtown block
      const target = makeTargetPlayer('dt_tgt', bx, 0, bz);
      sim.localPlayer.items.heldItem = 'tactical_nuke';
      sim.localPlayer.items.charges = 1;
      abilities.useHeldItem(sim.localPlayer, { world, remotePlayers: [target] });

      for (let i = 0; i < 120; i++) {
        abilities.updateProjectiles(1 / 60, { world, localPlayer: sim.localPlayer, remotePlayers: [target] });
      }
      assert.equal(world.getBuildingState(b0).destroyed, true, 'Nuke at 2.0x destruction must collapse downtown target building');

      // Drive >300 chunks away to trigger LRU eviction (>260 chunks)
      for (let gx = -38; gx <= 38; gx += 6) {
        for (let gz = -38; gz <= 38; gz += 6) {
          if (Math.abs(gx) <= 3 && Math.abs(gz) <= 3) continue;
          world.update(1 / 60, gx * 60, gz * 60);
        }
      }
      // Return to downtown in same round
      world.update(1 / 60, bx, bz);
      assert.equal(world.getBuildingState(b0).destroyed, true);
      assert.equal(world.resolveBuildingCollision({ x: bx, y: 0, z: bz, vx: 0, vz: 0, radius: 2.0 }).hit, false);

      // Next round resets everything
      const epoch0 = world.resetEpoch;
      world.reset(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 2.0 });
      assert.equal(world.resetEpoch, epoch0 + 1);
      assert.equal(world.getBuildingState(b0).destroyed, false);
      assert.equal(world.getBuildingState(b0).damageFrac, 0);
      assert.equal(world.resolveBuildingCollision({ x: bx, y: 0, z: bz, vx: 0, vz: 0, radius: 2.0 }).hit, true);
    },
  },
  {
    id: 'T4-04',
    tier: 4,
    feature: 'F5+F7',
    name: 'Custom Ability Tournament Across All 9 Editable Abilities (LAN Sync + Sim)',
    async run() {
      const mods = await loadModules();
      const sanitizePayload = requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const defAb = requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js')();

      const customAb = {
        cop_missile: { speedMult: 1.4, homingMult: 1.5, radiusMult: 1.4, powerMult: 1.5, reloadSec: 1.0 },
        homing_rocket: { speedMult: 1.4, homingMult: 1.5, radiusMult: 1.5, powerMult: 1.4 },
        super_horn: { radiusMult: 1.5, powerMult: 1.5, durationMult: 1.4 },
        bomb_toss: { speedMult: 1.4, radiusMult: 1.5, powerMult: 1.5, fuseMult: 1.4 },
        tactical_nuke: { speedMult: 1.4, radiusMult: 1.4, powerMult: 1.5, countdownMult: 0.6 },
        lightning_zap: { radiusMult: 1.4, powerMult: 1.5, durationMult: 1.5 },
        sugar_rush: { speedMult: 1.4, powerMult: 1.4, durationMult: 1.5 },
        star_power: { speedMult: 1.35, powerMult: 1.4, durationMult: 1.5 },
        mega_giant: { speedMult: 1.3, scaleMult: 1.35, powerMult: 1.4, durationMult: 1.5 },
      };

      let syncedAb = null;
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { abilityTuning: customAb } });
        const joined = await host.waitFor((m) => m.type === 'room_joined');
        guest.send({ type: 'join_room', code: joined.code, profile: { name: 'Guest' } });
        const gJoin = await guest.waitFor((m) => m.type === 'room_joined');
        syncedAb = gJoin.room.settings.abilityTuning;
      });

      const hBase = await createSimHarness({ abilityTuning: defAb, civilianOnlyAi: true, trafficDensity: 0 });
      const hTuned = await createSimHarness({
        ...sanitizePayload(mods.config.createDefaultSettings(), { abilityTuning: syncedAb }),
        civilianOnlyAi: true,
        trafficDensity: 0,
      });

      // Verify measurable delta for every one of the 9 abilities
      // 1. cop_missile
      hBase.sim.localPlayer.playerRole = 'cop';
      hTuned.sim.localPlayer.playerRole = 'cop';
      const cmB = hBase.abilities.fireCopMissile(hBase.sim.localPlayer, { world: hBase.world });
      const cmT = hTuned.abilities.fireCopMissile(hTuned.sim.localPlayer, { world: hTuned.world });
      assert.ok(cmT.projectile.speed > cmB.projectile.speed);
      hBase.sim.localPlayer.playerRole = 'runner';
      hTuned.sim.localPlayer.playerRole = 'runner';

      // 2. homing_rocket
      hBase.sim.localPlayer.items.heldItem = 'homing_rocket';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'homing_rocket';
      hTuned.sim.localPlayer.items.charges = 1;
      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });
      assert.ok(
        hTuned.abilities.getProjectiles().find((p) => p.type === 'rpg_rocket').blastRadius >
        hBase.abilities.getProjectiles().find((p) => p.type === 'rpg_rocket').blastRadius
      );

      // 3. super_horn
      hBase.sim.localPlayer.items.heldItem = 'super_horn';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'super_horn';
      hTuned.sim.localPlayer.items.charges = 1;
      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });
      assert.ok(
        hTuned.abilities.getProjectiles().find((p) => p.type === 'shockwave').maxRadius >
        hBase.abilities.getProjectiles().find((p) => p.type === 'shockwave').maxRadius
      );

      // 4. bomb_toss
      hBase.sim.localPlayer.items.heldItem = 'bomb_toss';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'bomb_toss';
      hTuned.sim.localPlayer.items.charges = 1;
      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });
      assert.ok(
        hTuned.abilities.getProjectiles().find((p) => p.type === 'bobomb').fuseTimer >
        hBase.abilities.getProjectiles().find((p) => p.type === 'bobomb').fuseTimer
      );

      // 5. tactical_nuke
      const tgt = makeTargetPlayer('nt', 15, 0, 15);
      hBase.sim.localPlayer.items.heldItem = 'tactical_nuke';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'tactical_nuke';
      hTuned.sim.localPlayer.items.charges = 1;
      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world, remotePlayers: [tgt] });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world, remotePlayers: [tgt] });
      assert.ok(
        hTuned.abilities.getProjectiles().find((p) => p.type === 'tactical_nuke').countdown <
        hBase.abilities.getProjectiles().find((p) => p.type === 'tactical_nuke').countdown
      );

      // 6. lightning_zap
      const lcB = makeSyntheticCop('l1', hBase.sim.localPlayer.x + 10, hBase.sim.localPlayer.z);
      const lcT = makeSyntheticCop('l2', hTuned.sim.localPlayer.x + 10, hTuned.sim.localPlayer.z);
      hBase.sim.localPlayer.items.heldItem = 'lightning_zap';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'lightning_zap';
      hTuned.sim.localPlayer.items.charges = 1;
      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world, cops: [lcB] });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world, cops: [lcT] });
      assert.ok(lcT.shrunkTimer > lcB.shrunkTimer);

      // 7. sugar_rush, 8. star_power, 9. mega_giant
      for (const [abId, timerField] of [['sugar_rush', 'sugarTimer'], ['star_power', 'starTimer'], ['mega_giant', 'megaTimer']]) {
        hBase.sim.localPlayer.items.heldItem = abId;
        hBase.sim.localPlayer.items.charges = 1;
        hTuned.sim.localPlayer.items.heldItem = abId;
        hTuned.sim.localPlayer.items.charges = 1;
        hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
        hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });
        assert.ok(hTuned.sim.localPlayer[timerField] > hBase.sim.localPlayer[timerField], `${abId} duration must scale`);
      }
    },
  },
  {
    id: 'T4-05',
    tier: 4,
    feature: 'F1+F2+F3+F5+F6',
    name: 'Mobile & Desktop UI Editing Roundtrip (Home -> Garage/World/Lobby -> Match)',
    async run() {
      const mods = await loadModules();
      const html = await readPublicText('public/index.html');
      const css = await readPublicText('public/styles.css');

      // 1. Structural & responsive checks
      const { duplicates } = extractHtmlIds(html);
      assert.deepEqual(duplicates, []);
      const garage = extractElementBlock(html, 'garage-modal') || '';
      assertContract(/\bRacers\b/i.test(garage) && /\bCop Cars\b/i.test(garage) && /role\s*=\s*["']tab["']|data-[a-z-]*tab\s*=/i.test(garage), 'Missing 2-tab Racers / Cop Cars UI');
      const mediaBlocks = extractMediaBlocks(css);
      assert.ok(mediaBlocks.some((b) => /max-width\s*:\s*660px|max-width\s*:\s*740px|max-width\s*:\s*580px/.test(b.query)));

      // 2. Settings roundtrip -> World & Simulation
      const def = mods.config.createDefaultSettings();
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      def.civilianOnlyAi = true;
      def.destructibleBuildingsEnabled = true;
      def.buildingDestructionLevel = 1.8;
      def.vehicleTuning.racers.perVehicle.supercar = { speedMult: 1.25, hpMult: 1.5 };
      def.abilityTuning.star_power.durationMult = 1.4;

      const restored = JSON.parse(JSON.stringify(def));
      const { world, sim } = await createSimHarness({ ...restored, playerRole: 'runner', vehicleId: 'supercar' });
      assert.equal(sim.cops.length, 0);
      assert.equal(world.options.destructibleBuildingsEnabled, true);
      assert.equal(world.options.buildingDestructionLevel, 1.8);
      const scSpec = mods.config.VEHICLES.find((v) => v.id === 'supercar');
      assert.equal(sim.localPlayer.maxHp, Math.round(scSpec.maxHp * 1.5));
    },
  },
  {
    id: 'T4-06',
    tier: 4,
    feature: 'F2+F3+F5+F6+F7',
    name: 'Multi-Round Host Reconfiguration & Live Rules Mutation (LAN WS)',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();

        host.send({
          type: 'create_room',
          profile: { name: 'Host' },
          settings: { civilianOnlyAi: false, destructibleBuildingsEnabled: false },
        });
        const joined = await host.waitFor((m) => m.type === 'room_joined');
        guest.send({ type: 'join_room', code: joined.code, profile: { name: 'Guest' } });
        await guest.waitFor((m) => m.type === 'room_joined');

        // Round 1
        host.send({ type: 'start_match', seed: 111111 });
        const r1Guest = await guest.waitFor((m) => m.type === 'match_countdown');
        assert.equal(r1Guest.settings.civilianOnlyAi, false);
        assert.equal(r1Guest.settings.destructibleBuildingsEnabled, false);

        const simR1 = await createSimHarness({ ...r1Guest.settings, playerRole: 'runner' }, { seed: r1Guest.seed });
        assert.ok(simR1.sim.cops.length > 0, 'Round 1 should spawn AI cops');
        const [entry1] = findCityBuildings(simR1.world, 1);
        assert.equal(simR1.world.damageBuilding(entry1.building, 5000).damaged, false);

        // End Round 1 -> Return to lobby
        guest.send({ type: 'player_eliminated', reason: 'busted', survivalTime: 5.0 });
        await host.waitFor((m) => m.type === 'match_results');
        host.send({ type: 'return_to_lobby' });
        await guest.waitFor((m) => m.type === 'return_to_lobby');

        // Reconfigure for Round 2
        host.send({
          type: 'update_room_settings',
          settings: {
            civilianOnlyAi: true,
            destructibleBuildingsEnabled: true,
            buildingDestructionLevel: 2.5,
            vehicleTuning: { racers: { team: { hpMult: 1.7 }, perVehicle: {} }, cops: { team: {}, perVehicle: {} } },
          },
        });
        await guest.waitFor((m) => m.type === 'room_settings_updated');

        host.send({ type: 'start_match', seed: 222222 });
        const r2Guest = await guest.waitFor((m) => m.type === 'match_countdown');
        assert.equal(r2Guest.settings.civilianOnlyAi, true);
        assert.equal(r2Guest.settings.destructibleBuildingsEnabled, true);
        assert.equal(r2Guest.settings.buildingDestructionLevel, 2.5);

        const simR2 = await createSimHarness({ ...r2Guest.settings, playerRole: 'runner', vehicleId: 'sedan' }, { seed: r2Guest.seed });
        assert.equal(simR2.sim.cops.length, 0, 'Round 2 must have 0 AI cops');
        assert.equal(simR2.sim.localPlayer.maxHp, 170);
        const [entry2] = findCityBuildings(simR2.world, 1);
        assert.equal(simR2.world.damageBuilding(entry2.building, 5000).destroyed, true);
      });
    },
  },
];
