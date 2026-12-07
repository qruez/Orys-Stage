import { gsap } from "gsap";
import { fitLyricElement, measureElement } from "./lyricFit";
import type { Point } from "./constellation";
import { activeWordAt, type TimedLyricLine, type TrackLyricAnimation } from "./motionStyle";

const COLOURS = ["oklch(0.68 0.24 350)", "oklch(0.78 0.2 150)", "oklch(0.55 0.24 270)"];
const SLOPE = Math.tan(3 * Math.PI / 180);
/** A 45 degree step: x and y move by the same amount. */
const DIAGONAL = 0.72;
/** Every third station is reached through a 45 degree bend. */
const BEND_EVERY = 3;
/** A branch leaves the first bend and carries this many stops. */
const BRANCH_STOPS = 2;

export interface MetroBranch {
  /** Station the branch leaves from (the first bend). */
  at: number;
  from: Point;
  to: Point;
  stops: Point[];
}

export interface MetroLayout {
  entry: Point | null;
  points: Point[];
  terminal: Point;
  /** Em from each station to the next one (the last to the terminal), sized to its word. */
  steps: number[];
  branch: MetroBranch | null;
}

/** Room for a word's label, so long words do not run into the next station. */
export function metroStep(word: string | undefined): number {
  return Math.max(3.4, 0.62 * [...(word ?? "")].length + 1.6);
}

/** Screen coordinates in em, with positive y pointing down. */
export function metroLayout(words: readonly string[], entry: Point | null = null, lineIndex = 0): MetroLayout {
  const origin = entry ? { x: entry.x + 2, y: entry.y - 2 } : { x: 0, y: 0 };
  const count = words.length;
  const path: Point[] = [origin];
  const steps: number[] = [];
  let branch: MetroBranch | null = null;
  let bend = lineIndex % 2 ? -1 : 1;
  for (let arrival = 1; arrival <= count; arrival++) {
    const step = metroStep(words[arrival - 1]);
    const last = path[arrival - 1];
    steps.push(step);
    if (arrival % BEND_EVERY === 0) {
      const sign = bend;
      const at = { x: last.x + DIAGONAL * step, y: last.y + sign * DIAGONAL * step };
      path.push(at);
      if (!branch && count > arrival) {
        const away = { x: DIAGONAL * step, y: -sign * DIAGONAL * step };
        const stops = Array.from({ length: BRANCH_STOPS }, (_, k) => ({
          x: at.x + away.x * (k + 1), y: at.y + away.y * (k + 1),
        }));
        branch = { at: arrival, from: at, to: stops[BRANCH_STOPS - 1], stops };
      }
      bend = -bend;
    } else {
      path.push({ x: last.x + step, y: last.y + step * SLOPE });
    }
  }
  return { entry, points: path.slice(0, count), terminal: path[count], steps, branch };
}

export function metroTravel(from: Point, to: Point, start: number, end: number, ms: number) {
  const progress = ms < start ? 0 : end <= start ? 1 : Math.min(1, (ms - start) / (end - start));
  return { progress, x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress };
}

interface Route {
  line: TimedLyricLine;
  layout: MetroLayout;
  element: HTMLElement;
  stations: HTMLElement[];
  done: HTMLElement[];
  entryDone?: HTMLElement;
  branch?: { element: HTMLElement; at: number; drawn: boolean };
}

const translate = ({ x, y }: Point) => `${x}em ${y}em`;

function placeRail(segment: HTMLElement, from: Point, to: Point): void {
  segment.style.left = `${from.x}em`;
  segment.style.top = `${from.y}em`;
  segment.style.inlineSize = `${Math.hypot(to.x - from.x, to.y - from.y)}em`;
  segment.style.rotate = `${Math.atan2(to.y - from.y, to.x - from.x)}rad`;
}

export class MetroMap {
  readonly element: HTMLElement;
  private readonly camera: HTMLElement;
  private readonly train: HTMLElement;
  private routes: Route[] = [];
  private current?: Route;
  private pan?: gsap.core.Timeline;
  private frozen?: HTMLElement;
  private pulse?: gsap.core.Timeline;
  private pulseTarget?: HTMLElement;
  private lastBeat = -Infinity;
  private active = -2;
  private segmentProgress = -1;
  /** The point (em) the camera is centred on, so the reduced-motion band can be measured. */
  private anchor?: Point;

