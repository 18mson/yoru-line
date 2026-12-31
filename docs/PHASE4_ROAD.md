# Rencana Fase 4 — Jalan Otomatis (Spline, Elevasi, Terowongan, & Floating Origin)

Status: **Langkah 4.1–4.6 terimplementasi dan terverifikasi otomatis/ukur browser; inspeksi visual manual oleh user belum dilakukan** (elevasi `Y(s)` **aktif default** di `RoadSpline`, worker, dan render; lapisan 3.6 dan 3.7 sudah selesai dan aktif sesuai preset). Langkah 4.6 (terowongan) sudah diimplementasikan; hasil ukur headless masih **di atas anggaran 8 ms** pada sesi pengukuran ini (rincian di bawah).

Implementasi Langkah 4.6 (terowongan):
- `src/road/spline.ts`: aturan deterministik `TUNNEL_FIRST_CHUNK = 4`, `TUNNEL_CHUNK_PERIOD = 6` (chunk 4, 10, 16, …; 250 m tiap 1,5 km), nonaktif pada `straightOnly`; chunk terowongan dipaksa datar (`peakGrade = 0`) agar mulut portal tidak berada di transisi elevasi curam. Profil lengkung `TUNNEL_HALF_WIDTH = OUTER_BARRIER_X + 0.69` (14,015 m), `TUNNEL_WALL_HEIGHT = 4,2 m`, `TUNNEL_ARCH_RISE = 3,4 m`, `tunnelCeilingHeight(d)`; `RoadSpline.tunnelBlendAt(s)` smoothstep 0→1 dengan fade 20 m di sekitar portal (0,5 tepat di bidang portal).
- `src/render/splineRoad.ts`: cangkang beton melengkung per chunk terowongan (satu mesh, ring portal tebal 0,9 m di kedua ujung) + dua strip LED atap memanjang di `d = ±5,8 m` (satu mesh emissive); dinding peredam suara, tiang/arm/head lampu jalan, dan gantry dilewati di chunk terowongan (guardrail, median, pilar, marka, sambungan, gedung tetap ada); okluder cermin ditambah dinding terowongan.
- `src/render/materials33.ts`, `src/render/slice31.ts`, `src/render/lighting34.ts`: material beton terowongan & strip emissive (dua sisi), uniform `tunnelBlend` menggeser kolam cahaya aspal dari hangat ke putih dingin, fog malam/dasar diinterpolasi ke `0x12151c` (near/far `45–330 m`), ambient/hemi/key/fill/IBL diredam di dalam, 3 `PointLight` bergulir menjadi lampu strip putih dingin di ketinggian langit-langit (`tunnelCeilingHeight(5,8) − 0,65`) dan intensitasnya dikompensasi; saat masuk–keluar nilai dihitung dari `tunnelBlendAt(playerS)` tiap frame.
- `src/render/weather37.ts`, `src/main.ts`: hujan dan cipratan diredam mengikuti `tunnelBlend` (tersembunyi di dalam terowongan), debug overlay menambah baris `4.6 tunnel`.
- `src/road/spline.test.ts`: 4 test tambahan (periodisitas/nonaktif `straightOnly`, segmen terowongan 250 m & datar, `tunnelBlendAt` termasuk 0,5 di portal dan fade 0, `tunnelCeilingHeight`).

