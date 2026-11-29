// Zero-dependency WebRTC P2P Voice Chat, 3D Proximity Audio & Car Stereo Engine

export const DEFAULT_ICE_SERVERS = Object.freeze([
  Object.freeze({
    urls: Object.freeze(['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']),
  }),
]);

const MAX_PEERS = 15;
const MIN_PROXIMITY_METERS = 20;
const MAX_PROXIMITY_METERS = 200;
const DEFAULT_PROXIMITY_METERS = 60;
const FULL_GAIN_RADIUS_METERS = 5;
const VALID_VOICE_MODES = new Set(['off', 'party', 'teams', 'proximity']);
const MAX_ICE_BATCH_SIZE = 12;
const MAX_PENDING_ICE_CANDIDATES = 128;
const MAX_INCOMING_ICE_BATCH_INSPECT = 256;
const DISCONNECT_RESTART_MS = 2500;
const FAILED_RECONNECT_MS = 1200;
const SPEAKING_RMS_THRESHOLD = 0.03;
const SPEAKING_HOLD_MS = 260;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function normalizeRole(role) {
  const s = String(role || 'runner').trim().toLowerCase();
  return s || 'runner';
}

function normalizeVoiceMode(mode) {
  const s = String(mode || 'off').trim().toLowerCase();
  return VALID_VOICE_MODES.has(s) ? s : 'off';
}

function parseCoord(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : NaN;
}

function parseOptionalY(value) {
  if (value === undefined || value === null) return 0;
  return typeof value === 'number' && Number.isFinite(value) ? value : NaN;
}

function readFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeRoomSettings(roomSettings) {
  const src = roomSettings && typeof roomSettings === 'object' ? roomSettings : {};
  const rawMeters = readFiniteNumber(src.voiceProximityMeters);
  const voiceProximityMeters = rawMeters !== null
    ? Math.round(clamp(rawMeters, MIN_PROXIMITY_METERS, MAX_PROXIMITY_METERS))
    : DEFAULT_PROXIMITY_METERS;
  return {
    voiceMode: normalizeVoiceMode(src.voiceMode),
    voiceProximityMeters,
    allowOpenSpectatorVoice: Boolean(src.allowOpenSpectatorVoice),
    allowCarStereo: src.allowCarStereo !== false,
  };
}

function lookupVoicePeerState(mpPeerStates, peerId) {
  if (!mpPeerStates || !peerId) return null;
  if (mpPeerStates instanceof Map) {
    return mpPeerStates.get(peerId) || null;
  }
  if (typeof mpPeerStates === 'object' && Object.hasOwn(mpPeerStates, peerId)) {
    return mpPeerStates[peerId] || null;
  }
  return null;
}

function cloneIceServers(iceServers) {
  const list = Array.isArray(iceServers) && iceServers.length > 0 ? iceServers : DEFAULT_ICE_SERVERS;
  return list.map((entry) => ({
    ...entry,
    urls: Array.isArray(entry?.urls) ? [...entry.urls] : entry?.urls,
  }));
}

function lookupRemotePlayer(remotePlayersMap, peerId) {
  if (!remotePlayersMap || !peerId) return null;
  if (remotePlayersMap instanceof Map) {
    return remotePlayersMap.get(peerId) || null;
  }
  if (Array.isArray(remotePlayersMap)) {
    for (let i = 0; i < remotePlayersMap.length; i++) {
      const p = remotePlayersMap[i];
      if (!p) continue;
      const id = p.id ?? p.playerId;
      if (id != null && String(id) === peerId) return p;
    }
    return null;
  }
  if (typeof remotePlayersMap === 'object' && Object.hasOwn(remotePlayersMap, peerId)) {
    return remotePlayersMap[peerId] || null;
  }
  return null;
}

export function shouldInitiateWebRtcOffer(localId, remoteId) {
  return Boolean(localId && remoteId && String(localId) < String(remoteId));
}

export function computeProximityAudio({
  listenerPos,
  sourcePos,
  camRightX,
  camRightZ,
  fallbackYaw = 0,
  maxDistanceMeters = DEFAULT_PROXIMITY_METERS,
} = {}) {
  if (!listenerPos || !sourcePos || typeof listenerPos !== 'object' || typeof sourcePos !== 'object') {
    return { gain: 0, pan: 0, distance: Infinity };
  }

  const lx = parseCoord(listenerPos.x);
  const ly = parseOptionalY(listenerPos.y);
  const lz = parseCoord(listenerPos.z);
  const sx = parseCoord(sourcePos.x);
  const sy = parseOptionalY(sourcePos.y);
  const sz = parseCoord(sourcePos.z);

  if (
    !Number.isFinite(lx) ||
    !Number.isFinite(ly) ||
    !Number.isFinite(lz) ||
    !Number.isFinite(sx) ||
    !Number.isFinite(sy) ||
    !Number.isFinite(sz)
  ) {
    return { gain: 0, pan: 0, distance: Infinity };
  }

  const rawMax = readFiniteNumber(maxDistanceMeters);
  const maxDist = rawMax !== null
    ? clamp(rawMax, MIN_PROXIMITY_METERS, MAX_PROXIMITY_METERS)
    : DEFAULT_PROXIMITY_METERS;

  const dx = sx - lx;
  const dy = sy - ly;
  const dz = sz - lz;
  const distance = Math.hypot(dx, dy, dz);

  let gain;
  if (distance <= FULL_GAIN_RADIUS_METERS) {
    gain = 1;
  } else if (distance >= maxDist) {
    gain = 0;
  } else {
    const t = (distance - FULL_GAIN_RADIUS_METERS) / (maxDist - FULL_GAIN_RADIUS_METERS);
    const u = 1 - t;
    gain = u * u * (3 - 2 * u);
  }

  let rx = 0;
  let rz = 0;
  const crx = typeof camRightX === 'number' && Number.isFinite(camRightX) ? camRightX : NaN;
  const crz = typeof camRightZ === 'number' && Number.isFinite(camRightZ) ? camRightZ : NaN;
  const camRightLen = Number.isFinite(crx) && Number.isFinite(crz) ? Math.hypot(crx, crz) : 0;

  if (camRightLen > 1e-6) {
    rx = crx / camRightLen;
    rz = crz / camRightLen;
  } else {
    const yaw = typeof fallbackYaw === 'number' && Number.isFinite(fallbackYaw) ? fallbackYaw : 0;
    rx = -Math.cos(yaw);
    rz = Math.sin(yaw);
  }

  const horizDist = Math.hypot(dx, dz);
  let pan = 0;
  if (horizDist > 1e-4) {
    pan = clamp((dx * rx + dz * rz) / horizDist, -1, 1);
  }

  return { gain, pan, distance };
}

export function resolvePeerAudioPermissions({
  voiceMode = 'off',
  allowOpenSpectatorVoice = false,
  allowCarStereo = true,
  localPlayerRole = 'runner',
  localAlive = true,
  remotePlayerRole = 'runner',
  remoteAlive = true,
  peerMuted = false,
  localCarRadioEnabled = true, // Local radio TX/self-preview setting; incoming car stereo follows allowCarStereo
} = {}) {
  void localCarRadioEnabled;

  if (peerMuted === true) {
    return {
      hearVoice: false,
      hearCarStereo: false,
      voiceScale: 0,
      stereoScale: 0,
    };
  }

  const hearCarStereo = Boolean(allowCarStereo && remoteAlive !== false && !peerMuted);
  const mode = normalizeVoiceMode(voiceMode);

  let hearVoice = false;
  if (mode === 'off') {
    hearVoice = false;
  } else if (remoteAlive === false && !allowOpenSpectatorVoice && localAlive !== false) {
    hearVoice = false;
  } else if (localAlive === false) {
    hearVoice = true;
  } else if (mode === 'teams') {
    hearVoice = normalizeRole(localPlayerRole) === normalizeRole(remotePlayerRole);
  } else {
    // 'party' or 'proximity'
    hearVoice = true;
  }

  return {
    hearVoice,
    hearCarStereo,
    voiceScale: hearVoice ? 1 : 0,
    stereoScale: hearCarStereo ? 1 : 0,
  };
}

