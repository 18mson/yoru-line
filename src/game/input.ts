import type { Input } from '../physics/car';

export class InputController {
  private keys: Record<string, boolean> = {};
  onShift: (d: number) => void = () => {};
  onCamera: () => void = () => {};
  onReset: () => void = () => {};
  onDebug: () => void = () => {};
  onHideUi: () => void = () => {};
  onLampRefl: () => void = () => {};
  onAblation: () => void = () => {};

  constructor() {
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'F3') e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'KeyE') this.onShift(1);
        if (e.code === 'KeyQ') this.onShift(-1);
        if (e.code === 'KeyC') this.onCamera();
        if (e.code === 'KeyR') this.onReset();
        if (e.code === 'F3') this.onDebug();
        if (e.code === 'KeyH') this.onHideUi();
        if (e.code === 'KeyN') this.onLampRefl();
        if (e.code === 'KeyB') this.onAblation();
      }
      this.keys[e.code] = true;
    });
    addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    addEventListener('blur', () => { this.keys = {}; });
  }

  /** -1 = J (kamera ke sisi kiri mobil), +1 = L (sisi kanan), 0 = tidak ditekan. */
  sideView(): number {
    return (this.keys.KeyL ? 1 : 0) - (this.keys.KeyJ ? 1 : 0);
  }

  read(): Input {
    const k = (a: string, b: string) => (this.keys[a] || this.keys[b] ? 1 : 0);
    let thr = k('KeyW', 'ArrowUp'), brk = k('KeyS', 'ArrowDown');
    let steer = k('KeyA', 'ArrowLeft') - k('KeyD', 'ArrowRight');
    let hand = k('Space', 'Space');
    const pads = navigator.getGamepads ? [...navigator.getGamepads()] : [];
    const p = pads.find((g): g is Gamepad => !!g);
    if (p) {
      if (Math.abs(p.axes[0]) > 0.08) steer = -p.axes[0];
      thr = Math.max(thr, p.buttons[7]?.value || 0);
      brk = Math.max(brk, p.buttons[6]?.value || 0);
      if (p.buttons[0]?.pressed) hand = 1;
    }
    return { thr, brk, steer, hand };
  }
}
