# Fase 1: Fondasi

## Rencana
1. Scaffold Vite + TypeScript + three.js + zustand vanilla, struktur `src/*` sesuai PLAN.md.
2. Port physics prototipe ke `src/physics/car.ts` (murni TS, tanpa three.js) + unit test.
3. Port oval uji ke `src/road/oval.ts` + test.
4. Manifest aset (`src/assets`): ID `car.player`, loader GLB, fallback placeholder dari kode.
5. Port render dunia uji, kamera, input, HUD, panel tuning, overlay debug (F3).
6. Verifikasi: typecheck, test, build, dan uji GLB yang menggantikan placeholder.

## Di luar fase 1
Physics di Web Worker dan 240 Hz yang distabilkan (fase 2), WebGPURenderer/TSL dan semua grafik target (fase 3).
Fase 1 memakai WebGLRenderer supaya perilaku prototipe terbanding apa adanya.
