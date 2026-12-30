# Lapisan 3.6: Motion blur (rencana, menunggu persetujuan)

Target sesuai `PLAN.md`: **blur berbasis velocity** untuk rasa cepat (terutama di tepi layar) **tanpa membuat mobil pemain ikut kabur**, dan bisa dimatikan lewat preset (`Low`/`Medium` mati, `High` nyala).

## API `three@0.188.0` yang dipakai
- `RenderPipeline` (sudah aktif di `src/render/pipeline.ts`).
- `motionBlur(inputNode, velocity, numSamples)` dari `three/examples/jsm/tsl/display/MotionBlur.js`.
- `velocity` dari `three/tsl` lewat `scenePass.setMRT(mrt({ output, velocity }))`.

## Rencana implementasi
1. **Pass velocity di `RenderPipeline`:**
   - Saat `3.6 Motion Blur` aktif, `scenePass` menulis `output` + `velocity` via `mrt({ output, velocity })`.
   - Karena mobil pemain bergerak bersama kamera, `velocity` di bodi mobil pemain mendekati nol sehingga **mobil pemain tetap tajam**, sedangkan aspal, guardrail, tiang, dan gedung di tepi bergerak cepat dan terblur alami.
   - Skala blur dikalikan faktor kecepatan (`smoothstep` dari ~`30 km/jam` ke `200 km/jam`) dan penguatan halus ke tepi layar (sesuai acuan *"motion blur di tepi"*), dengan batas maksimum panjang vektor velocity agar tidak pecah saat belok tajam.
   - Saat `3.6 Motion Blur` mati (atau preset `Low`/`Medium`), `pipeline` tidak menjalankan pass `mrt` velocity maupun loop `motionBlur` (biaya tambahan `0,00 ms`).
2. **Preset & toggle:**
   - `High`: `3.6 Motion Blur` aktif (`numSamples = 8` untuk menjaga budget GPU ≤ 8–9 ms).
   - `Medium` & `Low`: `3.6 Motion Blur` mati.
   - Checkbox **`3.6 Motion Blur`** di panel Tuning + baris `gpu 3.6 ms   off <ms> | on <ms>` di overlay `F3`.
3. **Verifikasi:**
   - Cek di **WebGPU** dan **`?backend=webgl`** pada kecepatan rendah (`0 km/jam`) dan tinggi (`150–200 km/jam`), pastikan mobil pemain tajam dan tepi/aspal berblur mulus, lalu berhenti sebelum **3.7 (TAA, bloom, hujan, tone mapping, color grading)**.