  constructor(
    private readonly document: Document,
    line: TimedLyricLine,
    nextLine: TimedLyricLine | undefined,
    previous: TimedLyricLine | undefined,
    private readonly reduced: boolean,
    private readonly track: TrackLyricAnimation,
  ) {
    this.element = document.createElement("div");
    this.element.className = "lyrics-line is-metro";
    this.camera = document.createElement("div");
    this.camera.className = "metro-camera";
    this.train = document.createElement("i");
    this.train.className = "metro-train";
    this.train.setAttribute("aria-hidden", "true");
    this.train.style.opacity = "0";
    this.camera.append(this.train);
    this.element.append(this.camera);
    this.show(line, nextLine, previous, true);
  }

  show(line: TimedLyricLine, nextLine: TimedLyricLine | undefined, previous: TimedLyricLine | undefined, instant = false): void {
    this.pan?.kill();
    this.frozen?.remove();
    this.frozen = undefined;
    this.camera.removeAttribute("data-panning");
    this.resetPulse();
    if (this.reduced && !instant && !this.element.hidden && this.current) {
      const frozen = this.frozen = this.camera.cloneNode(true) as HTMLElement;
      frozen.className = "metro-frozen";
      frozen.setAttribute("aria-hidden", "true");
      frozen.style.opacity = this.camera.style.opacity || "1";
      this.element.append(frozen);
    }
    const existing = (source: TimedLyricLine | undefined) => this.routes.find((route) => route.line === source);
    const tail = previous ? existing(previous) ?? this.buildRoute(previous, null) : undefined;
    this.current = existing(line) ?? this.buildRoute(line, tail?.layout.terminal ?? null);
    const head = nextLine ? existing(nextLine) ?? this.buildRoute(nextLine, this.current.layout.terminal) : undefined;
    const routes = [tail, this.current, head].filter((route) => route !== undefined);
    for (const route of this.routes) if (!routes.includes(route)) route.element.remove();
    this.routes = routes;
    if (tail) this.setRouteState(tail, "past");
    this.setRouteState(this.current, "current");
    if (head) this.setRouteState(head, "preview");
    this.element.hidden = false;
    this.active = -2;
    this.segmentProgress = -1;

    const origin = this.current.layout.points[0] ?? this.current.layout.terminal;
    this.anchor = origin;
    const destination = translate({ x: -origin.x, y: -origin.y });
    if (instant || this.reduced) {
      this.camera.style.translate = destination;
      this.camera.style.opacity = "1";
      if (this.frozen) {
        const frozen = this.frozen;
        this.camera.style.opacity = "0";
        this.pan = gsap.timeline({ defaults: { duration: 0.25, ease: "sine.inOut" } })
          .to(frozen.style, { opacity: 0 }, 0)
          .to(this.camera.style, { opacity: 1 }, 0);
        this.track(this.pan, () => {
          frozen.remove();
          this.frozen = undefined;
        });
      }
      return;
    }

    this.camera.setAttribute("data-panning", "");
    this.pan = gsap.timeline().to(this.camera.style, { translate: destination, duration: 0.45, ease: "power3.inOut" });
    this.track(this.pan, () => this.camera.removeAttribute("data-panning"));
  }

