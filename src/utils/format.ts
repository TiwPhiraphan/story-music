import type { StageConfig, StageTheme, TrackInfo, VinylStyle } from "../types";

const STAGE_STORAGE_KEY = "story-music:stage-config";
const STUDIO_DRAFT_KEY = "story-music:studio-draft";

export interface StudioDraft {
  urlInput: string;
  track: TrackInfo | null;
  title: string;
  artist: string;
  startTime: number;
  endTime: number;
  theme: StageTheme;
  vinylStyle: VinylStyle;
  countdownSeconds: number;
  loop: boolean;
  showTimestamps: boolean;
  showCenterLabel: boolean;
  spinDurationSec: number;
  accentColor: string;
}

export function saveStudioDraft(draft: StudioDraft): void {
  try {
    localStorage.setItem(STUDIO_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadStudioDraft(): StudioDraft | null {
  try {
    const raw = localStorage.getItem(STUDIO_DRAFT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StudioDraft;
  } catch {
    return null;
  }
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function parseTimeInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  const parts = trimmed.split(":").map((part) => Number(part));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

export function clampRange(start: number, end: number, duration: number): { startTime: number; endTime: number } {
  const safeDuration = Math.max(1, Math.floor(duration));
  const clampedStart = Math.max(0, Math.min(Math.floor(start), Math.max(0, safeDuration - 1)));
  const clampedEnd = Math.max(clampedStart + 1, Math.min(Math.floor(end), safeDuration));
  return { startTime: clampedStart, endTime: clampedEnd };
}

export function buildStageUrl(config: StageConfig): string {
  try {
    localStorage.setItem(STAGE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }

  const params = new URLSearchParams({
    v: config.videoId,
    title: config.title,
    artist: config.artist,
    dur: String(config.duration),
    start: String(config.startTime),
    end: String(config.endTime),
    theme: config.theme,
    vinyl: config.vinylStyle,
    cd: String(config.countdownSeconds),
    loop: config.loop ? "1" : "0",
    ts: config.showTimestamps ? "1" : "0",
    lbl: config.showCenterLabel ? "1" : "0",
    spin: String(config.spinDurationSec),
    accent: config.accentColor,
  });

  return `/stage?${params.toString()}`;
}

const VALID_THEMES = new Set<StageTheme>(["blur-cover", "vinyl-dark", "dynamic-tint", "green-screen"]);
const VALID_VINYLS = new Set<VinylStyle>(["classic-black", "clear-smoke", "amber-gold"]);

export function readStageConfigFromLocation(search: string): StageConfig | null {
  const params = new URLSearchParams(search);
  const videoId = params.get("v");

  if (!videoId) {
    try {
      const saved = localStorage.getItem(STAGE_STORAGE_KEY);
      if (saved) return JSON.parse(saved) as StageConfig;
    } catch {
      return null;
    }
    return null;
  }

  const duration = Math.max(1, Number(params.get("dur") || 180));
  const rawStart = Number(params.get("start") || 0);
  const rawEnd = Number(params.get("end") || duration);
  const { startTime, endTime } = clampRange(rawStart, rawEnd, duration);

  const themeParam = params.get("theme") as StageTheme;
  const vinylParam = params.get("vinyl") as VinylStyle;

  return {
    videoId,
    title: params.get("title") || "Untitled Track",
    artist: params.get("artist") || "YouTube Audio",
    duration,
    startTime,
    endTime,
    thumbnailUrl: `/api/thumbnail?videoId=${encodeURIComponent(videoId)}`,
    theme: VALID_THEMES.has(themeParam) ? themeParam : "blur-cover",
    vinylStyle: VALID_VINYLS.has(vinylParam) ? vinylParam : "classic-black",
    countdownSeconds: Math.max(0, Math.min(10, Number(params.get("cd") ?? 3))),
    loop: params.get("loop") !== "0",
    showTimestamps: params.get("ts") !== "0",
    showCenterLabel: params.get("lbl") !== "0",
    spinDurationSec: Math.max(3, Math.min(20, Number(params.get("spin") ?? 9))),
    accentColor: params.get("accent") || "#e5955a",
  };
}

export async function extractDominantColor(imageUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve("#e5955a");
        ctx.drawImage(img, 0, 0, 24, 24);
        const { data } = ctx.getImageData(0, 0, 24, 24);

        let r = 0;
        let g = 0;
        let b = 0;
        let weightSum = 0;

        for (let i = 0; i < data.length; i += 4) {
          const pr = data[i];
          const pg = data[i + 1];
          const pb = data[i + 2];
          const max = Math.max(pr, pg, pb);
          const min = Math.min(pr, pg, pb);
          const saturation = max === 0 ? 0 : (max - min) / max;
          const brightness = max / 255;
          // Prefer vibrant mid-tones over near-black or near-white pixels
          if (brightness < 0.15 || brightness > 0.94) continue;
          const weight = 0.3 + saturation * 2;
          r += pr * weight;
          g += pg * weight;
          b += pb * weight;
          weightSum += weight;
        }

        if (weightSum === 0) return resolve("#e5955a");
        const fr = Math.round(r / weightSum);
        const fg = Math.round(g / weightSum);
        const fb = Math.round(b / weightSum);
        resolve(`rgb(${fr}, ${fg}, ${fb})`);
      } catch {
        resolve("#e5955a");
      }
    };
    img.onerror = () => resolve("#e5955a");
    img.src = imageUrl;
  });
}
