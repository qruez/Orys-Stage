import { kickEnvelope, type AudioFeatures } from "../camera";
import { DropDetector } from "../drop";
import type { BurstKind } from "./bursts";
import type { LivePose } from "./types";

export const ANGLE_PRESETS: { yawDeg: number; pitchDeg: number }[] = [
  { yawDeg: 0, pitchDeg: 0 },
  { yawDeg: -6, pitchDeg: 2 },
  { yawDeg: 6, pitchDeg: -2 },
  { yawDeg: 8, pitchDeg: 3 },
];

const REST_POSE: LivePose = { ...ANGLE_PRESETS[0], dolly: 0, rollDeg: 0 };
const YAW_LIMIT = 12;
const IDLE_SWING = 4;
const SWING_PERIOD_S = 14;
const ANGLE_EASE_S = 0.35;
const SHOCK_COOLDOWN_S = 1.6;
const SPARKS_COOLDOWN_S = 0.5;
const BURST_WINDOW_S = 1;
const BURST_LIMIT = 3;

export class LiveDirector {
  private readonly reducedMotion: boolean;
  private readonly random: () => number;
  private readonly dropDetector = new DropDetector({
    slowS: 5, fastS: 0.25, high: 0.62, quiet: 0.38, cooldownS: 6,
  });
  private readonly burstTimes: number[] = [];
  private beatAt: number | null = null;
  private beatStrength = 0;
  private nextShockAt = -Infinity;
  private nextSparksAt = -Infinity;
  private presetIndex = 0;
  private previousPresetIndex = 0;
  private presetChangedAt = -Infinity;

  constructor(opts?: { reducedMotion?: boolean; random?: () => number }) {
    this.reducedMotion = opts?.reducedMotion ?? false;
    this.random = opts?.random ?? Math.random;
  }

  /** Directs the scene for one audio frame. Time is in seconds. */
  update(f: AudioFeatures, now: number): { pose: LivePose; events: BurstKind[] } {
    if (this.reducedMotion) return { pose: { ...REST_POSE }, events: [] };

    const events: BurstKind[] = [];
    if (this.dropDetector.push(f, now) && f.bass > 0) {
      this.previousPresetIndex = this.presetIndex;
      const offset = 1 + Math.floor(this.random() * (ANGLE_PRESETS.length - 1));
      this.presetIndex = (this.presetIndex + offset) % ANGLE_PRESETS.length;
      this.presetChangedAt = now;
      this.emit(events, "explosion", now);
    }

    if (f.beat) {
      this.beatAt = now;
      this.beatStrength = f.beatStrength;
      if (f.beatStrength >= 0.7) {
        if (now >= this.nextShockAt && this.emit(events, "shock", now)) {
          this.nextShockAt = now + SHOCK_COOLDOWN_S;
        }
      } else if (f.beatStrength >= 0.4 && now >= this.nextSparksAt && this.emit(events, "sparks", now)) {
        this.nextSparksAt = now + SPARKS_COOLDOWN_S;
      }
    }

    const from = ANGLE_PRESETS[this.previousPresetIndex];
    const to = ANGLE_PRESETS[this.presetIndex];
    const progress = Math.min(1, (now - this.presetChangedAt) / ANGLE_EASE_S);
    const eased = progress * progress * (3 - 2 * progress);
    const baseYaw = from.yawDeg + (to.yawDeg - from.yawDeg) * eased;
    const basePitch = from.pitchDeg + (to.pitchDeg - from.pitchDeg) * eased;

    const energy = Math.min(1, Math.max(0, f.energy));
    const swing = Math.sin(now * (2 * Math.PI / SWING_PERIOD_S));
    const yaw = baseYaw + swing * (IDLE_SWING + (YAW_LIMIT - IDLE_SWING) * energy);

    return {
      pose: {
        yawDeg: Math.min(YAW_LIMIT, Math.max(-YAW_LIMIT, yaw)),
        pitchDeg: basePitch + swing * energy,
        dolly: kickEnvelope(this.beatAt, this.beatStrength, now),
        rollDeg: 0,
      },
      events,
    };
  }

  trackChanged(now: number): BurstKind[] {
    const events: BurstKind[] = [];
    if (!this.reducedMotion) this.emit(events, "hazeRoll", now);
    return events;
  }

  private emit(events: BurstKind[], kind: BurstKind, now: number): boolean {
    while (this.burstTimes.length && now - this.burstTimes[0] > BURST_WINDOW_S) {
      this.burstTimes.shift();
    }
    if (this.burstTimes.length >= BURST_LIMIT) return false;

    this.burstTimes.push(now);
    events.push(kind);
    return true;
  }
}
