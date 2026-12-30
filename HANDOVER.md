# Handover — Yoru Express

Dokumen serah terima untuk agen berikutnya. Memuat status fase, keputusan teknis beserta alasannya, utang teknis, hal yang belum diuji, cara menjalankan/mengukur, dan aturan kerja dari [PLAN.md](PLAN.md).

## 1. Status Tiap Fase

| Fase / Lapisan | Status | Catatan singkat |
|---|---|---|
| **1. Fondasi** | Selesai | Vite + TS + Three.js (`0.188.0`) + Zustand vanilla; manifest aset (`src/assets/`); placeholder + loader GLB; `src/physics` murni tanpa `three`. |
| **2. Rasa nyetir** | Selesai | Physics `240 Hz` di Web Worker (`src/physics/worker.ts`); snapshot ber-timestamp + ekstrapolasi `poseAt` (menghilangkan jitter render saat full steer); 4 test stabilitas `200 km/jam` + 20 test regresi getaran lulus. |
| **3.0 Migrasi WebGPURenderer** | Selesai | Semua impor disatukan ke `three/webgpu` lewat alias di `vite.config.ts`; fallback `?backend=webgl`; `GPUTimer` + CPU time di `F3`. |
| **Paket mobil KTX2 & Pratinjau** | Selesai | `scripts/split-car-pack.mjs` memecah paket Comrade1280 menjadi 10 GLB (`public/models/car_*.glb`, KTX2 maks 1024px, `wheel_fl/fr/rl/rr` pivot poros, +Z depan). `car.player` sementara pakai `car_sport.glb`. Pratinjau di `preview.html`. |
| **3.1 Mesh** | Selesai | Potongan tol Jepang 500 m (lalu lintas kiri: pemain di `X > 0`, median di `X = 0`, arah seberang `X < 0`), 2 chunk berulang tanpa sambungan, pembatas, guardrail, peredam suara, lampu, gantry, gedung 3 lapis, tabrakan 4 sudut OBB dengan impuls titik kontak (`src/road/slice500.ts`). |
| **3.2 Contact shade** | Selesai | Dekal contact shadow di bawah mobil (`Y = 0,022 m`, `depthWrite: false`, `polygonOffset`) + `SSAONode` (`RenderPipeline`). **AO default mati** (lihat bagian 2). |
| **3.3 Materials** | Selesai | Material PBR & TSL prosedural (aspal basah gelap, marka mipmap+anisotropy, rambu tol hijau, jendela gedung berbasis meter + variasi per gedung, cat clearcoat biru, garis lampu belakang melengkung + lampu rem). |
| **3.4 Langit dan cahaya** | Selesai | Sky TSL (`normalize(positionLocal)`), IBL malam (`PMREMGenerator`), fog tipis `120–460 m`, 3 `PointLight` bergulir dengan *smoothstep* (tanpa compile ulang shader), kolam cahaya di shader aspal, dan batas pixel ratio. |
| **3.5 Refleksi** | **Selesai** | **Geometri cermin untuk lampu belakang, PJU dari specular aspal, tanpa reflector.** Preset High memakai geometri cermin (`MIRROR_STRETCH_Y = 0,55`, `MIRROR_INTENSITY = 1,55`, `MIRROR_TL_INTENSITY = 0,5`, falloff Gaussian lembut + `fwidth` AA, oklusi stencil `1` di jalan & depth-only untuk pembatas/peredam suara/bodi mobil, noise aspal non-berkedip); Medium/Low memakai kilap analitik. Pantulan PJU dari 3 `PointLight` via respons specular aspal (`specularIntensity = 0,9`, skala roughness dekat `1,8`, fade `15–60 m`). Edge headed (`WebGPU dpr 1,25`): `off 4,52 ms (125 dc) | on 6,75 ms (+2,23 ms, 135 dc)`, `60 fps`. |
| **3.6 Motion blur** | **Berikutnya** | Rencana sudah ditulis di `docs/PHASE3_6_MOTION_BLUR.md`, **belum dikerjakan** (menunggu persetujuan user). |
| **3.7 Gambar akhir** | Belum | TAA, bloom, tetesan hujan, cipratan ban, tone mapping, color grading. |
| **4. Jalan otomatis** | Belum | Spline, chunk, seed, floating origin. |
| **5. Traffic & skor** | Belum | AI lajur, near miss, tabrakan traffic. |
| **6. Suara & poles** | Belum | Audio, HUD akhir (skor, minimap, takometer), menu, preset. |

---

## 2. Keputusan Teknis dan Alasannya

