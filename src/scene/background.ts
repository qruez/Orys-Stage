import type { BackgroundKind } from "../ipc";

export class BackgroundLayer {
  private current: HTMLImageElement | HTMLVideoElement | null = null;
  private paused = false;

  constructor(private readonly root: HTMLElement) {
    root.classList.add("is-empty");
  }

  set(bg: { kind: BackgroundKind; url: string } | null): void {
    const previous = this.current;
    this.root.classList.toggle("is-empty", bg === null);
    if (bg === null) {
      this.current = null;
    } else {
      const tag = bg.kind === "video" ? "video" : "img";
      if (previous?.localName === tag && previous.getAttribute("src") === bg.url) return;

      const media = this.root.ownerDocument.createElement(tag);
      if (media instanceof HTMLVideoElement) {
        media.defaultMuted = true;
        media.muted = true;
        media.loop = true;
        media.playsInline = true;
        media.autoplay = true;
        media.setAttribute("disablepictureinpicture", "");
      } else {
        media.setAttribute("decoding", "async");
        media.alt = "";
      }
      media.className = "bg-media";
      media.src = bg.url;
      this.root.append(media);
      this.current = media;
      if (this.paused && media instanceof HTMLVideoElement) media.pause();
    }

    if (previous) this.leave(previous);
  }

  pause(): void {
    this.paused = true;
    if (this.current instanceof HTMLVideoElement) this.current.pause();
  }

  resume(): void {
    this.paused = false;
    if (this.current instanceof HTMLVideoElement) {
      void this.current.play().catch(() => {});
    }
  }

  private leave(media: HTMLImageElement | HTMLVideoElement): void {
    if (media instanceof HTMLVideoElement) media.pause();
    const remove = () => {
      clearTimeout(timeout);
      media.removeEventListener("transitionend", remove);
      media.remove();
    };
    const timeout = setTimeout(remove, 1500);
    media.addEventListener("transitionend", remove);
    media.classList.add("is-leaving");
  }
}
