# Yoru Express: Plan Grafik dan Prompt OpenCode

## Cara pakai

1. Taruh file ini di root proyek sebagai `PLAN.md`.
2. Salin `jalan-tol-malam.html` ke `reference/`.
3. Simpan 4-8 screenshot dari video acuan ke `reference/visual/`.
4. Tempel prompt di bagian bawah ke OpenCode.

Acuan malam hujan diambil dari satu screenshot; gerak dan cuaca lain belum dilihat. Jika berbeda, **screenshot yang menang**.

## Game

Nyetir di jalan tol Jepang malam hari yang ramai. Skor dari menyalip sedekat mungkin. Jalan dibuat otomatis, rasa nyetir mendekati simulator. Target desktop 60 fps.

## Target grafik dan detail

| Area | Detail |
|---|---|
| Aspal | PBR (albedo, normal, roughness), sedikit basah, tambalan, sambungan jembatan, marka aus, pantulan lampu memanjang |
| Tepi jalan | Guardrail, beton pembatas, peredam suara, reflektor, pilar |
| Properti | Lampu sodium dan LED, gantry, rambu hijau, terowongan, overpass |
| Kota | Gedung tiga lapis jarak, jendela menyala, billboard fiktif, lampu merah di atap |
| Mobil pemain | Cat clearcoat dengan pantulan lingkungan, kaca, lampu rem menyala, interior dan spion di kokpit |
| Traffic | Minimal 5 jenis dengan LOD, lampu depan, belakang, sein, dan rem |
| Cahaya | HDRI malam, IBL, reflection probe mengikuti mobil, clustered/tiled lights, contact shadow |
| Post-processing | ACES/AgX, bloom, motion blur, TAA, ambient occlusion, screen-space reflection, color grading |
| Kamera | Chase, kap, kokpit; FOV naik sesuai kecepatan; getaran halus |

SSR, motion blur, dan ambient occlusion mahal, jadi harus bisa dimatikan lewat preset Low, Medium, High.

## Acuan utama: malam hujan (dari screenshot)

| Elemen | Target |
|---|---|
| Suasana | Sangat gelap, kontras tinggi, langit hampir hitam |
| Aspal | Basah seperti cermin buram, pantulan lampu merah memanjang vertikal |
| Lampu | Lampu belakang traffic berupa garis merah dengan bloom, titik lampu jauh sebagai bokeh |
| Mobil pemain | Coupe sport biru (desain sendiri), garis lampu belakang selebar bodi, cat mengilap |
| Kamera | Chase rendah dan dekat, mobil mengisi sekitar sepertiga lebar layar potret |
| Efek | Motion blur di tepi, tetesan hujan, cipratan ban |
| HUD | Skor dan multiplier di atas tengah, jarak near miss (cm), minimap kiri bawah, takometer dan km/jam kanan bawah |

Kejar malam hujan dulu. Senja, salju, dan siang cerah menyusul setelah fase 6.
HUD dan mobil dibuat dengan desain sendiri, tanpa merek asli.

## Urutan lapisan render (fase 3)

Dikerjakan berurutan. Tiap lapisan punya toggle di overlay debug, disertai biaya frame time.

| Lapisan | Isi | Selesai jika |
|---|---|---|
| 3.1 Mesh | Jalan, pembatas, mobil, traffic tanpa material (abu-abu) | Proporsi dan skala benar |
| 3.2 Contact shade | Contact shadow di bawah mobil, ambient occlusion | Mobil tidak terlihat melayang |
| 3.3 Materials | PBR aspal basah, cat clearcoat, kaca, emissive | Tiap permukaan mudah dibedakan |
| 3.4 Langit dan cahaya | HDRI malam, IBL, lampu jalan, lampu mobil, fog | Suasana mirip screenshot |
| 3.5 Refleksi | Reflection probe, SSR di aspal basah | Lampu merah memantul memanjang |
| 3.6 Motion blur | Blur berbasis velocity | Rasa cepat tanpa mobil pemain ikut kabur |
| 3.7 Gambar akhir | TAA, bloom, hujan, tone mapping, color grading | 60 fps di preset High |

## Arsitektur

Vite, TypeScript, Three.js (WebGPURenderer, fallback WebGL 2, TSL untuk shader), Web Worker untuk physics, Zustand vanilla untuk UI.

```
src/physics  src/road  src/traffic  src/render  src/assets  src/game  src/audio  src/ui
```

## Aset

- Semua model dipanggil lewat ID di manifest. Model kosong = placeholder dari kode.
- 1 unit = 1 meter, Y ke atas, depan +Z, origin tengah bawah.
- Roda terpisah: `wheel_fl`, `wheel_fr`, `wheel_rl`, `wheel_rr`.
- Format GLB (OBJ dikonversi lewat Blender), tekstur KTX2.
- Tekstur dan HDRI CC0 dari Poly Haven atau ambientCG. Catat lisensi di `CREDITS.md`.
- Tanpa merek asli dan tanpa model hasil rip game.

## Fase

| Fase | Isi | Selesai jika |
|---|---|---|
| 1. Fondasi | Port prototipe, manifest | GLB uji bisa menggantikan placeholder |
| 2. Rasa nyetir | Physics 240 Hz, tuning, unit test | Stabil di 200 km/jam |
| 3. Potongan visual | 500 m jalan dengan kualitas target | Mirip screenshot acuan, 60 fps |
| 4. Jalan otomatis | Spline, chunk, seed, floating origin | 10 menit tanpa celah atau stutter |
| 5. Traffic dan skor | AI lajur, near miss, tabrakan | Satu run lengkap |
| 6. Suara dan poles | Audio, HUD, menu, preset grafik | Orang lain bisa main tanpa dijelaskan |

Potongan visual sengaja didahulukan, supaya batas kualitas dan performa ketahuan sebelum generator jalan dibuat.

---

## Prompt untuk OpenCode

```text
Baca PLAN.md, reference/jalan-tol-malam.html, dan semua gambar di
reference/visual/. Kalau kamu tidak bisa melihat gambar, katakan, lalu
pakai tabel target grafik di PLAN.md.

Kamu membangun game web Yoru Express sesuai PLAN.md. Prototipe HTML itu belum diuji;
pakai sebagai acuan perilaku, bukan kode yang pasti benar.

Aturan
1. Kerjakan satu fase per giliran, mulai dari fase 1. Berhenti setelah
   fase selesai dan tunggu persetujuan saya.
2. Sebelum menulis kode, tulis rencana singkat fase itu.
3. Cek dokumentasi versi three.js yang terpasang sebelum memakai API
   WebGPU atau TSL.
4. src/physics tidak boleh mengimpor three.js dan harus punya unit test.
5. Aset hanya lewat manifest. Jangan mengunduh aset tanpa lisensi jelas.
6. Setiap fase: jalankan build, typecheck, dan test.
7. Sediakan overlay debug: fps, frame time, draw call, segitiga.
8. Laporkan apa yang sudah diuji, yang belum, dan yang belum mirip acuan.
   Jangan klaim 60 fps tanpa angka dan spesifikasi mesin ujinya.

9. Acuan visual utama adalah bagian "malam hujan" di PLAN.md.

10. Fase 3 mengikuti urutan lapisan 3.1-3.7. Tunjukkan hasil tiap lapisan
    sebelum lanjut.

Mulai sekarang dengan rencana fase 1.
```
