import { describe, expect, it } from 'vitest';
import { parseBackendMode } from './renderer';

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
});
