import kitchenOrderSoundUrl from '../assets/audio/kitchen-order-notify.mp3';

let sharedAudioCtx: AudioContext | null = null;
let cachedBuffer: AudioBuffer | null = null;
let decodePromise: Promise<AudioBuffer | null> | null = null;
let cachedHtmlAudio: HTMLAudioElement | null = null;
let didWarmSilentUnlock = false;
let didWarmHtmlAudio = false;

export interface AudioBufferLike {
  numberOfChannels: number;
  getChannelData: (channel: number) => Float32Array;
}

/**
 * Computes safe preamp makeup gain from true sample peak so quiet clips are boosted cleanly without clipping.
 */
export function computeSafeMakeupGain(buffer: AudioBufferLike, hasLimiter: boolean): number {
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) {
      const abs = Math.abs(data[i]);
      if (abs > peak) {
        peak = abs;
      }
    }
  }

  if (peak < 0.001) {
    return 1;
  }

  const normalizedGain = 0.92 / peak;
  if (!hasLimiter) {
    return Math.min(1.5, normalizedGain);
  }

  // Gentle +4.3 dB lift feeding into the brickwall soft limiter keeps volume loud and distortion-free.
  return Math.min(3.8, Math.max(1.0, normalizedGain * 1.65));
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

function ensureHtmlAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!cachedHtmlAudio) {
    const el = new Audio(kitchenOrderSoundUrl);
    el.preload = 'auto';
    el.volume = 1;
    cachedHtmlAudio = el;
  }
  return cachedHtmlAudio;
}

async function decodeKitchenSound(ctx: AudioContext): Promise<AudioBuffer | null> {
  if (cachedBuffer) return cachedBuffer;
  if (!decodePromise) {
    decodePromise = (async () => {
      try {
        const res = await fetch(kitchenOrderSoundUrl);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        cachedBuffer = decoded;
        return decoded;
      } catch {
        return null;
      } finally {
        if (!cachedBuffer) {
          decodePromise = null;
        }
      }
    })();
  }
  return decodePromise;
}

function playDecodedBufferCleanly(ctx: AudioContext, buffer: AudioBuffer): void {
  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const hasLimiter = typeof ctx.createDynamicsCompressor === 'function';
  const preamp = ctx.createGain();
  preamp.gain.setValueAtTime(computeSafeMakeupGain(buffer, hasLimiter), ctx.currentTime);

  if (hasLimiter) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.setValueAtTime(-5, ctx.currentTime);
    limiter.knee.setValueAtTime(6, ctx.currentTime);
    limiter.ratio.setValueAtTime(12, ctx.currentTime);
    limiter.attack.setValueAtTime(0.002, ctx.currentTime);
    limiter.release.setValueAtTime(0.14, ctx.currentTime);

    const masterCeiling = ctx.createGain();
    masterCeiling.gain.setValueAtTime(0.95, ctx.currentTime);

    source.connect(preamp);
    preamp.connect(limiter);
    limiter.connect(masterCeiling);
    masterCeiling.connect(ctx.destination);
  } else {
    source.connect(preamp);
    preamp.connect(ctx.destination);
  }

  source.start(0);
}

async function playHtmlAudioFallback(): Promise<boolean> {
  const baseEl = ensureHtmlAudio();
  if (!baseEl) return false;
  try {
    const target = baseEl.paused ? baseEl : new Audio(kitchenOrderSoundUrl);
    target.volume = 1;
    target.currentTime = 0;
    await target.play();
    return true;
  } catch {
    return false;
  }
}

function playSynthBellFallback(ctx: AudioContext): boolean {
  try {
    const now = ctx.currentTime;
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.85, now);

    const targetNode: AudioNode =
      typeof ctx.createDynamicsCompressor === 'function'
        ? (() => {
            const limiter = ctx.createDynamicsCompressor();
            limiter.threshold.setValueAtTime(-6, now);
            limiter.knee.setValueAtTime(6, now);
            limiter.ratio.setValueAtTime(12, now);
            limiter.connect(masterGain);
            masterGain.connect(ctx.destination);
            return limiter;
          })()
        : (() => {
            masterGain.connect(ctx.destination);
            return masterGain;
          })();

    const tones = [
      { freq: 880, start: 0, duration: 0.16 },
      { freq: 1174.66, start: 0.16, duration: 0.24 },
      { freq: 1318.51, start: 0.34, duration: 0.32 },
    ];

    for (const tone of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(tone.freq, now + tone.start);

      gain.gain.setValueAtTime(0.001, now + tone.start);
      gain.gain.exponentialRampToValueAtTime(0.4, now + tone.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + tone.start + tone.duration);

      osc.connect(gain);
      gain.connect(targetNode);
      osc.start(now + tone.start);
      osc.stop(now + tone.start + tone.duration + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

export function isKitchenAudioUnlocked(): boolean {
  return sharedAudioCtx?.state === 'running' || didWarmHtmlAudio;
}

/**
 * Preloads and decodes the kitchen notification audio so incoming orders chime with zero delay.
 */
export async function preloadKitchenAudio(): Promise<void> {
  ensureHtmlAudio();
  const ctx = getAudioContext();
  if (ctx) {
    await decodeKitchenSound(ctx);
  }
}

/**
 * Unlocks Web Audio on user interaction so incoming online orders always play automatically.
 */
export async function unlockKitchenAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  const htmlAudio = ensureHtmlAudio();
  let unlockedAny = false;

  if (htmlAudio && !didWarmHtmlAudio) {
    try {
      const prevMuted = htmlAudio.muted;
      htmlAudio.muted = true;
      await htmlAudio.play();
      htmlAudio.pause();
      htmlAudio.currentTime = 0;
      htmlAudio.muted = prevMuted;
      didWarmHtmlAudio = true;
      unlockedAny = true;
    } catch {
      // Ignore autoplay errors if HTMLAudio cannot unlock yet
    }
  }

  if (!ctx) return unlockedAny;

  try {
    // Call resume() synchronously inside the gesture handler before awaiting anything.
    const resumePromise = ctx.state === 'suspended' ? ctx.resume() : null;
    if (resumePromise) {
      await resumePromise;
    }
    if (ctx.state === 'running') {
      if (!didWarmSilentUnlock) {
        didWarmSilentUnlock = true;
        const silent = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
      }
      void decodeKitchenSound(ctx);
      return true;
    }
  } catch {
    // Ignore autoplay resume errors until next user gesture
  }
  return unlockedAny || didWarmHtmlAudio;
}

/**
 * Plays the custom kitchen notification MP3 loudly without clipping, falling back cleanly if needed.
 */
export async function playKitchenOrderChime(): Promise<boolean> {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }

    if (ctx && ctx.state === 'running') {
      const buffer = cachedBuffer || (await decodeKitchenSound(ctx));
      if (buffer) {
        playDecodedBufferCleanly(ctx, buffer);
        return true;
      }
    }

    if (await playHtmlAudioFallback()) {
      return true;
    }

    if (ctx && ctx.state === 'running') {
      return playSynthBellFallback(ctx);
    }

    return false;
  } catch {
    return false;
  }
}
