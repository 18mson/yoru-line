import { uniform } from 'three/tsl';

/** 1 = lampu depan NPC menyala, 0 = mati (dipakai material optics NPC, glow, dan kolam cahaya). */
export const trafficHeadlightIntensity = uniform(1.0);
/** 1 = lampu depan mobil pemain menyala (mengikuti toggle 3.4), 0 = mati. */
export const playerHeadlightIntensity = uniform(1.0);