Hasil ukur & verifikasi Langkah 4.6 (Edge headless 159.0.4402.72, WebGPU, Apple M4 8-core, macOS 26.7.3, kanvas 1280×720, dpr 1,00, preset High/AO on/cermin on, 3 run per titik × 20 frame digerakkan CDP, sesi 2026-12-31):
- `startS=0` (luar): GPU median **8,54 ms** (8,16/8,54/9,51), `60 fps`, draw call `177–186`, segitiga `250.564–279.528`.
- `startS=960` (bidang portal masuk, blend 0,50): GPU median **10,12 ms** (8,04/10,12/10,51), `60 fps`, draw call `193`, segitiga `308.360–316.048`.
- `startS=1000` (dalam, blend 1,00): GPU median **9,02 ms** (8,98/9,02/9,27), `60 fps`, draw call `178`, segitiga `299.377`. Run terpisah sempat mencatat `6,50–6,91 ms` di dalam; GPUTimer antar-run bervariasi.
- `startS=1210` (bidang portal keluar, blend 0,50): GPU median **8,13 ms** (7,79/8,13/8,40), `60 fps`, draw call `192–199`, segitiga `294.958–309.889`.
- `startS=1240` (luar setelah keluar): GPU median **9,14 ms** (8,59/9,14/10,63), `60 fps`, draw call `181–183`, segitiga `280.542–287.618`.
- Catatan jujur: pada sesi headless ini GPU **di atas anggaran 8 ms** (sesi 4.5 sebelumnya `10,67–13,23 ms` pada dpr 1,25 juga di atas anggaran; belum diukur ulang di Edge headed/dpr 1,25). Jumlah draw call di dalam terowongan lebih rendah dari luar karena lampu/gantry/peredam dilewati, sedangkan di titik portal dua chunk (luar + terowongan) terlihat bersamaan.
- Uji jalan (tekannya `W`): masuk dari `?startS=900`, blend `0,00 → 0,15 → 0,58 → 0,97 → 1,00` pada 86–109 km/jam; keluar dari `?startS=1080`, `dalam → transisi 0,28 (124 km/jam) → luar 0,00 (130 km/jam)`; overlay `60 fps`, tanpa exception aplikasi.
- Perbandingan screenshot `startS=1000` dengan dan tanpa cangkang: 97,7% piksel separuh atas berubah. Ini menunjukkan cangkang memengaruhi gambar, tetapi tidak membuktikan tidak ada kebocoran langit; pemeriksaan visual tetap diperlukan.
- `npm run typecheck`, `npm test` (12 file, **105 test**), dan `npm run build` lolos.
- Belum diverifikasi: inspeksi visual manual user (bentuk/terang terowongan, kenyamanan transisi), pengukuran Edge headed dpr 1,25, dan runtime WebGL 2 untuk terowongan.

Implementasi Langkah 4.5:
- `src/road/spline.ts`: profil elevasi `raised-cosine` per chunk (`MAX_GRADE = 4%`, `MIN_GRADE = 2%`, gradien 0 di batas chunk/C1), integrasi RK4 `Y(s)` tiap `2 m`, evaluasi Hermite kubik di `sampleAt`; `elevation: false` tetap tersedia untuk jalan datar (`straightOnly` otomatis datar).
- Render: mobil mengikuti `Y(s)` + pitch `atan(slopeAlong)`, kamera/lookAt memakai elevasi lokal, contact shadow dan traffic (posisi/pitch/glow/beam/lampu/taillight/cermin) memakai frame 3D jalan (`src/render/roadFrame.ts`), rolling street lights di `sp.y + 6.8`, chunk spline (dek/marka/sambungan/pilar/pembatas/lampu/gantry/gedung/okluder cermin) mengikuti elevasi.
- Cermin: emitor & okluder memakai bidang singgung lokal `(x0, y0, z0, tx, tz, slope)` (slope dikompensasi `MIRROR_STRETCH_Y = 0,55`); mask oklusi jalur RenderPipeline/AO memakai pass depth khusus dek jalan (`ROAD_MASK_LAYER = 5`) agar akurat di tanjakan/turunan & tikungan; jalur AO-off tetap memakai stencil.

Hasil ukur Langkah 4.4 (sebelum integrasi 4.5; WebGPU, dev server, overlay `F3`):
- Trafik default (`14 + 4`), 8 sampel: draw call **`168–179`** (sebelum optimasi merge: `277`), GPU avg **`3,01–5,16 ms`**, segitiga `~247k–277k`.
- Trafik `0/0`: draw call **`97`** (sebelumnya `131`), GPU avg **`3,56 ms`**.