export class VoiceAndStereoManager {
  constructor({
    soundManager = null,
    multiplayer = null,
    onStateChange = null,
    rtcFactory = null,
    peerConnectionFactory = null,
    mediaDevices = null,
    audioElementFactory = null,
    iceServers = DEFAULT_ICE_SERVERS,
    iceBatchMs = 90,
    autoBindMultiplayer = true,
  } = {}) {
    this.soundManager = soundManager;
    this.multiplayer = multiplayer;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
    this._rtcFactory =
      typeof rtcFactory === 'function'
        ? rtcFactory
        : typeof peerConnectionFactory === 'function'
          ? peerConnectionFactory
          : null;
    this._mediaDevicesOverride = mediaDevices || null;
    this._audioElementFactory = typeof audioElementFactory === 'function' ? audioElementFactory : null;
    this.iceServers = Array.isArray(iceServers) && iceServers.length > 0 ? iceServers : DEFAULT_ICE_SERVERS;
    this.iceBatchMs = typeof iceBatchMs === 'number' && Number.isFinite(iceBatchMs) && iceBatchMs >= 0 ? iceBatchMs : 90;
    this.autoBindMultiplayer = autoBindMultiplayer !== false;

    const md = this._getMediaDevices();
    this.micSupported = Boolean(md && typeof md.getUserMedia === 'function');
    this.micError = null;
    this.joined = false;
    this.micMuted = false;
    this.micMode = 'open';
    this.pttActive = false;
    this.speaking = false;
    this.carRadioEnabled = true;
    this.voiceVolume = 0.9;
    this.carStereoVolume = 0.7;
    this.mutedPeerIds = new Set();

    this.localId = multiplayer?.playerId ? String(multiplayer.playerId) : null;
    this._localAlive = true;
    this._localCarStereoPlaybackAllowed = true;
    this._localCarStereoTxAllowed = true;
    this._lastSyncedStereoActive = null;
    this._roomSettings = normalizeRoomSettings(null);
    this._roomMemberIds = new Set();
    this._hasSyncedRoomMembers = false;
    this._liveVoiceStatePeerIds = new Set();
    this._reconnectTimers = new Map();

    this.peers = new Map();
    this.peerVoiceStates = new Map();

    this._micStream = null;
    this._micTrack = null;
    this._localMicSource = null;
    this._localAnalyser = null;
    this._analyserBuffer = null;
    this._speakingHoldUntil = 0;

    this._stereoStream = null;
    this._stereoTrack = null;
    this._carStereoDest = null;

    this._fallbackAudioCtx = null;
    this._graphCtx = null;
    this._voiceRxMasterGain = null;
    this._carStereoRxMasterGain = null;

    this._micRequestGen = 0;
    this._destroyed = false;
    this._lastVoiceStateJson = null;
    this._lastCarStereoSync = null;
    this._processedSignals = new WeakSet();
    this._processedVoiceStates = new WeakSet();
    this._unbinders = [];

    if (this.autoBindMultiplayer && this.multiplayer && typeof this.multiplayer.on === 'function') {
      const unbindSignal = this.multiplayer.on('rtc_signal', (msg) => {
        this.handleRtcSignal(msg);
      });
      const unbindState = this.multiplayer.on('voice_state', (msg) => {
        this.handleVoiceState(msg);
      });
      if (typeof unbindSignal === 'function') this._unbinders.push(unbindSignal);
      if (typeof unbindState === 'function') this._unbinders.push(unbindState);
    }
  }

  _getMediaDevices() {
    if (this._mediaDevicesOverride) return this._mediaDevicesOverride;
    if (typeof globalThis !== 'undefined' && globalThis.navigator && globalThis.navigator.mediaDevices) {
      return globalThis.navigator.mediaDevices;
    }
    return null;
  }

