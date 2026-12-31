# Kredit & lisensi audio

Semua berkas di folder ini berasal dari rekaman berlisensi **CC0 1.0 Universal (Public Domain Dedication)** —
boleh dipakai komersial, diubah, dan tidak wajib atribusi. Kredit dicantumkan sebagai bentuk terima kasih.

| Berkas | Sumber | Pembuat | Lisensi | Perubahan |
|---|---|---|---|---|
| `engine_loop.wav` | [racing car engine sound loops](https://opengameart.org/content/racing-car-engine-sound-loops) (`loop_3_0.wav`) | domasx2 | CC0 1.0 | Tidak diubah (loop 0,616 dtk, 44,1 kHz mono 16-bit). Dipotong dari rekaman domain publik `pdsounds.org`. |
| `tire_squeal.wav` | [Tires Squeaking.aif](https://freesound.org/people/RutgerMuller/sounds/104026/) (Freesound #104026) | RutgerMuller | CC0 1.0 | Cuplikan 0,28–0,98 dtk, loop crossfade 0,12 dtk, normalisasi puncak 0,85, 44,1 kHz mono 16-bit. |
| `scrape_loop.wav` | [Metal Scrape](https://freesound.org/people/magnuswaker/sounds/530075/) (Freesound #530075) | magnuswaker | CC0 1.0 | Cuplikan 0,22–0,98 dtk, loop crossfade 0,12 dtk, normalisasi puncak 0,85, 44,1 kHz mono 16-bit. |
| `crash.mp3` | [Car Crash](https://freesound.org/people/squareal/sounds/237375/) (Freesound #237375) | squareal | CC0 1.0 | Dipotong 3,35 dtk, fade-out 0,4 dtk, gain +1,15 (puncak -2 dBFS, tanpa clipping), encode MP3 128 kbps. |
| `impact.mp3` | [Collision](https://freesound.org/people/qubodup/sounds/332058/) (Freesound #332058) | qubodup | CC0 1.0 | Fade-out 0,16 dtk, encode MP3 128 kbps. |

Teks lisensi:
- CC0 1.0: https://creativecommons.org/publicdomain/zero/1.0/
- Freesound: https://freesound.org/ (lisensi tercantum di halaman masing-masing suara)

Lapisan desir jalan, angin, knalpot, dan sub-bass mesin disintesis langsung di peramban lewat Web Audio API
(`src/audio/carAudio.ts`), tanpa berkas tambahan.
