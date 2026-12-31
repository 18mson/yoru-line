import { describe, expect, it } from 'vitest';
import {
  CollisionFeedback,
  FLASH_DURATION_S,
  SHAKE_DECAY_S,
  feedbackEnvelope,
  flashPeakFor,
  fovKickPeakFor,
  rumbleFor,
  shakePeakFor,
} from './collisionFeedback';

describe('game/collisionFeedback', () => {
  it('envelope mulai 1, membusuk kuadratik, nol setelah durasi', () => {
    expect(feedbackEnvelope(0, 0.4)).toBe(1);
    expect(feedbackEnvelope(0.2, 0.4)).toBeCloseTo(0.25, 9);
    expect(feedbackEnvelope(0.4, 0.4)).toBe(0);
    expect(feedbackEnvelope(1, 0.4)).toBe(0);
  });

  it('puncak getaran/FOV/flash meningkat sesuai jenis dan impact', () => {
    expect(shakePeakFor('scrape', 0, 0)).toBeLessThan(shakePeakFor('hit', 20));
    expect(shakePeakFor('hit', 20)).toBeLessThan(shakePeakFor('crash', 80));
    expect(shakePeakFor('crash', 35)).toBeCloseTo(0.55, 6);
    expect(shakePeakFor('crash', 90)).toBeCloseTo(1, 6);
    expect(fovKickPeakFor('scrape', 20)).toBe(0);
    expect(fovKickPeakFor('crash', 80)).toBeGreaterThan(fovKickPeakFor('hit', 20));
    expect(flashPeakFor('scrape', 3)).toBe(0);
    expect(flashPeakFor('crash', 90)).toBeGreaterThan(flashPeakFor('hit', 20));
  });

  it('rumble gamepad hanya untuk hit/crash, lebih kuat saat crash', () => {
    expect(rumbleFor('scrape', 4)).toBeNull();
    const hit = rumbleFor('hit', 20)!;
    const crash = rumbleFor('crash', 80)!;
    expect(crash.strong).toBeGreaterThan(hit.strong);
    expect(crash.durationMs).toBeGreaterThan(hit.durationMs);
  });

  it('trigger lalu update: getaran meredup dalam ~0,4 dtk dan hilang setelahnya', () => {
    const fb = new CollisionFeedback();
    fb.trigger('crash', 80);
    const first = fb.update(0);
    expect(first.shake).toBeCloseTo(shakePeakFor('crash', 80), 6);
    expect(first.flash).toBeGreaterThan(0);
    expect(first.fovKick).toBeGreaterThan(0);
    const mid = fb.update(0.2);
    expect(mid.shake).toBeGreaterThan(0);
    expect(mid.shake).toBeLessThan(first.shake);
    const after = fb.update(SHAKE_DECAY_S);
    expect(after.shake).toBe(0);
    expect(after.fovKick).toBe(0);
    expect(after.flash).toBe(0);
  });

  it('gesekan berulang tidak menumpuk melebihi puncak crash, dan reset membersihkan', () => {
    const fb = new CollisionFeedback();
    fb.trigger('crash', 80);
    const peak = fb.update(0).shake;
    for (let i = 0; i < 5; i++) {
      fb.trigger('scrape', 0, 30);
      expect(fb.update(0.12).shake).toBeLessThan(peak);
    }
    fb.reset();
    expect(fb.update(0).shake).toBe(0);
    expect(fb.update(0).flash).toBe(0);
    expect(FLASH_DURATION_S).toBeLessThan(SHAKE_DECAY_S);
  });
});
