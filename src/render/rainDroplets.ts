/**
 * Normal map tetesan air prosedural (tileable) untuk cat & kaca mobil pemain.
 * Murni tanpa three agar generator dan kurva kekuatannya bisa diuji.
 */
export const DROPLET_TEXTURE_SIZE = 256;
/** Ukuran satu tile tekstur tetesan dalam meter (ruang lokal mobil). */
export const DROPLET_TILE_METERS = 0.42;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RGBA8 tangent-space normal map; R/G = x/y, B = z, A = 255. */
export function buildDropletNormalMap(size = DROPLET_TEXTURE_SIZE): Uint8Array {
  const rand = mulberry32(0x5eedc0de);
  const height = new Float32Array(size * size);

  const addDrop = (cx: number, cy: number, rx: number, ry: number, amp: number): void => {
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let py = y0; py <= y1; py++) {
      const dy = (py + 0.5 - cy) / ry;
      for (let px = x0; px <= x1; px++) {
        const dx = (px + 0.5 - cx) / rx;
        const d2 = dx * dx + dy * dy;
        if (d2 >= 1) continue;
        const dome = 1 - d2;
        const h = dome * dome * amp;
        const ix = ((px % size) + size) % size;
        const iy = ((py % size) + size) % size;
        height[iy * size + ix] += h;
      }
    }
  };

  // Tetesan besar (bead) + tetesan kecil di sela-selanya, dibungkus periodik.
  const big = Math.round((size * size) / 1150);
  for (let i = 0; i < big; i++) {
    const r = size * (0.013 + rand() * 0.021);
    addDrop(rand() * size, rand() * size, r * (0.88 + rand() * 0.24), r * (0.95 + rand() * 0.4), 0.78 + rand() * 0.22);
  }
  const small = Math.round((size * size) / 360);
  for (let i = 0; i < small; i++) {
    const r = size * (0.005 + rand() * 0.007);
    addDrop(rand() * size, rand() * size, r * (0.85 + rand() * 0.3), r * (0.9 + rand() * 0.35), 0.35 + rand() * 0.25);
  }

  const data = new Uint8Array(size * size * 4);
  const gain = 2.2;
  for (let y = 0; y < size; y++) {
    const yu = ((y - 1 + size) % size) * size;
    const yd = ((y + 1) % size) * size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const xl = (x - 1 + size) % size;
      const xr = (x + 1) % size;
      const dx = (height[row + xr] - height[row + xl]) * 0.5;
      const dy = (height[yd + x] - height[yu + x]) * 0.5;
      let nx = -dx * gain;
      let ny = -dy * gain;
      let nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const o = (row + x) * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      // Simpan tinggi/ketebalan tetesan di kanal Alpha agar shader bisa menyapu & menghapus
      // tetesan kecil lebih dulu saat kecepatan naik atau saat masuk terowongan.
      data[o + 3] = Math.min(255, Math.max(0, Math.round(height[row + x] * 255)));
    }
  }
  return data;
}

/** Kekuatan tetesan 0..1: diredupkan di terowongan dan sedikit saat kecepatan tinggi. */
export function playerDropletStrength(speedMs: number, tunnelBlend: number, enabled: boolean): number {
  if (!enabled) return 0;
  const speed = Math.min(1, Math.max(0, speedMs / 45));
  const tunnel = Math.min(1, Math.max(0, tunnelBlend));
  return (1 - 0.3 * speed) * (1 - 0.8 * tunnel);
}

/** Kecepatan aliran udara ternormalisasi 0..1 untuk siklus menetap vs tersapu tetesan. */
export function playerDropletSpeedNorm(speedMs: number): number {
  return Math.min(1, Math.max(0, speedMs / 45));
}

/** Ambang penghapusan tetesan diam (0..0.90) memakai kanal Alpha: naik saat ngebut & di terowongan. */
export function playerDropletClearThreshold(speedMs: number, tunnelBlend: number): number {
  const speed = Math.min(1, Math.max(0, speedMs / 50));
  const tunnel = Math.min(1, Math.max(0, tunnelBlend));
  return Math.min(0.9, 0.04 + 0.54 * speed + 0.78 * tunnel * (1 - 0.54 * speed));
}

/** Majukan jam siklus hidup tetesan (tetap berjalan pelan saat diam, lebih cepat saat melaju). */
export function advanceDropletTime(prevTime: number, speedMs: number, dt: number): number {
  if (dt <= 0) return prevTime;
  const speedNorm = playerDropletSpeedNorm(speedMs);
  const rate = 0.25 + 1.15 * speedNorm;
  return (prevTime + rate * dt) % 1024;
}
