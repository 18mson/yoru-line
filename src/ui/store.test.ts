import { describe, expect, it } from 'vitest';
import { uiStore } from './store';

describe('opsi tembus NPC', () => {
  it('default tidak tembus dan bisa diubah lewat store', () => {
    expect(uiStore.getState().npcPassThrough).toBe(false);
    uiStore.getState().setNpcPassThrough(true);
    expect(uiStore.getState().npcPassThrough).toBe(true);
    uiStore.getState().setNpcPassThrough(false);
    expect(uiStore.getState().npcPassThrough).toBe(false);
  });
});
