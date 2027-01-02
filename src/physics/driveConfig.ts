/**
 * Konfigurasi terpusat transmisi, input keyboard, dan jeda (tanpa three/DOM).
 * Nilai grip & rasio gigi tetap berada di `car.ts` dan tidak diubah.
 */
export const DRIVE_CONFIG = {
  transmission: {
    defaultAuto: false,
    idleRpm: 1000,
    redlineRpm: 7800,
    shiftLightRpm: 6800,
    autoUpshiftRpm: 7000,
    autoDownshiftRpm: 3200,
    shiftDelayS: 0.15,
    shiftEngageS: 0.18,
    shiftBlipRpm: 650,
    shiftCooldownS: 0.4,
    autoCooldownS: 0.5,
    reverseMaxSpeedMs: 1.5,
    revLimiterTriggerRpm: 7680,
    revLimiterCutS: 0.048,
    revLimiterOnS: 0.036,
    neutralRevUpPerSec: 13500,
    neutralRevDownPerSec: 6500,
    engineBrakeCoef: 0.006,
    engineBrakeMinRpm: 1100,
    engineBrakeReverseMult: 5,
  },
  keyboard: {
    throttleRiseRate: 3.2,
    throttleFallRate: 5.5,
    brakeRiseRate: 4.5,
    brakeFallRate: 6.5,
    steerRiseRate: 3.4,
    steerFallRate: 5.2,
  },
  pause: {
    resumeCountdownSec: 3,
  },
} as const;