  _getAudioContext() {
    const smCtx = this.soundManager?.getContext?.() || this.soundManager?.ctx || null;
    if (smCtx) return smCtx;
    if (this._fallbackAudioCtx) return this._fallbackAudioCtx;
    if (typeof globalThis !== 'undefined') {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (typeof AudioCtx === 'function') {
        try {
          this._fallbackAudioCtx = new AudioCtx();
          return this._fallbackAudioCtx;
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  _ensureAudioGraph() {
    const ctx = this._getAudioContext();
    if (!ctx) return null;

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        const res = ctx.resume();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Ignore resume failure outside user gesture
      }
    }

    if (this._graphCtx !== ctx && typeof ctx.createGain === 'function') {
      try {
        this._voiceRxMasterGain?.disconnect?.();
      } catch {
        // ignore
      }
      try {
        this._carStereoRxMasterGain?.disconnect?.();
      } catch {
        // ignore
      }
      this._graphCtx = ctx;
      this._voiceRxMasterGain = ctx.createGain();
      this._voiceRxMasterGain.gain.value = this.voiceVolume;
      this._voiceRxMasterGain.connect(ctx.destination);

      this._carStereoRxMasterGain = ctx.createGain();
      this._carStereoRxMasterGain.gain.value = this.carStereoVolume;
      this._carStereoRxMasterGain.connect(ctx.destination);
    }

    return ctx;
  }

  _createPeerConnection() {
    const config = { iceServers: cloneIceServers(this.iceServers) };
    if (this._rtcFactory) {
      return this._rtcFactory(config);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.RTCPeerConnection === 'function') {
      return new globalThis.RTCPeerConnection(config);
    }
    return null;
  }

  _wrapSdp(sdp) {
    if (!sdp) return sdp;
    if (typeof globalThis !== 'undefined' && typeof globalThis.RTCSessionDescription === 'function') {
      try {
        return new globalThis.RTCSessionDescription(sdp);
      } catch {
        return sdp;
      }
    }
    return sdp;
  }

  _serializeSdp(sdp) {
    if (!sdp) return null;
    if (typeof sdp.toJSON === 'function') return sdp.toJSON();
    return { type: sdp.type, sdp: sdp.sdp };
  }

  _wrapIceCandidate(candidate) {
    if (!candidate) return candidate;
    if (typeof globalThis !== 'undefined' && typeof globalThis.RTCIceCandidate === 'function') {
      try {
        return new globalThis.RTCIceCandidate(candidate);
      } catch {
        return candidate;
      }
    }
    return candidate;
  }

  _wrapTrackInStream(track) {
    if (!track) return null;
    if (typeof globalThis !== 'undefined' && typeof globalThis.MediaStream === 'function') {
      try {
        return new globalThis.MediaStream([track]);
      } catch {
        // fall through
      }
    }
    return {
      id: `stream_${track.id || Math.random().toString(36).slice(2)}`,
      getTracks: () => [track],
      getAudioTracks: () => [track],
    };
  }

  _computeEffectiveMicTx() {
    return Boolean(
      this.joined &&
        this._micTrack &&
        !this.micMuted &&
        (this.micMode === 'open' || this.pttActive)
    );
  }

  _isLocalStereoTxActive() {
    const hasTrack =
      typeof this.soundManager?.getCarStereoInfo === 'function'
        ? Boolean(this.soundManager.getCarStereoInfo()?.hasTrack)
        : true;
    return Boolean(
      hasTrack &&
        this._stereoTrack &&
        this.carRadioEnabled &&
        this._roomSettings.allowCarStereo !== false &&
        this._localAlive !== false &&
        this._localCarStereoTxAllowed !== false
    );
  }

  setLocalCarStereoPolicy({ allowPlayback, allowTx } = {}) {
    const prevPlayback = this._localCarStereoPlaybackAllowed;
    const prevTx = this._localCarStereoTxAllowed;
    if (allowPlayback !== undefined) {
      this._localCarStereoPlaybackAllowed = Boolean(allowPlayback);
    }
    if (allowTx !== undefined) {
      this._localCarStereoTxAllowed = Boolean(allowTx);
    }
    if (
      prevPlayback !== this._localCarStereoPlaybackAllowed ||
      prevTx !== this._localCarStereoTxAllowed
    ) {
      this._syncSoundManagerCarStereoPlayback({ force: false });
      this.syncCarStereoTrack({ force: false });
      this._broadcastVoiceStateIfChanged(false);
    }
  }

  _notifyState() {
    if (this._destroyed || !this.onStateChange) return;
    try {
      this.onStateChange(this.getUiSnapshot());
    } catch {
      // Never break audio/signaling loop on UI listener error
    }
  }

  _sendSignal(payload) {
    if (this._destroyed || !this.multiplayer) return;
    try {
      this.multiplayer.sendRtcSignal?.(payload);
    } catch {
      // ignore send errors
    }
  }

  _buildLocalTrackMap(peer = null) {
    return {
      micStreamId: this._micStream?.id || null,
      stereoStreamId: this._stereoStream?.id || null,
      micMid: peer?.micTransceiver?.mid ?? null,
      stereoMid: peer?.stereoTransceiver?.mid ?? null,
    };
  }

  _broadcastVoiceStateIfChanged(force = false) {
    if (this._destroyed || !this.multiplayer || typeof this.multiplayer.sendVoiceState !== 'function') {
      return;
    }
    const payload = {
      joined: this.joined,
      micMuted: !this._computeEffectiveMicTx(),
      speaking: this.speaking,
      carStereoActive: this._isLocalStereoTxActive(),
      trackMap: this._buildLocalTrackMap(null),
    };
    const json = JSON.stringify(payload);
    if (!force && json === this._lastVoiceStateJson) return;
    this._lastVoiceStateJson = json;
    try {
      this.multiplayer.sendVoiceState(payload);
    } catch {
      // ignore send errors
    }
  }

  _syncSoundManagerCarStereoPlayback({ force = false } = {}) {
    const active = Boolean(
      this._localCarStereoPlaybackAllowed !== false &&
        this.carRadioEnabled &&
        this._roomSettings.allowCarStereo !== false &&
        this._localAlive !== false
    );
    const localVolume = this.carStereoVolume;
    const transmitGain = active && this._localCarStereoTxAllowed !== false ? 1 : 0;
    const prev = this._lastCarStereoSync;
    if (
      !force &&
      prev &&
      prev.active === active &&
      prev.localVolume === localVolume &&
      prev.transmitGain === transmitGain
    ) {
      return;
    }
    this._lastCarStereoSync = { active, localVolume, transmitGain };
    this.soundManager?.setCarStereoPlayback?.({
      active,
      localVolume,
      transmitGain,
    });
  }

  async joinVoice() {
    if (this._destroyed) {
      return { joined: false, micActive: false, error: 'Manager destroyed' };
    }

    try {
      this.soundManager?.unlock?.();
    } catch {
      // ignore unlock errors
    }

    const ctx = this._ensureAudioGraph();
    this.joined = true;
    this._retryBlockedAudioElements();
    this._syncSoundManagerCarStereoPlayback({ force: true });

    const md = this._getMediaDevices();
    if (!md || typeof md.getUserMedia !== 'function') {
      this.micSupported = false;
      this.micError = 'Live mic requires HTTPS or localhost — you can still listen & play Car Stereo.';
      this.speaking = false;
      this._reconcileAllPeers();
      this._broadcastVoiceStateIfChanged(true);
      this._notifyState();
      return { joined: true, micActive: false, error: this.micError };
    }

    const reqGen = ++this._micRequestGen;
    this.micSupported = true;
    this.micError = null;
    this._notifyState();

    let stream = null;
    try {
      stream = await md.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      if (this._destroyed || !this.joined || reqGen !== this._micRequestGen) {
        return { joined: this.joined, micActive: false, error: null };
      }
      this.micError = err?.message || String(err) || 'Microphone permission denied.';
      this.speaking = false;
      this._reconcileAllPeers();
      this._broadcastVoiceStateIfChanged(true);
      this._notifyState();
      return { joined: true, micActive: false, error: this.micError };
    }

    if (this._destroyed || !this.joined || reqGen !== this._micRequestGen) {
      stream?.getTracks?.().forEach((t) => {
        try {
          t.stop?.();
        } catch {
          // ignore
        }
      });
      return { joined: this.joined, micActive: false, error: null };
    }

    this._cleanupLocalMic();
    this._micStream = stream;
    this._micTrack = stream?.getAudioTracks?.()?.[0] || stream?.getTracks?.()?.[0] || null;

    if (this._micTrack) {
      this._micTrack.enabled = this._computeEffectiveMicTx();
    }

    if (ctx && stream && typeof ctx.createMediaStreamSource === 'function' && typeof ctx.createAnalyser === 'function') {
      try {
        this._localMicSource = ctx.createMediaStreamSource(stream);
        this._localAnalyser = ctx.createAnalyser();
        this._localAnalyser.fftSize = 256;
        this._analyserBuffer = new Uint8Array(this._localAnalyser.frequencyBinCount || 128);
        this._localMicSource.connect(this._localAnalyser);
      } catch {
        this._localMicSource = null;
        this._localAnalyser = null;
        this._analyserBuffer = null;
      }
    }

    this._reconcileAllPeers();
    this._syncMicTrackToAllPeers();
    this._reconcileAllPeers();
    this._broadcastVoiceStateIfChanged(true);
    this._notifyState();

    return { joined: true, micActive: Boolean(this._micTrack), error: null };
  }

  leaveVoice() {
    this._micRequestGen++;
    this._cleanupLocalMic();
    this.joined = false;
    this.speaking = false;
    this.micError = null;

    this._reconcileAllPeers();
    this._syncMicTrackToAllPeers();
    this._broadcastVoiceStateIfChanged(true);
    this._notifyState();
  }

  _cleanupLocalMic() {
    try {
      this._localMicSource?.disconnect?.();
    } catch {
      // ignore
    }
    try {
      this._localAnalyser?.disconnect?.();
    } catch {
      // ignore
    }
    this._localMicSource = null;
    this._localAnalyser = null;
    this._analyserBuffer = null;

    if (this._micStream) {
      try {
        this._micStream.getTracks?.().forEach((t) => t.stop?.());
      } catch {
        // ignore
      }
    }
    if (this._micTrack) {
      try {
        this._micTrack.stop?.();
      } catch {
        // ignore
      }
    }
    this._micStream = null;
    this._micTrack = null;
  }

  setMicMuted(muted) {
    this.micMuted = Boolean(muted);
    this._applyMicTxState();
  }

  setMicMode(mode) {
    this.micMode = mode === 'ptt' ? 'ptt' : 'open';
    if (this.micMode === 'open') {
      this.pttActive = false;
    }
    this._applyMicTxState();
  }

  setPttActive(pressed) {
    this.pttActive = Boolean(pressed);
    this._applyMicTxState();
  }

  _applyMicTxState() {
    const tx = this._computeEffectiveMicTx();
    if (this._micTrack) {
      this._micTrack.enabled = tx;
    }
    if (!tx && this.speaking) {
      this.speaking = false;
    }
    this._broadcastVoiceStateIfChanged();
    this._notifyState();
  }

  setPeerMuted(peerId, muted) {
    if (!peerId) return;
    const id = String(peerId);
    const isMuted = Boolean(muted);
    if (isMuted) {
      this.mutedPeerIds.add(id);
      const peer = this.peers.get(id);
      if (peer) {
        const now = this._getAudioContext()?.currentTime ?? 0;
        this._applySlotGainAndPan(peer.remoteTracks.mic, 0, 0, this.voiceVolume, now, true);
        this._applySlotGainAndPan(peer.remoteTracks.stereo, 0, 0, this.carStereoVolume, now, true);
      }
    } else {
      this.mutedPeerIds.delete(id);
    }
    this._notifyState();
  }

  isPeerMuted(peerId) {
    return Boolean(peerId && this.mutedPeerIds.has(String(peerId)));
  }

  setCarRadioEnabled(enabled) {
    this.carRadioEnabled = Boolean(enabled);
    this._syncSoundManagerCarStereoPlayback({ force: true });
    this.syncCarStereoTrack({ force: false });
    this._notifyState();
  }

  setCarStereoVolume(vol) {
    const n = readFiniteNumber(vol);
    if (n === null) return;
    this.carStereoVolume = clamp(n, 0, 1);
    const ctx = this._getAudioContext();
    if (this._carStereoRxMasterGain?.gain) {
      this._setAudioParamSmooth(this._carStereoRxMasterGain.gain, this.carStereoVolume, ctx?.currentTime ?? 0);
    }
    this._syncSoundManagerCarStereoPlayback({ force: true });
    this._notifyState();
  }

  setVoiceVolume(vol) {
    const n = readFiniteNumber(vol);
    if (n === null) return;
    this.voiceVolume = clamp(n, 0, 1);
    const ctx = this._getAudioContext();
    if (this._voiceRxMasterGain?.gain) {
      this._setAudioParamSmooth(this._voiceRxMasterGain.gain, this.voiceVolume, ctx?.currentTime ?? 0);
    }
    this._notifyState();
  }

  syncCarStereoTrack({ force = true } = {}) {
    if (this._destroyed) return;
    if (force) {
      this._syncSoundManagerCarStereoPlayback({ force: true });
    }

    const prevStereoActive = this._lastSyncedStereoActive;
    let stream = this.soundManager?.getCarStereoOutputStream?.() || null;
    if (!stream && typeof this.soundManager?.attachCarStereoDestination === 'function') {
      const ctx = this._ensureAudioGraph();
      if (ctx && typeof ctx.createMediaStreamDestination === 'function') {
        if (!this._carStereoDest) {
          this._carStereoDest = ctx.createMediaStreamDestination();
        }
        this.soundManager.attachCarStereoDestination(this._carStereoDest);
        stream = this._carStereoDest.stream || null;
      }
    }

    const track = stream?.getAudioTracks?.()?.[0] || stream?.getTracks?.()?.[0] || null;
    const prevTrack = this._stereoTrack;
    const prevStreamId = this._stereoStream?.id || null;
    this._stereoStream = stream;
    this._stereoTrack = track;

    const active = this._isLocalStereoTxActive();
    this._lastSyncedStereoActive = active;
    const targetTrack = active ? track : null;

    for (const peer of this.peers.values()) {
      const pc = peer.pc;
      if (!pc || pc.signalingState === 'closed') continue;
      const canAddTrack = peer.isOfferer || Boolean(pc.currentRemoteDescription || pc.remoteDescription);

      if (peer.stereoTransceiver) {
        try {
          peer.stereoTransceiver.direction = active ? 'sendrecv' : 'recvonly';
        } catch {
          // ignore
        }
        try {
          const res = peer.stereoTransceiver.sender?.replaceTrack?.(targetTrack);
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          // ignore
        }
      } else if (peer.stereoSender && typeof peer.stereoSender.replaceTrack === 'function') {
        try {
          const res = peer.stereoSender.replaceTrack(targetTrack);
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          // ignore
        }
      } else if (active && track && canAddTrack && typeof pc.addTrack === 'function') {
        try {
          peer.stereoSender = pc.addTrack(track, stream);
        } catch {
          // ignore
        }
      }

      this._maybeSendTrackMapToPeer(peer);
    }

    if (prevTrack !== track || prevStreamId !== (stream?.id || null)) {
      this._broadcastVoiceStateIfChanged(true);
    } else {
      this._broadcastVoiceStateIfChanged(false);
    }
    if (prevStereoActive !== active) {
      this._notifyState();
    }
  }

  _syncMicTrackToAllPeers() {
    const tx = this._computeEffectiveMicTx();
    const track = this.joined && this._micTrack ? this._micTrack : null;

    for (const peer of this.peers.values()) {
      const pc = peer.pc;
      if (!pc || pc.signalingState === 'closed') continue;
      const canAddTrack = peer.isOfferer || Boolean(pc.currentRemoteDescription || pc.remoteDescription);

      if (peer.micTransceiver) {
        try {
          peer.micTransceiver.direction = track ? 'sendrecv' : 'recvonly';
        } catch {
          // ignore
        }
        try {
          const res = peer.micTransceiver.sender?.replaceTrack?.(track);
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          // ignore
        }
      } else if (peer.micSender && typeof peer.micSender.replaceTrack === 'function') {
        try {
          const res = peer.micSender.replaceTrack(track);
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          // ignore
        }
      } else if (track && this._micStream && canAddTrack && typeof pc.addTrack === 'function') {
        try {
          peer.micSender = pc.addTrack(track, this._micStream);
        } catch {
          // ignore
        }
      }

      this._maybeSendTrackMapToPeer(peer);
    }

    if (this._micTrack) {
      this._micTrack.enabled = tx;
    }
  }

  _maybeSendTrackMapToPeer(peer) {
    if (!peer || !peer.pc || peer.pc.signalingState === 'closed') return;
    if (!peer.pc.remoteDescription && !peer.pc.localDescription) return;
    const trackMap = this._buildLocalTrackMap(peer);
    const json = JSON.stringify(trackMap);
    if (json === peer._lastSentTrackMapJson) return;
    peer._lastSentTrackMapJson = json;
    this._sendSignal({
      targetId: peer.peerId,
      signalType: 'track_map',
      trackMap,
    });
  }

  syncRoomMembers({ localId, players, roomSettings } = {}) {
    if (this._destroyed) return;

    this._hasSyncedRoomMembers = true;

    if (localId) {
      this.localId = String(localId);
    } else if (!this.localId && this.multiplayer?.playerId) {
      this.localId = String(this.multiplayer.playerId);
    }

    if (roomSettings !== undefined) {
      const prevAllowStereo = this._roomSettings.allowCarStereo;
      this._roomSettings = normalizeRoomSettings(roomSettings);
      if (prevAllowStereo !== this._roomSettings.allowCarStereo) {
        this._syncSoundManagerCarStereoPlayback();
        this.syncCarStereoTrack({ force: false });
      }
    }

    const activeIds = new Set();
    const playerVoiceStates = new Map();
    const list =
      players instanceof Map
        ? Array.from(players.values())
        : Array.isArray(players)
          ? players
          : players && typeof players === 'object'
            ? Object.values(players)
            : [];

    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p) continue;
      const rawId = typeof p === 'string' ? p : p.id ?? p.playerId;
      if (!rawId) continue;
      const pid = String(rawId);
      if (this.localId && pid === this.localId) continue;
      if (activeIds.size >= MAX_PEERS) break;
      activeIds.add(pid);
      if (p && typeof p === 'object' && p.voiceState && typeof p.voiceState === 'object') {
        playerVoiceStates.set(pid, p.voiceState);
      }
    }

    let hasNewPeer = false;
    for (const pid of activeIds) {
      if (!this._roomMemberIds.has(pid)) {
        hasNewPeer = true;
        break;
      }
    }
    this._roomMemberIds = activeIds;

    let changed = false;
    for (const peerId of Array.from(this.peers.keys())) {
      if (!activeIds.has(peerId)) {
        this._closePeer(peerId);
        this.peerVoiceStates.delete(peerId);
        this._liveVoiceStatePeerIds.delete(peerId);
        changed = true;
      }
    }
    for (const peerId of Array.from(this.peerVoiceStates.keys())) {
      if (!activeIds.has(peerId)) {
        this.peerVoiceStates.delete(peerId);
        this._liveVoiceStatePeerIds.delete(peerId);
        changed = true;
      }
    }
    for (const peerId of Array.from(this._liveVoiceStatePeerIds)) {
      if (!activeIds.has(peerId)) {
        this._liveVoiceStatePeerIds.delete(peerId);
      }
    }
    for (const peerId of Array.from(this._reconnectTimers.keys())) {
      if (!activeIds.has(peerId)) {
        this._clearReconnectTimer(peerId);
      }
    }

    const mpPeerStates = this.multiplayer?.getVoicePeerStates?.();
    for (const pid of activeIds) {
      if (this._liveVoiceStatePeerIds.has(pid)) {
        continue;
      }
      const mpState = lookupVoicePeerState(mpPeerStates, pid);
      const pState = playerVoiceStates.get(pid);
      const seed =
        mpState && typeof mpState === 'object'
          ? mpState
          : pState && typeof pState === 'object'
            ? pState
            : null;
      if (!seed) continue;

      const prev = this.peerVoiceStates.get(pid);
      const nextTrackMap =
        seed.trackMap && typeof seed.trackMap === 'object'
          ? { ...seed.trackMap }
          : seed.trackMap === null
            ? null
            : prev?.trackMap || null;
      const nextEntry = {
        playerId: pid,
        joined: Boolean(seed.joined),
        micMuted: Boolean(seed.micMuted),
        speaking: Boolean(seed.speaking),
        carStereoActive: Boolean(seed.carStereoActive),
        trackMap: nextTrackMap,
        updatedAt: prev?.updatedAt || Date.now(),
      };
      if (
        !prev ||
        prev.joined !== nextEntry.joined ||
        prev.micMuted !== nextEntry.micMuted ||
        prev.speaking !== nextEntry.speaking ||
        prev.carStereoActive !== nextEntry.carStereoActive ||
        JSON.stringify(prev.trackMap) !== JSON.stringify(nextEntry.trackMap)
      ) {
        changed = true;
      }
      this.peerVoiceStates.set(pid, nextEntry);

      const existingPeer = this.peers.get(pid);
      if (existingPeer && nextTrackMap) {
        this._applyRemoteTrackMap(existingPeer, nextTrackMap);
        this._reconcileRemoteTracks(existingPeer);
      }
    }

    if (this._reconcileAllPeers()) {
      changed = true;
    }

    if (hasNewPeer && (this.joined || this._isLocalStereoTxActive())) {
      this._broadcastVoiceStateIfChanged(true);
    }

    if (changed) {
      this._notifyState();
    }
  }

