# Rencana Fase 5 — Traffic AI, Tabrakan, Skor, & HUD

Status: **Langkah 5.1–5.5 selesai (5.1/5.2 di-commit; 5.3–5.5 diimplementasikan & terverifikasi otomatis + smoke test headless, menunggu persetujuan user; cek visual manual + ukur Edge headed belum)**.

---

## 1. Perilaku Traffic AI di Spline (`src/traffic/`)

Modul AI traffic ditulis murni dalam TypeScript tanpa impor `three` (berjalan di Web Worker bersama fisika `240 Hz` atau diupdate pada langkah tetap, lalu posisi/rotasi/status lampu dikirim ke thread render lewat buffer `Float64Array`):

1. **Mengikuti Lajur Spline:**
   - Setiap mobil NPC menyimpan koordinat spline `(s, d, v, laneIdx, targetLaneIdx, laneBlend, blinker, braking)` menggunakan `RoadSpline` yang sama dengan pemain & render.
   - **3 lajur kiri (searah pemain, `d > 0`):** kecepatan target `75–120 km/jam`, kepadatan default jauh lebih padat (parameter `sameDirRatio` / `sameDirCount` vs `oppDirCount`, misalnya `14` mobil searah dan `4` mobil lawan arah).
   - **3 lajur kanan (lawan arah, `d < 0`):** kecepatan target `-75–-110 km/jam` (menghadap `yaw + PI`), kepadatan lebih sedikit.
2. **Menggunakan 10 Model yang Ada (`MANIFEST`):**
   - Pool memakai seluruh 10 varian mobil KTX2 dari `src/assets/manifest.data.ts`: `car.compact`, `car.coupe`, `car.hatchback`, `car.minivan`, `car.offroad`, `car.pickup`, `car.sedan`, `car.sport`, `car.suv`, `car.wagon`.
   - Ke-10 GLB di-preload sekali saat startup dan di-clone ke pool (`16–20` slot) agar **nol stutter** saat mobil muncul di depan.
3. **Jaga Jarak & Menghindari Pemain:**
   - Tiap NPC memeriksa mobil NPC terdekat di depannya (mengikuti lajur atau lajur tujuan) dan **pemain** pada koridor samping berdasarkan setengah lebar kedua mobil (termasuk prediksi gerak lateral pemain 0,9 dtk dan lajur tujuan saat sedang bergeser).
   - Kecepatan dibatasi kurva pengereman kinematis (jarak berhenti + waktu reaksi 0,45 dtk, deselerasi nyaman 4,8 m/s²) ditambah formula jaga jarak lama; bila terlalu dekat atau waktu tabrakan < 1,05 dtk, NPC mengerem **darurat** hingga 12,5 m/s² dan menyalakan lampu rem.
   - Jika pemain berhenti mendadak dan NPC sudah berhenti terlalu mepet (< 5 m) sementara lajur tidak bisa pindah, NPC **mundur dulu** (±2,2 m/s) setelah memastikan belakang bebas, sampai jarak ≥ 8,5 m atau maksimal 2,4 dtk.
4. **Pindah Lajur dengan Sein:**
   - Jika NPC terhambat mobil lebih lambat atau pemain di depannya (`desiredSpeed < 0,92–0,88 × targetSpeed`, atau perlu rem darurat), AI mengecek lajur sebelah pada sisi jalan yang sama (`laneIdx ± 1`).
   - Lajur tujuan harus aman terhadap seluruh NPC lain dan **lintasan pemain** (posisi sekarang + prediksi 3 dtk); NPC tidak akan menyalakan sein jika jarak ke pemain lebih kecil dari `kecepatan × 1,1 dtk + 1 m`, dan pindah lajur dibatalkan bila lajur tujuan terhalang saat fase sein.
   - Jika aman, NPC menyalakan **sein kiri/kanan** (`blinker = -1 | 1`, berkedip `~1,5 Hz`) selama **1,1 dtk sebelum bergerak**, lalu bergeser lateral halus (*smoothstep* selama `1,6 dtk`) menuju pusat lajur baru, lalu mematikan sein.
5. **Muncul & Daur Ulang di Luar Jarak Pandang (Sesuai Kecepatan Relatif):**
   - Zona aktif traffic adalah `[s_player - 120 m, s_player + 520 m]` (di luar `fog far = 460 m` di depan dan di luar kamera belakang `-30 m`).
   - Saat mobil didaur ulang:
     - Jika mobil **lebih cepat** dari pemain (`v_rel > 0`, mis. pemain diam `0 km/jam` atau melaju `80 km/jam` di jalur searah), mobil baru **spawn dari belakang** di luar pandangan (`s_player - 110..-70 m`) agar menyalip pemain secara alami.
     - Jika mobil **lebih lambat** dari pemain (`v_rel <= 0`, mis. pemain melaju `250 km/jam` atau untuk seluruh mobil lawan arah), mobil baru **spawn dari depan** di luar pandangan (`s_player + 470..520 m`).
   - Setiap spawn melakukan cek jarak aman terhadap seluruh NPC lain pada lajur yang sama agar **tidak pernah saling tumpang tindih**, dan kecepatan awal NPC baru dibatasi bila ada mobil lain yang muncul dekat di depannya.
   - Saat *floating origin* menggeser koordinat, `(s, d)` spline tidak terpengaruh sama sekali; posisi dunia untuk render cukup dievaluasi dari `spline.sampleAt(s)`.

