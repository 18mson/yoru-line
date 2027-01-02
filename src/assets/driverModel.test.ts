import { describe, expect, it } from 'vitest';
import { NodeIO, type Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { DRIVER } from './manifest';

const DRIVER_URL = new URL('../../public/models/driver/racer.glb', import.meta.url);

async function readDriver() {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(DRIVER_URL.pathname);
  return doc.getRoot();
}

function componentCount(type: string): number {
  switch (type) {
    case 'VEC4':
      return 4;
    case 'VEC3':
      return 3;
    case 'VEC2':
      return 2;
    default:
      return 1;
  }
}

function primitiveOf(root: Awaited<ReturnType<typeof readDriver>>, nodeName: string): Primitive {
  const node = root.listNodes().find((n) => n.getName() === nodeName);
  expect(node, `node ${nodeName}`).toBeTruthy();
  const prim = node!.getMesh()?.listPrimitives()[0];
  expect(prim, `primitive ${nodeName}`).toBeTruthy();
  return prim!;
}

describe('pengemudi berhelm (driver/racer.glb)', () => {
  it('badan & kepala terpisah dengan skin 52 joint, budget hemat, material PBR + KTX2', async () => {
    const root = await readDriver();
    const nodes = root.listNodes();
    const body = nodes.find((n) => n.getName() === 'driver_body');
    const head = nodes.find((n) => n.getName() === 'driver_head');
    expect(body?.getMesh()).toBeTruthy();
    expect(head?.getMesh()).toBeTruthy();
    expect(nodes.some((n) => n.getName() === 'driver')).toBe(true);

    // Satu kerangka bersama untuk kedua mesh.
    const bodyJoints = body!.getSkin()!.listJoints().map((j) => j.getName());
    const headJoints = head!.getSkin()!.listJoints().map((j) => j.getName());
    expect(bodyJoints).toHaveLength(52);
    expect(headJoints).toEqual(bodyJoints);
    expect(bodyJoints).not.toContain('mixamorig6Hips');
    for (const need of ['Hips', 'Spine', 'Spine2', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightFoot']) {
      expect(bodyJoints, `joint ${need}`).toContain(need);
    }
    expect(body!.getSkin()!.getInverseBindMatrices()!.getCount()).toBe(52);

    // Budget: GLB < 3 MB dan total segitiga < 25 ribu.
    let payloadBytes = 0;
    for (const acc of root.listAccessors()) payloadBytes += acc.getByteLength();
    for (const tex of root.listTextures()) payloadBytes += tex.getImage()?.byteLength ?? 0;
    expect(payloadBytes).toBeLessThan(3 * 1024 * 1024);
    let totalTris = 0;
    for (const prim of [primitiveOf(root, 'driver_body'), primitiveOf(root, 'driver_head')]) {
      expect(prim.listSemantics().sort()).toEqual(
        ['JOINTS_0', 'NORMAL', 'POSITION', 'TEXCOORD_0', 'WEIGHTS_0'],
      );
      const pos = prim.getAttribute('POSITION')!.getArray()!;
      const nrm = prim.getAttribute('NORMAL')!.getArray()!;
      const uv = prim.getAttribute('TEXCOORD_0')!.getArray()!;
      const joints = prim.getAttribute('JOINTS_0')!.getArray()!;
      const weights = prim.getAttribute('WEIGHTS_0')!.getArray()!;
      const verts = pos.length / 3;
      totalTris += prim.getIndices()!.getCount() / 3;
      for (let i = 0; i < pos.length; i++) expect(Number.isFinite(pos[i])).toBe(true);
      for (let i = 0; i < uv.length; i++) expect(Number.isFinite(uv[i])).toBe(true);
      for (let v = 0; v < verts; v++) {
        const len = Math.hypot(nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]);
        expect(Math.abs(len - 1)).toBeLessThan(1e-2);
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const j = joints[v * 4 + k];
          expect(Number.isInteger(j)).toBe(true);
          expect(j).toBeGreaterThanOrEqual(0);
          expect(j).toBeLessThan(52);
          const w = weights[v * 4 + k];
          expect(w).toBeGreaterThanOrEqual(0);
          sum += w;
        }
        expect(Math.abs(sum - 1)).toBeLessThan(1e-3);
      }
    }
    expect(totalTris).toBeGreaterThan(12000);
    expect(totalTris).toBeLessThan(25000);

    // Mesh kepala hanya berisi vertex yang didominasi bone Head (helm ikut).
    const headSkin = head!.getSkin()!;
    const headIndex = headSkin.listJoints().findIndex((j) => j.getName() === 'Head');
    expect(headIndex).toBeGreaterThanOrEqual(0);
    const headPrim = primitiveOf(root, 'driver_head');
    const hJoints = headPrim.getAttribute('JOINTS_0')!.getArray()!;
    const hWeights = headPrim.getAttribute('WEIGHTS_0')!.getArray()!;
    for (let v = 0; v < hJoints.length / 4; v++) {
      let hw = 0;
      for (let k = 0; k < 4; k++) if (hJoints[v * 4 + k] === headIndex) hw += hWeights[v * 4 + k];
      expect(hw).toBeGreaterThan(0.5);
    }

    // Material PBR tunggal dengan diffuse ETC1S + normal UASTC (KTX2).
    const materials = root.listMaterials();
    expect(materials).toHaveLength(1);
    const mat = materials[0];
    expect(mat.getName()).toBe('Driver');
    expect(mat.getBaseColorFactor()).toEqual([1, 1, 1, 1]);
    expect(mat.getMetallicFactor()).toBe(0);
    expect(mat.getRoughnessFactor()).toBeCloseTo(0.7, 3);
    expect(mat.getDoubleSided()).toBe(false);
    const diffuse = mat.getBaseColorTexture();
    const normal = mat.getNormalTexture();
    expect(diffuse?.getName()).toBe('driver_diffuse');
    expect(normal?.getName()).toBe('driver_normal');
    for (const tex of [diffuse!, normal!]) {
      expect(tex.getMimeType()).toBe('image/ktx2');
      expect(tex.getSize()).toEqual([1024, 1024]);
    }
    const basisu = root.listExtensionsUsed().find((e) => e.extensionName === 'KHR_texture_basisu');
    expect(basisu).toBeTruthy();
    expect(basisu!.isRequired()).toBe(true);
  });

  it('klip Driving 5 detik @30 fps berulang mulus dan menyimpan postur bersandar + IK', async () => {
    const root = await readDriver();
    const anims = root.listAnimations();
    expect(anims).toHaveLength(1);
    const clip = anims[0];
    expect(clip.getName()).toBe('Driving');
    expect(clip.listChannels()).toHaveLength(53);
    expect(clip.listSamplers()).toHaveLength(53);

    const paths: Record<string, number> = {};
    const targets = new Set<string>();
    const animated = new Set<string>();
    let hipsTranslation = false;
    for (const ch of clip.listChannels()) {
      const path = ch.getTargetPath()!;
      paths[path] = (paths[path] ?? 0) + 1;
      const target = ch.getTargetNode();
      expect(target).toBeTruthy();
      const name = target!.getName()!;
      targets.add(name);
      if (name === 'Hips' && path === 'translation') hipsTranslation = true;
      const sampler = ch.getSampler()!;
      const input = sampler.getInput()!;
      const output = sampler.getOutput()!;
      expect(sampler.getInterpolation()).toBe('LINEAR');
      // Track konstan (jari, RightToeBase) dipadatkan jadi 1 key; track beranimasi 151 key.
      const count = input.getCount();
      expect([1, 151]).toContain(count);
      const times = input.getArray()!;
      if (count === 151) {
        animated.add(name);
        expect(times[0]).toBeCloseTo(0, 5);
        expect(times[150]).toBeCloseTo(5, 4);
        expect(times[1] - times[0]).toBeCloseTo(1 / 30, 4);
      } else {
        expect(times[0]).toBeCloseTo(0, 5);
      }

      const comp = componentCount(output.getType());
      const values = output.getArray()!;
      // Frame pertama = terakhir: loop 5 detik tanpa loncatan pose.
      for (let k = 0; k < comp; k++) {
        expect(Math.abs(values[k] - values[values.length - comp + k])).toBeLessThan(1e-4);
      }
      if (path === 'rotation') {
        for (let i = 0; i < values.length; i += 4) {
          const len = Math.hypot(values[i], values[i + 1], values[i + 2], values[i + 3]);
          expect(Math.abs(len - 1)).toBeLessThan(1e-3);
        }
      }
    }
    expect(paths).toEqual({ rotation: 52, translation: 1 });
    expect(targets.size).toBe(52);
    expect(hipsTranslation).toBe(true);
    expect(animated.has('Hips')).toBe(true);

    // Track postur/IK yang dipanggang harus beranimasi penuh (151 key) di klip.
    const rotates = new Set(
      clip.listChannels()
        .filter((c) => c.getTargetPath() === 'rotation')
        .map((c) => c.getTargetNode()?.getName() ?? ''),
    );
    for (const name of [
      'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
      'LeftShoulder', 'RightShoulder',
      'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
      'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
    ]) {
      expect(rotates, `track rotasi ${name}`).toContain(name);
      expect(animated, `track beranimasi ${name}`).toContain(name);
    }
  });

  it('extras driverFit cocok dengan manifest dan origin akar tepat di Hips (t=0)', async () => {
    const root = await readDriver();
    const scene = root.listScenes()[0];
    const extras = scene.getExtras() as {
      driverFit: {
        scale: number;
        offset: number[];
        leftAnkle: number[];
        rightAnkle: number[];
        helmetTopY: number;
        [k: string]: unknown;
      };
      hipsOriginM: number[];
    };
    const fit = extras.driverFit;
    expect(fit.scale).toBe(DRIVER.scale);
    expect(fit.offset).toEqual([...DRIVER.offset]);
    expect(fit.helmetTopY).toBe(DRIVER.helmetTopY);
    expect(fit.leftAnkle).toHaveLength(3);
    expect(fit.rightAnkle).toHaveLength(3);
    // Kiri di +X (sisi kiri pengemudi), kanan di -X; kaki di footwell depan bawah.
    expect(fit.leftAnkle[0]).toBeGreaterThan(DRIVER.offset[0]);
    expect(fit.rightAnkle[0]).toBeLessThan(DRIVER.offset[0]);
    for (const ankle of [fit.leftAnkle, fit.rightAnkle]) {
      expect(ankle[1]).toBeGreaterThan(0.1);
      expect(ankle[1]).toBeLessThan(0.3);
      expect(ankle[2]).toBeGreaterThan(0.3);
      expect(ankle[2]).toBeLessThan(0.5);
    }
    // Helm di bawah plafon kendaraan (~0,97 m) dan di atas sandaran.
    expect(DRIVER.helmetTopY).toBeGreaterThan(DRIVER.offset[1] + 0.4);
    expect(DRIVER.helmetTopY).toBeLessThan(0.97);
    expect(DRIVER.url).toBe('/models/driver/racer.glb');
    expect(DRIVER.clip).toBe('Driving');
    expect(DRIVER.license).toContain('Mixamo');

    // Akar: skala 0,01 (cm → m) + offset −NH; node Hips di (0,0,0) saat t=0.
    const nodes = root.listNodes();
    const driverNode = nodes.find((n) => n.getName() === 'driver')!;
    expect(driverNode.getScale()).toEqual([0.01, 0.01, 0.01]);
    const origin = extras.hipsOriginM;
    const trans = driverNode.getTranslation();
    for (let i = 0; i < 3; i++) expect(trans[i] + origin[i]).toBeCloseTo(0, 6);

    const hips = nodes.find((n) => n.getName() === 'Hips')!;
    const hipsT = hips.getTranslation();
    for (let i = 0; i < 3; i++) {
      const world = trans[i] + 0.01 * hipsT[i];
      expect(Math.abs(world)).toBeLessThan(1e-4);
    }
    const headNode = nodes.find((n) => n.getName() === DRIVER.headNode);
    expect(headNode?.getMesh()).toBeTruthy();
  });
});
