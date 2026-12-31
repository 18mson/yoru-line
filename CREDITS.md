# Credits

Setiap aset eksternal wajib dicatat di sini (nama, sumber, lisensi, dan catatan perubahan) dan didaftarkan di `src/assets/manifest.data.ts`.

| Aset | Sumber | Lisensi | Catatan |
|---|---|---|---|
| **Car** (mobil pemain `public/models/car_player.glb`) | [Tech developers — Car](https://sketchfab.com/3d-models/car-2f00a5cb6263445cbee828fabd7e0632) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Model diubah: 35 material dikonsolidasikan menjadi 13 peran (Body, Detail, Glass, Lens, Trim, Chrome, Interior, Headlight, Taillight, TaillightRed, Tire, Rim, Brake), geometri 268.478 → 57.711 segitiga (meshoptimizer), 4 tekstur dikonversi ke KTX2 maks 1024 px, 4 roda dipisah ke node `wheel_fl/fr/rl/rr` ber-pivot poros, skala panjang 3,91 m & lebar bodi 1,77 m. Lampu dan efek material disesuaikan. |
| **Generic passenger car pack** (10 mobil: compact, coupe, hatchback, minivan, offroad, pickup, sedan, sport, suv, wagon) | [Comrade1280 di Sketchfab](https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Model diubah: dipecah menjadi 10 GLB (`public/models/car_*.glb`), `Cylinder001` dibuang, diluruskan ke +Z dengan origin tengah bawah, roda dipisah (`wheel_fl/fr/rl/rr`) dengan pivot di poros, tekstur diperkecil maks 1024px dan dikonversi ke KTX2. |
| **Tekstur lingkungan & jalan (lapisan 3.3)** (aspal, marka jalan, rambu gantry, jendela gedung) | Dibuat prosedural di kode (`src/render/materials33.ts`) | — | Dihasilkan lewat HTML5 Canvas tanpa aset eksternal. |
