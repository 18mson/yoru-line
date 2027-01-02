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

describe('opsi suara mobil', () => {
  it('default suara nyala volume 70 dan bisa diubah lewat store', () => {
    expect(uiStore.getState().soundEnabled).toBe(true);
    expect(uiStore.getState().soundVolume).toBeCloseTo(0.7, 9);
    uiStore.getState().setSoundVolume(0.35);
    expect(uiStore.getState().soundVolume).toBeCloseTo(0.35, 9);
    uiStore.getState().setSoundVolume(2);
    expect(uiStore.getState().soundVolume).toBe(1);
    uiStore.getState().setSoundVolume(-1);
    expect(uiStore.getState().soundVolume).toBe(0);
    uiStore.getState().setSoundVolume(0.7);
    uiStore.getState().toggleSound();
    expect(uiStore.getState().soundEnabled).toBe(false);
    uiStore.getState().toggleSound();
    expect(uiStore.getState().soundEnabled).toBe(true);
  });
});

describe('toggle tetesan air mobil pemain (Fase 5.3)', () => {
  it('default nyala dan bisa dimatikan lewat store', () => {
    expect(uiStore.getState().playerDrops).toBe(true);
    uiStore.getState().togglePlayerDrops();
    expect(uiStore.getState().playerDrops).toBe(false);
    uiStore.getState().togglePlayerDrops();
    expect(uiStore.getState().playerDrops).toBe(true);
  });
});

describe('toggle serpihan & asap tabrakan (Fase 6.4)', () => {
  it('default nyala dan bisa dimatikan lewat store', () => {
    expect(uiStore.getState().collisionDebris).toBe(true);
    uiStore.getState().toggleCollisionDebris();
    expect(uiStore.getState().collisionDebris).toBe(false);
    uiStore.getState().toggleCollisionDebris();
    expect(uiStore.getState().collisionDebris).toBe(true);
  });
});

describe('toggle reaksi NPC terpental (Fase 6.5)', () => {
  it('default nyala dan bisa diubah lewat store', () => {
    expect(uiStore.getState().npcWreck).toBe(true);
    uiStore.getState().setNpcWreck(false);
    expect(uiStore.getState().npcWreck).toBe(false);
    uiStore.getState().setNpcWreck(true);
    expect(uiStore.getState().npcWreck).toBe(true);
  });
});

describe('toggle kerusakan visual (Fase 6.6)', () => {
  it('default nyala dan bisa diubah lewat store', () => {
    expect(uiStore.getState().collisionDamage).toBe(true);
    uiStore.getState().setCollisionDamage(false);
    expect(uiStore.getState().collisionDamage).toBe(false);
    uiStore.getState().setCollisionDamage(true);
    expect(uiStore.getState().collisionDamage).toBe(true);
  });
});

describe('preset dan pilihan manual pemain', () => {
  it('ganti preset tidak menimpa motion blur/bloom/hujan yang sudah diubah manual', () => {
    const s = uiStore.getState();
    try {
      s.setPreset('low');
      expect(uiStore.getState().motionBlur).toBe(false);
      expect(uiStore.getState().bloom).toBe(false);
      expect(uiStore.getState().rain).toBe(false);
      uiStore.getState().toggleBloom();
      expect(uiStore.getState().bloom).toBe(true);
      expect(uiStore.getState().manualOverrides.bloom).toBe(true);
      uiStore.getState().setPreset('high');
      expect(uiStore.getState().motionBlur).toBe(true);
      expect(uiStore.getState().bloom).toBe(true);
      expect(uiStore.getState().rain).toBe(true);
      uiStore.getState().toggleRain();
      uiStore.getState().setPreset('medium');
      expect(uiStore.getState().motionBlur).toBe(false);
      expect(uiStore.getState().bloom).toBe(true);
      expect(uiStore.getState().rain).toBe(false);
    } finally {
      uiStore.setState({
        preset: 'high',
        motionBlur: true,
        bloom: true,
        rain: true,
        manualOverrides: { motionBlur: false, bloom: false, rain: false },
      });
    }
  });
});

describe('toggle feedback tabrakan (Fase 6.2)', () => {
  it('siklus kamera berputar chase → dekat → kokpit → chase', () => {
    try {
      uiStore.setState({ cameraMode: 0 });
      uiStore.getState().toggleCamera();
      expect(uiStore.getState().cameraMode).toBe(1);
      uiStore.getState().toggleCamera();
      expect(uiStore.getState().cameraMode).toBe(2);
      uiStore.getState().toggleCamera();
      expect(uiStore.getState().cameraMode).toBe(0);
    } finally {
      uiStore.setState({ cameraMode: 0 });
    }
  });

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
