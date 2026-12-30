# Credits

Setiap aset eksternal wajib dicatat di sini (nama, sumber, lisensi, dan catatan perubahan) dan didaftarkan di `src/assets/manifest.data.ts`.

| Aset | Sumber | Lisensi | Catatan |
|---|---|---|---|
| **Generic passenger car pack** (10 mobil: compact, coupe, hatchback, minivan, offroad, pickup, sedan, sport, suv, wagon) | [Comrade1280 di Sketchfab](https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Model diubah: dipecah menjadi 10 GLB (`public/models/car_*.glb`), `Cylinder001` dibuang, diluruskan ke +Z dengan origin tengah bawah, roda dipisah (`wheel_fl/fr/rl/rr`) dengan pivot di poros, tekstur diperkecil maks 1024px dan dikonversi ke KTX2. |
| **Tekstur lingkungan & jalan (lapisan 3.3)** (aspal, marka jalan, rambu gantry, jendela gedung) | Dibuat prosedural di kode (`src/render/materials33.ts`) | — | Dihasilkan lewat HTML5 Canvas tanpa aset eksternal. |
