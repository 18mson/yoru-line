import type { Input } from '../physics/car';

const PAD_BUTTON_COUNT = 17;
const STICK_THRESHOLD = 0.55;
const NAV_REPEAT_FIRST_MS = 360;
const NAV_REPEAT_MS = 110;

export class InputController {
  private keys: Record<string, boolean> = {};
  onShift: (d: number) => void = () => {};
  onCamera: () => void = () => {};
  onReset: () => void = () => {};
  onDebug: () => void = () => {};
  onHideUi: () => void = () => {};
  onConfirm: () => void = () => {};
  onBack: () => void = () => {};
  /** Navigasi menu vertikal ( -1 = atas, +1 = bawah). */
  onNav: (d: number) => void = () => {};
  /** Navigasi menu horizontal ( -1 = kiri, +1 = kanan). */
  onNavX: (d: number) => void = () => {};
  onToggleSound: () => void = () => {};
  /** Main lagi cepat dari layar hasil (tombol X gamepad). */
  onReplay: () => void = () => {};

  private padPrev: boolean[] = new Array<boolean>(PAD_BUTTON_COUNT).fill(false);
  private navX = 0;
  private navY = 0;
  private nextRepeatX = 0;
  private nextRepeatY = 0;
  private lastDevice: 'keyboard' | 'gamepad' = 'keyboard';

  get device(): 'keyboard' | 'gamepad' { return this.lastDevice; }

  constructor() {
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'F3') e.preventDefault();
      this.lastDevice = 'keyboard';
      if (!e.repeat) {
        if (e.code === 'KeyE') this.onShift(1);
        if (e.code === 'KeyQ') this.onShift(-1);
        if (e.code === 'KeyC') this.onCamera();
        if (e.code === 'KeyR') this.onReset();
        if (e.code === 'F3') this.onDebug();
        if (e.code === 'KeyH') this.onHideUi();
        if (e.code === 'KeyM') this.onToggleSound();
        if (e.code === 'Enter' || e.code === 'NumpadEnter') this.onConfirm();
        if (e.code === 'Escape') this.onBack();
        if (e.code === 'ArrowUp' || e.code === 'KeyW') this.onNav(-1);
        if (e.code === 'ArrowDown' || e.code === 'KeyS') this.onNav(1);
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.onNavX(-1);
        if (e.code === 'ArrowRight' || e.code === 'KeyD') this.onNavX(1);
      }
      this.keys[e.code] = true;
    });
    addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    addEventListener('blur', () => {
      this.keys = {};
      this.resetPad();
    });
  }

  private activePad(): Gamepad | null {
    if (!navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (pad) return pad;
    }
    return null;
  }

  private resetPad(): void {
    this.padPrev.fill(false);
    this.navX = 0;
    this.navY = 0;
  }

  /** Dipanggil tiap frame: navigasi gamepad (dpad/stik kiri, A konfirmasi, B kembali, X main lagi). */
  poll(now = performance.now()): void {
    const p = this.activePad();
    if (!p) {
      if (this.navX !== 0 || this.navY !== 0) this.resetPad();
      return;
    }
    for (let i = 0; i < PAD_BUTTON_COUNT; i++) {
      const cur = !!p.buttons[i]?.pressed;
      const was = this.padPrev[i];
      this.padPrev[i] = cur;
      if (cur) this.lastDevice = 'gamepad';
      if (!cur || was) continue;
      if (i === 0) this.onConfirm();
      else if (i === 1) this.onBack();
      else if (i === 2) this.onReplay();
      else if (i === 4) this.onShift(-1);
      else if (i === 5) this.onShift(1);
    }

    const axisX = p.axes[0] ?? 0;
    const axisY = p.axes[1] ?? 0;
    if (Math.abs(axisX) > 0.25 || Math.abs(axisY) > 0.25 || (p.buttons[6]?.value ?? 0) > 0.2 || (p.buttons[7]?.value ?? 0) > 0.2) {
      this.lastDevice = 'gamepad';
    }
    const left = !!p.buttons[14]?.pressed || axisX < -STICK_THRESHOLD;
    const right = !!p.buttons[15]?.pressed || axisX > STICK_THRESHOLD;
    const up = !!p.buttons[12]?.pressed || axisY < -STICK_THRESHOLD;
    const down = !!p.buttons[13]?.pressed || axisY > STICK_THRESHOLD;

    const dirX = (right ? 1 : 0) - (left ? 1 : 0);
    if (dirX !== this.navX) {
      this.navX = dirX;
      if (dirX !== 0) {
        this.onNavX(dirX);
        this.nextRepeatX = now + NAV_REPEAT_FIRST_MS;
      }
    } else if (dirX !== 0 && now >= this.nextRepeatX) {
      this.onNavX(dirX);
      this.nextRepeatX = now + NAV_REPEAT_MS;
    }

    const dirY = (down ? 1 : 0) - (up ? 1 : 0);
    if (dirY !== this.navY) {
      this.navY = dirY;
      if (dirY !== 0) {
        this.onNav(dirY);
        this.nextRepeatY = now + NAV_REPEAT_FIRST_MS;
      }
    } else if (dirY !== 0 && now >= this.nextRepeatY) {
      this.onNav(dirY);
      this.nextRepeatY = now + NAV_REPEAT_MS;
    }
  }

  /** Klakson: F atau tombol Y (indeks 3) gamepad. */
  hornDown(): boolean {
    if (this.keys.KeyF) return true;
    const p = this.activePad();
    return !!p?.buttons[3]?.pressed;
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
    const p = this.activePad();
    if (p) {
      if (Math.abs(p.axes[0]) > 0.08) steer = -p.axes[0];
      thr = Math.max(thr, p.buttons[7]?.value || 0);
      brk = Math.max(brk, p.buttons[6]?.value || 0);
      if (p.buttons[0]?.pressed) hand = 1;
    }
    return { thr, brk, steer, hand };
  }
}
