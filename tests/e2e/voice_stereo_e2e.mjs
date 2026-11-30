#!/usr/bin/env node
// Requirement-Driven 4-Tier E2E Test Suite for Smashy Kart Voice Chat, 3D Proximity, Car Stereo & Video-to-Audio
// Zero-Dependency Node v24 ESM (uses tests/e2e/helpers.mjs; ephemeral 127.0.0.1:0 only; no browser launches)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WORKSPACE_ROOT,
  ContractMissingError,
  assertContract,
  requireExport,
  loadModules,
  readPublicText,
  extractHtmlIds,
  extractElementBlock,
  extractMediaBlocks,
  extractCssRuleBodies,
  withLanServer,
  withMqttBroker,
  waitUntil,
  sleep,
} from './helpers.mjs';
import * as audioMod from '../../public/js/audio.js';

let _cachedVoiceMod = null;
async function loadVoiceModule() {
  if (_cachedVoiceMod) return _cachedVoiceMod;
  try {
    _cachedVoiceMod = await import('../../public/js/voice.js');
    return _cachedVoiceMod;
  } catch (err) {
    throw new ContractMissingError(`public/js/voice.js could not be loaded: ${err?.message || err}`);
  }
}

// ======================== SHARED PROTOCOL & DATA HELPERS ========================

function readPeerState(states, id) {
  if (!states) return undefined;
  if (states instanceof Map) return states.get(id);
  return Object.hasOwn(states, id) ? states[id] : undefined;
}

function countPeerStates(states) {
  if (!states) return 0;
  if (states instanceof Map) return states.size;
  return Object.keys(states).length;
}

function attachVoiceHandlers(client, { onRtcSignal, onVoiceState } = {}) {
  if (typeof client.setHandlers === 'function') {
    const h = {};
    if (onRtcSignal) h.onRtcSignal = onRtcSignal;
    if (onVoiceState) h.onVoiceState = onVoiceState;
    client.setHandlers(h);
    return;
  }
  if (onRtcSignal) client.on('rtc_signal', onRtcSignal);
  if (onVoiceState) client.on('voice_state', onVoiceState);
}

function makeTestWavBlob({ sampleRate = 22050, durationSec = 0.4, freq = 440, amp = 0.5 } = {}) {
  const numSamples = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  for (let i = 0; i < numSamples; i++) {
    const val = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
    const clamped = Math.max(-1, Math.min(1, val));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  const blob = new Blob([buffer], { type: 'audio/wav' });
  blob.name = 'test_tone.wav';
  return blob;
}

function parseMonoWavHeaderAndSamples(ab) {
  const view = new DataView(ab);
  assert.equal(view.getUint32(0, false), 0x52494646, 'WAV must have RIFF header');
  assert.equal(view.getUint32(8, false), 0x57415645, 'WAV must have WAVE header');
  assert.equal(view.getUint16(20, true), 1, 'WAV format must be PCM (1)');
  assert.equal(view.getUint16(22, true), 1, 'WAV channels must be mono (1)');
  assert.equal(view.getUint16(34, true), 16, 'WAV bitsPerSample must be 16');
  const sampleRate = view.getUint32(24, true);
  const dataBytes = view.getUint32(40, true);
  const numSamples = Math.floor(dataBytes / 2);
  const samples = new Float32Array(numSamples);
  let peak = 0;
  for (let i = 0; i < numSamples; i++) {
    const s = view.getInt16(44 + i * 2, true);
    const f = s < 0 ? s / 0x8000 : s / 0x7fff;
    samples[i] = f;
    if (Math.abs(f) > peak) peak = Math.abs(f);
  }
  return { sampleRate, numSamples, durationSec: numSamples / sampleRate, samples, peak };
}

function makeMockVideoFile({
  name = 'iphone_clip.mov',
  type = 'video/quicktime',
  size = 256 * 1024,
  forbidArrayBuffer = true,
} = {}) {
  return {
    name,
    type,
    size,
    slice(start = 0, end = 64) {
      return new Blob([new Uint8Array(Math.max(0, Math.min(64, end - start)))], { type });
    },
    async arrayBuffer() {
      if (forbidArrayBuffer) {
        throw new Error(`arrayBuffer() must not be called on video file (${name})`);
      }
      return new ArrayBuffer(64);
    },
  };
}

// ======================== SCOPED NODE GLOBAL FAKES ========================

async function withMockGlobals(overrides, fn) {
  const savedDescriptors = new Map();
  const savedUrlFns = {};
  for (const key of Object.keys(overrides)) {
    if (key === '__urlMethods') {
      savedUrlFns.createObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
      savedUrlFns.revokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    } else {
      savedDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
  }

  try {
    for (const [key, val] of Object.entries(overrides)) {
      if (key === '__urlMethods') {
        Object.defineProperty(URL, 'createObjectURL', {
          value: val.createObjectURL,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(URL, 'revokeObjectURL', {
          value: val.revokeObjectURL,
          configurable: true,
          writable: true,
        });
      } else {
        Object.defineProperty(globalThis, key, {
          value: val,
          configurable: true,
          writable: true,
        });
      }
    }
    return await fn();
  } finally {
    for (const [key, desc] of savedDescriptors.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete globalThis[key];
      }
    }
    if (Object.hasOwn(overrides, '__urlMethods')) {
      if (savedUrlFns.createObjectURL) {
        Object.defineProperty(URL, 'createObjectURL', savedUrlFns.createObjectURL);
      } else {
        delete URL.createObjectURL;
      }
      if (savedUrlFns.revokeObjectURL) {
        Object.defineProperty(URL, 'revokeObjectURL', savedUrlFns.revokeObjectURL);
      } else {
        delete URL.revokeObjectURL;
      }
    }
  }
}

function createFakeIndexedDbBacking({ version = 0, stores = {} } = {}) {
  const storeMap = new Map();
  const keyPaths = new Map();
  for (const [sName, entries] of Object.entries(stores)) {
    const m = new Map();
    if (Array.isArray(entries)) {
      for (const [k, v] of entries) m.set(k, v);
    } else if (entries instanceof Map) {
      for (const [k, v] of entries.entries()) m.set(k, v);
    }
    storeMap.set(sName, m);
    keyPaths.set(sName, sName === 'sounds' ? 'slot' : 'id');
  }
  return { version, stores: storeMap, keyPaths };
}

function createFakeIndexedDb(backing = createFakeIndexedDbBacking()) {
  return {
    open(name, requestedVersion = 1) {
      const req = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      const db = {
        name,
        get version() {
          return backing.version;
        },
        objectStoreNames: {
          contains: (s) => backing.stores.has(s),
          get length() {
            return backing.stores.size;
          },
          [Symbol.iterator]: () => backing.stores.keys(),
        },
        createObjectStore(storeName, opts = {}) {
          if (!backing.stores.has(storeName)) {
            backing.stores.set(storeName, new Map());
          }
          backing.keyPaths.set(storeName, opts.keyPath || 'id');
          return { name: storeName, keyPath: opts.keyPath || 'id' };
        },
        transaction(storeNames) {
          const allowed = new Set(Array.isArray(storeNames) ? storeNames : [storeNames]);
          const tx = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore(sName) {
              if (!allowed.has(sName) || !backing.stores.has(sName)) {
                throw new Error(`Object store not found in transaction: ${sName}`);
              }
              const store = backing.stores.get(sName);
              const kp = backing.keyPaths.get(sName) || 'id';
              const schedule = (fn) => {
                const opReq = { result: undefined, error: null, onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  try {
                    opReq.result = fn();
                    opReq.onsuccess?.({ target: opReq });
                    queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                  } catch (e) {
                    opReq.error = e;
                    opReq.onerror?.({ target: opReq });
                    tx.onerror?.({ target: tx });
                  }
                });
                return opReq;
              };
              return {
                get: (k) => schedule(() => store.get(k)),
                getAll: () => schedule(() => Array.from(store.values())),
                put: (val) =>
                  schedule(() => {
                    const k = val?.[kp];
                    store.set(k, val);
                    return k;
                  }),
                delete: (k) =>
                  schedule(() => {
                    store.delete(k);
                    return undefined;
                  }),
                clear: () =>
                  schedule(() => {
                    store.clear();
                    return undefined;
                  }),
              };
            },
          };
          return tx;
        },
        close() {},
      };

      queueMicrotask(() => {
        req.result = db;
        if (backing.version < requestedVersion) {
          const oldVersion = backing.version;
          backing.version = requestedVersion;
          req.onupgradeneeded?.({ target: req, oldVersion, newVersion: requestedVersion });
        }
        req.onsuccess?.({ target: req });
      });

      return req;
    },
  };
}

function makeAudioParam(init = 0) {
  return {
    value: init,
    setValueAtTime(v) {
      this.value = v;
    },
    setTargetAtTime(v) {
      this.value = v;
    },
    linearRampToValueAtTime(v) {
      this.value = v;
    },
    exponentialRampToValueAtTime(v) {
      this.value = v;
    },
    cancelScheduledValues() {},
  };
}

function makeFakeAudioBuffer(ch, len, sr, fillAmplitude = 0) {
  const channels = Array.from({ length: ch }, () => {
    const arr = new Float32Array(len);
    if (fillAmplitude !== 0) {
      for (let i = 0; i < len; i++) {
        arr[i] = fillAmplitude * Math.sin((2 * Math.PI * 440 * i) / sr);
      }
    }
    return arr;
  });
  return {
    numberOfChannels: ch,
    length: len,
    sampleRate: sr,
    duration: len / sr,
    channels,
    getChannelData(i) {
      return channels[i];
    },
    copyFromChannel(dest, chIdx) {
      dest.set(channels[chIdx]);
    },
  };
}

let _fakeStreamSeq = 1;
class FakeMediaStreamTrack {
  constructor(kind = 'audio', label = 'mic') {
    this.kind = kind;
    this.id = `trk_${_fakeStreamSeq++}`;
    this.label = label;
    this.enabled = true;
    this.readyState = 'live';
    this.stopped = false;
  }
  stop() {
    this.readyState = 'ended';
    this.stopped = true;
  }
}

class FakeMediaStream {
  constructor(tracks = []) {
    this.id = `ms_${_fakeStreamSeq++}`;
    this._tracks = [...tracks];
  }
  getTracks() {
    return [...this._tracks];
  }
  getAudioTracks() {
    return this._tracks.filter((t) => t.kind === 'audio');
  }
  addTrack(t) {
    this._tracks.push(t);
  }
  removeTrack(t) {
    this._tracks = this._tracks.filter((x) => x !== t);
  }
}

function traceConnectedAudioNodes(startNode) {
  const visited = new Set();
  const queue = [startNode];
  const gains = [];
  const panners = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || visited.has(cur)) continue;
    visited.add(cur);
    if (cur._kind === 'gain') gains.push(cur);
    if (cur._kind === 'panner') panners.push(cur);
    if (Array.isArray(cur._connected)) {
      for (const nxt of cur._connected) queue.push(nxt);
    }
  }
  return { visited, gains, panners };
}

function traceUpstreamAudioNodes(endNode) {
  const visited = new Set();
  const queue = [endNode];
  const gains = [];
  const panners = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || visited.has(cur)) continue;
    visited.add(cur);
    if (cur._kind === 'gain') gains.push(cur);
    if (cur._kind === 'panner') panners.push(cur);
    if (Array.isArray(cur._inputs)) {
      for (const prev of cur._inputs) queue.push(prev);
    }
  }
  return { visited, gains, panners };
}

function createMediaEnvController(opts = {}) {
  const activeTimers = new Set();
  const createdUrls = new Map();
  const revokedUrls = new Set();
  const createdElements = [];
  const contexts = [];
  let urlSeq = 1;

  const scheduleTimeout = (fn, ms) => {
    const t = setTimeout(() => {
      activeTimers.delete(t);
      fn();
    }, ms);
    activeTimers.add(t);
    return t;
  };

  class FakeAudioContext {
    constructor() {
      this.sampleRate = opts.sampleRate || 44100;
      this.currentTime = 0;
      this.state = 'running';
      this.destination = { _kind: 'destination', _inputs: [], _connected: [] };
      this._gains = [];
      this._panners = [];
      this._analysers = [];
      this._mediaElementSources = [];
      this._mediaStreamSources = [];
      this._mediaStreamDests = [];
      this._scriptProcessors = [];
      this._worklets = [];
      if (opts.enableAudioWorklet) {
        this.audioWorklet = {
          modules: [],
          async addModule(url) {
            if (opts.workletAddModuleThrows) {
              throw new Error('Mock AudioWorklet.addModule failure');
            }
            this.modules.push(url);
          },
        };
      }
      contexts.push(this);
    }
    async resume() {
      this.state = 'running';
    }
    async close() {
      this.state = 'closed';
    }
    async decodeAudioData(ab) {
      if (typeof opts.onDecodeAudioData === 'function') {
        return opts.onDecodeAudioData(ab);
      }
      if (opts.decodeThrows) {
        const err = new Error('EncodingError: Unable to decode audio data');
        err.name = 'EncodingError';
        throw err;
      }
      if (ab && ab.byteLength > 44) {
        const view = new DataView(ab);
        if (view.getUint32(0, false) === 0x52494646 && view.getUint32(8, false) === 0x57415645) {
          const sr = view.getUint32(24, true);
          const dataBytes = Math.min(view.getUint32(40, true), ab.byteLength - 44);
          const len = Math.floor(dataBytes / 2);
          const buf = makeFakeAudioBuffer(1, len, sr, 0);
          const out = buf.getChannelData(0);
          for (let i = 0; i < len; i++) {
            const s = view.getInt16(44 + i * 2, true);
            out[i] = s < 0 ? s / 0x8000 : s / 0x7fff;
          }
          return buf;
        }
      }
      return makeFakeAudioBuffer(1, this.sampleRate * 0.5, this.sampleRate, 0.5);
    }
    createBuffer(ch, len, sr) {
      return makeFakeAudioBuffer(ch, len, sr, 0);
    }
    _attachNodeBase(node) {
      node._connected = [];
      node._inputs = [];
      node.connect = (dest) => {
        if (dest && !node._connected.includes(dest)) node._connected.push(dest);
        if (dest && Array.isArray(dest._inputs) && !dest._inputs.includes(node)) dest._inputs.push(node);
        return dest;
      };
      node.disconnect = () => {
        node._disconnected = true;
      };
      return node;
    }
    createGain() {
      const g = this._attachNodeBase({ _kind: 'gain', gain: makeAudioParam(1.0) });
      this._gains.push(g);
      return g;
    }
    createStereoPanner() {
      const p = this._attachNodeBase({ _kind: 'panner', pan: makeAudioParam(0.0) });
      this._panners.push(p);
      return p;
    }
    createAnalyser() {
      const amp = opts.analyserAmp !== undefined ? opts.analyserAmp : opts.silent ? 0 : (opts.pcmAmplitude ?? 0);
      const a = this._attachNodeBase({
        _kind: 'analyser',
        fftSize: 256,
        frequencyBinCount: 128,
        smoothingTimeConstant: 0.8,
        getByteTimeDomainData: (arr) => {
          for (let i = 0; i < arr.length; i++) {
            arr[i] = Math.round(128 + amp * 120 * Math.sin(i * 0.3));
          }
        },
        getFloatTimeDomainData: (arr) => {
          for (let i = 0; i < arr.length; i++) {
            arr[i] = amp * Math.sin(i * 0.3);
          }
        },
      });
      this._analysers.push(a);
      return a;
    }
    createOscillator() {
      return this._attachNodeBase({
        _kind: 'oscillator',
        type: 'sine',
        frequency: makeAudioParam(440),
        start() {},
        stop() {},
        onended: null,
      });
    }
    createBiquadFilter() {
      return this._attachNodeBase({
        _kind: 'filter',
        type: 'lowpass',
        frequency: makeAudioParam(350),
        Q: makeAudioParam(1),
      });
    }
    createBufferSource() {
      return this._attachNodeBase({
        _kind: 'bufferSource',
        buffer: null,
        loop: false,
        start() {},
        stop() {},
      });
    }
    createMediaElementSource(el) {
      const n = this._attachNodeBase({ _kind: 'mediaElementSource', mediaElement: el });
      this._mediaElementSources.push(n);
      return n;
    }
    createMediaStreamSource(stream) {
      const n = this._attachNodeBase({ _kind: 'mediaStreamSource', mediaStream: stream });
      this._mediaStreamSources.push(n);
      return n;
    }
    createMediaStreamDestination() {
      const stream = new FakeMediaStream([new FakeMediaStreamTrack('audio', 'car-stereo-tx')]);
      const n = this._attachNodeBase({ _kind: 'mediaStreamDest', stream });
      this._mediaStreamDests.push(n);
      return n;
    }
    createScriptProcessor(bufSize = 4096, inCh = 1, outCh = 1) {
      const sp = this._attachNodeBase({
        _kind: 'scriptProcessor',
        bufferSize: bufSize,
        numberOfInputs: inCh,
        numberOfOutputs: outCh,
        onaudioprocess: null,
      });
      this._scriptProcessors.push(sp);
      return sp;
    }
  }

  class FakeAudioWorkletNode {
    constructor(ctx, name, nodeOpts = {}) {
      this._kind = 'audioWorklet';
      this.ctx = ctx;
      this.name = name;
      this.options = nodeOpts;
      this._connected = [];
      this._inputs = [];
      this.port = { onmessage: null, postMessage() {} };
      ctx?._worklets?.push(this);
    }
    connect(dest) {
      if (dest && !this._connected.includes(dest)) this._connected.push(dest);
      if (dest && Array.isArray(dest._inputs) && !dest._inputs.includes(this)) dest._inputs.push(this);
      return dest;
    }
    disconnect() {
      this._disconnected = true;
    }
  }

  function isCaptureNodeWiredSilently(sourceNode, captureNode, ctx) {
    if (!sourceNode || !captureNode || !ctx?.destination) return false;
    const fromSrc = traceConnectedAudioNodes(sourceNode);
    if (!fromSrc.visited.has(captureNode)) return false;
    const fromCap = traceConnectedAudioNodes(captureNode);
    if (!fromCap.visited.has(ctx.destination)) return false;
    return fromCap.gains.some(
      (g) => !g._disconnected && g.gain.value === 0 && traceConnectedAudioNodes(g).visited.has(ctx.destination)
    );
  }

  function makeMediaElement(tag) {
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      _src: '',
      srcObject: null,
      muted: false,
      volume: 1.0,
      loop: false,
      playsInline: false,
      preload: 'auto',
      paused: true,
      ended: false,
      currentTime: 0,
      duration: opts.videoDuration ?? 2.0,
      readyState: 4,
      videoWidth: tag === 'video' ? 640 : 0,
      videoHeight: tag === 'video' ? 360 : 0,
      error: null,
      style: {},
      attributes: {},
      audioTracks: opts.audioTracks !== undefined ? opts.audioTracks : opts.silent ? [] : [{ id: 'a0' }],
      mozHasAudio: opts.mozHasAudio !== undefined ? opts.mozHasAudio : !opts.silent,
      webkitAudioDecodedByteCount: opts.silent ? 0 : 8192,
      get src() {
        return this._src;
      },
      set src(v) {
        this._src = v;
        if (v) {
          scheduleTimeout(() => {
            el._emit('loadedmetadata');
            el._emit('loadeddata');
            el._emit('canplay');
            el._emit('canplaythrough');
          }, 2);
        }
      },
      setAttribute(k, v) {
        el.attributes[k] = v;
        if (k === 'playsinline') el.playsInline = true;
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
      },
      removeEventListener(ev, fn) {
        listeners.get(ev)?.delete(fn);
      },
      _emit(ev, payload = {}) {
        const set = listeners.get(ev);
        if (!set) return;
        for (const fn of Array.from(set)) fn(payload);
      },
      load() {},
      pause() {
        el.paused = true;
      },
      remove() {
        el.paused = true;
      },
      async play() {
        el.paused = false;
        el.ended = false;
        if (!el.loop) {
          scheduleTimeout(() => {
            if (el.paused) return;
            const ctx = contexts[contexts.length - 1];
            const sr = ctx?.sampleRate || 44100;
            const totalSamples = Math.max(4096, Math.floor(Math.min(el.duration || 1.5, 12) * sr));
            const chunkSize = 4096;
            const amp = opts.pcmAmplitude !== undefined ? opts.pcmAmplitude : opts.silent ? 0 : 0.42;
            const elSrcs = (ctx?._mediaElementSources || []).filter(
              (s) => s.mediaElement === el && !s._disconnected
            );
            const activeSps = (ctx?._scriptProcessors || []).filter(
              (sp) =>
                !sp._disconnected &&
                typeof sp.onaudioprocess === 'function' &&
                elSrcs.some((src) => isCaptureNodeWiredSilently(src, sp, ctx))
            );
            const activeWorklets = (ctx?._worklets || []).filter(
              (wk) =>
                !wk._disconnected &&
                typeof wk.port?.onmessage === 'function' &&
                elSrcs.some((src) => isCaptureNodeWiredSilently(src, wk, ctx))
            );
            let pumped = 0;
            while (pumped < totalSamples) {
              const len = Math.min(chunkSize, totalSamples - pumped);
              const inBuf = makeFakeAudioBuffer(1, len, sr, amp);
              const outBuf = makeFakeAudioBuffer(1, len, sr, 0);
              for (const sp of activeSps) {
                sp.onaudioprocess({ inputBuffer: inBuf, outputBuffer: outBuf });
              }
              if (activeWorklets.length > 0) {
                const mono = inBuf.getChannelData(0);
                for (const wk of activeWorklets) {
                  wk.port.onmessage({ data: new Float32Array(mono) });
                }
              }
              pumped += len;
            }
            el.currentTime = el.duration;
            el._emit('timeupdate');
            el.ended = true;
            el.paused = true;
            el._emit('ended');
          }, 8);
        }
      },
    };
    createdElements.push(el);
    return el;
  }

  const fakeDocument = {
    body: {
      appendChild() {},
      removeChild() {},
    },
    createElement(tag) {
      if (tag === 'video' || tag === 'audio') {
        return makeMediaElement(tag);
      }
      return { tagName: tag.toUpperCase(), style: {}, setAttribute() {}, remove() {}, addEventListener() {} };
    },
    getElementById() {
      return null;
    },
  };

  const urlMethods = {
    createObjectURL(blob) {
      const u = `blob:smashy-mock-${urlSeq++}`;
      createdUrls.set(u, blob);
      return u;
    },
    revokeObjectURL(u) {
      revokedUrls.add(u);
    },
  };

  const backing = opts.idbBacking || createFakeIndexedDbBacking();
  const fakeIdb = createFakeIndexedDb(backing);

  return {
    FakeAudioContext,
    FakeAudioWorkletNode,
    fakeDocument,
    urlMethods,
    fakeIdb,
    backing,
    contexts,
    createdElements,
    createdUrls,
    revokedUrls,
    cleanupTimers() {
      for (const t of activeTimers) clearTimeout(t);
      activeTimers.clear();
    },
  };
}