1. **AO (`3.2 Ambient Occlusion`) default mati di semua preset (`src/ui/store.ts`):**
   - **Data:** di WebGPU mesin uji, SSAO `0,75× / 24 sampel` memakan `~8,8 ms` dan `0,5× / 16 sampel` memakan `~4,6 ms` — terlalu mahal karena refleksi, motion blur, dan bloom masih harus masuk.
   - **Keputusan:** `layer32AO` default `false` di `Low`, `Medium`, dan `High` (toggle tetap ada). Evaluasi ulang (atau ganti AO statis baked pada jalan/pembatas) dilakukan setelah **3.7**. Contact shadow tetap aktif di semua preset.
2. **Batas Pixel Ratio per backend & preset (`computePixelRatio` di `src/render/renderer.ts`):**
   - **Data:** dengan `dpr = 1,50`, `3.4` penuh memakan `8,19 ms` (stabil `9,16 ms`) di WebGPU dan `12,24 ms` di WebGL2. Menurunkan ke `1,25` di WebGPU memangkas ke `5,90 ms`; menurunkan ke `1,00` memangkas WebGPU ke `4,06 ms` dan WebGL2 ke `6,54 ms`.
   - **Keputusan:** WebGPU `High = min(deviceDpr, 1.25)`, `Medium/Low = min(deviceDpr, 1.0)`; WebGL2 maksimal `1.0` untuk semua preset. Berlaku langsung saat ganti preset maupun `resize`.
3. **Kolam cahaya lampu jalan di shader aspal, bukan quad transparan (`src/render/materials33.ts`):**
   - **Data:** 80 quad `AdditiveBlending` (`9,4 × 18 m`) memakan **`+4,89 ms`** karena *overdraw* di sudut pandang datar.
   - **Keputusan:** dipindah ke `emissiveNode` material aspal (`mod(positionWorld.z, 25)` pada `|x| = 5,8 m`) dengan satu uniform `roadPoolIntensity` (`0,28` saat 3.5 mati, `0,12` saat 3.5 aktif).
4. **Geometri cermin untuk lampu belakang, PJU dari specular aspal, tanpa `reflector()` (`src/render/slice31.ts`, `src/render/materials33.ts`):**
   - **Data:** target refleksi `0,3×` tanpa MSAA memicu kedipan sub-piksel pada jendela gedung dan emissive kecil meski sudah memakai 3 pass blur dan *fwidth*; selain itu membutuhkan pass render ulang seluruh scene + 3 pass blur.
   - **Keputusan akhir:** menghapus `reflector()` dan pass blur; memakai **geometri cermin** khusus lampu belakang (pemain + NPC) terhadap `Y = 0` (`MIRROR_STRETCH_Y = 0,55`, `MIRROR_INTENSITY = 1,55`, `MIRROR_TL_INTENSITY = 0,5`, NPC pengali `0,8`, falloff Gaussian lembut `tlSoftness = 1,0` + `fwidth` AA, noise aspal bermipmap yang memudar di kejauhan) dengan mask stencil (`1` hanya di dek jalan, `0` di pembatas/mobil) + okluder depth-only setelah `clearDepth()` agar tidak menembus pembatas/peredam suara. Pantulan PJU tetap berasal dari 3 `PointLight` melalui `specularIntensityNode = 0,9` dan skala roughness dekat `1,8` pada `MeshPhysicalNodeMaterial` aspal (memudar ke normal pada `15–60 m` agar tidak menambah sparkle).
   - **Hasil ukur Edge headed (`WebGPU`, `dpr 1,25`):** `3.5 off = 4,52 ms (125 dc)` vs `3.5 on = 6,75 ms (+2,23 ms, 135 dc)`, `60 fps`, `0` error/warning console.
5. **Satu instance `three` (`vite.config.ts`):**
   - Alias `{ find: /^three$/, replacement: 'three/webgpu' }` memastikan addons (`GLTFLoader`, `KTX2Loader`, dll.) tidak memuat `three.module.js` secara terpisah.
6. **Catatan penting `three@0.188.0`:**
   - Pakai `THREE.RenderPipeline` (`PostProcessing` deprecated sejak r183).
   - `info.render.drawCalls` adalah draw call per frame (`info.render.calls` adalah akumulasi total).
   - `Scene.backgroundNode` dirender pada bola unit tetap di origin, jadi arah sinar langit harus memakai `normalize(positionLocal)`, bukan `positionWorld - cameraPosition`.

---

## 3. Utang Teknis

- **`DEFAULT_SPEC` (`src/physics/car.ts`) vs `car_sport.glb`:**
  `DEFAULT_SPEC` sengaja dipertahankan (`wheelbase 2,60 m`, `track 1,55 m`, `wheelRadius 0,33 m`) sampai model pemain desain sendiri dibuat:
  - `car_sport.glb` memiliki `wheelbase 2,452 m` (`-0,148 m`), `track rata-rata 1,371 m` (`-0,179 m`), `wheelRadius depan 0,300 m / belakang 0,317 m` (`-0,022 m` rata-rata).
  - Mengubahnya nanti akan memengaruhi respons yaw, transfer beban, rasio RPM/top speed (~7%), dan margin ABS pada test `200 km/jam`.
