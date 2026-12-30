import { describe, expect, it } from 'vitest';
import { computePixelRatio, parseBackendMode } from './renderer';

describe('render/renderer', () => {
  it('default memakai webgpu', () => {
    expect(parseBackendMode('')).toBe('webgpu');
    expect(parseBackendMode('?backend=webgpu')).toBe('webgpu');
  });

  it('memaksa webgl lewat query ?backend=webgl atau ?forceWebGL=1', () => {
    expect(parseBackendMode('?backend=webgl')).toBe('webgl');
    expect(parseBackendMode('?backend=WebGL')).toBe('webgl');
    expect(parseBackendMode('?forceWebGL=1')).toBe('webgl');
  });

  it('computePixelRatio: WebGPU High 1.25, Med/Low 1.0, WebGL2 maks 1.0, dibatasi deviceDpr', () => {
    expect(computePixelRatio('high', 'WebGPU', 2)).toBe(1.25);
    expect(computePixelRatio('medium', 'WebGPU', 2)).toBe(1.0);
    expect(computePixelRatio('low', 'WebGPU', 2)).toBe(1.0);
    expect(computePixelRatio('high', 'WebGL2', 2)).toBe(1.0);
    expect(computePixelRatio('medium', 'WebGL2', 2)).toBe(1.0);
    expect(computePixelRatio('high', 'WebGPU', 1)).toBe(1.0);
  });
});