  private buildRoute(line: TimedLyricLine, entry: Point | null): Route {
    const layout = metroLayout(line.words, entry, line.index);
    const element = this.document.createElement("div");
    element.className = "metro-route";
    element.lang = line.lang;
    element.style.setProperty("--route-colour", COLOURS[line.index % COLOURS.length]);
    const positions = [...layout.points, layout.terminal];
    const track = (from: Point, to: Point) => {
      const segment = this.document.createElement("i");
      segment.className = "metro-segment";
      placeRail(segment, from, to);
      segment.setAttribute("aria-hidden", "true");
      const done = this.document.createElement("i");
      done.className = "metro-done";
      done.style.scale = "0 1";
      segment.append(done);
      element.append(segment);
      return done;
    };
    const entryDone = entry && layout.points[0] ? track(entry, layout.points[0]) : undefined;
    entryDone?.parentElement?.classList.add("metro-entry");
    const done = layout.points.map((point, i) => track(point, positions[i + 1]));

    let branch: Route["branch"];
    if (layout.branch) {
      const { at, from, to, stops } = layout.branch;
      const rail = this.document.createElement("i");
      rail.className = "metro-segment metro-branch";
      placeRail(rail, from, to);
      rail.style.setProperty("--branch-colour", COLOURS[(line.index + 1) % COLOURS.length]);
      rail.style.scale = "0 1";
      rail.setAttribute("aria-hidden", "true");
      element.append(rail);
      for (const stop of stops) {
        const dot = this.document.createElement("i");
        dot.className = "metro-stop";
        dot.style.left = `${stop.x}em`;
        dot.style.top = `${stop.y}em`;
        dot.setAttribute("aria-hidden", "true");
        element.append(dot);
      }
      branch = { element: rail, at, drawn: false };
    }

    const stations = line.words.map((text, i) => {
      const word = this.document.createElement("span");
      const point = layout.points[i];
      word.className = "metro-word";
      word.dir = "auto";
      word.dataset.i = String(i);
      word.style.left = `${point.x}em`;
      word.style.top = `${point.y}em`;
      word.style.setProperty("--metro-slot", `${layout.steps[i]}em`);
      const station = this.document.createElement("i");
      station.className = "metro-station";
      station.setAttribute("aria-hidden", "true");
      const halo = this.document.createElement("i");
      halo.className = "metro-halo";
      halo.setAttribute("aria-hidden", "true");
      const light = this.document.createElement("i");
      light.style.scale = "1";
      halo.append(light);
      const label = this.document.createElement("span");
      label.className = "metro-label";
      const title = text.toLocaleLowerCase(line.lang);
      label.dataset.text = title;
      const regular = this.document.createElement("span");
      regular.textContent = title;
      const hot = this.document.createElement("span");
      hot.className = "metro-hot";
      hot.textContent = title;
      hot.setAttribute("aria-hidden", "true");
      label.append(regular, hot);
      word.append(station, halo, label);
      element.append(word);
      return word;
    });
    const terminal = this.document.createElement("i");
    terminal.className = "metro-terminal";
    terminal.style.left = `${layout.terminal.x}em`;
    terminal.style.top = `${layout.terminal.y}em`;
    terminal.setAttribute("aria-hidden", "true");
    element.append(terminal);
    this.camera.insertBefore(element, this.train);
    return { line, element, stations, done, layout, entryDone, branch };
  }

  fit(multiplier: number) {
    const labels = Array.from(this.current?.element.querySelectorAll<HTMLElement>(".metro-label") ?? []);
    return fitLyricElement(this.element, "metro", multiplier, (size) => {
      const dimensions = labels.map(measureElement);
      return { w: Math.max(size, ...dimensions.map(({ w }) => w * 1.15)),
        h: Math.max(size * 2.7, ...dimensions.map(({ h }) => (h * 1.1 + size * 0.56) / 0.65)) };
    });
  }

  private setRouteState(route: Route, state: "past" | "current" | "preview"): void {
    route.element.dataset.state = state;
    route.stations.forEach((word, i) => {
      word.classList.remove("is-active");
      word.classList.toggle("is-past", state === "past");
      word.toggleAttribute("aria-hidden", state === "past" || (state === "preview" && i > 0));
    });
    route.done.forEach((segment) => { segment.style.scale = state === "past" ? "1 1" : "0 1"; });
    if (route.entryDone) route.entryDone.style.scale = state === "past" ? "1 1" : "0 1";
    if (state === "past") this.drawBranch(route, true);
  }

  /** Draws a route's branch once, when its first station is reached (or at once for past routes). */
  private drawBranch(route: Route, instant: boolean): void {
    const branch = route.branch;
    if (!branch || branch.drawn) return;
    branch.drawn = true;
    route.element.toggleAttribute("data-branch-drawn", true);
    if (instant) {
      branch.element.style.scale = "1 1";
      return;
    }
    this.track(gsap.to(branch.element.style, { scale: "1 1", duration: 0.3, ease: "power2.out" }));
  }

