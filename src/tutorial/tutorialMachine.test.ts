import { describe, expect, it } from 'vitest';
import type { Input } from '../physics/car';
import { TutorialMachine, type TutorialSnapshot } from './tutorialMachine';
import { TUTORIAL_STEP_THRESHOLDS } from './tutorialSteps';

const IDLE: Input = { thr: 0, brk: 0, steer: 0, hand: 0 };

function snap(overrides: Partial<TutorialSnapshot> = {}): TutorialSnapshot {
  return {
    dt: 1 / 60,
    speedKmh: 75,
    playerS: 100,
    playerD: 6.325,
    leadNpcGapM: null,
    hornNpcMoved: false,
    gear: 2,
    rpm: 4000,
    nearMisses: 0,
    horn: false,
    autoMode: false,
    input: IDLE,
    device: 'keyboard',
    ...overrides,
  };
}

function advanceThroughSteps1To3(m: TutorialMachine, autoMode = false): void {
  m.start(autoMode);
  expect(m.currentStep.id).toBe('gas');
  expect(m.currentPhase).toBe('card');
  m.confirmCard();
  m.tick(snap({ speedKmh: 62, input: { ...IDLE, thr: 1 }, autoMode }));
  expect(m.currentStep.id).toBe('steer');
  m.tick(snap({ playerD: TUTORIAL_STEP_THRESHOLDS.steerLeftMinD + 0.1, input: { ...IDLE, steer: 1 }, autoMode }));
  m.tick(snap({ playerD: TUTORIAL_STEP_THRESHOLDS.steerRightMaxD - 0.1, input: { ...IDLE, steer: -1 }, autoMode }));
  expect(m.currentStep.id).toBe('brake');
  m.tick(snap({ leadNpcGapM: 32, autoMode }));
  for (let i = 0; i < 20; i++) m.tick(snap({ leadNpcGapM: 31, autoMode }));
  expect(m.currentPhase).toBe('waitAction');
  m.tick(snap({ leadNpcGapM: 31, input: { ...IDLE, brk: 1 }, autoMode }));
  m.tick(snap({ speedKmh: 45, leadNpcGapM: 18, input: { ...IDLE, brk: 1 }, autoMode }));
}

