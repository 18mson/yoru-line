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

describe('toggle feedback tabrakan (Fase 6.2)', () => {
  it('shake dan flash default nyala dan bisa dimatikan terpisah', () => {
    expect(uiStore.getState().cameraShake).toBe(true);
    expect(uiStore.getState().cameraFlash).toBe(true);
    uiStore.getState().toggleCameraShake();
    expect(uiStore.getState().cameraShake).toBe(false);
    expect(uiStore.getState().cameraFlash).toBe(true);
    uiStore.getState().toggleCameraShake();
    uiStore.getState().toggleCameraFlash();
    expect(uiStore.getState().cameraFlash).toBe(false);
    uiStore.getState().toggleCameraFlash();
  });
});