  _shouldKeepConnections() {
    return Boolean(
      this.joined ||
        this._roomSettings.voiceMode !== 'off' ||
        this._roomSettings.allowCarStereo !== false
    );
  }

  _reconcileAllPeers() {
    if (this._destroyed || !this.localId) {
      return false;
    }
    let changed = false;
    if (!this._shouldKeepConnections()) {
      for (const peerId of Array.from(this.peers.keys())) {
        this._closePeer(peerId);
        changed = true;
      }
      for (const peerId of Array.from(this._reconnectTimers.keys())) {
        this._clearReconnectTimer(peerId);
      }
      return changed;
    }
    for (const peerId of this._roomMemberIds) {
      if (this.peers.size >= MAX_PEERS) break;
      if (!this.peers.has(peerId)) {
        const created = this._createPeer(peerId);
        if (created) changed = true;
      }
    }
    return changed;
  }

  _createPeer(peerId) {
    if (this._destroyed || !this.localId || !peerId || peerId === this.localId) return null;
    if (this.peers.has(peerId)) return this.peers.get(peerId);
    if (this.peers.size >= MAX_PEERS) return null;

    this._clearReconnectTimer(peerId);

    const pc = this._createPeerConnection();
    if (!pc) return null;

    const isOfferer = shouldInitiateWebRtcOffer(this.localId, peerId);
    const peer = {
      peerId,
      pc,
      isOfferer,
      polite: !isOfferer,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      micTransceiver: null,
      stereoTransceiver: null,
      micSender: null,
      stereoSender: null,
      pendingIceCandidates: [],
      iceBuffer: [],
      iceFlushTimer: null,
      disconnectTimer: null,
      reconnectTimer: null,
      remoteTrackMap: {
        micStreamId: null,
        stereoStreamId: null,
        micMid: null,
        stereoMid: null,
      },
      remoteTracks: {
        mic: null,
        stereo: null,
      },
      _offerEpoch: 0,
      _needsNegotiation: false,
      _lastSentTrackMapJson: null,
      _signalQueue: Promise.resolve(),
    };

    const knownVoiceState = this.peerVoiceStates.get(peerId);
    if (knownVoiceState?.trackMap) {
      this._applyRemoteTrackMap(peer, knownVoiceState.trackMap);
    }

    this.peers.set(peerId, peer);

    pc.onicecandidate = (ev) => {
      if (this._destroyed || this.peers.get(peerId) !== peer) return;
      if (ev?.candidate) {
        const cand =
          typeof ev.candidate.toJSON === 'function'
            ? ev.candidate.toJSON()
            : {
                candidate: ev.candidate.candidate,
                sdpMid: ev.candidate.sdpMid,
                sdpMLineIndex: ev.candidate.sdpMLineIndex,
              };
        peer.iceBuffer.push(cand);
        if (peer.iceBuffer.length >= MAX_ICE_BATCH_SIZE) {
          this._flushIceBuffer(peer);
        } else if (!peer.iceFlushTimer) {
          peer.iceFlushTimer = setTimeout(() => {
            peer.iceFlushTimer = null;
            this._flushIceBuffer(peer);
          }, this.iceBatchMs);
        }
      } else {
        this._flushIceBuffer(peer);
      }
    };

    pc.ontrack = (ev) => {
      if (this._destroyed || this.peers.get(peerId) !== peer) return;
      this._handleRemoteTrack(peer, ev);
    };

    pc.onnegotiationneeded = () => {
      if (this._destroyed || this.peers.get(peerId) !== peer) return;
      if (pc.signalingState === 'closed') return;
      if (!peer.isOfferer && !pc.currentRemoteDescription && !pc.remoteDescription) return;
      if (peer.makingOffer || pc.signalingState !== 'stable') {
        peer._needsNegotiation = true;
        return;
      }
      this._negotiateOffer(peer);
    };

    const handleConnChange = () => {
      if (this._destroyed || this.peers.get(peerId) !== peer) return;
      const state = pc.connectionState || pc.iceConnectionState || 'new';
      if (state === 'connected' || state === 'completed') {
        if (peer.disconnectTimer) {
          clearTimeout(peer.disconnectTimer);
          peer.disconnectTimer = null;
        }
      } else if (state === 'disconnected') {
        if (!peer.disconnectTimer) {
          peer.disconnectTimer = setTimeout(() => {
            peer.disconnectTimer = null;
            if (this._destroyed || this.peers.get(peerId) !== peer) return;
            const cur = pc.connectionState || pc.iceConnectionState;
            if (cur === 'disconnected') {
              if (typeof pc.restartIce === 'function') {
                try {
                  pc.restartIce();
                } catch {
                  // ignore
                }
              }
              if (peer.isOfferer) {
                this._negotiateOffer(peer, { iceRestart: true });
              }
            }
          }, DISCONNECT_RESTART_MS);
        }
      } else if (state === 'failed' || state === 'closed') {
        this._closePeer(peerId);
        if (!this._destroyed && this._roomMemberIds.has(peerId) && this._shouldKeepConnections()) {
          this._clearReconnectTimer(peerId);
          const t = setTimeout(() => {
            const entry = this._reconnectTimers.get(peerId);
            if (entry?.timer === t) {
              this._reconnectTimers.delete(peerId);
            }
            if (peer.reconnectTimer === t) {
              peer.reconnectTimer = null;
            }
            if (
              !this._destroyed &&
              this._roomMemberIds.has(peerId) &&
              !this.peers.has(peerId) &&
              this._shouldKeepConnections()
            ) {
              this._createPeer(peerId);
              this._notifyState();
            }
          }, FAILED_RECONNECT_MS);
          if (typeof t?.unref === 'function') t.unref();
          peer.reconnectTimer = t;
          this._reconnectTimers.set(peerId, { timer: t, peer });
        }
        this._notifyState();
        return;
      }
      this._notifyState();
    };

    pc.onconnectionstatechange = handleConnChange;
    pc.oniceconnectionstatechange = handleConnChange;

    if (isOfferer) {
      const micTx = this._computeEffectiveMicTx();
      const hasMic = Boolean(this.joined && this._micTrack);
      const stereoActive = this._isLocalStereoTxActive();

      if (typeof pc.addTransceiver === 'function') {
        try {
          peer.micTransceiver = pc.addTransceiver(hasMic ? this._micTrack : 'audio', {
            direction: hasMic ? 'sendrecv' : 'recvonly',
            streams: this._micStream ? [this._micStream] : [],
          });
          peer.micSender = peer.micTransceiver?.sender || null;
          if (hasMic && this._micTrack) this._micTrack.enabled = micTx;
        } catch {
          peer.micTransceiver = null;
        }

        try {
          peer.stereoTransceiver = pc.addTransceiver(stereoActive && this._stereoTrack ? this._stereoTrack : 'audio', {
            direction: stereoActive && this._stereoTrack ? 'sendrecv' : 'recvonly',
            streams: this._stereoStream ? [this._stereoStream] : [],
          });
          peer.stereoSender = peer.stereoTransceiver?.sender || null;
        } catch {
          peer.stereoTransceiver = null;
        }
      } else if (typeof pc.addTrack === 'function') {
        if (hasMic && this._micTrack && this._micStream) {
          peer.micSender = pc.addTrack(this._micTrack, this._micStream);
          this._micTrack.enabled = micTx;
        }
        if (stereoActive && this._stereoTrack && this._stereoStream) {
          peer.stereoSender = pc.addTrack(this._stereoTrack, this._stereoStream);
        }
      }

      queueMicrotask(() => {
        if (
          !this._destroyed &&
          this.peers.get(peerId) === peer &&
          !peer.makingOffer &&
          !pc.localDescription &&
          pc.signalingState === 'stable'
        ) {
          this._negotiateOffer(peer);
        }
      });
    }

    return peer;
  }

