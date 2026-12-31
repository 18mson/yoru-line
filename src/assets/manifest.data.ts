import type { AssetEntry } from './manifest';

const WHEELS = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'] as const;
const PACK_LICENSE =
  'Generic passenger car pack oleh Comrade1280 (https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5), CC BY 4.0 (model diubah)';
const PLAYER_LICENSE =
  'Concept Car (CarConcept) oleh Darmstadt Graphics Group GmbH / Eric Chadwick, berdasarkan model domain publik Unity Fan, via Khronos glTF-Sample-Assets (https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept), CC BY 4.0 (dipotong, disederhanakan, material dan roda diolah ulang)';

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
  // Fase 5.1: coupe sport detail (CarConcept, 75,2 ribu segitiga, 10 material, 4 roda terpisah)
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
