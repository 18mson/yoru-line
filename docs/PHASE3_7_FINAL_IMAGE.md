# Lapisan 3.7: Gambar akhir — TAA, bloom, hujan, cipratan ban, tone mapping, color grading (selesai)

Target `PLAN.md`: **60 fps di preset High**, semua fitur mahal bisa dimatikan lewat preset/toggle, dengan acuan visual malam hujan: aspal basah gelap, pantulan lampu belakang merah panjang, garis lampu belakang dengan bloom, kamera chase rendah dekat.

## API `three@0.188.0` yang dipakai
- `traa(beautyNode, depthNode, velocityNode, camera)` dari `three/examples/jsm/tsl/display/TRAANode.js` (sudah membungkus input dengan `convertToTexture`).
- `bloom(color, strength, radius, threshold)` dari `three/examples/jsm/tsl/display/BloomNode.js` (sudah ada sejak 3.3/3.4, dipertahankan).
- `RenderPipeline` untuk tone mapping ACES + color space (renderer sudah memakai `ACESFilmicToneMapping`, `toneMappingExposure = 1.5`).
- `LineBasicNodeMaterial` + `InstancedMesh`/`MeshBasicMaterial` untuk hujan & cipratan ban.

## Implementasi
1. **TAA (`src/render/pipeline.ts`):**
   - `RenderPipeline` membangun rantai `scenePass (+ MRT output+velocity) + mirrorPass → TRAA → motionBlur (3.6) → bloom → grade → RenderPipeline`.
   - Saat TAA aktif semua pass (scene, pre-pass AO, mirror, mask) memakai `{ samples: 0 }` agar MSAA nonaktif (syarat TRAA); tanpa TAA pass memakai default MSAA renderer.
   - Velocity + depth MRT dipakai bersama 3.6. TAA memakai `OnBeforeRenderPipeline`/`OnAfterRenderPipeline` dari TRAANode untuk jitter proyeksi kamera; velocity dihitung terhadap projection asli.
   - `TRAANode` memakai riwayat HalfFloat, variance clipping, reprojection depth/velocity; di-dispose bersama `beautyNode` saat cache pipeline dievict.
2. **Bloom:**
   - `bloom(color, 0.02, 0.35, 1.0)` sebelum grading; slider `Bloom`/`Ambang Bloom` di panel Tuning tetap berfungsi (`pipeline.setBloom`).
   - Toggle `3.7 Bloom`; saat mati tidak ada node bloom di pipeline.
3. **Hujan (`src/render/weather37.ts`):**
   - 700 garis hujan (`LineSegments`, 1 draw call) additive, berulang jatuh dalam kotak `±22 m × 16 m × (-10..+40 m)` relatif kamera; karena kamera menghadap +Z, mayoritas kotak berada di depan kamera.
   - Animasi turun di vertex shader (`uTime`), kemiringan streak mengikuti laju mobil: ujung atas bergeser ke depan (+forward) dan ujung bawah tertinggal di belakang, sehingga dari pandangan samping miring seperti `/` saat melaju; opacity naik tipis dengan kecepatan.
   - Lintasan jatuh tetes memakai `rainFallVector(yaw, speed)` (`src/render/effectsMath.ts`): turun ke bawah dan terdorong ke belakang sejajar sumbu streak (anti-paralel dengan `rainStreakVector`), sehingga semakin cepat mobil semakin miring lintasan turunnya, bukan hanya bentuk tetesan.
4. **Cipratan ban:**
   - 72 partikel `InstancedMesh` (quad additive bertekstur soft-disc) di ruang lokal mobil, dipancarkan dari roda belakang kiri/kanan.
   - Kekuatan `sprayStrength(km/jam)` = `smoothstep(20, 140)` di `src/render/effectsMath.ts`; partikel memudar, membesar, dan tertarik kembali oleh drag udara. Hanya aktif saat hujan + kecepatan cukup.
   - **Slider `Kekuatan cipratan air` sudah dihapus**; pengali efek sekarang tetap **30%** (`SPRAY_INTENSITY = 0.3` di `src/render/weather37.ts`) untuk laju pancaran (`sprayEmissionRate`) dan kepekatan partikel.
   - Toggle `3.7 Hujan & cipratan ban` mematikan keduanya.
5. **Tone mapping & color grading (`createGradeNode` di `src/render/pipeline.ts`):**
   - Node grading linear HDR sebelum output transform: saturasi `1.06`, kontras `1.04` pivot `0.18`, bayangan dingin (`-0,004, 0, +0,010`), highlight hangat (`+0,014, +0,006, -0,002`), vignette lembut `0,80 → 1,0` (ellipse horizontal), clamp `>= 0`.
   - Tone mapping ACES + sRGB encoding tetap dari `RenderPipeline`/renderer. Toggle `3.7 Tone mapping & color grading`.
6. **Preset (`src/render/presets.ts`, `src/ui/store.ts`) & UI:**
   - `High`: TAA + bloom + hujan/cipratan + grading on; motion blur default off (manual lewat checkbox 3.6).
   - `Medium`: TAA off; bloom + hujan/cipratan + grading on; motion blur off.
   - `Low`: hanya grading + tone mapping on; TAA, bloom, hujan off; motion blur off.
   - Semua fitur tetap bisa di-override lewat checkbox panel Tuning. Tombol `Ukur off/on` (`bench37`) + baris overlay `gpu 3.7 ms   off <ms> | on <ms>`, plus baris status `3.7 taa/bloom/hujan/grade`.
   - `bench37` membandingkan konfigurasi 3.7 off (TAA/bloom/hujan/grading off) vs 3.7 on (semua on) dengan warm-up 12 + median 24 frame; motion blur 3.6 mengikuti checkbox-nya (default off).

## Verifikasi
- `npm run typecheck`, `npm test` (12 file, 101 test; termasuk `effectsMath.test.ts` dan `presets.test.ts`), `npm run build` lolos.
- **WebGPU, Edge headless 159 di Apple M4 (dpr 1,00, kanvas 1272×589, AO on, cermin on):**
  - Run bersih terakhir: `3.7 off = 5,62 ms (161 dc)` → `on = 8,24 ms (+2,62 ms, 184 dc)`; overlay `60 fps`, GPU avg `7,41 ms` (maks `14,56 ms`).
  - Run bersih sebelumnya: `off = 5,51 ms (163 dc)` → `on = 6,16 ms (+0,65 ms, 186 dc)`; variasi antar-run GPUTimer headless cukup besar.
  - 0 error console; seluruh preset (`low`/`medium`/`high`) menghasilkan flag checkbox yang benar.
- **WebGL 2 (`?backend=webgl`):** runtime & semua toggle tanpa error console; angka `off = 9,86 ms` → `on = 8,15 ms` (lebih lambat setelah on — jelas berisik, bukan bukti on lebih murah). Tidak diklaim 60 fps untuk WebGL2.
- **Belum diuji / keterbatasan:**
  - Inspeksi visual manual belum dilakukan (agen tidak dapat melihat gambar): keindahan hujan, posisi cipratan di roda, grading, ghosting TAA, dan ketajaman mobil di kecepatan tinggi perlu dicek user di Edge headed.
  - Angka 60 fps berasal dari overlay headless (frame digerakkan CDP) pada Apple M4; bukan pengukuran display headed dan belum diuji di perangkat lain.
  - Saat TAA aktif `maskCamera` AO menyalin projection unjittered (potensi selisih sub-piksel mask cermin; belum memunculkan error).
  - Hujan berposisi relatif kamera (tidak punya parallax translasi dunia), hanya arah streak yang mengikuti laju mobil.