  async _negotiateOffer(peer, { iceRestart = false } = {}) {
    const { pc, peerId } = peer;
    if (this._destroyed || this.peers.get(peerId) !== peer || !pc || pc.signalingState === 'closed') {
      return;
    }
    if (peer.makingOffer) {
      peer._needsNegotiation = true;
      return;
    }
    if (!peer.isOfferer && !pc.currentRemoteDescription && !pc.remoteDescription) return;
    if (!iceRestart && pc.signalingState !== 'stable') {
      peer._needsNegotiation = true;
      return;
    }

    const offerEpoch = peer._offerEpoch;
    peer._needsNegotiation = false;
    peer.makingOffer = true;
    try {
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (
        this._destroyed ||
        this.peers.get(peerId) !== peer ||
        pc.signalingState === 'closed' ||
        offerEpoch !== peer._offerEpoch ||
        (!iceRestart && pc.signalingState !== 'stable')
      ) {
        return;
      }
      await pc.setLocalDescription(offer);
      if (
        this._destroyed ||
        this.peers.get(peerId) !== peer ||
        pc.signalingState === 'closed' ||
        offerEpoch !== peer._offerEpoch
      ) {
        return;
      }

      const trackMap = this._buildLocalTrackMap(peer);
      peer._lastSentTrackMapJson = JSON.stringify(trackMap);
      this._sendSignal({
        targetId: peerId,
        signalType: 'offer',
        sdp: this._serializeSdp(pc.localDescription || offer),
        trackMap,
      });
    } catch {
      // Ignore signaling errors on closing connections
    } finally {
      peer.makingOffer = false;
      if (
        peer._needsNegotiation &&
        !this._destroyed &&
        this.peers.get(peerId) === peer &&
        pc.signalingState === 'stable' &&
        (peer.isOfferer || pc.currentRemoteDescription || pc.remoteDescription)
      ) {
        queueMicrotask(() => {
          if (
            !this._destroyed &&
            this.peers.get(peerId) === peer &&
            !peer.makingOffer &&
            peer._needsNegotiation &&
            pc.signalingState === 'stable'
          ) {
            this._negotiateOffer(peer);
          }
        });
      }
    }
  }

  _flushIceBuffer(peer) {
    if (peer.iceFlushTimer) {
      clearTimeout(peer.iceFlushTimer);
      peer.iceFlushTimer = null;
    }
    if (!peer.iceBuffer.length) return;
    if (this._destroyed || this.peers.get(peer.peerId) !== peer) {
      peer.iceBuffer.length = 0;
      return;
    }
    const candidates = peer.iceBuffer.splice(0, peer.iceBuffer.length);
    this._sendSignal({
      targetId: peer.peerId,
      signalType: 'ice_batch',
      candidates,
    });
  }

