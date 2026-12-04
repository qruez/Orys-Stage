const SAMPLE_COUNT = 300;

export function p95(samples: number[]): number {
  if (samples.length === 0) return 0;
  const rank = Math.ceil(samples.length * 0.95);
  return samples.toSorted((a, b) => a - b)[rank - 1];
}

export class FrameMeter {
  readonly label: HTMLDivElement;
  private readonly samples: number[] = [];
  private nextSample = 0;
  private previousTimestamp: number | null = null;
  private frameId: number | null = null;

  constructor(private readonly parent: HTMLElement) {
    this.label = parent.ownerDocument.createElement("div");
    this.label.style.cssText = `
      position: fixed;
      inset-block-end: 12px;
      inset-inline-end: 12px;
      z-index: 8;
      pointer-events: none;
      padding: 4px 8px;
      border-radius: 4px;
      background: #1c1d20;
      color: #f7f7f8;
      font: 12px/1.4 ui-monospace, monospace;
    `;
  }

  start(): void {
    if (this.frameId !== null) return;
    this.label.textContent = "p95 —";
    this.parent.append(this.label);
    this.frameId = window.requestAnimationFrame(this.measure);
  }

  stop(): void {
    if (this.frameId === null) return;
    window.cancelAnimationFrame(this.frameId);
    this.frameId = null;
    this.label.remove();
    this.samples.length = 0;
    this.nextSample = 0;
    this.previousTimestamp = null;
  }

  private readonly measure = (timestamp: number): void => {
    if (this.previousTimestamp !== null) {
      this.samples[this.nextSample] = timestamp - this.previousTimestamp;
      this.nextSample = (this.nextSample + 1) % SAMPLE_COUNT;
      const text = `p95 ${p95(this.samples).toFixed(1)} ms`;
      if (this.label.textContent !== text) this.label.textContent = text;
    }
    this.previousTimestamp = timestamp;
    this.frameId = window.requestAnimationFrame(this.measure);
  };
}
