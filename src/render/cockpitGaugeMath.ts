import { DRIVE_CONFIG } from '../physics/driveConfig';

export const GAUGE_MAX_RPM = 9000;
export const GAUGE_REDLINE_START_RPM = 7400;
export const GAUGE_MAX_SPEED_KMH = 260;

/** Rentang sudut jarum dial (radian Canvas2D: 0 = kanan/jam 3, searah jarum jam). */
export const TACH_START_RAD = (135 * Math.PI) / 180; // jam 7:30
export const TACH_SWEEP_RAD = (270 * Math.PI) / 180; // sampai jam 4:30
export const SPEEDO_START_RAD = (135 * Math.PI) / 180;
export const SPEEDO_SWEEP_RAD = (250 * Math.PI) / 180;

export type ShiftLightState = 'off' | 'warn' | 'red' | 'reject';

export interface CockpitGaugeState {
  speedKmh: number;
  rpm: number;
  gear: number;
  auto: boolean;
  rejectBlinkOn: boolean;
}

/** Sudut jarum takometer (rad Canvas2D) untuk RPM 0..9000. */
export function tachNeedleAngleRad(rpm: number): number {
  const frac = Math.max(0, Math.min(1, rpm / GAUGE_MAX_RPM));
  return TACH_START_RAD + frac * TACH_SWEEP_RAD;
}

/** Sudut jarum speedometer analog (rad Canvas2D) untuk 0..260 km/jam. */
export function speedoNeedleAngleRad(speedKmh: number): number {
  const frac = Math.max(0, Math.min(1, Math.abs(speedKmh) / GAUGE_MAX_SPEED_KMH));
  return SPEEDO_START_RAD + frac * SPEEDO_SWEEP_RAD;
}

/** Format teks gigi ('R', 'N', atau '1'..'6'). */
export function formatGaugeGear(gear: number): string {
  if (gear < 0) return 'R';
  if (gear === 0) return 'N';
  return String(Math.round(gear));
}

/** Status lampu shift di panel instrumen kokpit (selaras aturan HUD). */
export function resolveShiftLightState(
  rpm: number,
  gear: number,
  rejectBlinkOn: boolean,
): ShiftLightState {
  if (rejectBlinkOn) return 'reject';
  if (gear <= 0) return 'off';
  const { shiftLightRpm, revLimiterTriggerRpm } = DRIVE_CONFIG.transmission;
  if (rpm >= revLimiterTriggerRpm) return 'red';
  if (rpm >= shiftLightRpm) return 'warn';
  return 'off';
}

/** Kunci kuantisasi agar Canvas2D hanya digambar ulang saat tampilan benar-benar berubah. */
export function gaugeQuantizeKey(s: CockpitGaugeState): string {
  const spdInt = Math.round(Math.max(0, Math.abs(s.speedKmh)));
  const rpmStep = Math.round(Math.max(0, s.rpm) / 35);
  const shift = resolveShiftLightState(s.rpm, s.gear, s.rejectBlinkOn);
  return `${spdInt}|${rpmStep}|${s.gear}|${s.auto ? 1 : 0}|${shift}`;
}
