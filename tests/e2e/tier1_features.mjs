// Tier 1: Isolated Feature Coverage (45 Tests across F1–F7 / R1–R6)
import assert from 'node:assert/strict';
import {
  assertContract,
  requireExport,
  loadModules,
  readPublicText,
  extractHtmlIds,
  extractElementBlock,
  extractCssRuleBodies,
  createSimHarness,
  stepSim,
  findCityBuildings,
  makeTargetPlayer,
  makeSyntheticCop,
  withLanServer,
  withMqttBroker,
  waitUntil,
  sleep,
} from './helpers.mjs';

const REQUIRED_9_ABILITIES = [
  'cop_missile',
  'homing_rocket',
  'super_horn',
  'bomb_toss',
  'tactical_nuke',
  'lightning_zap',
  'sugar_rush',
  'star_power',
  'mega_giant',
];

export const TIER1_TESTS = [
  // ==================== F1: Unified Editing UI/UX & Two-Tab Vehicle Editor (R1) [6] ====================
  {
    id: 'T1-F1-01',
    tier: 1,
    feature: 'F1',
    name: 'Modal Structural & Cross-Nav Presence',
    async run() {
      const html = await readPublicText('public/index.html');
      const { duplicates } = extractHtmlIds(html);
      assert.deepEqual(duplicates, [], `Duplicate DOM IDs found in public/index.html: ${duplicates.join(', ')}`);

      const garage = extractElementBlock(html, 'garage-modal');
      const world = extractElementBlock(html, 'world-modal');
      const lobby = extractElementBlock(html, 'lobby-modal');
      const hostPanel = extractElementBlock(html, 'host-manager-panel');

      assertContract(Boolean(garage), 'public/index.html missing #garage-modal');
      assertContract(Boolean(world), 'public/index.html missing #world-modal');
      assertContract(Boolean(lobby), 'public/index.html missing #lobby-modal');
      assertContract(Boolean(hostPanel), 'public/index.html missing #host-manager-panel');

      // Unified cross-navigation between editing screens (Garage <-> World <-> Lobby)
      const garageToWorldOrLobby = /data-open-modal\s*=\s*["'](world-modal|lobby-modal)["']/i.test(garage);
      const worldToGarageOrLobby = /data-open-modal\s*=\s*["'](garage-modal|lobby-modal)["']/i.test(world);
      const lobbyToGarage = /data-open-modal\s*=\s*["']garage-modal["']/i.test(lobby);
      const lobbyToWorld = /data-open-modal\s*=\s*["']world-modal["']/i.test(lobby);

      assertContract(garageToWorldOrLobby, '#garage-modal must include cross-nav trigger (data-open-modal) to World or Lobby');
      assertContract(worldToGarageOrLobby, '#world-modal must include cross-nav trigger (data-open-modal) to Garage or Lobby');
      assert.ok(lobbyToGarage && lobbyToWorld, '#lobby-modal must link to both garage-modal and world-modal');
    },
  },
  {
    id: 'T1-F1-02',
    tier: 1,
    feature: 'F1',
    name: 'Two-Tab Vehicle Editor (Racers & Cop Cars) Reachability',
    async run() {
      const html = await readPublicText('public/index.html');
      const mainJs = await readPublicText('public/js/main.js');
      const home = extractElementBlock(html, 'home-screen');
      const lobby = extractElementBlock(html, 'lobby-modal');
      const garage = extractElementBlock(html, 'garage-modal');

      assertContract(Boolean(home) && /data-open-modal\s*=\s*["']garage-modal["']/i.test(home), 'Home screen must link directly to #garage-modal');
      assertContract(Boolean(lobby) && /data-open-modal\s*=\s*["']garage-modal["']/i.test(lobby), 'Party Lobby must link directly to #garage-modal');
      assertContract(Boolean(garage), 'Missing #garage-modal');

      // Must organize vehicle customization into one section with two tabs: Racers and Cop Cars
      const hasRacersTabBtn = /<(button|a)[^>]*>[\s\S]{0,80}\bRacers\b[\s\S]{0,80}<\/\1>/i.test(garage);
      const hasCopsTabBtn = /<(button|a)[^>]*>[\s\S]{0,80}\bCop Cars\b[\s\S]{0,80}<\/\1>/i.test(garage);
      const hasTabSemantics = /role\s*=\s*["']tablist["']|role\s*=\s*["']tab["']|data-[a-z-]*tab\s*=/i.test(garage);
      const mainHasTabSwitch = /(racers|cop_cars|cops).*tab|vehicleEditorTab|vehTab/i.test(mainJs);

      assertContract(hasRacersTabBtn && hasCopsTabBtn && hasTabSemantics, '#garage-modal must provide two distinct interactive tabs: "Racers" and "Cop Cars"');
      assertContract(mainHasTabSwitch, 'public/js/main.js must wire switching between Racers and Cop Cars tabs');
    },
  },
  {
    id: 'T1-F1-03',
    tier: 1,
    feature: 'F1',
    name: 'Racers Tab Sliders & 12-Vehicle Selector Contract',
    async run() {
      const mods = await loadModules();
      assert.equal(mods.config.VEHICLES.length, 12, 'VEHICLES must contain 12 racer vehicles');

      const html = await readPublicText('public/index.html');
      const mainJs = await readPublicText('public/js/main.js');
      const garage = extractElementBlock(html, 'garage-modal') || '';
      const combined = `${garage}\n${mainJs}`;

      assertContract(/id\s*=\s*["']vehicle-grid["']/i.test(garage), '#garage-modal must keep #vehicle-grid for the 12 racers');
      assertContract(/Top Speed/i.test(combined), 'Racers tuning must label Top Speed');
      assertContract(/Drift/i.test(combined), 'Racers tuning must label Drift & Turning');
      assertContract(/Weight|massMult/i.test(combined), 'Racers tuning must label Smash Weight');
      assertContract(/Size|scaleMult/i.test(combined), 'Racers tuning must label Character / Car Size');
      assertContract(/hpMult/i.test(combined) || /Health\s*(\/|&amp;|&)?\s*Armor/i.test(garage), 'Racers tuning must include Health / Armor control (hpMult)');
      assertContract(/perVehicle|vehicleTuning/i.test(combined) || /Per-Vehicle|This Racer|All Racers/i.test(garage), 'Racers tuning must support both team-wide and per-vehicle overrides');
    },
  },
  {
    id: 'T1-F1-04',
    tier: 1,
    feature: 'F1',
    name: 'Cop Cars Tab Sliders & 4-Unit Selector Contract',
    async run() {
      const mods = await loadModules();
      assert.equal(mods.config.COP_VEHICLES.length, 4, 'COP_VEHICLES must contain 4 cop vehicles');
      const expectedIds = ['cop_cruiser', 'cop_swat', 'cop_heli', 'cop_tank'];
      for (const id of expectedIds) {
        assert.ok(mods.config.COP_VEHICLES.some((c) => c.id === id), `Missing cop vehicle ${id}`);
      }

      const html = await readPublicText('public/index.html');
      const mainJs = await readPublicText('public/js/main.js');
      const garage = extractElementBlock(html, 'garage-modal') || '';
      const combined = `${garage}\n${mainJs}`;

      assertContract(/id\s*=\s*["']cop-vehicle-grid["']/i.test(garage), '#garage-modal must keep #cop-vehicle-grid for the 4 cop units');
      assertContract(/hpMult/i.test(combined) || /Health\s*(\/|&amp;|&)?\s*Armor/i.test(garage), 'Cop Cars tab must expose Health / Armor tuning');
      assertContract(/missileReloadSec|Missile Reload/i.test(combined), 'Cop Cars tab must expose Cop Missile Reload Time control');
      assertContract(/missileSpeedMult|Missile Speed/i.test(combined), 'Cop Cars tab must expose Cop Missile Speed control');
      assertContract(/missileHomingMult|Missile Homing|Tracking/i.test(combined), 'Cop Cars tab must expose Cop Missile Homing Tracking control');
      assertContract(/perVehicle|vehicleTuning/i.test(combined) || /Per-Vehicle|This Cop|All Cop/i.test(garage), 'Cop Cars tab must expose team-wide and per-vehicle overrides');
    },
  },
  {
    id: 'T1-F1-05',
    tier: 1,
    feature: 'F1',
    name: 'World & Items + Host Controls R3/R4b/R5 UI Controls',
    async run() {
      const html = await readPublicText('public/index.html');
      const mainJs = await readPublicText('public/js/main.js');
      const world = extractElementBlock(html, 'world-modal') || '';
      const hostPanel = extractElementBlock(html, 'host-manager-panel') || '';

      // Scope main.js inspection strictly to ability-tuning UI rendering slice(s) (never full main.js)
      const abSliceMatches = [
        ...mainJs.matchAll(/(?:_renderAbilityTuning|_renderAbilityBehavior|ability[-_]?tuning[-_]?(?:grid|list|panel|wrap))[\s\S]{0,4500}/gi),
      ];
      const abUiSlice = abSliceMatches.map((m) => m[0]).join('\n');
      const worldAndHostHtml = `${world}\n${hostPanel}`;
      const scopedUi = `${worldAndHostHtml}\n${abUiSlice}`;

      assertContract(
        /civilian[-_]?only|civilianOnlyAi/i.test(worldAndHostHtml),
        'World/Host HTML must expose Civilian-Only AI toggle'
      );
      assertContract(
        /destructible[-_]?buildings|Destructible Buildings/i.test(worldAndHostHtml),
        'World/Host HTML must expose Destructible Buildings ON/OFF toggle'
      );
      assertContract(
        /building[-_]?destruction|Destruction (Level|Power|Strength|Amount)/i.test(worldAndHostHtml),
        'World/Host HTML must expose Destructible Building destruction level slider'
      );
      assertContract(
        /ability[-_]?tuning|Ability.*Tuning|Projectile.*Tuning|Power[- ]?Up.*Tuning/i.test(scopedUi),
        'World/Host ability tuning UI must expose Ability Behavior Tuning panel'
      );

      const rendersDynamicallyFromDefs = /ABILITY_TUNING_DEFS|ABILITY_TUNING_IDS|ABILITIES/.test(abUiSlice);
      if (!rendersDynamicallyFromDefs) {
        for (const abId of REQUIRED_9_ABILITIES) {
          assertContract(
            scopedUi.includes(abId),
            `World/Host ability tuning UI must cover ability "${abId}"`
          );
        }
      }
      assertContract(
        /civilian|destructible/i.test(hostPanel) || /data-open-modal\s*=\s*["']world-modal["']/i.test(hostPanel),
        'Host Manager Panel must provide direct controls or link to Civilian-Only AI, Destructible Buildings & Ability Tuning'
      );
    },
  },
  {
    id: 'T1-F1-06',
    tier: 1,
    feature: 'F1',
    name: 'Shared Unified CSS Design Tokens & Panel Geometry',
    async run() {
      const html = await readPublicText('public/index.html');
      const css = await readPublicText('public/styles.css');
      const modalRules = extractCssRuleBodies(css, '.modal-panel');
      assert.ok(modalRules.length > 0, '.modal-panel rules must exist in styles.css');
      const combinedModalBody = modalRules.map((r) => r.body).join('\n');
      assert.ok(/overflow-y\s*:\s*auto/i.test(combinedModalBody), '.modal-panel must allow vertical scrolling (overflow-y: auto)');
      assert.ok(/max-height\s*:/i.test(combinedModalBody), '.modal-panel must bound max-height');

      // Require M2 Vehicle Editor tabs in #garage-modal AND matching CSS rules in styles.css
      const garage = extractElementBlock(html, 'garage-modal') || '';
      const tabClassMatch = garage.match(/class\s*=\s*["']([^"']*\btab\b[^"']*|[^"']*(?:veh|garage|editor|role)[a-z0-9_-]*tab[a-z0-9_-]*)["']/i);
      assertContract(Boolean(tabClassMatch), '#garage-modal must define M2 Vehicle Editor tab classes');
      const tabClass = tabClassMatch[1].split(/\s+/).find((c) => /tab/i.test(c)) || '';
      assertContract(Boolean(tabClass) && css.includes(`.${tabClass}`), `public/styles.css must define CSS rule for .${tabClass}`);

      // Require M2 vehicle/ability tuning styling classes in styles.css
      const hasM2TuningCss = /\.(?:ability[-_]?tun|vehicle[-_]?tun|tuning[-_]?(?:grid|card|panel|section|tabs)|veh[-_]?tun)[a-z0-9_-]*\b/i.test(css);
      assertContract(hasM2TuningCss, 'public/styles.css must define unified M2 vehicle/ability tuning styling classes');
      assert.ok(/box-sizing\s*:\s*border-box/i.test(css), 'styles.css must enforce border-box sizing');

      const fontMatches = [...css.matchAll(/font-size\s*:\s*([\d.]+)px/gi)].map((m) => Number(m[1]));
      assert.ok(fontMatches.length > 0, 'Expected explicit px font sizes in styles.css');
      const tiny = fontMatches.filter((px) => px < 9.5);
      assert.equal(tiny.length, 0, `Found unreadable tiny font sizes (<9.5px): ${tiny.join(', ')}`);
    },
  },

  // ==================== F2: Team-Wide & Per-Vehicle Tuning (R2) [6] ====================
  {
    id: 'T1-F2-01',
    tier: 1,
    feature: 'F2',
    name: 'Default vehicleTuning Schema & Bounds Export',
    async run() {
      const mods = await loadModules();
      const cfg = mods.config;
      const createDefaultVehicleTuning = requireExport(cfg, 'createDefaultVehicleTuning', 'config.js');
      const VEHICLE_TUNING_BOUNDS = requireExport(cfg, 'VEHICLE_TUNING_BOUNDS', 'config.js');
      requireExport(cfg, 'sanitizeVehicleTuning', 'config.js');
      requireExport(cfg, 'resolveEffectiveVehicleTuning', 'config.js');

      const defaults = cfg.createDefaultSettings();
      assertContract(Boolean(defaults.vehicleTuning), 'createDefaultSettings() must include vehicleTuning');
      const vt = createDefaultVehicleTuning();
      for (const field of ['speedMult', 'driftMult', 'massMult', 'scaleMult', 'hpMult']) {
        assert.equal(vt.racers.team[field], 1.0, `racers.team.${field} default must be 1.0`);
        assert.equal(vt.cops.team[field], 1.0, `cops.team.${field} default must be 1.0`);
      }
      assert.equal(vt.cops.team.missileReloadSec, 2.0, 'cops.team.missileReloadSec default must be 2.0');
      assert.equal(vt.cops.team.missileSpeedMult, 1.0, 'cops.team.missileSpeedMult default must be 1.0');
      assert.equal(vt.cops.team.missileHomingMult, 1.0, 'cops.team.missileHomingMult default must be 1.0');
      assert.equal(typeof vt.racers.perVehicle, 'object');
      assert.equal(typeof vt.cops.perVehicle, 'object');
      assert.ok(VEHICLE_TUNING_BOUNDS && typeof VEHICLE_TUNING_BOUNDS === 'object');
    },
  },
  {
    id: 'T1-F2-02',
    tier: 1,
    feature: 'F2',
    name: 'Team-Wide Racer Tuning Applies Across Racers',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'resolveEffectiveVehicleTuning', 'config.js');
      const tuningPatch = {
        vehicleTuning: {
          racers: {
            team: { speedMult: 1.3, driftMult: 1.15, massMult: 1.4, scaleMult: 1.2, hpMult: 1.5 },
            perVehicle: {},
          },
          cops: mods.config.createDefaultVehicleTuning().cops,
        },
      };

      for (const vid of ['sedan', 'kart']) {
        const veh = mods.config.VEHICLES.find((v) => v.id === vid);
        const { sim } = await createSimHarness({
          playerRole: 'runner',
          characterMode: 'car_driver',
          vehicleId: vid,
          ...tuningPatch,
        });
        const lp = sim.localPlayer;
        assert.ok(Math.abs(lp.baseSpeed - veh.speed * 1.3) < 0.25, `${vid} baseSpeed should scale by 1.3`);
        assert.ok(Math.abs(lp.mass - veh.mass * 1.4) < 0.05, `${vid} mass should scale by 1.4`);
        assert.equal(lp.maxHp, Math.round(veh.maxHp * 1.5), `${vid} maxHp must scale by hpMult=1.5`);
        assert.equal(lp.hp, lp.maxHp);
        const effScale = (lp.baseScale || 1) * (lp.radius || veh.radius);
        assert.ok(Math.abs(lp.radius - veh.radius * 1.2) < 0.08 || Math.abs(effScale - veh.radius * 1.2) < 0.08, `${vid} radius/scale must reflect scaleMult=1.2`);
      }
    },
  },
  {
    id: 'T1-F2-03',
    tier: 1,
    feature: 'F2',
    name: 'Per-Vehicle Racer Override Applies Selectively Over Team',
    async run() {
      const mods = await loadModules();
      const resolveVehicle = requireExport(mods.config, 'resolveEffectiveVehicleTuning', 'config.js');
      const defaults = mods.config.createDefaultSettings();
      const settings = {
        ...defaults,
        playerRole: 'runner',
        vehicleTuning: {
          racers: {
            team: { speedMult: 1.1, driftMult: 1.0, massMult: 1.0, scaleMult: 1.0, hpMult: 1.0 },
            perVehicle: {
              muscle: { speedMult: 1.4, hpMult: 1.6 },
            },
          },
          cops: defaults.vehicleTuning.cops,
        },
      };

      const resSedan = resolveVehicle(settings, 'runner', 'sedan');
      const resMuscle = resolveVehicle(settings, 'runner', 'muscle');
      assert.ok(resMuscle.speedMult > resSedan.speedMult, 'muscle override speedMult must exceed sedan team baseline');
      assert.ok(resMuscle.hpMult > resSedan.hpMult, 'muscle override hpMult must exceed sedan team baseline');

      const { sim: simSedan } = await createSimHarness({ ...settings, vehicleId: 'sedan' });
      const { sim: simMuscle } = await createSimHarness({ ...settings, vehicleId: 'muscle' });
      const sedanSpec = mods.config.VEHICLES.find((v) => v.id === 'sedan');
      const muscleSpec = mods.config.VEHICLES.find((v) => v.id === 'muscle');
      assert.equal(simSedan.localPlayer.maxHp, Math.round(sedanSpec.maxHp * resSedan.hpMult));
      assert.equal(simMuscle.localPlayer.maxHp, Math.round(muscleSpec.maxHp * resMuscle.hpMult));
    },
  },
  {
    id: 'T1-F2-04',
    tier: 1,
    feature: 'F2',
    name: 'Human Cop Team & Per-Vehicle Tuning Across All 4 Units',
    async run() {
      const mods = await loadModules();
      const resolveVehicle = requireExport(mods.config, 'resolveEffectiveVehicleTuning', 'config.js');
      const defaults = mods.config.createDefaultSettings();
      const perCop = {
        cop_cruiser: { speedMult: 1.25, driftMult: 1.1, massMult: 1.2, scaleMult: 1.15, hpMult: 1.4 },
        cop_swat: { speedMult: 1.2, driftMult: 1.05, massMult: 1.5, scaleMult: 1.25, hpMult: 1.6 },
        cop_heli: { speedMult: 1.3, driftMult: 1.1, massMult: 1.1, scaleMult: 1.2, hpMult: 1.35 },
        cop_tank: { speedMult: 1.35, driftMult: 1.15, massMult: 1.4, scaleMult: 1.3, hpMult: 1.8 },
      };
      const settings = {
        ...defaults,
        playerRole: 'cop',
        vehicleTuning: {
          racers: defaults.vehicleTuning.racers,
          cops: {
            team: { ...defaults.vehicleTuning.cops.team },
            perVehicle: perCop,
          },
        },
      };

      for (const copSpec of mods.config.COP_VEHICLES) {
        const expected = resolveVehicle(settings, 'cop', copSpec.id);
        const { sim } = await createSimHarness({ ...settings, copVehicleId: copSpec.id });
        const lp = sim.localPlayer;
        assert.equal(lp.playerRole, 'cop');
        assert.equal(lp.maxHp, Math.round(copSpec.maxHp * expected.hpMult), `${copSpec.id} maxHp must reflect hpMult`);
        assert.ok(Math.abs(lp.baseSpeed - copSpec.speed * expected.speedMult) < 0.25, `${copSpec.id} baseSpeed must reflect speedMult`);
        assert.ok(Math.abs(lp.mass - copSpec.mass * expected.massMult) < 0.05, `${copSpec.id} mass must reflect massMult`);
        assert.ok(Math.abs(lp.radius - copSpec.radius * expected.scaleMult) < 0.08, `${copSpec.id} radius must reflect scaleMult`);
      }
    },
  },
  {
    id: 'T1-F2-05',
    tier: 1,
    feature: 'F2',
    name: 'Human Cop Missile Reload, Speed & Homing Tuning',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'resolveEffectiveVehicleTuning', 'config.js');
      const defaults = mods.config.createDefaultSettings();

      const customSettings = {
        ...defaults,
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        instantCopMissileReload: false,
        vehicleTuning: {
          racers: defaults.vehicleTuning.racers,
          cops: {
            team: { ...defaults.vehicleTuning.cops.team },
            perVehicle: {
              cop_tank: {
                missileReloadSec: 0.75,
                missileSpeedMult: 1.35,
                missileHomingMult: 1.5,
              },
            },
          },
        },
      };

      const baseHarness = await createSimHarness({
        ...defaults,
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        instantCopMissileReload: false,
      });
      const tunedHarness = await createSimHarness(customSettings);

      const rBase = baseHarness.abilities.fireCopMissile(baseHarness.sim.localPlayer, { world: baseHarness.world });
      const rTuned = tunedHarness.abilities.fireCopMissile(tunedHarness.sim.localPlayer, { world: tunedHarness.world });

      assert.equal(rBase.fired, true);
      assert.equal(rTuned.fired, true);
      assert.ok(Math.abs(tunedHarness.sim.localPlayer.copMissileCooldown - 0.75) < 0.02, `Expected 0.75s cooldown, got ${tunedHarness.sim.localPlayer.copMissileCooldown}`);
      assert.ok(rTuned.projectile.speed > rBase.projectile.speed * 1.2, `Expected ~1.35x missile speed (${rTuned.projectile.speed} vs ${rBase.projectile.speed})`);
      assert.ok(
        (rTuned.projectile.maxTurnRate || rTuned.projectile.turnRate) > (rBase.projectile.maxTurnRate || rBase.projectile.turnRate) * 1.25,
        'Expected cop_missile turnRate/maxTurnRate to scale by missileHomingMult=1.5'
      );
    },
  },
  {
    id: 'T1-F2-06',
    tier: 1,
    feature: 'F2',
    name: 'AI Police Ignore Human Cop Cars Tuning',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      const baseDefs = mods.config.createDefaultSettings();

      const hBase = await createSimHarness({
        ...baseDefs,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        copIntensity: 1.0,
      });
      const hExtreme = await createSimHarness({
        ...baseDefs,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        copIntensity: 1.0,
        vehicleTuning: {
          racers: baseDefs.vehicleTuning.racers,
          cops: {
            team: { speedMult: 1.6, driftMult: 1.5, massMult: 1.8, scaleMult: 1.5, hpMult: 2.0, missileReloadSec: 0.4, missileSpeedMult: 1.6, missileHomingMult: 1.8 },
            perVehicle: {},
          },
        },
      });

      assert.ok(hBase.sim.cops.length >= 1 && hExtreme.sim.cops.length >= 1, 'Expected initial AI cops to spawn');
      const cA = hBase.sim.cops[0];
      const cB = hExtreme.sim.cops[0];
      assert.equal(cB.type, cA.type);
      assert.equal(cB.maxHp, cA.maxHp, 'AI police maxHp must NOT be changed by human Cop Cars tab');
      assert.ok(Math.abs(cB.baseSpeed - cA.baseSpeed) < 0.01, 'AI police baseSpeed must NOT be changed by human Cop Cars tab');

      // Also verify heavier star-5 AI police (tank / heli) remain governed by COP_SPECS * copIntensity
      const h5Base = await createSimHarness({
        ...baseDefs,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        startStars: 5,
        copIntensity: 1.5,
      });
      const h5Extreme = await createSimHarness({
        ...baseDefs,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        startStars: 5,
        copIntensity: 1.5,
        vehicleTuning: {
          racers: baseDefs.vehicleTuning.racers,
          cops: {
            team: { speedMult: 1.6, driftMult: 1.5, massMult: 1.8, scaleMult: 1.5, hpMult: 2.0, missileReloadSec: 0.4, missileSpeedMult: 1.6, missileHomingMult: 1.8 },
            perVehicle: { cop_tank: { hpMult: 2.5, speedMult: 1.7 }, cop_heli: { hpMult: 2.2, speedMult: 1.6 } },
          },
        },
      });
      stepSim(h5Base.sim, 220, { gas: true }, 1 / 20);
      stepSim(h5Extreme.sim, 220, { gas: true }, 1 / 20);
      const heavyB = h5Base.sim.cops.filter((c) => c.type === 'tank' || c.type === 'heli');
      const heavyE = h5Extreme.sim.cops.filter((c) => c.type === 'tank' || c.type === 'heli');
      assert.ok(heavyB.length >= 1 && heavyE.length >= 1, 'Expected star-5 AI tank/heli to spawn');
      for (const hb of heavyB) {
        const he = heavyE.find((x) => x.id === hb.id);
        if (!he) continue;
        assert.equal(he.type, hb.type);
        assert.equal(he.maxHp, hb.maxHp, `AI ${hb.type} maxHp must ignore human Cop Cars tuning`);
        assert.ok(Math.abs(he.baseSpeed - hb.baseSpeed) < 0.01, `AI ${hb.type} baseSpeed must ignore human Cop Cars tuning`);
        assert.ok(Math.abs(he.mass - hb.mass) < 0.01, `AI ${hb.type} mass must ignore human Cop Cars tuning`);
        assert.ok(Math.abs(he.radius - hb.radius) < 0.01, `AI ${hb.type} radius must ignore human Cop Cars tuning`);
      }
    },
  },

  // ==================== F3: Civilian-Only AI Mode (R3) [5] ====================
  {
    id: 'T1-F3-01',
    tier: 1,
    feature: 'F3',
    name: 'Default civilianOnlyAi Flag Is false',
    async run() {
      const mods = await loadModules();
      const def = mods.config.createDefaultSettings();
      assertContract(Object.prototype.hasOwnProperty.call(def, 'civilianOnlyAi'), 'createDefaultSettings() must include civilianOnlyAi');
      assert.equal(def.civilianOnlyAi, false);
    },
  },
  {
    id: 'T1-F3-02',
    tier: 1,
    feature: 'F3',
    name: 'Solo Runner with civilianOnlyAi: true Spawns 0 AI Cops',
    async run() {
      const { sim } = await createSimHarness({
        playerRole: 'runner',
        civilianOnlyAi: true,
        aiCopsEnabled: true,
        startStars: 3,
        trafficDensity: 1.0,
      });
      const events = stepSim(sim, 300, { gas: true }, 1 / 20);
      assert.equal(sim.cops.length, 0, 'civilianOnlyAi: true must spawn 0 AI cops');
      assert.equal(sim.wantedStars, 0, 'civilianOnlyAi: true must keep wantedStars at 0');
      assert.equal(events.filter((e) => e.type === 'star_up').length, 0, 'Zero star_up events allowed');
      assert.equal(sim.localPlayer.bustedProgress, 0);
    },
  },
  {
    id: 'T1-F3-03',
    tier: 1,
    feature: 'F3',
    name: 'Solo Runner with civilianOnlyAi: true Keeps Civilian Traffic Active',
    async run() {
      const { sim } = await createSimHarness({
        playerRole: 'runner',
        civilianOnlyAi: true,
        trafficDensity: 1.0,
      });
      stepSim(sim, 60, { gas: true }, 1 / 60);
      assert.ok(sim.traffic.length >= 4, `Expected >=4 civilian traffic cars, got ${sim.traffic.length}`);
      assert.ok(sim.traffic.every((c) => !c.isOutlaw), 'All traffic under civilianOnlyAi must be non-outlaw civilian traffic');
    },
  },
  {
    id: 'T1-F3-04',
    tier: 1,
    feature: 'F3',
    name: 'Solo Human Cop with civilianOnlyAi: true Spawns Only Civilian Traffic (No Outlaws)',
    async run() {
      const { sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: true,
        trafficDensity: 1.0,
      });
      stepSim(sim, 60, { gas: true }, 1 / 60);
      assert.equal(sim.cops.length, 0, 'No AI police should spawn in solo cop civilianOnlyAi mode');
      assert.ok(sim.traffic.length >= 4, 'Civilian traffic must still populate the road');
      assert.ok(sim.traffic.every((c) => c.isOutlaw === false), 'soloCopOutlaw racers must be suppressed when civilianOnlyAi is true');
    },
  },
  {
    id: 'T1-F3-05',
    tier: 1,
    feature: 'F3',
    name: 'Party Runner vs Host Cop with civilianOnlyAi: true',
    async run() {
      const roster = [
        { id: 'host_1', name: 'HostCop', playerRole: 'cop', copVehicleId: 'cop_heli', spawnIndex: 0, isLocal: true },
        { id: 'guest_2', name: 'FriendRunner', playerRole: 'runner', vehicleId: 'kart', spawnIndex: 1 },
      ];
      const { sim } = await createSimHarness(
        {
          isParty: true,
          playerId: 'host_1',
          playerRole: 'cop',
          copVehicleId: 'cop_heli',
          civilianOnlyAi: true,
          aiCopsEnabled: true,
          trafficDensity: 1.0,
        },
        { rosterPlayers: roster }
      );
      stepSim(sim, 120, { gas: true }, 1 / 60);
      assert.equal(sim.cops.length, 0, 'Party mode with civilianOnlyAi must have 0 AI cops');
      assert.equal(sim.remotePlayers.length, 1, 'Friend runner must remain active');
      assert.ok(sim.traffic.length >= 1 && sim.traffic.every((c) => !c.isOutlaw), 'Civilian traffic active without outlaws');
    },
  },

  // ==================== F4: Tank/Heli Muzzle Spawn & Rapid-Tap Reliability (R4a) [6] ====================
  {
    id: 'T1-F4-01',
    tier: 1,
    feature: 'F4',
    name: 'getCopWeaponMuzzleLocalOffset Tank & Heli Contract',
    async run() {
      const mods = await loadModules();
      const getMuzzle = requireExport(mods.models, 'getCopWeaponMuzzleLocalOffset', 'models.js');

      const tankOff = getMuzzle('cop_tank', 1, 1);
      assert.equal(tankOff.useTurretAngle, true, 'cop_tank muzzle must rotate with turretAngle');
      assert.ok(Math.abs(tankOff.x) < 0.05, 'cop_tank muzzle centered on X');
      assert.ok(tankOff.y >= 1.75 && tankOff.y <= 2.1, `cop_tank muzzle Y expected ~1.86, got ${tankOff.y}`);
      assert.ok(tankOff.z >= 4.2, `cop_tank muzzle Z must clear 3.95 barrel tip, got ${tankOff.z}`);

      const heliR = getMuzzle('cop_heli', 1, 1);
      const heliL = getMuzzle('cop_heli', 1, -1);
      assert.equal(heliR.useTurretAngle, false);
      assert.ok(Math.abs(heliR.x - 1.58) < 0.15 && Math.abs(heliL.x + 1.58) < 0.15, 'cop_heli pods must align with ±1.58 side launchers');
      assert.ok(heliR.y >= 0.65 && heliR.y <= 1.05, `cop_heli pod Y expected ~0.80, got ${heliR.y}`);
      assert.ok(heliR.z >= 1.55, `cop_heli pod Z must clear 1.32 pod tip, got ${heliR.z}`);
    },
  },
  {
    id: 'T1-F4-02',
    tier: 1,
    feature: 'F4',
    name: 'Tank Missile Spawns at Rotated Turret Barrel Tip',
    async run() {
      const mods = await loadModules();
      const getMuzzle = requireExport(mods.models, 'getCopWeaponMuzzleLocalOffset', 'models.js');
      const { transformLocalOffset } = mods.models;
      const { world, abilities, sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        instantCopMissileReload: true,
      });
      const lp = sim.localPlayer;
      lp.x = 10;
      lp.y = 0;
      lp.z = 20;
      lp.angle = 0;
      lp.turretAngle = Math.PI / 2;

      const res = abilities.fireCopMissile(lp, { world });
      assert.equal(res.fired, true);
      const muzzle = getMuzzle('cop_tank', lp.scale || 1, 1);
      const expected = transformLocalOffset(muzzle.x, muzzle.y, muzzle.z, lp.turretAngle, lp.pitch || 0, lp.roll || 0);
      const dx = res.projectile.x - (lp.x + expected.x);
      const dy = res.projectile.y - (lp.y + expected.y);
      const dz = res.projectile.z - (lp.z + expected.z);
      assert.ok(Math.hypot(dx, dy, dz) < 0.25, `Tank missile spawn (${res.projectile.x.toFixed(2)}, ${res.projectile.y.toFixed(2)}, ${res.projectile.z.toFixed(2)}) must match rotated turret tip (${(lp.x + expected.x).toFixed(2)}, ${(lp.y + expected.y).toFixed(2)}, ${(lp.z + expected.z).toFixed(2)})`);
      assert.ok(Math.hypot(res.projectile.x - lp.x, res.projectile.z - lp.z) >= 4.0, 'Missile must spawn clear of tank hull');
    },
  },
  {
    id: 'T1-F4-03',
    tier: 1,
    feature: 'F4',
    name: 'Heli Missile Alternates Left & Right Launcher Pods',
    async run() {
      const mods = await loadModules();
      requireExport(mods.models, 'getCopWeaponMuzzleLocalOffset', 'models.js');
      const { world, abilities, sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        instantCopMissileReload: true,
      });
      const lp = sim.localPlayer;
      lp.x = 0;
      lp.y = 11.5;
      lp.z = 0;
      lp.angle = 0;
      lp.pitch = 0;
      lp.roll = 0;

      const xs = [];
      const zs = [];
      for (let i = 0; i < 4; i++) {
        const res = abilities.fireCopMissile(lp, { world });
        assert.equal(res.fired, true);
        xs.push(res.projectile.x);
        zs.push(res.projectile.z);
      }

      assert.ok(Math.abs(xs[0]) > 1.2 && Math.abs(xs[1]) > 1.2, `Expected lateral pod offset ~±1.58, got ${xs.map((v) => v.toFixed(2)).join(', ')}`);
      assert.equal(Math.sign(xs[0]), -Math.sign(xs[1]), 'Heli shots 1 and 2 must alternate left/right pods');
      assert.equal(Math.sign(xs[0]), Math.sign(xs[2]), 'Heli shots 1 and 3 must use same pod');
      assert.equal(Math.sign(xs[1]), Math.sign(xs[3]), 'Heli shots 2 and 4 must use same pod');
      assert.ok(zs.every((z) => z > 1.4), `All heli missiles must clear 1.32m pod tip, got z=${zs.join(', ')}`);
    },
  },
  {
    id: 'T1-F4-04',
    tier: 1,
    feature: 'F4',
    name: 'Heli Downward Missile Pitch Sign Consistency',
    async run() {
      const mods = await loadModules();
      const { emitProjectileVisuals } = mods.models;
      const { world, abilities, sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        instantCopMissileReload: true,
      });
      const lp = sim.localPlayer;
      lp.x = 0;
      lp.y = 11.5;
      lp.z = 0;
      lp.angle = 0;
      const rival = makeTargetPlayer('r1', 0, 0, 35);
      const res = abilities.fireCopMissile(lp, { world, remotePlayers: [rival] });
      assert.equal(res.fired, true);
      const proj = res.projectile;
      assert.ok(proj.vy < 0, 'Heli air-to-ground missile should have downward vy < 0');

      const boxes = [];
      const mockBatcher = {
        addBox(x, y, z, sx, sy, sz, color, yaw, pitch, roll, emissive) {
          boxes.push({ x, y, z, color, emissive });
        },
      };
      emitProjectileVisuals(mockBatcher, proj, 0.1);
      // Seekers/nosecones are at +Z in local coords; with downward vy < 0, seeker tip y must be BELOW missile center proj.y
      const seeker = boxes.find((b) => b.color === '#22d3ee' && b.emissive === 1.0 && b.z > proj.z);
      assert.ok(seeker, 'Expected cyan optical seeker tip box emitted');
      assert.ok(seeker.y < proj.y, `Downward missile (vy=${proj.vy.toFixed(2)}, pitch=${proj.pitch.toFixed(3)}) nosecone must point DOWN (seeker.y=${seeker.y.toFixed(2)} < proj.y=${proj.y.toFixed(2)})`);
    },
  },
  {
    id: 'T1-F4-05',
    tier: 1,
    feature: 'F4',
    name: 'Rapid-Tap Burst Fires 20+ Missiles Without Input Drops or Self-Detonation',
    async run() {
      const mods = await loadModules();
      const def = mods.config.createDefaultSettings();
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      requireExport(mods.models, 'getCopWeaponMuzzleLocalOffset', 'models.js');

      for (const copId of ['cop_tank', 'cop_heli']) {
        const { abilities, sim } = await createSimHarness({
          ...def,
          playerRole: 'cop',
          copVehicleId: copId,
          instantCopMissileReload: true,
          civilianOnlyAi: true,
          trafficDensity: 0,
          vehicleTuning: {
            racers: def.vehicleTuning.racers,
            cops: { team: { ...def.vehicleTuning.cops.team, scaleMult: 1.65 }, perVehicle: {} },
          },
        });
        const lp = sim.localPlayer;
        lp.x = 0;
        lp.z = 0;
        lp.angle = 0;
        lp.turretAngle = 0;
        lp.vz = lp.baseSpeed;
        const hpBefore = lp.hp;

        // 1. Single-frame 20-tap burst while moving forward at 1.65x scale (catches Math.min(8, ...) drops & hull clipping)
        const singleFrameEvents = stepSim(sim, 1, { gas: true, useItemCount: 20 }, 1 / 60);
        const singleFired = singleFrameEvents.filter((e) => e.type === 'item_used' && e.abilityId === 'cop_missile');
        assert.equal(singleFired.length, 20, `${copId}: single-frame 20-tap burst must spawn all 20 missiles without Math.min(8) drops (got ${singleFired.length})`);
        assert.equal(singleFrameEvents.filter((e) => e.type === 'explosion').length, 0, `${copId}: zero launch-frame self-detonations allowed`);
        for (const ev of singleFired) {
          const spawnDist = Math.hypot(ev.x - 0, ev.z - 0);
          assert.ok(spawnDist > lp.radius, `${copId} scaled (1.65x) spawn distance (${spawnDist.toFixed(2)}) must clear scaled radius (${lp.radius.toFixed(2)})`);
        }

        // 2. Multi-frame burst (4 frames x 6 taps/frame = 24 more missiles -> 44 total) while moving forward
        const multiFrameEvents = stepSim(sim, 4, { gas: true, useItemCount: 6 }, 1 / 60, 1 / 60);
        const multiFired = multiFrameEvents.filter((e) => e.type === 'item_used' && e.abilityId === 'cop_missile');
        assert.equal(multiFired.length, 24, `${copId}: multi-frame burst must spawn all 24 missiles (got ${multiFired.length})`);
        assert.equal(multiFrameEvents.filter((e) => e.type === 'explosion').length, 0, `${copId}: zero multi-frame launch self-detonations allowed`);

        // 3. Step another 9 frames (0.15s) of unobstructed flight
        const flightEvents = stepSim(sim, 9, { gas: true }, 1 / 60, 5 / 60);
        assert.equal(flightEvents.filter((e) => e.type === 'explosion').length, 0, `${copId}: missiles must stay flying cleanly past launch`);
        const activeMissiles = abilities.getProjectiles().filter((p) => p.type === 'cop_missile');
        assert.equal(activeMissiles.length, 44, `${copId}: all 44 missiles must remain airborne after 0.15s`);
        assert.equal(lp.hp, hpBefore, `${copId}: firing player must take zero self-damage`);
      }
    },
  },
  {
    id: 'T1-F4-06',
    tier: 1,
    feature: 'F4',
    name: 'main.js & Simulation Rapid-Tap Input Queue Supports >= 20 Taps',
    async run() {
      const mainJs = await readPublicText('public/js/main.js');
      const physicsJs = await readPublicText('public/js/physics_ai.js');

      const hasMainCap8 = /Math\.min\s*\(\s*8\s*,\s*\(?\s*this\.touchUseItemQueueCount/.test(mainJs);
      const hasSimCap8 = /Math\.min\s*\(\s*8\s*,\s*Math\.floor\s*\(\s*rawUseItemCount/.test(physicsJs);
      assertContract(!hasMainCap8, 'main.js must not cap touchUseItemQueueCount at 8');
      assertContract(!hasSimCap8, 'physics_ai.js must not cap useItemCount at 8');

      // Also exercise 25 taps in a single Simulation frame
      const { abilities, sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        instantCopMissileReload: true,
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      sim.localPlayer.x = 0;
      sim.localPlayer.z = 0;
      const evs = stepSim(sim, 1, { gas: true, useItemCount: 25 }, 1 / 60);
      const fired = evs.filter((e) => e.type === 'item_used' && e.abilityId === 'cop_missile');
      assert.equal(fired.length, 25, `Expected 25 queued taps flushed without dropping, got ${fired.length}`);
      assert.equal(abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length, 25);
    },
  },

  // ==================== F5: Editable Projectiles, Shockwaves & Power-Ups (R4b) [10] ====================
  {
    id: 'T1-F5-01',
    tier: 1,
    feature: 'F5',
    name: 'abilityTuning Schema & Resolver Covers All 9 Required Abilities',
    async run() {
      const mods = await loadModules();
      const cfg = mods.config;
      const createDefaultAbilityTuning = requireExport(cfg, 'createDefaultAbilityTuning', 'config.js');
      const ABILITY_TUNING_DEFS = requireExport(cfg, 'ABILITY_TUNING_DEFS', 'config.js');
      const resolveAbility = requireExport(cfg, 'resolveEffectiveAbilityTuning', 'config.js');
      requireExport(cfg, 'sanitizeAbilityTuning', 'config.js');

      const defSettings = cfg.createDefaultSettings();
      assertContract(Boolean(defSettings.abilityTuning), 'createDefaultSettings() must include abilityTuning');
      const defAb = createDefaultAbilityTuning();

      for (const abId of REQUIRED_9_ABILITIES) {
        assert.ok(defAb[abId], `createDefaultAbilityTuning() missing ${abId}`);
        assert.ok(ABILITY_TUNING_DEFS[abId], `ABILITY_TUNING_DEFS missing ${abId}`);
        const resolved = resolveAbility(defSettings, abId);
        assert.ok(resolved && typeof resolved === 'object', `resolveEffectiveAbilityTuning failed for ${abId}`);
        for (const [k, v] of Object.entries(resolved)) {
          if (typeof v === 'boolean') continue;
          assert.ok(Number.isFinite(v), `${abId}.${k} must be finite`);
        }
      }
    },
  },
  {
    id: 'T1-F5-02',
    tier: 1,
    feature: 'F5',
    name: 'cop_missile Speed, Homing, Blast Radius & Power Tuning',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');

      const hBase = await createSimHarness({ playerRole: 'cop', copVehicleId: 'cop_tank', instantCopMissileReload: true });
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.cop_missile = { speedMult: 1.5, homingMult: 1.8, radiusMult: 1.7, powerMult: 1.6, reloadSec: 2.0 };
      const hTuned = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        instantCopMissileReload: true,
        abilityTuning: tunedAb,
      });

      const rB = hBase.abilities.fireCopMissile(hBase.sim.localPlayer, { world: hBase.world });
      const rT = hTuned.abilities.fireCopMissile(hTuned.sim.localPlayer, { world: hTuned.world });
      assert.ok(rT.projectile.speed > rB.projectile.speed * 1.3, 'cop_missile speedMult must increase projectile speed');
      assert.ok((rT.projectile.maxTurnRate || rT.projectile.turnRate) > (rB.projectile.maxTurnRate || rB.projectile.turnRate) * 1.4, 'cop_missile homingMult must increase turn rate');
      assert.ok(rT.projectile.blastRadius > rB.projectile.blastRadius * 1.4, 'cop_missile radiusMult must increase blastRadius');
      assert.ok(rT.projectile.damage > rB.projectile.damage * 1.3, 'cop_missile powerMult must increase damage');

      // Verify actual HP damage difference on target player
      const tgtB = makeTargetPlayer('tb', rB.projectile.x, rB.projectile.y, rB.projectile.z, { hp: 200, maxHp: 200 });
      const tgtT = makeTargetPlayer('tt', rT.projectile.x, rT.projectile.y, rT.projectile.z, { hp: 200, maxHp: 200 });
      hBase.abilities.updateProjectiles(1 / 60, { world: hBase.world, localPlayer: tgtB });
      hTuned.abilities.updateProjectiles(1 / 60, { world: hTuned.world, localPlayer: tgtT });
      assert.ok(200 - tgtT.hp > 200 - tgtB.hp, 'Tuned cop_missile must deal higher HP damage on impact');
    },
  },
  {
    id: 'T1-F5-03',
    tier: 1,
    feature: 'F5',
    name: 'homing_rocket (Twin RPG) Speed, Homing, Radius & Power',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.homing_rocket = { speedMult: 1.4, homingMult: 1.6, radiusMult: 1.8, powerMult: 1.5 };

      const hBase = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      const hTuned = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0, abilityTuning: tunedAb });

      hBase.sim.localPlayer.items.heldItem = 'homing_rocket';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'homing_rocket';
      hTuned.sim.localPlayer.items.charges = 1;

      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });

      const pBase = hBase.abilities.getProjectiles().filter((p) => p.type === 'rpg_rocket');
      const pTuned = hTuned.abilities.getProjectiles().filter((p) => p.type === 'rpg_rocket');
      assert.equal(pBase.length, 2);
      assert.equal(pTuned.length, 2);
      assert.ok(pTuned[0].speed > pBase[0].speed * 1.25, 'RPG speedMult must raise rocket speed');
      assert.ok(pTuned[0].turnRate > pBase[0].turnRate * 1.35, 'RPG homingMult must raise turnRate');
      assert.ok(pTuned[0].blastRadius > pBase[0].blastRadius * 1.4, 'RPG radiusMult must raise blastRadius');

      // Verify powerMult increases impact damage
      const tgtB = makeTargetPlayer('rtb', pBase[0].x + pBase[0].vx * (1 / 60), pBase[0].y, pBase[0].z + pBase[0].vz * (1 / 60), { hp: 200, maxHp: 200 });
      const tgtT = makeTargetPlayer('rtt', pTuned[0].x + pTuned[0].vx * (1 / 60), pTuned[0].y, pTuned[0].z + pTuned[0].vz * (1 / 60), { hp: 200, maxHp: 200 });
      hBase.abilities.updateProjectiles(1 / 60, { world: hBase.world, localPlayer: tgtB });
      hTuned.abilities.updateProjectiles(1 / 60, { world: hTuned.world, localPlayer: tgtT });
      assert.ok(200 - tgtT.hp > 200 - tgtB.hp, `homing_rocket powerMult=1.5 must increase impact damage (tuned=${200 - tgtT.hp} vs base=${200 - tgtB.hp})`);
    },
  },
  {
    id: 'T1-F5-04',
    tier: 1,
    feature: 'F5',
    name: 'super_horn Shockwave Radius, Push Power & Duration',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.super_horn = { radiusMult: 1.6, powerMult: 1.5, durationMult: 1.5 };

      const hBase = await createSimHarness();
      const hTuned = await createSimHarness({ abilityTuning: tunedAb });

      const copFarB = makeSyntheticCop('cb_far', hBase.sim.localPlayer.x + 24, hBase.sim.localPlayer.z);
      const copFarT = makeSyntheticCop('ct_far', hTuned.sim.localPlayer.x + 24, hTuned.sim.localPlayer.z);
      const copNearB = makeSyntheticCop('cb_near', hBase.sim.localPlayer.x + 12, hBase.sim.localPlayer.z, { type: 'tank', hp: 210, maxHp: 210 });
      const copNearT = makeSyntheticCop('ct_near', hTuned.sim.localPlayer.x + 12, hTuned.sim.localPlayer.z, { type: 'tank', hp: 210, maxHp: 210 });

      hBase.sim.localPlayer.items.heldItem = 'super_horn';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'super_horn';
      hTuned.sim.localPlayer.items.charges = 1;

      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world, cops: [copFarB, copNearB] });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world, cops: [copFarT, copNearT] });

      const swB = hBase.abilities.getProjectiles().find((p) => p.type === 'shockwave');
      const swT = hTuned.abilities.getProjectiles().find((p) => p.type === 'shockwave');
      assert.ok(swB && swT, 'Expected shockwave projectile spawned');
      assert.ok(swT.maxRadius > 24 && swT.maxRadius > swB.maxRadius * 1.4, 'super_horn radiusMult must expand maxRadius past 24m');
      assert.ok(swT.maxTtl > swB.maxTtl * 1.3, 'super_horn durationMult must extend shockwave duration');
      assert.equal(copFarB.vx, 0, 'Baseline 20m shockwave must not hit cop at 24m');
      assert.ok(Math.hypot(copFarT.vx, copFarT.vz) > 10, 'Tuned shockwave must fling cop at 24m');
      assert.ok(
        Math.hypot(copNearT.vx, copNearT.vz) > Math.hypot(copNearB.vx, copNearB.vz) * 1.25,
        'super_horn powerMult=1.5 must increase knockback force at equal 12m range'
      );
    },
  },
  {
    id: 'T1-F5-05',
    tier: 1,
    feature: 'F5',
    name: 'bomb_toss (Bob-omb) Lob Speed, Blast Radius, Power & Fuse',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.bomb_toss = { speedMult: 1.5, radiusMult: 1.6, powerMult: 1.7, fuseMult: 1.5 };

      const hBase = await createSimHarness();
      const hTuned = await createSimHarness({ abilityTuning: tunedAb });
      hBase.sim.localPlayer.items.heldItem = 'bomb_toss';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'bomb_toss';
      hTuned.sim.localPlayer.items.charges = 1;

      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });

      const bB = hBase.abilities.getProjectiles().find((p) => p.type === 'bobomb');
      const bT = hTuned.abilities.getProjectiles().find((p) => p.type === 'bobomb');
      assert.ok(bB && bT);
      assert.ok(Math.hypot(bT.vx, bT.vz) > Math.hypot(bB.vx, bB.vz) * 1.3, 'bomb_toss speedMult must increase launch velocity');
      assert.ok(bT.fuseTimer > bB.fuseTimer * 1.3, 'bomb_toss fuseMult must lengthen fuseTimer');
      assert.ok(bT.blastRadius > bB.blastRadius * 1.4, 'bomb_toss radiusMult must expand blastRadius');

      // Verify powerMult increases blast damage & fling on matched-trajectory detonation
      const abPowB = mods.config.createDefaultAbilityTuning();
      abPowB.bomb_toss = { speedMult: 1.0, radiusMult: 1.0, powerMult: 1.0, fuseMult: 0.3 };
      const abPowT = mods.config.createDefaultAbilityTuning();
      abPowT.bomb_toss = { speedMult: 1.0, radiusMult: 1.0, powerMult: 1.7, fuseMult: 0.3 };
      const hPB = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0, abilityTuning: abPowB });
      const hPT = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0, abilityTuning: abPowT });
      hPB.sim.localPlayer.x = 0; hPB.sim.localPlayer.z = 0; hPB.sim.localPlayer.angle = 0;
      hPT.sim.localPlayer.x = 0; hPT.sim.localPlayer.z = 0; hPT.sim.localPlayer.angle = 0;
      hPB.sim.localPlayer.items.heldItem = 'bomb_toss'; hPB.sim.localPlayer.items.charges = 1;
      hPT.sim.localPlayer.items.heldItem = 'bomb_toss'; hPT.sim.localPlayer.items.charges = 1;
      hPB.abilities.useHeldItem(hPB.sim.localPlayer, { world: hPB.world });
      hPT.abilities.useHeldItem(hPT.sim.localPlayer, { world: hPT.world });
      const tgtPB = makeTargetPlayer('bpb', 0, 0, 14, { hp: 200, maxHp: 200 });
      const tgtPT = makeTargetPlayer('bpt', 0, 0, 14, { hp: 200, maxHp: 200 });
      for (let i = 0; i < 30; i++) {
        hPB.abilities.updateProjectiles(1 / 60, { world: hPB.world, localPlayer: tgtPB });
        hPT.abilities.updateProjectiles(1 / 60, { world: hPT.world, localPlayer: tgtPT });
      }
      assert.ok(200 - tgtPT.hp > 200 - tgtPB.hp, `bomb_toss powerMult=1.7 must deal more blast damage (tuned=${200 - tgtPT.hp} vs base=${200 - tgtPB.hp})`);
    },
  },
  {
    id: 'T1-F5-06',
    tier: 1,
    feature: 'F5',
    name: 'tactical_nuke Drop Speed, Blast Radius, Power & Countdown',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.tactical_nuke = { speedMult: 1.8, radiusMult: 1.4, powerMult: 1.6, countdownMult: 0.6 };

      const hBase = await createSimHarness();
      const hTuned = await createSimHarness({ abilityTuning: tunedAb });
      const copB = makeSyntheticCop('ncb', 20, 20);
      const copT = makeSyntheticCop('nct', 20, 20);
      hBase.sim.localPlayer.items.heldItem = 'tactical_nuke';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'tactical_nuke';
      hTuned.sim.localPlayer.items.charges = 1;

      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world, cops: [copB] });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world, cops: [copT] });

      const nB = hBase.abilities.getProjectiles().find((p) => p.type === 'tactical_nuke');
      const nT = hTuned.abilities.getProjectiles().find((p) => p.type === 'tactical_nuke');
      assert.ok(nB && nT);
      assert.ok(nT.countdown < nB.countdown * 0.75, 'tactical_nuke countdownMult=0.6 must shorten countdown');
      assert.ok(nT.blastRadius > nB.blastRadius * 1.25, 'tactical_nuke radiusMult=1.4 must expand blastRadius');

      // Verify speedMult fall-rate delta with identical countdownMult=1.0
      const abSpd = mods.config.createDefaultAbilityTuning();
      abSpd.tactical_nuke = { speedMult: 1.8, radiusMult: 1.0, powerMult: 1.0, countdownMult: 1.0 };
      const hSpd = await createSimHarness({ abilityTuning: abSpd });
      const copS = makeSyntheticCop('ncs', 20, 20);
      hSpd.sim.localPlayer.items.heldItem = 'tactical_nuke';
      hSpd.sim.localPlayer.items.charges = 1;
      hSpd.abilities.useHeldItem(hSpd.sim.localPlayer, { world: hSpd.world, cops: [copS] });
      const nS = hSpd.abilities.getProjectiles().find((p) => p.type === 'tactical_nuke');
      for (let i = 0; i < 30; i++) {
        hBase.abilities.updateProjectiles(1 / 60, { world: hBase.world, cops: [copB] });
        hSpd.abilities.updateProjectiles(1 / 60, { world: hSpd.world, cops: [copS] });
      }
      assert.ok(nS.y < nB.y, `tactical_nuke speedMult=1.8 must drop faster than baseline (y=${nS.y.toFixed(2)} vs ${nB.y.toFixed(2)})`);

      // Verify powerMult increases collateral damage & fling
      const abPowB = mods.config.createDefaultAbilityTuning();
      abPowB.tactical_nuke = { speedMult: 1.0, radiusMult: 1.0, powerMult: 1.0, countdownMult: 0.4 };
      const abPowT = mods.config.createDefaultAbilityTuning();
      abPowT.tactical_nuke = { speedMult: 1.0, radiusMult: 1.0, powerMult: 1.6, countdownMult: 0.4 };
      const hPB = await createSimHarness({ abilityTuning: abPowB });
      const hPT = await createSimHarness({ abilityTuning: abPowT });
      const dropCopB = makeSyntheticCop('npcb', 0, 0);
      const dropCopT = makeSyntheticCop('npct', 0, 0);
      const tgtNB = makeTargetPlayer('ntb', 20, 0, 0, { hp: 200, maxHp: 200 });
      const tgtNT = makeTargetPlayer('ntt', 20, 0, 0, { hp: 200, maxHp: 200 });
      hPB.sim.localPlayer.items.heldItem = 'tactical_nuke'; hPB.sim.localPlayer.items.charges = 1;
      hPT.sim.localPlayer.items.heldItem = 'tactical_nuke'; hPT.sim.localPlayer.items.charges = 1;
      hPB.abilities.useHeldItem(hPB.sim.localPlayer, { world: hPB.world, cops: [dropCopB], remotePlayers: [tgtNB], isParty: false });
      hPT.abilities.useHeldItem(hPT.sim.localPlayer, { world: hPT.world, cops: [dropCopT], remotePlayers: [tgtNT], isParty: false });
      for (let i = 0; i < 130; i++) {
        hPB.abilities.updateProjectiles(1 / 60, { world: hPB.world, localPlayer: tgtNB, cops: [dropCopB] });
        hPT.abilities.updateProjectiles(1 / 60, { world: hPT.world, localPlayer: tgtNT, cops: [dropCopT] });
      }
      assert.ok(200 - tgtNT.hp > 200 - tgtNB.hp, `tactical_nuke powerMult=1.6 must increase collateral damage (tuned=${200 - tgtNT.hp} vs base=${200 - tgtNB.hp})`);
      assert.ok(Math.hypot(tgtNT.vx, tgtNT.vz) > Math.hypot(tgtNB.vx, tgtNB.vz), 'tactical_nuke powerMult=1.6 must increase blast fling');
    },
  },
  {
    id: 'T1-F5-07',
    tier: 1,
    feature: 'F5',
    name: 'lightning_zap Zap Radius, Power & Shrink Duration',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.lightning_zap = { radiusMult: 1.4, powerMult: 1.5, durationMult: 1.5 };

      const hBase = await createSimHarness();
      const hTuned = await createSimHarness({ abilityTuning: tunedAb });
      const copNearB = makeSyntheticCop('lcb1', hBase.sim.localPlayer.x + 15, hBase.sim.localPlayer.z);
      const copNearT = makeSyntheticCop('lct1', hTuned.sim.localPlayer.x + 15, hTuned.sim.localPlayer.z);
      const copFarB = makeSyntheticCop('lcb2', hBase.sim.localPlayer.x + 90, hBase.sim.localPlayer.z);
      const copFarT = makeSyntheticCop('lct2', hTuned.sim.localPlayer.x + 90, hTuned.sim.localPlayer.z);

      hBase.sim.localPlayer.items.heldItem = 'lightning_zap';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'lightning_zap';
      hTuned.sim.localPlayer.items.charges = 1;

      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world, cops: [copNearB, copFarB] });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world, cops: [copNearT, copFarT] });

      assert.equal(copFarB.shrunkTimer, 0, 'Baseline 75m lightning must not zap cop at 90m');
      assert.ok(copFarT.shrunkTimer > 6.5, 'Tuned radiusMult=1.4 must zap cop at 90m');
      assert.ok(copNearT.shrunkTimer > copNearB.shrunkTimer * 1.3, 'durationMult=1.5 must extend zap/shrink duration');
      assert.ok(copNearT.speedMultZap < copNearB.speedMultZap, 'powerMult=1.5 must strengthen zap slowdown');
    },
  },
  {
    id: 'T1-F5-08',
    tier: 1,
    feature: 'F5',
    name: 'sugar_rush Speed Multiplier, Power & Duration',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.sugar_rush = { speedMult: 1.4, durationMult: 1.6, powerMult: 1.5 };

      const hBase = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      const hTuned = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0, abilityTuning: tunedAb });
      hBase.sim.localPlayer.items.heldItem = 'sugar_rush';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'sugar_rush';
      hTuned.sim.localPlayer.items.charges = 1;

      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });

      assert.ok(hTuned.sim.localPlayer.sugarTimer > hBase.sim.localPlayer.sugarTimer * 1.4, 'sugar_rush durationMult must extend sugarTimer');
      assert.ok(hTuned.sim.localPlayer.speed > hBase.sim.localPlayer.speed * 1.25, 'sugar_rush speedMult must increase burst speed');

      const copB = makeSyntheticCop('sgb', hBase.sim.localPlayer.x, hBase.sim.localPlayer.z + 1.5);
      const copT = makeSyntheticCop('sgt', hTuned.sim.localPlayer.x, hTuned.sim.localPlayer.z + 1.5);
      hBase.abilities.updatePlayerItemState(hBase.sim.localPlayer, 1 / 60, { world: hBase.world, cops: [copB] });
      hTuned.abilities.updatePlayerItemState(hTuned.sim.localPlayer, 1 / 60, { world: hTuned.world, cops: [copT] });
      assert.ok(copB.wrecked && copT.wrecked, 'sugar_rush contact must wreck nearby cop');
      assert.ok(
        Math.hypot(copT.vx, copT.vy, copT.vz) > Math.hypot(copB.vx, copB.vy, copB.vz) * 1.2,
        'sugar_rush powerMult=1.5 must increase contact bowling fling'
      );
    },
  },
  {
    id: 'T1-F5-09',
    tier: 1,
    feature: 'F5',
    name: 'star_power Speed, Power & Invincibility Duration',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.star_power = { speedMult: 1.4, durationMult: 1.5, powerMult: 1.5 };

      const hBase = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      const hTuned = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0, abilityTuning: tunedAb });
      hBase.sim.localPlayer.items.heldItem = 'star_power';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'star_power';
      hTuned.sim.localPlayer.items.charges = 1;

      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });
      assert.ok(hTuned.sim.localPlayer.starTimer > hBase.sim.localPlayer.starTimer * 1.35, 'star_power durationMult must extend starTimer');

      stepSim(hBase.sim, 40, { gas: true }, 1 / 60);
      stepSim(hTuned.sim, 40, { gas: true }, 1 / 60);
      assert.ok(hTuned.sim.localPlayer.speed > hBase.sim.localPlayer.speed * 1.2, 'star_power speedMult must raise driving speed');

      const copB = makeSyntheticCop('stb', hBase.sim.localPlayer.x, hBase.sim.localPlayer.z + 1.5);
      const copT = makeSyntheticCop('stt', hTuned.sim.localPlayer.x, hTuned.sim.localPlayer.z + 1.5);
      hBase.abilities.updatePlayerItemState(hBase.sim.localPlayer, 1 / 60, { world: hBase.world, cops: [copB] });
      hTuned.abilities.updatePlayerItemState(hTuned.sim.localPlayer, 1 / 60, { world: hTuned.world, cops: [copT] });
      assert.ok(copB.wrecked && copT.wrecked, 'star_power contact must wreck nearby cop');
      assert.ok(
        Math.hypot(copT.vx, copT.vy, copT.vz) > Math.hypot(copB.vx, copB.vy, copB.vz) * 1.2,
        'star_power powerMult=1.5 must increase contact knockout fling'
      );
    },
  },
  {
    id: 'T1-F5-10',
    tier: 1,
    feature: 'F5',
    name: 'mega_giant Speed, Scale, Power & Duration',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js');
      const tunedAb = mods.config.createDefaultAbilityTuning();
      tunedAb.mega_giant = { speedMult: 1.3, scaleMult: 1.4, durationMult: 1.5, powerMult: 1.5 };

      const hBase = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0 });
      const hTuned = await createSimHarness({ civilianOnlyAi: true, trafficDensity: 0, abilityTuning: tunedAb });
      hBase.sim.localPlayer.items.heldItem = 'mega_giant';
      hBase.sim.localPlayer.items.charges = 1;
      hTuned.sim.localPlayer.items.heldItem = 'mega_giant';
      hTuned.sim.localPlayer.items.charges = 1;

      hBase.abilities.useHeldItem(hBase.sim.localPlayer, { world: hBase.world });
      hTuned.abilities.useHeldItem(hTuned.sim.localPlayer, { world: hTuned.world });
      stepSim(hBase.sim, 30, { gas: true }, 1 / 60);
      stepSim(hTuned.sim, 30, { gas: true }, 1 / 60);

      assert.ok(hTuned.sim.localPlayer.megaTimer > hBase.sim.localPlayer.megaTimer * 1.35, 'mega_giant durationMult must extend megaTimer');
      assert.ok(hTuned.sim.localPlayer.scale > hBase.sim.localPlayer.scale * 1.25, 'mega_giant scaleMult must grow player scale larger than baseline');
      assert.ok(hTuned.sim.localPlayer.speed > hBase.sim.localPlayer.speed * 1.15, 'mega_giant speedMult must raise top speed');

      const copB = makeSyntheticCop('mgb', hBase.sim.localPlayer.x, hBase.sim.localPlayer.z + 1.5);
      const copT = makeSyntheticCop('mgt', hTuned.sim.localPlayer.x, hTuned.sim.localPlayer.z + 1.5);
      hBase.abilities.updatePlayerItemState(hBase.sim.localPlayer, 1 / 60, { world: hBase.world, cops: [copB] });
      hTuned.abilities.updatePlayerItemState(hTuned.sim.localPlayer, 1 / 60, { world: hTuned.world, cops: [copT] });
      assert.ok(copB.wrecked && copT.wrecked, 'mega_giant contact must wreck nearby cop');
      assert.ok(
        Math.hypot(copT.vx, copT.vy, copT.vz) > Math.hypot(copB.vx, copB.vy, copB.vz) * 1.2,
        'mega_giant powerMult=1.5 must increase contact crush fling'
      );
    },
  },

  // ==================== F6: Destructible Buildings & Round Reset (R5) [6] ====================
  {
    id: 'T1-F6-01',
    tier: 1,
    feature: 'F6',
    name: 'Default destructibleBuildingsEnabled Is false & buildingDestructionLevel Is 1.0',
    async run() {
      const mods = await loadModules();
      const def = mods.config.createDefaultSettings();
      assertContract(Object.prototype.hasOwnProperty.call(def, 'destructibleBuildingsEnabled'), 'createDefaultSettings() missing destructibleBuildingsEnabled');
      assertContract(Object.prototype.hasOwnProperty.call(def, 'buildingDestructionLevel'), 'createDefaultSettings() missing buildingDestructionLevel');
      assert.equal(def.destructibleBuildingsEnabled, false);
      assert.equal(def.buildingDestructionLevel, 1.0);

      const w = new mods.world.World(777123, 'city', def);
      assertContract(Number.isInteger(w.resetEpoch) && w.resetEpoch >= 1, 'World must initialize resetEpoch >= 1');
      assertContract(typeof w.damageBuilding === 'function', 'World must expose damageBuilding()');
      assertContract(typeof w.getBuildingState === 'function', 'World must expose getBuildingState()');
    },
  },
  {
    id: 'T1-F6-02',
    tier: 1,
    feature: 'F6',
    name: 'Damage Building Transitions Intact -> Damaged -> Destroyed Rubble',
    async run() {
      const mods = await loadModules();
      const w = new mods.world.World(777123, 'city', {
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 1.0,
      });
      assertContract(typeof w.damageBuilding === 'function', 'World must implement damageBuilding()');
      assertContract(typeof w.getBuildingState === 'function', 'World must implement getBuildingState()');

      const [entry] = findCityBuildings(w, 1);
      assert.ok(entry, 'Expected at least 1 building in city chunks');
      const b = entry.building;

      const s0 = w.getBuildingState(b);
      assert.equal(s0.destroyed, false);
      assert.equal(s0.damageFrac, 0);

      const v0 = w.buildingVersion || 0;
      const r1 = w.damageBuilding(b, Math.max(5, Math.floor(s0.maxHp * 0.35)));
      assert.equal(r1.damaged, true);
      assert.equal(r1.destroyed, false);
      assert.ok(r1.damageFrac > 0 && r1.damageFrac < 1);
      assert.ok(w.buildingVersion > v0, 'buildingVersion must increment on damage');

      const r2 = w.damageBuilding(b, s0.maxHp * 5);
      assert.equal(r2.damaged, true);
      assert.equal(r2.destroyed, true);
      assert.equal(r2.damageFrac, 1);
      assert.equal(w.getBuildingState(b).hp, 0);
    },
  },
  {
    id: 'T1-F6-03',
    tier: 1,
    feature: 'F6',
    name: 'Destroyed Building Bypasses Collision (Drive-Through Rubble)',
    async run() {
      const mods = await loadModules();
      const w = new mods.world.World(777123, 'city', {
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 1.0,
      });
      assertContract(typeof w.damageBuilding === 'function', 'World must implement damageBuilding()');
      const [entry] = findCityBuildings(w, 1);
      const b = entry.building;
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;

      const hitBefore = w.resolveBuildingCollision({ x: cx, y: 0, z: cz, vx: 0, vz: 0, radius: 2.0 });
      assert.equal(hitBefore.hit, true, 'Intact building must block entity inside footprint');

      w.damageBuilding(b, 99999);
      const hitAfter = w.resolveBuildingCollision({ x: cx, y: 0, z: cz, vx: 0, vz: 0, radius: 2.0 });
      assert.equal(hitAfter.hit, false, 'Destroyed building rubble must bypass collision');
    },
  },
  {
    id: 'T1-F6-04',
    tier: 1,
    feature: 'F6',
    name: 'damageBuildingsInRadius & Explosion Damage Multiple Buildings',
    async run() {
      const mods = await loadModules();
      const w = new mods.world.World(777123, 'city', {
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 2.0,
      });
      assertContract(typeof w.damageBuildingsInRadius === 'function', 'World must implement damageBuildingsInRadius()');

      const entries = findCityBuildings(w, 3, [-1, 1], [-1, 1]);
      assert.ok(entries.length >= 2);
      const b0 = entries[0].building;
      const cx = (b0.minX + b0.maxX) * 0.5;
      const cz = (b0.minZ + b0.maxZ) * 0.5;

      const ab = new mods.abilities.AbilitySystem({ destructibleBuildingsEnabled: true, buildingDestructionLevel: 2.0 });
      const vBefore = w.buildingVersion || 0;
      ab.detonateExplosion(cx, 0, cz, 45, 'p1', 'Tester', null, { world: w, cops: [], traffic: [] });

      assert.ok(w.buildingVersion > vBefore, 'detonateExplosion must damage nearby destructible buildings');
      const s0 = w.getBuildingState(b0);
      assert.ok(s0.damageFrac > 0, 'Building at explosion center must be damaged/destroyed');
    },
  },
  {
    id: 'T1-F6-05',
    tier: 1,
    feature: 'F6',
    name: 'buildingDestructionLevel Scales Damage Rate Monotonically',
    async run() {
      const mods = await loadModules();
      const makeDamaged = async (lvl) => {
        const w = new mods.world.World(777123, 'city', {
          destructibleBuildingsEnabled: true,
          buildingDestructionLevel: lvl,
        });
        assertContract(typeof w.damageBuilding === 'function', 'World must implement damageBuilding()');
        const [entry] = findCityBuildings(w, 1);
        return w.damageBuilding(entry.building, 40);
      };
      const low = await makeDamaged(0.25);
      const mid = await makeDamaged(1.0);
      const high = await makeDamaged(3.0);
      assert.ok(high.damageFrac > mid.damageFrac, `Expected 3.0x damageFrac (${high.damageFrac}) > 1.0x (${mid.damageFrac})`);
      assert.ok(mid.damageFrac > low.damageFrac, `Expected 1.0x damageFrac (${mid.damageFrac}) > 0.25x (${low.damageFrac})`);
    },
  },
  {
    id: 'T1-F6-06',
    tier: 1,
    feature: 'F6',
    name: 'Round Reset Restores All Buildings & Increments resetEpoch',
    async run() {
      const mods = await loadModules();
      const w = new mods.world.World(777123, 'city', {
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 1.0,
      });
      assertContract(typeof w.damageBuilding === 'function', 'World must implement damageBuilding()');
      assertContract(Number.isInteger(w.resetEpoch), 'World must track resetEpoch');

      const [entry] = findCityBuildings(w, 1);
      const b = entry.building;
      w.damageBuilding(b, 99999);
      assert.equal(w.getBuildingState(b).destroyed, true);

      const epochBefore = w.resetEpoch;
      w.reset(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 1.0 });
      assert.equal(w.resetEpoch, epochBefore + 1, 'World.reset() must increment resetEpoch');
      assert.equal(w.getBuildingState(b).destroyed, false, 'Reset must restore destroyed buildings');
      assert.equal(w.getBuildingState(b).damageFrac, 0);

      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const hitAfter = w.resolveBuildingCollision({ x: cx, y: 0, z: cz, vx: 0, vz: 0, radius: 2.0 });
      assert.equal(hitAfter.hit, true, 'Restored building must block collision again after round reset');

      // Renderer3D static cache seedKey must track resetEpoch / buildingVersion
      const rendererJs = await readPublicText('public/js/renderer3d.js');
      assertContract(/resetEpoch/.test(rendererJs) && /buildingVersion|getBuildingState/.test(rendererJs), 'renderer3d.js must invalidate/re-render based on resetEpoch and buildingVersion');
    },
  },

  // ==================== F7: Lobby Host Sync: LAN WS & Internet MQTT (R6) [6] ====================
  {
    id: 'T1-F7-01',
    tier: 1,
    feature: 'F7',
    name: 'Shared sanitizeRoomSettingsPayload Parity Across LAN & Cloud',
    async run() {
      const mods = await loadModules();
      const sanitizePayload = requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const defAb = requireExport(mods.config, 'createDefaultAbilityTuning', 'config.js')();
      const defVt = requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js')();

      const patch = {
        civilianOnlyAi: true,
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 2.25,
        vehicleTuning: {
          ...defVt,
          cops: {
            team: { ...defVt.cops.team, hpMult: 1.5, missileReloadSec: 0.65 },
            perVehicle: { cop_tank: { speedMult: 1.35 } },
          },
        },
        abilityTuning: {
          ...defAb,
          super_horn: { radiusMult: 1.6, powerMult: 1.4, durationMult: 1.3 },
        },
      };

      const direct = sanitizePayload(mods.config.createDefaultSettings(), patch);
      assert.equal(direct.civilianOnlyAi, true);
      assert.equal(direct.destructibleBuildingsEnabled, true);
      assert.equal(direct.buildingDestructionLevel, 2.25);

      let lanSettings;
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        host.send({ type: 'create_room', profile: { name: 'Host' }, settings: patch });
        const joined = await host.waitFor((m) => m.type === 'room_joined');
        lanSettings = joined.room.settings;
      });

      let cloudSettings;
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        await host.createRoom({ name: 'Host' }, patch);
        cloudSettings = host._cloudHostRoom.settings;
      });

      assert.deepEqual(lanSettings.vehicleTuning, direct.vehicleTuning, 'LAN vehicleTuning must match shared sanitizer');
      assert.deepEqual(cloudSettings.vehicleTuning, direct.vehicleTuning, 'Cloud vehicleTuning must match shared sanitizer');
      assert.deepEqual(lanSettings.abilityTuning, direct.abilityTuning, 'LAN abilityTuning must match shared sanitizer');
      assert.deepEqual(cloudSettings.abilityTuning, direct.abilityTuning, 'Cloud abilityTuning must match shared sanitizer');
      assert.equal(lanSettings.civilianOnlyAi, true);
      assert.equal(cloudSettings.civilianOnlyAi, true);
      assert.equal(lanSettings.destructibleBuildingsEnabled, true);
      assert.equal(cloudSettings.destructibleBuildingsEnabled, true);
      assert.equal(lanSettings.buildingDestructionLevel, 2.25);
      assert.equal(cloudSettings.buildingDestructionLevel, 2.25);
    },
  },
  {
    id: 'T1-F7-02',
    tier: 1,
    feature: 'F7',
    name: 'LAN WS Host Settings Broadcast to Joined Guest',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();

        host.send({ type: 'create_room', profile: { name: 'Host' } });
        const hostJoined = await host.waitFor((m) => m.type === 'room_joined');
        const code = hostJoined.code;

        guest.send({ type: 'join_room', code, profile: { name: 'Guest' } });
        await guest.waitFor((m) => m.type === 'room_joined');
        guest.drainMessages();

        const patch = {
          civilianOnlyAi: true,
          destructibleBuildingsEnabled: true,
          buildingDestructionLevel: 2.25,
          vehicleTuning: {
            racers: { team: { hpMult: 1.45, speedMult: 1.2 }, perVehicle: {} },
            cops: { team: { missileReloadSec: 0.7 }, perVehicle: {} },
          },
          abilityTuning: {
            bomb_toss: { radiusMult: 1.5, powerMult: 1.4 },
          },
        };
        host.send({ type: 'update_room_settings', settings: patch });
        const upd = await guest.waitFor((m) => m.type === 'room_settings_updated');
        assert.equal(upd.settings.civilianOnlyAi, true);
        assert.equal(upd.settings.destructibleBuildingsEnabled, true);
        assert.equal(upd.settings.buildingDestructionLevel, 2.25);
        assert.equal(upd.settings.vehicleTuning.racers.team.hpMult, 1.45);
        assert.equal(upd.settings.abilityTuning.bomb_toss.radiusMult, 1.5);
      });
    },
  },
  {
    id: 'T1-F7-03',
    tier: 1,
    feature: 'F7',
    name: 'LAN WS match_countdown Carries Full R2–R5 Settings',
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
            destructibleBuildingsEnabled: true,
            buildingDestructionLevel: 1.75,
            vehicleTuning: { racers: { team: { hpMult: 1.3 }, perVehicle: {} }, cops: { team: {}, perVehicle: {} } },
            abilityTuning: { sugar_rush: { durationMult: 1.5 } },
          },
        });
        const joined = await host.waitFor((m) => m.type === 'room_joined');
        guest.send({ type: 'join_room', code: joined.code, profile: { name: 'Guest' } });
        await guest.waitFor((m) => m.type === 'room_joined');

        host.send({ type: 'start_match', seed: 987654 });
        const mcGuest = await guest.waitFor((m) => m.type === 'match_countdown');
        assert.equal(mcGuest.settings.civilianOnlyAi, true);
        assert.equal(mcGuest.settings.destructibleBuildingsEnabled, true);
        assert.equal(mcGuest.settings.buildingDestructionLevel, 1.75);
        assert.equal(mcGuest.settings.vehicleTuning.racers.team.hpMult, 1.3);
        assert.equal(mcGuest.settings.abilityTuning.sugar_rush.durationMult, 1.5);
      });
    },
  },
  {
    id: 'T1-F7-04',
    tier: 1,
    feature: 'F7',
    name: 'Internet Cloud MQTT Host Settings Broadcast to Guest',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();

        let guestUpd = null;
        let guestCountdown = null;
        guest.on('room_settings_updated', (m) => { guestUpd = m; });
        guest.on('match_countdown', (m) => { guestCountdown = m; });

        await host.createRoom({ name: 'CloudHost' });
        await guest.joinRoom(host.roomCode, { name: 'CloudGuest' });

        host.updateRoomSettings({
          civilianOnlyAi: true,
          destructibleBuildingsEnabled: true,
          buildingDestructionLevel: 2.5,
          vehicleTuning: { racers: { team: { hpMult: 1.4 }, perVehicle: {} }, cops: { team: { missileReloadSec: 0.5 }, perVehicle: {} } },
          abilityTuning: { tactical_nuke: { radiusMult: 1.35, countdownMult: 0.7 } },
        });

        await waitUntil(() => guestUpd !== null, 4000, 20, 'MQTT room_settings_updated');
        assert.equal(guestUpd.settings.civilianOnlyAi, true);
        assert.equal(guestUpd.settings.destructibleBuildingsEnabled, true);
        assert.equal(guestUpd.settings.buildingDestructionLevel, 2.5);
        assert.equal(guestUpd.settings.vehicleTuning.racers.team.hpMult, 1.4);
        assert.equal(guestUpd.settings.abilityTuning.tactical_nuke.radiusMult, 1.35);

        host.startMatch(555333);
        await waitUntil(() => guestCountdown !== null, 4000, 20, 'MQTT match_countdown');
        assert.equal(guestCountdown.settings.civilianOnlyAi, true);
        assert.equal(guestCountdown.settings.destructibleBuildingsEnabled, true);
      });
    },
  },
  {
    id: 'T1-F7-05',
    tier: 1,
    feature: 'F7',
    name: 'Guest Applies Host R2–R5 Settings in Simulation & main.js Wiring',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const mainJs = await readPublicText('public/js/main.js');

      assertContract(/civilianOnlyAi/.test(mainJs), 'main.js must wire civilianOnlyAi in host settings / party start');
      assertContract(/destructibleBuildingsEnabled/.test(mainJs) && /buildingDestructionLevel/.test(mainJs), 'main.js must wire destructible building settings to World / host sync');
      assertContract(/vehicleTuning/.test(mainJs) && /abilityTuning/.test(mainJs), 'main.js must apply host vehicleTuning and abilityTuning in _applyHostSettings / _beginPartyCountdown');

      // Also verify Simulation + World enforce host-synced payload directly
      const hostPatch = mods.config.sanitizeRoomSettingsPayload(mods.config.createDefaultSettings(), {
        civilianOnlyAi: true,
        destructibleBuildingsEnabled: true,
        buildingDestructionLevel: 2.0,
        vehicleTuning: { racers: { team: { hpMult: 1.5 }, perVehicle: {} }, cops: { team: {}, perVehicle: {} } },
        abilityTuning: { super_horn: { radiusMult: 1.6 } },
      });
      const { world, abilities, sim } = await createSimHarness({
        ...hostPatch,
        isParty: true,
        playerRole: 'runner',
        vehicleId: 'sedan',
      });
      assert.equal(sim.cops.length, 0);
      assert.equal(sim.localPlayer.maxHp, 150);
      assert.equal(world.options.destructibleBuildingsEnabled, true);
      assert.equal(world.options.buildingDestructionLevel, 2.0);
      assert.ok(abilities.settings.abilityTuning.super_horn.radiusMult === 1.6);
    },
  },
  {
    id: 'T1-F7-06',
    tier: 1,
    feature: 'F7',
    name: 'Multiplayer building_damage Event Syncs Building Destruction Across Peers',
    async run() {
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();
        host.send({ type: 'create_room', profile: { name: 'Host' }, settings: { destructibleBuildingsEnabled: true } });
        const joined = await host.waitFor((m) => m.type === 'room_joined');
        guest.send({ type: 'join_room', code: joined.code, profile: { name: 'Guest' } });
        await guest.waitFor((m) => m.type === 'room_joined');

        host.send({
          type: 'building_damage',
          buildingId: '0,0:b0',
          damage: 80,
          damageFrac: 0.65,
          destroyed: false,
        });
        const lanEv = await guest.waitFor((m) => m.type === 'building_damage', 2500);
        assert.equal(lanEv.buildingId, '0,0:b0');
        assert.equal(lanEv.damage, 80);
        assert.equal(lanEv.destroyed, false);
      });

      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        let cloudEv = null;
        guest.on('building_damage', (m) => { cloudEv = m; });

        await host.createRoom({ name: 'Host' }, { destructibleBuildingsEnabled: true });
        await guest.joinRoom(host.roomCode, { name: 'Guest' });
        host._sendRaw({
          type: 'building_damage',
          buildingId: '1,1:b2',
          damage: 250,
          damageFrac: 1.0,
          destroyed: true,
        });
        await waitUntil(() => cloudEv !== null, 3000, 20, 'MQTT building_damage');
        assert.equal(cloudEv.buildingId, '1,1:b2');
        assert.equal(cloudEv.destroyed, true);
      });
    },
  },
];
