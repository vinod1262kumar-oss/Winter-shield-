import type { WinterSceneKind, WinterSceneSoundEvent } from './sceneTypes';

export interface MinimalAudioParam {
  value: number;
  setValueAtTime(value: number, startTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
}

export interface MinimalAudioNode {
  connect(destination: MinimalAudioNode): MinimalAudioNode;
  disconnect(): void;
}

export interface MinimalGainNode extends MinimalAudioNode {
  gain: MinimalAudioParam;
}

export interface MinimalBiquadFilterNode extends MinimalAudioNode {
  type: BiquadFilterType;
  frequency: MinimalAudioParam;
  Q: MinimalAudioParam;
}

export interface MinimalOscillatorNode extends MinimalAudioNode {
  type: OscillatorType;
  frequency: MinimalAudioParam;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface MinimalBufferSourceNode extends MinimalAudioNode {
  buffer: AudioBuffer | null;
  loop: boolean;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface MinimalAudioContext {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly state: AudioContextState;
  readonly destination: MinimalAudioNode;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  close(): Promise<void>;
  createGain(): MinimalGainNode;
  createBiquadFilter(): MinimalBiquadFilterNode;
  createOscillator(): MinimalOscillatorNode;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBuffer;
  createBufferSource(): MinimalBufferSourceNode;
}

export type AudioContextFactory = () => MinimalAudioContext | null;

const MAX_MASTER_GAIN = 0.055;
const EVENT_COOLDOWN_MS: Record<WinterSceneSoundEvent, number> = {
  hockey_pass: 1400,
  hockey_goal: 2800,
  pond_bubble: 1700,
  meadow_graze: 1600,
  meadow_bloom: 3200,
};

function defaultAudioContextFactory(): MinimalAudioContext | null {
  if (typeof window === 'undefined') return null;
  const globalAudio = window as unknown as {
    AudioContext?: new () => MinimalAudioContext;
    webkitAudioContext?: new () => MinimalAudioContext;
  };
  const Ctor = globalAudio.AudioContext ?? globalAudio.webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

export type AudioStateListener = (activeHostId: string | null) => void;

export class WinterAudioCoordinator {
  private ctx: MinimalAudioContext | null = null;
  private masterGain: MinimalGainNode | null = null;
  private ambientSource: MinimalBufferSourceNode | null = null;
  private ambientGain: MinimalGainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private activeHostId: string | null = null;
  private activeScene: WinterSceneKind | null = null;
  private lastEventAt: Partial<Record<WinterSceneSoundEvent, number>> = {};
  private listeners = new Set<AudioStateListener>();
  private readonly contextFactory: AudioContextFactory;
  private readonly nowFn: () => number;

  constructor(
    contextFactory: AudioContextFactory = defaultAudioContextFactory,
    nowFn: () => number = () => Date.now(),
  ) {
    this.contextFactory = contextFactory;
    this.nowFn = nowFn;
  }

  public subscribe(listener: AudioStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.activeHostId);
    }
  }

  public getActiveHostId(): string | null {
    return this.activeHostId;
  }

  public getActiveScene(): WinterSceneKind | null {
    return this.activeScene;
  }

  public hasAudioContext(): boolean {
    return this.ctx !== null;
  }

  private ensureContext(): MinimalAudioContext | null {
    if (!this.ctx) {
      const created = this.contextFactory();
      if (!created) return null;
      this.ctx = created;
      this.masterGain = created.createGain();
      this.masterGain.gain.setValueAtTime(MAX_MASTER_GAIN, created.currentTime);
      this.masterGain.connect(created.destination);
    }
    return this.ctx;
  }

  private ensureNoiseBuffer(ctx: MinimalAudioContext): AudioBuffer | null {
    if (this.noiseBuffer) return this.noiseBuffer;
    try {
      const length = Math.max(1024, Math.floor(ctx.sampleRate * 2));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < length; i += 1) {
        const white = Math.random() * 2 - 1;
        // Softened brown/pink-ish noise to avoid harsh hiss
        lastOut = (lastOut + 0.04 * white) / 1.04;
        data[i] = Math.max(-1, Math.min(1, lastOut * 2.4));
      }
      this.noiseBuffer = buffer;
      return buffer;
    } catch {
      return null;
    }
  }

