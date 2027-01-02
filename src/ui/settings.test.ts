import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyPresetFeatures,
  parsePlayerSettings,
  serializePlayerSettings,
  SETTINGS_STORAGE_KEY,
} from './settings';

describe('render/pengaturan pemain', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('parse mengembalikan default untuk data kosong/rusak dan menjaga rentang', () => {
    expect(parsePlayerSettings(null)).toEqual({
      preset: 'high',
      motionBlur: true,
      bloom: true,
      rain: true,
      cameraShake: true,
      soundEnabled: true,
      soundVolume: 0.7,
      auto: false,
      autoConfigured: false,
      trafficSame: 36,
      trafficOpp: 4,
      manualOverrides: { motionBlur: false, bloom: false, rain: false },
    });
    expect(parsePlayerSettings('{rusak')).toEqual(parsePlayerSettings(null));
    const parsed = parsePlayerSettings(JSON.stringify({
      preset: 'low',
      motionBlur: false,
      bloom: 'x',
      rain: false,
      cameraShake: false,
      soundEnabled: false,
      soundVolume: 2,
      trafficSame: 100,
      trafficOpp: -3,
      manualOverrides: { bloom: true },
    }));
    expect(parsed.preset).toBe('low');
    expect(parsed.motionBlur).toBe(false);
    expect(parsed.bloom).toBe(true);
    expect(parsed.cameraShake).toBe(false);
    expect(parsed.soundVolume).toBe(1);
    expect(parsed.trafficSame).toBe(36);
    expect(parsed.trafficOpp).toBe(0);
    expect(parsed.manualOverrides).toEqual({ motionBlur: false, bloom: true, rain: false });
    expect(parsePlayerSettings(JSON.stringify({ auto: true }))).toMatchObject({
      auto: false,
      autoConfigured: false,
    });
    expect(parsePlayerSettings(JSON.stringify({ auto: true, autoConfigured: true }))).toMatchObject({
      auto: true,
      autoConfigured: true,
    });
  });

  it('serialize dapat dibaca kembali', () => {
    const settings = parsePlayerSettings(null);
    settings.preset = 'medium';
    settings.bloom = false;
    settings.manualOverrides.bloom = true;
    expect(parsePlayerSettings(serializePlayerSettings(settings))).toEqual(settings);
  });

  it('preset mengikuti fitur bawaan kecuali pilihan manual pemain', () => {
    const current = { motionBlur: true, bloom: true, rain: true };
    expect(applyPresetFeatures('low', current, { motionBlur: false, bloom: false, rain: false }))
      .toEqual({ motionBlur: false, bloom: false, rain: false });
    expect(applyPresetFeatures('medium', current, { motionBlur: false, bloom: false, rain: false }))
      .toEqual({ motionBlur: false, bloom: true, rain: true });
    expect(applyPresetFeatures('low', { motionBlur: false, bloom: true, rain: false }, { motionBlur: false, bloom: true, rain: true }))
      .toEqual({ motionBlur: false, bloom: true, rain: false });
  });

  it('store menyimpan pengaturan pemain ke localStorage saat berubah', async () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
    });
    vi.resetModules();
    const { uiStore } = await import('./store');
    uiStore.getState().toggleSound();
    const saved = JSON.parse(data.get(SETTINGS_STORAGE_KEY) ?? '{}') as { soundEnabled?: boolean };
    expect(saved.soundEnabled).toBe(false);
  });

  it('store tetap jalan saat localStorage melempar error', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); },
    });
    vi.resetModules();
    const { uiStore } = await import('./store');
    expect(uiStore.getState().preset).toBe('high');
    expect(() => uiStore.getState().toggleSound()).not.toThrow();
    expect(uiStore.getState().soundEnabled).toBe(false);
  });

  it('store menerapkan pengaturan localStorage saat startup', async () => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => key === SETTINGS_STORAGE_KEY
        ? serializePlayerSettings({
          preset: 'low',
          motionBlur: false,
          bloom: true,
          rain: false,
          cameraShake: false,
          soundEnabled: false,
          soundVolume: 0.25,
          auto: true,
          autoConfigured: true,
          trafficSame: 6,
          trafficOpp: 2,
          manualOverrides: { motionBlur: false, bloom: true, rain: false },
        })
        : null,
      setItem: () => {},
    });
    vi.resetModules();
    const { uiStore } = await import('./store');
    const s = uiStore.getState();
    expect(s.preset).toBe('low');
    expect(s.tuning.auto).toBe(true);
    expect(s.motionBlur).toBe(false);
    expect(s.bloom).toBe(true);
    expect(s.rain).toBe(false);
    expect(s.cameraShake).toBe(false);
    expect(s.soundEnabled).toBe(false);
    expect(s.soundVolume).toBeCloseTo(0.25, 9);
    expect(s.trafficSame).toBe(6);
    expect(s.trafficOpp).toBe(2);
    expect(s.manualOverrides.bloom).toBe(true);
  });
});
