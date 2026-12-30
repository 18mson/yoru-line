import { describe, expect, it } from 'vitest';
import { loadPlaceholder, parseGlb } from './loader';
import { MANIFEST } from './manifest';

/** GLB minimal: badan kotak 2 x 1 x 6 (belum berukuran target) + 4 node roda bernama sesuai manifest. */
function makeGlb(wheelNames: readonly string[]): ArrayBuffer {
  const pos = new Float32Array([
    -1, 0, -3, 1, 0, -3, 1, 1, -3, -1, 1, -3,
    -1, 0, 3, 1, 0, 3, 1, 1, 3, -1, 1, 3,
  ]);
  const idx = new Uint16Array([
    0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1,
    3, 2, 6, 3, 6, 7, 0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2,
  ]);
  const bin = new Uint8Array(pos.byteLength + idx.byteLength);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), pos.byteLength);
  const nodes: object[] = [{ name: 'body', mesh: 0, children: wheelNames.map((_, i) => i + 1) }];
  wheelNames.forEach((name, i) => nodes.push({ name, translation: [i % 2 ? -1 : 1, 0.3, i < 2 ? 2 : -2] }));
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-1, 0, -3], max: [1, 1, 3] },
      { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
  };
  let js = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (js.length % 4)) % 4;
  if (pad) { const p = new Uint8Array(js.length + pad).fill(0x20); p.set(js); js = p; }
  const total = 12 + 8 + js.length + 8 + bin.length;
  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, js.length, true); dv.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20, js.length).set(js);
  const o = 20 + js.length;
  dv.setUint32(o, bin.length, true); dv.setUint32(o + 4, 0x004e4942, true);
  new Uint8Array(out, o + 8, bin.length).set(bin);
  return out;
}

describe('assets/loader', () => {
  const names = MANIFEST['car.player'].wheelNodes;

  it('placeholder punya 4 roda bernama sesuai manifest', () => {
    const c = loadPlaceholder('car.player');
    expect(c.source).toBe('placeholder');
    expect(c.wheels.map((w) => w.name)).toEqual([...names]);
    expect(c.size.z).toBeGreaterThan(4);
  });

  it('GLB uji menggantikan placeholder: skala ke panjang manifest, roda ditemukan', async () => {
    const c = await parseGlb('car.player', makeGlb(names));
    expect(c.source).toBe('glb');
    expect(c.wheels).toHaveLength(4);
    expect(c.size.z).toBeCloseTo(MANIFEST['car.player'].size[2], 2);
    expect(c.triangles).toBe(12);
  });

  it('GLB tanpa node roda tetap termuat, roda kosong dan terlapor', async () => {
    const c = await parseGlb('car.player', makeGlb(['a', 'b', 'c', 'd']));
    expect(c.wheels).toHaveLength(0);
    expect(c.message).toContain('roda 0/4');
  });
});
