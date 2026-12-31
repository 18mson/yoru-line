# Lapisan 3.6: Motion blur (selesai)

Target sesuai `PLAN.md`: **blur berbasis velocity** untuk rasa cepat (terutama di tepi layar) **tanpa membuat mobil pemain ikut kabur**, dan bisa dimatikan lewat preset (`Low`/`Medium` mati, `High` nyala).

## API `three@0.188.0` yang dipakai
- `RenderPipeline` (`src/render/pipeline.ts`).
- `motionBlur(inputNode, velocity, numSamples)` dari `three/examples/jsm/tsl/display/MotionBlur.js`.
- `velocity` dari `three/tsl` lewat `scenePass.setMRT(mrt({ output, velocity }))`.
- `convertToTexture` dari `three/tsl` untuk membungkus warna gabungan menjadi RTT saat TAA mati (karena `motionBlur` memanggil `inputNode.sample(uv)`).

## Implementasi
1. **Velocity MRT (`src/render/pipeline.ts`):**
   - `scenePass` menulis `output` + `velocity` saat `motionBlur` **atau** `taa` aktif (`velocity` dipakai bersama 3.7 TAA). `scenePass.getTextureNode('velocity')` dipanggil sebelum `setMRT` agar tekstur MRT bernama `velocity` terdaftar.
   - Konversi NDC → UV memakai `(0.5, -0.5)`; `velocity` dari TSL adalah selisih NDC dengan Y ke atas.
   - Skala blur = faktor kecepatan (`motionBlurSpeedFactor(km/jam)` = `smoothstep(30, 200)` di `src/render/effectsMath.ts`) × `0,35`.
   - Penguatan tepi: bobot `1,0 → 1,65` lewat `smoothstep(0.28, 0.62, length(uv - 0.5))`.
   - Panjang vektor dibatasi `0,055` UV sebelum loop `motionBlur` (`numSamples = 8` saat aktif).
   - Mobil pemain mengikuti kamera sehingga velocity-nya mendekati nol dan tetap tajam; aspal/guardrail/tiang/gedung di tepi bergerak cepat dan terblur.
   - Tanpa TAA, warna gabungan scene+cermin diubah ke `convertToTexture` sebelum `motionBlur` (memperbaiki error runtime `Method "sample()" is not available in the resolved node`).
2. **Preset & toggle:**
   - `src/render/presets.ts`: awalnya motion blur default off di semua preset. **Diperbarui Fase 4.4:** motion blur default nyala di `High`; `Medium`/`Low` tetap off. `High` menyalakan TAA + bloom + hujan + grading + motion blur; `Medium` bloom + hujan + grading (tanpa TAA); `Low` hanya grading + tone mapping.
   - Checkbox **`3.6 Motion Blur`** di panel Tuning, tombol **`Ukur`** (`bench36`), dan baris `gpu 3.6 ms   off <ms> | on <ms>` di overlay `F3`.
   - Saat motion blur mati, loop `motionBlur` tidak ada di pipeline; MRT velocity tetap ada hanya jika TAA (3.7) aktif, karena TAA membutuhkannya. Jika keduanya mati, tidak ada MRT velocity.
   - Cache pipeline per kombinasi flag (`MAX_CACHE = 4`) sehingga biaya hanya keluar saat efek dipakai.

## Verifikasi
- `npm run typecheck`, `npm test` (12 file, 98 test), `npm run build` lolos.
- Runtime **Microsoft Edge headless 159 (WebGPU, Apple M4, dpr 1,00, kanvas 1272×589)**, frame digerakkan lewat CDP `Page.captureScreenshot`:
  - Dua run bersih: `3.6 off = 4,54 ms (184 dc)` → `on = 5,45 ms (+0,91 ms, 179 dc)`; run berikutnya `off = 7,24 ms (179 dc)` → `on = 7,89 ms (+0,64 ms, 179 dc)`.
  - Overlay melaporkan `60 fps`, GPU avg `7,4–8,1 ms` (maks `12,9–14,6 ms`) pada High (AO on, cermin on, seluruh 3.7 on).
  - Uji jalan dengan tombol `W` sampai `144 km/jam`: 0 error console, `60 fps`, GPU avg `5,31 ms`.
- **WebGL 2** (`?backend=webgl`): kompilasi & runtime tanpa error console; `off = 6,69 ms` → `on = 6,82 ms` (angka GPUTimer WebGL headless berisik, bukan dasar klaim 60 fps).
- **Belum diuji:** inspeksi visual manual (agen tidak bisa melihat gambar) untuk memastikan mobil pemain benar-benar tajam dan blur tepi terlihat mulus di kecepatan `150–200 km/jam`; perlu dicek user di Edge headed.
- Catatan: `maskCamera` pada jalur AO menyalin projection kamera sebelum TRAANode menerapkan jitter sub-piksel, jadi ada potensi selisih sub-piksel pada mask cermin saat TAA aktif (belum terlihat error/gejala di uji otomatis).
