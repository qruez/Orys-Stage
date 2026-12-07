// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { Constellation, constellationLayout, constellationSeed } from "./constellation";

describe("constellationSeed", () => {
  it("is repeatable and tells different lines apart", () => {
    expect(constellationSeed("hello there", 3)).toBe(constellationSeed("hello there", 3));
    expect(constellationSeed("hello there", 3)).not.toBe(constellationSeed("hello there", 4));
    expect(constellationSeed("hello there", 3)).not.toBe(constellationSeed("hello where", 3));
    expect(constellationSeed("夜に駆ける", 0)).toBeGreaterThanOrEqual(0);
  });
});

describe("constellationLayout", () => {
  it("is the same for the same seed", () => {
    expect(constellationLayout(9, 42)).toEqual(constellationLayout(9, 42));
    expect(constellationLayout(9, 42)).not.toEqual(constellationLayout(9, 43));
  });

  it("keeps every star inside the area, whatever the word count", () => {
    for (const count of [1, 2, 5, 12, 30]) {
      const { points } = constellationLayout(count, count * 7);
      expect(points).toHaveLength(count);
      for (const p of points) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(1);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(1);
      }
    }
  });

  it("places each line in one of three bands, so a new constellation lands elsewhere", () => {
    const centre = (seed: number) => {
      const xs = constellationLayout(10, seed).points.map((p) => p.x);
      return xs.reduce((sum, x) => sum + x, 0) / xs.length;
    };
    const [a, b, c] = [0, 1, 2].map(centre);
    expect(b - a).toBeGreaterThan(0.1);
    expect(c - b).toBeGreaterThan(0.1);
  });

  it("runs left to right and keeps stars apart", () => {
    const { points } = constellationLayout(10, 5);
    expect(points[9].x).toBeGreaterThan(points[0].x);
    let closest = Infinity;
    for (let a = 0; a < points.length; a++) {
      for (let b = a + 1; b < points.length; b++) closest = Math.min(closest, Math.hypot((points[a].x - points[b].x) * 0.6, points[a].y - points[b].y));
    }
    expect(closest).toBeGreaterThan(0.05);
  });

  it("links each star to the one before it, and now and then to one further back", () => {
    const { links } = constellationLayout(8, 1);
    for (let i = 1; i < 8; i++) expect(links).toContainEqual([i - 1, i]);
    expect(links).toContainEqual([0, 3]);
    for (const [earlier, later] of links) expect(earlier).toBeLessThan(later);
  });
});

describe("Constellation", () => {
  let sky: Constellation;

  beforeEach(() => {
    document.body.replaceChildren();
    sky = new Constellation(document, ["don't", "make", "mistakes", "ever"], 9, "en");
    document.body.append(sky.element);
    sky.place();
  });

  it("builds a star and a word for each word, with a language and a direction of its own", () => {
    expect(sky.nodes).toHaveLength(4);
    expect(sky.element.lang).toBe("en");
    const label = sky.nodes[1].querySelector<HTMLElement>(".qs-label")!;
    expect(label.textContent).toBe("make");
    expect(label.dir).toBe("auto");
    expect(sky.element.querySelectorAll(".qs-link").length).toBeGreaterThanOrEqual(3);
  });

  it("makes the newest word the bright one and settles the one before into a dim label", () => {
    sky.reveal([0], true);
    expect(sky.nodes[0].classList.contains("is-active")).toBe(true);
    sky.reveal([1], true);
    expect(sky.nodes[0].classList.contains("is-active")).toBe(false);
    expect(sky.nodes[0].classList.contains("is-past")).toBe(true);
    expect(sky.nodes[1].classList.contains("is-active")).toBe(true);
  });

  it("lights several words sung together, and the last of them is the bright one", () => {
    sky.reveal([0, 1, 2], true);
    expect(sky.nodes[2].classList.contains("is-active")).toBe(true);
    expect(sky.nodes[1].classList.contains("is-past")).toBe(true);
  });

  it("lights a word only once", () => {
    sky.reveal([0, 1], true);
    sky.reveal([1], true);
    expect(sky.nodes[1].classList.contains("is-active")).toBe(true);
    sky.reveal([2], true);
    sky.reveal([1], true);
    expect(sky.nodes[2].classList.contains("is-active")).toBe(true);
  });

  it("gives every word a glow behind its plus marker", () => {
    expect(sky.element.querySelectorAll(".qs-glow")).toHaveLength(4);
    expect(sky.nodes[0].querySelector(".qs-glow + .qs-star")).not.toBeNull();
  });

  it("redraws its links on resize while retaining the sung state", () => {
    sky.reveal([0, 1], true);
    const links = [...sky.element.querySelectorAll<HTMLElement>(".qs-link")];
    const drawn = links.find((link) => link.classList.contains("is-drawn"))!;
    const before = drawn.style.inlineSize;
    Object.defineProperties(sky.element, { clientWidth: { value: 480 }, clientHeight: { value: 120 } });
    sky.place();
    expect([...sky.element.querySelectorAll(".qs-link")]).toEqual(links);
    expect(drawn.style.inlineSize).not.toBe(before);
    expect(drawn.classList.contains("is-drawn")).toBe(true);
  });
});