async function withMockMediaAudioEnv(opts, fn) {
  const env = createMediaEnvController(opts);
  return withMockGlobals(
    {
      AudioContext: env.FakeAudioContext,
      webkitAudioContext: env.FakeAudioContext,
      ...(opts.enableAudioWorklet ? { AudioWorkletNode: env.FakeAudioWorkletNode } : {}),
      document: env.fakeDocument,
      indexedDB: env.fakeIdb,
      __urlMethods: env.urlMethods,
    },
    async () => {
      try {
        return await fn(env);
      } finally {
        env.cleanupTimers();
      }
    }
  );
}

async function withMockWebRtcEnv(opts, fn) {
  const env = createMediaEnvController(opts);
  const pcInstances = [];
  const micCalls = [];

  class FakeRTCPeerConnection {
    constructor(config) {
      this.config = config;
      this.localDescription = null;
      this.remoteDescription = null;
      this.signalingState = 'stable';
      this.connectionState = 'new';
      this.iceConnectionState = 'new';
      this.closed = false;
      this._senders = [];
      this._transceivers = [];
      this._iceCandidates = [];
      this.onicecandidate = null;
      this.ontrack = null;
      this.onconnectionstatechange = null;
      this.onnegotiationneeded = null;
      pcInstances.push(this);
    }
    addTrack(track, ...streams) {
      const sender = {
        track,
        streams,
        async replaceTrack(nextTrack) {
          this.track = nextTrack;
        },
      };
      const transceiver = {
        mid: String(this._transceivers.length),
        sender,
        receiver: { track: null },
      };
      this._senders.push(sender);
      this._transceivers.push(transceiver);
      return sender;
    }
    getSenders() {
      return [...this._senders];
    }
    getTransceivers() {
      return [...this._transceivers];
    }
    addTransceiver(kind, init = {}) {
      const sender = {
        track: init.track || null,
        streams: init.streams || [],
        async replaceTrack(nextTrack) {
          this.track = nextTrack;
        },
      };
      const transceiver = {
        mid: String(this._transceivers.length),
        sender,
        receiver: { track: new FakeMediaStreamTrack(kind, 'rx') },
      };
      this._senders.push(sender);
      this._transceivers.push(transceiver);
      return transceiver;
    }
    async createOffer() {
      return {
        type: 'offer',
        sdp: `v=0\r\no=- ${pcInstances.length} 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=mid:0\r\n`,
      };
    }
    async createAnswer() {
      return {
        type: 'answer',
        sdp: `v=0\r\no=- ${pcInstances.length} 3 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=mid:0\r\n`,
      };
    }
    async setLocalDescription(desc) {
      this.localDescription = desc;
      if (desc?.type === 'offer') {
        this.signalingState = 'have-local-offer';
      } else if (desc?.type === 'answer') {
        this.signalingState = 'stable';
      }
      if (opts.emitIceOnOffer !== false) {
        queueMicrotask(() => {
          if (!this.closed && this.onicecandidate) {
            this.onicecandidate({
              candidate: {
                candidate: 'candidate:1 1 udp 2122260223 127.0.0.1 50000 typ host',
                sdpMid: '0',
                sdpMLineIndex: 0,
              },
            });
          }
        });
      }
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      if (desc?.type === 'offer') {
        this.signalingState = 'have-remote-offer';
      } else if (desc?.type === 'answer') {
        this.signalingState = 'stable';
      }
    }
    async addIceCandidate(cand) {
      this._iceCandidates.push(cand);
    }
    close() {
      this.closed = true;
      this.connectionState = 'closed';
      this.signalingState = 'closed';
    }
    _simulateRemoteTrack(track, stream, mid = '0') {
      const tr = { mid, receiver: { track } };
      this.ontrack?.({ track, streams: [stream], transceiver: tr });
    }
  }
  FakeRTCPeerConnection.instances = pcInstances;

  const fakeNavigator = opts.noMediaDevices
    ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' }
    : {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)',
        mediaDevices: {
          async getUserMedia(constraints) {
            micCalls.push(constraints);
            if (opts.getUserMediaError) {
              const e = new Error(opts.getUserMediaError.message || 'Permission denied');
              e.name = opts.getUserMediaError.name || 'NotAllowedError';
              throw e;
            }
            const trk = new FakeMediaStreamTrack('audio', 'fake-mic');
            return new FakeMediaStream([trk]);
          },
        },
      };

  const webrtcState = {
    ...env,
    pcInstances,
    micCalls,
    FakeRTCPeerConnection,
    FakeMediaStream,
    FakeMediaStreamTrack,
  };

  return withMockGlobals(
    {
      AudioContext: env.FakeAudioContext,
      webkitAudioContext: env.FakeAudioContext,
      ...(opts.enableAudioWorklet ? { AudioWorkletNode: env.FakeAudioWorkletNode } : {}),
      document: env.fakeDocument,
      indexedDB: env.fakeIdb,
      RTCPeerConnection: FakeRTCPeerConnection,
      MediaStream: FakeMediaStream,
      MediaStreamTrack: FakeMediaStreamTrack,
      navigator: fakeNavigator,
      __urlMethods: env.urlMethods,
    },
    async () => {
      try {
        return await fn(webrtcState);
      } finally {
        env.cleanupTimers();
      }
    }
  );
}

function createFakeMultiplayerAdapter(localId = 'p_local') {
  const listeners = new Map();
  const sentSignals = [];
  const sentVoiceStates = [];
  const peerStates = new Map();
  return {
    playerId: localId,
    roomCode: 'ABCD',
    connected: true,
    on(evt, fn) {
      if (!listeners.has(evt)) listeners.set(evt, new Set());
      listeners.get(evt).add(fn);
      return () => listeners.get(evt)?.delete(fn);
    },
    off(evt, fn) {
      listeners.get(evt)?.delete(fn);
    },
    emitLocal(evt, payload) {
      for (const fn of listeners.get(evt) || []) fn(payload);
    },
    sendRtcSignal(payload) {
      sentSignals.push(payload);
    },
    sendVoiceState(payload) {
      sentVoiceStates.push(payload);
    },
    getVoicePeerStates() {
      return peerStates;
    },
    sentSignals,
    sentVoiceStates,
  };
}

function findPeerAudioNodes(env, stream) {
  const srcs = env.contexts.flatMap((c) => c._mediaStreamSources).filter((s) => s.mediaStream === stream);
  const elSrcs = env.contexts
    .flatMap((c) => c._mediaElementSources)
    .filter((s) => s.mediaElement?.srcObject === stream);
  const allSrcs = [...srcs, ...elSrcs];
  const gains = [];
  const panners = [];
  for (const s of allSrcs) {
    const t = traceConnectedAudioNodes(s);
    gains.push(...t.gains);
    panners.push(...t.panners);
  }
  return { srcs: allSrcs, gains, panners };
}

// ======================== TIER 1: ISOLATED FEATURE COVERAGE (30 TESTS) ========================

