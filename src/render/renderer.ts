import * as THREE from 'three/webgpu';
import type { GraphicsPreset } from './pipeline';
import { EXPOSURE } from './world';

export type BackendMode = 'webgpu' | 'webgl';
export type ActiveBackend = 'WebGPU' | 'WebGL2';

/** Hitung pixel ratio aktif: WebGPU (High 1.25, Med/Low 1.0), WebGL2 maks 1.0, tetap dibatasi dpr perangkat. */
export function computePixelRatio(preset: GraphicsPreset, backend: ActiveBackend, deviceDpr: number): number {
  const cap = backend === 'WebGL2' ? 1.0 : preset === 'high' ? 1.25 : 1.0;
  return Math.min(deviceDpr || 1, cap);
}

/** Baca mode backend dari query string (?backend=webgl atau ?forceWebGL=1). */
export function parseBackendMode(search: string): BackendMode {
  const q = new URLSearchParams(search);
  if (q.get('backend')?.toLowerCase() === 'webgl' || q.get('forceWebGL') === '1') return 'webgl';
  return 'webgpu';
}

export function getActiveBackend(renderer: THREE.WebGPURenderer): ActiveBackend {
  const b = renderer.backend as { isWebGPUBackend?: boolean } | undefined;
  return b?.isWebGPUBackend ? 'WebGPU' : 'WebGL2';
}

export interface RendererHandle {
  renderer: THREE.WebGPURenderer;
  mode: BackendMode;
  backend: ActiveBackend;
}

/** Inisialisasi WebGPURenderer (otomatis fallback ke WebGL 2 jika tidak didukung atau dipaksa). */
export async function createRenderer(search = location.search, preset: GraphicsPreset = 'high'): Promise<RendererHandle> {
  const mode = parseBackendMode(search);
  const renderer = new THREE.WebGPURenderer({ antialias: true, stencil: true, forceWebGL: mode === 'webgl' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  await renderer.init();
  const backend = getActiveBackend(renderer);
  renderer.setPixelRatio(computePixelRatio(preset, backend, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  return { renderer, mode, backend };
}
