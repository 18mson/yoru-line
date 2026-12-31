# Credits

Setiap aset eksternal wajib dicatat di sini (nama, sumber, lisensi, dan catatan perubahan) dan didaftarkan di `src/assets/manifest.data.ts`.

| Aset | Sumber | Lisensi | Catatan |
|---|---|---|---|
| **1990s Sedan** (mobil pemain `public/models/car_player.glb`) | [Grab3D — 1990s Sedan](https://grab3d.com/models/vehicles/1990s-sedan/) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | Model diubah: 18 material (duplikat per roda) dikonsolidasikan menjadi 6 (`Body`, `Glass`, `Trim`, `Tires`, `Rim`, `Hubcap`), 5 tekstur (body base/normal/metal-rough, ban color/normal) dikonversi ke KTX2 maks 1024 px, lebar X disesuaikan agar visual 1,77 m cocok dengan OBB fisika, node roda dinormalisasi ke `wheel_fl/fr/rl/rr`, geometri 19.368 segitiga dipertahankan. |
| **Generic passenger car pack** (10 mobil: compact, coupe, hatchback, minivan, offroad, pickup, sedan, sport, suv, wagon) | [Comrade1280 di Sketchfab](https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Model diubah: dipecah menjadi 10 GLB (`public/models/car_*.glb`), `Cylinder001` dibuang, diluruskan ke +Z dengan origin tengah bawah, roda dipisah (`wheel_fl/fr/rl/rr`) dengan pivot di poros, tekstur diperkecil maks 1024px dan dikonversi ke KTX2. |
| **Tekstur lingkungan & jalan (lapisan 3.3)** (aspal, marka jalan, rambu gantry, jendela gedung) | Dibuat prosedural di kode (`src/render/materials33.ts`) | — | Dihasilkan lewat HTML5 Canvas tanpa aset eksternal. |
