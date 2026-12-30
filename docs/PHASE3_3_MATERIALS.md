# Lapisan 3.3: Materials (rencana, menunggu persetujuan)

Sesuai `PLAN.md` (bagian "malam hujan" dan urutan lapisan 3.3), lapisan ini menggantikan tampilan clay abu-abu dengan material PBR dan emissive yang mudah dibedakan sebelum masuk ke pencahayaan malam (3.4) dan refleksi/SSR (3.5).

## Cakupan Lapisan 3.3
1. **Aspal basah (TSL / PBR):**
   - Tekstur prosedural/tiled (tanpa unduhan tanpa lisensi): albedo aspal gelap (`~0x12151a`), micro-normal aspal, roughness bervariasi (`0.18–0.55` dengan alur roda lebih basah/licin dan tambalan lebih kasar), serta sambungan jembatan logam/karet lebih gelap dan matte.
   - Marka jalan cat putih/kuning sedikit aus (roughness tinggi ~`0.75` agar kontras dengan aspal basah).
2. **Tepi jalan & properti:**
   - Beton median & peredam suara (matte kasar `roughness ~0.9`), guardrail baja (`metalness 0.8, roughness 0.38`), reflektor tepi oranye/merah, tiang lampu & gantry baja galvanis, serta papan rambu tol hijau Jepang (`#0b5d38`) dengan teks/garis putih prosedural.
3. **Gedung kota (3 lapis jarak):**
   - Fasad gelap + tekstur jendela menyala (`emissiveMap` kuning hangat & biru dingin, kepadatan lebih tinggi di lapis dekat/menengah, titik lampu merah atap di gedung tinggi, dan beberapa billboard fiktif).
4. **Mobil pemain & traffic (kembalikan material asli GLB + upgrade):**
   - Matikan clay override pada mobil; cat bodi mobil pemain dibuat biru sport mengilap dengan `clearcoat: 1.0, clearcoatRoughness: 0.08`, kaca gelap (`roughness: 0.05, metalness: 0.9`), dan lampu belakang/depan emissive (lampu rem menyala lebih terang saat `brk > 0` atau berhenti).
5. **Toggle & catatan:**
   - Tambah toggle **`3.3 Materials`** di panel Tuning (bisa kembali ke Clay 3.1 untuk perbandingan) + biaya `3.3 mat ms` di overlay debug.
   - Tetap memakai lampu netral 3.1–3.2 sampai **3.4 (Langit dan cahaya)**; suasana gelap malam hujan dan pantulan memanjang diselesaikan di 3.4–3.5.
   - Jika AO dinamis masih > 3 ms pada pengujian 3.2 Anda, AO statis (baked) untuk jalan, sambungan, dan pembatas dapat ditambahkan di sini atas persetujuan Anda.
