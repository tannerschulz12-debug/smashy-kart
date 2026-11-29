// Zero-Asset Web Audio Arcade Synthesizer + IndexedDB Custom Voice/Sound Studio
export const SOUND_SLOTS = ['boost', 'crash', 'item', 'horn', 'busted', 'nuke'];
export const MEDIA_FILE_ACCEPT = 'audio/*,video/*,.mov,.mp4,.m4v,.m4a,.mp3,.wav,.ogg,.webm';

const DB_NAME = 'smashy_kart_sounds_v1';
const DB_VERSION = 2;
const STORE_NAME = 'sounds';
const CAR_STEREO_STORE_NAME = 'car_stereo';
const CAR_STEREO_ACTIVE_ID = 'active';
const MAX_CUSTOM_SECONDS = 5.0;
const DIRECT_DECODE_MAX_BYTES = 30 * 1024 * 1024;
const SAFE_AUDIO_DATA_URL_RE = /^data:audio\/(?:wav|mpeg|mp3|ogg|webm|mp4);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOBBY_AUDIO_DATA_URL_CHARS = 190000;
const MAX_NETWORK_AUDIO_BYTES = 138 * 1024;

export function isVideoMediaFile(file) {
  if (!file || typeof file !== 'object') return false;
  const mime = typeof file.type === 'string' ? file.type.split(';')[0].trim().toLowerCase() : '';
  const name = typeof file.name === 'string' ? file.name.trim().toLowerCase() : '';
  if (/\.(mov|m4v)$/i.test(name)) return true;
  if (mime.startsWith('video/')) return true;
  if (mime.startsWith('audio/')) return false;
  if (!name) return false;
  return /\.(mp4|webm|mkv|avi|3gp|3g2|mpeg|mpg|ogv)$/i.test(name);
}

export function validateAudioPcmPeak(samples, threshold = 1e-4) {
  if (!samples || typeof samples === 'string' || typeof samples.length !== 'number' || samples.length <= 0) {
    return false;
  }
  const parsedThreshold = Number(threshold);
  const minPeak = Number.isFinite(parsedThreshold) && parsedThreshold > 0 ? parsedThreshold : 1e-4;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) continue;
    if (Math.abs(v) >= minPeak) return true;
  }
  return false;
}

function arrayBufferToBase64(ab) {
  const bytes = new Uint8Array(ab);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function dataUrlToArrayBuffer(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const b64 = dataUrl.slice(commaIdx + 1);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function tryDecodeMonoPcm16WavBuffer(ab) {
  if (!ab || ab.byteLength <= 44) return null;
  const view = new DataView(ab);
  // RIFF....WAVE, PCM=1, mono=1, 16-bit
  if (
    view.getUint32(0, false) !== 0x52494646 ||
    view.getUint32(8, false) !== 0x57415645 ||
    view.getUint16(20, true) !== 1 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint16(34, true) !== 16
  ) {
    return null;
  }
  const srcRate = view.getUint32(24, true);
  if (!srcRate || srcRate < 4000 || srcRate > 192000) return null;
  const dataBytes = Math.min(view.getUint32(40, true), ab.byteLength - 44);
  const numSamples = Math.floor(dataBytes / 2);
  if (numSamples <= 0) return null;
  const floatSamples = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    const s = view.getInt16(44 + i * 2, true);
    floatSamples[i] = s < 0 ? s / 0x8000 : s / 0x7fff;
  }
  return {
    sampleRate: srcRate,
    numberOfChannels: 1,
    length: numSamples,
    duration: numSamples / srcRate,
    getChannelData: () => floatSamples,
  };
}

const STAR_MELODY_HZ = [
  523.25, 659.25, 783.99, 880.0, 1046.5, 880.0, 783.99, 659.25,
  587.33, 739.99, 880.0, 987.77, 1174.66, 987.77, 880.0, 739.99,
];

function encodeMonoWavBlob(samples, sampleRate) {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function downsampleAndNormalize(audioBuffer, targetRate = 22050, maxDuration = MAX_CUSTOM_SECONDS) {
  const srcRate = audioBuffer.sampleRate || 44100;
  const channels = audioBuffer.numberOfChannels || 1;
  const maxSrcSamples = Math.min(audioBuffer.length, Math.floor(srcRate * maxDuration));
  const mono = new Float32Array(maxSrcSamples);

  for (let ch = 0; ch < channels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < maxSrcSamples; i++) {
      const sample = data[i];
      mono[i] += (Number.isFinite(sample) ? sample : 0) / channels;
    }
  }

  // Trim quiet leading/trailing dead air lightly while keeping at least 0.18s
  let start = 0;
  let end = maxSrcSamples - 1;
  const threshold = 0.012;
  while (start < maxSrcSamples - 1 && Math.abs(mono[start]) < threshold) start++;
  while (end > start && Math.abs(mono[end]) < threshold) end--;
  start = Math.max(0, start - Math.floor(srcRate * 0.03));
  end = Math.min(maxSrcSamples - 1, end + Math.floor(srcRate * 0.05));
  if (end - start < Math.floor(srcRate * 0.15)) {
    start = 0;
    end = maxSrcSamples - 1;
  }

  const trimmedLen = Math.max(1, end - start + 1);
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.floor(trimmedLen / ratio));
  const out = new Float32Array(outLen);

  let peak = 0.001;
  for (let i = 0; i < outLen; i++) {
    const srcIdx = start + Math.min(trimmedLen - 1, Math.floor(i * ratio));
    const v = mono[srcIdx];
    out[i] = v;
    const abs = Math.abs(v);
    if (abs > peak) peak = abs;
  }

  // Normalize so quiet voice clips cut cleanly through gameplay
  const gain = Math.min(4.0, 0.92 / peak);
  const fadeSamples = Math.min(Math.floor(targetRate * 0.015), Math.floor(outLen * 0.1));
  for (let i = 0; i < outLen; i++) {
    let env = 1.0;
    if (i < fadeSamples) env = i / Math.max(1, fadeSamples);
    else if (i > outLen - fadeSamples) env = (outLen - i) / Math.max(1, fadeSamples);
    out[i] = Math.max(-0.98, Math.min(0.98, out[i] * gain * env));
  }

  return { samples: out, sampleRate: targetRate, duration: outLen / targetRate };
}

export class SoundManager {
  constructor(initialVolume = 0.85) {
    const initVol = Number(initialVolume);
    this.volume = Number.isFinite(initVol) ? Math.max(0, Math.min(1, initVol)) : 0.85;
    this.engineVolume = 0.85;
    this.actionVolume = 1.0;
    this.ctx = null;
    this.masterGain = null;
    this.engineBus = null;
    this.actionBus = null;
    this.noiseBuffer = null;
    this.loops = null;

    const noIdb = typeof indexedDB === 'undefined';
    this.customRecords = new Map(); // slot -> { slot, blob, buffer, duration, label, updatedAt }
    this._touchedCustomSlots = new Set();
    this._customSlotSeq = new Map();
    this._customSlotAction = new Map();
    this._customSlotDbWrites = new Map();
    this._soundsHydrated = noIdb;
    this._customSlotBaseline = new Map(); // slot -> { known: true, record: rec | null }
    this._customSlotWriteStarted = new Set();
    this._customSlotNeedsReconcile = new Map(); // slot -> slotSeq
    this.lobbyRecords = new Map();  // slot -> { slot, dataUrl, buffer, label }
    this.lobbyOverrideEnabled = false;
    this.lobbyHostName = '';
    this._dbPromise = null;
    this._rouletteStep = 0;
    this._starStep = 0;
    this._starAccum = 0;
    this._lastCustomCrashAt = 0;
    this._lastSmashAt = 0;

    // Mic recording state
    this._mediaStream = null;
    this._mediaRecorder = null;
    this._recordedChunks = [];
    this._recordingPromise = null;
    this._autoStopTimer = null;

    // Car Stereo & Video Extraction state
    this.carStereoRecord = null;
    this._carStereoTouched = false;
    this._carStereoLoadSeq = 0;
    this._carStereoActiveProbes = 0;
    this._carStereoPlaySeq = 0;
    this._carStereoDbWrites = new Set();
    this._carStereoHydrated = noIdb;
    this._carStereoBaseline = { known: false, record: null };
    this._carStereoWriteStarted = false;
    this._carStereoNeedsReconcileSeq = 0;
    this._carStereoEl = null;
    this._carStereoErrorHandler = null;
    this._carStereoObjectUrl = null;
    this._carStereoSourceNode = null;
    this._carStereoWiredCtx = null;
    this.carStereoLocalGain = null;
    this.carStereoTxGain = null;
    this.carStereoTxDest = null;
    this._carStereoExternalDests = new Set();
    this._carStereoActive = false;
    this._carStereoLocalVolume = 0.7;
    this._carStereoTransmitGain = 1.0;
    this._carStereoPlaying = false;
    this._carStereoError = null;
    this._carStereoAutoplayBlocked = false;

    this._workletLoaded = false;
    this._workletLoadedCtx = null;
    this._workletFailedCtx = null;
    this._workletPromise = null;
    this._workletPromiseCtx = null;

    // Kick off non-blocking IndexedDB load if running in browser
    if (typeof indexedDB !== 'undefined') {
      this._loadAllFromDb().catch(() => {});
    }
  }

  async init() {
    if (typeof indexedDB !== 'undefined') {
      await this._loadAllFromDb().catch(() => {});
    }
    return this.getSavedSlotsSummary();
  }