Hasil ukur ulang setelah integrasi Langkah 4.5 (WebGPU, dev server, trafik default `14 + 4`, `dpr 1,25`, 8 sampel per titik, sesi 2026-12-31):
- `startS=0` (datar): draw call **`172–183`**, GPU **`10,67–13,23 ms`**, `fps 60`, segitiga `250.562–293.560`.
- `startS=600` (tanjakan, gradien `+3,78%`): draw call **`167–178`**, GPU **`12,05–13,03 ms`**, `fps 60`, segitiga `267.222–310.669`; `car.position.y = 7,795` = `sample.y`, `car.rotation.x = -0,0378` = `atan(slopeAlong)`.
- `startS=800` (turunan, gradien `-3,24%`): draw call **`169–178`**, GPU **`11,61–13,12 ms`**, `fps 60`, segitiga `262.250–303.501`; `car.position.y = 8,489` = `sample.y`, `car.rotation.x = +0,0324` = `atan(slopeAlong)`.
- Catatan jujur: pada sesi pengukuran ini GPU **di atas anggaran 8 ms** (angka 4.4 di atas berasal dari pengukuran sebelum integrasi 4.5; penyebab selisih belum diisolasi). Tidak ada error console. Verifikasi otomatis cermin: pada `startS=600`, titik mesh streak cermin berada `-0,02 m` di bawah bidang jalan lokal di sepanjang 4,5 m; cermin tampil di jalur AO-full, AO-off, dan spline-off. Inspeksi visual manual (roda/bayangan menempel, pantulan tepat di bawah bemper) belum dilakukan.
- `npm run typecheck`, `npm test` (10 file, **92 test**), dan `npm run build` lolos.

---

## 1. Gambaran Umum & Urutan Pengerjaan

Generator jalan prosedural menggantikan potongan lurus tetap `slice500.ts` menjadi lintasan tol Jepang tak terbatas yang deterministik berbasis **seed**. Urutan pengerjaan dibuat bertahap agar setiap jenis segmen bisa diuji langsung sebelum menambah kompleksitas berikutnya:

1. **Langkah 4.1 — Fondasi Spline Datar (Lurus + Tikungan Lebar)**
   - Segmen **lurus** dan **tikungan lebar** pada bidang datar (`Y = 0`), radius kurva besar khas jalan tol layang Jepang ($R \ge 400\text{–}900\text{ m}$, transisi sudut halus kontinu $C^1$/$C^2$) agar nyaman dipacu pada `200+ km/jam`.
2. **Langkah 4.2 — Chunk Pooling, Seed Deterministik, & Floating Origin**
   - Mengelola daur ulang chunk di sepanjang spline (tanpa alokasi mesh/shader ulang) serta pergeseran origin dunia saat menjauh dari `(0, 0, 0)` agar presisi `float32` GPU tetap tajam.
3. **Langkah 4.3 — Tabrakan & Lampu Jalan Mengikuti Spline**
   - Proyeksi 4 sudut mobil ke frame lokal spline $(s, d)$ untuk tabrakan pembatas tengah/luar, serta penempatan tiang dan 3 `PointLight` bergulir mengikuti busur $s$.
4. **Langkah 4.4 — Adaptasi Shader & Cermin yang Rusak di Tikungan**
   - Memindahkan kolam cahaya (`poolEmissive`) dan pemotongan tepi jalan dari koordinat dunia `X/Z` ke koordinat lokal jalan $(u_{\text{lat}}, s)$, serta memastikan marka/sambungan mengikuti kurva.
5. **Langkah 4.5 — Tanjakan & Turunan (`Y(s)`)**
   - Menambahkan profil elevasi halus (gradien landai tol $\le 4\text{–}5\%$, kurva vertikal $C^1$) beserta penyesuaian ketinggian/pitch mobil, *contact shadow*, dan bidang cermin lampu belakang per segmen/lokal.
6. **Langkah 4.6 — Segmen Terowongan**
   - Menambahkan segmen terowongan berkala (dinding + atap melengkung/kotak beton, lampu strip atap internal, dan peralihan suasana cahaya/fog saat masuk–keluar).

---

