export type TutorialStepId =
  | 'gas'
  | 'steer'
  | 'brake'
  | 'overtake'
  | 'nearmiss'
  | 'horn'
  | 'manualGear'
  | 'transmission';

export type TutorialPauseKind = 'card' | 'none' | 'waitAction';
export type TutorialInputDevice = 'keyboard' | 'gamepad';
export type TutorialKeyRole = 'gas' | 'left' | 'right' | 'brake' | 'horn' | 'shiftUp' | 'shiftDown';

export interface ScriptedNpcSpec {
  /** Jarak di depan posisi S pemain saat skenario dipasang (meter). */
  sOffset: number;
  /** Lajur 0..2; 'player' mengikuti lajur pemain, 'blocker' menutup lajur lain sambil menyisakan 1 celah sebelah. */
  lane: 0 | 1 | 2 | 'player' | 'blocker';
  speedKmh: number;
  braking?: boolean;
}

export interface TutorialTriggerSpec {
  kind: 'immediate' | 'npcGap' | 'shiftLight';
  /** Jarak bersih (m) ke NPC skrip untuk memicu freeze pada jenis `npcGap`. */
  gapM?: number;
}

export interface TutorialStepDef {
  id: TutorialStepId;
  stepNumber: number;
  totalSteps: number;
  tag: string;
  title: string;
  body: string;
  actionHeadline: string;
  actionSub: { keyboard: string; gamepad: string };
  pauseKind: TutorialPauseKind;
  trigger: TutorialTriggerSpec;
  /** Kecepatan target (km/jam) untuk langkah gas. */
  targetSpeedKmh?: number;
  /** Penurunan kecepatan minimal (km/jam) dan batas bawah target rem. */
  brakeDropKmh?: number;
  brakeMinTargetKmh?: number;
  /** Kecepatan pemain saat mengulang langkah yang gagal/menabrak (m/s). */
  retrySpeedMs: number;
  /** Jeda slow-motion (dtk) sebelum masuk freeze. */
  slowmoEntryS: number;
  /** Langkah dilewati otomatis jika pemain sudah memakai transmisi Otomatis. */
  skipIfAuto?: boolean;
  /** Kartu opsional pilihan transmisi di akhir tutorial. */
  isTransmissionCard?: boolean;
  traffic: readonly ScriptedNpcSpec[];
}

export const TUTORIAL_TOTAL_STEPS = 7;

