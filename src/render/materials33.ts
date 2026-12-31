/**
 * Facade kompatibilitas material lapisan 3.3.
 * Implementasi dipecah per tanggung jawab:
 * - materialUniforms.ts: uniform bersama lampu depan pemain/NPC
 * - pbrMaterials.ts: tekstur prosedural + material jalan, gedung, cermin
 * - carMaterials.ts: upgrade material mobil, tetesan air, lampu NPC
 */
export * from './materialUniforms';
export * from './pbrMaterials';
export * from './carMaterials';
