// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { firstGrapheme, hueOf, QueuePanel, rowKeys, VISIBLE } from "./queuePanel";

const song = (title: string, ...artists: string[]) => ({ title, artists });

describe("rowKeys", () => {
  it("keys a song by title and artists, and tells a repeated song apart", () => {
    const keys = rowKeys([song("A", "x"), song("A", "x"), song("A", "y")]);
    expect(new Set(keys).size).toBe(3);
    expect(rowKeys([song("A", "x")])[0]).toBe(keys[0]);
  });
});

describe("firstGrapheme", () => {
  it("reads one character the way a person sees it", () => {
    expect(firstGrapheme("teeth")).toBe("T");
    expect(firstGrapheme("  çiçek")).toBe("Ç");
    expect(firstGrapheme("夜に駆ける")).toBe("夜");
    expect(firstGrapheme("مرحبا")).toBe("م");
    expect(firstGrapheme("👨‍👩‍👧 family")).toBe("👨‍👩‍👧");
    expect(firstGrapheme("")).toBe("♪");
  });
});

describe("hueOf", () => {
  it("is the same for the same song and stays in range", () => {
    expect(hueOf("Teeth")).toBe(hueOf("Teeth"));
    for (const title of ["a", "Teeth", "夜に駆ける", "x".repeat(500)]) {
      const hue = hueOf(title);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
    }
  });
});

describe("QueuePanel", () => {
  let box: HTMLElement;
  let panel: QueuePanel;
  const titles = () => [...box.querySelectorAll<HTMLElement>(".qp-row:not([data-leaving]) .qp-song")].map((el) => el.textContent);

  beforeEach(() => {
    // Reduced motion: every animation has zero length, so the DOM is settled at once.
    window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
    box = document.createElement("div");
    document.body.replaceChildren(box);
    panel = new QueuePanel(box);
  });

  it("shows the first five songs, with the artists joined", () => {
    panel.set(Array.from({ length: 8 }, (_, i) => song(`T${i}`, "a", "b")));
    expect(titles()).toEqual(["T0", "T1", "T2", "T3", "T4"]);
    expect(VISIBLE).toBe(5);
    expect(box.querySelector(".qp-artist")?.textContent).toBe("a, b");
    expect(box.querySelector(".queue-panel")?.hasAttribute("data-empty")).toBe(false);
  });

  it("lets right-to-left and mixed scripts set their own direction", () => {
    panel.set([song("مرحبا", "فنان")]);
    const row = box.querySelector<HTMLElement>(".qp-song")!;
    expect(row.dir).toBe("auto");
    expect(box.querySelector(".qp-cover")?.textContent).toBe("م");
  });

  it("keeps a song's row when the queue moves on, and drops the one that left", () => {
    panel.set([song("B"), song("C"), song("D")]);
    const rowC = [...box.querySelectorAll(".qp-row")].find((row) => row.textContent?.includes("C"));
    panel.set([song("C"), song("D"), song("E")]);
    expect(titles()).toEqual(["C", "D", "E"]);
    expect([...box.querySelectorAll(".qp-row")]).toContain(rowC);
  });

  it("folds away when the queue is empty", () => {
    panel.set([song("B")]);
    panel.clear();
    expect(box.querySelector(".queue-panel")?.hasAttribute("data-empty")).toBe(true);
    expect(titles()).toEqual([]);
  });

  it("does nothing for an update that changes nothing", () => {
    panel.set([song("B"), song("C")]);
    const before = box.innerHTML;
    panel.set([song("B"), song("C")]);
    expect(box.innerHTML).toBe(before);
  });
});
