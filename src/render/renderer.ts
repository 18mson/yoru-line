import * as THREE from 'three/webgpu';
import { EXPOSURE } from './world';

export type BackendMode = 'webgpu' | 'webgl';
export type ActiveBackend = 'WebGPU' | 'WebGL2';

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
export async function createRenderer(search = location.search): Promise<RendererHandle> {
  const mode = parseBackendMode(search);
  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: mode === 'webgl' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  await renderer.init();
  return { renderer, mode, backend: getActiveBackend(renderer) };
}
