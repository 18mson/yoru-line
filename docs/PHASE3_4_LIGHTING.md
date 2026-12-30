# Lapisan 3.4: Langit dan cahaya (rencana, menunggu persetujuan)

Target: suasana **malam kota hujan** sesuai `PLAN.md` (gelap, kontras tinggi, lampu jalan hangat, mobil pemain tetap terbaca), dengan **total GPU ≤ 8 ms di High**. Hujan & bloom tetap di 3.7, refleksi/SSR di 3.5.

## 1. Perbaikan sisa 3.3
- **Aspal lebih gelap:** turunkan albedo dasar aspal ke kisaran `#080a0e` agar kontras malam hujan lebih kuat.
- **Jendela lebih hangat, redup, dan bervariasi:** turunkan intensitas emissive jendela (~`0.42` vs `0.95`), dominan amber hangat dengan variasi kecerahan antar ruang kantor (`0.4..1.0`).
- **Garis lampu belakang tidak melewati bodi:** ukur ulang lebar bodi `car_sport.glb` tepat di `y = 0.575 m` dan perkecil bentang `x` (serta sesuaikan lengkung tepi) agar ujung garis merah benar-benar berada di dalam kontur bodi belakang.

## 2. Langit, IBL malam, dan fog
- **Langit gelap + glow horizon:** `scene.backgroundNode` (TSL) gradasi vertikal dari hampir hitam di zenith (`#020408`) ke glow kota biru-hangat redup di horizon (`#0d1422` / `#18120e`).
- **IBL malam:** `PMREMGenerator.fromScene(nightEnv)` berisi panel cahaya sodium hangat & LED kota di sekeliling horizon agar cat clearcoat biru dan guardrail memantulkan sorot malam.
- **Fog tipis:** `FogExp2(0x060910, 0.0030)` agar lapis gedung jauh menyatu lembut ke langit malam tanpa menghalangi pandangan.

## 3. Lampu jalan & lampu mobil (hemat GPU)
- **Usulan cara murah untuk lampu jalan (tanpa 40+ lampu real-time):**
  1. **Housing lampu emissive:** kepala lampu tiang median memakai material emissive sodium hangat (`#ffbe73`).
  2. **Kolam cahaya di aspal (`1` draw call):** `InstancedMesh` quad gradien radial lembut (`AdditiveBlending`, `depthWrite: false`, `polygonOffset`) di `Y = 0,016 m` di bawah tiap lengan lampu kiri & kanan.
  3. **2–3 `PointLight` bergulir:** ditempatkan hanya pada 2–3 tiang terdekat di depan/sekitar mobil pemain (berpindah tiap `25 m` mengikuti `z` mobil), sehingga bodi clearcoat pemain & mobil dekat mendapat sorot spekular lampu jalan yang bergerak tanpa membebani GPU.
- **Lampu depan & keterbacaan mobil pemain:** `SpotLight` lampu depan menerangi aspal & traffic di depan + `HemisphereLight` malam redup (`0x263654 / 0x0c0a08`) + IBL malam agar siluet mobil biru selalu terbaca.

## 4. Toggle & Verifikasi
- Checkbox **`3.4 Langit & Cahaya`** di panel Tuning: bila dimatikan, langsung kembali ke cahaya netral 3.1–3.3.
- Verifikasi di **WebGPU** dan **`?backend=webgl`**, cek `gpu ms` (target total ≤ 8 ms di High) dan `draw calls` di overlay `F3`, lalu berhenti untuk persetujuan sebelum lanjut ke **3.5 (Refleksi / SSR)**.