  /**
   * Centres the camera on a point. Motion mode keeps the train on the camera at all times
   * (it sits at 34% of the width from CSS); reduced motion only moves once the point leaves a
   * band around the anchor. Nothing moves while a line-change pan is running.
   */
  private aim(point: Point, reduced: boolean): void {
    if (this.pan?.isActive()) return;
    const anchor = this.anchor;
    if (reduced && anchor && point.x - anchor.x > -9 && point.x - anchor.x < 13 && Math.abs(point.y - anchor.y) < 8) return;
    this.anchor = point;
    this.camera.style.translate = translate({ x: -point.x, y: -point.y });
  }

  progress(ms: number, instant = false): void {
    const route = this.current;
    if (!route) return;
    const { timing } = route.line;
    const active = activeWordAt(timing, ms);
    if (active !== this.active) {
      this.resetPulse();
      this.active = active;
      this.segmentProgress = -1;
      route.element.toggleAttribute("data-instant", instant);
      route.stations.forEach((word, i) => {
        word.classList.toggle("is-active", i === active);
        word.classList.toggle("is-past", i < active);
      });
      route.done.forEach((segment, i) => { segment.style.scale = i < active ? "1 1" : "0 1"; });
      if (route.entryDone) route.entryDone.style.scale = active > 0 || (active === 0 && this.reduced) ? "1 1" : "0 1";
      if (route.branch && active >= route.branch.at) this.drawBranch(route, instant || this.reduced);
      if (active > 0) {
        // The camera follows the train (see aim); only a frozen line-change crossfade is cleared here.
        if (this.frozen) {
          this.pan?.kill();
          this.frozen.remove();
          this.frozen = undefined;
        }
        this.camera.style.opacity = "1";
      }
    }
    if (active < 0) {
      this.train.style.opacity = "0";
      return;
    }
    if (this.reduced) {
      if (this.segmentProgress !== 1) route.done[active].style.scale = "1 1";
      this.segmentProgress = 1;
      this.train.style.opacity = "0";
      this.aim(route.layout.points[active], true);
      return;
    }
    const { start, end } = timing[active];
    const from = route.layout.points[active];
    const to = route.layout.points[active + 1] ?? route.layout.terminal;
    const travel = metroTravel(from, to, start, end, ms);
    // The first word carries the train over the connector and into the new run.
    const entry = active === 0 ? route.layout.entry : null;
    let run = travel;
    let train = travel;
    if (entry && route.entryDone) {
      const diagonal = Math.hypot(from.x - entry.x, from.y - entry.y);
      const straight = Math.hypot(to.x - from.x, to.y - from.y);
      const join = start + (end - start) * diagonal / (diagonal + straight);
      const connector = metroTravel(entry, from, start, join, ms);
      route.entryDone.style.scale = `${connector.progress} 1`;
      run = metroTravel(from, to, join, end, ms);
      train = connector.progress < 1 ? connector : run;
    }
    this.train.style.translate = translate(train);
    this.train.style.opacity = "1";
    this.aim(train, false);
    if (this.segmentProgress === travel.progress) return;
    this.segmentProgress = travel.progress;
    route.done[active].style.scale = `${run.progress} 1`;
  }

  beat(ms: number): void {
    if (this.reduced || ms - this.lastBeat < 500) return;
    const light = this.current?.stations[this.active]?.querySelector<HTMLElement>(".metro-halo > i");
    if (!light) return;
    this.lastBeat = ms;
    this.pulseTarget = light;
    this.pulse = gsap.timeline()
      .to(light.style, { scale: 1.08, duration: 0.12, ease: "sine.out" })
      .to(light.style, { scale: 1, duration: 0.24, ease: "sine.inOut" }, 0.12);
    this.track(this.pulse);
  }

  private resetPulse(): void {
    this.pulse?.kill();
    if (this.pulseTarget) this.pulseTarget.style.scale = "1";
    this.pulseTarget = undefined;
  }

  hide(): void {
    this.pan?.kill();
    this.frozen?.remove();
    this.resetPulse();
    this.element.hidden = true;
  }
}
