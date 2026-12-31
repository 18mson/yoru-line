import type { CollisionKind } from '../physics/protocol';
import {
  clamp01,
  collisionSound,
  damp,
  engineTone,
  roadNoise,
  tireSquealAmount,
  volumeGain,
  windNoise,
} from './audioMath';

export interface DriveAudioState {
  rpm: number;
  throttle: number;
  brake: number;
  handbrake: number;
  speedMs: number;
  slipFront: number;
  slipRear: number;
  slipRatio: number;
}

const ASSET_BASE = `${import.meta.env.BASE_URL}audio/`;
const ENGINE_URL = `${ASSET_BASE}engine_loop.wav`;
const TIRE_URL = `${ASSET_BASE}tire_squeal.wav`;
const SCRAPE_URL = `${ASSET_BASE}scrape_loop.wav`;
const CRASH_URL = `${ASSET_BASE}crash.mp3`;
const IMPACT_URL = `${ASSET_BASE}impact.mp3`;

const SMOOTH_ATTACK = 0.045;
const SMOOTH_ENGINE = 0.06;
const SMOOTH_SQUEAL = 0.055;
const SMOOTH_SCRAPE = 0.04;

const SCRAPE_DECAY_TAU = 0.16;
/** Pengali akhir one-shot tabrakan; diturunkan agar mesin tetap dominan. */
const IMPACT_GAIN = 0.36;
const CRASH_GAIN = 0.62;

function makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let seed = 0x1234567;
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = (seed / 0x100000000) * 2 - 1;
  }
  return buf;
}

/**
 * Suara mobil prosedural + sampel CC0:
 * mesin (loop OGA), decit ban, gesekan, benturan & kecelakaan (Freesound CC0),
 * plus noise jalan/angin/knalpot yang disintesis Web Audio.
 * AudioContext baru dibuat pada gestur pengguna pertama (kebijakan autoplay).
 */
