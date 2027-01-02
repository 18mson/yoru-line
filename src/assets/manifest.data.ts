import type { AssetEntry, DriverAsset } from './manifest';

const WHEELS = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'] as const;
const PACK_LICENSE =
  'Generic passenger car pack oleh Comrade1280 (https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5), CC BY 4.0 (model diubah)';
const PLAYER_LICENSE =
  'Car oleh Tech developers (https://sketchfab.com/3d-models/car-2f00a5cb6263445cbee828fabd7e0632), CC BY 4.0 (dimodifikasi: material dikonsolidasikan, decimation, tekstur KTX2, roda dipisah, skala disesuaikan)';
const DRIVER_LICENSE =
  'Karakter Racer (Ch20) dan animasi Driving oleh Adobe Mixamo (https://www.mixamo.com/), lisensi Mixamo (atribusi tidak diwajibkan); dimodifikasi: postur bersandar + IK tangan/kaki dipanggang ke klip, mesh dipisah driver_body/driver_head, weld + simplifikasi, tekstur KTX2, akar dinormalkan ke meter';

function packCar(slug: string, size: readonly [number, number, number]): AssetEntry {
  return {
    kind: 'car',
    url: `/models/car_${slug}.glb`,
    scale: 1,
    rotationY: 0,
    offset: [0, 0, 0],
    size,
    wheelNodes: WHEELS,
    license: PACK_LICENSE,
  };
}

/**
 * Semua model dipanggil lewat ID di sini. `url: null` berarti placeholder dari kode.
 * Konvensi: 1 unit = 1 m, Y ke atas, depan +Z, origin tengah bawah.
 * Roda terpisah dengan nama wheel_fl, wheel_fr, wheel_rl, wheel_rr.
 */
export const MANIFEST = {
  // Fase 5.1 (revisi 2): Car oleh Tech developers (CC BY 4.0, 57,7 ribu segitiga, 13 material, 4 roda terpisah)
  'car.player': {
    kind: 'car',
    url: '/models/car_player.glb',
    scale: 1,
    rotationY: 0,
    offset: [0, 0, 0],
    size: [1.77, 1.04, 3.91],
    wheelNodes: WHEELS,
    license: PLAYER_LICENSE,
  },
  'car.compact': packCar('compact', [1.61, 1.32, 3.26]),
  'car.coupe': packCar('coupe', [1.88, 1.28, 4.24]),
  'car.hatchback': packCar('hatchback', [1.74, 1.35, 3.96]),
  'car.minivan': packCar('minivan', [1.87, 1.76, 4.61]),
  'car.offroad': packCar('offroad', [1.96, 1.57, 3.94]),
  'car.pickup': packCar('pickup', [2.07, 1.70, 5.18]),
  'car.sedan': packCar('sedan', [1.94, 1.34, 4.36]),
  'car.sport': packCar('sport', [1.77, 1.04, 3.91]),
  'car.suv': packCar('suv', [2.07, 1.73, 4.61]),
  'car.wagon': packCar('wagon', [1.95, 1.38, 4.38]),
} as const satisfies Record<string, AssetEntry>;

export type AssetId = keyof typeof MANIFEST;

/**
 * Pengemudi berhelm untuk car_player. Diukur terhadap interior car_player.glb:
 * postur bersandar, tangan di rim setir, kaki di footwell, puncak helm di bawah plafon.
 * Dipasang ke node model mobil (gltf.scene) agar koordinatnya sama dengan hasil ukur.
 */
export const DRIVER = {
  url: '/models/driver/racer.glb',
  scale: 0.78,
  offset: [0.36, 0.355, -0.19],
  helmetTopY: 0.965,
  headNode: 'driver_head',
  clip: 'Driving',
  license: DRIVER_LICENSE,
} as const satisfies DriverAsset;