  private stopAmbientBed(): void {
    if (this.ambientSource) {
      try {
        this.ambientSource.stop();
        this.ambientSource.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this.ambientSource = null;
    }
    if (this.ambientGain) {
      try {
        this.ambientGain.disconnect();
      } catch {
        // Ignore disconnect error
      }
      this.ambientGain = null;
    }
  }

  private startAmbientBed(ctx: MinimalAudioContext, scene: WinterSceneKind): void {
    this.stopAmbientBed();
    if (!this.masterGain) return;
    const buffer = this.ensureNoiseBuffer(ctx);
    if (!buffer) return;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    const bedGain = ctx.createGain();
    const t = ctx.currentTime;

    if (scene === 'pond') {
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(260, t);
      filter.Q.setValueAtTime(0.8, t);
      bedGain.gain.setValueAtTime(0.0001, t);
      bedGain.gain.linearRampToValueAtTime(0.42, t + 0.35);
    } else if (scene === 'meadow') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(420, t);
      filter.Q.setValueAtTime(0.7, t);
      bedGain.gain.setValueAtTime(0.0001, t);
      bedGain.gain.linearRampToValueAtTime(0.28, t + 0.35);
    } else {
      // Ice hockey: subtle crisp arena air shimmer
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(900, t);
      filter.Q.setValueAtTime(0.6, t);
      bedGain.gain.setValueAtTime(0.0001, t);
      bedGain.gain.linearRampToValueAtTime(0.18, t + 0.35);
    }

    source.connect(filter);
    filter.connect(bedGain);
    bedGain.connect(this.masterGain);
    source.start(t);

    this.ambientSource = source;
    this.ambientGain = bedGain;
  }

  /**
   * Call only from an explicit user interaction (button click/key activation).
   */
  public activateHost(hostId: string, scene: WinterSceneKind): boolean {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return false;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore resume rejection if browser restricts audio
      });
    }

    const t = ctx.currentTime;
    this.masterGain.gain.setValueAtTime(MAX_MASTER_GAIN, t);
    this.activeHostId = hostId;
    this.activeScene = scene;
    this.startAmbientBed(ctx, scene);
    this.notify();
    return true;
  }

  public syncSceneForActiveHost(hostId: string, scene: WinterSceneKind): void {
    if (this.activeHostId !== hostId || !this.ctx) return;
    if (this.activeScene === scene) return;
    this.activeScene = scene;
    this.startAmbientBed(this.ctx, scene);
  }

  public stopHost(hostId: string): void {
    if (this.activeHostId !== hostId) return;
    this.stopAll();
  }

  public stopAll(): void {
    const wasActive = this.activeHostId !== null;
    this.activeHostId = null;
    this.activeScene = null;
    this.stopAmbientBed();

    if (this.ctx && this.masterGain) {
      const t = this.ctx.currentTime;
      try {
        this.masterGain.gain.linearRampToValueAtTime(0, t + 0.04);
      } catch {
        // Ignore ramp error
      }
      if (this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {
          // Ignore suspend error
        });
      }
    }

    if (wasActive) {
      this.notify();
    }
  }

  public triggerEvent(hostId: string, event: WinterSceneSoundEvent): void {
    if (this.activeHostId !== hostId || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') return;

    const now = this.nowFn();
    const minCooldown = EVENT_COOLDOWN_MS[event];
    const lastTime = this.lastEventAt[event] ?? 0;
    if (now - lastTime < minCooldown) return;
    this.lastEventAt[event] = now;

    const ctx = this.ctx;
    const t = ctx.currentTime;

    if (event === 'pond_bubble') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(360, t);
      osc.frequency.exponentialRampToValueAtTime(710, t + 0.075);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.28, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.09);
      return;
    }

    if (event === 'hockey_pass') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.exponentialRampToValueAtTime(110, t + 0.045);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.22, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.06);
      return;
    }

    if (event === 'hockey_goal') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, t);
      osc.frequency.setValueAtTime(659.25, t + 0.09);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.24, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.26);
      return;
    }

    if (event === 'meadow_graze') {
      const buffer = this.ensureNoiseBuffer(ctx);
      if (!buffer) return;
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      src.buffer = buffer;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1150, t);
      filter.Q.setValueAtTime(1.1, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.3, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.12);
      return;
    }

    if (event === 'meadow_bloom') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, t);
      osc.frequency.exponentialRampToValueAtTime(783.99, t + 0.11);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.16, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.17);
    }
  }

  public dispose(): void {
    this.stopAll();
    if (this.ctx) {
      const closing = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
      void closing.close().catch(() => {
        // Ignore close errors
      });
    }
  }
}

export const winterAudio = new WinterAudioCoordinator();
