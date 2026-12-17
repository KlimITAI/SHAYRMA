import { describe, expect, it } from 'vitest';
import { computeSafeMakeupGain } from './kitchenAudio';

function makeMockBuffer(peakAmplitude: number) {
  return {
    numberOfChannels: 2,
    getChannelData: (ch: number) =>
      new Float32Array(ch === 0 ? [0, peakAmplitude * 0.5, -peakAmplitude] : [0.02, -0.01]),
  };
}

describe('kitchenAudio loudness & anti-clipping', () => {
  it('boosts quiet notification audio while capping boost safely with limiter enabled', () => {
    const quietGain = computeSafeMakeupGain(makeMockBuffer(0.25), true);
    expect(quietGain).toBeGreaterThan(2.5);
    expect(quietGain).toBeLessThanOrEqual(3.8);

    const whisperGain = computeSafeMakeupGain(makeMockBuffer(0.05), true);
    expect(whisperGain).toBe(3.8);
  });

  it('keeps hot audio loud without extreme overdrive when limiter is active', () => {
    const hotGain = computeSafeMakeupGain(makeMockBuffer(0.95), true);
    expect(hotGain).toBeGreaterThan(1.4);
    expect(hotGain).toBeLessThan(1.8);
  });

  it('caps gain strictly below clipping ceiling when WebAudio limiter is unavailable', () => {
    const hotNoLimiter = computeSafeMakeupGain(makeMockBuffer(0.92), false);
    expect(hotNoLimiter).toBeCloseTo(1.0, 2);

    const quietNoLimiter = computeSafeMakeupGain(makeMockBuffer(0.2), false);
    expect(quietNoLimiter).toBe(1.5);
  });
});