---

## 2. Tabrakan dengan Traffic

- **Deteksi OBB-vs-OBB 2D (`240 Hz` di worker):**
  - Menggunakan ukuran sebenarnya dari `MANIFEST[id].size` untuk pemain (`1,77 × 3,91 m`) dan tiap model NPC.
  - Broad-phase cepat: hanya cek NPC dengan `|s_npc - s_player| < 12 m`.
  - Narrow-phase: *Separating Axis Theorem* (SAT) 2D antara 2 OBB di bidang `(x, z)` menghasilkan normal kontak dan kedalaman penetrasi.
- **Respons Fisika & Kondisi Akhir Run:**
  - **Senggolan ringan / samping** (kecepatan relatif normal benturan $< 35\text{ km/jam}$): dorong keluar penetrasi, terapkan impuls momentum + torsi *yaw* sesuai massa relatif, kurangi kecepatan, dan **reset multiplier ke `1×`** (pemain masih bisa lanjut menyetir).
  - **Tabrakan keras / adu banteng** (kecepatan relatif benturan $\ge 35\text{ km/jam}$ atau tabrakan dari belakang/depan keras): terapkan impuls benturan + picu status **Akhir Run** (*crash*).
  - **Setelah Akhir Run:** input dikunci dan mobil direm otomatis (tanpa setir) sampai berhenti; tabrakan fisik tetap dihitung setiap langkah agar mobil yang masih meluncur tidak menembus NPC. Popup `AKHIR RUN` baru muncul setelah mobil tenang (≤ 2 km/jam, yaw rate ≤ 0,15 rad/s selama 0,35 dtk; maks 15 dtk) dan menampilkan ringkasan lengkap + tombol **Main Lagi** (`R`/klik) yang mereset mobil, traffic, skor, dan multiplier. Overlay debug `F3` default mati; panel Tuning default tertutup.
  - **Near miss (5.4):** jarak Eucliden minimum OBB (`obbGap`), `0 < gap ≤ 120 cm`, kecepatan relatif `≥ 15 km/jam`, tanpa kontak, 1× per lintasan per mobil (lepas pada `> 140 cm`, siap ulang `> 250 cm`). Bonus `≤30 cm +500`, `≤70 cm +250`, `≤120 cm +100` dikali multiplier saat itu; multiplier `+0,5×` (maks `10×`), timer kombo `5 dtk` di-reset penuh (habis → `1×`); senggolan mereset multiplier ke `1×`. Implementasi murni: `src/traffic/runScore.ts` (`RunTracker`) + unit test `runScore.test.ts`.

---

## 3. Skor, Near Miss (cm), Multiplier, & Akhir Run

1. **Skor Berjalan:**
   - Bertambah kontinu saat melaju di atas `80 km/jam`: $\Delta\text{skor} = \text{rate}(v) \cdot \text{multiplier} \cdot \Delta t$ (makin cepat di atas `80 km/jam`, poin per detik makin tinggi; **tanpa bonus melawan arus**).
2. **Near Miss dalam Sentimeter (`cm`):**
   - Dihitung dari **jarak minimum antar-OBB** di bidang `(x, z)` dengan memperhitungkan **arah hadap** (`psi` pemain dan `yaw` NPC, termasuk sudut miring saat menyalip atau di tikungan), bukan sekadar selisih `d` sejajar sumbu.
   - Saat jarak OBB-ke-OBB `0 < gapCm <= 120 cm` pada kecepatan relatif $\ge 15\text{ km/jam}$ tanpa benturan (1× pemicu per lintasan per mobil):
     - **Bonus poin** berjenjang menurut jarak cm (mis. `<= 30 cm`: `+500`, `<= 70 cm`: `+250`, `<= 120 cm`: `+100`) × multiplier.
     - **Multiplier** naik `+0,5×` (maksimal `10×`) dan **timer kombo** (`5 dtk`) di-reset penuh.
     - Munculkan indikator jarak tepat dalam **cm** (contoh: `NEAR MISS 24 cm`).
