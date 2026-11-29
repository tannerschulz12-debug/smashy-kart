// Live 24/7 Internet Party Relay Test (MQTT-over-WSS across 2 simulated phones!)
import assert from 'node:assert/strict';
import { createDefaultSettings, applyHostSettingsToClient } from '../public/js/config.js';
import { World } from '../public/js/world.js';
import { AbilitySystem } from '../public/js/abilities.js';
import { Simulation } from '../public/js/physics_ai.js';
import { MultiplayerClient, generateQrMatrix, renderQrCodeSvg } from '../public/js/multiplayer.js';

function createSampleWavDataUrl(numSamples = 4500, sampleRate = 11025) {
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
    const s = Math.sin((2 * Math.PI * 523.25 * i) / sampleRate) * 0.5;
    buf.writeInt16LE(Math.round(s * 0x7fff), 44 + i * 2);
  }
  return `data:audio/wav;base64,${buf.toString('base64')}`;
}

function expectNoEvent(client, eventName, predicate = () => true, timeoutMs = 450, label = eventName) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      resolve();
    }, timeoutMs);
    const off = client.on(eventName, (payload) => {
      if (predicate(payload)) {
        clearTimeout(timer);
        off();
        reject(new Error(`Unexpected ${label}: ${JSON.stringify(payload)}`));
      }
    });
  });
}

function waitForEvent(client, eventName, predicate = () => true, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error(`Timed out waiting for ${eventName}`));
    }, timeoutMs);
    const off = client.on(eventName, (payload) => {
      if (predicate(payload)) {
        clearTimeout(timer);
        off();
        resolve(payload);
      }
    });
  });
}

