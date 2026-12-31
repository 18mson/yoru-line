# Yoru Express — Panduan Singkat Kontributor/AI

Game balap malam Three.js (WebGPU + fallback WebGL2) dengan fisika mobil di Web Worker.
Dokumen ini sengaja pendek. `HANDOVER.md` (~69 KB) adalah catatan sejarah/keputusan; jangan dibaca
seluruhnya — cari bagian yang perlu dengan `grep -n` lalu baca potongannya saja.

## Perintah

```bash
npm run dev        # Vite dev server
npm run typecheck  # tsc --noEmit (strict, noUnusedLocals/Parameters)
npm test           # vitest run (34 file, 218 test, tanpa browser/DOM)
npm run verify     # typecheck + test — jalankan sebelum selesai
npm run build      # typecheck + vite build
```

Alias `three` → `three/webgpu` diatur di `vite.config.ts`. Selalu impor dari `three/webgpu`
(atau `three/tsl` untuk node shader), bukan `three`.

## Peta Kode

| Lokasi | Tanggung jawab |
| --- | --- |
| `src/main.ts` | Composition root tipis + game loop `requestAnimationFrame`; merangkai modul di bawah |
| `src/game/` | Sisi runtime: `physicsClient.ts` (bridge worker), `playerRig.ts` (mobil/lampu/bayangan), `cameraRig.ts` (chase/samping/eksperimental + shake/FOV), `collisionFx.ts` (event tabrakan → spark, audio, rumble, flash), `input.ts`, `bench.ts` (benchmark GPU + ablation), `sideCamera.ts`, `collisionFeedback.ts` |
| `src/ui/` | `store.ts` (Zustand vanilla, satu sumber state UI), `controls.ts` (binding panel DOM ↔ store), `hud.ts` (speedometer, skor, toast near-miss, layar akhir run), `debug.ts` (overlay F3) |
| `src/render/` | `renderer.ts` (backend/DPR), `pipeline.ts` (AO/TAA/bloom/grading), `slice31.ts` (builder dunia + API `Slice31World`), `splineRoad.ts`, `trafficRender.ts`, `lighting34.ts`, `weather37.ts`, `world.ts`, `collisionSparks.ts`, `lamp*`, `neonSigns.ts`, `materialUniforms.ts`, `pbrMaterials.ts`, `carMaterials.ts`, `materials33.ts` (facade kompatibilitas) |
| `src/physics/` | `car.ts` (model/state/tuning), `sim.ts` (step simulasi), `worker.ts` + `protocol.ts` (pesan worker) — diuji oleh `car/sim/stability/steering.test.ts` |
| `src/traffic/` | `traffic.ts` (spawn/gerak NPC), `collision.ts` (OBB), `collisionEvents.ts`, `runScore.ts` (skor/kombo/near-miss) |
| `src/road/` | Matematika jalan: `spline.ts`, `slice500.ts`, `oval.ts` |
| `src/audio/` | `carAudio.ts` (Web Audio) + `audioMath.ts` (rumus murni) |
| `src/assets/` | `loader.ts`, `manifest.ts`, `placeholders.ts` |

Data flow per frame:
`input` → `PhysicsClient.setInput` → worker (`physics/worker.ts` + `sim.ts`) → `poseAt`/state/events/traffic →
`PlayerRig`/`CameraRig`/`CollisionFx`/`Hud` + `Slice31World.updateLoop` → `Weather37` → `Benchmarks` →
`ScenePipeline.render` → `DebugOverlay`.

State UI: DOM `controls.ts` → `uiStore` action → subscriber di `main.ts` menerapkan perubahan ke
physics/world/rig/pipeline. Komponen yang butuh state membaca `uiStore.getState()`.

## Mau Mengubah Apa?

- **Slider/opsi panel UI**: tambah field + default + action di `src/ui/store.ts`, binding DOM di
  `src/ui/controls.ts` (dan `sync()` bila perlu), checkbox/label di `index.html`, lalu reaksi di
  subscriber `src/main.ts`.
- **Toggle efek render**: sama seperti UI, plus flag di `BenchFrameState`/`prepareFrame` (`src/game/bench.ts`)
  bila benchmark perlu mengukurnya. Prefer uniform/shader flag daripada rekompilasi material.
- **Material/shader**: tekstur prosedural & material jalan/gedung/cermin → `src/render/pbrMaterials.ts`;
  material/tetesan air/lampu mobil → `src/render/carMaterials.ts`; uniform lampu bersama →
  `src/render/materialUniforms.ts`. `materials33.ts` hanya re-export facade; import langsung modul baru.
- **Geometri dunia / jalan / NPC**: `slice31.ts` (API `Slice31World`), `splineRoad.ts`, `trafficRender.ts`.
- **Fisika, tabrakan, skor**: `src/physics/sim.ts`, `src/traffic/*`. Logika murni diuji di `*.test.ts`
  berdampingan; tidak perlu DOM.
- **HUD / layar akhir run / toast**: `src/ui/hud.ts` (input dari `physics.run`).
- **Tooltip overlay F3**: `src/ui/debug.ts` (`Metrics` + teks di `tick`).
- **Benchmark/ablation**: `src/game/bench.ts` (pasangan off/on 3.5–3.7 memakai `completePair`).
- **Kamera**: `src/game/cameraRig.ts` (+ `sideCamera.ts` untuk POV samping).

## Invarian & Tips Hemat Token

- Jangan menaruh logika baru langsung di `main.ts`; buat kelas/fungsi di modul `game/`/`ui/`/`render/`
  lalu panggil dari loop.
- Pertahankan perilaku yang sudah ada: `npm run verify` wajib hijau. Test ada di samping modul
  (`src/**/*.test.ts`), dijalankan Vitest tanpa browser.
- `three/webgpu`: `renderer.info.autoReset = false`; draw call dihitung manual. Timer GPU memakai
  `GPUTimer` (dibungkus `Benchmarks`).
- Efek yang bisa di-toggle sebaiknya memakai uniform (`uniform(...)`, `*.value`) atau parameter
  pipeline/TAA/bloom, bukan membuat material baru tiap frame. Hindari alokasi objek/array di loop frame.
- DOM dibaca sekali saat bind; update teks hanya bila berubah (lihat pola cache di `hud.ts`/`debug.ts`).
- Saat menambah test murni, jangan bergantung pada `document`/`window` (kecuali menyediakan mock).
- Seed RNG, jarak jalan, dan parameter tuning berasal dari `uiStore`/`DEFAULT_TUNING`; jangan duplikasi.
- Untuk mencari sesuatu, gunakan `grep`/`rg` dan baca modul kecil yang relevan, bukan seluruh file besar.
- `HANDOVER.md` dan `docs/` menyimpan keputusan teknis per fase; rujuk hanya bagian yang relevan.
