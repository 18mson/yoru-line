import * as THREE from 'three/webgpu';
import type { AssetEntry } from './manifest';

/** Roda placeholder: ban + 3 batang pelek. Origin di pusat roda. */
function makeWheel(name: string, radius: number): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  const tire = new THREE.CylinderGeometry(radius, radius, 0.25, 24);
  tire.rotateZ(Math.PI / 2);
  g.add(new THREE.Mesh(tire, new THREE.MeshStandardMaterial({ color: 0x0c0c0c, roughness: 0.9 })));
  const rim = new THREE.BoxGeometry(0.27, radius * 1.3, 0.07);
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 1, roughness: 0.3 });
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(rim, rimMat);
    m.rotation.x = (i * Math.PI) / 3;
    g.add(m);
  }
  return g;
}

function extrude(pts: [number, number][], width: number, mat: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: width - 0.16, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 3,
  });
  g.translate(0, 0, -(width - 0.16) / 2);
  g.rotateY(-Math.PI / 2);
  return new THREE.Mesh(g, mat);
}

/** Coupe placeholder (bukan desain akhir). Mengikuti konvensi aset: depan +Z, roda bernama. */
export function buildPlaceholderCar(entry: AssetEntry, wheelbase = 2.6, frontAxle = 1.2, track = 1.55, wheelRadius = 0.33): THREE.Group {
  const root = new THREE.Group();
  root.name = 'placeholder-car';

  root.add(extrude(
    [[-2.2, 0.3], [2.15, 0.3], [2.25, 0.55], [2, 0.72], [0.8, 0.86], [-1.6, 0.92], [-2.22, 0.85]],
    1.8,
    new THREE.MeshPhysicalMaterial({ color: 0x1b3a8a, metalness: 0.5, roughness: 0.28, clearcoat: 1 }),
  ));
  root.add(extrude(
    [[-1.45, 0.9], [0.8, 0.86], [0.15, 1.3], [-0.8, 1.32]],
    1.5,
    new THREE.MeshStandardMaterial({ color: 0x0a1118, metalness: 0.9, roughness: 0.05 }),
  ));

  for (const [z, c] of [[2.24, 0xfff2d0], [-2.25, 0xff2020]] as const) {
    for (const x of [-0.6, 0.6]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.06), new THREE.MeshBasicMaterial({ color: c }));
      m.position.set(x, 0.66, z);
      root.add(m);
    }
  }

  const rearAxle = wheelbase - frontAxle;
  const spots: [string, number, number][] = [
    [entry.wheelNodes[0], track / 2, frontAxle],
    [entry.wheelNodes[1], -track / 2, frontAxle],
    [entry.wheelNodes[2], track / 2, -rearAxle],
    [entry.wheelNodes[3], -track / 2, -rearAxle],
  ];
  for (const [name, x, z] of spots) {
    const w = makeWheel(name, wheelRadius);
    w.position.set(x, wheelRadius, z);
    root.add(w);
  }
  return root;
}