export const TIER1_TESTS = [
  // -------------------- F1: Host Voice Mode & Settings Sync [5] --------------------
  {
    id: 'VS-T1-F1-01',
    tier: 1,
    feature: 'F1',
    name: 'config.js defaults & sanitizeRoomSettingsPayload parity for voiceMode/proximity/spectator/stereo',
    async run() {
      const { config } = await loadModules();
      const defRoom = config.createDefaultRoomSettings();
      assertContract('voiceMode' in defRoom, 'createDefaultRoomSettings() missing voiceMode');
      assertContract('voiceProximityMeters' in defRoom, 'createDefaultRoomSettings() missing voiceProximityMeters');
      assertContract('allowOpenSpectatorVoice' in defRoom, 'createDefaultRoomSettings() missing allowOpenSpectatorVoice');
      assertContract('allowCarStereo' in defRoom, 'createDefaultRoomSettings() missing allowCarStereo');

      assert.equal(defRoom.voiceMode, 'off');
      assert.equal(defRoom.voiceProximityMeters, 60);
      assert.equal(defRoom.allowOpenSpectatorVoice, false);
      assert.equal(defRoom.allowCarStereo, true);

      for (const mode of ['off', 'party', 'teams', 'proximity']) {
        const sanitized = config.sanitizeRoomSettingsPayload(defRoom, {
          voiceMode: mode,
          voiceProximityMeters: 115,
          allowOpenSpectatorVoice: true,
          allowCarStereo: false,
        });
        assert.equal(sanitized.voiceMode, mode);
        assert.equal(sanitized.voiceProximityMeters, 115);
        assert.equal(sanitized.allowOpenSpectatorVoice, true);
        assert.equal(sanitized.allowCarStereo, false);
      }
    },
  },
  {
    id: 'VS-T1-F1-02',
    tier: 1,
    feature: 'F1',
    name: 'LAN WS update_room_settings syncs voiceMode, voiceProximityMeters, allowOpenSpectatorVoice, allowCarStereo',
    async run() {
      await withLanServer(async ({ port, mods }) => {
        const host = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const guest = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        try {
          let hostRoom = null;
          let guestUpdated = null;
          host.on('room_joined', (m) => { hostRoom = m; });
          guest.on('room_settings_updated', (m) => { guestUpdated = m.settings; });

          await host.createRoom({ name: 'Host' });
          await waitUntil(() => hostRoom?.code, 3000, 15, 'host room_joined');

          await guest.joinRoom(hostRoom.code, { name: 'Guest' });
          await waitUntil(() => guest.roomState?.players?.length === 2, 3000, 15, 'guest joined');

          host.updateRoomSettings({
            voiceMode: 'proximity',
            voiceProximityMeters: 125,
            allowOpenSpectatorVoice: true,
            allowCarStereo: false,
          });

          await waitUntil(() => guestUpdated?.voiceMode === 'proximity', 3000, 15, 'guest room_settings_updated');
          assertContract('voiceMode' in guestUpdated, 'LAN WS room_settings_updated stripped voiceMode');
          assert.equal(guestUpdated.voiceMode, 'proximity');
          assert.equal(guestUpdated.voiceProximityMeters, 125);
          assert.equal(guestUpdated.allowOpenSpectatorVoice, true);
          assert.equal(guestUpdated.allowCarStereo, false);
          assert.equal(guest.roomState.settings.voiceMode, 'proximity');
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'VS-T1-F1-03',
    tier: 1,
    feature: 'F1',
    name: 'Cloud MQTT update_room_settings syncs all 4 voice/stereo room settings from host to guest',
    async run() {
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        let guestUpdated = null;
        guest.on('room_settings_updated', (m) => { guestUpdated = m.settings; });

        await host.createRoom({ name: 'CloudHost' });
        await guest.joinRoom(host.roomCode, { name: 'CloudGuest' });
        await waitUntil(() => guest.roomState?.players?.length === 2, 4000, 20, 'cloud guest joined');

        host.updateRoomSettings({
          voiceMode: 'teams',
          voiceProximityMeters: 90,
          allowOpenSpectatorVoice: true,
          allowCarStereo: false,
        });

        await waitUntil(() => guestUpdated?.voiceMode === 'teams', 4000, 20, 'cloud guest room_settings_updated');
        assertContract('voiceMode' in guestUpdated, 'Cloud MQTT room_settings_updated missing voiceMode');
        assert.equal(guestUpdated.voiceMode, 'teams');
        assert.equal(guestUpdated.voiceProximityMeters, 90);
        assert.equal(guestUpdated.allowOpenSpectatorVoice, true);
        assert.equal(guestUpdated.allowCarStereo, false);
      });
    },
  },
  {
    id: 'VS-T1-F1-04',
    tier: 1,
    feature: 'F1',
    name: 'LAN WS match_countdown and match_start propagate host voice & car stereo settings',
    async run() {
      await withLanServer(async ({ port, mods }) => {
        const host = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const guest = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        try {
          let countdownMsg = null;
          let startMsg = null;
          guest.on('match_countdown', (m) => { countdownMsg = m; });
          guest.on('match_start', (m) => { startMsg = m; });

          await host.createRoom({ name: 'Host' }, {
            voiceMode: 'party',
            voiceProximityMeters: 150,
            allowOpenSpectatorVoice: true,
            allowCarStereo: false,
          });
          await waitUntil(() => host.roomCode, 3000, 15, 'host room');
          await guest.joinRoom(host.roomCode, { name: 'Guest' });
          await waitUntil(() => guest.roomState?.players?.length === 2, 3000, 15, 'guest room');

          host.startMatch(123456);
          await waitUntil(() => countdownMsg, 3000, 15, 'match_countdown');
          assertContract('voiceMode' in (countdownMsg.settings || {}), 'match_countdown missing settings.voiceMode');
          assert.equal(countdownMsg.settings.voiceMode, 'party');
          assert.equal(countdownMsg.settings.voiceProximityMeters, 150);
          assert.equal(countdownMsg.settings.allowOpenSpectatorVoice, true);
          assert.equal(countdownMsg.settings.allowCarStereo, false);

          await waitUntil(() => startMsg, 5000, 25, 'match_start');
          assert.equal(startMsg.settings.voiceMode, 'party');
          assert.equal(startMsg.settings.voiceProximityMeters, 150);
          assert.equal(startMsg.settings.allowOpenSpectatorVoice, true);
          assert.equal(startMsg.settings.allowCarStereo, false);
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'VS-T1-F1-05',
    tier: 1,
    feature: 'F1',
    name: 'applyHostSettingsToClient syncs room voice/stereo fields while keeping local personal settings clean',
    async run() {
      const { config } = await loadModules();
      const def = config.createDefaultSettings();
      assertContract('voiceMode' in def && 'voiceMicMode' in def, 'Default settings missing voiceMode or voiceMicMode');

      const local = config.sanitizeClientSettings({
        ...def,
        voiceMode: 'off',
        voiceProximityMeters: 40,
        voiceMicMode: 'ptt',
        voiceVolume: 0.45,
        carStereoEnabled: false,
        carStereoVolume: 0.35,
        mutedPeerIds: ['peer_noisy_1', 'peer_noisy_2'],
      });
      const hostPatch = {
        voiceMode: 'proximity',
        voiceProximityMeters: 160,
        allowOpenSpectatorVoice: true,
        allowCarStereo: false,
        // Host cannot overwrite personal settings even if spoofed in payload:
        voiceMicMode: 'open',
        voiceVolume: 1.0,
        carStereoEnabled: true,
        mutedPeerIds: [],
      };
      const appliedGuest = config.applyHostSettingsToClient(local, hostPatch, { isHost: false });
      assert.equal(appliedGuest.voiceMode, 'proximity');
      assert.equal(appliedGuest.voiceProximityMeters, 160);
      assert.equal(appliedGuest.allowOpenSpectatorVoice, true);
      assert.equal(appliedGuest.allowCarStereo, false);
      assert.equal(appliedGuest.voiceMicMode, 'ptt');
      assert.equal(appliedGuest.voiceVolume, 0.45);
      assert.equal(appliedGuest.carStereoEnabled, false);
      assert.equal(appliedGuest.carStereoVolume, 0.35);
      assert.deepEqual(appliedGuest.mutedPeerIds, ['peer_noisy_1', 'peer_noisy_2']);

      const appliedHost = config.applyHostSettingsToClient(local, hostPatch, { isHost: true });
      assert.equal(appliedHost.voiceMode, 'proximity');
      assert.equal(appliedHost.voiceMicMode, 'ptt');
    },
  },

  // -------------------- F2: WebRTC Signaling & voice_state Relay [5] --------------------
  {
    id: 'VS-T1-F2-01',
    tier: 1,
    feature: 'F2',
    name: 'LAN WS relays targeted rtc_signal exclusively to targetId with server-stamped fromId',
    async run() {
      await withLanServer(async ({ port, mods }) => {
        const host = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const p2 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const p3 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        try {
          assertContract(typeof host.sendRtcSignal === 'function', 'MultiplayerClient missing sendRtcSignal()');
          const p2Signals = [];
          const p3Signals = [];
          attachVoiceHandlers(p2, { onRtcSignal: (m) => p2Signals.push(m) });
          attachVoiceHandlers(p3, { onRtcSignal: (m) => p3Signals.push(m) });

          await host.createRoom({ name: 'Host' });
          await waitUntil(() => host.roomCode, 3000, 15, 'host room');
          await p2.joinRoom(host.roomCode, { name: 'P2' });
          await p3.joinRoom(host.roomCode, { name: 'P3' });
          await waitUntil(() => host.roomState?.players?.length === 3, 3000, 15, '3 players');

          for (const signalType of ['offer', 'answer', 'ice', 'ice_batch', 'track_map']) {
            host.sendRtcSignal({
              targetId: p2.playerId,
              signalType,
              sdp: signalType === 'offer' || signalType === 'answer' ? { type: signalType, sdp: 'v=0' } : undefined,
              candidate: signalType === 'ice' ? { candidate: 'c1', sdpMid: '0', sdpMLineIndex: 0 } : undefined,
              candidates: signalType === 'ice_batch' ? [{ candidate: 'c2', sdpMid: '0', sdpMLineIndex: 0 }] : undefined,
              trackMap: signalType === 'track_map' ? { micMid: '0', stereoMid: '1' } : undefined,
            });
          }

          await waitUntil(() => p2Signals.length === 5, 3000, 15, 'p2 5 rtc signals');
          await sleep(80);
          assert.equal(p3Signals.length, 0, 'Uninvolved peer P3 must not receive P2-targeted rtc_signal');
          assert.deepEqual(
            p2Signals.map((s) => s.signalType),
            ['offer', 'answer', 'ice', 'ice_batch', 'track_map']
          );
          assert.ok(p2Signals.every((s) => s.fromId === host.playerId && s.targetId === p2.playerId));
        } finally {
          host.disconnect();
          p2.disconnect();
          p3.disconnect();
        }
      });
    },
  },
  {
    id: 'VS-T1-F2-02',
    tier: 1,
    feature: 'F2',
    name: 'LAN WS broadcasts voice_state with server-stamped playerId and updates getVoicePeerStates()',
    async run() {
      await withLanServer(async ({ port, mods }) => {
        const host = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const guest = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        try {
          assertContract(typeof host.sendVoiceState === 'function', 'MultiplayerClient missing sendVoiceState()');
          assertContract(typeof guest.getVoicePeerStates === 'function', 'MultiplayerClient missing getVoicePeerStates()');

          const guestEvents = [];
          attachVoiceHandlers(guest, { onVoiceState: (m) => guestEvents.push(m) });

          await host.createRoom({ name: 'Host' });
          await waitUntil(() => host.roomCode, 3000, 15, 'host room');
          await guest.joinRoom(host.roomCode, { name: 'Guest' });
          await waitUntil(() => guest.roomState?.players?.length === 2, 3000, 15, 'guest room');

          host.sendVoiceState({
            joined: true,
            micMuted: false,
            speaking: true,
            carStereoActive: true,
            trackMap: { micStreamId: 'ms_mic', stereoStreamId: 'ms_stereo' },
          });

          await waitUntil(() => guestEvents.length >= 1, 3000, 15, 'guest voice_state');
          const ev = guestEvents[guestEvents.length - 1];
          assert.equal(ev.playerId, host.playerId);
          assert.equal(ev.joined, true);
          assert.equal(ev.micMuted, false);
          assert.equal(ev.speaking, true);
          assert.equal(ev.carStereoActive, true);
          assert.equal(ev.trackMap?.stereoStreamId, 'ms_stereo');

          const peerEntry = readPeerState(guest.getVoicePeerStates(), host.playerId);
          assert.ok(peerEntry, 'getVoicePeerStates() must store host voice_state');
          assert.equal(peerEntry.carStereoActive, true);
          assert.equal(peerEntry.speaking, true);
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });
    },
  },
  {
    id: 'VS-T1-F2-03',
    tier: 1,
    feature: 'F2',
    name: 'Cloud MQTT relays targeted rtc_signal (env: peer) only to targetId',
    async run() {
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const p2 = createCloudClient();
        const p3 = createCloudClient();
        assertContract(typeof host.sendRtcSignal === 'function', 'MultiplayerClient missing sendRtcSignal()');

        const p2Signals = [];
        const p3Signals = [];
        attachVoiceHandlers(p2, { onRtcSignal: (m) => p2Signals.push(m) });
        attachVoiceHandlers(p3, { onRtcSignal: (m) => p3Signals.push(m) });

        await host.createRoom({ name: 'CloudHost' });
        await p2.joinRoom(host.roomCode, { name: 'P2' });
        await p3.joinRoom(host.roomCode, { name: 'P3' });
        await waitUntil(() => host.roomState?.players?.length === 3, 4000, 20, 'cloud 3 players');

        host.sendRtcSignal({
          targetId: p2.playerId,
          signalType: 'offer',
          sdp: { type: 'offer', sdp: 'v=0\r\n' },
          trackMap: { micMid: '0', stereoMid: '1' },
        });

        await waitUntil(() => p2Signals.length === 1, 4000, 20, 'cloud p2 rtc_signal');
        await sleep(120);
        assert.equal(p3Signals.length, 0, 'Cloud peer P3 must ignore rtc_signal not addressed to P3');
        assert.equal(p2Signals[0].fromId, host.playerId);
        assert.equal(p2Signals[0].targetId, p2.playerId);
        assert.equal(p2Signals[0].signalType, 'offer');
        assert.equal(p2Signals[0].trackMap?.stereoMid, '1');
      });
    },
  },
  {
    id: 'VS-T1-F2-04',
    tier: 1,
    feature: 'F2',
    name: 'Cloud MQTT relays voice_state (env: peer) to room peers and populates getVoicePeerStates()',
    async run() {
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        assertContract(typeof host.sendVoiceState === 'function', 'MultiplayerClient missing sendVoiceState()');
        assertContract(typeof guest.getVoicePeerStates === 'function', 'MultiplayerClient missing getVoicePeerStates()');

        const guestEvents = [];
        attachVoiceHandlers(guest, { onVoiceState: (m) => guestEvents.push(m) });

        await host.createRoom({ name: 'CloudHost' });
        await guest.joinRoom(host.roomCode, { name: 'CloudGuest' });
        await waitUntil(() => guest.roomState?.players?.length === 2, 4000, 20, 'cloud 2 players');

        host.sendVoiceState({
          joined: true,
          micMuted: true,
          speaking: false,
          carStereoActive: true,
          trackMap: { stereoStreamId: 'cloud_stereo' },
        });

        await waitUntil(() => guestEvents.length >= 1, 4000, 20, 'cloud voice_state');
        const st = readPeerState(guest.getVoicePeerStates(), host.playerId);
        assert.ok(st, 'Cloud getVoicePeerStates() missing host state');
        assert.equal(st.joined, true);
        assert.equal(st.micMuted, true);
        assert.equal(st.carStereoActive, true);
      });
    },
  },
  {
    id: 'VS-T1-F2-05',
    tier: 1,
    feature: 'F2',
    name: 'DEFAULT_ICE_SERVERS uses free public STUN & shouldInitiateWebRtcOffer is strictly deterministic',
    async run() {
      const voice = await loadVoiceModule();
      const iceServers = requireExport(voice, 'DEFAULT_ICE_SERVERS', 'voice.js');
      const shouldOffer = requireExport(voice, 'shouldInitiateWebRtcOffer', 'voice.js');

      assert.ok(Array.isArray(iceServers) && iceServers.length > 0);
      const allUrls = iceServers.flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]));
      assert.ok(allUrls.some((u) => String(u).includes('stun:stun.l.google.com:19302')), 'Missing Google public STUN');
      assert.ok(allUrls.every((u) => String(u).startsWith('stun:')), 'Free tier must use STUN only, no paid TURN');

      assert.equal(shouldOffer('p_alpha', 'p_beta'), true);
      assert.equal(shouldOffer('p_beta', 'p_alpha'), false);
      assert.equal(shouldOffer('p_same', 'p_same'), false);
      assert.equal(shouldOffer('', 'p_beta'), false);
      assert.equal(shouldOffer('p_alpha', null), false);
    },
  },

  // -------------------- F3: Player Mic Controls, Personal Settings & HUD Presets [5] --------------------
  {
    id: 'VS-T1-F3-01',
    tier: 1,
    feature: 'F3',
    name: 'config.js personal voice & stereo defaults and sanitizeClientSettings',
    async run() {
      const { config } = await loadModules();
      const def = config.createDefaultSettings();
      assertContract('voiceMicMode' in def, 'createDefaultSettings missing voiceMicMode');
      assertContract('voiceVolume' in def, 'createDefaultSettings missing voiceVolume');
      assertContract('carStereoEnabled' in def, 'createDefaultSettings missing carStereoEnabled');
      assertContract('carStereoVolume' in def, 'createDefaultSettings missing carStereoVolume');
      assertContract('mutedPeerIds' in def, 'createDefaultSettings missing mutedPeerIds');
      assertContract(Array.isArray(config.DEFAULT_KEYBINDS.voicePtt) && config.DEFAULT_KEYBINDS.voicePtt.length > 0, 'DEFAULT_KEYBINDS.voicePtt must be non-empty array');

      assert.equal(def.voiceMicMode, 'open');
      assert.equal(def.voiceVolume, 0.9);
      assert.equal(def.carStereoEnabled, true);
      assert.equal(def.carStereoVolume, 0.7);
      assert.deepEqual(def.mutedPeerIds, []);

      const clean = config.sanitizeClientSettings({
        voiceMicMode: 'ptt',
        voiceVolume: 0.55,
        carStereoEnabled: false,
        carStereoVolume: 0.25,
        mutedPeerIds: ['p_1', 'p_2', 'p_1'],
      });
      assert.equal(clean.voiceMicMode, 'ptt');
      assert.equal(clean.voiceVolume, 0.55);
      assert.equal(clean.carStereoEnabled, false);
      assert.equal(clean.carStereoVolume, 0.25);
      assert.deepEqual(clean.mutedPeerIds, ['p_1', 'p_2']);
    },
  },
  {
    id: 'VS-T1-F3-02',
    tier: 1,
    feature: 'F3',
    name: 'HUD_LAYOUT_PRESETS (thumbs, claw, lefty) include voiceMute and carRadio widgets',
    async run() {
      const { config } = await loadModules();
      for (const presetName of ['thumbs', 'claw', 'lefty']) {
        const preset = config.HUD_LAYOUT_PRESETS[presetName];
        assertContract(preset && preset.voiceMute, `HUD_LAYOUT_PRESETS.${presetName} missing voiceMute`);
        assertContract(preset && preset.carRadio, `HUD_LAYOUT_PRESETS.${presetName} missing carRadio`);
        for (const wid of ['voiceMute', 'carRadio']) {
          const w = preset[wid];
          assert.ok(w.xPct >= 6 && w.xPct <= 94, `${presetName}.${wid}.xPct out of [6, 94]`);
          assert.ok(w.yPct >= 8 && w.yPct <= 93, `${presetName}.${wid}.yPct out of [8, 93]`);
          assert.ok(w.scale >= 0.7 && w.scale <= 1.6, `${presetName}.${wid}.scale out of [0.7, 1.6]`);
          assert.ok(w.opacity >= 0.4 && w.opacity <= 1.0, `${presetName}.${wid}.opacity out of [0.4, 1.0]`);
        }
      }
      const cloned = config.cloneHudLayout('claw');
      assert.ok(cloned.voiceMute && cloned.carRadio);
    },
  },
  {
    id: 'VS-T1-F3-03',
    tier: 1,
    feature: 'F3',
    name: 'VoiceAndStereoManager.joinVoice() unlocks audio, acquires mic, broadcasts voice_state, creates WebRTC offer',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');
      const SoundManager = audioMod.SoundManager;

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });

          await mgr.joinVoice();
          assert.equal(env.micCalls.length, 1, 'joinVoice must request getUserMedia once');
          assert.ok(sm.ctx, 'joinVoice must unlock SoundManager AudioContext');
          const snap = mgr.getUiSnapshot();
          assert.equal(snap.joined, true);
          assert.equal(snap.micSupported, true);
          assert.ok(net.sentVoiceStates.some((s) => s.joined === true), 'joinVoice must broadcast joined: true');
          assert.ok(env.pcInstances.length >= 1, 'joinVoice/syncRoomMembers must create RTCPeerConnection');
          await waitUntil(() => net.sentSignals.some((s) => s.targetId === 'p_b' && s.signalType === 'offer'), 1000, 10, 'offer sent');
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T1-F3-04',
    tier: 1,
    feature: 'F3',
    name: 'setMicMode(ptt) + setPttActive(true/false) controls effectiveMicTx vs open mic mode',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          assert.equal(mgr.getUiSnapshot().effectiveMicTx, true, 'Open mic starts transmitting');

          mgr.setMicMode('ptt');
          let snap = mgr.getUiSnapshot();
          assert.equal(snap.micMode, 'ptt');
          assert.equal(snap.pttActive, false);
          assert.equal(snap.effectiveMicTx, false, 'PTT unpressed must mute effectiveMicTx');
          assert.equal(env.pcInstances[0]?.getSenders()?.[0]?.track?.enabled, false);

          mgr.setPttActive(true);
          snap = mgr.getUiSnapshot();
          assert.equal(snap.pttActive, true);
          assert.equal(snap.effectiveMicTx, true, 'PTT pressed must enable effectiveMicTx');
          assert.equal(env.pcInstances[0]?.getSenders()?.[0]?.track?.enabled, true);

          mgr.setPttActive(false);
          assert.equal(mgr.getUiSnapshot().effectiveMicTx, false);

          mgr.setMicMode('open');
          assert.equal(mgr.getUiSnapshot().effectiveMicTx, true);
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T1-F3-05',
    tier: 1,
    feature: 'F3',
    name: 'setMicMuted(true) disables mic track while leaving Car Stereo TX gain active (> 0)',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');
      assertContract(typeof audioMod.SoundManager.prototype.setCarStereoTrack === 'function', 'SoundManager missing setCarStereoTrack');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        sm.unlock();
        await sm.setCarStereoTrack(makeMockVideoFile({ name: 'cruise.mov' }));
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          mgr.setCarRadioEnabled(true);
          mgr.syncCarStereoTrack();

          mgr.setMicMuted(true);
          const snap = mgr.getUiSnapshot();
          assert.equal(snap.micMuted, true);
          assert.equal(snap.effectiveMicTx, false);

          const pc = env.pcInstances[0];
          const senders = pc.getSenders();
          const micSender = senders.find((s) => s.track?.label === 'fake-mic') || senders[0];
          assert.equal(micSender.track.enabled, false, 'Mic track must be disabled when mic muted');

          const txDest = sm.carStereoTxDest || env.contexts.flatMap((c) => c._mediaStreamDests)[0];
          assert.ok(txDest, 'Car Stereo TX MediaStreamAudioDestinationNode must exist');
          const upstream = traceUpstreamAudioNodes(txDest);
          assert.ok(
            upstream.gains.some((g) => g.gain.value > 0),
            'Car Stereo TX GainNode must remain > 0 when local mic is muted'
          );
          const carStereoSrc = Array.from(upstream.visited).find((n) => n._kind === 'mediaElementSource');
          assert.ok(carStereoSrc, 'Car Stereo TX graph must originate from MediaElementAudioSourceNode');
          assert.equal(carStereoSrc.mediaElement?.paused, false, 'Car Stereo media element must be actively playing');
        } finally {
          mgr.destroy();
          await sm.clearCarStereoTrack?.();
        }
      });
    },
  },

  // -------------------- F4: 3D Proximity, Panning, Teams, Spectator & Mute Routing [5] --------------------
  {
    id: 'VS-T1-F4-01',
    tier: 1,
    feature: 'F4',
    name: 'computeProximityAudio smooth attenuation: 1.0 <= 5m, strictly monotonic over (5m, maxDist), 0 at maxDist',
    async run() {
      const voice = await loadVoiceModule();
      const computeProximityAudio = requireExport(voice, 'computeProximityAudio', 'voice.js');

      const maxD = 80;
      const g3 = computeProximityAudio({
        listenerPos: { x: 0, y: 0, z: 0 },
        sourcePos: { x: 0, y: 0, z: 3 },
        camRightX: -1,
        camRightZ: 0,
        maxDistanceMeters: maxD,
      });
      const g5 = computeProximityAudio({
        listenerPos: { x: 0, y: 0, z: 0 },
        sourcePos: { x: 0, y: 0, z: 5 },
        camRightX: -1,
        camRightZ: 0,
        maxDistanceMeters: maxD,
      });
      assert.equal(g3.gain, 1.0);
      assert.equal(g5.gain, 1.0);

      let prevGain = 1.0;
      for (const dist of [10, 20, 35, 50, 65, 79]) {
        const res = computeProximityAudio({
          listenerPos: { x: 0, y: 0, z: 0 },
          sourcePos: { x: 0, y: 0, z: dist },
          camRightX: -1,
          camRightZ: 0,
          maxDistanceMeters: maxD,
        });
        assert.ok(res.gain > 0 && res.gain < prevGain, `gain at ${dist}m (${res.gain}) must be strictly < ${prevGain}`);
        prevGain = res.gain;
      }

      const gMax = computeProximityAudio({
        listenerPos: { x: 0, y: 0, z: 0 },
        sourcePos: { x: 0, y: 0, z: maxD },
        camRightX: -1,
        camRightZ: 0,
        maxDistanceMeters: maxD,
      });
      assert.equal(gMax.gain, 0);
    },
  },
  {
    id: 'VS-T1-F4-02',
    tier: 1,
    feature: 'F4',
    name: 'computeProximityAudio stereo panning matches Renderer3D.viewMatrix in chase and smashy modes',
    async run() {
      const { renderer3d } = await loadModules();
      const voice = await loadVoiceModule();
      const computeProximityAudio = requireExport(voice, 'computeProximityAudio', 'voice.js');

      const r = new renderer3d.Renderer3D(null);
      const focus = { x: 0, y: 0, z: 0, vx: 0, vz: 0, angle: 0 };

      for (const camMode of ['chase', 'smashy']) {
        r.cameraInitialized = false;
        r.setCamera(focus, camMode, 1 / 60);
        const camRightX = r.viewMatrix[0];
        const camRightZ = r.viewMatrix[8];

        const screenCenter = r.projectToScreen(0, 0, 0);
        const probeA = r.projectToScreen(camRightX * 15, 0, camRightZ * 15);
        const probeB = r.projectToScreen(-camRightX * 15, 0, -camRightZ * 15);
        const rightPoint = probeA.x > screenCenter.x
          ? { x: camRightX * 15, y: 0, z: camRightZ * 15 }
          : { x: -camRightX * 15, y: 0, z: -camRightZ * 15 };
        const leftPoint = probeB.x < screenCenter.x
          ? { x: -camRightX * 15, y: 0, z: -camRightZ * 15 }
          : { x: camRightX * 15, y: 0, z: camRightZ * 15 };

        const rightAudio = computeProximityAudio({
          listenerPos: focus,
          sourcePos: rightPoint,
          camRightX,
          camRightZ,
          maxDistanceMeters: 60,
        });
        const leftAudio = computeProximityAudio({
          listenerPos: focus,
          sourcePos: leftPoint,
          camRightX,
          camRightZ,
          maxDistanceMeters: 60,
        });
        const centerAudio = computeProximityAudio({
          listenerPos: focus,
          sourcePos: { x: 0, y: 0, z: 15 },
          camRightX: -1,
          camRightZ: 0,
          maxDistanceMeters: 60,
        });

        assert.ok(rightAudio.pan > 0.5, `${camMode}: screen-right source must pan right (> 0.5), got ${rightAudio.pan}`);
        assert.ok(leftAudio.pan < -0.5, `${camMode}: screen-left source must pan left (< -0.5), got ${leftAudio.pan}`);
        assert.ok(Math.abs(centerAudio.pan) < 0.05, `ahead source must pan near 0, got ${centerAudio.pan}`);
      }
    },
  },
  {
    id: 'VS-T1-F4-03',
    tier: 1,
    feature: 'F4',
    name: 'resolvePeerAudioPermissions in teams mode isolates Racers vs Cops',
    async run() {
      const voice = await loadVoiceModule();
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      const racerToRacer = resolvePerms({
        voiceMode: 'teams',
        allowOpenSpectatorVoice: false,
        allowCarStereo: true,
        localPlayerRole: 'runner',
        localAlive: true,
        remotePlayerRole: 'runner',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(racerToRacer.hearVoice, true);

      const copToCop = resolvePerms({
        voiceMode: 'teams',
        allowOpenSpectatorVoice: false,
        allowCarStereo: true,
        localPlayerRole: 'cop',
        localAlive: true,
        remotePlayerRole: 'cop',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(copToCop.hearVoice, true);

      const racerToCop = resolvePerms({
        voiceMode: 'teams',
        allowOpenSpectatorVoice: false,
        allowCarStereo: true,
        localPlayerRole: 'runner',
        localAlive: true,
        remotePlayerRole: 'cop',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(racerToCop.hearVoice, false);

      const copToRacer = resolvePerms({
        voiceMode: 'teams',
        allowOpenSpectatorVoice: false,
        allowCarStereo: true,
        localPlayerRole: 'cop',
        localAlive: true,
        remotePlayerRole: 'runner',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(copToRacer.hearVoice, false);
    },
  },
  {
    id: 'VS-T1-F4-04',
    tier: 1,
    feature: 'F4',
    name: 'resolvePeerAudioPermissions spectator rules: hears all, talks only to spectators unless allowOpenSpectatorVoice',
    async run() {
      const voice = await loadVoiceModule();
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      for (const mode of ['party', 'teams', 'proximity']) {
        const specHearsAlive = resolvePerms({
          voiceMode: mode,
          allowOpenSpectatorVoice: false,
          allowCarStereo: true,
          localPlayerRole: 'runner',
          localAlive: false,
          remotePlayerRole: 'cop',
          remoteAlive: true,
          peerMuted: false,
          localCarRadioEnabled: true,
        });
        assert.equal(specHearsAlive.hearVoice, true, `Spectator must hear alive player in ${mode}`);

        const aliveHearsSpecClosed = resolvePerms({
          voiceMode: mode,
          allowOpenSpectatorVoice: false,
          allowCarStereo: true,
          localPlayerRole: 'runner',
          localAlive: true,
          remotePlayerRole: 'runner',
          remoteAlive: false,
          peerMuted: false,
          localCarRadioEnabled: true,
        });
        assert.equal(aliveHearsSpecClosed.hearVoice, false, `Alive player must NOT hear spectator in ${mode} when closed`);

        const specHearsSpec = resolvePerms({
          voiceMode: mode,
          allowOpenSpectatorVoice: false,
          allowCarStereo: true,
          localPlayerRole: 'runner',
          localAlive: false,
          remotePlayerRole: 'cop',
          remoteAlive: false,
          peerMuted: false,
          localCarRadioEnabled: true,
        });
        assert.equal(specHearsSpec.hearVoice, true);

        const aliveHearsSpecOpen = resolvePerms({
          voiceMode: mode,
          allowOpenSpectatorVoice: true,
          allowCarStereo: true,
          localPlayerRole: 'runner',
          localAlive: true,
          remotePlayerRole: 'runner',
          remoteAlive: false,
          peerMuted: false,
          localCarRadioEnabled: true,
        });
        assert.equal(aliveHearsSpecOpen.hearVoice, true);
      }
    },
  },
  {
    id: 'VS-T1-F4-05',
    tier: 1,
    feature: 'F4',
    name: 'setPeerMuted(peerId, true) mutes BOTH voice and car stereo for that peer while leaving others audible',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      const mutedPerm = resolvePerms({
        voiceMode: 'party',
        allowOpenSpectatorVoice: true,
        allowCarStereo: true,
        localPlayerRole: 'runner',
        localAlive: true,
        remotePlayerRole: 'runner',
        remoteAlive: true,
        peerMuted: true,
        localCarRadioEnabled: true,
      });
      assert.equal(mutedPerm.hearVoice, false);
      assert.equal(mutedPerm.hearCarStereo, false);
      assert.equal(mutedPerm.voiceScale, 0);
      assert.equal(mutedPerm.stereoScale, 0);

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }, { id: 'p_c' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const pcB = env.pcInstances[0];
          const pcC = env.pcInstances[1];
          const sB = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_mic')]);
          const sC = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'c_mic')]);
          pcB._simulateRemoteTrack(sB.getAudioTracks()[0], sB, '0');
          pcC._simulateRemoteTrack(sC.getAudioTracks()[0], sC, '0');

          mgr.setPeerMuted('p_b', true);
          assert.equal(mgr.isPeerMuted('p_b'), true);
          assert.equal(mgr.isPeerMuted('p_c'), false);

          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: new Map([
              ['p_b', { id: 'p_b', x: 2, y: 0, z: 0, playerRole: 'runner', alive: true }],
              ['p_c', { id: 'p_c', x: 2, y: 0, z: 0, playerRole: 'runner', alive: true }],
            ]),
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });

          const nodesB = findPeerAudioNodes(env, sB);
          const nodesC = findPeerAudioNodes(env, sC);
          assert.ok(nodesB.gains.some((g) => g.gain.value === 0), 'Muted peer B gain must be 0');
          assert.ok(nodesC.gains.some((g) => g.gain.value > 0), 'Unmuted peer C gain must remain > 0');
        } finally {
          mgr.destroy();
        }
      });
    },
  },

  // -------------------- F5: Always Distance-Based 3D Car Stereo & Mesh [5] --------------------
  {
    id: 'VS-T1-F5-01',
    tier: 1,
    feature: 'F5',
    name: 'resolvePeerAudioPermissions enables hearCarStereo across off, party, and teams modes when allowCarStereo',
    async run() {
      const voice = await loadVoiceModule();
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      for (const voiceMode of ['off', 'party', 'teams', 'proximity']) {
        const res = resolvePerms({
          voiceMode,
          allowOpenSpectatorVoice: false,
          allowCarStereo: true,
          localPlayerRole: 'runner',
          localAlive: true,
          remotePlayerRole: 'cop',
          remoteAlive: true,
          peerMuted: false,
          localCarRadioEnabled: true,
        });
        assert.equal(res.hearCarStereo, true, `Car stereo must remain enabled in voiceMode=${voiceMode}`);
        assert.ok(res.stereoScale > 0);
      }
    },
  },
  {
    id: 'VS-T1-F5-02',
    tier: 1,
    feature: 'F5',
    name: 'VoiceAndStereoManager.updateSpatialAudio drives Car Stereo GainNode & StereoPannerNode while voiceMode === off',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'off', voiceProximityMeters: 50, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const pc = env.pcInstances[0];
          const stereoStream = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_stereo')]);
          await mgr.handleRtcSignal({
            fromId: 'p_b',
            targetId: 'p_a',
            signalType: 'track_map',
            trackMap: { micStreamId: 'ms_none', stereoStreamId: stereoStream.id, stereoMid: '1' },
          });
          pc._simulateRemoteTrack(stereoStream.getAudioTracks()[0], stereoStream, '1');

          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: new Map([['p_b', { id: 'p_b', x: -12, y: 0, z: 0, playerRole: 'cop', alive: true }]]),
            roomSettings: { voiceMode: 'off', voiceProximityMeters: 50, allowCarStereo: true },
          });

          const nodes = findPeerAudioNodes(env, stereoStream);
          assert.ok(nodes.gains.length > 0 && nodes.panners.length > 0, 'Car stereo must create GainNode + StereoPannerNode');
          const nearGain = nodes.gains[0].gain.value;
          const nearPan = nodes.panners[0].pan.value;
          assert.ok(nearGain > 0.3, `Near car stereo gain must be > 0.3 even when voiceMode=off, got ${nearGain}`);
          assert.ok(nearPan > 0.5, `Screen-right car stereo pan must be > 0.5, got ${nearPan}`);

          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: new Map([['p_b', { id: 'p_b', x: -70, y: 0, z: 0, playerRole: 'cop', alive: true }]]),
            roomSettings: { voiceMode: 'off', voiceProximityMeters: 50, allowCarStereo: true },
          });
          assert.equal(nodes.gains[0].gain.value, 0, 'Car stereo beyond voiceProximityMeters must fade to 0');
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T1-F5-03',
    tier: 1,
    feature: 'F5',
    name: 'setCarRadioEnabled(false) stops local TX & self-preview while keeping incoming peer stereo audible; allowCarStereo=false disables room stereo',
    async run() {
      const voice = await loadVoiceModule();
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      const radioOff = resolvePerms({
        voiceMode: 'party',
        allowOpenSpectatorVoice: true,
        allowCarStereo: true,
        localPlayerRole: 'runner',
        localAlive: true,
        remotePlayerRole: 'runner',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: false,
      });
      assert.equal(radioOff.hearVoice, true, 'Voice must stay audible when local Car Radio is OFF');
      assert.equal(
        radioOff.hearCarStereo,
        true,
        'Nearby peer Car Stereo must remain audible when local Car Radio is OFF (allowCarStereo=true)'
      );

      const hostOff = resolvePerms({
        voiceMode: 'party',
        allowOpenSpectatorVoice: true,
        allowCarStereo: false,
        localPlayerRole: 'runner',
        localAlive: true,
        remotePlayerRole: 'runner',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(hostOff.hearVoice, true);
      assert.equal(hostOff.hearCarStereo, false, 'Host allowCarStereo=false must disable room Car Stereo');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        sm.unlock();
        await sm.setCarStereoTrack(makeMockVideoFile({ name: 'local_radio.mov' }));
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          mgr.setCarRadioEnabled(true);
          mgr.syncCarStereoTrack();

          const sRemoteSt = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_st')]);
          await mgr.handleRtcSignal({
            fromId: 'p_b',
            targetId: 'p_a',
            signalType: 'track_map',
            trackMap: { stereoStreamId: sRemoteSt.id, stereoMid: '1' },
          });
          env.pcInstances[0]._simulateRemoteTrack(sRemoteSt.getAudioTracks()[0], sRemoteSt, '1');

          assert.ok(sm.carStereoTxGain.gain.value > 0, 'Local Car Stereo TX gain must be > 0 when Car Radio is ON');
          assert.ok(sm.carStereoLocalGain.gain.value > 0, 'Local self-preview gain must be > 0 when Car Radio is ON');
          assert.equal(sm.getCarStereoInfo().playing, true, 'Local Car Stereo element must play when Car Radio is ON');

          mgr.setCarRadioEnabled(false);
          assert.equal(sm.carStereoTxGain.gain.value, 0, 'Local Car Stereo TX gain must drop to 0 when Car Radio is OFF');
          assert.equal(sm.carStereoLocalGain.gain.value, 0, 'Local self-preview gain must drop to 0 when Car Radio is OFF');
          assert.equal(sm.getCarStereoInfo().playing, false, 'Local Car Stereo playback must stop when Car Radio is OFF');

          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: new Map([['p_b', { id: 'p_b', x: 5, y: 0, z: 0, playerRole: 'runner', alive: true }]]),
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          assert.ok(
            findPeerAudioNodes(env, sRemoteSt).gains[0].gain.value > 0,
            'Remote peer Car Stereo must remain audible when local Car Radio is OFF'
          );
        } finally {
          mgr.destroy();
          await sm.clearCarStereoTrack?.();
        }
      });
    },
  },
  {
    id: 'VS-T1-F5-04',
    tier: 1,
    feature: 'F5',
    name: 'syncCarStereoTrack() attaches separate stereo track alongside mic track and signals track_map',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        sm.unlock();
        await sm.setCarStereoTrack(makeMockVideoFile({ name: 'stereo.mp4', type: 'video/mp4' }));
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          mgr.setCarRadioEnabled(true);
          mgr.syncCarStereoTrack();

          const pc = env.pcInstances[0];
          const liveTracks = pc.getSenders().map((s) => s.track).filter(Boolean);
          assert.ok(liveTracks.length >= 2, `Expected separate mic + stereo tracks on PC, got ${liveTracks.length}`);
          assert.notEqual(liveTracks[0].id, liveTracks[1].id, 'Mic and Car Stereo tracks must be distinct');

          await waitUntil(
            () => net.sentSignals.some((s) => s.signalType === 'track_map' && s.trackMap?.stereoStreamId),
            1000,
            10,
            'track_map signal'
          );
        } finally {
          mgr.destroy();
          await sm.clearCarStereoTrack?.();
        }
      });
    },
  },
  {
    id: 'VS-T1-F5-05',
    tier: 1,
    feature: 'F5',
    name: 'VoiceAndStereoManager.leaveVoice() stops mic tracks, updates voice_state, and closes peer connections',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const micTrack = env.pcInstances[0].getSenders().find((s) => s.track?.label === 'fake-mic')?.track;
          assert.ok(micTrack && micTrack.readyState === 'live');

          mgr.leaveVoice();
          assert.equal(mgr.getUiSnapshot().joined, false);
          assert.equal(micTrack.readyState, 'ended', 'leaveVoice must stop mic MediaStreamTrack');
          assert.ok(net.sentVoiceStates.some((s) => s.joined === false), 'leaveVoice must broadcast joined: false');
          mgr.destroy();
          assert.equal(env.pcInstances[0].closed, true, 'destroy must close RTCPeerConnection');
        } finally {
          mgr.destroy();
        }
      });
    },
  },

  // -------------------- F6: Video-to-Audio Extraction & IndexedDB v2 [5] --------------------
  {
    id: 'VS-T1-F6-01',
    tier: 1,
    feature: 'F6',
    name: 'MEDIA_FILE_ACCEPT covers phone audio/video formats & validateAudioPcmPeak detects audible vs silent',
    async run() {
      const accept = requireExport(audioMod, 'MEDIA_FILE_ACCEPT', 'audio.js');
      const validatePeak = requireExport(audioMod, 'validateAudioPcmPeak', 'audio.js');

      for (const tok of ['audio/*', 'video/*', '.mov', '.mp4', '.m4v', '.m4a', '.mp3', '.wav', '.ogg', '.webm']) {
        assert.ok(accept.includes(tok), `MEDIA_FILE_ACCEPT missing "${tok}"`);
      }

      assert.equal(validatePeak(new Float32Array([0, 0, 0, 0])), false);
      assert.equal(validatePeak(new Float32Array([0, 0.25, -0.1, 0])), true);
      assert.equal(validatePeak([0, 0, -0.05, 0]), true);
    },
  },
  {
    id: 'VS-T1-F6-02',
    tier: 1,
    feature: 'F6',
    name: 'uploadAudioFile fast-path decodes small audio/wav and exports valid mono PCM16 WAV for network',
    async run() {
      await withMockMediaAudioEnv({}, async () => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        const wav = makeTestWavBlob({ durationSec: 0.45, freq: 523.25, amp: 0.6 });
        const saved = await sm.uploadAudioFile('horn', wav);
        assert.equal(saved.slot, 'horn');
        assert.equal(saved.hasCustom, true);
        assert.ok(saved.duration > 0 && saved.duration <= 5.0);

        const netItem = await sm.exportSlotForNetwork('horn');
        assert.ok(netItem && netItem.dataUrl.startsWith('data:audio/wav;base64,'));
        const rawB64 = netItem.dataUrl.slice(netItem.dataUrl.indexOf(',') + 1);
        const rawBuf = Buffer.from(rawB64, 'base64');
        const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
        const parsed = parseMonoWavHeaderAndSamples(ab);
        assert.ok(parsed.peak > 0.2, 'Exported WAV must contain non-silent audio');
        assert.ok(parsed.durationSec <= 3.3, 'Exported horn WAV must stay compact');
      });
    },
  },
  {
    id: 'VS-T1-F6-03',
    tier: 1,
    feature: 'F6',
    name: 'uploadAudioFile extracts audio from .mov / .mp4 via <video playsinline muted=false> without file.arrayBuffer()',
    async run() {
      await withMockMediaAudioEnv({ videoDuration: 1.5, pcmAmplitude: 0.45 }, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        const movFile = makeMockVideoFile({
          name: 'funny_scream.MOV',
          type: 'video/quicktime',
          size: 400 * 1024,
          forbidArrayBuffer: true,
        });

        const res = await sm.uploadAudioFile('boost', movFile);
        assert.equal(res.slot, 'boost');
        assert.equal(res.hasCustom, true);
        assert.ok(sm.hasCustomSound('boost'));

        const videoEl = env.createdElements.find((el) => el.tagName === 'VIDEO');
        assert.ok(videoEl, 'Video extraction must create a <video> element');
        assert.equal(videoEl.playsInline, true, '<video> must set playsInline = true for iOS Safari');
        assert.equal(videoEl.muted, false, '<video> must have muted = false for MediaElementSource capture');

        const mediaSrc = env.contexts.flatMap((c) => c._mediaElementSources).find((s) => s.mediaElement === videoEl);
        assert.ok(mediaSrc, 'Video extraction must wire MediaElementAudioSourceNode for <video>');
        const ctxForSrc = env.contexts.find((c) => c._mediaElementSources.includes(mediaSrc));
        const downGraph = traceConnectedAudioNodes(mediaSrc);
        assert.ok(downGraph.visited.has(ctxForSrc.destination), 'Video extraction graph must reach ctx.destination');
        assert.ok(
          downGraph.gains.some((g) => g.gain.value === 0 && traceConnectedAudioNodes(g).visited.has(ctxForSrc.destination)),
          'Video extraction graph must route through a GainNode(0) before ctx.destination'
        );
        assert.ok(env.revokedUrls.size >= 1, 'Object URL must be revoked in finally');
      });
    },
  },
  {
    id: 'VS-T1-F6-04',
    tier: 1,
    feature: 'F6',
    name: 'setCarStereoTrack validates video/audio, persists in IDB v2 car_stereo store, and reloads across SoundManager',
    async run() {
      const backing = createFakeIndexedDbBacking();
      await withMockMediaAudioEnv({ idbBacking: backing, videoDuration: 2.0, pcmAmplitude: 0.35 }, async () => {
        const sm1 = new audioMod.SoundManager(0.85);
        assertContract(typeof sm1.setCarStereoTrack === 'function', 'SoundManager missing setCarStereoTrack');
        assertContract(typeof sm1.getCarStereoInfo === 'function', 'SoundManager missing getCarStereoInfo');
        await sm1.init();

        const vidFile = makeMockVideoFile({ name: 'roadtrip.mp4', type: 'video/mp4', size: 1024 * 1024 });
        const meta = await sm1.setCarStereoTrack(vidFile);
        assert.equal(meta.name, 'roadtrip.mp4');
        assert.equal(meta.isVideo, true);
        assert.equal(backing.version, 2, 'IndexedDB must upgrade to version 2');
        assert.ok(backing.stores.has('car_stereo'), 'IDB v2 must create car_stereo store');
        assert.ok(backing.stores.get('car_stereo').has('active'), 'IDB car_stereo must store "active" record');

        const info1 = sm1.getCarStereoInfo();
        assert.equal(info1.hasTrack, true);
        assert.equal(info1.name, 'roadtrip.mp4');

        const sm2 = new audioMod.SoundManager(0.85);
        await sm2.init();
        const info2 = sm2.getCarStereoInfo();
        assert.equal(info2.hasTrack, true);
        assert.equal(info2.name, 'roadtrip.mp4');
      });
    },
  },
  {
    id: 'VS-T1-F6-05',
    tier: 1,
    feature: 'F6',
    name: 'Car Stereo playback API drives local preview + TX stream gains and clearCarStereoTrack stops cleanly',
    async run() {
      await withMockMediaAudioEnv({ videoDuration: 3.0, pcmAmplitude: 0.4 }, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        assertContract(typeof sm.getCarStereoOutputStream === 'function', 'SoundManager missing getCarStereoOutputStream');
        assertContract(typeof sm.setCarStereoPlayback === 'function', 'SoundManager missing setCarStereoPlayback');
        assertContract(typeof sm.clearCarStereoTrack === 'function', 'SoundManager missing clearCarStereoTrack');
        await sm.init();
        sm.unlock();

        await sm.setCarStereoTrack(makeMockVideoFile({ name: 'banger.mov' }));
        const outStream = sm.getCarStereoOutputStream();
        assert.ok(outStream && outStream.getAudioTracks().length >= 1, 'getCarStereoOutputStream must return audio MediaStream');

        await sm.setCarStereoPlayback({ active: true, localVolume: 0.55, transmitGain: 0.9 });
        const txDest = sm.carStereoTxDest || env.contexts.flatMap((c) => c._mediaStreamDests)[0];
        const txGains = traceUpstreamAudioNodes(txDest).gains;
        assert.ok(txGains.some((g) => Math.abs(g.gain.value - 0.9) < 0.05), 'TX gain must match transmitGain 0.9');
        const localGains = traceUpstreamAudioNodes(sm.ctx.destination).gains;
        assert.ok(localGains.some((g) => Math.abs(g.gain.value - 0.55) < 0.05), 'Local preview gain must match localVolume 0.55');

        await sm.clearCarStereoTrack();
        assert.equal(sm.getCarStereoInfo().hasTrack, false);
        assert.equal(env.backing.stores.get('car_stereo').has('active'), false);
      });
    },
  },
];

