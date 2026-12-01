export type StageTheme = "blur-cover" | "vinyl-dark" | "dynamic-tint" | "green-screen";

export type VinylStyle = "classic-black" | "clear-smoke" | "amber-gold";

export interface TrackInfo {
  videoId: string;
  rawTitle: string;
  cleanTitle: string;
  artist: string;
  duration: number;
  thumbnailUrl: string;
  sourceUrl: string;
}

export interface StageConfig {
  videoId: string;
  title: string;
  artist: string;
  duration: number;
  startTime: number;
  endTime: number;
  thumbnailUrl: string;
  theme: StageTheme;
  vinylStyle: VinylStyle;
  countdownSeconds: number;
  loop: boolean;
  showTimestamps: boolean;
  showCenterLabel: boolean;
  spinDurationSec: number;
  accentColor: string;
}
