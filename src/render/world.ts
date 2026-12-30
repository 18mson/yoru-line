import * as THREE from 'three/webgpu';
import { OVAL, OVAL_LEN, ovalPath } from '../road/oval';

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ribbon(
  scene: THREE.Scene, o1: number, o2: number, y1: number, y2: number, mat: THREE.Material, uvScale = 4,
): void {
  const pos: number[] = [], uv: number[] = [], ix: number[] = [], N = 600;
  for (let i = 0; i <= N; i++) {
    const s = (i / N) * OVAL_LEN, a = ovalPath(s, o1), b = ovalPath(s, o2);
    pos.push(a[0], y1, a[1], b[0], y2, b[1]);
    uv.push(0, s / uvScale, 1, s / uvScale);
    if (i < N) { const k = i * 2; ix.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(ix);
  g.computeVertexNormals();
  mat.side = THREE.DoubleSide;
  scene.add(new THREE.Mesh(g, mat));
}

function instanced(
  scene: THREE.Scene, geo: THREE.BufferGeometry, mat: THREE.Material, n: number,
  f: (d: THREE.Object3D, i: number) => void,
): void {
  const m = new THREE.InstancedMesh(geo, mat, n), d = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    d.scale.set(1, 1, 1); d.rotation.set(0, 0, 0);
    f(d, i); d.updateMatrix(); m.setMatrixAt(i, d.matrix);
  }
  scene.add(m);
}

/** Dunia uji dari prototipe (oval + lampu + gedung). Diganti bertahap di fase 3 dan 4. */
/**
 * Intensitas dasar. Prototipe dibuat untuk three 0.147 (mode cahaya lama, intensitas dikali pi).
 * Di three r188 satuannya fisik, jadi nilai lama dikali pi, lalu diskalakan 0,5 sesuai penilaian visual.
 */
export const LIGHT_BASE = { hemi: 0.7 * Math.PI * 0.5, moon: 0.5 * Math.PI * 0.5, head: 20 } as const;
/** Hasil penilaian visual di browser (slider sementara fase 2: cahaya 0,5 dan exposure 1,5). */
export const EXPOSURE = 1.5;

export interface TestWorld {
  scene: THREE.Scene;
  hemi: THREE.HemisphereLight;
  moon: THREE.DirectionalLight;
}

export function buildTestWorld(renderer: THREE.WebGPURenderer): TestWorld {
  const rnd = mulberry32(1337);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a1424);
  scene.fog = new THREE.Fog(0x0a1424, 60, 650);

  const env = new THREE.Scene();
  env.background = new THREE.Color(0x0c1626);
  for (let i = 0; i < 14; i++) {
    const p = new THREE.Mesh(
      new THREE.PlaneGeometry(3, 1),
      new THREE.MeshBasicMaterial({ color: i % 3 ? 0xffc27a : 0x9fd0ff, side: THREE.DoubleSide }),
    );
    const a = (i / 14) * Math.PI * 2;
    p.position.set(Math.cos(a) * 12, 3 + (i % 4), Math.sin(a) * 12);
    p.lookAt(0, 0, 0);
    env.add(p);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env, 0.03).texture;
  pmrem.dispose();
  const hemi = new THREE.HemisphereLight(0x6f8fc0, 0x14100c, LIGHT_BASE.hemi);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0xbcd2ff, LIGHT_BASE.moon);
  moon.position.set(3, 8, 2);
  scene.add(moon);

  const noise = canvasTex(256, 256, (g) => {
    for (let i = 0; i < 65536; i++) {
      const v = 38 + rnd() * 30;
      g.fillStyle = `rgb(${v},${v},${v + 4})`;
      g.fillRect(i % 256, i >> 8, 1, 1);
    }
  });
  noise.repeat.set(200, 200);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1600, 1600),
    new THREE.MeshStandardMaterial({ map: noise, color: 0x555a60, roughness: 0.95 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  scene.add(ground);

  const { W } = OVAL;
  const asphalt = noise.clone();
  asphalt.needsUpdate = true;
  asphalt.repeat.set(4, 1);
  ribbon(scene, -W / 2, W / 2, 0, 0, new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.42, metalness: 0.25 }));
  for (const o of [-8.5, 8.5]) ribbon(scene, o - 0.08, o + 0.08, 0.01, 0.01, new THREE.MeshBasicMaterial({ color: 0x9a9d99 }));
  const dash = canvasTex(4, 64, (g) => { g.fillStyle = '#bbb'; g.fillRect(0, 0, 4, 28); });
  for (const o of [-3, 3]) {
    ribbon(scene, o - 0.07, o + 0.07, 0.012, 0.012, new THREE.MeshBasicMaterial({ map: dash, transparent: true }));
  }
  for (const o of [-W / 2 - 0.3, W / 2 + 0.3]) {
    ribbon(scene, o, o, 0, 1, new THREE.MeshStandardMaterial({ color: 0x8b9096, roughness: 0.7 }));
    ribbon(scene, o, o, 1, 1.07, new THREE.MeshBasicMaterial({ color: 0xff9a2e }));
  }

  const NL = Math.floor(OVAL_LEN / 35);
  const lamp = (off: number, y: number) => (d: THREE.Object3D, i: number) => {
    const p = ovalPath(i * 35, off);
    d.position.set(p[0], y, p[1]);
    d.rotation.y = p[2];
  };
  instanced(scene, new THREE.CylinderGeometry(0.12, 0.18, 9, 6), new THREE.MeshStandardMaterial({ color: 0x444c55 }), NL, lamp(W / 2 + 1, 4.5));
  instanced(scene, new THREE.BoxGeometry(2.4, 0.18, 0.5), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), NL, lamp(W / 2, 9));
  const glow = canvasTex(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, '#fff'); r.addColorStop(1, '#000');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  });
  const pool = new THREE.PlaneGeometry(16, 20);
  pool.rotateX(-Math.PI / 2);
  instanced(scene, pool, new THREE.MeshBasicMaterial({
    map: glow, color: 0x5a3c1c, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }), NL, lamp(3, 0.03));

  const win = canvasTex(64, 128, (g) => {
    g.fillStyle = '#05070b'; g.fillRect(0, 0, 64, 128);
    for (let y = 4; y < 124; y += 8) for (let x = 4; x < 60; x += 8) {
      if (rnd() < 0.3) { g.fillStyle = rnd() < 0.7 ? '#ffcf8a' : '#a8d4ff'; g.fillRect(x, y, 4, 4); }
    }
  });
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0, 0.5, 0);
  instanced(scene, box, new THREE.MeshBasicMaterial({ map: win }), 260, (d, i) => {
    const p = ovalPath((i / 260) * OVAL_LEN, (i % 3 ? 1 : -1) * (30 + rnd() * 70));
    d.position.set(p[0], 0, p[1]);
    d.scale.set(12 + rnd() * 14, 15 + rnd() * 60, 12 + rnd() * 14);
  });

  return { scene, hemi, moon };
}
