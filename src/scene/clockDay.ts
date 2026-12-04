/**
 * The weekday set in Anurati (A-Z only). Turkish letters it lacks are the plain letter plus a
 * drawn mark: a dot over I, a cedilla under C and S.
 */
const MARKS: Record<string, { base: string; mark: "dot" | "cedilla" }> = {
  Ç: { base: "C", mark: "cedilla" },
  İ: { base: "I", mark: "dot" },
  Ş: { base: "S", mark: "cedilla" },
};

/** The word as a span of letters; each letter is its own box so marks can sit on it. */
export function dayWord(text: string): HTMLSpanElement {
  const word = text.toLocaleUpperCase("tr");
  const root = document.createElement("span");
  root.className = "clock-day-text";
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", text);
  root.style.setProperty("--n", String([...word].length));
  for (const letter of word) {
    const span = document.createElement("span");
    span.className = "clock-day-letter";
    span.setAttribute("aria-hidden", "true");
    const mapped = MARKS[letter];
    span.textContent = mapped?.base ?? letter;
    if (mapped) span.dataset.mark = mapped.mark;
    root.append(span);
  }
  return root;
}