  _bindLocalTracksToAnswerer(peer) {
    const pc = peer.pc;
    if (!pc || pc.signalingState === 'closed') return;

    const hasMic = Boolean(this.joined && this._micTrack);
    const micTx = this._computeEffectiveMicTx();
    const stereoActive = this._isLocalStereoTxActive();

    const transceivers = typeof pc.getTransceivers === 'function' ? pc.getTransceivers() || [] : null;
    if (transceivers && transceivers.length > 0) {
      if (transceivers[0]) {
        peer.micTransceiver = transceivers[0];
        peer.micSender = transceivers[0].sender || null;
        try {
          transceivers[0].direction = hasMic ? 'sendrecv' : 'recvonly';
        } catch {
          // ignore
        }
        if (hasMic && this._micTrack) {
          this._micTrack.enabled = micTx;
        }
        try {
          const res = transceivers[0].sender?.replaceTrack?.(hasMic && this._micTrack ? this._micTrack : null);
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          // ignore
        }
      }
      if (transceivers[1]) {
        peer.stereoTransceiver = transceivers[1];
        peer.stereoSender = transceivers[1].sender || null;
        try {
          transceivers[1].direction = stereoActive && this._stereoTrack ? 'sendrecv' : 'recvonly';
        } catch {
          // ignore
        }
        try {
          const res = transceivers[1].sender?.replaceTrack?.(
            stereoActive && this._stereoTrack ? this._stereoTrack : null
          );
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          // ignore
        }
      }
    } else if (typeof pc.addTrack === 'function') {
      if (peer.micSender && typeof peer.micSender.replaceTrack === 'function') {
        if (hasMic && this._micTrack) this._micTrack.enabled = micTx;
        try {
          const res = peer.micSender.replaceTrack(hasMic && this._micTrack ? this._micTrack : null);
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          // ignore
        }
      } else if (!peer.micSender && hasMic && this._micTrack && this._micStream) {
        peer.micSender = pc.addTrack(this._micTrack, this._micStream);
        this._micTrack.enabled = micTx;
      }
      if (peer.stereoSender && typeof peer.stereoSender.replaceTrack === 'function') {
        try {
          const res = peer.stereoSender.replaceTrack(
            stereoActive && this._stereoTrack ? this._stereoTrack : null
          );
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch {
          // ignore
        }
      } else if (!peer.stereoSender && stereoActive && this._stereoTrack && this._stereoStream) {
        peer.stereoSender = pc.addTrack(this._stereoTrack, this._stereoStream);
      }
    }
  }

  _isKnownOrAllowableRemotePeer(fromId) {
    if (this._roomMemberIds.has(fromId)) return true;
    const roomPlayers = this.multiplayer?.roomState?.players;
    const hasRoomPlayers = Array.isArray(roomPlayers) && roomPlayers.length > 0;
    if (hasRoomPlayers && roomPlayers.some((p) => String(p?.id ?? p?.playerId) === fromId)) {
      return true;
    }
    if (this._hasSyncedRoomMembers || this._roomMemberIds.size > 0 || hasRoomPlayers) {
      return false;
    }
    return true;
  }

  handleRtcSignal(msg) {
    if (this._destroyed || !msg || typeof msg !== 'object') return Promise.resolve();
    if (this._processedSignals.has(msg)) return Promise.resolve();
    this._processedSignals.add(msg);

    const fromId = msg.fromId ? String(msg.fromId) : null;
    if (!fromId || (this.localId && fromId === this.localId)) return Promise.resolve();
    if (msg.targetId && this.localId && String(msg.targetId) !== this.localId) return Promise.resolve();

    let peer = this.peers.get(fromId);
    if (!peer) {
      if (!this._isKnownOrAllowableRemotePeer(fromId)) return Promise.resolve();
      if (this.peers.size >= MAX_PEERS) return Promise.resolve();
      if (!this.localId && this.multiplayer?.playerId) {
        this.localId = String(this.multiplayer.playerId);
      }
      if (!this.localId) return Promise.resolve();
      peer = this._createPeer(fromId);
      if (!peer) return Promise.resolve();
    }

    peer._signalQueue = peer._signalQueue
      .then(() => this._processPeerSignal(peer, msg))
      .catch(() => {});
    return peer._signalQueue;
  }

  async _processPeerSignal(peer, msg) {
    const { pc, peerId } = peer;
    if (this._destroyed || this.peers.get(peerId) !== peer || !pc || pc.signalingState === 'closed') {
      return;
    }

    const type = msg.signalType;

    if (type === 'track_map') {
      if (msg.trackMap) {
        this._applyRemoteTrackMap(peer, msg.trackMap);
        this._reconcileRemoteTracks(peer);
      }
      return;
    }

    if (type === 'ice' || type === 'ice_batch') {
      const list =
        type === 'ice_batch'
          ? Array.isArray(msg.candidates)
            ? msg.candidates
            : []
          : msg.candidate
            ? [msg.candidate]
            : [];
      const limit = type === 'ice_batch' ? Math.min(list.length, MAX_INCOMING_ICE_BATCH_INSPECT) : list.length;
      for (let i = 0; i < limit; i++) {
        const cand = list[i];
        if (!cand) continue;
        if (pc.remoteDescription && pc.remoteDescription.type) {
          await this._addIceCandidateSafe(pc, cand);
        } else if (peer.pendingIceCandidates.length < MAX_PENDING_ICE_CANDIDATES) {
          peer.pendingIceCandidates.push(cand);
        }
      }
      return;
    }

    if (type === 'offer') {
      const readyForOffer =
        !peer.makingOffer &&
        (pc.signalingState === 'stable' || peer.isSettingRemoteAnswerPending);
      const offerCollision = !readyForOffer;
      peer.ignoreOffer = !peer.polite && offerCollision;
      if (peer.ignoreOffer) return;
      peer._offerEpoch++;

      if (offerCollision && pc.signalingState === 'have-local-offer') {
        try {
          await pc.setLocalDescription({ type: 'rollback' });
        } catch {
          // ignore rollback error on mocks
        }
      }

      if (this._destroyed || this.peers.get(peerId) !== peer || pc.signalingState === 'closed') return;
      await pc.setRemoteDescription(this._wrapSdp(msg.sdp));
      if (this._destroyed || this.peers.get(peerId) !== peer || pc.signalingState === 'closed') return;

      if (msg.trackMap) {
        this._applyRemoteTrackMap(peer, msg.trackMap);
        this._reconcileRemoteTracks(peer);
      }

      this._bindLocalTracksToAnswerer(peer);
      await this._drainPendingIce(peer);
      if (this._destroyed || this.peers.get(peerId) !== peer || pc.signalingState === 'closed') return;

      const answer = await pc.createAnswer();
      if (this._destroyed || this.peers.get(peerId) !== peer || pc.signalingState === 'closed') return;
      await pc.setLocalDescription(answer);
      if (this._destroyed || this.peers.get(peerId) !== peer || pc.signalingState === 'closed') return;

      const trackMap = this._buildLocalTrackMap(peer);
      peer._lastSentTrackMapJson = JSON.stringify(trackMap);
      this._sendSignal({
        targetId: peerId,
        signalType: 'answer',
        sdp: this._serializeSdp(pc.localDescription || answer),
        trackMap,
      });
      if (
        peer._needsNegotiation &&
        !this._destroyed &&
        this.peers.get(peerId) === peer &&
        pc.signalingState === 'stable' &&
        !peer.makingOffer
      ) {
        await this._negotiateOffer(peer);
      }
      return;
    }

    if (type === 'answer') {
      if (pc.signalingState === 'closed') return;
      peer.isSettingRemoteAnswerPending = true;
      try {
        await pc.setRemoteDescription(this._wrapSdp(msg.sdp));
        if (this._destroyed || this.peers.get(peerId) !== peer || pc.signalingState === 'closed') return;
        if (msg.trackMap) {
          this._applyRemoteTrackMap(peer, msg.trackMap);
          this._reconcileRemoteTracks(peer);
        }
        await this._drainPendingIce(peer);
      } finally {
        peer.isSettingRemoteAnswerPending = false;
      }
      if (
        peer._needsNegotiation &&
        !this._destroyed &&
        this.peers.get(peerId) === peer &&
        pc.signalingState === 'stable' &&
        !peer.makingOffer &&
        (peer.isOfferer || pc.currentRemoteDescription || pc.remoteDescription)
      ) {
        await this._negotiateOffer(peer);
      }
    }
  }

  async _drainPendingIce(peer) {
    if (!peer.pendingIceCandidates.length) return;
    const queued = peer.pendingIceCandidates.splice(0, peer.pendingIceCandidates.length);
    for (let i = 0; i < queued.length; i++) {
      if (this._destroyed || this.peers.get(peer.peerId) !== peer || peer.pc?.signalingState === 'closed') {
        return;
      }
      await this._addIceCandidateSafe(peer.pc, queued[i]);
    }
  }

  async _addIceCandidateSafe(pc, candidate) {
    try {
      await pc.addIceCandidate(this._wrapIceCandidate(candidate));
    } catch {
      // Ignore stale ICE candidates during glare/teardown
    }
  }

  handleVoiceState(msg) {
    if (this._destroyed || !msg || typeof msg !== 'object') return;
    if (this._processedVoiceStates.has(msg)) return;
    this._processedVoiceStates.add(msg);

    const pid = msg.playerId ? String(msg.playerId) : null;
    if (!pid || (this.localId && pid === this.localId)) return;

    const peer = this.peers.get(pid);
    if (msg.left === true) {
      this.peerVoiceStates.delete(pid);
      if (!this._hasSyncedRoomMembers || this._roomMemberIds.has(pid)) {
        this._liveVoiceStatePeerIds.add(pid);
      }
      if (peer) {
        peer.remoteTrackMap = {
          micStreamId: null,
          stereoStreamId: null,
          micMid: null,
          stereoMid: null,
        };
      }
      this._notifyState();
      return;
    }

    this._liveVoiceStatePeerIds.add(pid);
    const prev = this.peerVoiceStates.get(pid);
    const nextTrackMap =
      msg.trackMap === null
        ? null
        : msg.trackMap !== undefined
          ? msg.trackMap
          : prev?.trackMap || null;
    this.peerVoiceStates.set(pid, {
      playerId: pid,
      joined: Boolean(msg.joined),
      micMuted: Boolean(msg.micMuted),
      speaking: Boolean(msg.speaking),
      carStereoActive: Boolean(msg.carStereoActive),
      trackMap: nextTrackMap,
      updatedAt: Date.now(),
    });

    if (peer) {
      if (msg.trackMap === null) {
        peer.remoteTrackMap = {
          micStreamId: null,
          stereoStreamId: null,
          micMid: null,
          stereoMid: null,
        };
      } else if (msg.trackMap) {
        this._applyRemoteTrackMap(peer, msg.trackMap);
        this._reconcileRemoteTracks(peer);
      }
    }

    this._notifyState();
  }

  _applyRemoteTrackMap(peer, trackMap) {
    if (!peer || !trackMap || typeof trackMap !== 'object') return;
    if (trackMap.micStreamId !== undefined) peer.remoteTrackMap.micStreamId = trackMap.micStreamId || null;
    if (trackMap.stereoStreamId !== undefined) peer.remoteTrackMap.stereoStreamId = trackMap.stereoStreamId || null;
    if (trackMap.micMid !== undefined && trackMap.micMid !== null) peer.remoteTrackMap.micMid = String(trackMap.micMid);
    if (trackMap.stereoMid !== undefined && trackMap.stereoMid !== null) peer.remoteTrackMap.stereoMid = String(trackMap.stereoMid);
  }

  _classifyTrackKind(peer, mid, streamId, transceiver) {
    const tm = peer.remoteTrackMap;
    if (mid !== null && mid !== undefined) {
      const mStr = String(mid);
      if (tm.micMid !== null && mStr === String(tm.micMid)) return 'mic';
      if (tm.stereoMid !== null && mStr === String(tm.stereoMid)) return 'stereo';
    }
    if (streamId) {
      if (tm.micStreamId && streamId === tm.micStreamId) return 'mic';
      if (tm.stereoStreamId && streamId === tm.stereoStreamId) return 'stereo';
    }
    if (transceiver && typeof peer.pc?.getTransceivers === 'function') {
      const idx = peer.pc.getTransceivers().indexOf(transceiver);
      if (idx === 0) return 'mic';
      if (idx === 1) return 'stereo';
    }
    if (!peer.remoteTracks.mic) return 'mic';
    return 'stereo';
  }

  _handleRemoteTrack(peer, ev) {
    const track = ev?.track;
    if (!track) return;
    const rawStream = ev?.streams?.[0] || null;
    const streamId = rawStream?.id || null;
    const stream = rawStream || this._wrapTrackInStream(track);
    const mid = ev?.transceiver?.mid ?? null;
    const kind = this._classifyTrackKind(peer, mid, streamId, ev?.transceiver || null);

    this._attachRemoteTrackSink(peer, kind, track, stream, mid, streamId);
  }

  _attachRemoteTrackSink(peer, kind, track, stream, mid, streamId) {
    const existing = peer.remoteTracks[kind];
    if (existing && existing.track === track && existing.stream === stream) {
      existing.mid = mid;
      existing.streamId = streamId;
      return;
    }
    if (existing) {
      this._cleanupRemoteSlot(existing);
    }

    let audioEl = null;
    if (this._audioElementFactory) {
      try {
        audioEl = this._audioElementFactory();
      } catch {
        audioEl = null;
      }
    } else if (typeof globalThis !== 'undefined' && globalThis.document && typeof globalThis.document.createElement === 'function') {
      audioEl = globalThis.document.createElement('audio');
    }

    if (audioEl) {
      audioEl.autoplay = true;
      audioEl.playsInline = true;
      audioEl.controls = false;
      audioEl.setAttribute?.('aria-hidden', 'true');
      audioEl.setAttribute?.('playsinline', '');
      audioEl.setAttribute?.('webkit-playsinline', '');
      audioEl.srcObject = stream;
      if (audioEl.style) {
        if (audioEl.style.display === 'none') audioEl.style.display = '';
        Object.assign(audioEl.style, {
          position: 'fixed',
          width: '1px',
          height: '1px',
          opacity: '0.001',
          pointerEvents: 'none',
          left: '-9999px',
          top: '-9999px',
        });
      }
      if (typeof globalThis !== 'undefined' && globalThis.document?.body?.appendChild) {
        try {
          globalThis.document.body.appendChild(audioEl);
        } catch {
          // ignore DOM append errors on minimal mocks
        }
      }
    }

    let sourceNode = null;
    let gainNode = null;
    let pannerNode = null;
    let usingFallbackEl = false;

    const ctx = this._ensureAudioGraph();
    if (ctx && stream && typeof ctx.createMediaStreamSource === 'function' && typeof ctx.createGain === 'function') {
      try {
        sourceNode = ctx.createMediaStreamSource(stream);
        gainNode = ctx.createGain();
        gainNode.gain.value = 0;
        pannerNode = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

        const masterDest =
          kind === 'stereo'
            ? this._carStereoRxMasterGain || ctx.destination
            : this._voiceRxMasterGain || ctx.destination;

        if (pannerNode) {
          sourceNode.connect(gainNode);
          gainNode.connect(pannerNode);
          pannerNode.connect(masterDest);
        } else {
          sourceNode.connect(gainNode);
          gainNode.connect(masterDest);
        }

        if (audioEl) {
          audioEl.muted = true;
        }
      } catch {
        try {
          sourceNode?.disconnect?.();
        } catch {
          // ignore
        }
        try {
          gainNode?.disconnect?.();
        } catch {
          // ignore
        }
        sourceNode = null;
        gainNode = null;
        pannerNode = null;
        usingFallbackEl = true;
      }
    } else {
      usingFallbackEl = true;
    }

    if (usingFallbackEl && audioEl) {
      audioEl.muted = false;
      audioEl.volume = 0;
    }

    if (audioEl && typeof audioEl.play === 'function') {
      try {
        const res = audioEl.play();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // ignore autoplay block until user gesture
      }
    }

    peer.remoteTracks[kind] = {
      kind,
      track,
      stream,
      mid,
      streamId,
      audioEl,
      sourceNode,
      gainNode,
      pannerNode,
      usingFallbackEl,
    };
  }

  _reconcileRemoteTracks(peer) {
    const micSlot = peer.remoteTracks.mic;
    const stereoSlot = peer.remoteTracks.stereo;
    const tm = peer.remoteTrackMap;

    const slotMatches = (slot, targetKind) => {
      if (!slot) return false;
      const targetMid = targetKind === 'mic' ? tm.micMid : tm.stereoMid;
      const targetStreamId = targetKind === 'mic' ? tm.micStreamId : tm.stereoStreamId;
      if (targetMid !== null && slot.mid !== null && String(slot.mid) === String(targetMid)) return true;
      if (targetStreamId && slot.streamId && slot.streamId === targetStreamId) return true;
      return false;
    };

    const micIsStereo = slotMatches(micSlot, 'stereo') && !slotMatches(micSlot, 'mic');
    const stereoIsMic = slotMatches(stereoSlot, 'mic') && !slotMatches(stereoSlot, 'stereo');

    if (micIsStereo || stereoIsMic) {
      if (micIsStereo && !stereoIsMic && stereoSlot && stereoSlot !== micSlot) {
        this._cleanupRemoteSlot(stereoSlot);
      }
      if (stereoIsMic && !micIsStereo && micSlot && micSlot !== stereoSlot) {
        this._cleanupRemoteSlot(micSlot);
      }
      peer.remoteTracks.mic = stereoIsMic ? stereoSlot : micIsStereo ? null : micSlot;
      peer.remoteTracks.stereo = micIsStereo ? micSlot : stereoIsMic ? null : stereoSlot;
      if (peer.remoteTracks.mic) {
        peer.remoteTracks.mic.kind = 'mic';
        this._reconnectSlotMaster(peer.remoteTracks.mic, 'mic');
      }
      if (peer.remoteTracks.stereo) {
        peer.remoteTracks.stereo.kind = 'stereo';
        this._reconnectSlotMaster(peer.remoteTracks.stereo, 'stereo');
      }
    }
  }

  _reconnectSlotMaster(slot, kind) {
    const ctx = this._getAudioContext();
    if (!ctx || !slot?.gainNode) return;
    const masterDest =
      kind === 'stereo'
        ? this._carStereoRxMasterGain || ctx.destination
        : this._voiceRxMasterGain || ctx.destination;
    const tail = slot.pannerNode || slot.gainNode;
    try {
      tail.disconnect?.();
    } catch {
      // ignore
    }
    try {
      tail.connect?.(masterDest);
    } catch {
      // ignore
    }
  }

  _retryBlockedAudioElements() {
    for (const peer of this.peers.values()) {
      for (const slot of [peer.remoteTracks.mic, peer.remoteTracks.stereo]) {
        if (slot?.audioEl && slot.audioEl.paused !== false && typeof slot.audioEl.play === 'function') {
          try {
            const res = slot.audioEl.play();
            if (res && typeof res.catch === 'function') res.catch(() => {});
          } catch {
            // ignore
          }
        }
      }
    }
  }

  _cleanupRemoteSlot(slot) {
    if (!slot) return;
    try {
      slot.sourceNode?.disconnect?.();
    } catch {
      // ignore
    }
    try {
      slot.gainNode?.disconnect?.();
    } catch {
      // ignore
    }
    try {
      slot.pannerNode?.disconnect?.();
    } catch {
      // ignore
    }
    if (slot.audioEl) {
      try {
        slot.audioEl.pause?.();
      } catch {
        // ignore
      }
      try {
        slot.audioEl.srcObject = null;
      } catch {
        // ignore
      }
      try {
        if (typeof slot.audioEl.remove === 'function') {
          slot.audioEl.remove();
        } else {
          slot.audioEl.parentNode?.removeChild?.(slot.audioEl);
        }
      } catch {
        // ignore
      }
    }
  }

  _clearReconnectTimer(peerId) {
    const entry = this._reconnectTimers.get(peerId);
    if (!entry) return;
    clearTimeout(entry.timer);
    if (entry.peer && entry.peer.reconnectTimer === entry.timer) {
      entry.peer.reconnectTimer = null;
    }
    this._reconnectTimers.delete(peerId);
  }

  _closePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);

