# Lapisan 3.2: Contact shade (rencana, menunggu persetujuan)

## Pemeriksaan API `three@0.188.0`
Sudah dicek langsung di `node_modules/three`:
- `THREE.PostProcessing` sudah *deprecated* sejak r183; penggantinya adalah **`THREE.RenderPipeline`**.
- **Ambient Occlusion:** `three/examples/jsm/tsl/display/SSAONode.js` (`ssao`) dan `three/tsl` (`pass`, `mrt`, `normalView`, `screenUV`, `builtinAOContext`) tersedia dan dikompilasi ke WGSL (WebGPU) maupun GLSL (fallback WebGL 2). `SSAONode` sudah menyertakan depth-aware separable blur bawaan sehingga tidak butuh TAA (TAA baru di 3.7).
- **Batasan lapisan:** tidak menambah lampu atau material permukaan baru (aspal/cat/emissive tetap di 3.3–3.4).

## Cakupan Lapisan 3.2
1. **Contact shadow di bawah mobil (pemain + 5 mobil contoh):**
   - Quad bayangan lembut (dekal gradien kotak-bulat prosedural pada `Y = 0,018 m`, `depthWrite: false`, `transparent: true`) yang mengikuti posisi, arah (`psi`), serta dimensi `[width, length]` masing-masing mobil dari manifest (`car.player`, `sedan`, `compact`, `suv`, `minivan`, `pickup`).
   - Saat bodi mobil pitch/roll, bayangan tetap rata di atas permukaan jalan (`Y = 0,018 m`).
2. **Ambient Occlusion (SSAO via `RenderPipeline`):**
   - `prePass` (`mrt({ output: normalView })`) + `ssao(prePassDepth, prePassNormal, camera)` diterapkan ke `scenePass.contextNode = builtinAOContext(aoPassOutput.sample(screenUV).r)`.
   - Radius & intensitas disetel agar sambungan jalan, dasar pembatas median/guardrail, pangkal pilar, dan tiang gantry mendapat penggelapan sudut kontak yang jelas pada mode clay.
   - Berjalan di **WebGPU** maupun **`?backend=webgl`**.
3. **Toggle, Preset, & Biaya GPU di `F3`:**
   - Checkbox terpisah di panel kanan: **`3.2 Contact Shadow`** dan **`3.2 Ambient Occlusion`**.
   - Pilihan **Preset Grafik (`Low` / `Medium` / `High`)**: memilih **`Low`** otomatis mematikan AO (sesuai `PLAN.md`).
   - Overlay debug `F3` menampilkan biaya **`contact shd`** dan **`ao`** (GPU ms dari selisih pengukuran `GPUTimer` saat toggle / kalibrasi startup tanpa menggandakan render per frame, serta `n/a` bila backend tidak mendukung timestamp query).

## Urutan verifikasi
- `npm run typecheck`, `npm test`, `npm run build` (memastikan bundel `three/tsl` + `SSAONode` bersih tanpa duplikasi `three`).
- Berhenti setelah lapisan 3.2 selesai untuk Anda cek di WebGPU dan `?backend=webgl` sebelum lanjut ke **3.3 (Materials)**.