// ======================== TIER 2: BOUNDARIES, EDGE & NEGATIVE SECURITY CASES (30 TESTS) ========================

export const TIER2_TESTS = [
  // -------------------- F1 Boundaries [5] --------------------
  {
    id: 'VS-T2-F1-01',
    tier: 2,
    feature: 'F1',
    name: 'voiceProximityMeters clamps 19->20, 20->20, 200->200, 201->200, NaN->60, 0->20',
    async run() {
      const { config } = await loadModules();
      const base = config.createDefaultRoomSettings();
      assertContract('voiceProximityMeters' in base, 'Missing voiceProximityMeters');

      const cases = [
        [19, 20],
        [20, 20],
        [200, 200],
        [201, 200],
        [NaN, 60],
        [0, 20],
        [-50, 20],
        [60.7, 61],
      ];
      for (const [input, expected] of cases) {
        const res = config.sanitizeRoomSettingsPayload(base, { voiceProximityMeters: input });
        assert.equal(res.voiceProximityMeters, expected, `input ${input} -> expected ${expected}, got ${res.voiceProximityMeters}`);
      }
    },
  },
  {
    id: 'VS-T2-F1-02',
    tier: 2,
    feature: 'F1',
    name: 'Invalid voiceMode values and __proto__ keys sanitize safely without prototype pollution',
    async run() {
      const { config } = await loadModules();
      const base = config.createDefaultRoomSettings();
      assertContract('voiceMode' in base, 'Missing voiceMode');

      for (const bad of ['all', '', null, 123, '__proto__', 'PROXIMITY']) {
        const res = config.sanitizeRoomSettingsPayload(base, { voiceMode: bad });
        assert.equal(res.voiceMode, 'off', `Invalid voiceMode=${String(bad)} must sanitize to 'off'`);
      }

      const poisonPayload = JSON.parse('{"voiceMode":"party","__proto__":{"polluted":true}}');
      const safe = config.sanitizeRoomSettingsPayload(base, poisonPayload);
      assert.equal(safe.voiceMode, 'party');
      assert.equal(({}).polluted, undefined, 'Prototype pollution must never occur');
    },
  },
  {
    id: 'VS-T2-F1-03',
    tier: 2,
    feature: 'F1',
    name: 'Non-host update_room_settings for voiceMode/allowCarStereo is rejected on LAN WS and ignored on Cloud MQTT',
    async run() {
      await withLanServer(async ({ port, mods }) => {
        const host = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const guest = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        try {
          let errMsg = null;
          guest.on('error', (e) => { errMsg = e; });
          await host.createRoom({ name: 'Host' }, { voiceMode: 'off', allowCarStereo: true });
          await waitUntil(() => host.roomCode, 3000, 15, 'host room');
          await guest.joinRoom(host.roomCode, { name: 'Guest' });
          await waitUntil(() => host.roomState?.players?.length === 2, 3000, 15, '2 players');

          guest.updateRoomSettings({ voiceMode: 'party', allowCarStereo: false });
          await waitUntil(() => errMsg?.code === 'NOT_HOST', 3000, 15, 'LAN NOT_HOST error');
          assert.equal(host.roomState.settings.voiceMode, 'off');
          assert.equal(host.roomState.settings.allowCarStereo, true);
        } finally {
          host.disconnect();
          guest.disconnect();
        }
      });

      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        await host.createRoom({ name: 'CloudHost' }, { voiceMode: 'off', allowCarStereo: true });
        await guest.joinRoom(host.roomCode, { name: 'CloudGuest' });
        await waitUntil(() => host.roomState?.players?.length === 2, 4000, 20, 'cloud 2 players');

        guest.updateRoomSettings({ voiceMode: 'party', allowCarStereo: false });
        await sleep(200);
        assert.equal(host.roomState.settings.voiceMode, 'off');
        assert.equal(host.roomState.settings.allowCarStereo, true);
      });
    },
  },
  {
    id: 'VS-T2-F1-04',
    tier: 2,
    feature: 'F1',
    name: 'sanitizeClientSettings clamps voiceVolume/carStereoVolume to [0, 1] and caps mutedPeerIds at 64 unique strings',
    async run() {
      const { config } = await loadModules();
      const def = config.createDefaultSettings();
      assertContract('voiceVolume' in def && 'mutedPeerIds' in def, 'Missing voiceVolume or mutedPeerIds');

      const manyPeers = Array.from({ length: 80 }, (_, i) => `peer_${i}`).concat(['peer_0', '', null, 123]);
      const clean = config.sanitizeClientSettings({
        voiceMicMode: 'invalid_mode',
        voiceVolume: 2.5,
        carStereoVolume: -0.4,
        mutedPeerIds: manyPeers,
      });
      assert.equal(clean.voiceMicMode, 'open');
      assert.equal(clean.voiceVolume, 1);
      assert.equal(clean.carStereoVolume, 0);
      assert.ok(Array.isArray(clean.mutedPeerIds));
      assert.equal(clean.mutedPeerIds.length, 64);
      assert.equal(new Set(clean.mutedPeerIds).size, 64);
    },
  },
  {
    id: 'VS-T2-F1-05',
    tier: 2,
    feature: 'F1',
    name: 'DEFAULT_KEYBINDS.voicePtt is non-empty array with zero duplicate default keycodes across actions',
    async run() {
      const { config } = await loadModules();
      const ptt = config.DEFAULT_KEYBINDS.voicePtt;
      assertContract(Array.isArray(ptt) && ptt.length > 0, 'DEFAULT_KEYBINDS.voicePtt must be non-empty array');

      const codeOwners = new Map();
      const collisions = [];
      for (const [action, codes] of Object.entries(config.DEFAULT_KEYBINDS)) {
        assert.ok(Array.isArray(codes) && codes.length > 0, `Keybind ${action} must be non-empty array`);
        for (const c of codes) {
          if (codeOwners.has(c)) {
            collisions.push(`${c}: ${codeOwners.get(c)} vs ${action}`);
          } else {
            codeOwners.set(c, action);
          }
        }
      }
      assert.deepEqual(collisions, [], `Duplicate keycodes found in DEFAULT_KEYBINDS: ${collisions.join(', ')}`);
    },
  },

  // -------------------- F2 Boundaries & Security [5] --------------------
  {
    id: 'VS-T2-F2-01',
    tier: 2,
    feature: 'F2',
    name: 'Spoofed fromId/playerId in LAN WS rtc_signal and voice_state is overwritten with client.id',
    async run() {
      await withLanServer(async ({ connectClient }) => {
        const host = await connectClient();
        const guest = await connectClient();

        host.send({ type: 'create_room', profile: { name: 'Host' } });
        const hr = await host.waitFor((m) => m.type === 'room_joined');
        const hostId = hr.playerId;

        guest.send({ type: 'join_room', code: hr.code, profile: { name: 'Guest' } });
        const gr = await guest.waitFor((m) => m.type === 'room_joined');
        const guestId = gr.playerId;
        assert.notEqual(hostId, guestId);

        guest.send({
          type: 'rtc_signal',
          fromId: 'spoofed_host_id',
          targetId: hostId,
          signalType: 'offer',
          sdp: { type: 'offer', sdp: 'v=0' },
        });
        const sig = await host.waitFor((m) => m.type === 'rtc_signal', 2500).catch(() => null);
        assertContract(Boolean(sig), 'LAN WS did not relay rtc_signal');
        assert.equal(sig.fromId, guestId, 'Server must stamp authentic sender client.id as fromId');

        guest.send({
          type: 'voice_state',
          playerId: 'spoofed_host_id',
          joined: true,
          micMuted: false,
          speaking: true,
        });
        const vs = await host.waitFor((m) => m.type === 'voice_state', 2500).catch(() => null);
        assertContract(Boolean(vs), 'LAN WS did not broadcast voice_state');
        assert.equal(vs.playerId, guestId, 'Server must stamp authentic sender client.id as playerId');
      });
    },
  },
  {
    id: 'VS-T2-F2-02',
    tier: 2,
    feature: 'F2',
    name: 'Self-targeted and cross-room rtc_signal are dropped by server.mjs',
    async run() {
      await withLanServer(async ({ connectClient }) => {
        const hostA = await connectClient();
        const hostB = await connectClient();

        hostA.send({ type: 'create_room', profile: { name: 'HostA' } });
        const rA = await hostA.waitFor((m) => m.type === 'room_joined');
        hostB.send({ type: 'create_room', profile: { name: 'HostB' } });
        const rB = await hostB.waitFor((m) => m.type === 'room_joined');

        hostA.drainMessages();
        hostB.drainMessages();

        hostA.send({ type: 'rtc_signal', targetId: rA.playerId, signalType: 'offer', sdp: { type: 'offer', sdp: 'v=0' } });
        hostA.send({ type: 'rtc_signal', targetId: rB.playerId, signalType: 'offer', sdp: { type: 'offer', sdp: 'v=0' } });

        await sleep(120);
        const aGot = hostA.drainMessages().filter((m) => m.type === 'rtc_signal');
        const bGot = hostB.drainMessages().filter((m) => m.type === 'rtc_signal');
        assert.equal(aGot.length, 0, 'Self-targeted rtc_signal must be dropped');
        assert.equal(bGot.length, 0, 'Cross-room rtc_signal must be dropped');
      });
    },
  },
  {
    id: 'VS-T2-F2-03',
    tier: 2,
    feature: 'F2',
    name: 'Cloud MQTT rejects spoofed non-member rtc_signal/voice_state injected via broker.publishRaw()',
    async run() {
      await withMqttBroker(async ({ broker, createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        assertContract(typeof host.sendRtcSignal === 'function', 'MultiplayerClient missing sendRtcSignal');

        const guestSignals = [];
        const guestVoice = [];
        attachVoiceHandlers(guest, {
          onRtcSignal: (m) => guestSignals.push(m),
          onVoiceState: (m) => guestVoice.push(m),
        });

        await host.createRoom({ name: 'CloudHost' });
        await guest.joinRoom(host.roomCode, { name: 'CloudGuest' });
        await waitUntil(() => guest.roomState?.players?.length === 2, 4000, 20, 'cloud 2 players');

        const topic = `smashykart/v2/room/${host.roomCode}`;
        broker.publishRaw(topic, {
          env: 'peer',
          from: 'outsider_attacker',
          msg: { type: 'rtc_signal', targetId: guest.playerId, signalType: 'offer', sdp: { type: 'offer', sdp: 'evil' } },
        });
        broker.publishRaw(topic, {
          env: 'peer',
          from: 'outsider_attacker',
          msg: { type: 'voice_state', joined: true, speaking: true },
        });
        broker.publishRaw(topic, {
          env: 'peer',
          from: host.playerId,
          msg: { type: 'rtc_signal', targetId: 'other_id', signalType: 'offer', sdp: { type: 'offer', sdp: 'v=0' } },
        });

        await sleep(160);
        assert.equal(guestSignals.length, 0, 'Spoofed or other-target rtc_signal must be ignored');
        assert.equal(guestVoice.length, 0, 'Spoofed non-member voice_state must be ignored');
      });
    },
  },
  {
    id: 'VS-T2-F2-04',
    tier: 2,
    feature: 'F2',
    name: 'Eliminated spectator can STILL relay rtc_signal and voice_state on LAN WS & Cloud MQTT while gameplay events stay blocked',
    async run() {
      await withLanServer(async ({ port, mods }) => {
        const p1 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const p2 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const p3 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        try {
          assertContract(typeof p3.sendRtcSignal === 'function', 'MultiplayerClient missing sendRtcSignal');
          let p1Started = false;
          let p3Eliminated = false;
          const p1Signals = [];
          const p1Voice = [];
          const p1Abilities = [];
          p1.on('match_start', () => { p1Started = true; });
          p1.on('player_eliminated', (m) => { if (m.playerId === p3.playerId) p3Eliminated = true; });
          p1.on('ability_event', (e) => p1Abilities.push(e));
          attachVoiceHandlers(p1, {
            onRtcSignal: (m) => p1Signals.push(m),
            onVoiceState: (m) => p1Voice.push(m),
          });

          await p1.createRoom({ name: 'P1' });
          await waitUntil(() => p1.roomCode, 3000, 15, 'p1 room');
          await p2.joinRoom(p1.roomCode, { name: 'P2' });
          await p3.joinRoom(p1.roomCode, { name: 'P3' });
          await waitUntil(() => p1.roomState?.players?.length === 3, 3000, 15, '3 players');

          p1.startMatch(444111);
          await waitUntil(() => p1Started, 5000, 25, 'LAN match_start');

          p3.sendPlayerEliminated('busted', 'Cop', 1.0, 100, 0);
          await waitUntil(() => p3Eliminated, 3000, 15, 'p3 eliminated');

          p3.sendAbilityEvent({ abilityId: 'super_horn', x: 0, z: 0 });
          p3.sendRtcSignal({ targetId: p1.playerId, signalType: 'ice', candidate: { candidate: 'c_spec', sdpMid: '0', sdpMLineIndex: 0 } });
          p3.sendVoiceState({ joined: true, micMuted: false, speaking: true, carStereoActive: false });

          await waitUntil(() => p1Signals.length >= 1 && p1Voice.length >= 1, 3000, 15, 'LAN spectator voice relay');
          await sleep(80);
          assert.equal(p1Abilities.length, 0, 'Eliminated player ability_event must stay blocked');
          assert.equal(p1Signals[0].fromId, p3.playerId);
          assert.equal(p1Voice[0].playerId, p3.playerId);
        } finally {
          p1.disconnect();
          p2.disconnect();
          p3.disconnect();
        }
      });

      await withMqttBroker(async ({ createCloudClient }) => {
        const p1 = createCloudClient();
        const p2 = createCloudClient();
        const p3 = createCloudClient();
        let p1Started = false;
        let p3Eliminated = false;
        const p1Signals = [];
        const p1Voice = [];
        const p1Abilities = [];
        p1.on('match_start', () => { p1Started = true; });
        p1.on('player_eliminated', (m) => { if (m.playerId === p3.playerId) p3Eliminated = true; });
        p1.on('ability_event', (e) => p1Abilities.push(e));
        attachVoiceHandlers(p1, {
          onRtcSignal: (m) => p1Signals.push(m),
          onVoiceState: (m) => p1Voice.push(m),
        });

        await p1.createRoom({ name: 'CP1' });
        await p2.joinRoom(p1.roomCode, { name: 'CP2' });
        await p3.joinRoom(p1.roomCode, { name: 'CP3' });
        await waitUntil(() => p1.roomState?.players?.length === 3, 4000, 20, 'cloud 3 players');

        p1.startMatch(444222);
        await waitUntil(() => p1Started, 5000, 25, 'Cloud match_start');

        p3.sendPlayerEliminated('busted', 'Cop', 1.0, 100, 0);
        await waitUntil(() => p3Eliminated, 4000, 20, 'cloud p3 eliminated');

        p3.sendAbilityEvent({ abilityId: 'super_horn', x: 0, z: 0 });
        p3.sendRtcSignal({ targetId: p1.playerId, signalType: 'ice', candidate: { candidate: 'c_cloud_spec', sdpMid: '0', sdpMLineIndex: 0 } });
        p3.sendVoiceState({ joined: true, micMuted: false, speaking: true, carStereoActive: false });

        await waitUntil(() => p1Signals.length >= 1 && p1Voice.length >= 1, 4000, 20, 'Cloud spectator voice relay');
        await sleep(120);
        assert.equal(p1Abilities.length, 0, 'Eliminated cloud player ability_event must stay blocked');
        assert.equal(p1Signals[0].fromId, p3.playerId);
      });
    },
  },
  {
    id: 'VS-T2-F2-05',
    tier: 2,
    feature: 'F2',
    name: 'leave_room clears getVoicePeerStates() and rapid voice_state/ICE coalesces on MQTT without starvation',
    async run() {
      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const guest = createCloudClient();
        assertContract(typeof guest.getVoicePeerStates === 'function', 'MultiplayerClient missing getVoicePeerStates');

        const guestVoice = [];
        attachVoiceHandlers(guest, { onVoiceState: (m) => guestVoice.push(m) });

        await host.createRoom({ name: 'Host' });
        await guest.joinRoom(host.roomCode, { name: 'Guest' });
        await waitUntil(() => guest.roomState?.players?.length === 2, 4000, 20, '2 players');

        for (let i = 0; i < 20; i++) {
          host.sendVoiceState({ joined: true, micMuted: i % 2 === 0, speaking: i === 19, carStereoActive: true });
        }
        await waitUntil(
          () => readPeerState(guest.getVoicePeerStates(), host.playerId)?.speaking === true,
          4000,
          20,
          'coalesced final speaking=true'
        );
        assert.ok(guestVoice.length <= 12, `Expected MQTT voice_state coalescing, received ${guestVoice.length}`);

        guest.leaveRoom();
        assert.equal(countPeerStates(guest.getVoicePeerStates()), 0, 'leaveRoom must clear getVoicePeerStates()');
      });
    },
  },

  // -------------------- F3 Boundaries [5] --------------------
  {
    id: 'VS-T2-F3-01',
    tier: 2,
    feature: 'F3',
    name: 'joinVoice() handles missing mediaDevices (HTTP LAN iPhone) and NotAllowedError gracefully in listen-only mode',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      for (const envOpts of [
        { noMediaDevices: true },
        { getUserMediaError: { name: 'NotAllowedError', message: 'Permission denied' } },
      ]) {
        await withMockWebRtcEnv(envOpts, async () => {
          const sm = new audioMod.SoundManager(0.85);
          const net = createFakeMultiplayerAdapter('p_a');
          const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
          try {
            await mgr.joinVoice();
            const snap = mgr.getUiSnapshot();
            assert.equal(snap.joined, true, 'Receive-only / Car Stereo mode should still join');
            assert.equal(snap.effectiveMicTx, false, 'Without mic, effectiveMicTx must be false');
            assert.ok(
              snap.micSupported === false || Boolean(snap.micError),
              'Missing mediaDevices or NotAllowedError must surface micSupported=false or micError'
            );
          } finally {
            mgr.destroy();
          }
        });
      }
    },
  },
  {
    id: 'VS-T2-F3-02',
    tier: 2,
    feature: 'F3',
    name: 'Rapid setMicMuted + setPttActive transitions never disturb Car Stereo TX gain',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        sm.unlock();
        await sm.setCarStereoTrack(makeMockVideoFile({ name: 'rapid.mov' }));
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          mgr.setCarRadioEnabled(true);
          mgr.syncCarStereoTrack();
          mgr.setMicMode('ptt');

          for (let i = 0; i < 12; i++) {
            mgr.setMicMuted(i % 2 === 0);
            mgr.setPttActive(i % 3 === 0);
          }

          const txDest = env.contexts.flatMap((c) => c._mediaStreamDests)[0];
          const upstream = traceUpstreamAudioNodes(txDest);
          assert.ok(upstream.gains.some((g) => g.gain.value > 0), 'Car Stereo TX gain must remain > 0');
        } finally {
          mgr.destroy();
          await sm.clearCarStereoTrack?.();
        }
      });
    },
  },
  {
    id: 'VS-T2-F3-03',
    tier: 2,
    feature: 'F3',
    name: 'setPeerMuted handles empty/unknown/duplicate IDs cleanly and unmuting restores audio immediately',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.setPeerMuted('', true);
          mgr.setPeerMuted(null, true);
          mgr.setPeerMuted('p_b', true);
          mgr.setPeerMuted('p_b', true);
          assert.deepEqual(mgr.getUiSnapshot().mutedPeerIds, ['p_b']);

          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const sB = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b')]);
          env.pcInstances[0]._simulateRemoteTrack(sB.getAudioTracks()[0], sB, '0');

          const stepSpatial = () =>
            mgr.updateSpatialAudio({
              listenerPos: { x: 0, y: 0, z: 0 },
              camRightX: -1,
              camRightZ: 0,
              localRole: 'runner',
              localAlive: true,
              remotePlayersMap: new Map([['p_b', { id: 'p_b', x: 3, y: 0, z: 0, playerRole: 'runner', alive: true }]]),
              roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
            });

          stepSpatial();
          const nodes = findPeerAudioNodes(env, sB);
          assert.ok(nodes.gains.some((g) => g.gain.value === 0));

          mgr.setPeerMuted('p_b', false);
          assert.equal(mgr.isPeerMuted('p_b'), false);
          stepSpatial();
          assert.ok(nodes.gains.some((g) => g.gain.value > 0), 'Unmuting peer must restore gain > 0');
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T2-F3-04',
    tier: 2,
    feature: 'F3',
    name: 'handleRtcSignal ignores malformed, duplicate, or unknown-sender signals without throwing',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async () => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          await mgr.handleRtcSignal(null);
          await mgr.handleRtcSignal({});
          await mgr.handleRtcSignal({ fromId: 'unknown_peer', signalType: 'offer', sdp: null });
          await mgr.handleRtcSignal({ fromId: 'unknown_peer', signalType: 'answer', sdp: { type: 'answer', sdp: 'v=0' } });
          await mgr.handleRtcSignal({ fromId: 'unknown_peer', signalType: 'ice', candidate: null });
          await mgr.handleRtcSignal({ fromId: 'unknown_peer', signalType: 'ice_batch', candidates: 'bad' });
          assert.ok(true);
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T2-F3-05',
    tier: 2,
    feature: 'F3',
    name: 'VoiceAndStereoManager.destroy() is idempotent before or after joinVoice()',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async () => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr1 = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        mgr1.destroy();
        mgr1.destroy();

        const mgr2 = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        await mgr2.joinVoice();
        mgr2.destroy();
        mgr2.destroy();
        assert.equal(mgr2.getUiSnapshot().joined, false);
      });
    },
  },

  // -------------------- F4 Boundaries [5] --------------------
  {
    id: 'VS-T2-F4-01',
    tier: 2,
    feature: 'F4',
    name: 'computeProximityAudio exact boundaries at 0m, 5m, maxDistanceMeters (20m, 60m, 200m), and clamped maxDist',
    async run() {
      const voice = await loadVoiceModule();
      const computeProximityAudio = requireExport(voice, 'computeProximityAudio', 'voice.js');

      for (const maxD of [20, 60, 200]) {
        const at5 = computeProximityAudio({
          listenerPos: { x: 0, y: 0, z: 0 },
          sourcePos: { x: 0, y: 0, z: 5 },
          camRightX: -1,
          camRightZ: 0,
          maxDistanceMeters: maxD,
        });
        const atMax = computeProximityAudio({
          listenerPos: { x: 0, y: 0, z: 0 },
          sourcePos: { x: 0, y: 0, z: maxD },
          camRightX: -1,
          camRightZ: 0,
          maxDistanceMeters: maxD,
        });
        const beyondMax = computeProximityAudio({
          listenerPos: { x: 0, y: 0, z: 0 },
          sourcePos: { x: 0, y: 0, z: maxD + 50 },
          camRightX: -1,
          camRightZ: 0,
          maxDistanceMeters: maxD,
        });
        assert.equal(at5.gain, 1.0);
        assert.equal(atMax.gain, 0.0);
        assert.equal(beyondMax.gain, 0.0);
      }

      const clampedLow = computeProximityAudio({
        listenerPos: { x: 0, y: 0, z: 0 },
        sourcePos: { x: 0, y: 0, z: 15 },
        camRightX: -1,
        camRightZ: 0,
        maxDistanceMeters: 5,
      });
      assert.ok(clampedLow.gain > 0, 'maxDistanceMeters < 20 should clamp up to >= 20m');
    },
  },
  {
    id: 'VS-T2-F4-02',
    tier: 2,
    feature: 'F4',
    name: 'computeProximityAudio falls back to fallbackYaw when camRightX/Z are zero without NaN pan',
    async run() {
      const voice = await loadVoiceModule();
      const computeProximityAudio = requireExport(voice, 'computeProximityAudio', 'voice.js');

      const res = computeProximityAudio({
        listenerPos: { x: 0, y: 0, z: 0 },
        sourcePos: { x: -12, y: 0, z: 0 },
        camRightX: 0,
        camRightZ: 0,
        fallbackYaw: 0,
        maxDistanceMeters: 60,
      });
      assert.ok(Number.isFinite(res.pan) && res.pan > 0.5, `Expected positive finite pan from fallbackYaw=0, got ${res.pan}`);
      assert.ok(Number.isFinite(res.gain) && res.gain > 0);
    },
  },
  {
    id: 'VS-T2-F4-03',
    tier: 2,
    feature: 'F4',
    name: 'computeProximityAudio at coincident listener and source positions yields gain=1, pan=0, distance=0 (no NaN)',
    async run() {
      const voice = await loadVoiceModule();
      const computeProximityAudio = requireExport(voice, 'computeProximityAudio', 'voice.js');

      const res = computeProximityAudio({
        listenerPos: { x: 42, y: 3, z: -18 },
        sourcePos: { x: 42, y: 3, z: -18 },
        camRightX: -1,
        camRightZ: 0,
        maxDistanceMeters: 60,
      });
      assert.equal(res.distance, 0);
      assert.equal(res.gain, 1);
      assert.equal(res.pan, 0);
    },
  },
  {
    id: 'VS-T2-F4-04',
    tier: 2,
    feature: 'F4',
    name: 'resolvePeerAudioPermissions blocks voice in off mode even for spectators, and blocks Car Stereo for dead remote',
    async run() {
      const voice = await loadVoiceModule();
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      const offSpec = resolvePerms({
        voiceMode: 'off',
        allowOpenSpectatorVoice: true,
        allowCarStereo: true,
        localPlayerRole: 'runner',
        localAlive: false,
        remotePlayerRole: 'runner',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(offSpec.hearVoice, false);
      assert.equal(offSpec.hearCarStereo, true);

      const deadRemote = resolvePerms({
        voiceMode: 'party',
        allowOpenSpectatorVoice: true,
        allowCarStereo: true,
        localPlayerRole: 'runner',
        localAlive: true,
        remotePlayerRole: 'runner',
        remoteAlive: false,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(deadRemote.hearCarStereo, false, 'Dead/spectating remote car must not play Car Stereo');
    },
  },
  {
    id: 'VS-T2-F4-05',
    tier: 2,
    feature: 'F4',
    name: 'resolvePeerAudioPermissions handles missing/undefined roles safely in teams mode',
    async run() {
      const voice = await loadVoiceModule();
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      const res = resolvePerms({
        voiceMode: 'teams',
        allowOpenSpectatorVoice: false,
        allowCarStereo: true,
        localPlayerRole: undefined,
        localAlive: true,
        remotePlayerRole: 'cop',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(typeof res.hearVoice, 'boolean');
      assert.equal(res.hearVoice, false, 'Undefined/runner default role must not hear cop in teams mode');
    },
  },

  // -------------------- F5 Boundaries [5] --------------------
  {
    id: 'VS-T2-F5-01',
    tier: 2,
    feature: 'F5',
    name: '16-player LAN WS voice lobby relays voice_state and targeted rtc_signal at full capacity',
    async run() {
      await withLanServer(async ({ port, mods }) => {
        const clients = Array.from({ length: 16 }, () => new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` }));
        try {
          assertContract(typeof clients[0].sendVoiceState === 'function', 'MultiplayerClient missing sendVoiceState');
          const host = clients[0];
          await host.createRoom({ name: 'Host0' });
          await waitUntil(() => host.roomCode, 3000, 15, 'host room');

          const p15Signals = [];
          attachVoiceHandlers(clients[15], { onRtcSignal: (m) => p15Signals.push(m) });

          await Promise.all(clients.slice(1).map((c, i) => c.joinRoom(host.roomCode, { name: `P${i + 1}` })));
          await waitUntil(() => host.roomState?.players?.length === 16, 5000, 25, '16 players joined');

          for (let i = 0; i < 16; i++) {
            clients[i].sendVoiceState({ joined: true, micMuted: i % 2 === 1, speaking: false, carStereoActive: true });
          }
          await waitUntil(() => countPeerStates(host.getVoicePeerStates()) === 15, 5000, 25, '15 peer voice_states');

          host.sendRtcSignal({ targetId: clients[15].playerId, signalType: 'offer', sdp: { type: 'offer', sdp: 'v=0' } });
          await waitUntil(() => p15Signals.length === 1, 3000, 15, 'p15 signal received');
          assert.equal(p15Signals[0].fromId, host.playerId);
        } finally {
          for (const c of clients) c.disconnect();
        }
      });
    },
  },
  {
    id: 'VS-T2-F5-02',
    tier: 2,
    feature: 'F5',
    name: 'VoiceAndStereoManager.syncRoomMembers across 16 players caps connections at 15 remote peers',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');
      const shouldOffer = requireExport(voice, 'shouldInitiateWebRtcOffer', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_00');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          const players = Array.from({ length: 18 }, (_, i) => ({ id: `p_${String(i).padStart(2, '0')}` }));
          mgr.syncRoomMembers({
            localId: 'p_00',
            players,
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          assert.ok(mgr.getUiSnapshot().activePeerCount <= 15, 'Peer connections must cap at 15');
          assert.ok(env.pcInstances.length <= 15);
          assert.equal(shouldOffer('p_00', 'p_01'), true);
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T2-F5-03',
    tier: 2,
    feature: 'F5',
    name: 'Car Stereo boundary at maxDistanceMeters - 1 (gain > 0) vs maxDistanceMeters (gain === 0) with voiceMode=off',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'off', voiceProximityMeters: 40, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const stereoStream = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_stereo')]);
          await mgr.handleRtcSignal({
            fromId: 'p_b',
            targetId: 'p_a',
            signalType: 'track_map',
            trackMap: { stereoStreamId: stereoStream.id, stereoMid: '1' },
          });
          env.pcInstances[0]._simulateRemoteTrack(stereoStream.getAudioTracks()[0], stereoStream, '1');

          const checkAt = (dist) => {
            mgr.updateSpatialAudio({
              listenerPos: { x: 0, y: 0, z: 0 },
              camRightX: -1,
              camRightZ: 0,
              localRole: 'runner',
              localAlive: true,
              remotePlayersMap: new Map([['p_b', { id: 'p_b', x: 0, y: 0, z: dist, playerRole: 'runner', alive: true }]]),
              roomSettings: { voiceMode: 'off', voiceProximityMeters: 40, allowCarStereo: true },
            });
            return findPeerAudioNodes(env, stereoStream).gains[0].gain.value;
          };

          assert.ok(checkAt(39) > 0, 'At 39m (< 40m), Car Stereo gain must be > 0');
          assert.equal(checkAt(40), 0, 'At 40m (=== maxDistanceMeters), Car Stereo gain must be 0');
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T2-F5-04',
    tier: 2,
    feature: 'F5',
    name: 'setCarStereoVolume and setVoiceVolume clamp cleanly to [0, 1]',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const sMic = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_mic')]);
          const sSt = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_st')]);
          await mgr.handleRtcSignal({
            fromId: 'p_b',
            targetId: 'p_a',
            signalType: 'track_map',
            trackMap: { micStreamId: sMic.id, stereoStreamId: sSt.id },
          });
          env.pcInstances[0]._simulateRemoteTrack(sMic.getAudioTracks()[0], sMic, '0');
          env.pcInstances[0]._simulateRemoteTrack(sSt.getAudioTracks()[0], sSt, '1');

          mgr.setVoiceVolume(-5);
          mgr.setCarStereoVolume(5);
          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: new Map([['p_b', { id: 'p_b', x: 2, y: 0, z: 0, playerRole: 'runner', alive: true }]]),
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });

          assert.equal(mgr.getUiSnapshot().voiceVolume, 0, 'Voice volume < 0 must clamp to 0');
          assert.equal(mgr.getUiSnapshot().carStereoVolume, 1, 'Car stereo volume > 1 must clamp to 1');
          assert.ok(findPeerAudioNodes(env, sMic).gains.some((g) => g.gain.value === 0), 'Voice RX gain chain must output 0 when voiceVolume=0');
          const stereoGains = findPeerAudioNodes(env, sSt).gains;
          assert.ok(stereoGains.length > 0 && stereoGains.every((g) => g.gain.value <= 1.0 && g.gain.value > 0), 'Stereo gain chain must clamp <= 1 and stay > 0');

          mgr.setCarStereoVolume(0);
          assert.equal(mgr.getUiSnapshot().carStereoVolume, 0);
          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: new Map([['p_b', { id: 'p_b', x: 2, y: 0, z: 0, playerRole: 'runner', alive: true }]]),
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          assert.ok(findPeerAudioNodes(env, sSt).gains.some((g) => g.gain.value === 0), 'Stereo RX gain chain must output 0 when carStereoVolume=0');
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T2-F5-05',
    tier: 2,
    feature: 'F5',
    name: 'Host setting allowCarStereo=false mid-stream or leaving room silences remote Car Stereo immediately',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'off', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const sSt = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_st')]);
          await mgr.handleRtcSignal({
            fromId: 'p_b',
            targetId: 'p_a',
            signalType: 'track_map',
            trackMap: { stereoStreamId: sSt.id },
          });
          env.pcInstances[0]._simulateRemoteTrack(sSt.getAudioTracks()[0], sSt, '1');

          const map = new Map([['p_b', { id: 'p_b', x: 2, y: 0, z: 0, playerRole: 'runner', alive: true }]]);
          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: map,
            roomSettings: { voiceMode: 'off', voiceProximityMeters: 60, allowCarStereo: true },
          });
          assert.ok(findPeerAudioNodes(env, sSt).gains[0].gain.value > 0);

          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: true,
            remotePlayersMap: map,
            roomSettings: { voiceMode: 'off', voiceProximityMeters: 60, allowCarStereo: false },
          });
          assert.equal(findPeerAudioNodes(env, sSt).gains[0].gain.value, 0);

          mgr.syncRoomMembers({ localId: 'p_a', players: [], roomSettings: { voiceMode: 'off', allowCarStereo: true } });
          assert.equal(env.pcInstances[0].closed, true, 'Leaving/clearing room members closes peer connections');
        } finally {
          mgr.destroy();
        }
      });
    },
  },

  // -------------------- F6 Boundaries [5] --------------------
  {
    id: 'VS-T2-F6-01',
    tier: 2,
    feature: 'F6',
    name: 'validateAudioPcmPeak boundaries: empty, zeros, 1e-5 (false) vs 1e-4 / 1e-3 (true)',
    async run() {
      const validatePeak = requireExport(audioMod, 'validateAudioPcmPeak', 'audio.js');
      assert.equal(validatePeak(new Float32Array(0)), false);
      assert.equal(validatePeak(new Float32Array(256)), false);
      assert.equal(validatePeak(new Float32Array([0, 1e-5, -1e-5])), false);
      assert.equal(validatePeak([0, 1e-4, 0]), true);
      assert.equal(validatePeak(new Float32Array([0, 1.1e-4, 0])), true);
      assert.equal(validatePeak(new Float32Array([0, -1e-3, 0])), true);
    },
  },
  {
    id: 'VS-T2-F6-02',
    tier: 2,
    feature: 'F6',
    name: 'iOS Safari video upload with empty audioTracks / zero probe PCM is NOT falsely rejected with "no audio"',
    async run() {
      await withMockMediaAudioEnv({ silent: true, audioTracks: [], mozHasAudio: false, pcmAmplitude: 0 }, async () => {
        const sm = new audioMod.SoundManager(0.85);
        assertContract(typeof sm.setCarStereoTrack === 'function', 'SoundManager missing setCarStereoTrack');
        await sm.init();

        const iosMov = makeMockVideoFile({ name: 'iphone_saved.mov', type: 'video/quicktime' });
        const savedSlot = await sm.uploadAudioFile('horn', iosMov);
        assert.equal(savedSlot?.hasCustom, true, 'Sound Studio must accept iOS video without false no-audio rejection');
        assert.equal(sm.hasCustomSound('horn'), true, 'Sound Studio slot must be saved');
        // Verify raw-blob fallback playback never assigns non-finite volume
        const rec = sm.customRecords.get('horn');
        if (rec) rec.buffer = null;
        assert.doesNotThrow(() => sm.previewSlot('horn'), 'previewSlot raw-blob fallback must not throw non-finite volume error');

        const stereoMeta = await sm.setCarStereoTrack(iosMov);
        assert.equal(stereoMeta?.name, 'iphone_saved.mov', 'Car Stereo must accept iOS video without false no-audio rejection');
        assert.equal(Boolean(sm.carStereoRecord?.blob), true, 'Car Stereo track must be saved');
      });
    },
  },
  {
    id: 'VS-T2-F6-03',
    tier: 2,
    feature: 'F6',
    name: 'Sound Studio extraction caps duration <= 5.0s on 12s clip and exportSlotForNetwork stays < 138 KB',
    async run() {
      await withMockMediaAudioEnv({ videoDuration: 12.0, pcmAmplitude: 0.5 }, async () => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        const longMov = makeMockVideoFile({ name: 'long_clip.mov', type: 'video/quicktime', size: 8 * 1024 * 1024 });
        const saved = await sm.uploadAudioFile('nuke', longMov);
        assert.ok(saved.duration <= 5.01, `Sound Studio duration must cap at <= 5.0s, got ${saved.duration}`);

        const exported = await sm.exportSlotForNetwork('nuke');
        assert.ok(exported && exported.dataUrl, 'Long nuke clip must still export cleanly');
        const b64 = exported.dataUrl.slice(exported.dataUrl.indexOf(',') + 1);
        const bytes = Buffer.from(b64, 'base64').byteLength;
        assert.ok(bytes <= 138 * 1024, `Exported network WAV (${bytes} B) exceeded 138 KB`);
      });
    },
  },
  {
    id: 'VS-T2-F6-04',
    tier: 2,
    feature: 'F6',
    name: 'Video extraction supports ScriptProcessor fallback on EncodingError AND AudioWorkletNode primary capture path',
    async run() {
      // Phase 1: ScriptProcessorNode fallback when decodeAudioData throws EncodingError
      await withMockMediaAudioEnv({ decodeThrows: true, videoDuration: 1.2, pcmAmplitude: 0.5 }, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        const m4aFile = new Blob([new Uint8Array(2048)], { type: 'audio/mp4' });
        m4aFile.name = 'voice_memo.m4a';

        const saved = await sm.uploadAudioFile('item', m4aFile);
        assert.equal(saved.hasCustom, true);
        assert.ok(
          env.createdElements.some((el) => el.tagName === 'VIDEO' || el.tagName === 'AUDIO'),
          'EncodingError in decodeAudioData must fall back to media element capture'
        );
        assert.ok(env.contexts[0]._scriptProcessors.length >= 1, 'Fallback path must use ScriptProcessorNode when AudioWorklet unavailable');
      });

      // Phase 2: AudioWorkletNode primary capture path (public/js/audio.js:481-550, 1329-1346)
      await withMockMediaAudioEnv({ enableAudioWorklet: true, videoDuration: 1.2, pcmAmplitude: 0.48 }, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        // Unlock audio context before file picker returns so async AudioWorklet module registration settles
        sm.unlock();
        await sleep(5);
        const movFile = makeMockVideoFile({
          name: 'worklet_clip.mov',
          type: 'video/quicktime',
          size: 512 * 1024,
          forbidArrayBuffer: true,
        });

        const saved = await sm.uploadAudioFile('crash', movFile);
        assert.equal(saved.hasCustom, true);
        const ctx = env.contexts[0];
        assert.equal(ctx.audioWorklet.modules.length, 1, 'audioWorklet.addModule must be invoked once');
        assert.equal(ctx._worklets.length, 1, 'Extraction must instantiate AudioWorkletNode');
        assert.equal(ctx._worklets[0].name, 'smashy-pcm-capture');
        assert.equal(ctx._scriptProcessors.length, 0, 'ScriptProcessorNode must not be created when AudioWorklet succeeds');

        const mediaSrc = ctx._mediaElementSources[0];
        const graph = traceConnectedAudioNodes(mediaSrc);
        assert.ok(graph.visited.has(ctx._worklets[0]), 'MediaElementAudioSourceNode must feed AudioWorkletNode');
        assert.ok(
          graph.gains.some((g) => g.gain.value === 0 && traceConnectedAudioNodes(g).visited.has(ctx.destination)),
          'AudioWorkletNode must connect through GainNode(0) to ctx.destination'
        );

        const net = await sm.exportSlotForNetwork('crash');
        assert.ok(net?.dataUrl.startsWith('data:audio/wav;base64,'));
      });

      // Phase 3: Graceful fallback to ScriptProcessorNode if audioWorklet.addModule rejects
      await withMockMediaAudioEnv(
        { enableAudioWorklet: true, workletAddModuleThrows: true, videoDuration: 1.0, pcmAmplitude: 0.45 },
        async (env) => {
          const sm = new audioMod.SoundManager(0.85);
          await sm.init();
          sm.unlock();
          await sleep(5);
          const movFile = makeMockVideoFile({ name: 'worklet_fail.mov', type: 'video/quicktime', forbidArrayBuffer: true });
          const saved = await sm.uploadAudioFile('boost', movFile);
          assert.equal(saved.hasCustom, true);
          assert.ok(env.contexts[0]._scriptProcessors.length >= 1, 'Failed addModule must fall back to ScriptProcessorNode');
        }
      );
    },
  },
  {
    id: 'VS-T2-F6-05',
    tier: 2,
    feature: 'F6',
    name: 'IndexedDB v1 -> v2 upgrade preserves existing sounds records while creating car_stereo, and handles empty clear',
    async run() {
      const preWav = makeTestWavBlob({ durationSec: 0.25 });
      const backing = createFakeIndexedDbBacking({
        version: 1,
        stores: {
          sounds: [['horn', { slot: 'horn', blob: preWav, duration: 0.25, label: 'Legacy Horn', updatedAt: 1000 }]],
        },
      });
      await withMockMediaAudioEnv({ idbBacking: backing }, async () => {
        const sm = new audioMod.SoundManager(0.85);
        assertContract(typeof sm.clearCarStereoTrack === 'function', 'SoundManager missing clearCarStereoTrack');
        await sm.init();

        assert.equal(backing.version, 2, 'IDB must upgrade from v1 to v2');
        assert.ok(backing.stores.has('car_stereo'), 'IDB v2 must create car_stereo store');
        assert.equal(sm.hasCustomSound('horn'), true, 'Pre-existing v1 sounds slot must survive v2 upgrade');

        await sm.clearCarStereoTrack();
        assert.equal(sm.getCarStereoInfo().hasTrack, false);
      });
    },
  },
];

// ======================== TIER 3: CROSS-FEATURE COMBINATIONS (6 TESTS) ========================

export const TIER3_TESTS = [
  {
    id: 'VS-T3-01',
    tier: 3,
    feature: 'F4+F5',
    name: 'Eliminated spectator hears proximity voice around focusEntity, talks only to spectators, while Car Stereo stays spatial around focusEntity',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      const specToAlive = resolvePerms({
        voiceMode: 'proximity',
        allowOpenSpectatorVoice: false,
        allowCarStereo: true,
        localPlayerRole: 'runner',
        localAlive: false,
        remotePlayerRole: 'cop',
        remoteAlive: true,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(specToAlive.hearVoice, true);
      assert.equal(specToAlive.hearCarStereo, true);

      const aliveToSpec = resolvePerms({
        voiceMode: 'proximity',
        allowOpenSpectatorVoice: false,
        allowCarStereo: true,
        localPlayerRole: 'cop',
        localAlive: true,
        remotePlayerRole: 'runner',
        remoteAlive: false,
        peerMuted: false,
        localCarRadioEnabled: true,
      });
      assert.equal(aliveToSpec.hearVoice, false);
      assert.equal(aliveToSpec.hearCarStereo, false);

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('spec_1');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'spec_1',
            players: [{ id: 'spec_1' }, { id: 'alive_near' }, { id: 'alive_far' }],
            roomSettings: { voiceMode: 'proximity', voiceProximityMeters: 60, allowOpenSpectatorVoice: false, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const sNearSt = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'near_st')]);
          const sFarSt = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'far_st')]);
          await mgr.handleRtcSignal({ fromId: 'alive_near', targetId: 'spec_1', signalType: 'track_map', trackMap: { stereoStreamId: sNearSt.id } });
          await mgr.handleRtcSignal({ fromId: 'alive_far', targetId: 'spec_1', signalType: 'track_map', trackMap: { stereoStreamId: sFarSt.id } });
          env.pcInstances[0]._simulateRemoteTrack(sNearSt.getAudioTracks()[0], sNearSt, '1');
          env.pcInstances[1]._simulateRemoteTrack(sFarSt.getAudioTracks()[0], sFarSt, '1');

          mgr.updateSpatialAudio({
            listenerPos: { x: 100, y: 0, z: 100 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'runner',
            localAlive: false,
            remotePlayersMap: new Map([
              ['alive_near', { id: 'alive_near', x: 102, y: 0, z: 100, playerRole: 'cop', alive: true }],
              ['alive_far', { id: 'alive_far', x: 200, y: 0, z: 100, playerRole: 'runner', alive: true }],
            ]),
            roomSettings: { voiceMode: 'proximity', voiceProximityMeters: 60, allowOpenSpectatorVoice: false, allowCarStereo: true },
          });

          assert.ok(findPeerAudioNodes(env, sNearSt).gains[0].gain.value > 0.5);
          assert.equal(findPeerAudioNodes(env, sFarSt).gains[0].gain.value, 0);
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T3-02',
    tier: 3,
    feature: 'F3+F4+F5',
    name: 'Per-player mute overrides party, proximity, and Car Stereo simultaneously while keeping other peers audible',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }, { id: 'p_c' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          const sBMic = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_mic')]);
          const sBSt = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'b_st')]);
          const sCMic = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'c_mic')]);
          const sCSt = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'c_st')]);

          await mgr.handleRtcSignal({ fromId: 'p_b', targetId: 'p_a', signalType: 'track_map', trackMap: { micStreamId: sBMic.id, stereoStreamId: sBSt.id } });
          await mgr.handleRtcSignal({ fromId: 'p_c', targetId: 'p_a', signalType: 'track_map', trackMap: { micStreamId: sCMic.id, stereoStreamId: sCSt.id } });
          env.pcInstances[0]._simulateRemoteTrack(sBMic.getAudioTracks()[0], sBMic, '0');
          env.pcInstances[0]._simulateRemoteTrack(sBSt.getAudioTracks()[0], sBSt, '1');
          env.pcInstances[1]._simulateRemoteTrack(sCMic.getAudioTracks()[0], sCMic, '0');
          env.pcInstances[1]._simulateRemoteTrack(sCSt.getAudioTracks()[0], sCSt, '1');

          mgr.setPeerMuted('p_b', true);
          for (const voiceMode of ['party', 'proximity']) {
            mgr.updateSpatialAudio({
              listenerPos: { x: 0, y: 0, z: 0 },
              camRightX: -1,
              camRightZ: 0,
              localRole: 'runner',
              localAlive: true,
              remotePlayersMap: new Map([
                ['p_b', { id: 'p_b', x: 2, y: 0, z: 0, playerRole: 'runner', alive: true }],
                ['p_c', { id: 'p_c', x: 2, y: 0, z: 0, playerRole: 'runner', alive: true }],
              ]),
              roomSettings: { voiceMode, voiceProximityMeters: 60, allowCarStereo: true },
            });
            assert.equal(findPeerAudioNodes(env, sBMic).gains[0].gain.value, 0, `Muted B voice must be 0 in ${voiceMode}`);
            assert.equal(findPeerAudioNodes(env, sBSt).gains[0].gain.value, 0, `Muted B stereo must be 0 in ${voiceMode}`);
            assert.ok(findPeerAudioNodes(env, sCMic).gains[0].gain.value > 0, `Peer C voice must be > 0 in ${voiceMode}`);
            assert.ok(findPeerAudioNodes(env, sCSt).gains[0].gain.value > 0, `Peer C stereo must be > 0 in ${voiceMode}`);
          }
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T3-03',
    tier: 3,
    feature: 'F1+F3',
    name: 'Guest leaving room restores pre-room voiceMode/proximity/allowCarStereo while keeping personal voice/stereo settings',
    async run() {
      const { config } = await loadModules();
      const mainJs = await readPublicText('public/js/main.js');
      const activeMainJs = mainJs.replace(/^\s*\/\/.*$/gm, '');
      const restoreHeader = '  _restoreLocalSettings() {';
      const idxA = activeMainJs.indexOf(restoreHeader);
      assertContract(idxA >= 0, 'main.js missing "  _restoreLocalSettings() {" method');
      const afterHeader = activeMainJs.slice(idxA + restoreHeader.length);
      const nextMethodMatch = afterHeader.match(/\n  (?!if\b|for\b|while\b|switch\b|catch\b|else\b)(?:async\s+)?[A-Za-z_$][A-Za-z0-9_$]*\s*\([^;\n]*\)\s*\{|\n\}/);
      const restoreBlock = nextMethodMatch
        ? activeMainJs.slice(idxA, idxA + restoreHeader.length + nextMethodMatch.index)
        : activeMainJs.slice(idxA);

      const requiredPersonalKeys = ['voiceMicMode', 'voiceVolume', 'carStereoEnabled', 'carStereoVolume', 'mutedPeerIds'];
      if (restoreBlock.includes('PERSONAL_SETTING_KEYS')) {
        assertContract(activeMainJs.includes('PERSONAL_SETTING_KEYS'), 'main.js must import PERSONAL_SETTING_KEYS');
        assertContract(Array.isArray(config.PERSONAL_SETTING_KEYS), 'config.js missing exported PERSONAL_SETTING_KEYS array');
        for (const pk of requiredPersonalKeys) {
          assertContract(
            config.PERSONAL_SETTING_KEYS.includes(pk),
            `config.PERSONAL_SETTING_KEYS missing '${pk}'`
          );
        }
      } else {
        for (const pk of requiredPersonalKeys) {
          assertContract(
            restoreBlock.includes(`'${pk}'`) || restoreBlock.includes(`"${pk}"`),
            `_restoreLocalSettings personalKeys missing '${pk}'`
          );
        }
      }

      const preRoom = config.sanitizeClientSettings({
        voiceMode: 'off',
        voiceProximityMeters: 60,
        allowCarStereo: true,
        voiceMicMode: 'ptt',
        voiceVolume: 0.65,
        carStereoEnabled: false,
        carStereoVolume: 0.4,
        mutedPeerIds: ['p_loud'],
      });
      const inRoom = config.applyHostSettingsToClient(preRoom, {
        voiceMode: 'teams',
        voiceProximityMeters: 175,
        allowOpenSpectatorVoice: true,
        allowCarStereo: false,
      }, { isHost: false });
      assert.equal(inRoom.voiceMode, 'teams');
      assert.equal(inRoom.voiceMicMode, 'ptt');
      assert.deepEqual(inRoom.mutedPeerIds, ['p_loud']);
    },
  },
  {
    id: 'VS-T3-04',
    tier: 3,
    feature: 'F3+F5+F6',
    name: 'Mic mute + PTT release + active Car Stereo loop + SFX SoundManager.playEvent all work cleanly together',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        await sm.init();
        sm.unlock();
        await sm.setCarStereoTrack(makeMockVideoFile({ name: 'combo.mov' }));
        const net = createFakeMultiplayerAdapter('p_a');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_a',
            players: [{ id: 'p_a' }, { id: 'p_b' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          mgr.setMicMode('ptt');
          mgr.setPttActive(false);
          mgr.setMicMuted(true);
          mgr.setCarRadioEnabled(true);
          mgr.syncCarStereoTrack();

          sm.playEvent('boost', 1.0);
          sm.playEvent('horn', 1.0);

          const micSender = env.pcInstances[0].getSenders().find((s) => s.track?.label === 'fake-mic');
          assert.equal(micSender.track.enabled, false);
          const txDest = env.contexts.flatMap((c) => c._mediaStreamDests)[0];
          assert.ok(traceUpstreamAudioNodes(txDest).gains.some((g) => g.gain.value > 0));
        } finally {
          mgr.destroy();
          await sm.clearCarStereoTrack?.();
        }
      });
    },
  },
  {
    id: 'VS-T3-05',
    tier: 3,
    feature: 'F4+F5',
    name: 'Teams mode with mixed Racers & Cops: Cop hears Cop voice only yet hears nearby Racer Car Stereo',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withMockWebRtcEnv({}, async (env) => {
        const sm = new audioMod.SoundManager(0.85);
        const net = createFakeMultiplayerAdapter('cop_local');
        const mgr = new VoiceAndStereoManager({ soundManager: sm, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'cop_local',
            players: [{ id: 'cop_local' }, { id: 'cop_ally' }, { id: 'racer_near' }],
            roomSettings: { voiceMode: 'teams', voiceProximityMeters: 50, allowCarStereo: true },
          });
          await mgr.joinVoice();

          const sAllyMic = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'ally_mic')]);
          const sRacerMic = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'racer_mic')]);
          const sRacerSt = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'racer_st')]);

          await mgr.handleRtcSignal({ fromId: 'cop_ally', targetId: 'cop_local', signalType: 'track_map', trackMap: { micStreamId: sAllyMic.id } });
          await mgr.handleRtcSignal({ fromId: 'racer_near', targetId: 'cop_local', signalType: 'track_map', trackMap: { micStreamId: sRacerMic.id, stereoStreamId: sRacerSt.id } });
          env.pcInstances[0]._simulateRemoteTrack(sAllyMic.getAudioTracks()[0], sAllyMic, '0');
          env.pcInstances[1]._simulateRemoteTrack(sRacerMic.getAudioTracks()[0], sRacerMic, '0');
          env.pcInstances[1]._simulateRemoteTrack(sRacerSt.getAudioTracks()[0], sRacerSt, '1');

          mgr.updateSpatialAudio({
            listenerPos: { x: 0, y: 0, z: 0 },
            camRightX: -1,
            camRightZ: 0,
            localRole: 'cop',
            localAlive: true,
            remotePlayersMap: new Map([
              ['cop_ally', { id: 'cop_ally', x: 100, y: 0, z: 0, playerRole: 'cop', alive: true }],
              ['racer_near', { id: 'racer_near', x: 3, y: 0, z: 0, playerRole: 'runner', alive: true }],
            ]),
            roomSettings: { voiceMode: 'teams', voiceProximityMeters: 50, allowCarStereo: true },
          });

          assert.ok(findPeerAudioNodes(env, sAllyMic).gains[0].gain.value > 0, 'Cop must hear distant Cop ally in teams mode');
          assert.equal(findPeerAudioNodes(env, sRacerMic).gains[0].gain.value, 0, 'Cop must NOT hear Racer voice in teams mode');
          assert.ok(findPeerAudioNodes(env, sRacerSt).gains[0].gain.value > 0, 'Cop MUST hear nearby Racer Car Stereo within proximity');
        } finally {
          mgr.destroy();
        }
      });
    },
  },
  {
    id: 'VS-T3-06',
    tier: 3,
    feature: 'F1+F4+F5',
    name: 'Host dynamically toggles voiceMode, allowOpenSpectatorVoice, and allowCarStereo mid-match over LAN WS',
    async run() {
      const voice = await loadVoiceModule();
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      await withLanServer(async ({ port, mods }) => {
        const host = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const guest = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const p3 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        try {
          let started = false;
          guest.on('match_start', () => { started = true; });
          await host.createRoom({ name: 'Host' }, { voiceMode: 'off', allowOpenSpectatorVoice: false, allowCarStereo: true });
          await waitUntil(() => host.roomCode, 3000, 15, 'host room');
          await guest.joinRoom(host.roomCode, { name: 'Guest' });
          await p3.joinRoom(host.roomCode, { name: 'P3' });
          await waitUntil(() => guest.roomState?.players?.length === 3, 3000, 15, '3 players');

          host.startMatch(999111);
          await waitUntil(() => started, 5000, 25, 'match_start');

          host.updateRoomSettings({ voiceMode: 'teams', allowOpenSpectatorVoice: false, allowCarStereo: true });
          await waitUntil(() => guest.roomState?.settings?.voiceMode === 'teams', 3000, 15, 'teams mode synced');

          let perm = resolvePerms({
            voiceMode: guest.roomState.settings.voiceMode,
            allowOpenSpectatorVoice: guest.roomState.settings.allowOpenSpectatorVoice,
            allowCarStereo: guest.roomState.settings.allowCarStereo,
            localPlayerRole: 'runner',
            localAlive: true,
            remotePlayerRole: 'runner',
            remoteAlive: false,
            peerMuted: false,
            localCarRadioEnabled: true,
          });
          assert.equal(perm.hearVoice, false);

          host.updateRoomSettings({ voiceMode: 'proximity', allowOpenSpectatorVoice: true, allowCarStereo: false });
          await waitUntil(() => guest.roomState?.settings?.voiceMode === 'proximity', 3000, 15, 'proximity synced');
          perm = resolvePerms({
            voiceMode: guest.roomState.settings.voiceMode,
            allowOpenSpectatorVoice: guest.roomState.settings.allowOpenSpectatorVoice,
            allowCarStereo: guest.roomState.settings.allowCarStereo,
            localPlayerRole: 'runner',
            localAlive: true,
            remotePlayerRole: 'runner',
            remoteAlive: false,
            peerMuted: false,
            localCarRadioEnabled: true,
          });
          assert.equal(perm.hearVoice, true);
          assert.equal(perm.hearCarStereo, false);
        } finally {
          host.disconnect();
          guest.disconnect();
          p3.disconnect();
        }
      });
    },
  },
];

// ======================== TIER 4: REAL-WORLD END-TO-END SCENARIOS (5 TESTS) ========================

export const TIER4_TESTS = [
  {
    id: 'VS-T4-01',
    tier: 4,
    feature: 'F1+F2+F4+F5',
    name: 'Full 4-player LAN WS match (2 Racers + 2 Cops, Racer 2 eliminated) with WebRTC mesh, team/spectator routing & Car Stereo fade',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');

      await withLanServer(async ({ port, mods }) => {
        const r1 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const r2 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const c1 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });
        const c2 = new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` });

        await withMockWebRtcEnv({}, async (env) => {
          const sm1 = new audioMod.SoundManager(0.85);
          const mgr1 = new VoiceAndStereoManager({ soundManager: sm1, multiplayer: r1 });
          const mgr2 = new VoiceAndStereoManager({ soundManager: new audioMod.SoundManager(0.85), multiplayer: r2 });
          try {
            let started = false;
            let r2Eliminated = false;
            r1.on('match_start', () => { started = true; });
            r1.on('player_eliminated', (m) => { if (m.playerId === r2.playerId) r2Eliminated = true; });
            attachVoiceHandlers(r1, {
              onRtcSignal: (m) => mgr1.handleRtcSignal(m),
              onVoiceState: (m) => mgr1.handleVoiceState(m),
            });
            attachVoiceHandlers(r2, {
              onRtcSignal: (m) => mgr2.handleRtcSignal(m),
              onVoiceState: (m) => mgr2.handleVoiceState(m),
            });

            await r1.createRoom({ name: 'Racer1', playerRole: 'runner' }, {
              voiceMode: 'teams',
              voiceProximityMeters: 60,
              allowOpenSpectatorVoice: false,
              allowCarStereo: true,
            });
            await waitUntil(() => r1.roomCode, 3000, 15, 'r1 room');
            await r2.joinRoom(r1.roomCode, { name: 'Racer2', playerRole: 'runner' });
            await c1.joinRoom(r1.roomCode, { name: 'Cop1', playerRole: 'cop' });
            await c2.joinRoom(r1.roomCode, { name: 'Cop2', playerRole: 'cop' });
            await waitUntil(() => r1.roomState?.players?.length === 4, 3000, 15, '4 players');

            r1.startMatch(202611);
            await waitUntil(() => started, 5000, 25, 'match_start');

            mgr1.syncRoomMembers({ localId: r1.playerId, players: r1.roomState.players, roomSettings: r1.roomState.settings });
            await mgr1.joinVoice();
            const mgr1Pcs = env.pcInstances.slice(0);

            mgr2.syncRoomMembers({ localId: r2.playerId, players: r2.roomState.players, roomSettings: r2.roomState.settings });
            await mgr2.joinVoice();

            await waitUntil(() => countPeerStates(r1.getVoicePeerStates()) >= 1, 3000, 15, 'r1 sees r2 voice_state');

            const pcToR2 = mgr1Pcs[0];
            const pcToC1 = mgr1Pcs[1] || mgr1Pcs[0];
            const r2Mic = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'r2_mic')]);
            const c1Mic = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'c1_mic')]);
            const c1Stereo = new env.FakeMediaStream([new env.FakeMediaStreamTrack('audio', 'c1_st')]);
            await mgr1.handleRtcSignal({ fromId: r2.playerId, targetId: r1.playerId, signalType: 'track_map', trackMap: { micStreamId: r2Mic.id } });
            await mgr1.handleRtcSignal({ fromId: c1.playerId, targetId: r1.playerId, signalType: 'track_map', trackMap: { micStreamId: c1Mic.id, stereoStreamId: c1Stereo.id } });
            pcToR2._simulateRemoteTrack(r2Mic.getAudioTracks()[0], r2Mic, '0');
            pcToC1._simulateRemoteTrack(c1Mic.getAudioTracks()[0], c1Mic, '0');
            pcToC1._simulateRemoteTrack(c1Stereo.getAudioTracks()[0], c1Stereo, '1');

            mgr1.updateSpatialAudio({
              listenerPos: { x: 0, y: 0, z: 0 },
              camRightX: -1,
              camRightZ: 0,
              localRole: 'runner',
              localAlive: true,
              remotePlayersMap: new Map([
                [r2.playerId, { id: r2.playerId, x: 20, y: 0, z: 0, playerRole: 'runner', alive: true }],
                [c1.playerId, { id: c1.playerId, x: 4, y: 0, z: 0, playerRole: 'cop', alive: true }],
              ]),
              roomSettings: r1.roomState.settings,
            });
            assert.ok(findPeerAudioNodes(env, r2Mic).gains[0].gain.value > 0);
            assert.equal(findPeerAudioNodes(env, c1Mic).gains[0].gain.value, 0);
            assert.ok(findPeerAudioNodes(env, c1Stereo).gains[0].gain.value > 0);

            r2.sendPlayerEliminated('busted', 'Cop1', 1.2, 150, 0);
            await waitUntil(() => r2Eliminated, 3000, 15, 'r2 eliminated');
            mgr1.updateSpatialAudio({
              listenerPos: { x: 0, y: 0, z: 0 },
              camRightX: -1,
              camRightZ: 0,
              localRole: 'runner',
              localAlive: true,
              remotePlayersMap: new Map([
                [r2.playerId, { id: r2.playerId, x: 20, y: 0, z: 0, playerRole: 'runner', alive: false }],
                [c1.playerId, { id: c1.playerId, x: 80, y: 0, z: 0, playerRole: 'cop', alive: true }],
              ]),
              roomSettings: r1.roomState.settings,
            });
            assert.equal(findPeerAudioNodes(env, r2Mic).gains[0].gain.value, 0, 'Alive player must not hear eliminated spectator');
            assert.equal(findPeerAudioNodes(env, c1Stereo).gains[0].gain.value, 0, 'Far cop Car Stereo at 80m must fade to 0');
          } finally {
            mgr1.destroy();
            mgr2.destroy();
            r1.disconnect();
            r2.disconnect();
            c1.disconnect();
            c2.disconnect();
          }
        });
      });
    },
  },
  {
    id: 'VS-T4-02',
    tier: 4,
    feature: 'F1+F2+F3+F4',
    name: 'Full 3-player Cloud MQTT match (Host + 2 Guests, Guest 2 eliminated) with proximity voice, ice_batch & leave_room cleanup',
    async run() {
      const voice = await loadVoiceModule();
      const resolvePerms = requireExport(voice, 'resolvePeerAudioPermissions', 'voice.js');

      await withMqttBroker(async ({ createCloudClient }) => {
        const host = createCloudClient();
        const g1 = createCloudClient();
        const g2 = createCloudClient();
        let started = false;
        let g2Eliminated = false;
        const g1Signals = [];
        host.on('match_start', () => { started = true; });
        g1.on('player_eliminated', (m) => { if (m.playerId === g2.playerId) g2Eliminated = true; });
        attachVoiceHandlers(g1, { onRtcSignal: (m) => g1Signals.push(m) });

        await host.createRoom({ name: 'CloudHost' }, {
          voiceMode: 'proximity',
          voiceProximityMeters: 75,
          allowOpenSpectatorVoice: false,
          allowCarStereo: true,
        });
        await g1.joinRoom(host.roomCode, { name: 'G1' });
        await g2.joinRoom(host.roomCode, { name: 'G2' });
        await waitUntil(() => host.roomState?.players?.length === 3, 4000, 20, 'cloud 3 players');

        host.startMatch(777555);
        await waitUntil(() => started, 5000, 25, 'cloud match_start');
        assert.equal(g1.roomState.settings.voiceMode, 'proximity');

        g2.sendVoiceState({ joined: true, micMuted: false, speaking: true, carStereoActive: false });
        g2.sendRtcSignal({
          targetId: g1.playerId,
          signalType: 'ice_batch',
          candidates: [
            { candidate: 'c1', sdpMid: '0', sdpMLineIndex: 0 },
            { candidate: 'c2', sdpMid: '0', sdpMLineIndex: 0 },
          ],
        });
        await waitUntil(() => g1Signals.some((s) => s.signalType === 'ice_batch'), 4000, 20, 'ice_batch received');

        g2.sendPlayerEliminated('busted', 'AI Cop', 1.0, 50, 0);
        await waitUntil(() => g2Eliminated, 4000, 20, 'g2 eliminated');

        g2.sendRtcSignal({ targetId: g1.playerId, signalType: 'track_map', trackMap: { micMid: '0' } });
        await waitUntil(() => g1Signals.some((s) => s.signalType === 'track_map'), 4000, 20, 'spectator track_map');

        const perm = resolvePerms({
          voiceMode: g1.roomState.settings.voiceMode,
          allowOpenSpectatorVoice: g1.roomState.settings.allowOpenSpectatorVoice,
          allowCarStereo: g1.roomState.settings.allowCarStereo,
          localPlayerRole: 'runner',
          localAlive: true,
          remotePlayerRole: 'runner',
          remoteAlive: false,
          peerMuted: false,
          localCarRadioEnabled: true,
        });
        assert.equal(perm.hearVoice, false);

        g1.leaveRoom();
        assert.equal(countPeerStates(g1.getVoicePeerStates()), 0);
      });
    },
  },
  {
    id: 'VS-T4-03',
    tier: 4,
    feature: 'F2+F5',
    name: '16-player LAN WS lobby & deterministic WebRTC mesh convergence (zero glare, localId < remoteId offers)',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');
      const shouldOffer = requireExport(voice, 'shouldInitiateWebRtcOffer', 'voice.js');

      await withLanServer(async ({ port, mods }) => {
        const clients = Array.from({ length: 16 }, () => new mods.multiplayer.MultiplayerClient({ wsUrl: `ws://127.0.0.1:${port}/ws` }));
        await withMockWebRtcEnv({}, async (env) => {
          const managers = [];
          try {
            await clients[0].createRoom({ name: 'Host0' }, { voiceMode: 'party', allowCarStereo: true });
            await waitUntil(() => clients[0].roomCode, 3000, 15, 'host room');
            await Promise.all(clients.slice(1).map((c, i) => c.joinRoom(clients[0].roomCode, { name: `P${i + 1}` })));
            await waitUntil(() => clients[0].roomState?.players?.length === 16, 5000, 25, '16 players');

            for (const c of clients) {
              const mgr = new VoiceAndStereoManager({ soundManager: new audioMod.SoundManager(0.85), multiplayer: c });
              managers.push(mgr);
              attachVoiceHandlers(c, {
                onRtcSignal: (m) => mgr.handleRtcSignal(m),
                onVoiceState: (m) => mgr.handleVoiceState(m),
              });
            }

            const players = clients[0].roomState.players;
            const rs = clients[0].roomState.settings;
            for (let i = 0; i < 16; i++) {
              managers[i].syncRoomMembers({ localId: clients[i].playerId, players, roomSettings: rs });
            }
            await Promise.all(managers.map((m) => m.joinVoice()));

            await waitUntil(
              () =>
                managers.every((m) => {
                  if (m.getUiSnapshot().activePeerCount !== 15) return false;
                  if (!(m.peers instanceof Map) || m.peers.size !== 15) return false;
                  for (const peer of m.peers.values()) {
                    if (!peer?.pc || peer.pc.signalingState !== 'stable' || !peer.pc.remoteDescription) {
                      return false;
                    }
                  }
                  return true;
                }),
              10000,
              30,
              'all 16 managers (240 RTCPeerConnections) stable with remoteDescription'
            );

            assert.equal(env.pcInstances.length, 240, '16-player mesh must create 240 RTCPeerConnections');
            for (const pc of env.pcInstances) {
              assert.equal(pc.signalingState, 'stable');
              assert.ok(pc.remoteDescription !== null, 'Every RTCPeerConnection must complete signaling with remoteDescription');
            }

            for (let i = 0; i < 16; i++) {
              const idI = clients[i].playerId;
              for (let j = 0; j < 16; j++) {
                if (i === j) continue;
                const idJ = clients[j].playerId;
                const peer = managers[i].peers.get(idJ);
                assert.ok(peer?.pc, `Missing RTCPeerConnection from ${idI} to ${idJ}`);
                const isOfferer = shouldOffer(idI, idJ);
                assert.notEqual(isOfferer, shouldOffer(idJ, idI), 'Exactly one peer must initiate offer');
                if (isOfferer) {
                  assert.equal(peer.pc.localDescription?.type, 'offer', `Offerer ${idI}->${idJ} localDescription must be offer`);
                  assert.equal(peer.pc.remoteDescription?.type, 'answer', `Offerer ${idI}->${idJ} remoteDescription must be answer`);
                } else {
                  assert.equal(peer.pc.localDescription?.type, 'answer', `Answerer ${idI}->${idJ} localDescription must be answer`);
                  assert.equal(peer.pc.remoteDescription?.type, 'offer', `Answerer ${idI}->${idJ} remoteDescription must be offer`);
                }
              }
            }
          } finally {
            for (const m of managers) m.destroy();
            for (const c of clients) c.disconnect();
          }
        });
      });
    },
  },
  {
    id: 'VS-T4-04',
    tier: 4,
    feature: 'F3+F5+F6',
    name: 'End-to-end iPhone .mov extraction: Sound Studio 5s WAV export + Car Stereo IDB v2 reload + WebRTC TX while mic muted',
    async run() {
      const voice = await loadVoiceModule();
      const VoiceAndStereoManager = requireExport(voice, 'VoiceAndStereoManager', 'voice.js');
      const backing = createFakeIndexedDbBacking();

      await withMockWebRtcEnv({ idbBacking: backing, videoDuration: 7.5, pcmAmplitude: 0.45 }, async (env) => {
        const sm1 = new audioMod.SoundManager(0.85);
        await sm1.init();
        const movHorn = makeMockVideoFile({ name: 'IMG_1024.MOV', type: 'video/quicktime', size: 2 * 1024 * 1024 });
        const savedHorn = await sm1.uploadAudioFile('horn', movHorn);
        assert.ok(savedHorn.duration <= 5.01);
        const exported = await sm1.exportSlotForNetwork('horn');
        assert.ok(exported?.dataUrl.startsWith('data:audio/wav;base64,'));

        const movMusic = makeMockVideoFile({ name: 'roadtrip_song.mov', type: 'video/quicktime', size: 8 * 1024 * 1024 });
        await sm1.setCarStereoTrack(movMusic);

        const sm2 = new audioMod.SoundManager(0.85);
        await sm2.init();
        assert.equal(sm2.hasCustomSound('horn'), true);
        assert.equal(sm2.getCarStereoInfo().hasTrack, true);

        const net = createFakeMultiplayerAdapter('p_iphone');
        const mgr = new VoiceAndStereoManager({ soundManager: sm2, multiplayer: net });
        try {
          mgr.syncRoomMembers({
            localId: 'p_iphone',
            players: [{ id: 'p_iphone' }, { id: 'p_z_friend' }],
            roomSettings: { voiceMode: 'party', voiceProximityMeters: 60, allowCarStereo: true },
          });
          await mgr.joinVoice();
          mgr.setMicMuted(true);
          mgr.setCarRadioEnabled(true);
          mgr.syncCarStereoTrack();

          const pc = env.pcInstances[0];
          const micSender = pc.getSenders().find((s) => s.track?.label === 'fake-mic');
          assert.equal(micSender.track.enabled, false);
          assert.ok(pc.getSenders().length >= 2, 'Car Stereo track must be attached on WebRTC PC');
          const txDest = sm2.carStereoTxDest || env.contexts.at(-1)._mediaStreamDests[0];
          const txUpstream = traceUpstreamAudioNodes(txDest);
          assert.ok(txUpstream.gains.some((g) => g.gain.value > 0));
          const carStereoSrc = Array.from(txUpstream.visited).find((n) => n._kind === 'mediaElementSource');
          assert.ok(carStereoSrc, 'Car Stereo TX graph must originate from MediaElementAudioSourceNode');
          assert.equal(carStereoSrc.mediaElement?.paused, false, 'Car Stereo media element must be actively playing');
        } finally {
          mgr.destroy();
          await sm2.clearCarStereoTrack?.();
        }
      });
    },
  },
  {
    id: 'VS-T4-05',
    tier: 4,
    feature: 'F1+F3+F6',
    name: 'UI, DOM, CSS & Service Worker v7 static contract verification (index.html, main.js, styles.css, sw.js)',
    async run() {
      const html = await readPublicText('public/index.html');
      const css = await readPublicText('public/styles.css');
      const mainJs = await readPublicText('public/js/main.js');
      const swJs = await readPublicText('public/sw.js');

      const { ids, duplicates } = extractHtmlIds(html);
      assert.deepEqual(duplicates, [], `Duplicate DOM IDs in public/index.html: ${duplicates.join(', ')}`);
      const htmlIdSet = new Set(ids);
      const activeMainForIds = mainJs.replace(/^\s*\/\/.*$/gm, '');
      const referencedIds = new Set([...activeMainForIds.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]));
      const dynamicIds = new Set(['chk-nuke-kill-double']);
      for (const m of activeMainForIds.matchAll(/\bid\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g)) {
        dynamicIds.add(m[1]);
      }
      for (const m of activeMainForIds.matchAll(/\.id\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g)) {
        dynamicIds.add(m[1]);
      }
      for (const m of activeMainForIds.matchAll(/setAttribute\(\s*['"]id['"]\s*,\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g)) {
        dynamicIds.add(m[1]);
      }
      const dynamicIdPatterns = [];
      for (const m of activeMainForIds.matchAll(/\bid\s*=\s*["'`]([^"'`]*\$\{[^}]+\}[^"'`]*)["'`]/g)) {
        const reStr = '^' + m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\$\\\{[^}]+\\\}/g, '[A-Za-z0-9_-]+') + '$';
        dynamicIdPatterns.push(new RegExp(reStr));
      }
      for (const m of activeMainForIds.matchAll(/\.id\s*=\s*`([^`]*\$\{[^}]+\}[^`]*)`/g)) {
        const reStr = '^' + m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\$\\\{[^}]+\\\}/g, '[A-Za-z0-9_-]+') + '$';
        dynamicIdPatterns.push(new RegExp(reStr));
      }
      const missingStatic = [...referencedIds].filter(
        (id) => !htmlIdSet.has(id) && !dynamicIds.has(id) && !dynamicIdPatterns.some((re) => re.test(id))
      );
      assert.deepEqual(missingStatic, [], `main.js references missing HTML IDs: ${missingStatic.join(', ')}`);

      const hostPanel = extractElementBlock(html, 'host-manager-panel') || '';
      const worldModal = extractElementBlock(html, 'world-modal') || '';
      assertContract(/voice/i.test(hostPanel) && /stereo/i.test(hostPanel), '#host-manager-panel missing voice & car stereo controls');
      assertContract(/voice/i.test(worldModal) && /stereo/i.test(worldModal), '#world-modal missing voice & car stereo controls');

      const settingsModal = extractElementBlock(html, 'settings-modal') || '';
      assertContract(/data-stab-pane\s*=\s*["']audio["']/i.test(settingsModal), '#settings-modal missing Audio & Voice pane');
      assertContract(/voice/i.test(settingsModal) && /stereo/i.test(settingsModal) && /ptt/i.test(settingsModal), '#settings-modal Audio tab missing voice/stereo/PTT controls');

      const touchControls = extractElementBlock(html, 'touch-controls') || '';
      const spectatorBar = extractElementBlock(html, 'spectator-bar') || '';
      assertContract(touchControls.includes('data-hud-widget="voiceMute"'), '#touch-controls missing voiceMute HUD widget');
      assertContract(touchControls.includes('data-hud-widget="carRadio"'), '#touch-controls missing carRadio HUD widget');
      assertContract(/voice|mic|mute|radio/i.test(spectatorBar), '#spectator-bar missing quick voice/radio controls');

      const audioAccept = typeof audioMod.MEDIA_FILE_ACCEPT === 'string' ? audioMod.MEDIA_FILE_ACCEPT : '';
      const usesMediaFileAccept =
        mainJs.includes('MEDIA_FILE_ACCEPT') &&
        /\.mov/i.test(audioAccept) &&
        /\.mp4/i.test(audioAccept);
      const hasLiteralMovMp4InMain = /\.mov/i.test(mainJs) && /\.mp4/i.test(mainJs);
      const hasLiteralMovMp4InHtml = /\.mov/i.test(html) && /\.mp4/i.test(html);
      assertContract(
        usesMediaFileAccept || hasLiteralMovMp4InMain || hasLiteralMovMp4InHtml,
        'Sound Studio & Car Stereo upload inputs must accept .mov and .mp4 (via MEDIA_FILE_ACCEPT or literal accept string)'
      );

      const activeMainJs = mainJs.replace(/^\s*\/\/.*$/gm, '');
      for (const tok of [
        '  _syncGarageTuningUi() {',
        '  _renderAbilityTuning() {',
        '  _updateAbilityTuningUi(',
        '  _renderCopVehicleGrid() {',
        '  _renderVehicleGrid() {',
        '  _ensureItemWeights() {',
        '  _updateAbilityOddsLabels(',
        '  _bindSoundStudio() {',
        '  _refreshAllUiFromSettings() {',
        '  _openLobbyModal() {',
      ]) {
        assert.ok(activeMainJs.includes(tok), `T2-F1-05 boundary token missing in main.js: ${tok}`);
      }

      const editorPanelRules = extractCssRuleBodies(css, '.modal-panel.editor-panel');
      assert.ok(editorPanelRules.some((r) => /max-height:\s*92dvh/.test(r.body)));
      assert.ok(/\.hud-editor-toolbar\s*\{[^}]*z-index:\s*46/s.test(css));
      const mediaBlocks = extractMediaBlocks(css);
      assert.ok(mediaBlocks.length > 0);

      const swVerMatch = swJs.match(/CACHE_NAME\s*=\s*['"]smashy-kart-shell-v(\d+)['"]/);
      assertContract(swVerMatch && Number(swVerMatch[1]) >= 7, 'public/sw.js CACHE_NAME must be smashy-kart-shell-v7 or newer');
      assertContract(swJs.includes('./js/voice.js'), 'public/sw.js PRECACHE_ASSETS must include ./js/voice.js');
      const arrayMatch = swJs.match(/PRECACHE_ASSETS\s*=\s*\[([\s\S]*?)\]/);
      assert.ok(arrayMatch);
      const entries = [...arrayMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
      assert.equal(new Set(entries).size, entries.length, 'sw.js PRECACHE_ASSETS must have no duplicates');
      const jsFiles = fs.readdirSync(path.join(WORKSPACE_ROOT, 'public/js')).filter((f) => f.endsWith('.js'));
      const missingJs = jsFiles.filter((f) => !entries.some((e) => e === `./js/${f}` || e.endsWith(`/${f}`)));
      assert.deepEqual(missingJs, [], `sw.js PRECACHE_ASSETS missing JS modules: ${missingJs.join(', ')}`);
    },
  },
];

// ======================== CLI & TEST RUNNER ========================

const ALL_TIERS = new Map([
  [1, { label: 'Tier 1: Isolated Feature Coverage', tests: TIER1_TESTS }],
  [2, { label: 'Tier 2: Boundary, Edge & Negative Cases', tests: TIER2_TESTS }],
  [3, { label: 'Tier 3: Cross-Feature Combinations', tests: TIER3_TESTS }],
  [4, { label: 'Tier 4: Real-World End-to-End Scenarios', tests: TIER4_TESTS }],
]);

function parseArgs(argv) {
  let tier = null;
  let filter = null;
  let harnessCheck = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--harness-check') {
      harnessCheck = true;
    } else if (arg.startsWith('--tier=')) {
      tier = Number(arg.slice('--tier='.length));
    } else if (arg === '--tier' && i + 1 < argv.length) {
      tier = Number(argv[++i]);
    } else if (arg.startsWith('--filter=')) {
      filter = arg.slice('--filter='.length).trim().toLowerCase();
    } else if (arg === '--filter' && i + 1 < argv.length) {
      filter = String(argv[++i]).trim().toLowerCase();
    }
  }
  return { tier, filter, harnessCheck };
}