## 2. Arsitektur Inti: Seed, Chunk Pooling, & Floating Origin

### A. Representasi Spline & Seed Deterministik
- **Parameterisasi panjang busur ($s$):** setiap chunk sepanjang `CHUNK_LEN = 250 m` (atau `300 m`) dihasilkan dari fungsi deterministik `generateChunkSpec(seed, chunkIdx)` memakai PRNG `mulberry32(seed ^ chunkIdx)` yang berlanjut mulus dari posisi akhir & arah tangent chunk sebelumnya `(x_end, y_end, z_end, yaw_end, pitch_end)`.
- **Kontinuitas antar chunk:** titik awal chunk $k+1$ mengunci posisi, sudut yaw, dan kemiringan akhir chunk $k$ sehingga sambungan bebas celah maupun patahan.
- **Jenis segmen per chunk:** dipilih berdasarkan seed dan aturan transisi (mis. tidak ada dua tikungan patah berlawanan tanpa transisi lurus, tidak ada terowongan saat transisi elevasi curam).

### B. Chunk Pooling
- **Jendela cakupan:** tetap menjamin cakupan depan $\ge 470\text{ m}$ (di luar `fog far = 460 m`) dan belakang $\ge 30\text{ m}$ agar bebas *pop-in*. Dengan `CHUNK_LEN = 250 m`, pool berisi **3–4 chunk aktif** (total `750–1000 m`).
- **Daur ulang tanpa lag:** saat mobil melewati batas chunk belakang ($s_{\text{car}} - s_{\text{chunkStart}} > 30\text{ m}$ di belakang chunk tertua), chunk paling belakang dipindah ke depan untuk indeks baru. Geometri jalan per chunk dibangun dengan ukuran vertex/index buffer tetap atau *pre-allocated* sehingga tidak memicu kompilasi shader ulang.
- **Gedung & prop sekitar:** gedung kota 3 lapis jarak ditempatkan di sisi luar kurva (`normal * dist`) dengan cek tabrakan sederhana agar tidak menembus segmen tikungan lain.

### C. Floating Origin
- **Masalah jika diabaikan:** setelah menyetir puluhan kilometer ($> 4\text{–}10\text{ km}$), koordinat dunia `float32` di vertex shader (`positionWorld`, `normal`, `fwidth`) mulai bergetar (*vertex jitter*).
- **Mekanisme:** bila jarak horizontal mobil dari `(0, 0, 0)` melewati ambang (mis. `2000 m`), dilakukan *origin shift* sebesar `(-shiftX, -shiftY, -shiftZ)` secara sinkron pada:
  1. State fisika di Web Worker (`S.x`, `S.z`, dan referensi spline aktif) melalui pesan `originShift` di protokol worker,
  2. Posisi seluruh grup chunk render & `mirrorScene`,
  3. Posisi 3 `PointLight` bergulir dan mobil traffic.
- Karena `RollingStreetLights` dan shader kolam cahaya memakai $s$ relatif terhadap chunk/spline, pergeseran origin tidak menghasilkan kedipan sama sekali.

---

## 3. Tabrakan & Pencahayaan Mengikuti Spline

### A. Tabrakan 4 Sudut di Frame Spline (`src/physics/` tanpa impor `three`)
- Spline dievaluasi murni dalam TypeScript (`src/road/spline.ts`) menggunakan tabel *lookup* sampel padat per chunk (mis. tiap `2–5 m` + interpolasi Hermite/kubik) sehingga bisa dipanggil langsung dari Web Worker tanpa `three`.
- Untuk setiap langkah fisika `240 Hz`:
  1. Cari titik terdekat $s$ pada spline dari `(S.x, S.z)` (pencarian lokal dari $s$ frame sebelumnya — $O(1)$).
  2. Hitung frame lokal di $s$: titik pusat `P(s)`, tangent maju `T(s)`, dan normal kiri `N(s)`.
  3. Proyeksi 4 sudut OBB mobil (`carCornerXs` yang diperluas menjadi `carCornersWorld`) ke offset lateral $d = (corner - P(s)) \cdot N(s)$.
  4. Cek batas median `±medianHalfW` dan pembatas luar `±OUTER_BARRIER_X`, lalu terapkan koreksi penetrasi & impuls sepanjang normal dinding `N(s)` (mempertahankan perilaku pantulan & gesekan dinding dari `collideSlice500`).

