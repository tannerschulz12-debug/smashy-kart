// Tier 2: Boundary, Edge & Negative-Input Cases (39 Tests across F1–F7)
import assert from 'node:assert/strict';
import {
  assertContract,
  requireExport,
  loadModules,
  readPublicText,
  extractElementBlock,
  extractMediaBlocks,
  extractCssRuleBodies,
  createSimHarness,
  stepSim,
  findCityBuildings,
  makeTargetPlayer,
  makeSyntheticCop,
  withLanServer,
  withMqttBroker,
  sleep,
  waitUntil,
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

export const TIER2_TESTS = [
  // ==================== F1 Boundaries [5] ====================
  {
    id: 'T2-F1-01',
    tier: 2,
    feature: 'F1',
    name: 'Mobile Narrow Viewport (390px) CSS Responsive Contract',
    async run() {
      const html = await readPublicText('public/index.html');
      const css = await readPublicText('public/styles.css');

      assert.ok(/<meta\s+name=["']viewport["'][^>]*width=device-width/i.test(html), 'Missing responsive viewport meta tag');
      const garage = extractElementBlock(html, 'garage-modal') || '';
      assertContract(
        /role\s*=\s*["']tablist["']|role\s*=\s*["']tab["']|data-[a-z-]*tab\s*=/i.test(garage),
        '#garage-modal must implement M2 2-tab Vehicle Editor for mobile responsive layout'
      );
      assertContract(
        /\.(?:ability[-_]?tun|vehicle[-_]?tun|tuning[-_]?(?:grid|card|panel|section|tabs)|veh[-_]?tun)/i.test(css),
        'public/styles.css must define M2 vehicle/ability tuning CSS layouts'
      );

      const mediaBlocks = extractMediaBlocks(css);
      const mobileBodies = mediaBlocks
        .filter((b) => /max-width\s*:\s*(3\d\d|4\d\d|5\d\d|6\d\d|7[0-6]\d)px/i.test(b.query))
        .map((b) => b.body)
        .join('\n');

      assert.ok(mobileBodies.includes('grid-template-columns: 1fr') || /grid-template-columns\s*:\s*1fr/i.test(mobileBodies), 'Mobile media queries must collapse split/grid layouts to 1fr');
      assert.ok(/\.world-modal-split[\s\S]*grid-template-columns\s*:\s*1fr/i.test(mobileBodies), '.world-modal-split must collapse to 1 column on mobile');
      assert.ok(/\.garage-split[\s\S]*grid-template-columns\s*:\s*1fr/i.test(mobileBodies), '.garage-split must collapse to 1 column on mobile');

      // Ensure .modal-panel and M2 tuning panels do not enforce fixed min-width > 340px
      const modalPanelRules = extractCssRuleBodies(css, '.modal-panel').map((r) => r.body).join('\n');
      const tuningRules = extractCssRuleBodies(css, 'tuning').map((r) => r.body).join('\n');
      const minW = [...(modalPanelRules + '\n' + tuningRules).matchAll(/min-width\s*:\s*(\d+)px/gi)].map((m) => Number(m[1]));
      assert.equal(minW.filter((w) => w > 340).length, 0, `Panels/tuning controls must not force min-width > 340px (found: ${minW.join(', ')})`);
    },
  },
  {
    id: 'T2-F1-02',
    tier: 2,
    feature: 'F1',
    name: 'Desktop Viewport (1280px) Modal Layout & Max-Width Contract',
    async run() {
      const css = await readPublicText('public/styles.css');
      const wideRules = extractCssRuleBodies(css, '.modal-panel.wide').map((r) => r.body).join('\n');
      const modalRules = extractCssRuleBodies(css, '.modal-panel').map((r) => r.body).join('\n');

      const maxWidths = [...wideRules.matchAll(/max-width\s*:\s*(\d+)px/gi)].map((m) => Number(m[1]));
      assert.ok(maxWidths.length > 0, '.modal-panel.wide must specify max-width');
      assert.ok(maxWidths.every((w) => w <= 1120), `.modal-panel.wide max-width must stay bounded <= 1120px, got ${maxWidths.join(', ')}`);
      assert.ok(/max-height\s*:\s*9\d?dvh/i.test(modalRules), '.modal-panel must bound max-height in dvh');
      assert.ok(/grid-template-columns\s*:\s*1fr\s+1fr/i.test(css), 'Desktop split grids must render 2 columns');
    },
  },
  {
    id: 'T2-F1-03',
    tier: 2,
    feature: 'F1',
    name: 'Preserved Legacy verify.mjs DOM IDs & Removed Slot Check',
    async run() {
      const html = await readPublicText('public/index.html');
      assert.equal(html.includes('id="hud-item-slot"'), false, 'Old single hud-item-slot must remain absent');

      const requiredTokens = [
        'SMASHY KART',
        'id="settings-modal"',
        'id="btn-use-item"',
        'id="btn-brake"',
        'id="hud-layout-editor"',
        'id="keybinds-list"',
        'id="nuke-flash"',
        'id="nuke-target-hint"',
        'id="nuke-countdown-banner"',
        'data-rpreset="nuke1000"',
        'id="chk-instant-cop-reload"',
        'id="perm-instant-cop-reload"',
        'id="fleet-missile-hint-pill"',
        'icon-180.png',
      ];
      for (const tok of requiredTokens) {
        assert.ok(html.includes(tok), `public/index.html lost verify.mjs-required token: ${tok}`);
      }
    },
  },
  {
    id: 'T2-F1-04',
    tier: 2,
    feature: 'F1',
    name: 'Invalid / Unknown Vehicle Editor Tab Selection Graceful No-Op',
    async run() {
      const html = await readPublicText('public/index.html');
      const mainJs = await readPublicText('public/js/main.js');
      const garage = extractElementBlock(html, 'garage-modal') || '';
      const hasTabs = /role\s*=\s*["']tablist["']|data-[a-z-]*tab\s*=/i.test(garage);
      assertContract(hasTabs, '#garage-modal must implement 2-tab Vehicle Editor (Racers & Cop Cars)');
      // Verify tab switcher normalizes/guards tab value to 'racers' or 'cops' rather than hiding both panes
      const hasTabGuard = /(cops|cop_cars)\s*\?\s*['"]|(===|!==)\s*['"](racers|cops)['"]/i.test(mainJs);
      assertContract(hasTabGuard, 'main.js must validate/normalize Vehicle Editor tab IDs cleanly');
    },
  },
  {
    id: 'T2-F1-05',
    tier: 2,
    feature: 'F1',
    name: 'Guest Lock Indicators on World & Vehicle Editors',
    async run() {
      const html = await readPublicText('public/index.html');
      const mainJs = await readPublicText('public/js/main.js');
      assert.ok(html.includes('world-guest-lock-note'), 'Missing #world-guest-lock-note banner');
      assert.ok(html.includes('garage-guest-lock-note'), 'Missing #garage-guest-lock-note banner');
      assert.ok(html.includes('guest-rules-banner'), 'Missing #guest-rules-banner');
      const activeMainJs = mainJs.replace(/^\s*\/\/.*$/gm, '');
      assert.ok(activeMainJs.includes('locked-ctrl'), 'main.js must apply .locked-ctrl when guest rules lock controls');

      const sliceSection = (startTok, endTok) => {
        const a = activeMainJs.indexOf(startTok);
        const b = activeMainJs.indexOf(endTok, a + 1);
        assert.ok(a >= 0 && b > a, `Missing expected method boundary: ${startTok} -> ${endTok}`);
        return activeMainJs.slice(a, b);
      };
      const garageSyncSrc = sliceSection('  _syncGarageTuningUi() {', '  _renderAbilityTuning() {');
      const abTuneSrc = sliceSection('  _updateAbilityTuningUi(', '  _renderCopVehicleGrid() {');
      const copGridSrc = sliceSection('  _renderCopVehicleGrid() {', '  _renderVehicleGrid() {');
      const vehGridSrc = sliceSection('  _renderVehicleGrid() {', '  _ensureItemWeights() {');
      const abMixerSrc = sliceSection('  _updateAbilityOddsLabels(', '  _bindSoundStudio() {');
      const worldSyncSrc = sliceSection('  _refreshAllUiFromSettings() {', '  _openLobbyModal() {');

      assert.ok(/rEl\.disabled\s*=\s*disabled/.test(garageSyncSrc), 'Garage setRange helper must assign rEl.disabled = disabled');
      assert.ok(/rEl\.disabled\s*=\s*disabled/.test(worldSyncSrc), 'World setRangeAndVal helper must assign rEl.disabled = disabled');

      // 1. World controls disabled for guests (every checkbox, preset chip, biome button, and all 6 range sliders)
      assert.ok(
        /chkAiCops\.disabled\s*=\s*guestWorldLocked/.test(worldSyncSrc) &&
          /chkCivOnly\.disabled\s*=\s*guestWorldLocked/.test(worldSyncSrc) &&
          /chkDestruct\.disabled\s*=\s*guestWorldLocked/.test(worldSyncSrc) &&
          /#building-destruction-presets[\s\S]{0,180}chip\.disabled\s*=\s*guestWorldLocked/.test(worldSyncSrc) &&
          /chkInstantReload\.disabled\s*=\s*guestWorldLocked/.test(worldSyncSrc) &&
          /chkGarageInstant\.disabled\s*=\s*guestWorldLocked/.test(worldSyncSrc) &&
          /#biome-btns\s+\.seg-btn[\s\S]{0,160}\.disabled\s*=\s*guestWorldLocked/.test(worldSyncSrc),
        'Guest mode must disable every host-controlled World toggle, preset chip, instant-reload checkbox, and biome button'
      );
      for (const rngId of [
        'rng-building-destruction',
        'rng-cop-intensity',
        'rng-start-stars',
        'rng-box-density',
        'rng-sugar-rate',
        'rng-gravity',
      ]) {
        const rngRe = new RegExp(`setRangeAndVal\\(\\s*'${rngId}'[^;]*guestWorldLocked`);
        assert.ok(rngRe.test(worldSyncSrc), `World slider ${rngId} must pass guestWorldLocked to setRangeAndVal`);
      }

      // 2. Ability tuning & drop-rate mixer controls disabled for guests (every input, toggle, chip, preset, and reset)
      assert.ok(
        /globalResetBtn\.disabled\s*=\s*isGuestLocked/.test(abTuneSrc) &&
          /sliderEl\.disabled\s*=\s*isGuestLocked/.test(abTuneSrc) &&
          /resetBtn\.disabled\s*=\s*isGuestLocked\s*\|\|\s*!isCustom/.test(abTuneSrc),
        'Guest mode must disable Ability tuning global reset, sliders, and per-card reset buttons via isGuestLocked'
      );
      assert.ok(
        /nukeDoubleChk\.disabled\s*=\s*isGuestLocked/.test(abMixerSrc) &&
          /toggleBtn\.disabled\s*=\s*isGuestLocked/.test(abMixerSrc) &&
          /controlsDisabled\s*=\s*!enabled\s*\|\|\s*isGuestLocked/.test(abMixerSrc) &&
          /sliderEl\.disabled\s*=\s*controlsDisabled/.test(abMixerSrc) &&
          /numEl\.disabled\s*=\s*controlsDisabled/.test(abMixerSrc) &&
          /chip\.disabled\s*=\s*controlsDisabled/.test(abMixerSrc) &&
          /#ability-rate-presets\s+\[data-rpreset\][\s\S]{0,180}btn\.disabled\s*=\s*isGuestLocked/.test(abMixerSrc),
        'Guest mode must disable all Ability Mixer controls (nuke double, ON/OFF pills, sliders, numeric inputs, quick chips, presets)'
      );

      // 3. Vehicle/Garage tuning & card selection controls disabled for guests (all 4 slider groups, presets, resets, and 20 role/mode/car cards)
      assert.ok(
        /racerTeamIds\[key\][\s\S]{0,300}setRange\([^;]*guestStatsLocked/.test(garageSyncSrc) &&
          /racerOvIds\[key\][\s\S]{0,320}setRange\([^;]*guestStatsLocked/.test(garageSyncSrc) &&
          /copTeamIds\[key\][\s\S]{0,300}setRange\([^;]*guestStatsLocked/.test(garageSyncSrc) &&
          /copOvIds\[key\][\s\S]{0,380}guestStatsLocked[^;]*;\s*setRange\([^;]*disabled/.test(garageSyncSrc),
        'Guest mode must pass guestStatsLocked to all 4 Garage tuning slider groups (racerTeam, racerOv, copTeam, copOv)'
      );
      assert.ok(
        /#garage-preset-btns\s+\.preset-pill[^}]*pill\.disabled\s*=\s*guestStatsLocked/.test(garageSyncSrc) &&
          /resetGarageBtn\.disabled\s*=\s*guestStatsLocked/.test(garageSyncSrc) &&
          /resetRacerOvBtn\.disabled\s*=\s*guestStatsLocked\s*\|\|\s*!racerHasOv/.test(garageSyncSrc) &&
          /resetCopTeamBtn\.disabled\s*=\s*guestStatsLocked/.test(garageSyncSrc) &&
          /resetCopOvBtn\.disabled\s*=\s*guestStatsLocked\s*\|\|\s*!copHasOv/.test(garageSyncSrc),
        'Guest mode must disable Garage preset pills and all 4 team/override reset buttons via guestStatsLocked'
      );
      assert.ok(
        /#garage-role-cards\s+\[data-role="cop"\][\s\S]{0,180}\.disabled\s*=\s*copsLocked/.test(garageSyncSrc) &&
          /#garage-mode-cards\s+\[data-mode\][\s\S]{0,120}\.disabled\s*=\s*modeLocked/.test(garageSyncSrc) &&
          /#vehicle-grid\s+\.vehicle-card[\s\S]{0,120}\.disabled\s*=\s*carLocked/.test(garageSyncSrc) &&
          /#cop-vehicle-grid\s+\.cop-vehicle-card[\s\S]{0,120}\.disabled\s*=\s*copsLocked/.test(garageSyncSrc) &&
          /card\.disabled\s*=\s*carLocked/.test(vehGridSrc) &&
          /card\.disabled\s*=\s*guestCopsBlocked/.test(copGridSrc),
        'Guest mode must set .disabled on all 20 #garage-modal role, mode, racer vehicle, and cop vehicle buttons'
      );

      // M2 new controls must participate in host-only / guest-lock gating
      assertContract(/civilianOnlyAi/.test(activeMainJs), 'main.js must wire and guest-lock civilianOnlyAi');
      assertContract(/destructibleBuildingsEnabled/.test(activeMainJs) && /buildingDestructionLevel/.test(activeMainJs), 'main.js must wire and guest-lock destructible buildings controls');
      assertContract(/abilityTuning/.test(activeMainJs) && /vehicleTuning/.test(activeMainJs), 'main.js must wire and guest-lock abilityTuning & vehicleTuning');
    },
  },

  // ==================== F2 Boundaries [6] ====================
  {
    id: 'T2-F2-01',
    tier: 2,
    feature: 'F2',
    name: 'Clamping Min, Max, NaN, Infinity, null on vehicleTuning',
    async run() {
      const mods = await loadModules();
      const sanitizeVehicleTuning = requireExport(mods.config, 'sanitizeVehicleTuning', 'config.js');
      const bounds = requireExport(mods.config, 'VEHICLE_TUNING_BOUNDS', 'config.js');

      const dirty = {
        racers: {
          team: { speedMult: -5, driftMult: 99, massMult: Number.NaN, scaleMult: Infinity, hpMult: null },
          perVehicle: {
            sedan: { speedMult: -100, driftMult: 500, hpMult: 'not-a-num' },
          },
        },
        cops: {
          team: { speedMult: 0, driftMult: 999, massMult: -1, scaleMult: NaN, hpMult: 999, missileReloadSec: -1, missileSpeedMult: 0, missileHomingMult: 'abc' },
          perVehicle: {
            cop_tank: { missileReloadSec: 999, missileSpeedMult: -9, missileHomingMult: Infinity },
          },
        },
      };

      const clean = sanitizeVehicleTuning(dirty);
      for (const k of ['speedMult', 'driftMult', 'massMult', 'scaleMult', 'hpMult']) {
        const b = bounds[k] || { min: 0.25, max: 3.0 };
        const rv = clean.racers.team[k];
        const cv = clean.cops.team[k];
        assert.ok(Number.isFinite(rv) && rv >= b.min && rv <= b.max, `racers.team.${k}=${rv} out of [${b.min}, ${b.max}]`);
        assert.ok(Number.isFinite(cv) && cv >= b.min && cv <= b.max, `cops.team.${k}=${cv} out of [${b.min}, ${b.max}]`);
      }
      for (const k of ['missileReloadSec', 'missileSpeedMult', 'missileHomingMult']) {
        const b = bounds[k] || { min: 0.05, max: 10.0 };
        const cv = clean.cops.team[k];
        assert.ok(Number.isFinite(cv) && cv >= b.min && cv <= b.max, `cops.team.${k}=${cv} out of [${b.min}, ${b.max}]`);
      }
    },
  },
  {
    id: 'T2-F2-02',
    tier: 2,
    feature: 'F2',
    name: 'Unknown vehicleId & copVehicleId Fallback in Resolver',
    async run() {
      const mods = await loadModules();
      const resolveVehicle = requireExport(mods.config, 'resolveEffectiveVehicleTuning', 'config.js');
      const s = mods.config.createDefaultSettings();

      const r1 = resolveVehicle(s, 'runner', 'ufo_99');
      const r2 = resolveVehicle(s, 'cop', 'cop_jet');
      for (const r of [r1, r2]) {
        assert.ok(r && typeof r === 'object');
        assert.ok(Number.isFinite(r.speedMult) && r.speedMult > 0);
        assert.ok(Number.isFinite(r.hpMult) && r.hpMult > 0);
        assert.ok(Number.isFinite(r.scaleMult) && r.scaleMult > 0);
      }
    },
  },
  {
    id: 'T2-F2-03',
    tier: 2,
    feature: 'F2',
    name: 'Null / Empty perVehicle Entry Inherits Team Tuning Cleanly',
    async run() {
      const mods = await loadModules();
      const resolveVehicle = requireExport(mods.config, 'resolveEffectiveVehicleTuning', 'config.js');
      const def = mods.config.createDefaultSettings();
      const settings = {
        ...def,
        vehicleTuning: {
          racers: {
            team: { speedMult: 1.25, driftMult: 1.1, massMult: 1.0, scaleMult: 1.0, hpMult: 1.3 },
            perVehicle: {
              sedan: { speedMult: null, hpMult: undefined },
            },
          },
          cops: def.vehicleTuning.cops,
        },
      };
      const res = resolveVehicle(settings, 'runner', 'sedan');
      assert.equal(res.speedMult, 1.25, 'null perVehicle.speedMult must inherit team 1.25');
      assert.equal(res.hpMult, 1.3, 'undefined perVehicle.hpMult must inherit team 1.3');
    },
  },
  {
    id: 'T2-F2-04',
    tier: 2,
    feature: 'F2',
    name: 'Minimum hpMult & scaleMult Floor Never Produces Zero/Negative HP or Radius',
    async run() {
      const mods = await loadModules();
      const bounds = requireExport(mods.config, 'VEHICLE_TUNING_BOUNDS', 'config.js');
      const minHp = bounds.hpMult?.min ?? 0.35;
      const minScale = bounds.scaleMult?.min ?? 0.5;
      const def = mods.config.createDefaultSettings();

      const { sim: sMini } = await createSimHarness({
        ...def,
        playerRole: 'runner',
        vehicleId: 'mini',
        vehicleTuning: {
          racers: { team: { speedMult: 1.0, driftMult: 1.0, massMult: 1.0, scaleMult: minScale, hpMult: minHp }, perVehicle: {} },
          cops: def.vehicleTuning.cops,
        },
      });
      assert.ok(sMini.localPlayer.maxHp >= 1 && sMini.localPlayer.hp === sMini.localPlayer.maxHp);
      assert.ok(sMini.localPlayer.radius > 0 && sMini.localPlayer.scale > 0);
      assert.equal(sMini.localPlayer.maxHp, Math.max(1, Math.round(80 * minHp)), 'mini maxHp must equal Math.round(80 * minHp)');
      assert.ok(Math.abs(sMini.localPlayer.radius - 1.7 * minScale) < 0.05, `mini radius must equal 1.7 * minScale (got ${sMini.localPlayer.radius})`);

      const { sim: sTank } = await createSimHarness({
        ...def,
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        vehicleTuning: {
          racers: def.vehicleTuning.racers,
          cops: { team: { speedMult: 1.0, driftMult: 1.0, massMult: 1.0, scaleMult: minScale, hpMult: minHp, missileReloadSec: 2.0, missileSpeedMult: 1.0, missileHomingMult: 1.0 }, perVehicle: {} },
        },
      });
      assert.ok(sTank.localPlayer.maxHp >= 1 && sTank.localPlayer.radius > 0);
      assert.equal(sTank.localPlayer.maxHp, Math.max(1, Math.round(220 * minHp)), 'cop_tank maxHp must equal Math.round(220 * minHp)');
      assert.ok(Math.abs(sTank.localPlayer.radius - 2.75 * minScale) < 0.05, `cop_tank radius must equal 2.75 * minScale (got ${sTank.localPlayer.radius})`);
    },
  },
  {
    id: 'T2-F2-05',
    tier: 2,
    feature: 'F2',
    name: 'AI Cop Craziness (copIntensity) Independence from Cop Cars Tab',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      const def = mods.config.createDefaultSettings();

      const hNorm = await createSimHarness({
        ...def,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        copIntensity: 1.5,
      });
      const hNerfedHumanCop = await createSimHarness({
        ...def,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        copIntensity: 1.5,
        vehicleTuning: {
          racers: def.vehicleTuning.racers,
          cops: {
            team: { speedMult: 0.65, driftMult: 0.65, massMult: 0.65, scaleMult: 0.7, hpMult: 0.5, missileReloadSec: 4.0, missileSpeedMult: 0.5, missileHomingMult: 0.5 },
            perVehicle: {},
          },
        },
      });
      assert.ok(hNorm.sim.cops.length >= 1 && hNerfedHumanCop.sim.cops.length >= 1);
      assert.equal(hNerfedHumanCop.sim.cops[0].maxHp, hNorm.sim.cops[0].maxHp, 'Human cop nerf must not reduce AI cop HP');
      assert.ok(Math.abs(hNerfedHumanCop.sim.cops[0].baseSpeed - hNorm.sim.cops[0].baseSpeed) < 0.01, 'Human cop nerf must not slow AI cops');

      // Also verify star-5 AI tank / heli remain governed by COP_SPECS * copIntensity
      const h5Norm = await createSimHarness({
        ...def,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        startStars: 5,
        copIntensity: 1.5,
      });
      const h5Nerfed = await createSimHarness({
        ...def,
        playerRole: 'runner',
        aiCopsEnabled: true,
        civilianOnlyAi: false,
        startStars: 5,
        copIntensity: 1.5,
        vehicleTuning: {
          racers: def.vehicleTuning.racers,
          cops: {
            team: { speedMult: 0.5, driftMult: 0.5, massMult: 0.5, scaleMult: 0.5, hpMult: 0.4, missileReloadSec: 5.0, missileSpeedMult: 0.5, missileHomingMult: 0.0 },
            perVehicle: { cop_tank: { hpMult: 0.4, speedMult: 0.5 }, cop_heli: { hpMult: 0.4, speedMult: 0.5 } },
          },
        },
      });
      stepSim(h5Norm.sim, 220, { gas: true }, 1 / 20);
      stepSim(h5Nerfed.sim, 220, { gas: true }, 1 / 20);
      const heavyN = h5Norm.sim.cops.filter((c) => c.type === 'tank' || c.type === 'heli');
      const heavyX = h5Nerfed.sim.cops.filter((c) => c.type === 'tank' || c.type === 'heli');
      assert.ok(heavyN.length >= 1 && heavyX.length >= 1, 'Expected star-5 AI tank/heli to spawn');
      for (const cn of heavyN) {
        const cx = heavyX.find((x) => x.id === cn.id);
        if (!cx) continue;
        assert.equal(cx.maxHp, cn.maxHp, `Human cop nerf must not reduce AI ${cn.type} maxHp`);
        assert.ok(Math.abs(cx.baseSpeed - cn.baseSpeed) < 0.01, `Human cop nerf must not slow AI ${cn.type}`);
        assert.ok(Math.abs(cx.mass - cn.mass) < 0.01, `Human cop nerf must not change AI ${cn.type} mass`);
        assert.ok(Math.abs(cx.radius - cn.radius) < 0.01, `Human cop nerf must not change AI ${cn.type} radius`);
      }
    },
  },
  {
    id: 'T2-F2-06',
    tier: 2,
    feature: 'F2',
    name: 'lockStats: true vs lockStats: false Interaction in Resolver',
    async run() {
      const mods = await loadModules();
      const resolveVehicle = requireExport(mods.config, 'resolveEffectiveVehicleTuning', 'config.js');
      const def = mods.config.createDefaultSettings();

      const lockedSettings = {
        ...def,
        isParty: true,
        speedMult: 1.55,
        lobbyRules: { ...def.lobbyRules, lockStats: true, universalSpeedMult: 1.15 },
        vehicleTuning: {
          racers: { team: { speedMult: 1.15, driftMult: 1.0, massMult: 1.0, scaleMult: 1.0, hpMult: 1.2 }, perVehicle: {} },
          cops: def.vehicleTuning.cops,
        },
      };
      const unlockedSettings = {
        ...lockedSettings,
        lobbyRules: { ...def.lobbyRules, lockStats: false, universalSpeedMult: 1.0 },
        vehicleTuning: {
          racers: { team: { speedMult: 1.4, driftMult: 1.0, massMult: 1.0, scaleMult: 1.0, hpMult: 1.5 }, perVehicle: {} },
          cops: def.vehicleTuning.cops,
        },
      };
      const resLocked = resolveVehicle(lockedSettings, 'runner', 'sedan');
      const resUnlocked = resolveVehicle(unlockedSettings, 'runner', 'sedan');
      assert.ok(resLocked.speedMult <= 1.2, `lockStats: true must enforce host universal/team speed (got ${resLocked.speedMult})`);
      assert.ok(resUnlocked.speedMult >= 1.35, `lockStats: false must preserve custom tuning (got ${resUnlocked.speedMult})`);
    },
  },

  // ==================== F3 Boundaries [5] ====================
  {
    id: 'T2-F3-01',
    tier: 2,
    feature: 'F3',
    name: 'civilianOnlyAi: true Overrides aiCopsEnabled: true & startStars: 5',
    async run() {
      const { sim } = await createSimHarness({
        playerRole: 'runner',
        civilianOnlyAi: true,
        aiCopsEnabled: true,
        startStars: 5,
      });
      const evs = stepSim(sim, 360, { gas: true }, 1 / 20);
      assert.equal(sim.cops.length, 0);
      assert.equal(sim.wantedStars, 0);
      assert.equal(evs.filter((e) => e.type === 'star_up').length, 0);
    },
  },
  {
    id: 'T2-F3-02',
    tier: 2,
    feature: 'F3',
    name: 'civilianOnlyAi: true + trafficDensity: 0 Spawns Zero AI Entities',
    async run() {
      const { sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      stepSim(sim, 100, { gas: true }, 1 / 60);
      assert.equal(sim.cops.length, 0);
      assert.equal(sim.traffic.length, 0);
    },
  },
  {
    id: 'T2-F3-03',
    tier: 2,
    feature: 'F3',
    name: 'Live Toggle civilianOnlyAi: true Mid-Match Purges Active AI Cops & Outlaws',
    async run() {
      const mods = await loadModules();
      assertContract(Object.prototype.hasOwnProperty.call(mods.config.createDefaultSettings(), 'civilianOnlyAi'), 'config missing civilianOnlyAi');
      const { sim } = await createSimHarness({
        playerRole: 'runner',
        civilianOnlyAi: false,
        aiCopsEnabled: true,
        trafficDensity: 1.0,
      });
      stepSim(sim, 60, { gas: true }, 1 / 60);
      assert.ok(sim.cops.length > 0, 'Expected AI cops active before toggle');

      sim.updateSettings({ civilianOnlyAi: true });
      stepSim(sim, 2, { gas: true }, 1 / 60);
      assert.equal(sim.cops.length, 0, 'Toggling civilianOnlyAi: true mid-match must clear active AI cops');
      assert.equal(sim.wantedStars, 0);
      assert.ok(sim.traffic.every((c) => !c.isOutlaw), 'No outlaw racers may remain after civilianOnlyAi toggle');
    },
  },
  {
    id: 'T2-F3-04',
    tier: 2,
    feature: 'F3',
    name: 'Switching civilianOnlyAi Back to false Resumes Normal AI Spawns',
    async run() {
      const { sim, settings } = await createSimHarness({
        playerRole: 'runner',
        civilianOnlyAi: true,
        aiCopsEnabled: true,
      });
      assert.equal(sim.cops.length, 0);

      sim.resetRun(777123, { ...settings, civilianOnlyAi: false, aiCopsEnabled: true });
      stepSim(sim, 30, { gas: true }, 1 / 60);
      assert.ok(sim.cops.length > 0, 'Disabling civilianOnlyAi must resume AI police spawns');
    },
  },
  {
    id: 'T2-F3-05',
    tier: 2,
    feature: 'F3',
    name: 'civilianOnlyAi & Boolean Toggle Sanitization Edge Cases (0, 1, "false", "0", null)',
    async run() {
      const mods = await loadModules();
      const sanitizePayload = requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const base = mods.config.createDefaultSettings();

      for (const field of ['civilianOnlyAi', 'destructibleBuildingsEnabled']) {
        assert.strictEqual(sanitizePayload(base, { [field]: 0 })[field], false, `${field}: 0 -> false`);
        assert.strictEqual(sanitizePayload(base, { [field]: 1 })[field], true, `${field}: 1 -> true`);
        assert.strictEqual(sanitizePayload(base, { [field]: 'false' })[field], false, `${field}: 'false' must sanitize to false`);
        assert.strictEqual(sanitizePayload(base, { [field]: '0' })[field], false, `${field}: '0' must sanitize to false`);
        assert.strictEqual(sanitizePayload(base, { [field]: 'true' })[field], true, `${field}: 'true' -> true`);
        assert.strictEqual(sanitizePayload(base, { [field]: '1' })[field], true, `${field}: '1' -> true`);
        assert.strictEqual(sanitizePayload(base, { [field]: null })[field], false, `${field}: null -> false`);
        assert.strictEqual(sanitizePayload(base, { [field]: undefined })[field], false, `${field}: undefined -> false`);
        assert.strictEqual(sanitizePayload(base, { [field]: true })[field], true, `${field}: true -> true`);
        assert.strictEqual(sanitizePayload(base, { [field]: false })[field], false, `${field}: false -> false`);
      }
    },
  },

  // ==================== F4 Boundaries [6] ====================
  {
    id: 'T2-F4-01',
    tier: 2,
    feature: 'F4',
    name: 'Unlimited Missiles: 60+ Rapid-Tap Burst Without Any 48/96 Cap Eviction',
    async run() {
      const mods = await loadModules();
      const resolveAbility = requireExport(mods.config, 'resolveEffectiveAbilityTuning', 'config.js');
      const { settings, world, abilities, sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        instantCopMissileReload: true,
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      assert.notEqual(resolveAbility(settings, 'cop_missile').unlimitedActive, false, 'cop_missile.unlimitedActive must default to enabled (not false)');
      sim.localPlayer.x = 0;
      sim.localPlayer.z = 0;

      const firedIds = [];
      for (let i = 0; i < 65; i++) {
        const res = abilities.fireCopMissile(sim.localPlayer, { world });
        assert.equal(res.fired, true, `Rapid tap #${i + 1} failed to fire`);
        firedIds.push(res.projectile.id);
      }
      // Step 0.2s unobstructed flight
      for (let f = 0; f < 12; f++) {
        abilities.updateProjectiles(1 / 60, { world, localPlayer: sim.localPlayer });
      }
      const aliveMissiles = abilities.getProjectiles().filter((p) => p.type === 'cop_missile');
      assert.equal(aliveMissiles.length, 65, `Expected all 65 unlimited cop missiles airborne after 0.2s with NO cap eviction, got ${aliveMissiles.length}`);
      const aliveIds = new Set(aliveMissiles.map((p) => p.id));
      for (const id of firedIds) {
        assert.ok(aliveIds.has(id), `Missile id=${id} was evicted mid-flight by a cap`);
      }
    },
  },
  {
    id: 'T2-F4-02',
    tier: 2,
    feature: 'F4',
    name: 'Max Scale (1.65x) + Max Speed Forward Fire Clears Hitbox Without Self-Hit',
    async run() {
      const mods = await loadModules();
      requireExport(mods.models, 'getCopWeaponMuzzleLocalOffset', 'models.js');
      const def = mods.config.createDefaultSettings();

      for (const copId of ['cop_tank', 'cop_heli']) {
        const { world, abilities, sim } = await createSimHarness({
          ...def,
          playerRole: 'cop',
          copVehicleId: copId,
          instantCopMissileReload: true,
          civilianOnlyAi: true,
          trafficDensity: 0,
          vehicleTuning: {
            racers: def.vehicleTuning.racers,
            cops: { team: { ...def.vehicleTuning.cops.team, scaleMult: 1.65, speedMult: 1.6 }, perVehicle: {} },
          },
        });
        const lp = sim.localPlayer;
        lp.x = 0;
        lp.z = 0;
        lp.angle = 0;
        lp.turretAngle = 0;
        lp.vz = lp.baseSpeed;
        const hpBefore = lp.hp;

        const res = abilities.fireCopMissile(lp, { world });
        assert.equal(res.fired, true);
        const spawnDist = Math.hypot(res.projectile.x - lp.x, res.projectile.z - lp.z);
        assert.ok(spawnDist > lp.radius, `${copId} scaled muzzle spawn (${spawnDist.toFixed(2)}) must clear scaled radius (${lp.radius.toFixed(2)})`);

        const evs = stepSim(sim, 10, { gas: true }, 1 / 60);
        assert.equal(evs.filter((e) => e.type === 'explosion').length, 0, `${copId}: must not self-detonate on launch`);
        assert.equal(lp.hp, hpBefore);
      }
    },
  },
  {
    id: 'T2-F4-03',
    tier: 2,
    feature: 'F4',
    name: 'Tank Turret Rotated 90° & 180° Spawn Alignment',
    async run() {
      const mods = await loadModules();
      requireExport(mods.models, 'getCopWeaponMuzzleLocalOffset', 'models.js');
      const { world, abilities, sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        instantCopMissileReload: true,
      });
      const lp = sim.localPlayer;
      lp.x = 0;
      lp.z = 0;
      lp.angle = 0;

      for (const turAng of [Math.PI / 2, Math.PI]) {
        lp.turretAngle = turAng;
        const res = abilities.fireCopMissile(lp, { world });
        assert.equal(res.fired, true);
        const p = res.projectile;
        const dx = p.x - lp.x;
        const dz = p.z - lp.z;
        const len = Math.hypot(dx, dz) || 1;
        const fx = Math.sin(turAng);
        const fz = Math.cos(turAng);
        const posDot = (dx / len) * fx + (dz / len) * fz;
        const velLen = Math.hypot(p.vx, p.vz) || 1;
        const velDot = (p.vx / velLen) * fx + (p.vz / velLen) * fz;
        assert.ok(posDot > 0.98, `Tank spawn offset must align with turretAngle=${turAng.toFixed(2)}, dot=${posDot.toFixed(3)}`);
        assert.ok(velDot > 0.98, `Tank velocity must align with turretAngle=${turAng.toFixed(2)}, dot=${velDot.toFixed(3)}`);
      }
    },
  },
  {
    id: 'T2-F4-04',
    tier: 2,
    feature: 'F4',
    name: 'Mid-Cooldown Tap Rejection with Custom missileReloadSec',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'createDefaultVehicleTuning', 'config.js');
      const def = mods.config.createDefaultSettings();

      const { world, abilities, sim } = await createSimHarness({
        ...def,
        playerRole: 'cop',
        copVehicleId: 'cop_tank',
        instantCopMissileReload: false,
        vehicleTuning: {
          racers: def.vehicleTuning.racers,
          cops: { team: { ...def.vehicleTuning.cops.team }, perVehicle: { cop_tank: { missileReloadSec: 1.2 } } },
        },
      });
      const lp = sim.localPlayer;
      const r1 = abilities.fireCopMissile(lp, { world });
      assert.equal(r1.fired, true);
      assert.ok(Math.abs(lp.copMissileCooldown - 1.2) < 0.02);

      // Step 0.6s -> still on cooldown
      for (let i = 0; i < 36; i++) abilities.updatePlayerItemState(lp, 1 / 60, { world });
      const r2 = abilities.fireCopMissile(lp, { world });
      assert.equal(r2.used, false);
      assert.equal(r2.fired, false);

      // Step another 0.65s -> total 1.25s, ready again
      for (let i = 0; i < 39; i++) abilities.updatePlayerItemState(lp, 1 / 60, { world });
      const r3 = abilities.fireCopMissile(lp, { world });
      assert.equal(r3.fired, true);
    },
  },
  {
    id: 'T2-F4-05',
    tier: 2,
    feature: 'F4',
    name: 'Ground Cop Units (cop_cruiser, cop_swat) Rapid-Tap Stays Siren Surge',
    async run() {
      for (const copId of ['cop_cruiser', 'cop_swat']) {
        const { world, abilities, sim } = await createSimHarness({
          playerRole: 'cop',
          copVehicleId: copId,
          instantCopMissileReload: true,
        });
        const r1 = abilities.fireCopMissile(sim.localPlayer, { world });
        assert.equal(r1.used, true);
        assert.equal(r1.fired, false);
        assert.equal(r1.abilityId, 'cop_siren_surge');

        for (let i = 0; i < 4; i++) {
          const rNext = abilities.fireCopMissile(sim.localPlayer, { world });
          assert.equal(rNext.used, false, `${copId}: must enforce cooldown even when instantCopMissileReload=true`);
        }
        assert.equal(abilities.getProjectiles().filter((p) => p.type === 'cop_missile').length, 0);
      }
    },
  },
  {
    id: 'T2-F4-06',
    tier: 2,
    feature: 'F4',
    name: 'Projectile Saturation (> 96 Projectiles) Preserves All Old & New Cop Missiles Without Cap Eviction',
    async run() {
      const { world, abilities, sim } = await createSimHarness({
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        instantCopMissileReload: true,
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      // Pre-fill 90 banana hazards + 6 older missiles (= 96 total)
      for (let i = 0; i < 90; i++) {
        abilities._spawnBanana({ ownerId: 'npc', ownerName: 'NPC', x: 500 + i, y: 1, z: 500 });
      }
      const oldMissileIds = [];
      for (let i = 0; i < 6; i++) {
        const res = abilities.fireCopMissile(sim.localPlayer, { world });
        assert.equal(res.fired, true);
        oldMissileIds.push(res.projectile.id);
      }
      assert.equal(abilities.getProjectiles().length, 96, 'Pre-fill must reach 96 active projectiles');

      // Fire 10 more cop missiles (106 total > 96): ZERO eviction allowed
      const newMissileIds = [];
      for (let i = 0; i < 10; i++) {
        const res = abilities.fireCopMissile(sim.localPlayer, { world });
        assert.equal(res.fired, true);
        newMissileIds.push(res.projectile.id);
      }
      const allProjectiles = abilities.getProjectiles();
      assert.equal(allProjectiles.length, 106, `Expected all 106 projectiles active without 96-cap splicing, got ${allProjectiles.length}`);
      const currentIds = new Set(allProjectiles.map((p) => p.id));
      for (const id of [...oldMissileIds, ...newMissileIds]) {
        assert.ok(currentIds.has(id), `cop_missile id=${id} must not be evicted past 96 total projectiles`);
      }
    },
  },

  // ==================== F5 Boundaries [6] ====================
  {
    id: 'T2-F5-01',
    tier: 2,
    feature: 'F5',
    name: 'Clamping Min, Max, NaN, Negative, null on All 9 abilityTuning Entries',
    async run() {
      const mods = await loadModules();
      const sanitizeAbilityTuning = requireExport(mods.config, 'sanitizeAbilityTuning', 'config.js');
      const defs = requireExport(mods.config, 'ABILITY_TUNING_DEFS', 'config.js');

      const dirty = {};
      for (const abId of REQUIRED_9_ABILITIES) {
        dirty[abId] = {
          speedMult: -10,
          homingMult: 999,
          radiusMult: Number.NaN,
          powerMult: null,
          durationMult: 0,
          fuseMult: -5,
          countdownMult: Infinity,
          scaleMult: 99,
          reloadSec: -1,
        };
      }
      const clean = sanitizeAbilityTuning(dirty);
      for (const abId of REQUIRED_9_ABILITIES) {
        const schema = defs[abId];
        assert.ok(clean[abId], `Missing sanitized entry for ${abId}`);
        let checkedCount = 0;
        for (const [k, bounds] of Object.entries(schema?.fields || {})) {
          if (!bounds || typeof bounds !== 'object') continue;
          if (bounds.type === 'boolean') {
            assert.equal(typeof clean[abId][k], 'boolean', `${abId}.${k} must be boolean`);
            checkedCount++;
            continue;
          }
          if (!('min' in bounds)) continue;
          const v = clean[abId][k];
          assert.ok(Number.isFinite(v) && v >= bounds.min && v <= bounds.max, `${abId}.${k}=${v} out of [${bounds.min}, ${bounds.max}]`);
          checkedCount++;
        }
        assert.ok(checkedCount > 0, `T2-F5-01 must check >0 fields for ${abId} (checked ${checkedCount})`);
      }
    },
  },
  {
    id: 'T2-F5-02',
    tier: 2,
    feature: 'F5',
    name: 'Unknown abilityId in resolveEffectiveAbilityTuning',
    async run() {
      const mods = await loadModules();
      const resolveAbility = requireExport(mods.config, 'resolveEffectiveAbilityTuning', 'config.js');
      const s = mods.config.createDefaultSettings();
      const res = resolveAbility(s, 'blue_shell_invalid');
      assert.ok(res === null || (typeof res === 'object' && !Number.isNaN(res.speedMult ?? 1)));
    },
  },
  {
    id: 'T2-F5-03',
    tier: 2,
    feature: 'F5',
    name: 'Minimum Bound durationMult & radiusMult Zero-Division Safety',
    async run() {
      const mods = await loadModules();
      const defs = requireExport(mods.config, 'ABILITY_TUNING_DEFS', 'config.js');
      const sanitizeAbilityTuning = requireExport(mods.config, 'sanitizeAbilityTuning', 'config.js');

      const minConfig = {};
      for (const abId of REQUIRED_9_ABILITIES) {
        minConfig[abId] = {};
        let fieldCount = 0;
        for (const [k, b] of Object.entries(defs[abId]?.fields || {})) {
          if (b && typeof b === 'object' && 'min' in b) {
            minConfig[abId][k] = b.min;
            fieldCount++;
          } else if (b && typeof b === 'object' && b.type === 'boolean') {
            minConfig[abId][k] = b.default ?? true;
            fieldCount++;
          }
        }
        assert.ok(fieldCount > 0, `T2-F5-03 must populate >0 minimum fields for ${abId}`);
      }
      const sanitized = sanitizeAbilityTuning(minConfig);
      const { world, abilities, sim } = await createSimHarness({
        abilityTuning: sanitized,
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const cop = makeSyntheticCop('mc1', 15, 15);
      const rival = makeTargetPlayer('mr1', 25, 0, 25);

      for (const abId of REQUIRED_9_ABILITIES) {
        if (abId === 'cop_missile') {
          sim.localPlayer.playerRole = 'cop';
          sim.localPlayer.copVehicleId = 'cop_tank';
          sim.localPlayer.copMissileCooldown = 0;
          abilities.fireCopMissile(sim.localPlayer, { world, cops: [cop], remotePlayers: [rival] });
          sim.localPlayer.playerRole = 'runner';
        } else {
          sim.localPlayer.items.heldItem = abId;
          sim.localPlayer.items.charges = 1;
          abilities.useHeldItem(sim.localPlayer, { world, cops: [cop], remotePlayers: [rival] });
        }
      }

      for (let i = 0; i < 20; i++) {
        abilities.updatePlayerItemState(sim.localPlayer, 1 / 60, { world, cops: [cop], remotePlayers: [rival] });
        abilities.updateProjectiles(1 / 60, { world, localPlayer: sim.localPlayer, cops: [cop], remotePlayers: [rival] });
      }
      for (const p of abilities.getProjectiles()) {
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), `NaN position in ${p.type}`);
      }
      assert.ok(Number.isFinite(sim.localPlayer.scale) && sim.localPlayer.scale > 0);
    },
  },
  {
    id: 'T2-F5-04',
    tier: 2,
    feature: 'F5',
    name: 'cop_missile Merge Order Between abilityTuning and vehicleTuning.cops',
    async run() {
      const mods = await loadModules();
      const resolveAbility = requireExport(mods.config, 'resolveEffectiveAbilityTuning', 'config.js');
      const def = mods.config.createDefaultSettings();

      const settings = {
        ...def,
        playerRole: 'cop',
        copVehicleId: 'cop_heli',
        instantCopMissileReload: true,
        abilityTuning: {
          ...def.abilityTuning,
          cop_missile: { ...def.abilityTuning.cop_missile, speedMult: 1.2 },
        },
        vehicleTuning: {
          ...def.vehicleTuning,
          cops: {
            ...def.vehicleTuning.cops,
            perVehicle: { cop_heli: { missileSpeedMult: 1.3 } },
          },
        },
      };
      const resolved = resolveAbility(settings, 'cop_missile', 'cop_heli');
      assert.ok(resolved.speedMult > 1.2, `Expected resolved cop_missile speedMult to incorporate cop_heli missileSpeedMult=1.3 (got ${resolved.speedMult})`);

      const { world, abilities, sim } = await createSimHarness(settings);
      const res = abilities.fireCopMissile(sim.localPlayer, { world });
      assert.equal(res.fired, true);
      assert.ok(Math.abs(res.projectile.speed - Math.round(mods.abilities.COP_MISSILE_SPEED * resolved.speedMult)) <= 2, 'AbilitySystem must use exact resolved speedMult');
    },
  },
  {
    id: 'T2-F5-05',
    tier: 2,
    feature: 'F5',
    name: 'Disabled Ability Never Rolled Even at 1000% Drop Weight',
    async run() {
      const mods = await loadModules();
      const def = mods.config.createDefaultSettings();
      def.enabledItems.tactical_nuke = false;
      def.itemWeights.tactical_nuke = 1000;

      const odds = mods.config.computeAbilityDropOdds(def.enabledItems, def.itemWeights);
      assert.equal(odds.tactical_nuke, 0);

      const ab = new mods.abilities.AbilitySystem(def);
      const enabled = ab.getEnabledAbilities();
      assert.equal(enabled.some((a) => a.id === 'tactical_nuke'), false);
      for (let i = 0; i < 100; i++) {
        const picked = ab._pickWeightedAbility(enabled, 1.0, { playerKills: 5 });
        assert.notEqual(picked?.id, 'tactical_nuke');
      }
    },
  },
  {
    id: 'T2-F5-06',
    tier: 2,
    feature: 'F5',
    name: 'Maximum speedMult on homing_rocket Clears Owner Hitbox Cleanly',
    async run() {
      const mods = await loadModules();
      const defs = requireExport(mods.config, 'ABILITY_TUNING_DEFS', 'config.js');
      const maxSpeed = defs.homing_rocket?.fields?.speedMult?.max ?? 2.5;
      const def = mods.config.createDefaultSettings();
      def.abilityTuning.homing_rocket = { ...def.abilityTuning.homing_rocket, speedMult: maxSpeed };

      const { world, abilities, sim } = await createSimHarness({
        ...def,
        civilianOnlyAi: true,
        trafficDensity: 0,
      });
      const lp = sim.localPlayer;
      lp.x = 0;
      lp.z = 0;
      lp.vz = 50;
      lp.items.heldItem = 'homing_rocket';
      lp.items.charges = 1;
      const hpBefore = lp.hp;

      const res = abilities.useHeldItem(lp, { world });
      assert.equal(res.used, true);
      const rockets = abilities.getProjectiles().filter((p) => p.type === 'rpg_rocket');
      assert.equal(rockets.length, 2);

      const evs = stepSim(sim, 10, { gas: true }, 1 / 60);
      assert.equal(evs.filter((e) => e.type === 'explosion').length, 0);
      assert.equal(lp.hp, hpBefore);
      assert.equal(abilities.getProjectiles().filter((p) => p.type === 'rpg_rocket').length, 2);
    },
  },

  // ==================== F6 Boundaries [5] ====================
  {
    id: 'T2-F6-01',
    tier: 2,
    feature: 'F6',
    name: 'destructibleBuildingsEnabled: false Blocks All Building Damage',
    async run() {
      const mods = await loadModules();
      const w = new mods.world.World(777123, 'city', { destructibleBuildingsEnabled: false, buildingDestructionLevel: 3.0 });
      assertContract(typeof w.damageBuilding === 'function', 'World missing damageBuilding()');
      assertContract(typeof w.damageBuildingsInRadius === 'function', 'World missing damageBuildingsInRadius()');

      const [entry] = findCityBuildings(w, 1);
      const b = entry.building;
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;

      const r1 = w.damageBuilding(b, 5000);
      assert.equal(r1.damaged, false);
      const r2 = w.damageBuildingsInRadius(cx, 0, cz, 50, 5000);
      assert.deepEqual(r2, []);
      assert.equal(w.getBuildingState(b).destroyed, false);
      assert.equal(w.resolveBuildingCollision({ x: cx, y: 0, z: cz, vx: 0, vz: 0, radius: 2.0 }).hit, true);
    },
  },
  {
    id: 'T2-F6-02',
    tier: 2,
    feature: 'F6',
    name: 'buildingDestructionLevel Clamping (0, -5, 999, NaN, null)',
    async run() {
      const mods = await loadModules();
      const sanitizePayload = requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const base = mods.config.createDefaultSettings();

      assert.equal(sanitizePayload(base, { buildingDestructionLevel: 0 }).buildingDestructionLevel, 0.25);
      assert.equal(sanitizePayload(base, { buildingDestructionLevel: -5 }).buildingDestructionLevel, 0.25);
      assert.equal(sanitizePayload(base, { buildingDestructionLevel: 999 }).buildingDestructionLevel, 3.0);
      assert.equal(sanitizePayload(base, { buildingDestructionLevel: Number.NaN }).buildingDestructionLevel, 1.0);
      assert.equal(sanitizePayload(base, { buildingDestructionLevel: null }).buildingDestructionLevel, 1.0);

      const wLow = new mods.world.World(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: -9 });
      const wHigh = new mods.world.World(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 999 });
      assert.equal(wLow.options.buildingDestructionLevel, 0.25);
      assert.equal(wHigh.options.buildingDestructionLevel, 3.0);
    },
  },
  {
    id: 'T2-F6-03',
    tier: 2,
    feature: 'F6',
    name: 'Chunk Eviction (>260 Chunks) & Reload Preserves Building Damage & Rubble',
    async run() {
      const mods = await loadModules();
      const w = new mods.world.World(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 1.0 });
      assertContract(typeof w.damageBuilding === 'function', 'World missing damageBuilding()');

      const entries = findCityBuildings(w, 2, [0, 2], [0, 2]);
      assert.ok(entries.length >= 2);
      const bPartial = entries[0].building;
      const bDestroyed = entries[1].building;

      const s0 = w.getBuildingState(bPartial);
      const rPartial = w.damageBuilding(bPartial, Math.max(5, Math.floor(s0.maxHp * 0.4)));
      const rDestroyed = w.damageBuilding(bDestroyed, 99999);
      assert.equal(rDestroyed.destroyed, true);

      // Force >260 chunk evictions across distant map coordinates
      for (let gx = -38; gx <= 38; gx += 6) {
        for (let gz = -38; gz <= 38; gz += 6) {
          if (Math.abs(gx) <= 4 && Math.abs(gz) <= 4) continue;
          w.getVisibleChunks(gx * 60, gz * 60);
        }
      }

      // Return to original region and verify persistence
      w.getVisibleChunks(bPartial.x, bPartial.z);
      const stP = w.getBuildingState(bPartial);
      const stD = w.getBuildingState(bDestroyed);
      assert.ok(Math.abs(stP.damageFrac - rPartial.damageFrac) < 0.001, 'Partial building damage must survive chunk eviction');
      assert.equal(stD.destroyed, true, 'Destroyed rubble state must survive chunk eviction');

      const cxD = (bDestroyed.minX + bDestroyed.maxX) * 0.5;
      const czD = (bDestroyed.minZ + bDestroyed.maxZ) * 0.5;
      assert.equal(w.resolveBuildingCollision({ x: cxD, y: 0, z: czD, vx: 0, vz: 0, radius: 2.0 }).hit, false);
    },
  },
  {
    id: 'T2-F6-04',
    tier: 2,
    feature: 'F6',
    name: 'Unknown / Null Building ID in damageBuilding',
    async run() {
      const mods = await loadModules();
      const w = new mods.world.World(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 1.0 });
      assertContract(typeof w.damageBuilding === 'function', 'World missing damageBuilding()');
      const v0 = w.buildingVersion || 0;
      assert.equal(w.damageBuilding(null, 100).damaged, false);
      assert.equal(w.damageBuilding('nonexistent:b99', 100).damaged, false);
      assert.equal(w.buildingVersion || 0, v0);
    },
  },
  {
    id: 'T2-F6-05',
    tier: 2,
    feature: 'F6',
    name: 'Adjacent Intact Building Still Solid When Neighboring Building Destroyed',
    async run() {
      const mods = await loadModules();
      const w = new mods.world.World(777123, 'city', { destructibleBuildingsEnabled: true, buildingDestructionLevel: 1.0 });
      assertContract(typeof w.damageBuilding === 'function', 'World missing damageBuilding()');

      const entries = findCityBuildings(w, 2);
      assert.ok(entries.length >= 2);
      const bA = entries[0].building;
      const bB = entries[1].building;
      w.damageBuilding(bA, 99999);

      const ax = (bA.minX + bA.maxX) * 0.5;
      const az = (bA.minZ + bA.maxZ) * 0.5;
      const bx = (bB.minX + bB.maxX) * 0.5;
      const bz = (bB.minZ + bB.maxZ) * 0.5;
      assert.equal(w.resolveBuildingCollision({ x: ax, y: 0, z: az, vx: 0, vz: 0, radius: 1.5 }).hit, false);
      assert.equal(w.resolveBuildingCollision({ x: bx, y: 0, z: bz, vx: 0, vz: 0, radius: 1.5 }).hit, true);
    },
  },

  // ==================== F7 Boundaries [6] ====================
  {
    id: 'T2-F7-01',
    tier: 2,
    feature: 'F7',
    name: 'Non-Host Guest Cannot Override Host Room Settings (LAN WS)',
    async run() {
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();

        host.send({ type: 'create_room', profile: { name: 'Host' } });
        const joined = await host.waitFor((m) => m.type === 'room_joined');
        guest.send({ type: 'join_room', code: joined.code, profile: { name: 'Guest' } });
        await guest.waitFor((m) => m.type === 'room_joined');

        guest.send({ type: 'update_room_settings', settings: { civilianOnlyAi: true, destructibleBuildingsEnabled: true } });
        const err = await guest.waitFor((m) => m.type === 'error');
        assert.equal(err.code, 'NOT_HOST');
      });
    },
  },
  {
    id: 'T2-F7-02',
    tier: 2,
    feature: 'F7',
    name: 'Non-Host Guest Spoofed Settings Update Ignored (Cloud MQTT)',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        await host.createRoom({ name: 'Host' });
        await guest.joinRoom(host.roomCode, { name: 'Guest' });

        // Guest sends unauthorized c2h update_room_settings
        const topic = `smashykart/v2/room/${host.roomCode}`;
        broker.publishRaw(topic, {
          env: 'c2h',
          from: guest.playerId,
          cmd: { type: 'update_room_settings', settings: { civilianOnlyAi: true, destructibleBuildingsEnabled: true } },
        });
        // Rogue third-party forged h2c packet with wrong from
        broker.publishRaw(topic, {
          env: 'h2c',
          from: 'rogue_attacker',
          msg: { type: 'room_settings_updated', settings: { civilianOnlyAi: true, destructibleBuildingsEnabled: true } },
        });

        await sleep(180);
        assert.equal(host._cloudHostRoom.settings.civilianOnlyAi, false);
        assert.equal(guest.roomState.settings.civilianOnlyAi, false);
      });
    },
  },
  {
    id: 'T2-F7-03',
    tier: 2,
    feature: 'F7',
    name: 'Prototype Pollution & Unknown Keys Stripped by sanitizeRoomSettingsPayload',
    async run() {
      const mods = await loadModules();
      const sanitizePayload = requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');
      const maliciousJson = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"bad":1},"evilField":123,"vehicleTuning":{"racers":{"team":{"speedMult":999}}}}');
      const cleaned = sanitizePayload(mods.config.createDefaultSettings(), maliciousJson);

      assert.equal(({}).polluted, undefined, 'Object.prototype must not be polluted');
      assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'evilField'), false, 'Unknown keys must be stripped');
      assert.ok(cleaned.vehicleTuning.racers.team.speedMult <= 3.0 && Number.isFinite(cleaned.vehicleTuning.racers.team.speedMult));
    },
  },
  {
    id: 'T2-F7-04',
    tier: 2,
    feature: 'F7',
    name: 'Malformed / Non-JSON Payloads Over LAN WS & MQTT Do Not Crash',
    async run() {
      await withLanServer(async ({ connectClient }) => {
        const ws = await connectClient();
        ws.sendRawText('{invalid-json');
        const err = await ws.waitFor((m) => m.type === 'error');
        assert.equal(err.code, 'BAD_JSON');

        // Confirm server stays healthy afterwards
        ws.send({ type: 'ping', clientTime: 1234 });
        const pong = await ws.waitFor((m) => m.type === 'pong');
        assert.equal(pong.clientTime, 1234);
      });

      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        await host.createRoom({ name: 'Host' });
        const topic = `smashykart/v2/room/${host.roomCode}`;
        broker.publishRaw(topic, '{not-valid-json');
        await sleep(100);
        assert.equal(host.connected, true);
      });
    },
  },
  {
    id: 'T2-F7-05',
    tier: 2,
    feature: 'F7',
    name: 'Late-Joining Guest Receives Full Current R2–R5 Host Settings',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        host.send({ type: 'create_room', profile: { name: 'Host' } });
        const joined = await host.waitFor((m) => m.type === 'room_joined');

        host.send({
          type: 'update_room_settings',
          settings: {
            civilianOnlyAi: true,
            destructibleBuildingsEnabled: true,
            buildingDestructionLevel: 2.75,
            vehicleTuning: { racers: { team: { hpMult: 1.55 }, perVehicle: {} }, cops: { team: { missileReloadSec: 0.45 }, perVehicle: {} } },
          },
        });
        await host.waitFor((m) => m.type === 'room_settings_updated');

        const lateGuest = await connectClient();
        lateGuest.send({ type: 'join_room', code: joined.code, profile: { name: 'LateGuest' } });
        const gJoin = await lateGuest.waitFor((m) => m.type === 'room_joined');
        assert.equal(gJoin.room.settings.civilianOnlyAi, true);
        assert.equal(gJoin.room.settings.destructibleBuildingsEnabled, true);
        assert.equal(gJoin.room.settings.buildingDestructionLevel, 2.75);
        assert.equal(gJoin.room.settings.vehicleTuning.racers.team.hpMult, 1.55);
        assert.equal(gJoin.room.settings.vehicleTuning.cops.team.missileReloadSec, 0.45);
      });
    },
  },
  {
    id: 'T2-F7-06',
    tier: 2,
    feature: 'F7',
    name: 'Host Promotion in LAN WS Preserves Sanitized R2–R5 Room Settings',
    async run() {
      const mods = await loadModules();
      requireExport(mods.config, 'sanitizeRoomSettingsPayload', 'config.js');

      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();

        host.send({
          type: 'create_room',
          profile: { name: 'Host1' },
          settings: { civilianOnlyAi: true, destructibleBuildingsEnabled: true, buildingDestructionLevel: 1.9 },
        });
        const joined = await host.waitFor((m) => m.type === 'room_joined');

        guest.send({ type: 'join_room', code: joined.code, profile: { name: 'Guest2' } });
        const gJoined = await guest.waitFor((m) => m.type === 'room_joined');
        const guestId = gJoined.playerId;

        host.close();
        const promo = await guest.waitFor((m) => m.type === 'host_promoted');
        assert.equal(promo.hostId, guestId);
        const st = await guest.waitFor((m) => m.type === 'room_state');
        assert.equal(st.settings.civilianOnlyAi, true);
        assert.equal(st.settings.destructibleBuildingsEnabled, true);
        assert.equal(st.settings.buildingDestructionLevel, 1.9);

        // Promoted host can now update settings
        guest.send({ type: 'update_room_settings', settings: { buildingDestructionLevel: 2.5 } });
        const upd = await guest.waitFor((m) => m.type === 'room_settings_updated');
        assert.equal(upd.settings.buildingDestructionLevel, 2.5);
      });
    },
  },
];