    if (peer.iceFlushTimer) {
      clearTimeout(peer.iceFlushTimer);
      peer.iceFlushTimer = null;
    }
    if (peer.disconnectTimer) {
      clearTimeout(peer.disconnectTimer);
      peer.disconnectTimer = null;
    }
    if (peer.reconnectTimer) {
      clearTimeout(peer.reconnectTimer);
      peer.reconnectTimer = null;
    }
    this._clearReconnectTimer(peerId);
    peer.iceBuffer.length = 0;
    peer.pendingIceCandidates.length = 0;

    this._cleanupRemoteSlot(peer.remoteTracks.mic);
    this._cleanupRemoteSlot(peer.remoteTracks.stereo);
    peer.remoteTracks.mic = null;
    peer.remoteTracks.stereo = null;

    if (peer.pc) {
      peer.pc.onicecandidate = null;
      peer.pc.ontrack = null;
      peer.pc.onnegotiationneeded = null;
      peer.pc.onconnectionstatechange = null;
      peer.pc.oniceconnectionstatechange = null;
      try {
        peer.pc.close?.();
      } catch {
        // ignore
      }
    }
  }

  _setAudioParamSmooth(param, value, now, immediate = false) {
    if (!param) return;
    if (!immediate && typeof param.setTargetAtTime === 'function') {
      try {
        param.setTargetAtTime(value, now, 0.04);
        return;
      } catch {
        // fallback to direct assignment
      }
    }
    param.value = value;
  }

  _applySlotGainAndPan(slot, gain, pan, masterVolume, now, immediate = false) {
    if (!slot) return;
    const clampedGain = clamp(gain, 0, 1);
    const clampedPan = clamp(pan, -1, 1);

    if (slot.gainNode?.gain) {
      this._setAudioParamSmooth(slot.gainNode.gain, clampedGain, now, immediate);
    }
    if (slot.pannerNode?.pan) {
      this._setAudioParamSmooth(slot.pannerNode.pan, clampedPan, now, immediate);
    }
    if (slot.usingFallbackEl && slot.audioEl) {
      slot.audioEl.volume = clamp(clampedGain * masterVolume, 0, 1);
    }
  }

  updateSpatialAudio({
    listenerPos = null,
    camRightX = undefined,
    camRightZ = undefined,
    fallbackYaw = 0,
    localRole = 'runner',
    localAlive = true,
    remotePlayersMap = null,
    roomSettings = null,
    isLobbyIdle = false,
    allowLocalCarStereoPlayback = undefined,
    allowLocalCarStereoTx = undefined,
  } = {}) {
    if (this._destroyed) return;

    const prevLocalAlive = this._localAlive;
    const nextLocalAlive = localAlive !== false;
    this._localAlive = nextLocalAlive;
    const prevStereoPlaybackAllowed = this._localCarStereoPlaybackAllowed;
    const prevStereoTxAllowed = this._localCarStereoTxAllowed;
    if (allowLocalCarStereoPlayback !== undefined) {
      this._localCarStereoPlaybackAllowed = Boolean(allowLocalCarStereoPlayback);
    } else if (isLobbyIdle) {
      this._localCarStereoPlaybackAllowed = false;
    }
    if (allowLocalCarStereoTx !== undefined) {
      this._localCarStereoTxAllowed = Boolean(allowLocalCarStereoTx);
    } else if (isLobbyIdle) {
      this._localCarStereoTxAllowed = false;
    }
    let carStereoPolicyChanged =
      prevLocalAlive !== nextLocalAlive ||
      prevStereoPlaybackAllowed !== this._localCarStereoPlaybackAllowed ||
      prevStereoTxAllowed !== this._localCarStereoTxAllowed;
    let shouldReconcilePeers = false;
    if (roomSettings !== undefined && roomSettings !== null) {
      const prevAllowStereo = this._roomSettings.allowCarStereo;
      const prevKeepConnections = this._shouldKeepConnections();
      this._roomSettings = normalizeRoomSettings(roomSettings);
      if (prevAllowStereo !== this._roomSettings.allowCarStereo) {
        carStereoPolicyChanged = true;
      }
      const nextKeepConnections = this._shouldKeepConnections();
      if (
        prevKeepConnections !== nextKeepConnections ||
        (!nextKeepConnections && (this.peers.size > 0 || this._reconnectTimers.size > 0))
      ) {
        shouldReconcilePeers = true;
      }
    }
    let stateDirty = false;
    if (carStereoPolicyChanged) {
      this.syncCarStereoTrack({ force: false });
      this._broadcastVoiceStateIfChanged();
      if (prevLocalAlive !== nextLocalAlive) {
        stateDirty = true;
      }
    }
    if (shouldReconcilePeers && this._reconcileAllPeers()) {
      stateDirty = true;
    }
    if (stateDirty) {
      this._notifyState();
    }

    // 1. Update local mic speaking meter with hysteresis
    const nowMs = Date.now();
    let nextSpeaking = false;
    if (this.joined && this._localAnalyser && this._analyserBuffer && this._computeEffectiveMicTx()) {
      try {
        this._localAnalyser.getByteTimeDomainData(this._analyserBuffer);
        let sumSq = 0;
        const len = this._analyserBuffer.length;
        for (let i = 0; i < len; i++) {
          const sample = (this._analyserBuffer[i] - 128) / 128;
          sumSq += sample * sample;
        }
        const rms = len > 0 ? Math.sqrt(sumSq / len) : 0;
        if (rms > SPEAKING_RMS_THRESHOLD) {
          this._speakingHoldUntil = nowMs + SPEAKING_HOLD_MS;
          nextSpeaking = true;
        } else if (nowMs < this._speakingHoldUntil) {
          nextSpeaking = true;
        }
      } catch {
        nextSpeaking = false;
      }
    }
    if (nextSpeaking !== this.speaking) {
      this.speaking = nextSpeaking;
      this._broadcastVoiceStateIfChanged();
      this._notifyState();
    }

    // 2. Sync local Car Stereo playback state independently of mic mute
    this._syncSoundManagerCarStereoPlayback();

    // 3. Spatialize all active remote peers
    const ctx = this._getAudioContext();
    const audioNow = ctx?.currentTime ?? 0;
    const voiceMode = this._roomSettings.voiceMode;
    const maxDistanceMeters = this._roomSettings.voiceProximityMeters;
    const allowOpenSpectatorVoice = this._roomSettings.allowOpenSpectatorVoice;
    const allowCarStereo = this._roomSettings.allowCarStereo;

    for (const [peerId, peer] of this.peers) {
      const rp = lookupRemotePlayer(remotePlayersMap, peerId);
      const remoteRole = rp?.playerRole || 'runner';
      const remoteAlive = rp ? rp.alive !== false : true;
      const peerMuted = this.isPeerMuted(peerId);

      const perms = resolvePeerAudioPermissions({
        voiceMode,
        allowOpenSpectatorVoice,
        allowCarStereo,
        localPlayerRole: localRole,
        localAlive: this._localAlive,
        remotePlayerRole: remoteRole,
        remoteAlive,
        peerMuted,
        localCarRadioEnabled: this.carRadioEnabled,
      });

      const hasRemotePos = Boolean(
        rp &&
          typeof rp.x === 'number' &&
          Number.isFinite(rp.x) &&
          typeof rp.z === 'number' &&
          Number.isFinite(rp.z)
      );
      const prox =
        !isLobbyIdle && listenerPos && hasRemotePos
          ? computeProximityAudio({
              listenerPos,
              sourcePos: rp,
              camRightX,
              camRightZ,
              fallbackYaw,
              maxDistanceMeters,
            })
          : null;
      const hasValidProx = Boolean(prox && Number.isFinite(prox.distance));

      let targetVoiceGain = 0;
      let targetVoicePan = 0;
      if (perms.hearVoice) {
        if (voiceMode === 'proximity') {
          if (remoteAlive === false || isLobbyIdle || !hasRemotePos) {
            targetVoiceGain = perms.voiceScale;
            targetVoicePan = 0;
          } else if (hasValidProx) {
            targetVoiceGain = prox.gain * perms.voiceScale;
            targetVoicePan = prox.pan;
          }
        } else {
          targetVoiceGain = perms.voiceScale;
          targetVoicePan = 0;
        }
      }

      let targetStereoGain = 0;
      let targetStereoPan = 0;
      if (!isLobbyIdle && perms.hearCarStereo && hasValidProx) {
        targetStereoGain = prox.gain * perms.stereoScale;
        targetStereoPan = prox.pan;
      }

      this._applySlotGainAndPan(peer.remoteTracks.mic, targetVoiceGain, targetVoicePan, this.voiceVolume, audioNow);
      this._applySlotGainAndPan(
        peer.remoteTracks.stereo,
        targetStereoGain,
        targetStereoPan,
        this.carStereoVolume,
        audioNow
      );
    }
  }

  getUiSnapshot() {
    const peerStates = {};
    for (const [id, st] of this.peerVoiceStates) {
      peerStates[id] = { ...st };
    }
    for (const [id, peer] of this.peers) {
      if (!peerStates[id]) {
        peerStates[id] = {
          playerId: id,
          joined: false,
          micMuted: true,
          speaking: false,
          carStereoActive: false,
          trackMap: peer.remoteTrackMap ? { ...peer.remoteTrackMap } : null,
        };
      }
      peerStates[id].connectionState = peer.pc?.connectionState || peer.pc?.iceConnectionState || 'new';
      peerStates[id].mutedByMe = this.mutedPeerIds.has(id);
    }

    return {
      joined: this.joined,
      micSupported: this.micSupported,
      micError: this.micError,
      micMuted: this.micMuted,
      effectiveMicTx: this._computeEffectiveMicTx(),
      micMode: this.micMode,
      pttActive: this.pttActive,
      speaking: this.speaking,
      carRadioEnabled: this.carRadioEnabled,
      voiceVolume: this.voiceVolume,
      carStereoVolume: this.carStereoVolume,
      peerStates,
      activePeerCount: this.peers.size,
      mutedPeerIds: Array.from(this.mutedPeerIds),
    };
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._micRequestGen++;

    for (let i = 0; i < this._unbinders.length; i++) {
      try {
        this._unbinders[i]?.();
      } catch {
        // ignore
      }
    }
    this._unbinders.length = 0;

    for (const peerId of Array.from(this.peers.keys())) {
      this._closePeer(peerId);
    }
    for (const peerId of Array.from(this._reconnectTimers.keys())) {
      this._clearReconnectTimer(peerId);
    }
    this.peers.clear();
    this.peerVoiceStates.clear();
    this._liveVoiceStatePeerIds.clear();
    this._roomMemberIds.clear();
    this._hasSyncedRoomMembers = false;
    this._lastCarStereoSync = null;

    this._cleanupLocalMic();

    try {
      this._carStereoDest?.disconnect?.();
    } catch {
      // ignore
    }
    try {
      this._voiceRxMasterGain?.disconnect?.();
    } catch {
      // ignore
    }
    try {
      this._carStereoRxMasterGain?.disconnect?.();
    } catch {
      // ignore
    }
    this._carStereoDest = null;
    this._voiceRxMasterGain = null;
    this._carStereoRxMasterGain = null;
    this._graphCtx = null;

    if (this._fallbackAudioCtx) {
      try {
        const res = this._fallbackAudioCtx.close?.();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // ignore
      }
      this._fallbackAudioCtx = null;
    }

    this.joined = false;
    this.speaking = false;
  }
}
