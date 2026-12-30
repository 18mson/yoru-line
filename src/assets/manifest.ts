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

export { MANIFEST } from './manifest.data';
export type { AssetId } from './manifest.data';