async function runWithTimeout(fn, timeoutMs = 15000) {
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Test timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function formatError(err) {
  if (!err) return 'Unknown error';
  const msg = err.message || String(err);
  return msg.split('\n')[0];
}

async function main() {
  const { tier, filter, harnessCheck } = parseArgs(process.argv.slice(2));

  if (tier !== null && !ALL_TIERS.has(tier)) {
    console.error(`Invalid --tier value: ${tier}. Expected 1, 2, 3, or 4.`);
    process.exitCode = 1;
    return;
  }

  await loadModules();

  if (harnessCheck) {
    const seenIds = new Set();
    let total = 0;
    for (const [tNum, entry] of ALL_TIERS.entries()) {
      for (const tc of entry.tests) {
        if (seenIds.has(tc.id)) {
          console.error(`Duplicate test ID detected: ${tc.id}`);
          process.exitCode = 1;
          return;
        }
        seenIds.add(tc.id);
        total++;
      }
      console.log(`[HARNESS] Tier ${tNum}: ${entry.tests.length} tests registered`);
    }
    const expectedTotal = Array.from(ALL_TIERS.values()).reduce((sum, entry) => sum + entry.tests.length, 0);
    console.log(`[HARNESS] Total registered tests: ${total}`);
    process.exitCode = total === expectedTotal && total >= 71 ? 0 : 1;
    return;
  }

  const tiersToRun = tier !== null ? [tier] : [1, 2, 3, 4];
  const suiteStart = Date.now();
  const tierSummaries = [];
  let grandTotal = 0;
  let grandPass = 0;
  let grandFail = 0;
  let grandContractMissing = 0;

  for (const tNum of tiersToRun) {
    const { label, tests } = ALL_TIERS.get(tNum);
    const selected = filter
      ? tests.filter(
          (t) =>
            t.id.toLowerCase().includes(filter) ||
            t.name.toLowerCase().includes(filter) ||
            t.feature.toLowerCase().includes(filter)
        )
      : tests;

    console.log(`\n=== ${label} (${selected.length} tests) ===`);
    let passed = 0;
    let failed = 0;
    let contractMissing = 0;
    const tStart = Date.now();

    for (const tc of selected) {
      const start = Date.now();
      try {
        await runWithTimeout(() => tc.run(), 15000);
        const ms = Date.now() - start;
        passed++;
        console.log(`  PASS  [${tc.id}] ${tc.name} (${ms}ms)`);
      } catch (err) {
        const ms = Date.now() - start;
        failed++;
        const isContract = err instanceof ContractMissingError || String(err?.message || '').startsWith('[Contract Missing]');
        if (isContract) contractMissing++;
        const reason = formatError(err);
        console.log(`  FAIL  [${tc.id}] ${tc.name} (${ms}ms) -> ${reason}`);
      }
    }

    const tierMs = Date.now() - tStart;
    grandTotal += selected.length;
    grandPass += passed;
    grandFail += failed;
    grandContractMissing += contractMissing;
    tierSummaries.push({ tier: tNum, total: selected.length, passed, failed, contractMissing, ms: tierMs });
    console.log(`--- Tier ${tNum} Summary: ${passed}/${selected.length} PASS, ${failed} FAIL (${contractMissing} contract-missing) in ${tierMs}ms ---`);
  }

  const totalMs = Date.now() - suiteStart;
  console.log('\n==================== E2E RUN SUMMARY ====================');
  for (const s of tierSummaries) {
    console.log(`Tier ${s.tier}: ${s.passed}/${s.total} PASS | ${s.failed} FAIL (${s.contractMissing} contract-missing) | ${s.ms}ms`);
  }
  console.log(`OVERALL: ${grandPass}/${grandTotal} PASS | ${grandFail} FAIL (${grandContractMissing} contract-missing) | ${totalMs}ms`);
  console.log(`RESULT: ${grandFail === 0 ? 'PASS' : 'FAIL'}`);
  process.exitCode = grandFail === 0 ? 0 : 1;
}

const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  main().catch((err) => {
    console.error('Fatal runner error:', err);
    process.exitCode = 1;
  });
}