  _openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'slot' });
          }
          if (!db.objectStoreNames.contains(CAR_STEREO_STORE_NAME)) {
            db.createObjectStore(CAR_STEREO_STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          if (db) {
            db.onversionchange = () => {
              try {
                db.close();
              } catch {
                // ignore
              }
              this._dbPromise = null;
            };
            db.onclose = () => {
              this._dbPromise = null;
            };
          }
          resolve(db);
        };
        req.onerror = () => {
          this._dbPromise = null;
          reject(req.error || new Error('Failed to open sound database'));
        };
        req.onblocked = () => {
          this._dbPromise = null;
          reject(new Error('Sound database upgrade was blocked by another tab. Close other game tabs and try again.'));
        };
      } catch (err) {
        this._dbPromise = null;
        reject(err);
      }
    });
    return this._dbPromise;
  }

  _translateDbError(err, fallbackMsg = 'Could not save audio to browser storage.') {
    if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
      return new Error('Browser storage is full — try a shorter or smaller audio/video file, or clear old custom sounds.');
    }
    if (err instanceof Error) return err;
    return new Error(String(err || fallbackMsg));
  }

  async _writeDbRecord(storeName, value, baselineOpts = null) {
    const db = await this._openDb();
    if (!db) return false;
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        reject(this._translateDbError(err));
      };
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve(true);
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('Storage transaction aborted'));
        const store = tx.objectStore(storeName);
        if (
          baselineOpts &&
          typeof baselineOpts.onBaseline === 'function' &&
          typeof store.get === 'function'
        ) {
          try {
            const preReq = store.get(baselineOpts.key);
            if (preReq) {
              preReq.onsuccess = () => {
                try {
                  baselineOpts.onBaseline(preReq.result ?? null);
                } catch {
                  // ignore baseline callback error
                }
              };
            }
          } catch {
            // ignore if mock store.get throws
          }
        }
        const req = store.put(value);
        req.onerror = () => fail(req.error);
      } catch (err) {
        fail(err);
      }
    });
  }

  async _deleteDbRecord(storeName, key) {
    const db = await this._openDb();
    if (!db) return false;
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        reject(this._translateDbError(err, 'Could not delete audio from browser storage.'));
      };
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          resolve(true);
        };
        tx.onerror = () => fail(tx.error);
        tx.onabort = () => fail(tx.error || new Error('Storage transaction aborted'));
        const req = tx.objectStore(storeName).delete(key);
        req.onerror = () => fail(req.error);
      } catch (err) {
        fail(err);
      }
    });
  }

  async _loadAllFromDb() {
    let db = null;
    try {
      db = await this._openDb();
    } catch (err) {
      this._soundsHydrated = true;
      this._carStereoHydrated = true;
      throw err;
    }
    if (!db) {
      this._soundsHydrated = true;
      this._carStereoHydrated = true;
      return;
    }

    const hasSoundsStore = !db.objectStoreNames || db.objectStoreNames.contains(STORE_NAME);
    const hasStereoStore = Boolean(db.objectStoreNames && db.objectStoreNames.contains(CAR_STEREO_STORE_NAME));

    let soundsPromise = Promise.resolve([]);
    if (hasSoundsStore) {
      soundsPromise = new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => reject(req.error);
        } catch (err) {
          reject(err);
        }
      });
    } else {
      this._soundsHydrated = true;
    }

    let stereoPromise = Promise.resolve(null);
    if (hasStereoStore) {
      stereoPromise = new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(CAR_STEREO_STORE_NAME, 'readonly');
          const req = tx.objectStore(CAR_STEREO_STORE_NAME).get(CAR_STEREO_ACTIVE_ID);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        } catch (err) {
          reject(err);
        }
      }).catch(() => null);
    } else {
      this._carStereoHydrated = true;
    }

    const soundsTask = hasSoundsStore
      ? soundsPromise.then(
          async (records) => {
            this._soundsHydrated = true;
            const bySlot = new Map();
            for (const rec of records || []) {
              if (!rec || !SOUND_SLOTS.includes(rec.slot) || !rec.blob) continue;
              bySlot.set(rec.slot, rec);
            }
            for (const slot of SOUND_SLOTS) {
              const rec = bySlot.get(slot) || null;
              if (
                !this._touchedCustomSlots.has(slot) &&
                !this._customSlotWriteStarted.has(slot) &&
                !this._customSlotBaseline.has(slot)
              ) {
                this._customSlotBaseline.set(slot, {
                  known: true,
                  record: rec
                    ? {
                        slot: rec.slot,
                        blob: rec.blob,
                        buffer: null,
                        duration: rec.duration || 1.0,
                        label: rec.label || 'Custom Sound',
                        updatedAt: rec.updatedAt || Date.now(),
                      }
                    : null,
                });
              }

              if (!this._touchedCustomSlots.has(slot) && !this.customRecords.has(slot)) {
                if (this._customSlotWriteStarted.has(slot)) {
                  const bl = this._customSlotBaseline.get(slot);
                  if (bl?.known === true && bl.record && bl.record.blob) {
                    this.customRecords.set(slot, {
                      slot: bl.record.slot,
                      blob: bl.record.blob,
                      buffer: null,
                      duration: bl.record.duration || 1.0,
                      label: bl.record.label || 'Custom Sound',
                      updatedAt: bl.record.updatedAt || Date.now(),
                    });
                  }
                } else if (rec && rec.blob) {
                  this.customRecords.set(slot, {
                    slot: rec.slot,
                    blob: rec.blob,
                    buffer: null,
                    duration: rec.duration || 1.0,
                    label: rec.label || 'Custom Sound',
                    updatedAt: rec.updatedAt || Date.now(),
                  });
                }
              }

              const needsSeq = this._customSlotNeedsReconcile.get(slot);
              if (
                needsSeq &&
                needsSeq === this._customSlotSeq.get(slot) &&
                !this._touchedCustomSlots.has(slot) &&
                this._customSlotBaseline.get(slot)?.known === true
              ) {
                await this._reconcileCustomSlot(slot, needsSeq).catch(() => {});
              }
            }
          },
          (err) => {
            this._soundsHydrated = true;
            throw err;
          }
        )
      : Promise.resolve();

    const stereoTask = hasStereoStore
      ? stereoPromise.then(async (stereoRec) => {
          this._carStereoHydrated = true;
          if (!this._carStereoTouched && !this._carStereoWriteStarted && !this._carStereoBaseline.known) {
            this._carStereoBaseline = {
              known: true,
              record:
                stereoRec && stereoRec.blob
                  ? {
                      id: CAR_STEREO_ACTIVE_ID,
                      blob: stereoRec.blob,
                      mimeType: stereoRec.mimeType || stereoRec.blob.type || '',
                      name: stereoRec.name || 'Car Stereo Track',
                      isVideo: Boolean(stereoRec.isVideo),
                      size: Number(stereoRec.size) || stereoRec.blob.size || 0,
                      updatedAt: stereoRec.updatedAt || Date.now(),
                    }
                  : null,
            };
          }

          if (!this._carStereoTouched && !this.carStereoRecord) {
            if (this._carStereoWriteStarted) {
              if (this._carStereoBaseline.known && this._carStereoBaseline.record && this._carStereoBaseline.record.blob) {
                this.carStereoRecord = { ...this._carStereoBaseline.record };
              }
            } else if (stereoRec && stereoRec.blob) {
              this.carStereoRecord = {
                id: CAR_STEREO_ACTIVE_ID,
                blob: stereoRec.blob,
                mimeType: stereoRec.mimeType || stereoRec.blob.type || '',
                name: stereoRec.name || 'Car Stereo Track',
                isVideo: Boolean(stereoRec.isVideo),
                size: Number(stereoRec.size) || stereoRec.blob.size || 0,
                updatedAt: stereoRec.updatedAt || Date.now(),
              };
            }
          }

          if (
            this._carStereoNeedsReconcileSeq > 0 &&
            this._carStereoNeedsReconcileSeq === this._carStereoLoadSeq &&
            !this._carStereoTouched &&
            this._carStereoBaseline.known
          ) {
            await this._reconcileCarStereo(this._carStereoNeedsReconcileSeq).catch(() => {});
          }
        })
      : Promise.resolve();

    const [soundsRes] = await Promise.allSettled([soundsTask, stereoTask]);
    if (soundsRes.status === 'rejected') {
      throw soundsRes.reason;
    }

    if (this.ctx) {
      await this._decodePendingRecords();
      if (
        !this._carStereoTouched &&
        this._carStereoActiveProbes === 0 &&
        this.carStereoRecord &&
        this._carStereoActive &&
        (!this._carStereoEl || this._carStereoEl.paused !== false)
      ) {
        this.setCarStereoPlayback({ active: true }).catch(() => {});
      }
    }
  }

  async _decodePendingRecords() {
    if (!this.ctx) return;
    for (const rec of this.customRecords.values()) {
      if (!rec.buffer && rec.blob) {
        try {
          const ab = await rec.blob.arrayBuffer();
          rec.buffer = await this.ctx.decodeAudioData(ab.slice(0));
        } catch {
          // Ignore corrupt custom audio entry without breaking synth
        }
      }
    }
    for (const rec of this.lobbyRecords.values()) {
      if (!rec.buffer && rec.dataUrl) {
        try {
          const ab = dataUrlToArrayBuffer(rec.dataUrl);
          if (ab) {
            const decoded = await this.ctx.decodeAudioData(ab.slice(0));
            if (this.lobbyRecords.get(rec.slot) === rec) {
              rec.buffer = decoded;
            }
          }
        } catch {
          // Ignore corrupt lobby audio entry without breaking synth
        }
      }
    }
  }

  getContext() {
    return this._ensureContext();
  }

  _ensureCaptureWorklet(ctx) {
    if (!ctx || !ctx.audioWorklet || typeof AudioWorkletNode !== 'function') {
      return Promise.resolve(false);
    }
    if (this._workletLoadedCtx === ctx && this._workletLoaded) {
      return Promise.resolve(true);
    }
    if (this._workletFailedCtx === ctx) {
      return Promise.resolve(false);
    }
    if (this._workletPromise && this._workletPromiseCtx === ctx) {
      return this._workletPromise;
    }
    if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return Promise.resolve(false);
    }
    const processorCode = `
      class SmashyPcmCaptureProcessor extends AudioWorkletProcessor {
        process(inputs) {
          const input = inputs && inputs[0];
          if (input && input.length > 0) {
            const len = input[0] ? input[0].length : 0;
            if (len > 0) {
              const mono = new Float32Array(len);
              const chCount = input.length;
              for (let c = 0; c < chCount; c++) {
                const ch = input[c];
                if (!ch) continue;
                for (let i = 0; i < len; i++) {
                  const s = ch[i];
                  mono[i] += (Number.isFinite(s) ? s : 0) / chCount;
                }
              }
              this.port.postMessage(mono, [mono.buffer]);
            }
          }
          return true;
        }
      }
      registerProcessor('smashy-pcm-capture', SmashyPcmCaptureProcessor);
    `;
    let blobUrl = null;
    try {
      blobUrl = URL.createObjectURL(new Blob([processorCode], { type: 'application/javascript' }));
    } catch {
      this._workletFailedCtx = ctx;
      return Promise.resolve(false);
    }
    this._workletPromiseCtx = ctx;
    this._workletPromise = Promise.resolve()
      .then(() => ctx.audioWorklet.addModule(blobUrl))
      .then(() => {
        this._workletLoadedCtx = ctx;
        this._workletLoaded = true;
        return true;
      })
      .catch(() => {
        this._workletFailedCtx = ctx;
        this._workletLoaded = false;
        return false;
      })
      .finally(() => {
        try {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
      });
    return this._workletPromise;
  }

  _ensureContext() {
    if (this.ctx) return this.ctx;
    const AudioCtx =
      typeof globalThis !== 'undefined'
        ? globalThis.AudioContext || globalThis.webkitAudioContext
        : null;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.volume;
    this.masterGain.connect(ctx.destination);

    this.engineBus = ctx.createGain();
    this.engineBus.gain.value = this.engineVolume;
    this.engineBus.connect(this.masterGain);

    this.actionBus = ctx.createGain();
    this.actionBus.gain.value = this.actionVolume;
    this.actionBus.connect(this.masterGain);

    // Build shared 1.5s white noise buffer for screeches, crashes, explosions & splashes
    const noiseLen = Math.floor(ctx.sampleRate * 1.5);
    const nb = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const data = nb.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = nb;

    this._initLoops(ctx);
    this._ensureCarStereoNodes(ctx);
    this._ensureCaptureWorklet(ctx).catch(() => {});
    if (this.carStereoRecord && this._carStereoActive && !this._carStereoEl) {
      this._wireCarStereoToContext();
    }
    this._decodePendingRecords().catch(() => {});
    return ctx;
  }

  _initLoops(ctx) {
    // 1. Warm dual-oscillator engine rumble
    const engOsc1 = ctx.createOscillator();
    const engOsc2 = ctx.createOscillator();
    engOsc1.type = 'sawtooth';
    engOsc2.type = 'triangle';
    engOsc1.frequency.value = 54;
    engOsc2.frequency.value = 108;

    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 260;
    engFilter.Q.value = 2.2;

    const engGain = ctx.createGain();
    engGain.gain.value = 0.0;

    engOsc1.connect(engFilter);
    engOsc2.connect(engFilter);
    engFilter.connect(engGain);
    engGain.connect(this.engineBus || this.masterGain);
    engOsc1.start();
    engOsc2.start();

    // 2. Drift tire screech (bandpass-filtered noise)
    const screechSrc = ctx.createBufferSource();
    screechSrc.buffer = this.noiseBuffer;
    screechSrc.loop = true;

    const screechFilter = ctx.createBiquadFilter();
    screechFilter.type = 'bandpass';
    screechFilter.frequency.value = 1420;
    screechFilter.Q.value = 6.5;

    const screechGain = ctx.createGain();
    screechGain.gain.value = 0.0;

    screechSrc.connect(screechFilter);
    screechFilter.connect(screechGain);
    screechGain.connect(this.engineBus || this.masterGain);
    screechSrc.start();

    // 3. Dual-tone police siren wail
    const sirenOsc = ctx.createOscillator();
    sirenOsc.type = 'triangle';
    sirenOsc.frequency.value = 720;

    const sirenLfo = ctx.createOscillator();
    sirenLfo.type = 'sine';
    sirenLfo.frequency.value = 1.6;
    const sirenLfoDepth = ctx.createGain();
    sirenLfoDepth.gain.value = 165;
    sirenLfo.connect(sirenLfoDepth);
    sirenLfoDepth.connect(sirenOsc.frequency);

    const sirenGain = ctx.createGain();
    sirenGain.gain.value = 0.0;
    sirenOsc.connect(sirenGain);
    sirenGain.connect(this.actionBus || this.masterGain);
    sirenOsc.start();
    sirenLfo.start();

    this.loops = {
      engOsc1,
      engOsc2,
      engFilter,
      engGain,
      screechFilter,
      screechGain,
      sirenOsc,
      sirenLfo,
      sirenGain,
    };
  }

  unlock() {
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    this._decodePendingRecords().catch(() => {});
    if (this._carStereoActive && this.carStereoRecord && (!this._carStereoEl || this._carStereoEl.paused !== false)) {
      this.setCarStereoPlayback({ active: true }).catch(() => {});
    }
    return true;
  }

  setVolume(v) {
    const n = Number(v);
    this.volume = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.85;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  setChannelVolumes({ engine = 0.85, action = 1.0 } = {}) {
    const engNum = Number(engine);
    const actNum = Number(action);
    this.engineVolume = Number.isFinite(engNum) ? Math.max(0, Math.min(1.5, engNum)) : 0.85;
    this.actionVolume = Number.isFinite(actNum) ? Math.max(0, Math.min(1.5, actNum)) : 1.0;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      if (this.engineBus) {
        this.engineBus.gain.setTargetAtTime(this.engineVolume, now, 0.03);
      }
      if (this.actionBus) {
        this.actionBus.gain.setTargetAtTime(this.actionVolume, now, 0.03);
      }
    }
  }

  updateLoopSounds(speedRatio = 0, drifting = false, wantedStars = 1, starActive = false, paused = false) {
    const ctx = this.ctx;
    if (!ctx || !this.loops || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (paused) {
      this.loops.engGain.gain.setTargetAtTime(0, now, 0.04);
      this.loops.screechGain.gain.setTargetAtTime(0, now, 0.04);
      this.loops.sirenGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }

    const clampedSpeed = Math.max(0, Math.min(1.6, Number(speedRatio) || 0));
    const baseHz = 50 + clampedSpeed * 98;
    this.loops.engOsc1.frequency.setTargetAtTime(baseHz, now, 0.05);
    this.loops.engOsc2.frequency.setTargetAtTime(baseHz * 1.98, now, 0.05);
    this.loops.engFilter.frequency.setTargetAtTime(220 + clampedSpeed * 540, now, 0.06);
    this.loops.engGain.gain.setTargetAtTime(0.055 + Math.min(0.085, clampedSpeed * 0.065), now, 0.06);

    const targetScreech = drifting ? 0.075 : 0.0;
    this.loops.screechFilter.frequency.setTargetAtTime(1280 + Math.sin(now * 23) * 140, now, 0.03);
    this.loops.screechGain.gain.setTargetAtTime(targetScreech, now, 0.04);

    const stars = Math.max(0, Math.min(5, Number(wantedStars) || 0));
    const targetSiren = stars >= 1 && !starActive ? 0.022 + stars * 0.008 : 0.0;
    this.loops.sirenLfo.frequency.setTargetAtTime(1.3 + stars * 0.38, now, 0.08);
    this.loops.sirenGain.gain.setTargetAtTime(targetSiren, now, 0.08);

    // Upbeat Star Power arpeggiated melody
    if (starActive) {
      this._starAccum += 0.016;
      if (this._starAccum >= 0.095) {
        this._starAccum = 0;
        const freq = STAR_MELODY_HZ[this._starStep % STAR_MELODY_HZ.length];
        this._starStep++;
        this._playTone(freq, 0.085, 'square', 0.09, freq * 1.005);
      }
    } else {
      this._starAccum = 0;
    }
  }

  _playCustomSlotBuffer(slot, gainScale = 1.0, bypassActionBus = false) {
    const rec = this.lobbyOverrideEnabled
      ? this.lobbyRecords.get(slot)
      : this.customRecords.get(slot);
    if (!rec || !rec.buffer) return false;
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    const src = ctx.createBufferSource();
    src.buffer = rec.buffer;
    const g = ctx.createGain();
    g.gain.value = Math.min(1.35, 0.95 * gainScale);
    src.connect(g);
    g.connect(bypassActionBus ? this.masterGain : (this.actionBus || this.masterGain));
    src.start();
    return true;
  }

  _playTone(startHz, duration, type = 'triangle', peakGain = 0.16, endHz = null, delay = 0) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startHz, t0);
    if (endHz !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), t0 + duration);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peakGain, t0 + Math.min(0.015, duration * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(g);
    g.connect(this.actionBus || this.masterGain);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  _playNoiseBurst(duration, filterType = 'lowpass', freq = 800, q = 1.2, peakGain = 0.24, endFreq = null) {
    const ctx = this._ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t0);
    filter.Q.value = q;
    if (endFreq !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + duration);
    }

    const g = ctx.createGain();
    g.gain.setValueAtTime(peakGain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.actionBus || this.masterGain);
    src.start(t0);
    src.stop(t0 + duration + 0.02);
  }

  _playNukeSiren(
    duration = 5.0,
    gainScale = 1.0,
    { cycles = 3, pipFreqs = [740, 820, 920, 1040, 1240], pipInterval = 1.0 } = {}
  ) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const totalDur = Math.max(0.4, Number(duration) || 5.0);
    const numCycles = Math.max(1, Math.round(cycles));
    const cycleDur = totalDur / numCycles;
    const peakGain = Math.max(0.001, 0.16 * gainScale);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2.4;

    const g = ctx.createGain();

    osc1.frequency.setValueAtTime(360, t0);
    osc2.frequency.setValueAtTime(540, t0);
    filter.frequency.setValueAtTime(860, t0);

    for (let i = 0; i < numCycles; i++) {
      const cStart = t0 + i * cycleDur;
      const cPeak = cStart + cycleDur * 0.52;
      const cEnd = t0 + (i + 1) * cycleDur;

      osc1.frequency.exponentialRampToValueAtTime(920, cPeak);
      osc1.frequency.exponentialRampToValueAtTime(360, cEnd);

      osc2.frequency.exponentialRampToValueAtTime(1380, cPeak);
      osc2.frequency.exponentialRampToValueAtTime(540, cEnd);

      filter.frequency.exponentialRampToValueAtTime(2200, cPeak);
      filter.frequency.exponentialRampToValueAtTime(860, cEnd);
    }

    const attackEnd = t0 + Math.min(0.14, totalDur * 0.15);
    const releaseStart = t0 + Math.max(totalDur - 0.22, totalDur * 0.78);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peakGain, attackEnd);
    g.gain.setValueAtTime(peakGain, releaseStart);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + totalDur);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(g);
    g.connect(this.actionBus || this.masterGain);

    const stopAt = t0 + totalDur + 0.05;
    osc1.onended = () => {
      try {
        osc1.disconnect();
        osc2.disconnect();
        filter.disconnect();
        g.disconnect();
      } catch {
        // ignore cleanup race
      }
    };
    osc1.start(t0);
    osc2.start(t0);
    osc1.stop(stopAt);
    osc2.stop(stopAt);

    if (Array.isArray(pipFreqs) && pipFreqs.length > 0) {
      for (let i = 0; i < pipFreqs.length; i++) {
        const delay = i * pipInterval;
        if (delay >= totalDur) break;
        const hz = pipFreqs[i];
        this._playTone(hz, 0.11, 'square', 0.11 * gainScale, hz * 1.03, delay);
      }
    }
  }

  playEvent(eventName, intensity = 1.0) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    const scale = Math.max(0.25, Math.min(1.5, Number(intensity) || 1.0));
    const nowMs = Date.now();

    switch (eventName) {
      case 'boost':
      case 'triple_boost': {
        if (this._playCustomSlotBuffer('boost', scale)) return;
        this._playNoiseBurst(0.36, 'bandpass', 420, 1.8, 0.22 * scale, 1850);
        this._playTone(220, 0.34, 'sawtooth', 0.16 * scale, 680);
        this._playTone(330, 0.28, 'triangle', 0.12 * scale, 990, 0.04);
        break;
      }

      case 'crash':
      case 'cop_wrecked':
      case 'wrecked':
      case 'pvp_slam':
      case 'smash': {
        if (eventName === 'smash' && nowMs - this._lastSmashAt < 45) return;
        this._lastSmashAt = nowMs;

        const isBigCrash =
          eventName === 'crash' ||
          eventName === 'cop_wrecked' ||
          eventName === 'wrecked' ||
          eventName === 'pvp_slam' ||
          scale >= 0.72;

        const hasActiveCrash = this.lobbyOverrideEnabled
          ? this.lobbyRecords.has('crash')
          : this.customRecords.has('crash');

        if (isBigCrash && hasActiveCrash && nowMs - this._lastCustomCrashAt > 220) {
          this._lastCustomCrashAt = nowMs;
          if (this._playCustomSlotBuffer('crash', scale)) {
            if (eventName === 'wrecked') {
              this._playNoiseBurst(0.55, 'lowpass', 520, 1.4, 0.24, 90);
            }
            return;
          }
        }

        this._playNoiseBurst(0.22 * scale, 'lowpass', 1100, 1.6, 0.25 * scale, 180);
        this._playTone(145, 0.16, 'sawtooth', 0.18 * scale, 52);
        if (eventName === 'cop_wrecked') {
          this._playTone(523.25, 0.09, 'square', 0.11, 783.99, 0.05);
        }
        break;
      }

      case 'explosion': {
        this._playNoiseBurst(0.68, 'lowpass', 680, 1.2, 0.36 * scale, 65);
        this._playTone(110, 0.48, 'sine', 0.32 * scale, 28);
        this._playTone(82, 0.38, 'sawtooth', 0.18 * scale, 32);
        break;
      }

      case 'nuke': {
        if (this._playCustomSlotBuffer('nuke', scale)) return;
        // Punchy 1.8s air-raid siren preview for Sound Studio testing
        this._playNukeSiren(1.8, scale, {
          cycles: 1,
          pipFreqs: [740, 1040],
          pipInterval: 0.85,
        });
        break;
      }

      case 'nuke_incoming': {
        // Custom/lobby nuke voice clip (if active) + genuine 5.0-second air-raid siren & 5 countdown pips
        const hasActiveNuke = this.lobbyOverrideEnabled
          ? this.lobbyRecords.has('nuke')
          : this.customRecords.has('nuke');
        const playedCustomNuke = hasActiveNuke ? this._playCustomSlotBuffer('nuke', scale) : false;
        const sirenScale = playedCustomNuke ? scale * 0.35 : scale;
        this._playNukeSiren(5.0, sirenScale, {
          cycles: 3,
          pipFreqs: [740, 820, 920, 1040, 1240],
          pipInterval: 1.0,
        });
        break;
      }

      case 'nuke_detonate': {
        // Massive tectonic nuclear boom + sub-bass shockwave + optional custom crash layer
        const hasActiveCrash = this.lobbyOverrideEnabled
          ? this.lobbyRecords.has('crash')
          : this.customRecords.has('crash');
        if (hasActiveCrash) {
          this._playCustomSlotBuffer('crash', Math.min(1.35, scale));
        }
        this._playNoiseBurst(1.55, 'lowpass', 920, 0.9, 0.44 * scale, 48);
        this._playNoiseBurst(0.85, 'bandpass', 360, 0.8, 0.28 * scale, 75);
        this._playTone(108, 1.15, 'sine', 0.42 * scale, 18, 0);
        this._playTone(72, 0.95, 'sawtooth', 0.24 * scale, 22, 0.03);
        break;
      }

      case 'pickup_box': {
        this._playTone(587.33, 0.08, 'triangle', 0.14, null, 0);
        this._playTone(783.99, 0.08, 'triangle', 0.14, null, 0.055);
        this._playTone(1174.66, 0.14, 'triangle', 0.16, null, 0.11);
        break;
      }

      case 'roulette_tick': {
        const notes = [659.25, 783.99, 880.0, 987.77];
        const hz = notes[this._rouletteStep++ % notes.length];
        this._playTone(hz, 0.045, 'square', 0.085);
        break;
      }

      case 'roulette_lock': {
        const chord = [523.25, 659.25, 783.99, 1046.5];
        for (let i = 0; i < chord.length; i++) {
          this._playTone(chord[i], 0.24, 'triangle', 0.12, null, i * 0.035);
        }
        break;
      }

      case 'item':
      case 'item_used': {
        if (this._playCustomSlotBuffer('item', scale)) return;
        this._playTone(440, 0.1, 'square', 0.12 * scale, 660, 0);
        this._playTone(660, 0.18, 'square', 0.14 * scale, 1046.5, 0.07);
        break;
      }

      case 'horn':
      case 'super_horn': {
        const isSuper = eventName === 'super_horn' || scale > 1.15;
        if (this._playCustomSlotBuffer('horn', scale)) {
          if (isSuper) {
            this._playTone(140, 0.38, 'sawtooth', 0.24, 42);
          }
          return;
        }
        if (isSuper) {
          this._playNoiseBurst(0.42, 'bandpass', 620, 2.0, 0.28, 140);
          this._playTone(349.23, 0.36, 'sawtooth', 0.2, 174.61);
          this._playTone(440.0, 0.36, 'sawtooth', 0.2, 220.0);
        } else {
          this._playTone(349.23, 0.24, 'sawtooth', 0.14 * scale);
          this._playTone(440.0, 0.24, 'sawtooth', 0.14 * scale);
        }
        break;
      }

      case 'busted': {
        if (this._playCustomSlotBuffer('busted', scale)) return;
        // Classic police chirp + descending wah-wah-waaaah busted brass
        this._playTone(880, 0.09, 'sawtooth', 0.16, 1320, 0);
        this._playTone(392.0, 0.22, 'sawtooth', 0.18, 370.0, 0.12);
        this._playTone(369.99, 0.22, 'sawtooth', 0.18, 349.23, 0.36);
        this._playTone(349.23, 0.52, 'sawtooth', 0.2, 246.94, 0.6);
        break;
      }

      case 'water_splash': {
        this._playNoiseBurst(0.52, 'bandpass', 720, 2.4, 0.28, 220);
        this._playTone(280, 0.22, 'sine', 0.16, 95);
        this._playTone(420, 0.16, 'sine', 0.12, 620, 0.12);
        break;
      }

      case 'star_up': {
        this._playTone(783.99, 0.1, 'square', 0.12, null, 0);
        this._playTone(1046.5, 0.18, 'square', 0.14, null, 0.11);
        break;
      }

      case 'stunt_land': {
        this._playTone(523.25, 0.08, 'triangle', 0.13, null, 0);
        this._playTone(659.25, 0.08, 'triangle', 0.13, null, 0.06);
        this._playTone(783.99, 0.08, 'triangle', 0.13, null, 0.12);
        this._playTone(1046.5, 0.18, 'triangle', 0.15, null, 0.18);
        break;
      }

      default:
        break;
    }
  }

  async startMicRecording(onAutoStop) {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        'Live mic requires HTTPS or localhost. On phone Wi-Fi, tap "Upload Voice / Camera Clip" to record with your phone camera/mic!'
      );
    }
    this.unlock();
    this._cleanupActiveRecorder();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
    this._mediaStream = stream;
    this._recordedChunks = [];

    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
    let mimeType = '';
    if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
      mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    }

    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    this._mediaRecorder = recorder;

    this._recordingPromise = new Promise((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this._recordedChunks.push(ev.data);
      };
      recorder.onerror = (ev) => reject(ev.error || new Error('Microphone recording failed'));
      recorder.onstop = () => {
        const blobType = recorder.mimeType || mimeType || 'audio/webm';
        const rawBlob = new Blob(this._recordedChunks, { type: blobType });
        this._stopStreamTracks();
        resolve(rawBlob);
      };
    });

    recorder.start(100);
    this._autoStopTimer = setTimeout(() => {
      if (this._mediaRecorder && this._mediaRecorder.state === 'recording') {
        if (typeof onAutoStop === 'function') {
          onAutoStop();
        } else {
          this._mediaRecorder.stop();
        }
      }
    }, MAX_CUSTOM_SECONDS * 1000);

    return true;
  }

  _stopStreamTracks() {
    if (this._mediaStream) {
      for (const track of this._mediaStream.getTracks()) {
        track.stop();
      }
      this._mediaStream = null;
    }
  }

  _cleanupActiveRecorder() {
    if (this._autoStopTimer) {
      clearTimeout(this._autoStopTimer);
      this._autoStopTimer = null;
    }
    if (this._mediaRecorder && this._mediaRecorder.state === 'recording') {
      try {
        this._mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this._stopStreamTracks();
  }

  async stopMicRecording(slot) {
    if (!SOUND_SLOTS.includes(slot)) {
      throw new Error(`Invalid sound slot: ${slot}`);
    }
    if (!this._recordingPromise) {
      throw new Error('No active microphone recording');
    }
    if (this._autoStopTimer) {
      clearTimeout(this._autoStopTimer);
      this._autoStopTimer = null;
    }
    if (this._mediaRecorder && this._mediaRecorder.state === 'recording') {
      this._mediaRecorder.stop();
    }
    const rawBlob = await this._recordingPromise;
    this._recordingPromise = null;
    this._mediaRecorder = null;

    return this._processAndStoreAudioBlob(slot, rawBlob, 'Mic Voice Clip');
  }

  async extractAudioBufferFromMediaFile(file, { maxSeconds = MAX_CUSTOM_SECONDS, onStatus } = {}) {
    if (!file) {
      throw new Error('No audio or video file provided');
    }
    const ctx = this._ensureContext();
    if (!ctx) {
      throw new Error('Web Audio API is unavailable in this browser');
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const name = typeof file.name === 'string' ? file.name.trim().toLowerCase() : '';
    const fileSize = typeof file.size === 'number' ? file.size : 0;
    const canTryDirectDecode =
      !isVideoMediaFile(file) &&
      !/\.(mov|mp4|m4v|webm)$/i.test(name) &&
      fileSize <= DIRECT_DECODE_MAX_BYTES;

    if (canTryDirectDecode && typeof file.arrayBuffer === 'function' && typeof ctx.decodeAudioData === 'function') {
      onStatus?.('Decoding audio...');
      try {
        const arrayBuffer = await file.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
        if (decoded && decoded.length > 0) {
          return decoded;
        }
      } catch {
        // Fall through to browser-native <video> element extraction
      }
    }

    return this._extractAudioViaMediaElement(file, ctx, { maxSeconds, onStatus });
  }

  async _extractAudioViaMediaElement(file, ctx, { maxSeconds = MAX_CUSTOM_SECONDS, onStatus, stopOnFirstAudio = false } = {}) {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      throw new Error('Video audio extraction requires a browser environment');
    }
    if (typeof ctx.createMediaElementSource !== 'function') {
      throw new Error('This browser cannot extract audio from video files');
    }

    onStatus?.('Extracting audio from video...');

    const video = document.createElement('video');
    video.playsInline = true;
    video.setAttribute?.('playsinline', '');
    video.setAttribute?.('webkit-playsinline', '');
    video.muted = false;
    video.defaultMuted = false;
    video.volume = 1.0;
    video.preload = 'auto';
    if (video.style) {
      Object.assign(video.style, {
        position: 'fixed',
        width: '1px',
        height: '1px',
        opacity: '0.001',
        pointerEvents: 'none',
        left: '-9999px',
        top: '-9999px',
      });
    }
    if (document.body?.appendChild) {
      document.body.appendChild(video);
    }

    const url = URL.createObjectURL(file);
    video.src = url;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    let sourceNode = null;
    let captureNode = null;
    let silentGain = null;
    let timer = null;
    let settled = false;

    const targetRate = ctx.sampleRate || 44100;
    const clampedMaxSeconds = Math.max(0.1, Number(maxSeconds) || MAX_CUSTOM_SECONDS);
    const maxSamples = Math.max(1, Math.floor(clampedMaxSeconds * targetRate));
    const chunks = [];
    let totalSamples = 0;
    let hasAudiblePeak = false;

    let onLoadedMetadata = null;
    let onEnded = null;
    let onError = null;

    try {
      return await new Promise((resolve, reject) => {
        const fail = (err) => {
          if (settled) return;
          settled = true;
          reject(err instanceof Error ? err : new Error(String(err || 'Could not extract audio from video.')));
        };

        const finish = () => {
          if (settled) return;
          settled = true;
          if (totalSamples <= 0) {
            reject(new Error('No audio track found in this video (silent clip).'));
            return;
          }
          const merged = new Float32Array(totalSamples);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          if (!validateAudioPcmPeak(merged)) {
            reject(new Error('No audio track found in this video (silent clip).'));
            return;
          }
          const outBuf = ctx.createBuffer(1, merged.length, targetRate);
          outBuf.getChannelData(0).set(merged);
          resolve(outBuf);
        };

        const pushMonoChunk = (mono) => {
          if (settled || !mono || mono.length === 0) return;
          if (!hasAudiblePeak && validateAudioPcmPeak(mono, 1e-4)) {
            hasAudiblePeak = true;
          }
          const remaining = maxSamples - totalSamples;
          if (remaining <= 0) {
            finish();
            return;
          }
          const slice = mono.length > remaining ? mono.subarray(0, remaining) : mono;
          chunks.push(new Float32Array(slice));
          totalSamples += slice.length;
          if (stopOnFirstAudio && hasAudiblePeak) {
            finish();
            return;
          }
          if (totalSamples >= maxSamples) {
            finish();
          }
        };

        sourceNode = ctx.createMediaElementSource(video);
        silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        silentGain.connect(ctx.destination);

        if (this._workletLoaded && this._workletLoadedCtx === ctx && typeof AudioWorkletNode === 'function') {
          try {
            const workletNode = new AudioWorkletNode(ctx, 'smashy-pcm-capture', {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              channelCount: 2,
            });
            workletNode.port.onmessage = (ev) => {
              const data = ev && ev.data;
              if (data && data.length) {
                pushMonoChunk(data);
              }
            };
            captureNode = workletNode;
          } catch {
            captureNode = null;
          }
        }

        if (!captureNode && typeof ctx.createScriptProcessor === 'function') {
          const scriptNode = ctx.createScriptProcessor(4096, 2, 1);
          scriptNode.onaudioprocess = (ev) => {
            if (settled) return;
            const ib = ev && ev.inputBuffer;
            if (!ib) return;
            const chCount = Math.max(1, ib.numberOfChannels || 1);
            const len = ib.length || (ib.getChannelData?.(0)?.length || 0);
            if (len <= 0) return;
            const mono = new Float32Array(len);
            for (let c = 0; c < chCount; c++) {
              const chData = ib.getChannelData(c);
              if (!chData) continue;
              for (let i = 0; i < len; i++) {
                const s = chData[i];
                mono[i] += (Number.isFinite(s) ? s : 0) / chCount;
              }
            }
            pushMonoChunk(mono);
          };
          captureNode = scriptNode;
        }

        if (!captureNode) {
          fail(new Error('Audio extraction is not supported in this browser.'));
          return;
        }

        sourceNode.connect(captureNode);
        captureNode.connect(silentGain);

        onLoadedMetadata = () => {
          if (video.audioTracks && typeof video.audioTracks.length === 'number' && video.audioTracks.length === 0) {
            fail(new Error('No audio track found in this video (silent clip).'));
            return;
          }
          if (video.mozHasAudio === false) {
            fail(new Error('No audio track found in this video (silent clip).'));
          }
        };
        onEnded = () => finish();
        onError = () => fail(new Error('Could not decode this video file — try an MP4, MOV, or M4A clip.'));

        video.addEventListener?.('loadedmetadata', onLoadedMetadata);
        video.addEventListener?.('ended', onEnded);
        video.addEventListener?.('error', onError);

        const timeoutMs = Math.ceil((clampedMaxSeconds + 4.0) * 1000);
        timer = setTimeout(() => {
          if (settled) return;
          if (totalSamples > 0) {
            finish();
          } else if (video.audioTracks && typeof video.audioTracks.length === 'number' && video.audioTracks.length === 0) {
            fail(new Error('No audio track found in this video (silent clip).'));
          } else {
            fail(new Error('Timed out while extracting audio from this video.'));
          }
        }, timeoutMs);

        // Start playback synchronously inside the user gesture chain
        let playRes = null;
        try {
          playRes = typeof video.play === 'function' ? video.play() : null;
        } catch (err) {
          playRes = Promise.reject(err);
        }
        if (playRes && typeof playRes.catch === 'function') {
          playRes.catch((err) => {
            if (err && err.name === 'NotAllowedError') {
              fail(new Error('Tap the upload button again to allow video audio extraction.'));
            } else {
              fail(new Error(err?.message || 'Could not play this video to extract audio.'));
            }
          });
        }
      });
    } finally {
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (onLoadedMetadata) video.removeEventListener?.('loadedmetadata', onLoadedMetadata);
      if (onEnded) video.removeEventListener?.('ended', onEnded);
      if (onError) video.removeEventListener?.('error', onError);
      if (captureNode) {
        try {
          if ('onaudioprocess' in captureNode) captureNode.onaudioprocess = null;
          if (captureNode.port) captureNode.port.onmessage = null;
          captureNode.disconnect?.();
        } catch {
          // ignore
        }
      }
      if (sourceNode) {
        try {
          sourceNode.disconnect?.();
        } catch {
          // ignore
        }
      }
      if (silentGain) {
        try {
          silentGain.disconnect?.();
        } catch {
          // ignore
        }
      }
      try {
        video.pause?.();
      } catch {
        // ignore
      }
      try {
        video.removeAttribute?.('src');
        video.src = '';
        video.load?.();
      } catch {
        // ignore
      }
      try {
        if (typeof video.remove === 'function') video.remove();
        else video.parentNode?.removeChild?.(video);
      } catch {
        // ignore
      }
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }

  async uploadAudioFile(slot, file, { onStatus } = {}) {
    if (!SOUND_SLOTS.includes(slot)) {
      throw new Error(`Invalid sound slot: ${slot}`);
    }
    if (!file || (typeof file.size === 'number' && file.size <= 0)) {
      throw new Error('No audio or video file provided');
    }
    const label = (file.name || 'Uploaded Clip').slice(0, 32);
    return this._processAndStoreAudioBlob(slot, file, label, { onStatus });
  }

  _nextCustomSlotSeq(slot) {
    const next = (this._customSlotSeq.get(slot) || 0) + 1;
    this._customSlotSeq.set(slot, next);
    return next;
  }

  async _reconcileCustomSlot(slot, expectedSeq) {
    if (expectedSeq !== this._customSlotSeq.get(slot)) return;
    if (this._customSlotNeedsReconcile.get(slot) === expectedSeq) {
      this._customSlotNeedsReconcile.delete(slot);
    }
    const pendingWrites = this._customSlotDbWrites.get(slot);
    if (pendingWrites) {
      for (const s of pendingWrites) {
        if (s <= expectedSeq) pendingWrites.delete(s);
      }
    }
    if (typeof indexedDB === 'undefined') return;

    const isTouched = this._touchedCustomSlots.has(slot);
    const bl = this._customSlotBaseline.get(slot);
    let target = null;
    if (isTouched) {
      target = this.customRecords.get(slot) || null;
    } else if (bl?.known === true) {
      target = bl.record || null;
      if (target && target.blob) {
        this.customRecords.set(slot, {
          slot: target.slot,
          blob: target.blob,
          buffer: target.buffer || null,
          duration: target.duration || 1.0,
          label: target.label || 'Custom Sound',
          updatedAt: target.updatedAt || Date.now(),
        });
      } else {
        this.customRecords.delete(slot);
      }
    } else {
      target = this.customRecords.get(slot) || null;
    }

    if (expectedSeq !== this._customSlotSeq.get(slot)) return;

    if (target && target.blob) {
      await this._writeDbRecord(STORE_NAME, {
        slot: target.slot,
        blob: target.blob,
        duration: target.duration,
        label: target.label,
        updatedAt: target.updatedAt,
      });
      if (expectedSeq === this._customSlotSeq.get(slot) && this.ctx) {
        const cur = this.customRecords.get(slot);
        if (cur && !cur.buffer && cur.blob) {
          this._decodePendingRecords().catch(() => {});
        }
      }
    } else {
      await this._deleteDbRecord(STORE_NAME, slot);
    }
  }

  async _processAndStoreAudioBlob(slot, blobOrFile, label, options = {}) {
    const { onStatus, allowSilent = false } = options || {};
    const ctx = this._ensureContext();
    if (!ctx) {
      throw new Error('Web Audio API is unavailable in this browser');
    }
    const slotSeq = this._nextCustomSlotSeq(slot);
    this._customSlotAction.set(slot, 'upload');

    try {
      const decoded = await this.extractAudioBufferFromMediaFile(blobOrFile, {
        maxSeconds: MAX_CUSTOM_SECONDS,
        onStatus,
      });
      if (slotSeq !== this._customSlotSeq.get(slot)) {
        return null;
      }

      if (!allowSilent) {
        let hasPeak = false;
        const chCount = decoded?.numberOfChannels || 1;
        for (let c = 0; c < chCount; c++) {
          const chData = decoded.getChannelData?.(c);
          if (validateAudioPcmPeak(chData)) {
            hasPeak = true;
            break;
          }
        }
        if (!hasPeak) {
          throw new Error('No audio track found in this video (silent clip).');
        }
      }

      onStatus?.('Processing extracted audio...');
      const { samples, sampleRate, duration } = downsampleAndNormalize(decoded, 22050, MAX_CUSTOM_SECONDS);
      if (!allowSilent && !validateAudioPcmPeak(samples)) {
        throw new Error('No audio track found in this video (silent clip).');
      }

      const wavBlob = encodeMonoWavBlob(samples, sampleRate);

      const compactBuffer = ctx.createBuffer(1, samples.length, sampleRate);
      compactBuffer.getChannelData(0).set(samples);

      const record = {
        slot,
        blob: wavBlob,
        buffer: compactBuffer,
        duration: Number(duration.toFixed(2)),
        label,
        updatedAt: Date.now(),
      };
      if (slotSeq !== this._customSlotSeq.get(slot)) {
        return null;
      }
      if (typeof indexedDB !== 'undefined') {
        let pendingWrites = this._customSlotDbWrites.get(slot);
        if (!pendingWrites) {
          pendingWrites = new Set();
          this._customSlotDbWrites.set(slot, pendingWrites);
        }
        pendingWrites.add(slotSeq);
        this._customSlotWriteStarted.add(slot);
        const baselineOpts =
          !this._soundsHydrated &&
          !this._touchedCustomSlots.has(slot) &&
          !this._customSlotBaseline.has(slot)
            ? {
                key: slot,
                onBaseline: (existing) => {
                  if (!this._touchedCustomSlots.has(slot) && !this._customSlotBaseline.has(slot)) {
                    this._customSlotBaseline.set(slot, {
                      known: true,
                      record:
                        existing && existing.blob
                          ? {
                              slot: existing.slot || slot,
                              blob: existing.blob,
                              buffer: null,
                              duration: existing.duration || 1.0,
                              label: existing.label || 'Custom Sound',
                              updatedAt: existing.updatedAt || Date.now(),
                            }
                          : null,
                    });
                  }
                },
              }
            : null;
        try {
          await this._writeDbRecord(
            STORE_NAME,
            {
              slot: record.slot,
              blob: record.blob,
              duration: record.duration,
              label: record.label,
              updatedAt: record.updatedAt,
            },
            baselineOpts
          );
        } catch (dbErr) {
          pendingWrites.delete(slotSeq);
          const curSeq = this._customSlotSeq.get(slot);
          const bl = this._customSlotBaseline.get(slot);
          if (
            this._customSlotNeedsReconcile.get(slot) === curSeq &&
            !this._touchedCustomSlots.has(slot) &&
            (this._soundsHydrated || bl?.known === true)
          ) {
            try {
              await this._reconcileCustomSlot(slot, curSeq);
            } catch {
              // best-effort reconciliation
            }
          } else if (
            !this._touchedCustomSlots.has(slot) &&
            !this.customRecords.has(slot) &&
            bl?.known === true &&
            bl.record &&
            bl.record.blob
          ) {
            this.customRecords.set(slot, {
              slot: bl.record.slot,
              blob: bl.record.blob,
              buffer: null,
              duration: bl.record.duration || 1.0,
              label: bl.record.label || 'Custom Sound',
              updatedAt: bl.record.updatedAt || Date.now(),
            });
            if (this.ctx) this._decodePendingRecords().catch(() => {});
          }
          throw dbErr;
        }
        if (slotSeq !== this._customSlotSeq.get(slot)) {
          if (this._customSlotAction.get(slot) === 'clear') {
            this._deleteDbRecord(STORE_NAME, slot).catch(() => {});
          } else {
            const curSeq = this._customSlotSeq.get(slot);
            const bl = this._customSlotBaseline.get(slot);
            if (
              this._customSlotNeedsReconcile.get(slot) === curSeq &&
              !this._touchedCustomSlots.has(slot) &&
              (this._soundsHydrated || bl?.known === true)
            ) {
              try {
                await this._reconcileCustomSlot(slot, curSeq);
              } catch {
                // best-effort reconciliation
              }
            }
          }
          return null;
        }
      } else if (slotSeq !== this._customSlotSeq.get(slot)) {
        return null;
      }

      this._touchedCustomSlots.add(slot);
      this._customSlotNeedsReconcile.delete(slot);
      this.customRecords.set(slot, record);
      const pendingWrites = this._customSlotDbWrites.get(slot);
      if (pendingWrites) {
        for (const s of pendingWrites) {
          if (s <= slotSeq) pendingWrites.delete(s);
        }
      }

      return {
        slot,
        hasCustom: true,
        duration: record.duration,
        label: record.label,
        updatedAt: record.updatedAt,
      };
    } catch (err) {
      const pendingWrites = this._customSlotDbWrites.get(slot);
      let hasPriorDbWrite = false;
      if (pendingWrites) {
        for (const s of pendingWrites) {
          if (s < slotSeq) {
            hasPriorDbWrite = true;
            break;
          }
        }
      }
      if (hasPriorDbWrite && slotSeq === this._customSlotSeq.get(slot) && typeof indexedDB !== 'undefined') {
        const isTouched = this._touchedCustomSlots.has(slot);
        const isHydrated = this._soundsHydrated;
        const baselineKnown = this._customSlotBaseline.get(slot)?.known === true;
        if (isTouched || baselineKnown || (isHydrated && !this._customSlotWriteStarted.has(slot))) {
          try {
            await this._reconcileCustomSlot(slot, slotSeq);
          } catch {
            // best-effort reconciliation; always surface original upload error
          }
        } else {
          this._customSlotNeedsReconcile.set(slot, slotSeq);
        }
      }
      throw err;
    }
  }

  hasCustomSound(slot) {
    return this.customRecords.has(slot);
  }

  async exportSlotForNetwork(slot, { maxDuration = slot === 'nuke' ? 5.0 : 3.2, sampleRate = 11025 } = {}) {
    if (!SOUND_SLOTS.includes(slot)) return null;
    const rec = this.customRecords.get(slot);
    if (!rec) return null;

    let targetBlob = rec.blob || null;
    let outDuration = rec.duration || rec.buffer?.duration || 1.0;

    if (
      rec.buffer &&
      (rec.buffer.sampleRate > sampleRate ||
        rec.buffer.duration > maxDuration ||
        !targetBlob ||
        targetBlob.size > MAX_NETWORK_AUDIO_BYTES)
    ) {
      const ds = downsampleAndNormalize(rec.buffer, sampleRate, maxDuration);
      targetBlob = encodeMonoWavBlob(ds.samples, ds.sampleRate);
      outDuration = Number(ds.duration.toFixed(2));
    }

    if (!targetBlob) return null;
    let ab = await targetBlob.arrayBuffer();

    // If blob came from IndexedDB before AudioContext unlocked and exceeds network cap, downsample PCM WAV directly
    if (ab.byteLength > MAX_NETWORK_AUDIO_BYTES) {
      const parsed = tryDecodeMonoPcm16WavBuffer(ab);
      if (parsed) {
        const ds = downsampleAndNormalize(parsed, sampleRate, maxDuration);
        targetBlob = encodeMonoWavBlob(ds.samples, ds.sampleRate);
        outDuration = Number(ds.duration.toFixed(2));
        ab = await targetBlob.arrayBuffer();
      }
    }

    // Final safety downstep if still slightly over 140 KB
    if (ab.byteLength > MAX_NETWORK_AUDIO_BYTES) {
      const srcBuf = rec.buffer || tryDecodeMonoPcm16WavBuffer(ab);
      if (srcBuf) {
        const ds = downsampleAndNormalize(srcBuf, Math.min(sampleRate, 8000), Math.min(maxDuration, 2.8));
        targetBlob = encodeMonoWavBlob(ds.samples, ds.sampleRate);
        outDuration = Number(ds.duration.toFixed(2));
        ab = await targetBlob.arrayBuffer();
      }
    }

    if (ab.byteLength > MAX_NETWORK_AUDIO_BYTES) return null;

    const rawMime = typeof targetBlob.type === 'string' ? targetBlob.type.split(';')[0].trim().toLowerCase() : '';
    const mime = /^audio\/(?:wav|mpeg|mp3|ogg|webm|mp4)$/.test(rawMime) ? rawMime : 'audio/wav';
    const dataUrl = `data:${mime};base64,${arrayBufferToBase64(ab)}`;
    if (dataUrl.length > MAX_LOBBY_AUDIO_DATA_URL_CHARS || !SAFE_AUDIO_DATA_URL_RE.test(dataUrl)) {
      return null;
    }

    return {
      slot,
      dataUrl,
      duration: Number(outDuration) || 1.0,
      label: String(rec.label || 'Host Sound').slice(0, 32),
    };
  }

  async exportAllCustomSoundsForNetwork() {
    const exported = [];
    for (const slot of SOUND_SLOTS) {
      const item = await this.exportSlotForNetwork(slot);
      if (item) exported.push(item);
    }
    return exported;
  }

  async setLobbySound(slot, dataUrl, label = 'Host Sound') {
    if (!SOUND_SLOTS.includes(slot)) return false;
    if (!dataUrl) {
      this.lobbyRecords.delete(slot);
      return true;
    }
    if (
      typeof dataUrl !== 'string' ||
      dataUrl.length > MAX_LOBBY_AUDIO_DATA_URL_CHARS ||
      !SAFE_AUDIO_DATA_URL_RE.test(dataUrl)
    ) {
      return false;
    }
    const cleanLabel = String(label || 'Host Sound').trim().slice(0, 32) || 'Host Sound';
    const record = {
      slot,
      dataUrl,
      buffer: null,
      label: cleanLabel,
    };
    this.lobbyRecords.set(slot, record);

    if (this.ctx) {
      try {
        const ab = dataUrlToArrayBuffer(dataUrl);
        if (ab) {
          const decoded = await this.ctx.decodeAudioData(ab.slice(0));
          if (this.lobbyRecords.get(slot) === record) {
            record.buffer = decoded;
          }
        }
      } catch {
        // Ignore corrupt lobby audio entry without breaking synth
      }
    }
    return true;
  }

  setLobbyOverride(enabled, hostName = '') {
    this.lobbyOverrideEnabled = Boolean(enabled);
    this.lobbyHostName = String(hostName || '').trim().slice(0, 24);
  }

  clearLobbySounds() {
    this.lobbyRecords.clear();
    this.lobbyOverrideEnabled = false;
    this.lobbyHostName = '';
  }

  getLobbySoundCount() {
    return this.lobbyRecords.size;
  }

  previewSlot(slot) {
    this.unlock();
    if (!SOUND_SLOTS.includes(slot)) return;
    if (this._playCustomSlotBuffer(slot, 1.0, this.actionVolume <= 0.02)) return;
    const prevAction = this.actionVolume;
    if (prevAction <= 0.02) {
      this.setChannelVolumes({ engine: this.engineVolume, action: 0.85 });
      this.playEvent(slot, 1.0);
      setTimeout(
        () => this.setChannelVolumes({ engine: this.engineVolume, action: prevAction }),
        slot === 'nuke' ? 1900 : 400
      );
      return;
    }
    this.playEvent(slot, 1.0);
  }

  async clearCustomSound(slot) {
    const clearSeq = this._nextCustomSlotSeq(slot);
    this._customSlotAction.set(slot, 'clear');
    this._customSlotNeedsReconcile.delete(slot);
    const pendingWrites = this._customSlotDbWrites.get(slot);
    if (pendingWrites) {
      for (const s of pendingWrites) {
        if (s < clearSeq) pendingWrites.delete(s);
      }
    }
    this._touchedCustomSlots.add(slot);
    this.customRecords.delete(slot);
    if (typeof indexedDB !== 'undefined') {
      await this._deleteDbRecord(STORE_NAME, slot);
    }
    return true;
  }

  _setGainSmooth(gainNode, value, ctx, timeConstant = 0.03) {
    if (!gainNode || !gainNode.gain) return;
    const safeVal = Number.isFinite(value) ? Math.max(0, value) : 0;
    if (ctx && typeof gainNode.gain.setTargetAtTime === 'function') {
      gainNode.gain.setTargetAtTime(safeVal, ctx.currentTime || 0, timeConstant);
    } else {
      gainNode.gain.value = safeVal;
    }
  }

  _ensureCarStereoNodes(ctx = this.ctx) {
    if (!ctx) return false;
    if (!this.carStereoLocalGain) {
      this.carStereoLocalGain = ctx.createGain();
      this.carStereoLocalGain.gain.value = this._carStereoActive ? this._carStereoLocalVolume : 0;
      this.carStereoLocalGain.connect(ctx.destination);
    }
    if (!this.carStereoTxGain) {
      this.carStereoTxGain = ctx.createGain();
      this.carStereoTxGain.gain.value = this._carStereoActive ? this._carStereoTransmitGain : 0;
    }
    if (!this.carStereoTxDest && typeof ctx.createMediaStreamDestination === 'function') {
      this.carStereoTxDest = ctx.createMediaStreamDestination();
      this.carStereoTxGain.connect(this.carStereoTxDest);
    }
    for (const dest of this._carStereoExternalDests) {
      try {
        this.carStereoTxGain.connect(dest);
      } catch {
        // ignore duplicate or incompatible destination errors
      }
    }
    return true;
  }

  _teardownCarStereoElement() {
    if (this._carStereoEl) {
      if (this._carStereoErrorHandler) {
        try {
          this._carStereoEl.removeEventListener?.('error', this._carStereoErrorHandler);
        } catch {
          // ignore
        }
        this._carStereoErrorHandler = null;
      }
      try {
        this._carStereoEl.pause?.();
      } catch {
        // ignore
      }
      try {
        this._carStereoEl.removeAttribute?.('src');
        this._carStereoEl.src = '';
        this._carStereoEl.load?.();
      } catch {
        // ignore
      }
      try {
        if (typeof this._carStereoEl.remove === 'function') this._carStereoEl.remove();
        else this._carStereoEl.parentNode?.removeChild?.(this._carStereoEl);
      } catch {
        // ignore
      }
      this._carStereoEl = null;
    }
    if (this._carStereoSourceNode) {
      try {
        this._carStereoSourceNode.disconnect?.();
      } catch {
        // ignore
      }
      this._carStereoSourceNode = null;
    }
    this._carStereoWiredCtx = null;
    if (this._carStereoObjectUrl) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(this._carStereoObjectUrl);
        } catch {
          // ignore
        }
      }
      this._carStereoObjectUrl = null;
    }
    this._carStereoPlaying = false;
  }

  _ensureCarStereoElement() {
    if (this._carStereoEl) return this._carStereoEl;
    if (
      !this.carStereoRecord?.blob ||
      typeof document === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return null;
    }
    const isVideo = Boolean(this.carStereoRecord.isVideo);
    const el = document.createElement(isVideo ? 'video' : 'audio');
    el.loop = true;
    el.muted = false;
    el.defaultMuted = false;
    el.volume = 1.0;
    el.preload = 'auto';
    if (isVideo) {
      el.playsInline = true;
      el.setAttribute?.('playsinline', '');
      el.setAttribute?.('webkit-playsinline', '');
      if (el.style) {
        Object.assign(el.style, {
          position: 'fixed',
          width: '1px',
          height: '1px',
          opacity: '0.001',
          pointerEvents: 'none',
          left: '-9999px',
          top: '-9999px',
        });
      }
    }
    this._carStereoObjectUrl = URL.createObjectURL(this.carStereoRecord.blob);
    el.src = this._carStereoObjectUrl;
    const onError = () => {
      if (this._carStereoEl !== el) return;
      this._carStereoPlaying = false;
      this._carStereoError = 'Could not play this Car Stereo file.';
    };
    this._carStereoErrorHandler = onError;
    el.addEventListener?.('error', onError);
    if (document.body?.appendChild) {
      document.body.appendChild(el);
    }
    this._carStereoEl = el;
    return el;
  }

  _wireCarStereoToContext() {
    const ctx = this.ctx;
    if (!ctx) return false;
    this._ensureCarStereoNodes(ctx);
    const el = this._ensureCarStereoElement();
    if (!el) return false;
    if (this._carStereoSourceNode && this._carStereoWiredCtx === ctx) return true;
    if (typeof ctx.createMediaElementSource !== 'function') return false;
    this._carStereoSourceNode = ctx.createMediaElementSource(el);
    this._carStereoWiredCtx = ctx;
    this._carStereoSourceNode.connect(this.carStereoLocalGain);
    this._carStereoSourceNode.connect(this.carStereoTxGain);
    return true;
  }

  getCarStereoOutputStream() {
    const ctx = this._ensureContext();
    if (!ctx) return null;
    this._ensureCarStereoNodes(ctx);
    if (this.carStereoRecord) {
      this._wireCarStereoToContext();
    }
    return this.carStereoTxDest ? this.carStereoTxDest.stream : null;
  }

  attachCarStereoDestination(destNode) {
    if (!destNode || typeof destNode !== 'object') return false;
    this._carStereoExternalDests.add(destNode);
    if (this.carStereoTxGain) {
      try {
        this.carStereoTxGain.connect(destNode);
      } catch {
        return false;
      }
    }
    return true;
  }

  _decodedAudioBufferHasPeak(decoded, threshold = 1e-4) {
    if (!decoded || typeof decoded.getChannelData !== 'function') return false;
    const chCount = Math.max(1, Number(decoded.numberOfChannels) || 1);
    for (let c = 0; c < chCount; c++) {
      let chData = null;
      try {
        chData = decoded.getChannelData(c);
      } catch {
        chData = null;
      }
      if (validateAudioPcmPeak(chData, threshold)) {
        return true;
      }
    }
    return false;
  }

  async _probeMediaHasAudio(file, { onStatus } = {}) {
    if (!file || (typeof file.size === 'number' && file.size <= 0)) {
      throw new Error('No audio or video file provided.');
    }
    const rawMime = typeof file.type === 'string' ? file.type.split(';')[0].trim().toLowerCase() : '';
    if (rawMime && (rawMime.startsWith('image/') || rawMime.startsWith('text/') || rawMime === 'application/pdf')) {
      throw new Error('Please choose an audio or video file.');
    }
    if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return true;
    }

    const isVideo = isVideoMediaFile(file);
    const el = document.createElement(isVideo ? 'video' : 'audio');
    el.muted = false;
    el.defaultMuted = false;
    el.volume = 1.0;
    el.preload = 'auto';
    if (isVideo) {
      el.playsInline = true;
      el.setAttribute?.('playsinline', '');
      el.setAttribute?.('webkit-playsinline', '');
      if (el.style) {
        Object.assign(el.style, {
          position: 'fixed',
          width: '1px',
          height: '1px',
          opacity: '0.001',
          pointerEvents: 'none',
          left: '-9999px',
          top: '-9999px',
        });
      }
    }
    if (document.body?.appendChild) {
      document.body.appendChild(el);
    }

    const url = URL.createObjectURL(file);
    el.src = url;

    let probeSrc = null;
    let probeAnalyser = null;
    let probeGain = null;
    let metaTimer = null;
    let onMeta = null;
    let onErr = null;
    let probeBuf = null;
    let ctx = null;
    let earlyPlayPromise = null;
    let earlyPlayBlocked = false;
    let earlyPlayError = null;
    let earlyPlaySettled = false;

    const hasAudioTracksApi = Boolean(el.audioTracks && typeof el.audioTracks.length === 'number');
    const hasMozAudioApi = typeof el.mozHasAudio === 'boolean';
    const needsElementPlayProbe = isVideo && !hasAudioTracksApi && !hasMozAudioApi;

    try {
      if (needsElementPlayProbe) {
        onStatus?.('Checking video audio track...');
        ctx = this._ensureContext();
        if (ctx && typeof ctx.createMediaElementSource === 'function') {
          if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
          }
          probeSrc = ctx.createMediaElementSource(el);
          probeGain = ctx.createGain();
          probeGain.gain.value = 0;
          probeGain.connect(ctx.destination);
          if (typeof ctx.createAnalyser === 'function') {
            probeAnalyser = ctx.createAnalyser();
            probeAnalyser.fftSize = 1024;
            probeBuf = new Float32Array(probeAnalyser.fftSize);
            probeSrc.connect(probeAnalyser);
            probeAnalyser.connect(probeGain);
          } else {
            probeSrc.connect(probeGain);
          }
          try {
            const p = typeof el.play === 'function' ? el.play() : null;
            if (p && typeof p.then === 'function') {
              earlyPlayPromise = p.then(
                () => {
                  earlyPlaySettled = true;
                },
                (err) => {
                  earlyPlaySettled = true;
                  if (err && err.name === 'NotAllowedError') {
                    earlyPlayBlocked = true;
                  } else {
                    earlyPlayError = err || new Error('Could not play this video.');
                  }
                }
              );
            } else {
              earlyPlaySettled = true;
            }
          } catch (err) {
            earlyPlaySettled = true;
            if (err && err.name === 'NotAllowedError') {
              earlyPlayBlocked = true;
            } else {
              earlyPlayError = err;
            }
          }
        }
      }

      await new Promise((resolve, reject) => {
        let done = false;
        onMeta = () => {
          if (done) return;
          done = true;
          resolve();
        };
        onErr = () => {
          if (done) return;
          done = true;
          reject(new Error('Could not read that media file — try an MP4, MOV, MP3, or WAV.'));
        };
        el.addEventListener?.('loadedmetadata', onMeta);
        el.addEventListener?.('error', onErr);
        metaTimer = setTimeout(() => {
          if (done) return;
          done = true;
          reject(new Error('Timed out reading that media file.'));
        }, 8000);
        if (Number(el.readyState) >= 1) {
          onMeta();
        }
      });

      if (el.audioTracks && typeof el.audioTracks.length === 'number') {
        if (el.audioTracks.length === 0) {
          throw new Error('No audio track found in this video (silent clip).');
        }
        return true;
      }

      if (!isVideo) {
        return true;
      }

      if (typeof el.mozHasAudio === 'boolean') {
        if (!el.mozHasAudio) {
          throw new Error('No audio track found in this video (silent clip).');
        }
        return true;
      }

      if (!ctx || typeof ctx.createMediaElementSource !== 'function') {
        return true;
      }

      if (earlyPlayPromise && !earlyPlaySettled) {
        await earlyPlayPromise;
      }
      if (earlyPlayError) {
        throw new Error('Could not read that video file — try an MP4, MOV, or M4A.');
      }
      const playBlocked = earlyPlayBlocked;

      if (playBlocked) {
        if (
          typeof file.arrayBuffer === 'function' &&
          typeof ctx.decodeAudioData === 'function' &&
          (typeof file.size !== 'number' || file.size <= 15 * 1024 * 1024)
        ) {
          try {
            const ab = await file.arrayBuffer();
            const decoded = await ctx.decodeAudioData(ab.slice(0));
            if (!this._decodedAudioBufferHasPeak(decoded)) {
              throw new Error('No audio track found in this video (silent clip).');
            }
            return true;
          } catch (err) {
            if (err && err.message === 'No audio track found in this video (silent clip).') {
              throw err;
            }
          }
        }
        throw new Error('Tap the Car Stereo upload button again to verify video audio.');
      }

      const checkProbeOnce = () => {
        if (typeof el.webkitAudioDecodedByteCount === 'number' && el.webkitAudioDecodedByteCount > 0) {
          return true;
        }
        if (probeAnalyser && probeBuf && typeof probeAnalyser.getFloatTimeDomainData === 'function') {
          probeAnalyser.getFloatTimeDomainData(probeBuf);
          if (validateAudioPcmPeak(probeBuf, 1e-4)) {
            return true;
          }
        }
        return false;
      };

      if (checkProbeOnce()) return true;

      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 50));
        if (checkProbeOnce()) return true;
        if (typeof el.webkitAudioDecodedByteCount === 'number' && el.webkitAudioDecodedByteCount === 0 && Number(el.currentTime) > 0.25) {
          throw new Error('No audio track found in this video (silent clip).');
        }
        if (el.ended) break;
      }

      if (typeof el.webkitAudioDecodedByteCount === 'number') {
        if (el.webkitAudioDecodedByteCount > 0) return true;
        throw new Error('No audio track found in this video (silent clip).');
      }

      if (ctx.state && ctx.state !== 'running') {
        if (
          typeof file.arrayBuffer === 'function' &&
          typeof ctx.decodeAudioData === 'function' &&
          (typeof file.size !== 'number' || file.size <= 15 * 1024 * 1024)
        ) {
          try {
            const ab = await file.arrayBuffer();
            const decoded = await ctx.decodeAudioData(ab.slice(0));
            if (!this._decodedAudioBufferHasPeak(decoded)) {
              throw new Error('No audio track found in this video (silent clip).');
            }
            return true;
          } catch (err) {
            if (err && err.message === 'No audio track found in this video (silent clip).') {
              throw err;
            }
          }
        }
        return true;
      }

      if (Number.isFinite(el.duration) && el.duration > 3) {
        try {
          el.currentTime = Math.min(el.duration * 0.25, 2.0);
        } catch {
          // ignore seek failure
        }
        await new Promise((r) => setTimeout(r, 300));
        if (checkProbeOnce()) return true;
      }

      throw new Error('No audio track found in this video (silent clip).');
    } finally {
      if (metaTimer) {
        clearTimeout(metaTimer);
        metaTimer = null;
      }
      if (onMeta) el.removeEventListener?.('loadedmetadata', onMeta);
      if (onErr) el.removeEventListener?.('error', onErr);
      try {
        probeSrc?.disconnect?.();
      } catch {
        // ignore
      }
      try {
        probeAnalyser?.disconnect?.();
      } catch {
        // ignore
      }
      try {
        probeGain?.disconnect?.();
      } catch {
        // ignore
      }
      try {
        el.pause?.();
      } catch {
        // ignore
      }
      try {
        el.removeAttribute?.('src');
        el.src = '';
        el.load?.();
      } catch {
        // ignore
      }
      try {
        if (typeof el.remove === 'function') el.remove();
        else el.parentNode?.removeChild?.(el);
      } catch {
        // ignore
      }
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }

  async _reconcileCarStereo(expectedSeq) {
    if (expectedSeq !== this._carStereoLoadSeq) return;
    if (this._carStereoNeedsReconcileSeq === expectedSeq) {
      this._carStereoNeedsReconcileSeq = 0;
    }
    for (const s of this._carStereoDbWrites) {
      if (s <= expectedSeq) this._carStereoDbWrites.delete(s);
    }
    if (typeof indexedDB === 'undefined') return;

    const isTouched = this._carStereoTouched;
    let target = null;
    if (isTouched) {
      target = this.carStereoRecord;
    } else if (this._carStereoBaseline.known) {
      target = this._carStereoBaseline.record;
      this.carStereoRecord = target ? { ...target } : null;
    } else {
      target = this.carStereoRecord;
    }

    if (expectedSeq !== this._carStereoLoadSeq) return;

    if (target && target.blob) {
      await this._writeDbRecord(CAR_STEREO_STORE_NAME, {
        id: target.id || CAR_STEREO_ACTIVE_ID,
        blob: target.blob,
        mimeType: target.mimeType,
        name: target.name,
        isVideo: Boolean(target.isVideo),
        size: Number(target.size) || 0,
        updatedAt: target.updatedAt || Date.now(),
      });
    } else {
      await this._deleteDbRecord(CAR_STEREO_STORE_NAME, CAR_STEREO_ACTIVE_ID);
    }

    if (
      expectedSeq === this._carStereoLoadSeq &&
      !this._carStereoTouched &&
      this._carStereoActiveProbes === 0 &&
      this.ctx &&
      this.carStereoRecord &&
      this._carStereoActive &&
      (!this._carStereoEl || this._carStereoEl.paused !== false)
    ) {
      this.setCarStereoPlayback({ active: true }).catch(() => {});
    }
  }

  async setCarStereoTrack(file, { onStatus } = {}) {
    if (!file || (typeof file.size === 'number' && file.size <= 0)) {
      throw new Error('No audio or video file provided.');
    }
    const ctx = this._ensureContext();
    if (ctx && ctx.state === 'suspended') {
      try {
        ctx.resume().catch(() => {});
      } catch {
        // ignore
      }
    }
    const seq = ++this._carStereoLoadSeq;
    this._carStereoActiveProbes++;
    onStatus?.('Checking track...');

    try {
      const isVideo = isVideoMediaFile(file);
      await this._probeMediaHasAudio(file, { onStatus });
      if (seq !== this._carStereoLoadSeq) {
        return this.getCarStereoInfo();
      }

      const name = String(file.name || (isVideo ? 'Video Track' : 'Audio Track')).trim().slice(0, 64) || 'Car Stereo Track';
      const mimeType = String(file.type || (isVideo ? 'video/mp4' : 'audio/mpeg')).split(';')[0].trim().toLowerCase();
      const record = {
        id: CAR_STEREO_ACTIVE_ID,
        blob: file,
        mimeType,
        name,
        isVideo,
        size: Number(file.size) || 0,
        updatedAt: Date.now(),
      };

      if (typeof indexedDB !== 'undefined') {
        this._carStereoDbWrites.add(seq);
        this._carStereoWriteStarted = true;
        const baselineOpts =
          !this._carStereoHydrated &&
          !this._carStereoTouched &&
          !this._carStereoBaseline.known
            ? {
                key: CAR_STEREO_ACTIVE_ID,
                onBaseline: (existing) => {
                  if (!this._carStereoTouched && !this._carStereoBaseline.known) {
                    this._carStereoBaseline = {
                      known: true,
                      record:
                        existing && existing.blob
                          ? {
                              id: CAR_STEREO_ACTIVE_ID,
                              blob: existing.blob,
                              mimeType: existing.mimeType || existing.blob.type || '',
                              name: existing.name || 'Car Stereo Track',
                              isVideo: Boolean(existing.isVideo),
                              size: Number(existing.size) || existing.blob.size || 0,
                              updatedAt: existing.updatedAt || Date.now(),
                            }
                          : null,
                    };
                  }
                },
              }
            : null;
        try {
          await this._writeDbRecord(CAR_STEREO_STORE_NAME, record, baselineOpts);
        } catch (dbErr) {
          this._carStereoDbWrites.delete(seq);
          if (
            this._carStereoNeedsReconcileSeq > 0 &&
            this._carStereoNeedsReconcileSeq === this._carStereoLoadSeq &&
            !this._carStereoTouched &&
            (this._carStereoHydrated || this._carStereoBaseline.known)
          ) {
            try {
              await this._reconcileCarStereo(this._carStereoLoadSeq);
            } catch {
              // best-effort reconciliation
            }
          } else if (
            !this._carStereoTouched &&
            !this.carStereoRecord &&
            this._carStereoBaseline.known &&
            this._carStereoBaseline.record &&
            this._carStereoBaseline.record.blob
          ) {
            this.carStereoRecord = { ...this._carStereoBaseline.record };
          }
          throw dbErr;
        }
      }
      if (seq !== this._carStereoLoadSeq) {
        if (
          this._carStereoNeedsReconcileSeq > 0 &&
          this._carStereoNeedsReconcileSeq === this._carStereoLoadSeq &&
          !this._carStereoTouched &&
          (this._carStereoHydrated || this._carStereoBaseline.known)
        ) {
          try {
            await this._reconcileCarStereo(this._carStereoLoadSeq);
          } catch {
            // best-effort reconciliation
          }
        }
        return this.getCarStereoInfo();
      }

      ++this._carStereoPlaySeq;
      this._teardownCarStereoElement();
      this._carStereoTouched = true;
      this._carStereoNeedsReconcileSeq = 0;
      this.carStereoRecord = record;
      for (const s of this._carStereoDbWrites) {
        if (s <= seq) this._carStereoDbWrites.delete(s);
      }
      this._carStereoError = null;
      this._carStereoAutoplayBlocked = false;

      if (this.ctx) {
        this._wireCarStereoToContext();
      }
      if (this._carStereoActive) {
        await this.setCarStereoPlayback({ active: true });
      }

      return {
        name: record.name,
        mimeType: record.mimeType,
        isVideo: record.isVideo,
        size: record.size,
        updatedAt: record.updatedAt,
      };
    } catch (err) {
      let hasPriorDbWrite = false;
      for (const s of this._carStereoDbWrites) {
        if (s < seq) {
          hasPriorDbWrite = true;
          break;
        }
      }
      if (hasPriorDbWrite && seq === this._carStereoLoadSeq && typeof indexedDB !== 'undefined') {
        const isTouched = this._carStereoTouched;
        const isHydrated = this._carStereoHydrated;
        const baselineKnown = this._carStereoBaseline.known;
        if (isTouched || baselineKnown || (isHydrated && !this._carStereoWriteStarted)) {
          try {
            await this._reconcileCarStereo(seq);
          } catch {
            // best-effort reconciliation; always surface original upload error
          }
        } else {
          this._carStereoNeedsReconcileSeq = seq;
        }
      }
      throw err;
    } finally {
      this._carStereoActiveProbes = Math.max(0, this._carStereoActiveProbes - 1);
      if (
        !this._carStereoTouched &&
        this._carStereoActiveProbes === 0 &&
        this.ctx &&
        this.carStereoRecord &&
        this._carStereoActive &&
        (!this._carStereoEl || this._carStereoEl.paused !== false)
      ) {
        this.setCarStereoPlayback({ active: true }).catch(() => {});
      }
    }
  }

  async clearCarStereoTrack() {
    this._carStereoTouched = true;
    this._carStereoNeedsReconcileSeq = 0;
    const clearSeq = ++this._carStereoLoadSeq;
    for (const s of this._carStereoDbWrites) {
      if (s < clearSeq) this._carStereoDbWrites.delete(s);
    }
    ++this._carStereoPlaySeq;
    this._carStereoActive = false;
    this._carStereoError = null;
    this._carStereoAutoplayBlocked = false;
    this.carStereoRecord = null;
    this._teardownCarStereoElement();
    if (this.ctx) {
      this._setGainSmooth(this.carStereoLocalGain, 0, this.ctx, 0.03);
      this._setGainSmooth(this.carStereoTxGain, 0, this.ctx, 0.03);
    }
    if (typeof indexedDB !== 'undefined') {
      await this._deleteDbRecord(CAR_STEREO_STORE_NAME, CAR_STEREO_ACTIVE_ID);
    }
    return true;
  }

  getCarStereoInfo() {
    const rec = this.carStereoRecord;
    return {
      hasTrack: Boolean(rec),
      name: rec ? rec.name : null,
      mimeType: rec ? rec.mimeType : null,
      isVideo: Boolean(rec?.isVideo),
      size: rec ? Number(rec.size) || 0 : 0,
      updatedAt: rec ? rec.updatedAt || null : null,
      playing: Boolean(this._carStereoPlaying && this._carStereoEl && this._carStereoEl.paused !== true),
      active: Boolean(this._carStereoActive),
      error: this._carStereoError || null,
    };
  }

  async setCarStereoPlayback({ active, localVolume, transmitGain } = {}) {
    const playSeq = ++this._carStereoPlaySeq;
    if (active !== undefined) {
      this._carStereoActive = Boolean(active);
    }
    if (localVolume !== undefined) {
      const lv = Number(localVolume);
      if (Number.isFinite(lv)) {
        this._carStereoLocalVolume = Math.max(0, Math.min(1, lv));
      }
    }
    if (transmitGain !== undefined) {
      const tg = Number(transmitGain);
      if (Number.isFinite(tg)) {
        this._carStereoTransmitGain = Math.max(0, Math.min(1.5, tg));
      }
    }

    if (this.ctx) {
      this._ensureCarStereoNodes(this.ctx);
      this._setGainSmooth(this.carStereoLocalGain, this._carStereoActive ? this._carStereoLocalVolume : 0, this.ctx, 0.03);
      this._setGainSmooth(this.carStereoTxGain, this._carStereoActive ? this._carStereoTransmitGain : 0, this.ctx, 0.03);
    }

    if (!this.carStereoRecord) {
      this._carStereoPlaying = false;
      return this.getCarStereoInfo();
    }

    if (this._carStereoActive) {
      const ctx = this._ensureContext();
      if (!ctx) {
        this._carStereoPlaying = false;
        return this.getCarStereoInfo();
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      this._ensureCarStereoNodes(ctx);
      this._setGainSmooth(this.carStereoLocalGain, this._carStereoLocalVolume, ctx, 0.03);
      this._setGainSmooth(this.carStereoTxGain, this._carStereoTransmitGain, ctx, 0.03);
      this._wireCarStereoToContext();
      const el = this._carStereoEl;

      if (el && el.paused !== false) {
        try {
          const playRes = typeof el.play === 'function' ? el.play() : null;
          if (playRes && typeof playRes.then === 'function') {
            await playRes;
          }
          if (playSeq !== this._carStereoPlaySeq || !this._carStereoActive || this._carStereoEl !== el) {
            if (!this._carStereoActive || this._carStereoEl !== el) {
              try {
                el.pause?.();
              } catch {
                // ignore
              }
              if (!this._carStereoActive || !this._carStereoEl || this._carStereoEl === el) {
                this._carStereoPlaying = false;
              }
            }
            return this.getCarStereoInfo();
          }
          this._carStereoPlaying = true;
          this._carStereoError = null;
          this._carStereoAutoplayBlocked = false;
        } catch (err) {
          if (
            playSeq !== this._carStereoPlaySeq ||
            !this._carStereoActive ||
            this._carStereoEl !== el ||
            err?.name === 'AbortError'
          ) {
            if (
              !this._carStereoActive ||
              !this._carStereoEl ||
              (this._carStereoEl === el && playSeq === this._carStereoPlaySeq)
            ) {
              this._carStereoPlaying = false;
            }
            return this.getCarStereoInfo();
          }
          this._carStereoPlaying = false;
          this._carStereoAutoplayBlocked = err?.name === 'NotAllowedError';
          this._carStereoError = this._carStereoAutoplayBlocked
            ? 'Tap anywhere to start Car Stereo playback.'
            : (err?.message || 'Car Stereo playback failed.');
        }
      } else if (el) {
        this._carStereoPlaying = true;
        this._carStereoError = null;
      }
    } else {
      if (this._carStereoEl) {
        try {
          this._carStereoEl.pause?.();
        } catch {
          // ignore
        }
      }
      this._carStereoPlaying = false;
    }

    return this.getCarStereoInfo();
  }

  getSavedSlotsSummary() {
    const summary = {};
    for (const slot of SOUND_SLOTS) {
      const rec = this.customRecords.get(slot);
      summary[slot] = rec
        ? {
            slot,
            hasCustom: true,
            saved: true,
            duration: rec.duration,
            label: rec.label,
            updatedAt: rec.updatedAt,
          }
        : {
            slot,
            hasCustom: false,
            saved: false,
            duration: 0,
            label: 'Built-in Arcade Synth',
            updatedAt: null,
          };
    }
    return summary;
  }
}