3. **Akhir Run:**
   - Terjadi saat **tabrakan keras** dengan traffic (atau tombol akhiri run).
   - Menampilkan ringkasan: **Skor Total**, **Jarak (km)**, **Kecepatan Puncak (km/jam)**, **Total Near Miss** & **Near Miss Terdekat (cm)**, serta tombol **Main Lagi** (reset mobil, traffic, skor, dan multiplier).

---

## 4. HUD Sesuai Acuan

Mengikuti bahasa visual HUD gelap transparan + aksen amber (`#ffb547`) yang sudah ada:
- **Kiri bawah:** Speedometer besar (`km/jam`), gigi, bar RPM (sudah ada).
- **Atas tengah / kiri atas:**
  - **Skor** (angka tabular besar), **Multiplier** (`×1.0`..`×10.0`) dengan bar waktu kombo, serta **Jarak (km)**.
  - **Toast Near Miss:** muncul singkat di dekat atas-tengah dengan jarak dalam **`cm`**, bonus poin, dan multiplier baru.
- **Tengah layar (hanya saat Akhir Run):** kartu ringkasan run + tombol **Main Lagi** (`R` juga langsung memulai ulang).
- **Panel `#tune` & Overlay `F3`:** tetap dipertahankan (`F3` menampilkan `fps`, `frame ms`, `cpu/gpu ms`, `draw calls`, `segitiga`).

---

## 5. Anggaran GPU, Draw Call, & CPU

- **Baseline saat ini (Edge headed, `WebGPU dpr 1.25`, spline aktif):** `6,60 ms` GPU, `127` draw calls, `66.716` segitiga (`60 fps`).
- **Target Fase 5:**
  - **GPU `<= 8,0 ms`:**
    - Pool `18` slot traffic (pada satu waktu hanya `~10–12` mobil berada di dalam `fog far = 460 m`; mobil di luar `480 m` di-`visible = false` agar tidak ikut *frustum/render*).
    - **Cermin lampu belakang NPC** tetap memakai **1 `InstancedMesh`** (emitor) + **1 `InstancedMesh`** (okluder bodi) untuk seluruh pool traffic — **0 tambahan draw call** dibanding 5 mobil contoh sebelumnya.
    - **Contact shadow traffic** memakai **1 `InstancedMesh`** (atau mesh tersembunyi di luar jarak pandang).
    - **Lampu rem & sein NPC:** tiap mobil punya mesh lampu rem & sein kecil yang di-toggle `visible` hanya saat menyala (menggunakan material bersama, tanpa kompilasi shader baru).
  - **Draw calls:** target **`<= 200` draw calls** saat traffic penuh terlihat (tergantung jumlah sub-mesh per GLB di dalam `480 m`).
  - **CPU:** update AI + tabrakan OBB `18` mobil di worker **`< 0,25 ms`** per tick `240 Hz`; update matriks render di main thread **`< 0,5 ms`**.

---

## 6. Langkah Kecil (Siap Dicoba Satu per Satu)

| Langkah | Ruang lingkup | Apa yang bisa Anda coba langsung |
|---|---|---|
| **5.1** | Modul `src/traffic/traffic.ts` (murni tanpa `three`): AI lajur di spline, jaga jarak, pindah lajur dengan fase sein, spawn/despawn di luar `460 m` + unit test AI. | Jalankan `npm test` untuk memverifikasi jaga jarak, urutan sein → pindah lajur, dan daur ulang di luar jarak pandang. |
| **5.2** | Pool **10 model GLB** di render (`slice31.ts`), lampu rem & sein berkedip, contact shadow, serta cermin lampu belakang dinamis mengikuti pool traffic. **Cek draw call 10 model lebih awal; jika total melewati 200 draw calls, usulkan instancing atau penggabungan mesh.** | Nyetir di jalan spline di antara traffic yang melaju, menyalip dengan sein, dan cek visual lampu rem/sein/cermin + GPU ms + draw calls. |
| **5.3** | Tabrakan **OBB pemain vs traffic** di worker (`240 Hz`) dengan respons impuls senggolan ringan vs tabrakan keras (*akhir run*) + unit test tabrakan. | Senggol samping mobil NPC (laju berkurang) vs tabrak keras (picu akhir run). |
| **5.4** | Sistem **skor**, deteksi **near miss (`cm`)**, **multiplier**, dan kombo timer + unit test near miss. | Lewati mobil NPC mepet tanpa menyentuh dan verifikasi jarak `cm` serta kenaikan multiplier di console/HUD. |
| **5.5** | **HUD skor/multiplier/near-miss/jarak** & layar **Akhir Run** + pengukuran final **GPU ms, draw calls, dan CPU** di Edge headed (`<= 8,0 ms`). | Mainkan satu run lengkap dari awal sampai crash/ringkasan dan tombol Main Lagi. |

---

Silakan tinjau rencana ini. Jika sudah sesuai, beri tahu untuk mulai **Langkah 5.1**.