export class CarAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private initPromise: Promise<void> | null = null;
  private enabled = true;
  private volume = 0.7;
  private readyCount = 0;
  private readonly expectedCount = 5;

  private buffers: {
    engine?: AudioBuffer;
    tire?: AudioBuffer;
    scrape?: AudioBuffer;
    crash?: AudioBuffer;
    impact?: AudioBuffer;
  } = {};
  private readonly prefetched = new Map<string, ArrayBuffer>();
  private preloadPromise: Promise<void> | null = null;

  private engineSource: AudioBufferSourceNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private subGain: GainNode | null = null;
  private exhaustFilter: BiquadFilterNode | null = null;
  private exhaustGain: GainNode | null = null;
  private roadFilter: BiquadFilterNode | null = null;
  private roadGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private squealSource: AudioBufferSourceNode | null = null;
  private squealGain: GainNode | null = null;
  private scrapeSource: AudioBufferSourceNode | null = null;
  private scrapeGain: GainNode | null = null;

  private oneShots = new Set<AudioBufferSourceNode>();
  private oneShotSerial = 0;
  private scrapePulse = 0;

  private sm = {
    master: 0,
    engineRate: 0.55,
    engineGain: 0,
    engineCutoff: 620,
    subFreq: 35 * 0.55,
    subGain: 0,
    exhaustFreq: 260,
    exhaustGain: 0,
    roadGain: 0,
    roadCutoff: 360,
    windGain: 0,
    windCutoff: 800,
    squeal: 0,
    squealRate: 1,
    scrape: 0,
  };

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.unlock();
    } else {
      this.sm.master = 0;
      if (this.master) this.master.gain.value = 0;
    }
  }

  setVolume(volume: number): void {
    this.volume = clamp01(volume);
  }

  /**
   * Unduh sampel audio lebih awal saat layar pemuatan (tanpa AudioContext,
   * karena browser baru mengizinkan audio setelah gestur pengguna pertama).
   */
  preload(onProgress?: (done: number, total: number) => void): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    const urls = [ENGINE_URL, TIRE_URL, SCRAPE_URL, CRASH_URL, IMPACT_URL];
    let done = 0;
    const report = (): void => {
      done++;
      onProgress?.(done, urls.length);
    };
    this.preloadPromise = Promise.all(urls.map(async (url) => {
      if (this.prefetched.has(url)) {
        report();
        return;
      }
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        this.prefetched.set(url, await res.arrayBuffer());
      } catch (err) {
        console.warn(`[audio] gagal memuat ${url}:`, err);
      }
      report();
    })).then(() => undefined);
    return this.preloadPromise;
  }

  /** Buat / lanjutkan AudioContext. Panggil dari dalam handler gestur pengguna. */
  unlock(): void {
    if (!this.enabled) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return;
    }
    if (this.initPromise) return;
    const AC = window.AudioContext
      ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      const ctx = new AC();
      this.ctx = ctx;
      this.initGraph(ctx);
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      this.initPromise = this.loadSamples(ctx).catch((err) => {
        console.warn('[audio] gagal memuat sebagian sampel:', err);
      });
    } catch (err) {
      console.warn('[audio] AudioContext tidak tersedia:', err);
      this.ctx = null;
      this.initPromise = null;
    }
  }

  private initGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 20;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    master.connect(comp);
    comp.connect(ctx.destination);
    this.master = master;

    const noise = makeNoiseBuffer(ctx);

    const startNoise = (offset: number): AudioBufferSourceNode => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      src.start(0, offset);
      return src;
    };

    // Knalpot: noise bandpass yang terbuka saat gas ditekan.
    this.exhaustFilter = ctx.createBiquadFilter();
    this.exhaustFilter.type = 'bandpass';
    this.exhaustFilter.frequency.value = 300;
    this.exhaustFilter.Q.value = 0.8;
    this.exhaustGain = ctx.createGain();
    this.exhaustGain.gain.value = 0;
    startNoise(0.13).connect(this.exhaustFilter);
    this.exhaustFilter.connect(this.exhaustGain);
    this.exhaustGain.connect(master);

    // Desir ban di aspal (lowpass noise).
    this.roadFilter = ctx.createBiquadFilter();
    this.roadFilter.type = 'lowpass';
    this.roadFilter.frequency.value = 400;
    this.roadFilter.Q.value = 0.4;
    this.roadGain = ctx.createGain();
    this.roadGain.gain.value = 0;
    startNoise(0.47).connect(this.roadFilter);
    this.roadFilter.connect(this.roadGain);
    this.roadGain.connect(master);

    // Angin kecepatan tinggi.
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 900;
    this.windFilter.Q.value = 0.55;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    startNoise(0.79).connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(master);

    // Sub osilator penguat getaran mesin (satu oktaf di bawah loop sampel).
    this.subOsc = ctx.createOscillator();
    this.subOsc.type = 'sawtooth';
    this.subOsc.frequency.value = 35 * 0.55;
    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 160;
    subFilter.Q.value = 0.5;
    this.subGain = ctx.createGain();
    this.subGain.gain.value = 0;
    this.subOsc.connect(subFilter);
    subFilter.connect(this.subGain);
    this.subGain.connect(master);
    this.subOsc.start();

    // Rantai mesin (sumber dibuat setelah buffer selesai di-decode).
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 620;
    this.engineFilter.Q.value = 0.7;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(master);

    // Decit ban & gesekan logam (loop, gain dikendalikan tiap frame).
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    this.squealGain.connect(master);
    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0;
    this.scrapeGain.connect(master);
  }

  private async loadSamples(ctx: AudioContext): Promise<void> {
    const fetchBuffer = async (url: string): Promise<AudioBuffer | undefined> => {
      try {
        let arr = this.prefetched.get(url);
        if (arr) {
          this.prefetched.delete(url);
        } else {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          arr = await res.arrayBuffer();
        }
        const buf = await ctx.decodeAudioData(arr);
        this.readyCount++;
        return buf;
      } catch (err) {
        console.warn(`[audio] lewati ${url}:`, err);
        return undefined;
      }
    };

    const [engine, tire, scrape, crash, impact] = await Promise.all([
      fetchBuffer(ENGINE_URL),
      fetchBuffer(TIRE_URL),
      fetchBuffer(SCRAPE_URL),
      fetchBuffer(CRASH_URL),
      fetchBuffer(IMPACT_URL),
    ]);
    this.buffers = { engine, tire, scrape, crash, impact };

    if (!this.ctx) return;
    if (engine) {
      const src = ctx.createBufferSource();
      src.buffer = engine;
      src.loop = true;
      src.connect(this.engineFilter!);
      src.start(0);
      this.engineSource = src;
    }
    if (tire) {
      const src = ctx.createBufferSource();
      src.buffer = tire;
      src.loop = true;
      src.connect(this.squealGain!);
      src.start(0);
      this.squealSource = src;
    }
    if (scrape) {
      const src = ctx.createBufferSource();
      src.buffer = scrape;
      src.loop = true;
      src.connect(this.scrapeGain!);
      src.start(0);
      this.scrapeSource = src;
    }
  }

  reset(): void {
    this.scrapePulse = 0;
    for (const src of this.oneShots) {
      try { src.stop(); } catch { /* sudah berhenti */ }
    }
    this.oneShots.clear();
  }

  /** Picu efek tabrakan dari event worker (scrape/hit/crash). */
  onCollision(kind: CollisionKind, impactKmh: number, slideKmh: number): void {
    const mix = collisionSound(kind, impactKmh, slideKmh);
    this.scrapePulse = Math.max(this.scrapePulse, mix.scrape);
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    if (mix.impact > 0.01 && this.buffers.impact) {
      const n = this.oneShotSerial++;
      const rate = 0.94 + (n % 3) * 0.05;
      this.playOneShot(this.buffers.impact, mix.impact * IMPACT_GAIN, now, rate);
    }
    if (mix.crash > 0.01 && this.buffers.crash) {
      this.playOneShot(this.buffers.crash, mix.crash * CRASH_GAIN, now, 1);
    }
  }

  private playOneShot(buffer: AudioBuffer, gainValue: number, when: number, rate: number): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    const dur = buffer.duration / rate;
    const g0 = Math.max(0, gainValue);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(g0, when + 0.006);
    if (dur > 0.1) {
      g.gain.setValueAtTime(g0, when + Math.max(0.02, dur - 0.08));
      g.gain.linearRampToValueAtTime(0, when + dur);
    }
    src.connect(g);
    g.connect(this.master);
    src.onended = () => {
      this.oneShots.delete(src);
      try { g.disconnect(); } catch { /* noop */ }
    };
    src.start(when);
    src.stop(when + dur + 0.02);
    this.oneShots.add(src);
  }

  /** Perbarui semua parameter suara dari state fisika (dipanggil tiap frame). */
  update(dt: number, state: DriveAudioState): void {
    const step = Math.max(0, Math.min(0.1, dt));
    const tone = engineTone(state.rpm, state.throttle);
    const road = roadNoise(state.speedMs);
    const wind = windNoise(state.speedMs);
    const squealTarget = tireSquealAmount({
      speedMs: state.speedMs,
      slipFront: state.slipFront,
      slipRear: state.slipRear,
      slipRatio: state.slipRatio,
      handbrake: state.handbrake,
    });
    // Rem keras dari kecepatan tinggi juga memicu decit singkat walau belum slip penuh.
    const brakeSqueal = state.brake > 0.5
      ? clamp01((Math.abs(state.speedMs) * 3.6 - 45) / 70) * 0.35
      : 0;
    const squeal = Math.max(squealTarget, brakeSqueal);

    this.scrapePulse *= Math.exp(-step / SCRAPE_DECAY_TAU);
    if (this.scrapePulse < 0.001) this.scrapePulse = 0;

    const sm = this.sm;
    sm.master = damp(sm.master, this.enabled ? volumeGain(this.volume) : 0, step, SMOOTH_ATTACK);
    sm.engineRate = damp(sm.engineRate, tone.rate, step, SMOOTH_ENGINE);
    sm.engineGain = damp(sm.engineGain, tone.gain, step, SMOOTH_ENGINE);
    sm.engineCutoff = damp(sm.engineCutoff, tone.cutoff, step, SMOOTH_ENGINE);
    sm.subFreq = damp(sm.subFreq, tone.subFreq, step, SMOOTH_ENGINE);
    sm.subGain = damp(sm.subGain, tone.subGain, step, SMOOTH_ENGINE);
    sm.exhaustFreq = damp(sm.exhaustFreq, tone.exhaustFreq, step, 0.08);
    sm.exhaustGain = damp(sm.exhaustGain, tone.exhaustGain, step, 0.08);
    sm.roadGain = damp(sm.roadGain, road.gain, step, 0.12);
    sm.roadCutoff = damp(sm.roadCutoff, road.cutoff, step, 0.12);
    sm.windGain = damp(sm.windGain, wind.gain, step, 0.15);
    sm.windCutoff = damp(sm.windCutoff, wind.cutoff, step, 0.15);
    sm.squeal = damp(sm.squeal, squeal * 0.34, step, SMOOTH_SQUEAL);
    sm.squealRate = damp(sm.squealRate, 0.88 + 0.22 * clamp01(Math.abs(state.speedMs) / 45), step, 0.1);
    sm.scrape = damp(sm.scrape, Math.min(0.42, this.scrapePulse * 0.42), step, SMOOTH_SCRAPE);

    if (!this.ctx) return;
    if (this.master) this.master.gain.value = sm.master;
    if (this.engineSource) this.engineSource.playbackRate.value = sm.engineRate;
    if (this.engineFilter) this.engineFilter.frequency.value = sm.engineCutoff;
    if (this.engineGain) this.engineGain.gain.value = sm.engineGain;
    if (this.subOsc) this.subOsc.frequency.value = sm.subFreq;
    if (this.subGain) this.subGain.gain.value = sm.subGain;
    if (this.exhaustFilter) this.exhaustFilter.frequency.value = sm.exhaustFreq;
    if (this.exhaustGain) this.exhaustGain.gain.value = sm.exhaustGain;
    if (this.roadFilter) this.roadFilter.frequency.value = sm.roadCutoff;
    if (this.roadGain) this.roadGain.gain.value = sm.roadGain;
    if (this.windFilter) this.windFilter.frequency.value = sm.windCutoff;
    if (this.windGain) this.windGain.gain.value = sm.windGain;
    if (this.squealSource) this.squealSource.playbackRate.value = sm.squealRate;
    if (this.squealGain) this.squealGain.gain.value = sm.squeal;
    if (this.scrapeSource) this.scrapeSource.playbackRate.value = 0.94 + (this.oneShotSerial % 5) * 0.03;
    if (this.scrapeGain) this.scrapeGain.gain.value = sm.scrape;
  }

  /** Ringkasan untuk overlay debug F3. */
  statusText(): string {
    const ctx = this.ctx;
    const state = !ctx
      ? 'mati'
      : ctx.state === 'suspended'
        ? 'tertunda'
        : this.readyCount >= this.expectedCount
          ? 'siap'
          : `memuat ${this.readyCount}/${this.expectedCount}`;
    return `mesin ${this.sm.engineRate.toFixed(2)}× | vol ${this.sm.master.toFixed(2)} | squeal ${this.sm.squeal.toFixed(2)} | scrape ${this.sm.scrape.toFixed(2)} | sfx ${this.oneShots.size} | ${state}`;
  }

  /** Untuk pengujian/inspeksi: jumlah buffer termuat dan status context. */
  get debugState(): { ctx: string; loaded: number; enabled: boolean; oneShots: number } {
    return {
      ctx: this.ctx ? this.ctx.state : 'none',
      loaded: this.readyCount,
      enabled: this.enabled,
      oneShots: this.oneShots.size,
    };
  }
}
