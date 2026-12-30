# Fase 3.0: Migrasi ke WebGPURenderer (rencana, menunggu persetujuan)

## Hasil bacaan slider fase 2 (sudah dikunci & slider dihapus)
Dari screenshot Anda (`fps 60`, `frame ms 16.7`, `draw calls 38`, `segitiga 19650`):
- **Exposure:** `1.5` (rentang 0,5–4,0, posisi slider ~28%)
- **Cahaya:** `0.5` (rentang 0,25–6,0, posisi slider ~4,3%)
Kedua nilai sudah dijadikan konstanta default (`EXPOSURE = 1.5`, `LIGHT_BASE` dikali `0.5`) dan kedua slider sementara sudah dihapus dari `index.html`, `store.ts`, dan `main.ts`.

## Pemeriksaan API `three@0.188.0` (`three/webgpu`)
Sudah dicek langsung di `node_modules/three` dan `@types/three`:
1. **Entrypoint:** `import * as THREE from 'three/webgpu'` mengekspor ulang seluruh `Three.Core` bersama `WebGPURenderer`, `PMREMGenerator` versi `renderers/common/extras/PMREMGenerator` (menerima `Renderer`), `NodeMaterials`, `PostProcessing`, dan `WebGLBackend` fallback. Mengimpor dari `'three'` dan `'three/webgpu'` bersamaan harus dihindari agar `PMREMGenerator` dan kelas material tidak bercampur.
2. **Inisialisasi async:** `await renderer.init()` wajib ditunggu sebelum memanggil `pmrem.fromScene(...)` dan sebelum memulai loop `requestAnimationFrame` (`fromSceneAsync` sudah *deprecated* di r188 dengan pesan `"Use await renderer.init() instead"`).
3. **Fallback WebGL 2:** `new THREE.WebGPURenderer({ antialias: true, forceWebGL })`. Jika `forceWebGL: true` (atau browser tidak punya WebGPU), renderer otomatis memakai `WebGLBackend` (WebGL 2). Backend aktif dapat dibaca dari `(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2'`.
4. **Metrik `renderer.info`:** Di `WebGLRenderer` lama, jumlah draw call per frame ada di `info.render.calls`. Di `WebGPURenderer` (`renderers/common/Info`), `info.render.calls` adalah akumulasi sejak aplikasi mulai, sedangkan draw call per frame ada di **`info.render.drawCalls`** (`triangles` tetap per frame, `autoReset` default `true`).

## Rencana perubahan kode
1. **Modul renderer (`src/render/renderer.ts`):**
   - Fungsi `createRenderer(opts?: { forceWebGL?: boolean })` yang membaca query URL `?backend=webgl` (atau `?forceWebGL=1`) serta opsi eksplisit, membuat `WebGPURenderer({ antialias: true, forceWebGL })`, mengatur pixel ratio `Math.min(devicePixelRatio, 1.5)`, `ACESFilmicToneMapping`, dan `toneMappingExposure = EXPOSURE`, lalu menjalankan `await renderer.init()`.
   - Helper `getBackendName(renderer)` → `'WebGPU'` atau `'WebGL2 (fallback)'`.
   - Sakelar di panel UI / URL (`?backend=webgl` vs `?backend=webgpu`, dengan tombol/pilihan reload cepat di panel) supaya fallback WebGL 2 mudah dipaksa dan diuji.
2. **Satukan impor ke `three/webgpu`:**
   - Ubah impor `three` di `src/main.ts`, `src/render/world.ts`, `src/assets/placeholders.ts`, `src/assets/loader.ts`, dan `src/ui/debug.ts` menjadi `three/webgpu` supaya satu pohon kelas dipakai konsisten dan `PMREMGenerator` memakai jalur `WebGPURenderer`. (Catatan: `GLTFLoader` dari `three/addons/loaders/GLTFLoader.js` tetap kompatibel; akan diverifikasi lewat unit test `loader.test.ts`.)
   - `src/physics/*` tetap murni tanpa `three`.
3. **Kesetaraan visual dengan sebelum migrasi:**
   - Scene, geometri oval, lampu (`LIGHT_BASE`), exposure (`1.5`), fog, PMREM env scene, tone mapping ACES, dan material tidak diubah supaya tampilan sebelum vs sesudah setara.
   - Periksa kompatibilitas `AdditiveBlending` + `CanvasTexture` pada lampu jalan (`pool`) di kedua backend.
4. **Overlay debug (`src/ui/debug.ts`):**
   - Tampilkan baris `backend      WebGPU` atau `WebGL2` di paling atas overlay F3.
   - Baca `info.render.drawCalls` (dengan fallback `info.render.calls` bila tidak ada) agar angka draw call per frame akurat dan apel-ke-apel dengan angka baseline sebelum migrasi.
5. **Verifikasi & pencatatan angka:**
   - Baseline sebelum migrasi sudah tercatat dari screenshot Anda:
     - **WebGLRenderer lama (baseline):** `fps: 60`, `frame ms: 16.7 (maks 16.9)`, `draw calls: 38`, `segitiga: 19650`.
   - Jalankan `typecheck`, `vitest run` (termasuk unit test helper penentu backend / query param), dan `vite build`.
   - Berhenti tepat setelah migrasi selesai (sebelum lapisan 3.1) agar Anda bisa membandingkan tampilan serta mencatat/memverifikasi angka `fps`, `draw calls`, dan `segitiga` pada backend `WebGPU` dan `WebGL2 (?backend=webgl)` di mesin Anda.
