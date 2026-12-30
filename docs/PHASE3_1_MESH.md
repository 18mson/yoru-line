# Lapisan 3.1: Mesh (rencana, menunggu persetujuan)

Sesuai urutan lapisan render Fase 3 di `PLAN.md`, lapisan 3.1 membangun potongan jalan tol sepanjang **500 m** dalam tampilan **abu-abu polos (clay / tanpa tekstur warna maupun emissive)** untuk memverifikasi proporsi, lebar lajur, dan skala sebelum masuk ke lapisan 3.2 (Contact shade).

## Bentuk & skala jalan tol (satuan meter, 1 unit = 1 m)
- **Badan jalan (500 m, +Z ke depan):** 3 lajur per arah (`3 × 3,5 m = 10,5 m`) + bahu dalam `0,75 m` + bahu luar `1,75 m` per sisi; dek layang bertingkat di `Y = 0` dengan ketebalan dek `1,4 m`, sambungan ekspansi tiap `25 m`, dan pilar beton di bawah dek tiap `35 m`.
- **Pembatas tengah (median barrier):** beton profil miring (tinggi `0,9 m`, lebar dasar `0,65 m`) di `X = 0` sepanjang 500 m.
- **Guardrail:** rel profil W-beam + tiang tiap `3 m` di tepi bahu luar (tinggi `0,75 m`), terpasang pada segmen tanpa peredam suara.
- **Peredam suara (sound barrier):** panel akustik tinggi `3,2 m` dengan tiang H tiap `4 m` di sisi luar dek pada sebagian segmen (misalnya `z = 120..360 m`), memberi variasi siluet khas jalan tol Jepang.
- **Lampu jalan:** tiang L-arm tinggi `9,5 m` tiap `35 m` di median (dua lengan menghadap kedua arah) atau tepi luar, dengan housing lampu terpisah.
- **Gantry:** 2 rangka portal baja melintang di atas seluruh lebar jalan (tiang kiri/kanan, balok truss di ketinggian bebas `≥ 5,5 m`, dan papan rambu persegi panjang polos di `z ≈ 160 m` dan `z ≈ 380 m`).
- **Jarak gedung dari jalan:** blok kota 3 lapis jarak di kiri dan kanan jalan tol:
  - Lapis dekat: `22–40 m` dari sumbu jalan (tinggi `18–45 m`) — cukup jauh dari peredam suara (~`14 m`), terasa rapat.
  - Lapis menengah: `45–95 m` (tinggi `35–90 m`).
  - Lapis jauh: `100–200 m` (tinggi `60–140 m`).
- **Mobil pemain & traffic (skala uji):** `car.player` (`car_sport.glb`) di lajur utama + 5 jenis mobil dari paket (`sedan`, `compact`, `suv`, `minivan`, `pickup`) diletakkan statis di beberapa lajur sebagai pembanding skala, seluruhnya ditimpa sementara oleh material clay abu-abu saat mode 3.1 aktif.

## Kontrol & verifikasi
- Tambahkan **panel Lapisan Render (3.1–3.7)** dengan toggle `3.1 Mesh (Clay)` beserta catatan frame time-nya di overlay debug.
- Gunakan `InstancedMesh` untuk elemen berulang (tiang lampu, segmen guardrail, panel peredam suara, pilar, gedung) agar draw call tetap rendah.
- Jalankan `typecheck`, `test`, dan `build`, lalu berhenti untuk Anda cek proporsi & skalanya di browser sebelum lanjut ke lapisan **3.2 (Contact shade)**.

## Catatan utang teknis (`DEFAULT_SPEC` vs `car_sport.glb`)
`DEFAULT_SPEC` di `src/physics/car.ts` tetap dipertahankan sampai model pemain final tersedia:
- `wheelbase`: `2.60 m` (model sport `2.452 m`, selisih `-0.148 m`)
- `track`: `1.55 m` (model sport rata-rata `1.371 m`, selisih `-0.179 m`)
- `wheelRadius`: `0.33 m` (model sport depan `0.300 m` / belakang `0.317 m`, selisih `-0.022 m`)