async function runInternetPartyTest() {
  console.log('1. Verifying Version 4 QR Code for full 61-byte GitHub Pages HTTPS room URL...');
  const ghUrl = 'https://tannerschulz12-debug.github.io/smashy-kart/?room=KART';
  const qr = generateQrMatrix(ghUrl);
  assert.equal(qr.version, 4);
  assert.equal(qr.size, 33);
  const svg = renderQrCodeSvg(ghUrl);
  assert.ok(svg.startsWith('<svg') && svg.includes('data-qr-version="4"'));

  console.log('2. Connecting 2 simulated phones over live WSS internet relay (no local server)...');
  const phone1 = new MultiplayerClient({ forceCloud: true });
  const phone2 = new MultiplayerClient({ forceCloud: true });
  const phone3 = new MultiplayerClient({ forceCloud: true });

  try {
    const avatar1 = 'data:image/png;base64,' + 'A'.repeat(22000);
    const avatar2 = 'data:image/png;base64,' + 'B'.repeat(22000);

    const hostJoinedP = waitForEvent(phone1, 'room_joined');
    await phone1.createRoom(
      { name: 'Tanner', characterMode: 'photo_car', vehicleId: 'supercar', avatarDataUrl: avatar1, ready: true },
      { biome: 'desert', startStars: 2 }
    );
    const hostJoined = await hostJoinedP;
    const code = hostJoined.code;
    console.log(`   Created Internet Room Code: ${code} via ${phone1.mqtt.brokerUrl}`);
    assert.equal(code.length, 4);

    const joinerJoinedP = waitForEvent(phone2, 'room_joined');
    const hostSeesTwoP = waitForEvent(
      phone1,
      'room_state',
      (r) => r.players?.length === 2 && Boolean(r.players[1]?.avatarDataUrl)
    );
    await phone2.joinRoom(code, {
      name: 'FriendPhone',
      characterMode: 'runner',
      vehicleId: 'kart',
      avatarDataUrl: avatar2,
      ready: true,
    });

    const [joinerJoined, twoRoom] = await Promise.all([joinerJoinedP, hostSeesTwoP]);
    assert.equal(joinerJoined.code, code);
    assert.equal(twoRoom.players[0].avatarDataUrl.length, avatar1.length);
    assert.equal(twoRoom.players[1].avatarDataUrl.length, avatar2.length);
    console.log('   Both 22KB custom photo cutouts synced phone-to-phone over internet WSS!');

    const p3JoinedP = waitForEvent(phone3, 'room_joined');
    const hostSeesThreeP = waitForEvent(phone1, 'room_state', (r) => r.players?.length === 3);
    await phone3.joinRoom(code, {
      name: 'ThirdPhone',
      characterMode: 'car_driver',
      vehicleId: 'sedan',
      ready: true,
    });
    await Promise.all([p3JoinedP, hostSeesThreeP]);

    // Verify Host custom sound_sync (~12KB WAV) + horn_event + sound_sync_clear over live WSS internet room!
    const sampleHornWav = createSampleWavDataUrl(4500, 11025);
    const soundSyncP = waitForEvent(phone2, 'sound_sync', (m) => m.slot === 'horn');
    phone1.syncHostSound('horn', sampleHornWav, 'Host Airhorn');
    const soundRecv = await soundSyncP;
    assert.equal(soundRecv.slot, 'horn');
    assert.equal(soundRecv.dataUrl, sampleHornWav, 'Guest phone must receive exact 12KB Host WAV payload');
    assert.equal(soundRecv.label, 'Host Airhorn');
    assert.equal(soundRecv.hostName, 'Tanner');

    const hornRecvP = waitForEvent(phone2, 'horn_event');
    phone1.sendHornEvent({ x: 42, z: -18 });
    const hornRecv = await hornRecvP;
    assert.equal(hornRecv.playerName, 'Tanner');
    assert.equal(hornRecv.x, 42);
    assert.equal(hornRecv.z, -18);

    const soundClearP = waitForEvent(phone2, 'sound_sync_clear');
    phone1.clearAllHostSounds();
    await soundClearP;
    console.log('   Live ~12KB Host sound_sync + horn_event synced phone-to-phone over internet WSS!');

    // Verify Host sanitization + EMQX MQTT broadcast + Guest application for all R2-R5 settings
    const hostDirtyPatch = JSON.parse(JSON.stringify({
      voiceMode: 'proximity',
      voiceProximityMeters: 999,
      allowOpenSpectatorVoice: true,
      allowCarStereo: false,
      civilianOnlyAi: true,
      destructibleBuildingsEnabled: true,
      buildingDestructionLevel: 99,
      vehicleTuning: {
        racers: {
          team: { hpMult: 99, speedMult: 1.3 },
          perVehicle: { kart: { hpMult: 2.2 }, ufo: { hpMult: 2.5 } },
        },
        cops: {
          team: { hpMult: 1.5, missileReloadSec: 0.5 },
          perVehicle: { cop_heli: { missileSpeedMult: 1.5, missileHomingMult: 1.6 } },
        },
      },
      abilityTuning: {
        cop_missile: { speedMult: 1.3, unlimitedActive: true },
        tactical_nuke: { radiusMult: 9.0, powerMult: 1.4, countdownMult: 0.5 },
        super_horn: { radiusMult: 1.6, powerMult: 1.5 },
        mega_giant: { scaleMult: 1.4, durationMult: 1.3 },
      },
    }));
    Object.defineProperty(hostDirtyPatch, '__proto__', { value: { polluted: true }, enumerable: true, configurable: true });

    const settingsUpdatedP = waitForEvent(
      phone2,
      'room_settings_updated',
      (m) => m.settings?.civilianOnlyAi === true && m.settings?.destructibleBuildingsEnabled === true
    );
    phone1.updateRoomSettings(hostDirtyPatch);
    const settingsEvt = await settingsUpdatedP;

    assert.equal(settingsEvt.settings.civilianOnlyAi, true, 'MQTT must sync civilianOnlyAi');
    assert.equal(settingsEvt.settings.destructibleBuildingsEnabled, true, 'MQTT must sync destructibleBuildingsEnabled');
    assert.equal(settingsEvt.settings.buildingDestructionLevel, 3.0, 'MQTT host sanitizer must clamp buildingDestructionLevel to 3.0');
    assert.equal(settingsEvt.settings.vehicleTuning.racers.team.hpMult, 3.0, 'MQTT host sanitizer must clamp racers.team.hpMult to 3.0');
    assert.equal(settingsEvt.settings.vehicleTuning.racers.perVehicle.kart?.hpMult, 2.2);
    assert.equal(Object.hasOwn(settingsEvt.settings.vehicleTuning.racers.perVehicle, 'ufo'), false, 'MQTT host sanitizer must reject unknown vehicle ufo');
    assert.equal(settingsEvt.settings.vehicleTuning.cops.perVehicle.cop_heli?.missileSpeedMult, 1.5);
    assert.equal(settingsEvt.settings.abilityTuning.tactical_nuke.radiusMult, 2.5, 'MQTT host sanitizer must clamp tactical_nuke.radiusMult to 2.5');
    assert.equal(settingsEvt.settings.abilityTuning.cop_missile.unlimitedActive, true);
    assert.equal(settingsEvt.settings.voiceMode, 'proximity', 'MQTT must sync voiceMode');
    assert.equal(settingsEvt.settings.voiceProximityMeters, 200, 'MQTT host sanitizer must clamp voiceProximityMeters to 200');
    assert.equal(settingsEvt.settings.allowOpenSpectatorVoice, true, 'MQTT must sync allowOpenSpectatorVoice');
    assert.equal(settingsEvt.settings.allowCarStereo, false, 'MQTT must sync allowCarStereo');
    assert.equal(({}).polluted, undefined, 'MQTT sanitizer must strip __proto__');

    // Apply host settings to guest gameplay modules (World + AbilitySystem + Simulation)
    const guestCfg = applyHostSettingsToClient(createDefaultSettings(), settingsEvt.settings, { isHost: false });
    guestCfg.playerRole = 'runner';
    guestCfg.vehicleId = 'kart';
    const guestWorld = new World(999111, guestCfg.biome, guestCfg);
    const guestAb = new AbilitySystem(guestCfg);
    const guestSim = new Simulation(guestWorld, guestAb, guestCfg);
    guestSim.resetRun(999111, guestCfg);
    assert.equal(guestSim.cops.length, 0, 'Guest Simulation must enforce host civilianOnlyAi: true');
    assert.equal(guestSim.localPlayer.maxHp, Math.round(85 * 2.2), 'Guest Simulation must apply synced vehicleTuning.racers.perVehicle.kart.hpMult');
    assert.equal(guestWorld.options.destructibleBuildingsEnabled, true);
    assert.equal(guestWorld.options.buildingDestructionLevel, 3.0);
    guestSim.localPlayer.items.heldItem = 'tactical_nuke';
    guestSim.localPlayer.items.charges = 1;
    guestAb.useHeldItem(guestSim.localPlayer, { world: guestWorld, remotePlayers: [{ id: 'r1', alive: true, x: 10, y: 0, z: 10, radius: 2 }] });
    const guestNuke = guestAb.getProjectiles().find((p) => p.type === 'tactical_nuke');
    assert.ok(guestNuke && Math.abs(guestNuke.blastRadius - 65 * 2.5) < 0.01, 'Guest AbilitySystem must apply clamped host abilityTuning');
    assert.equal(guestCfg.voiceMode, 'proximity');
    assert.equal(guestCfg.voiceProximityMeters, 200);
    assert.equal(guestCfg.allowOpenSpectatorVoice, true);
    assert.equal(guestCfg.allowCarStereo, false);
    console.log('   Host R2-R5 & Voice settings sanitized & applied in guest gameplay over live EMQX WSS!');

    const voiceSync2P = waitForEvent(
      phone2,
      'room_settings_updated',
      (m) => m.settings?.voiceMode === 'teams' && m.settings?.voiceProximityMeters === 120
    );
    phone1.updateRoomSettings({
      voiceMode: 'teams',
      voiceProximityMeters: 120,
      allowOpenSpectatorVoice: false,
      allowCarStereo: true,
    });
    const voiceSync2 = await voiceSync2P;
    assert.equal(voiceSync2.settings.allowOpenSpectatorVoice, false);
    assert.equal(voiceSync2.settings.allowCarStereo, true);

    // Verify targeted rtc_signal + voice_state over live EMQX WSS
    const p3NoOfferP = expectNoEvent(phone3, 'rtc_signal', (m) => m.signalType === 'offer', 450, 'non-target rtc_signal');
    const offerRecvP = waitForEvent(phone2, 'rtc_signal', (m) => m.signalType === 'offer');
    assert.equal(phone1.sendRtcSignal({ targetId: phone1.playerId, signalType: 'ice', candidate: null }), false, 'Self-targeted rtc_signal must be rejected');
    assert.equal(
      phone1.sendRtcSignal({
        targetId: phone2.playerId,
        signalType: 'offer',
        sdp: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' },
        trackMap: { micStreamId: 'm1', stereoStreamId: 's1' },
      }),
      true
    );
    const [offerRecv] = await Promise.all([offerRecvP, p3NoOfferP]);
    assert.equal(offerRecv.fromId, phone1.playerId);
    assert.equal(offerRecv.targetId, phone2.playerId);
    assert.equal(offerRecv.trackMap?.micStreamId, 'm1');

    const iceBatchRecvP = waitForEvent(phone1, 'rtc_signal', (m) => m.signalType === 'ice_batch');
    phone2.sendRtcSignal({
      targetId: phone1.playerId,
      signalType: 'ice_batch',
      candidates: [{ candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 50000 typ host', sdpMid: '0', sdpMLineIndex: 0 }],
    });
    const iceBatchRecv = await iceBatchRecvP;
    assert.equal(iceBatchRecv.fromId, phone2.playerId);
    assert.equal(iceBatchRecv.candidates?.length, 1);

    const vsRecvP = waitForEvent(phone1, 'voice_state', (m) => m.playerId === phone2.playerId && m.speaking === true);
    phone2.sendVoiceState({
      joined: true,
      micMuted: false,
      speaking: true,
      carStereoActive: true,
      trackMap: { micStreamId: 'm2', stereoStreamId: 's2' },
    });
    const vsRecv = await vsRecvP;
    assert.equal(vsRecv.joined, true);
    assert.equal(vsRecv.micMuted, false);
    assert.equal(vsRecv.carStereoActive, true);
    assert.equal(phone1.getVoicePeerStates()[phone2.playerId]?.speaking, true);
    console.log('   Live EMQX WSS rtc_signal & voice_state synced cleanly!');

    const cd1P = waitForEvent(phone1, 'match_countdown');
    const cd2P = waitForEvent(phone2, 'match_countdown');
    const cd3P = waitForEvent(phone3, 'match_countdown');
    phone1.startMatch(999111);
    const [cd1, cd2] = await Promise.all([cd1P, cd2P, cd3P]);
    assert.equal(cd1.seed, 999111);
    assert.equal(cd2.seed, 999111);
    assert.equal(cd2.settings?.civilianOnlyAi, true, 'MQTT match_countdown.settings must carry civilianOnlyAi');
    assert.equal(cd2.settings?.destructibleBuildingsEnabled, true, 'MQTT match_countdown.settings must carry destructibleBuildingsEnabled');
    assert.equal(cd2.settings?.buildingDestructionLevel, 3.0);
    assert.equal(cd2.settings?.vehicleTuning?.racers?.perVehicle?.kart?.hpMult, 2.2);
    assert.equal(cd2.settings?.abilityTuning?.tactical_nuke?.radiusMult, 2.5);
    assert.equal(cd2.settings?.voiceMode, 'teams');
    assert.equal(cd2.settings?.voiceProximityMeters, 120);
    assert.equal(cd2.settings?.allowOpenSpectatorVoice, false);
    assert.equal(cd2.settings?.allowCarStereo, true);

    // 1-hop peer state + bump relay (verify real username is preserved in player_state, NEVER "Friend"!)
    const stateRecvP = waitForEvent(phone2, 'player_state');
    phone1.sendPlayerState({ name: 'Tanner', x: 14, y: 0, z: 28, vx: 12, vy: 0, vz: 30, angle: 0.2, speed: 32 }, true);
    const stateRecv = await stateRecvP;
    assert.equal(stateRecv.name, 'Tanner', 'Remote player_state must carry real username');
    const interp = phone2.getInterpolatedRemotePlayers();
    assert.equal(interp[0]?.name, 'Tanner', 'Interpolated remote snapshot must preserve real username');

    const bumpP = waitForEvent(phone2, 'pvp_bump');
    phone1.sendPvpBump({ fromId: phone1.playerId, targetId: phone2.playerId, fromName: 'Tanner', vx: 30, vy: 6, vz: -12 });
    const bump = await bumpP;
    assert.equal(bump.vx, 30);

    // Relay building_damage event over live EMQX WSS
    const bdP = waitForEvent(phone2, 'building_damage', (m) => m.buildingId === '0,0:b0');
    phone1.sendBuildingDamage({ buildingId: '0,0:b0', chunkKey: '0,0', damage: 75, damageFrac: 0.65, destroyed: true, x: 12, y: 0, z: 12 });
    const bdRecv = await bdP;
    assert.equal(bdRecv.destroyed, true);
    assert.equal(bdRecv.damageFrac, 0.65);

    // Eliminate FriendPhone -> verify spectator rtc_signal & voice_state bypass while gameplay horn_event is blocked!
    const p2Elim1P = waitForEvent(phone1, 'player_eliminated', (m) => m.playerId === phone2.playerId);
    const p2Elim2P = waitForEvent(phone2, 'player_eliminated', (m) => m.playerId === phone2.playerId);
    phone2.sendPlayerEliminated('drowned', 'Tanner', 38.4, 950, 3);
    await Promise.all([p2Elim1P, p2Elim2P]);

    const noSpecHornP = expectNoEvent(phone1, 'horn_event', (m) => m.playerId === phone2.playerId, 450, 'eliminated spectator horn_event');
    const p3HornP = waitForEvent(phone1, 'horn_event', (m) => m.playerId === phone3.playerId);
    phone2.sendHornEvent({ x: 9, z: 9 });
    phone3.sendHornEvent({ x: 33, z: 44 });
    await Promise.all([p3HornP, noSpecHornP]);

    const specRtcP = waitForEvent(phone1, 'rtc_signal', (m) => m.fromId === phone2.playerId && m.signalType === 'ice');
    const specVsP = waitForEvent(phone1, 'voice_state', (m) => m.playerId === phone2.playerId && m.micMuted === true);
    phone2.sendRtcSignal({
      targetId: phone1.playerId,
      signalType: 'ice',
      candidate: { candidate: 'candidate:spec 1 udp 1 127.0.0.1 50005 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    });
    phone2.sendVoiceState({ joined: true, micMuted: true, speaking: false, carStereoActive: false });
    await Promise.all([specRtcP, specVsP]);
    console.log('   Eliminated spectator voice signaling & voice_state bypassed block cleanly over EMQX WSS!');

    // Eliminate ThirdPhone -> verify Tanner crowned #1!
    const res1P = waitForEvent(phone1, 'match_results');
    const res2P = waitForEvent(phone2, 'match_results');
    phone3.sendPlayerEliminated('wrecked', 'Tanner', 42.1, 1100, 4);
    const [res1, res2] = await Promise.all([res1P, res2P]);
    assert.equal(res1.winnerName, 'Tanner');
    assert.equal(res2.winnerName, 'Tanner');
    console.log('   Live internet match crowned winner:', res1.winnerName);
  } finally {
    phone1.disconnect();
    phone2.disconnect();
    phone3.disconnect();
  }

  console.log('ALL 24/7 INTERNET PARTY CHECKS PASSED!');
}

runInternetPartyTest().catch((err) => {
  console.error('INTERNET PARTY CHECK FAILED:', err);
  process.exit(1);
});