### B. Lampu Jalan (`RollingStreetLights` & Tiang)
- Tiang dan kepala lampu di-*sample* tiap interval busur tetap $\Delta s = 25\text{ m}$ pada `P(s)` dengan orientasi mengikuti `T(s)`.
- `RollingStreetLights` (3 `PointLight` bergulir) beralih dari `poleZ = poleIdx * 25 + 12.5` menjadi `poleS = poleIdx * 25 + 12.5`, lalu membaca koordinat dunia `P(poleS) + N(poleS) * 5.8` pada tinggi lokal `Y(poleS) + 6.8` dengan *smoothstep* jarak yang sama.

---

## 4. Apa yang Rusak dari Asumsi Lurus & Datar Saat Ini

| Komponen | Asumsi lama (lurus `+Z`, datar `Y=0`) | Yang rusak di jalan spline | Rencana perbaikan |
|---|---|---|---|
| **Tabrakan** (`collideSlice500`) | Hanya cek `S.x` terhadap `±0.325` dan `±13.325` | Mobil keluar jalan / menabrak pembatas tak terlihat begitu tikungan berbelok dari `+Z` | Proyeksi 4 sudut ke offset lateral $d(s)$ sepanjang normal kurva `N(s)` |
| **Kolam cahaya shader** (`materials33.ts`) | Memakai `abs(positionWorld.x)` dan `mod(positionWorld.z, 25)` | Kolam cahaya PJU melenceng keluar aspal saat jalan berbelok atau menanjak | Gunakan UV jalan `(lateralM, s)` yang di-bake ke vertex attribute `uv` pada mesh dek jalan |
| **Marka & expansion joint** (`slice31.ts`) | `BoxGeometry` terpisah di `X` & `Z` konstan | Marka garis tepi/tengah dan sambungan melayang lurus keluar tikungan & tanjakan | Geometri marka & sambungan dibangun mengikuti sampel kurva spline (atau di-render langsung lewat UV shader aspal untuk menghemat draw call) |
| **Cermin lampu belakang** (`slice31.ts`, `materials33.ts`) | Cermin global `scale.y = -1` terhadap `Y = 0` & cek `abs(hitX) <= OUTER_BARRIER_X` | (1) Di tikungan, `hitX` bukan offset lateral jalan; (2) Di tanjakan/turunan (`Y != 0`), cermin terhadap `Y = 0` melayang di udara atau tenggelam di bawah aspal | (1) Hapus cek `hitX` (andalkan stencil `1` dek jalan yang otomatis mengikuti bentuk tikungan); (2) Di tanjakan/turunan, cerminkan posisi & orientasi lampu belakang terhadap bidang singgung lokal jalan `(P(s), U(s))` di posisi mobil |
| **Mobil & contact shadow** (`main.ts`, `contactShadow.ts`) | `car.position.y = 0`, tanpa pitch/roll kemiringan jalan | Mobil & bayangan mengambang atau menembus aspal saat tanjakan/turunan | Evaluasi `Y(s)` dan sudut kemiringan `slopePitch = atan2(dY, ds)` untuk menempelkan mobil & `playerShadow` ke permukaan jalan |
| **Noise aspal cermin** (`createMirrorFadeNode`) | Sampel `roadRough` memakai `(hitX, hitZ)` dunia | Masih bekerja di tikungan datar, namun di tanjakan ray ke `Y = 0` meleset | Proyeksi ray ke bidang singgung lokal jalan di posisi mobil (atau UV jalan) |

---

## 5. Cara Menguji Tiap Langkah & Target Performa