- **Pop-in gedung di ujung potongan 500 m (langkah terpisah setelah B; selesai dikerjakan, menunggu tes user):**
  - Pada kecepatan tinggi, ujung potongan jalan/gedung terlihat lalu potongan berikutnya muncul mendadak. Di depan mobil harus selalu ada jalan dan gedung minimal sejauh fog far (`460 m`), plus sedikit di belakang; perpindahan potongan hanya terjadi di luar pandangan.
  - Implementasi memakai cara yang lebih murah dari 3 potongan: tetap 2 potongan (jendela cakupan 1000 m), ambang perpindahan digeser dari 250 m ke 30 m (`BACK_MARGIN` di `slice31.ts`). Hasilnya cakupan depan selalu ≥470 m dan belakang ≥30 m; potongan depan muncul di ≥470 m (di luar fog far) dan potongan belakang hilang 30 m di belakang mobil. Tabrakan (sumbu X), lampu jalan bergulir, kolam cahaya (shader posisi dunia), traffic contoh (tetap terikat potongan aktif), dan refleksi tidak diubah perilakunya.
  - Uji di 200+ km/jam melewati ≥3 batas potongan: sebelum, draw call per frac sangat bervariasi (71–199) dan ujung cakupan bisa 250 m di depan; sesudah, batas ≥250 m identik (104–116) dan draw call naik hanya pada frac <250 (mis. spawn 199→233, frac ~80: 169→212) karena potongan depan kini selalu digambar, GPU ms tidak terukur naik (sampel 2,7–4,6 ms sesudah vs 3,9–7,0 ms sebelum; termasuk pass refleksi).
- **Tata letak panel debug vs Tuning:**
  Overlay `#debug` (`F3`) di kanan bawah dapat menutupi bagian bawah panel `#tune` saat `#tune` dibuka penuh (belum dirapikan sampai HUD fase 6).

---

## 4. Hal yang Belum Diuji

- **Lapisan 3.6 (Motion blur) dan 3.7 (TAA, bloom, hujan, tone mapping, color grading).**
- **Fase 4 (jalan otomatis), Fase 5 (traffic AI & skor), Fase 6 (audio, HUD, menu).**
- **Kompatibilitas lintas perangkat/GPU** (pengujian visual selama ini dilakukan oleh user di Microsoft Edge).

---

## 5. Cara Menjalankan dan Mengukur

```bash
npm install          # jika node_modules belum ada
npm run dev          # jalankan dev server (http://localhost:5173/)
                     # paksa WebGL 2: http://localhost:5173/?backend=webgl
                     # pratinjau 10 mobil: http://localhost:5173/preview.html
npm run typecheck    # tsc --noEmit
npm test             # vitest run (saat ini: 8 file, 77 test lolos)
npm run build        # build produksi index.html + preview.html
```

- **Mengulang konversi paket mobil:** taruh file mentah di `src/assets/raw/generic_passenger_car_pack.glb` (di-ignore git karena 25 MB), lalu jalankan `npm run assets:cars`.
- **Mengukur biaya GPU di browser:** buka overlay `F3` dan gunakan tombol `Ukur pecahan` (3.2 AO / 3.4 Langit & Cahaya) atau `Ukur` (3.5 Refleksi) — masing-masing menjalankan warm-up 12 frame + median 24 frame.

---

## 6. Aturan Kerja dari `PLAN.md`

1. Kerjakan **satu fase/lapisan per giliran** (saat ini lanjut ke **3.6**, lalu **3.7**); berhenti setelah selesai dan tunggu persetujuan user.
2. Tulis **rencana singkat terlebih dahulu** sebelum menulis kode.
3. Cek definisi `three@0.188.0` di `node_modules` sebelum memakai API WebGPU atau TSL.
4. `src/physics/` **tidak boleh mengimpor `three`** dan wajib memiliki unit test.
5. Semua aset dipanggil lewat manifest (`src/assets/manifest.data.ts`), tanpa mengunduh aset tanpa lisensi jelas, dan wajib dicatat di `CREDITS.md`.
6. Setiap fase/lapisan: jalankan `npm run typecheck`, `npm test`, dan `npm run build`.
7. Pertahankan overlay debug (`fps`, `frame ms`, `cpu/gpu ms`, `draw calls`, `segitiga`, serta toggle per lapisan render).
8. Laporkan secara jujur apa yang sudah diuji, yang belum diuji, dan jangan mengklaim `60 fps` atau biaya GPU tanpa angka terukur.
