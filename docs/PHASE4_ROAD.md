# Rencana Fase 4 — Jalan Otomatis (Spline, Elevasi, Terowongan, & Floating Origin)

Status: **Menunggu persetujuan user** (belum ada kode yang ditulis; lapisan 3.6 dan 3.7 ditunda sesuai arahan).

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
