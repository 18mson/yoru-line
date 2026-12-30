# Lapisan 3.5: Refleksi di aspal basah (rencana, menunggu persetujuan)

Target: pantulan memanjang vertikal di aspal basah (lampu jalan, lampu belakang mobil pemain & traffic termasuk di kejauhan, jendela gedung, dan rambu gantry), dengan sisa jatah GPU ketat sebelum 3.6 (motion blur) dan 3.7 (TAA, bloom, hujan).

## Perbandingan pendekatan & perkiraan biaya GPU

| Opsi | Cara kerja | Kelebihan | Kekurangan | Perkiraan biaya GPU |
|---|---|---|---|---|
| **A. `SSRNode` (Screen-Space Reflection)** | Ray-march di ruang layar dari `prePass` (depth + normal) + blur roughness. | Tanpa pass render scene kedua. | Butuh `prePass` + ray-march banyak langkah; **lampu belakang traffic di kejauhan & tepi layar mudah terpotong/putus**; paling mahal. | **~3,0 – 6,0 ms** |
| **B. Planar `reflector()` resolusi rendah + stretch vertikal *(disarankan)*** | Pass refleksi bidang datar `Y = 0` pada resolusi ~`0,3×` layar (hanya ~9% piksel) + blur memanjang vertikal mengikuti `roughnessMap` aspal. | **Memantulkan seluruh lampu belakang traffic (termasuk yang jauh), lampu jalan, jendela, & rambu dengan utuh** tanpa artefak screen-space; garis merah memanjang alami di aspal basah. | Hanya akurat di permukaan datar (cocok untuk dek jalan tol 500 m; di fase 4 jalan menanjak/berbelok perlu peredaman jarak). | **~1,5 – 2,8 ms** |
| **C. Analitik / IBL murah (untuk Low & Medium)** | Sorot specular memanjang di shader aspal dari IBL + posisi lampu/traffic tanpa pass ekstra. | Hampir gratis, jalan di semua preset rendah. | Tidak memantulkan bentuk jendela/rambu secara dinamis. | **~0,1 – 0,3 ms** |

## Rencana implementasi yang diusulkan
1. **Preset & toggle:**
   - Preset **High** memakai **Opsi B (Planar `reflector()` `0,3×` + blur memanjang vertikal di TSL)** — atau **Opsi A (`SSRNode`)** jika Anda ingin menguji perbandingan keduanya langsung.
   - Preset **Low / Medium** mematikan refleksi berat (`PLAN.md`), memakai **Opsi C** ringan agar tetap 60 fps.
2. **Peredaman kolam cahaya:**
   - Turunkan `pbr.roadPoolIntensity` dari `0,28` ke kisaran **`0,10–0,14`** saat refleksi 3.5 aktif, supaya pantulan memanjang lampu jalan & lampu merah traffic menonjol jelas di aspal basah.
3. **Pengukuran & batas:**
   - Tambah toggle **`3.5 Refleksi`** di panel Tuning dan baris biaya GPU (`off` vs `on`) di `F3` untuk WebGPU dan `?backend=webgl`.
   - Berhenti setelah 3.5 untuk cek tampilan & biaya GPU sebelum lanjut ke **3.6 (Motion blur)**.