export const TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'gas',
    stepNumber: 1,
    totalSteps: TUTORIAL_TOTAL_STEPS,
    tag: '1 / 7 · GAS',
    title: 'Tancap gas',
    body: 'Tahan gas untuk melaju di tol malam. Di mode Manual, perhatikan putaran mesin agar siap pindah gigi.',
    actionHeadline: 'Tancap gas sampai 60 km/jam',
    actionSub: {
      keyboard: 'Tahan W untuk melanjutkan',
      gamepad: 'Tahan RT untuk melanjutkan',
    },
    pauseKind: 'card',
    trigger: { kind: 'immediate' },
    targetSpeedKmh: 60,
    retrySpeedMs: 0,
    slowmoEntryS: 0,
    traffic: [],
  },
  {
    id: 'steer',
    stepNumber: 2,
    totalSteps: TUTORIAL_TOTAL_STEPS,
    tag: '2 / 7 · KEMUDI',
    title: 'Kemudi',
    body: 'Pindah ke lajur kiri lalu kembali ke kanan untuk membiasakan respons setir.',
    actionHeadline: 'Pindah ke lajur kiri',
    actionSub: {
      keyboard: 'Tahan A untuk bergeser ke kiri',
      gamepad: 'Geser stik kiri ke kiri',
    },
    pauseKind: 'none',
    trigger: { kind: 'immediate' },
    retrySpeedMs: 65 / 3.6,
    slowmoEntryS: 0,
    traffic: [],
  },
  {
    id: 'brake',
    stepNumber: 3,
    totalSteps: TUTORIAL_TOTAL_STEPS,
    tag: '3 / 7 · REM',
    title: 'Rem',
    body: 'Mobil di depan melambat. Tahan rem sampai kecepatanmu turun dengan aman.',
    actionHeadline: 'Mobil pelan di depan. Rem sekarang!',
    actionSub: {
      keyboard: 'Tahan S untuk melanjutkan',
      gamepad: 'Tahan LT untuk melanjutkan',
    },
    pauseKind: 'waitAction',
    trigger: { kind: 'npcGap', gapM: 34 },
    brakeDropKmh: 24,
    brakeMinTargetKmh: 24,
    retrySpeedMs: 65 / 3.6,
    slowmoEntryS: 0.3,
    traffic: [
      { sOffset: 68, lane: 'player', speedKmh: 28, braking: true },
    ],
  },
  {
    id: 'overtake',
    stepNumber: 4,
    totalSteps: TUTORIAL_TOTAL_STEPS,
    tag: '4 / 7 · MENYALIP',
    title: 'Menyalip',
    body: 'Dua lajur di depan terhalang. Segera arahkan mobil ke celah lajur kanan.',
    actionHeadline: 'Celah di kanan. Belok sekarang!',
    actionSub: {
      keyboard: 'Tahan D untuk melanjutkan',
      gamepad: 'Geser stik kiri ke kanan',
    },
    pauseKind: 'waitAction',
    trigger: { kind: 'npcGap', gapM: 36 },
    retrySpeedMs: 75 / 3.6,
    slowmoEntryS: 0.3,
    traffic: [
      { sOffset: 76, lane: 2, speedKmh: 40 },
      { sOffset: 74, lane: 1, speedKmh: 40 },
    ],
  },
  {
    id: 'nearmiss',
    stepNumber: 5,
    totalSteps: TUTORIAL_TOTAL_STEPS,
    tag: '5 / 7 · NEAR MISS',
    title: 'Lewat sedekat mungkin',
    body: 'Menyalip mobil dari dekat memberi poin dan menaikkan combo. Makin dekat, makin besar. Menyentuhnya membuat combo hangus.',
    actionHeadline: 'Salip mobil sedekat mungkin',
    actionSub: {
      keyboard: 'Lewati di samping mobil tanpa menyentuh untuk dapat near miss',
      gamepad: 'Lewati di samping mobil tanpa menyentuh untuk dapat near miss',
    },
    pauseKind: 'card',
    trigger: { kind: 'immediate' },
    retrySpeedMs: 85 / 3.6,
    slowmoEntryS: 0.3,
    traffic: [
      { sOffset: 85, lane: 1, speedKmh: 50 },
      { sOffset: 155, lane: 0, speedKmh: 50 },
      { sOffset: 225, lane: 1, speedKmh: 50 },
    ],
  },
  {
    id: 'horn',
    stepNumber: 6,
    totalSteps: TUTORIAL_TOTAL_STEPS,
    tag: '6 / 7 · KLAKSON',
    title: 'Klakson',
    body: 'Lajur di depan terhalang sebagian. Bunyikan klakson agar mobil di depanmu memberi jalan.',
    actionHeadline: 'Lajur tertutup. Bunyikan klakson!',
    actionSub: {
      keyboard: 'Tekan F agar mobil di depan minggir',
      gamepad: 'Tekan Y agar mobil di depan minggir',
    },
    pauseKind: 'waitAction',
    trigger: { kind: 'npcGap', gapM: 30 },
    retrySpeedMs: 75 / 3.6,
    slowmoEntryS: 0.3,
    traffic: [
      { sOffset: 62, lane: 'player', speedKmh: 40 },
      { sOffset: 62, lane: 'blocker', speedKmh: 40 },
    ],
  },
  {
    id: 'manualGear',
    stepNumber: 7,
    totalSteps: TUTORIAL_TOTAL_STEPS,
    tag: '7 / 7 · GIGI MANUAL',
    title: 'Gigi manual',
    body: 'Saat lampu shift menyala, naikkan gigi dengan E lalu coba turun gigi dengan Q.',
    actionHeadline: 'Lampu shift menyala. Naikkan gigi!',
    actionSub: {
      keyboard: 'Tekan E untuk naik gigi',
      gamepad: 'Tekan RB untuk naik gigi',
    },
    pauseKind: 'waitAction',
    trigger: { kind: 'shiftLight' },
    retrySpeedMs: 50 / 3.6,
    slowmoEntryS: 0.3,
    skipIfAuto: true,
    traffic: [],
  },
  {
    id: 'transmission',
    stepNumber: TUTORIAL_TOTAL_STEPS,
    totalSteps: TUTORIAL_TOTAL_STEPS,
    tag: 'OPSIONAL · TRANSMISI',
    title: 'Mau gigi pindah sendiri?',
    body: 'Kamu sekarang memakai Manual. Kalau ingin fokus menyalip, ganti ke Otomatis. Bisa diubah kapan saja:',
    actionHeadline: '',
    actionSub: { keyboard: '', gamepad: '' },
    pauseKind: 'card',
    trigger: { kind: 'immediate' },
    retrySpeedMs: 0,
    slowmoEntryS: 0,
    skipIfAuto: true,
    isTransmissionCard: true,
    traffic: [],
  },
] as const;

export const TUTORIAL_STEP_THRESHOLDS = {
  /** Batas lateral D (m) untuk dianggap sudah masuk lajur kiri (lajur 2 = 9,825 m). */
  steerLeftMinD: 8.2,
  /** Batas lateral D (m) untuk dianggap sudah berpindah ke kanan (lajur 1 = 6,325 m, lajur 0 = 2,825 m). */
  steerRightMaxD: 5.6,
  /** Batas lateral D (m) untuk masuk celah kanan (lajur 0 = 2,825 m) pada langkah menyalip. */
  overtakeRightMaxD: 4.5,
  /** Ambang input rem/gas/kemudi minimal agar dianggap ditekan. */
  holdThreshold: 0.25,
  /** Skala waktu worker saat slow-motion 0,3 dtk sebelum freeze. */
  slowmoScale: 0.25,
} as const;