### Anggaran GPU: **Maksimal 8,0 ms**
- Baseline akhir **3.5** di Edge headed (`WebGPU`, `dpr 1.25`, preset `High`) saat ini: **`6,75 ms` GPU** dan **`135` draw calls** (`60 fps`).
- Sisa ruang anggaran untuk seluruh Fase 4 adalah **~`1,25 ms` GPU**.
- Strategi agar tetap di bawah `8,0 ms`:
  - Geometri dek jalan + pembatas dibangun sebagai satu *extruded strip* kontinu per chunk (bukan ratusan box kecil), menjaga jumlah segitiga dan draw call tetap setara atau lebih rendah dari 135 dc.
  - Evaluasi kolam cahaya memakai UV jalan yang sudah ada (biaya ALU sama dengan sebelumnya).
  - *Instancing* tetap dipakai untuk tiang lampu, rambu, dan gedung 3 lapis.

### Pengujian per Langkah
1. **Unit test (`vitest`):**
   - Kontinuitas posisi, yaw, dan elevasi antar chunk spline (`C1` gap = 0).
   - Tabrakan 4 sudut di tikungan kiri/kanan, kecepatan `200 km/jam` (mobil sejajar dinding, tidak mental/nyangkut).
   - `originShift`: posisi relatif mobil terhadap spline dan titik pantul tidak berubah setelah shift.
2. **Uji browser (Edge headed, `WebGPU dpr 1.25`):**
   - Jalankan preset `High` dengan `F3` aktif di tiap langkah: pastikan `gpu ms <= 8.0 ms`, `fps = 60`, draw call terkendali, nol kedipan, dan nol error console.

---

## 6. Rincian Langkah Kecil (Siap Dicoba Satu per Satu)

| Langkah | Ruang lingkup | Apa yang bisa Anda coba langsung |
|---|---|---|
| **4.1** | Modul `src/road/spline.ts` (murni tanpa `three`): generator segmen **lurus + tikungan lebar** berbasis seed, evaluator `sampleSpline(s)` + test kontinuitas. | Jalankan `npm test` untuk memverifikasi kurva & sambungan antar segmen. |
| **4.2** | Builder mesh jalan/pembatas/marka kontinu per chunk + **chunk pooling** (3–4 chunk) + **floating origin** (sinkron fisika worker & render). | Setir terus melewati beberapa tikungan lebar & jarak > 2 km; cek tidak ada *pop-in*, celah jalan, maupun *vertex jitter*. |
| **4.3** | **Tabrakan 4 sudut di frame spline** (`collideSpline`) + **tiang & `RollingStreetLights`** mengikuti kurva. | Tabrak guardrail/median di tengah tikungan pada 150–200 km/jam; cek sorot PJU mengikuti jalur belokan tanpa kedip. |
| **4.4** | **Shader aspal & cermin di tikungan:** kolam cahaya pakai UV jalan `(lateralM, s)`, hapus asumsi `hitX` di cermin (pakai stencil dek), sesuaikan penempatan traffic contoh di spline. | Cek pantulan lampu belakang & kolam cahaya PJU menempel rapi di aspal sepanjang tikungan; ukur GPU ms (target `≤ 8 ms`). |
| **4.5** | **Tanjakan & turunan (`Y(s)`):** profil elevasi halus, `Y` & kemiringan pitch mobil + *contact shadow*, serta cermin lampu belakang terhadap bidang lokal jalan. | Lewati tanjakan & turunan; cek roda/bayangan menempel aspal, pantulan lampu belakang tetap di bawah bemper (tidak tenggelam/melayang). |
| **4.6** | **Segmen terowongan:** geometri dinding & atap terowongan per segmen bertanda terowongan, lampu strip internal, penyesuaian fog/cahaya saat masuk–keluar. | Masuk dan keluar terowongan pada kecepatan tinggi; cek pencahayaan, tidak ada langit bocor, dan ukur GPU ms akhir (`≤ 8 ms`). |

---

Silakan tinjau rencana ini. Jika sudah sesuai, beri tahu apakah ada penyesuaian sebelum saya mulai menulis **Langkah 4.1**.