describe('TutorialMachine (langkah 1-7 + kartu opsional)', () => {
  it('transisi penuh langkah 1..7 sampai kartu opsional transmisi dan selesai (Manual)', () => {
    const m = new TutorialMachine();
    advanceThroughSteps1To3(m, false);

    // Langkah 4: menyalip
    expect(m.currentStep.id).toBe('overtake');
    expect(m.currentPhase).toBe('approach');
    m.tick(snap({ leadNpcGapM: 35 }));
    expect(m.currentPhase).toBe('enteringFreeze');
    for (let i = 0; i < 20; i++) m.tick(snap({ leadNpcGapM: 34 }));
    expect(m.currentPhase).toBe('waitAction');

    // Tombol selain D diabaikan
    const wrongSteer = m.tick(snap({ leadNpcGapM: 34, input: { ...IDLE, thr: 1, steer: 1 } }));
    expect(wrongSteer.freeze).toBe(true);
    expect(wrongSteer.effectiveInput).toEqual(IDLE);

    // D ditekan -> cairkan dan pindah ke lajur kanan
    const rightSteer = m.tick(snap({ leadNpcGapM: 34, input: { ...IDLE, steer: -1 } }));
    expect(rightSteer.freeze).toBe(false);
    expect(m.currentPhase).toBe('active');
    m.tick(snap({ playerD: TUTORIAL_STEP_THRESHOLDS.overtakeRightMaxD - 0.1, leadNpcGapM: 12, input: { ...IDLE, steer: -1 } }));

    // Langkah 5: near miss dan combo (masuk slowmo -> kartu)
    expect(m.currentStep.id).toBe('nearmiss');
    for (let i = 0; i < 20; i++) m.tick(snap());
    expect(m.currentPhase).toBe('card');
    expect(m.getView().showCard).toBe(true);
    m.confirmCard();
    expect(m.currentPhase).toBe('active');
    m.tick(snap({ leadNpcGapM: 40, nearMisses: 0 }));
    m.tick(snap({ leadNpcGapM: 15, nearMisses: 1 }));

    // Langkah 6: klakson
    expect(m.currentStep.id).toBe('horn');
    expect(m.currentPhase).toBe('approach');
    m.tick(snap({ leadNpcGapM: 29 }));
    for (let i = 0; i < 20; i++) m.tick(snap({ leadNpcGapM: 28 }));
    expect(m.currentPhase).toBe('waitAction');
    const noHorn = m.tick(snap({ leadNpcGapM: 28, input: { ...IDLE, thr: 1 } }));
    expect(noHorn.freeze).toBe(true);
    expect(noHorn.effectiveHorn).toBe(false);

    // Tekan F -> cairkan & bunyikan klakson, lalu mobil minggir -> selesai langkah 6
    const hornCmd = m.tick(snap({ leadNpcGapM: 28, horn: true }));
    expect(hornCmd.freeze).toBe(false);
    expect(hornCmd.effectiveHorn).toBe(true);
    m.tick(snap({ leadNpcGapM: 25, horn: false, hornNpcMoved: true }));

    // Langkah 7: gigi manual (freeze saat lampu shift, E lalu Q)
    expect(m.currentStep.id).toBe('manualGear');
    expect(m.currentPhase).toBe('approach');
    m.tick(snap({ gear: 2, rpm: 6850 }));
    for (let i = 0; i < 20; i++) m.tick(snap({ gear: 2, rpm: 6850 }));
    expect(m.currentPhase).toBe('waitAction');
    // Q sebelum E ditolak
    expect(m.handleShiftInput(-1, 2)).toBe(false);
    // E diterima dan mencairkan
    expect(m.handleShiftInput(1, 2)).toBe(true);
    expect(m.currentPhase).toBe('active');
    expect(m.getView().highlightKey).toBe('shiftDown');
    // Q menurunkan gigi -> masuk kartu opsional transmisi
    m.tick(snap({ gear: 2, rpm: 5500 }));

    expect(m.currentStep.id).toBe('transmission');
    expect(m.currentPhase).toBe('card');
    expect(m.getView().showTransmissionCard).toBe(true);
    expect(m.getView().showCard).toBe(false);
    expect(m.getView().transmissionAuto).toBe(false);

    // Lanjutkan tanpa mengubah mode -> tutorial selesai
    expect(m.confirmCard()).toBe(true);
    expect(m.currentPhase).toBe('done');
    expect(m.isActive).toBe(false);
  });

  it('langkah 7 dan kartu opsional dilewati jika pemain sudah memakai Otomatis', () => {
    const m = new TutorialMachine();
    advanceThroughSteps1To3(m, true);
    expect(m.currentStep.id).toBe('overtake');

    m.tick(snap({ leadNpcGapM: 35, autoMode: true }));
    for (let i = 0; i < 20; i++) m.tick(snap({ leadNpcGapM: 34, autoMode: true }));
    m.tick(snap({ leadNpcGapM: 34, input: { ...IDLE, steer: -1 }, autoMode: true }));
    m.tick(snap({ playerD: 4.0, leadNpcGapM: 12, autoMode: true }));

    expect(m.currentStep.id).toBe('nearmiss');
    for (let i = 0; i < 20; i++) m.tick(snap({ autoMode: true }));
    m.confirmCard();
    m.tick(snap({ leadNpcGapM: 25, nearMisses: 0, autoMode: true }));
    m.tick(snap({ leadNpcGapM: 10, nearMisses: 1, autoMode: true }));

    expect(m.currentStep.id).toBe('horn');
    m.tick(snap({ leadNpcGapM: 29, autoMode: true }));
    for (let i = 0; i < 20; i++) m.tick(snap({ leadNpcGapM: 28, autoMode: true }));
    m.tick(snap({ leadNpcGapM: 28, horn: true, autoMode: true }));
    m.tick(snap({ leadNpcGapM: 24, hornNpcMoved: true, autoMode: true }));

    expect(m.currentPhase).toBe('done');
    expect(m.isActive).toBe(false);
  });

  it('ulang langkah saat gagal/tabrakan atau melewati skenario tanpa syarat', () => {
    const m = new TutorialMachine();
    advanceThroughSteps1To3(m, false);
    expect(m.currentStep.id).toBe('overtake');

    m.failAndRetry();
    expect(m.retries).toBe(1);
    expect(m.currentStep.id).toBe('overtake');
    expect(m.currentPhase).toBe('approach');
    expect(m.getView().retryNotice).toBe(true);
    const cmd = m.tick(snap());
    expect(cmd.retrySpeedMs).toBeCloseTo(75 / 3.6, 5);
    expect(cmd.spawnTraffic?.length).toBe(2);

    // Lewati langkah menyalip lalu gagal near miss karena lewat semua NPC tanpa near miss
    m.tick(snap({ leadNpcGapM: 35 }));
    for (let i = 0; i < 20; i++) m.tick(snap({ leadNpcGapM: 34 }));
    m.tick(snap({ leadNpcGapM: 34, input: { ...IDLE, steer: -1 } }));
    m.tick(snap({ playerD: 4.0, leadNpcGapM: 12 }));
    for (let i = 0; i < 20; i++) m.tick(snap());
    m.confirmCard();
    m.tick(snap({ leadNpcGapM: 40, nearMisses: 0 }));
    const retryCmd = m.tick(snap({ leadNpcGapM: null, nearMisses: 0 }));
    expect(m.currentStep.id).toBe('nearmiss');
    expect(m.retries).toBe(2);
    expect(retryCmd.retrySpeedMs).toBeCloseTo(85 / 3.6, 5);
  });

  it('lewati dengan konfirmasi Esc: batal kembali ke fase sebelumnya, konfirmasi mengakhiri', () => {
    const m = new TutorialMachine();
    m.start(false);
    expect(m.requestSkip()).toBe(true);
    expect(m.currentPhase).toBe('confirmSkip');
    expect(m.cancelSkip()).toBe(true);
    expect(m.currentPhase).toBe('card');

    expect(m.requestSkip()).toBe(true);
    expect(m.confirmSkip()).toBe(true);
    expect(m.currentPhase).toBe('done');
    expect(m.isActive).toBe(false);
  });

  it('label tombol mengikuti perangkat input terakhir (keyboard vs gamepad)', () => {
    const m = new TutorialMachine();
    m.start(false);
    expect(m.getView().cardButtonLabel).toContain('Enter');
    expect(m.getView().skipButtonLabel).toContain('Esc');

    m.tick(snap({ speedKmh: 0, device: 'gamepad' }));
    expect(m.getView().cardButtonLabel).toContain('(A)');
    expect(m.getView().skipButtonLabel).toContain('(B)');
    m.confirmCard();
    m.tick(snap({ speedKmh: 10, input: { ...IDLE, thr: 1 }, device: 'gamepad' }));
    expect(m.getView().subText).toContain('RT');
  });
});
