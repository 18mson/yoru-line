/** Batasi progres pemuatan ke rentang 0..1 (nilai non-finit diperlakukan 0). */
export function clampLoadingProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function loadingPercent(value: number): number {
  return Math.round(clampLoadingProgress(value) * 100);
}
