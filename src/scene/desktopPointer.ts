import { onDesktopPointer, setPointerZone, type DesktopPointer } from "../ipc";

/**
 * Brings the desktop mouse to the widget. The Rust side (desktop/pointer.rs) sees the mouse
 * over the desktop and sends it here as fractions of the window; this replays it as ordinary
 * pointer events on the element underneath, so the widget's own handlers need no special case.
 * Hovered controls get `data-hot` (the real :hover never fires for replayed events).
 */
export function setupDesktopPointer(card: HTMLElement): void {
  let hot: Element | null = null;
  let pressed: Element | null = null;

  const hitOf = (el: Element | null) => el?.closest<HTMLElement>("[data-hit]") ?? null;
  const setHot = (next: Element | null) => {
    if (next === hot) return;
    hot?.removeAttribute("data-hot");
    next?.setAttribute("data-hot", "");
    hot = next;
  };

  const fire = (target: Element, type: string, x: number, y: number, buttons: number) => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        button: 0,
        buttons,
      }),
    );
  };

  void onDesktopPointer((event: DesktopPointer) => {
    const x = event.x * innerWidth;
    const y = event.y * innerHeight;
    const under = document.elementFromPoint(x, y);
    switch (event.kind) {
      case "move":
        // While a control is held, the moves belong to it (a slider drag leaves its box).
        if (pressed) fire(pressed, "pointermove", x, y, 1);
        else {
          setHot(hitOf(under));
          if (under) fire(under, "pointermove", x, y, 0);
        }
        break;
      case "leave":
        setHot(null);
        break;
      case "down":
        pressed = under;
        if (pressed) {
          pressed.closest("[data-hit]")?.setAttribute("data-pressed", "");
          fire(pressed, "pointerdown", x, y, 1);
        }
        break;
      case "up": {
        const target = pressed;
        pressed = null;
        card.querySelectorAll("[data-pressed]").forEach((el) => el.removeAttribute("data-pressed"));
        if (!target) break;
        fire(target, "pointerup", x, y, 0);
        // A press and release on the same control is a click.
        if (hitOf(under) === hitOf(target) || under === target) {
          target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
        }
        setHot(hitOf(under));
        break;
      }
    }
  });

  // Tell the hook where the widget is, whenever it changes size or appears/disappears.
  let queued = false;
  const report = () => {
    queued = false;
    const rect = card.getBoundingClientRect();
    const visible = card.dataset.state !== "idle" && rect.width > 0;
    void setPointerZone(
      visible ? { x: rect.left / innerWidth, y: rect.top / innerHeight, w: rect.width / innerWidth, h: rect.height / innerHeight } : null,
    ).catch(() => undefined);
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(report);
  };
  new ResizeObserver(queue).observe(card);
  new MutationObserver(queue).observe(card, { attributes: true, attributeFilter: ["data-state", "data-open"] });
  addEventListener("resize", queue);
  queue();
}
