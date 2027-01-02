import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTutorialCompleted, setTutorialCompleted, TUTORIAL_STORAGE_KEY } from './tutorialStorage';

describe('tutorialStorage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('menyimpan dan membaca status selesai tutorial di localStorage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
    expect(isTutorialCompleted()).toBe(false);
    setTutorialCompleted(true);
    expect(store.get(TUTORIAL_STORAGE_KEY)).toBeTruthy();
    expect(isTutorialCompleted()).toBe(true);
  });

  it('aman saat localStorage rusak atau melempar error', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); },
    });
    expect(() => isTutorialCompleted()).not.toThrow();
    expect(isTutorialCompleted()).toBe(false);
    expect(() => setTutorialCompleted(true)).not.toThrow();
  });
});
