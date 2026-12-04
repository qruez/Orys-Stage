import { describe, expect, it } from "vitest";
import { cueFor, holdSeconds } from "./wordCues";

describe("cueFor", () => {
  it("finds cue words, with endings", () => {
    expect(cueFor("Tutuşursam,")).toBe("ignite");
    expect(cueFor("ateşte")).toBe("ignite");
    expect(cueFor("flames")).toBe("ignite");
    expect(cueFor("kalbim")).toBe("pulse");
    expect(cueFor("fısıldadı")).toBe("hush");
    expect(cueFor("frozen")).toBe("freeze");
  });

  it("lands a phrase on its last word only", () => {
    expect(cueFor("low", "lay")).toBe("hush");
    expect(cueFor("Low,", "Lay")).toBe("hush");
    expect(cueFor("lay")).toBeNull();
    expect(cueFor("low")).toBeNull();
  });

  it("leaves look-alikes alone", () => {
    for (const w of ["fireman", "heartless", "buzağı", "quietly"]) expect(cueFor(w), w).toBeNull();
  });
});

describe("holdSeconds", () => {
  it("keeps the hold in a playable range", () => {
    expect(holdSeconds(0, 100)).toBe(0.5);
    expect(holdSeconds(0, 1800)).toBe(1.8);
    expect(holdSeconds(0, 9000)).toBe(3.2);
  });
});
