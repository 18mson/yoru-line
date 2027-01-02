export type AssetKind = 'car';

export interface AssetEntry {
  kind: AssetKind;
  /** null = pakai placeholder dari kode */
  url: string | null;
  scale: number;
  rotationY: number;
  offset: readonly [number, number, number];
  /** lebar, tinggi, panjang target (m). Model diskalakan agar panjangnya cocok. */
  size: readonly [number, number, number];
  wheelNodes: readonly [string, string, string, string];
  /** sumber dan lisensi, dicatat juga di CREDITS.md */
  license: string;
}

/** Pengemudi berhelm untuk interior car_player; GLB sudah dalam meter dengan origin di Hips (t=0). */
export interface DriverAsset {
  url: string;
  /** Skala relatif terhadap geometri GLB (meter). */
  scale: number;
  /** Posisi Hips pengemudi di ruang model mobil (meter). */
  offset: readonly [number, number, number];
  /** Puncak helm di ruang model mobil (meter), untuk cek terhadap plafon. */
  helmetTopY: number;
  /** Node kepala+helm yang bisa disembunyikan untuk kamera kokpit. */
  headNode: string;
  /** Nama klip animasi mengemudi di GLB. */
  clip: string;
  /** sumber dan lisensi, dicatat juga di CREDITS.md */
  license: string;
}

export { DRIVER, MANIFEST } from './manifest.data';
export type { AssetId } from './manifest.data';
