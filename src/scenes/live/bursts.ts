export type BurstKind = "explosion" | "shock" | "sparks" | "hazeRoll";

type BurstSlot = {
  kind: BurstKind | null;
  video: HTMLVideoElement;
};

function isPlaying(video: HTMLVideoElement): boolean {
  return !video.paused && !video.ended && !video.error;
}

function play(video: HTMLVideoElement): void {
  // Optional effects can fail to load or be interrupted by pause or disposal.
  void video.play().catch(() => {});
}

export class BurstPool {
  private readonly slots: BurstSlot[];
  private pausedVideos: HTMLVideoElement[] | null = null;

  constructor(private readonly urls: Partial<Record<BurstKind, string>>, size = 2) {
    this.slots = Array.from({ length: size }, () => {
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      return { kind: null, video };
    });
  }

  fire(kind: BurstKind): HTMLVideoElement | null {
    const url = this.urls[kind];
    if (this.pausedVideos || !url) return null;

    const slot = this.slots.find(({ video }) => !isPlaying(video));
    if (!slot) return null;

    const { video } = slot;
    if (video.error || video.getAttribute("src") !== url) {
      video.src = url;
    } else {
      video.currentTime = 0;
    }
    slot.kind = kind;
    play(video);
    return video;
  }

  playing(): { kind: BurstKind; video: HTMLVideoElement }[] {
    return this.slots.flatMap(({ kind, video }) =>
      kind && isPlaying(video) ? [{ kind, video }] : [],
    );
  }

  pause(): void {
    if (this.pausedVideos) return;
    this.pausedVideos = this.playing().map(({ video }) => video);
    for (const video of this.pausedVideos) video.pause();
  }

  resume(): void {
    const videos = this.pausedVideos;
    if (!videos) return;
    this.pausedVideos = null;
    for (const video of videos) play(video);
  }

  dispose(): void {
    for (const { video } of this.slots) {
      if (!video.hasAttribute("src")) continue;
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
    this.slots.length = 0;
    this.pausedVideos = null;
  }
}
