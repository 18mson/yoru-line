# Fase 2: Rasa nyetir (rencana, menunggu persetujuan)

## 0. Pencahayaan (sebelum yang lain)
- Penyebab dugaan: three r188 memakai satuan cahaya fisik, sedangkan nilai prototipe dibuat untuk three 0.147.
- Naikkan intensitas Hemisphere, Directional, dan SpotLight lampu depan; tambahkan `toneMappingExposure`.
- Tambahkan slider sementara untuk exposure dan multiplier cahaya di panel tuning, supaya Anda bisa menilai langsung di browser.
- Saya tidak bisa melihat layar, jadi nilai akhirnya perlu keputusan Anda. Slider dihapus setelah nilainya disepakati.

## 1. Physics ke Web Worker
- `src/physics/worker.ts` menjalankan step tetap 240 Hz dan tabrakan oval. Tetap tanpa three.js.
- Main thread mengirim input dan tuning. Worker mengirim snapshot (state sekarang dan sebelumnya) tiap frame lewat Float64Array transferable. Main thread menginterpolasi.
- Kasus tepi: tab tidak aktif (batasi akumulator), reset, dan pergantian gigi lewat pesan.
- `stepCar` tetap fungsi murni, jadi test unit tidak butuh worker.

## 2. Metrik debug
Dihitung di physics, ditampilkan di overlay F3:
- yaw rate (rad/s dan deg/s)
- sudut slip bodi β = atan(v/u)
- sudut slip ban terbesar (depan dan belakang)
- slip ratio ban terbesar (traksi dan rem)

## 3. Test 200 km/jam (55,6 m/s), di `src/physics/stability.test.ts`
Mobil dimulai langsung di 200 km/jam, gigi 6, tanpa pembatas jalan.

| Skenario | Input | Lulus jika (usulan, bisa diubah) |
|---|---|---|
| Lurus | gas menahan 200, 20 detik | `|yaw rate|` < 0,01 rad/s, `|β|` < 0,5°, simpangan samping < 0,5 m, tanpa NaN |
| Belok halus | steer 10% selama 3 detik, lalu lurus | yaw rate konvergen (tanpa osilasi tumbuh), `|β|` < 5°, kembali stabil < 3 detik setelah steer dilepas |
| Rem keras | rem penuh, ABS menyala, lurus | berhenti, deselerasi puncak ≤ 1,3 g, `|β|` < 2°, slip ratio ban tidak melewati -0,25, tanpa NaN |
| Rem keras + belok halus | gabungan | tidak berputar (`|β|` < 10°) |

Jika ada yang gagal, saya tuning (redaman suspensi, batas steer di kecepatan tinggi, ABS, gaya aero) dan melaporkan perubahan dan alasannya. Tuning rasa subjektif tetap Anda yang menilai di browser.

## Di luar fase ini
`WebGPURenderer`, TSL, dan migrasinya: awal fase 3, sebelum lapisan 3.1.

## Urutan kerja dan pemeriksaan
0 lalu 2 lalu 3 lalu 1 (worker terakhir, agar tuning diuji dulu pada `stepCar` murni), lalu typecheck, test, build. Laporan akhir menyebut yang diuji dan yang belum.
