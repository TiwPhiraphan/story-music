import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  ClipboardPaste,
  Disc3,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Timer,
  X,
} from "lucide-react";
import { VinylStageCard } from "../components/VinylStageCard";
import type { StageConfig, StageTheme, TrackInfo, VinylStyle } from "../types";
import {
  buildStageUrl,
  clampRange,
  extractDominantColor,
  formatTime,
  loadStudioDraft,
  parseTimeInput,
  saveStudioDraft,
} from "../utils/format";

const THEME_OPTIONS: { value: StageTheme; label: string }[] = [
  { value: "blur-cover", label: "เบลอปก" },
  { value: "vinyl-dark", label: "มืดคลาสสิก" },
  { value: "dynamic-tint", label: "สีตามปก" },
  { value: "green-screen", label: "Green Screen" },
];

const VINYL_OPTIONS: { value: VinylStyle; label: string }[] = [
  { value: "classic-black", label: "ดำคลาสสิก" },
  { value: "clear-smoke", label: "ใสรมควัน" },
  { value: "amber-gold", label: "อำพัน" },
];

const DURATION_PRESETS = [15, 30, 45, 60];

export function StudioPage({ onNavigateStage }: { onNavigateStage: (url: string) => void }) {
  const [initialDraft] = useState(() => loadStudioDraft());

  const [urlInput, setUrlInput] = useState(() => initialDraft?.urlInput ?? "");
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [track, setTrack] = useState<TrackInfo | null>(() => initialDraft?.track ?? null);

  const [title, setTitle] = useState(() => initialDraft?.title ?? "");
  const [artist, setArtist] = useState(() => initialDraft?.artist ?? "");
  const [startTime, setStartTime] = useState(() => initialDraft?.startTime ?? 0);
  const [endTime, setEndTime] = useState(() => initialDraft?.endTime ?? 0);
  const [startInput, setStartInput] = useState(() => formatTime(initialDraft?.startTime ?? 0));
  const [endInput, setEndInput] = useState(() => formatTime(initialDraft?.endTime ?? 0));

  const [theme, setTheme] = useState<StageTheme>(() => initialDraft?.theme ?? "blur-cover");
  const [vinylStyle, setVinylStyle] = useState<VinylStyle>(() => initialDraft?.vinylStyle ?? "classic-black");
  const [countdownSeconds, setCountdownSeconds] = useState(() => initialDraft?.countdownSeconds ?? 3);
  const [loop, setLoop] = useState(() => initialDraft?.loop ?? true);
  const [showTimestamps, setShowTimestamps] = useState(() => initialDraft?.showTimestamps ?? true);
  const [showCenterLabel, setShowCenterLabel] = useState(() => initialDraft?.showCenterLabel ?? true);
  const [spinDurationSec, setSpinDurationSec] = useState(() => initialDraft?.spinDurationSec ?? 9);
  const [accentColor, setAccentColor] = useState(() => initialDraft?.accentColor ?? "#e5955a");

  const [audioReady, setAudioReady] = useState(false);
  const [audioPreparing, setAudioPreparing] = useState(false);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewCurrentTime, setPreviewCurrentTime] = useState(() => initialDraft?.startTime ?? 0);

  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    saveStudioDraft({
      urlInput,
      track,
      title,
      artist,
      startTime,
      endTime,
      theme,
      vinylStyle,
      countdownSeconds,
      loop,
      showTimestamps,
      showCenterLabel,
      spinDurationSec,
      accentColor,
    });
  }, [
    urlInput,
    track,
    title,
    artist,
    startTime,
    endTime,
    theme,
    vinylStyle,
    countdownSeconds,
    loop,
    showTimestamps,
    showCenterLabel,
    spinDurationSec,
    accentColor,
  ]);

  useEffect(() => {
    setStartInput(formatTime(startTime));
    setEndInput(formatTime(endTime));
  }, [startTime, endTime]);

  const stageConfig: StageConfig | null = useMemo(() => {
    if (!track) return null;
    return {
      videoId: track.videoId,
      title: title.trim() || track.cleanTitle,
      artist: artist.trim() || track.artist,
      duration: track.duration,
      startTime,
      endTime,
      thumbnailUrl: track.thumbnailUrl,
      theme,
      vinylStyle,
      countdownSeconds,
      loop,
      showTimestamps,
      showCenterLabel,
      spinDurationSec,
      accentColor,
    };
  }, [
    track,
    title,
    artist,
    startTime,
    endTime,
    theme,
    vinylStyle,
    countdownSeconds,
    loop,
    showTimestamps,
    showCenterLabel,
    spinDurationSec,
    accentColor,
  ]);

  const stopPreview = () => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
    }
    setIsPreviewPlaying(false);
  };

  async function fetchTrack(targetUrl: string) {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setErrorMsg("กรุณาวางลิงก์ YouTube ก่อน");
      return;
    }

    stopPreview();
    setLoadingInfo(true);
    setErrorMsg(null);
    setAudioReady(false);

    try {
      const res = await fetch(`/api/info?url=${encodeURIComponent(trimmed)}`);
      const data = (await res.json()) as TrackInfo & { error?: string };
      if (!res.ok || data.error) {
        throw new Error(data.error || "ดึงข้อมูลเพลงไม่สำเร็จ");
      }

      setTrack(data);
      setTitle(data.cleanTitle);
      setArtist(data.artist);

      setStartTime(0);
      setEndTime(data.duration);
      setPreviewCurrentTime(0);

      void extractDominantColor(data.thumbnailUrl).then(setAccentColor);

      // Pre-warm audio cache in the background so playback is instant
      setAudioPreparing(true);
      void fetch(`/api/prepare?videoId=${encodeURIComponent(data.videoId)}`)
        .then((prepRes) => {
          if (prepRes.ok) setAudioReady(true);
        })
        .catch(() => {
          // Will fall back to direct /api/audio request on play
        })
        .finally(() => setAudioPreparing(false));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "เกิดข้อผิดพลาดในการดึงข้อมูล");
    } finally {
      setLoadingInfo(false);
    }
  }

  async function handlePasteClick() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrlInput(text);
        void fetchTrack(text);
      }
    } catch {
      setErrorMsg("เบราว์เซอร์ไม่อนุญาตให้อ่านคลิปบอร์ดอัตโนมัติ กรุณากดวางในช่องแทน");
    }
  }

  function applyRange(nextStart: number, nextEnd: number) {
    if (!track) return;
    const clamped = clampRange(nextStart, nextEnd, track.duration);
    setStartTime(clamped.startTime);
    setEndTime(clamped.endTime);

    const audio = audioRef.current;
    if (audio && (audio.currentTime < clamped.startTime || audio.currentTime > clamped.endTime)) {
      audio.currentTime = clamped.startTime;
      setPreviewCurrentTime(clamped.startTime);
    }
  }

  function applyDurationPreset(seconds: number) {
    if (!track) return;
    if (seconds >= track.duration) {
      applyRange(0, track.duration);
      return;
    }
    const maxStart = Math.max(0, track.duration - seconds);
    const nextStart = Math.min(startTime, maxStart);
    applyRange(nextStart, nextStart + seconds);
  }

  async function togglePreviewPlay() {
    if (!track || !audioRef.current) return;
    const audio = audioRef.current;

    if (isPreviewPlaying) {
      audio.pause();
      setIsPreviewPlaying(false);
      return;
    }

    if (audio.currentTime < startTime || audio.currentTime >= endTime) {
      audio.currentTime = startTime;
      setPreviewCurrentTime(startTime);
    }

    try {
      await audio.play();
      setIsPreviewPlaying(true);
      setAudioReady(true);
    } catch {
      setErrorMsg("กำลังเตรียมไฟล์เสียง หรือไม่สามารถเล่นเสียงได้ กรุณาลองอีกครั้ง");
    }
  }

  function restartPreview() {
    if (!audioRef.current) return;
    audioRef.current.currentTime = startTime;
    setPreviewCurrentTime(startTime);
    if (!isPreviewPlaying) {
      void togglePreviewPlay();
    }
  }

  // Keep preview bounded to [startTime, endTime]
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const handleTimeUpdate = () => {
      const t = audio.currentTime;
      setPreviewCurrentTime(t);
      if (t >= endTime) {
        if (loop) {
          audio.currentTime = startTime;
          setPreviewCurrentTime(startTime);
        } else {
          audio.pause();
          audio.currentTime = startTime;
          setPreviewCurrentTime(startTime);
          setIsPreviewPlaying(false);
        }
      }
    };

    const handleEnded = () => {
      setIsPreviewPlaying(false);
      setPreviewCurrentTime(startTime);
    };

    audio.addEventListener("timeupdate", handleTimeUpdate);
    audio.addEventListener("ended", handleEnded);
    return () => {
      audio.removeEventListener("timeupdate", handleTimeUpdate);
      audio.removeEventListener("ended", handleEnded);
    };
  }, [startTime, endTime, loop]);

  function handleOpenStage() {
    if (!stageConfig) return;
    stopPreview();
    onNavigateStage(buildStageUrl(stageConfig));
  }

  const segmentLength = Math.max(1, endTime - startTime);

  return (
    <div className="min-h-dvh bg-deck-bg pb-28 text-deck-ink lg:pb-12">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-deck-border bg-deck-bg/85 px-4 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-deck-accent/15 text-deck-accent ring-1 ring-deck-accent/30">
              <Disc3 className="size-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight tracking-tight">Story Music Deck</h1>
              <p className="text-xs text-deck-muted">YouTube to Story Stage</p>
            </div>
          </div>

          {track && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                audioReady
                  ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                  : audioPreparing
                    ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                    : "bg-deck-elevated text-deck-muted ring-1 ring-deck-border"
              }`}
            >
              {audioPreparing && <Loader2 className="size-3 animate-spin" />}
              {audioReady ? "เสียงพร้อมเล่น" : audioPreparing ? "กำลังโหลดเสียง..." : "สตรีมพร้อม"}
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pt-4 sm:pt-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px] lg:items-start">
          {/* Left Column: Controls */}
          <div className="flex flex-col gap-5">
            {/* URL Input Card */}
            <section className="rounded-2xl border border-deck-border bg-deck-surface p-4 shadow-sm">
              <label htmlFor="yt-url" className="block text-sm font-semibold text-deck-ink">
                วางลิงก์เพลงจาก YouTube
              </label>
              <p className="mt-0.5 text-xs text-deck-muted">
                รองรับ youtube.com, youtu.be, YouTube Music และ Shorts
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void fetchTrack(urlInput);
                }}
                className="mt-3 flex flex-col gap-2.5 sm:flex-row"
              >
                <div className="relative flex flex-1 items-center">
                  <input
                    id="yt-url"
                    type="url"
                    inputMode="url"
                    placeholder="https://www.youtube.com/watch?v=..."
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    className="h-12 w-full rounded-xl border border-deck-border bg-deck-bg pr-20 pl-3.5 text-sm text-deck-ink placeholder:text-deck-muted/60 focus:border-deck-accent focus:outline-hidden"
                  />
                  <div className="absolute right-2 flex items-center gap-1">
                    {urlInput ? (
                      <button
                        type="button"
                        onClick={() => setUrlInput("")}
                        aria-label="ล้างลิงก์"
                        className="flex size-8 items-center justify-center rounded-lg text-deck-muted hover:bg-deck-elevated hover:text-deck-ink"
                      >
                        <X className="size-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handlePasteClick()}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-deck-elevated px-2.5 text-xs font-medium text-deck-ink hover:bg-deck-border"
                      >
                        <ClipboardPaste className="size-3.5" />
                        วาง
                      </button>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loadingInfo}
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-deck-accent px-5 text-sm font-semibold text-[#16120e] transition-opacity hover:opacity-90 active:opacity-80 disabled:opacity-50"
                >
                  {loadingInfo ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      กำลังดึงข้อมูล...
                    </>
                  ) : (
                    "ดึงเพลง & ปก"
                  )}
                </button>
              </form>

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
                >
                  {errorMsg}
                </div>
              )}
            </section>

            {/* Empty State */}
            {!track && !loadingInfo && (
              <section className="rounded-2xl border border-dashed border-deck-border bg-deck-surface/50 px-5 py-10 text-center">
                <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-deck-elevated text-deck-accent">
                  <Sparkles className="size-6" />
                </div>
                <h2 className="mt-3 text-base font-semibold">พร้อมทำหน้าจอเพลงลง Story</h2>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-deck-muted">
                  วางลิงก์ YouTube ด้านบน ระบบจะดึงปกความละเอียดสูงและเสียงมาให้ตัดช่วงเวลา จากนั้นเปิดหน้าใหม่แบบคลีนๆ เพื่ออัดจอได้เลย
                </p>
              </section>
            )}

            {/* Track Settings */}
            {track && stageConfig && (
              <>
                <audio
                  ref={audioRef}
                  src={`/api/audio?videoId=${encodeURIComponent(track.videoId)}`}
                  preload="auto"
                />

                {/* Mobile Inline Mini Preview */}
                <section className="rounded-2xl border border-deck-border bg-deck-surface p-4 lg:hidden">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm font-semibold">ตัวอย่างหน้าอัด (9:16)</span>
                    <span className="font-mono text-xs text-deck-muted tabular-nums">
                      ยาว {formatTime(segmentLength)}
                    </span>
                  </div>
                  <div className="mx-auto aspect-9/16 w-56 overflow-hidden rounded-2xl border border-deck-border shadow-xl">
                    <VinylStageCard
                      config={stageConfig}
                      currentTime={previewCurrentTime}
                      isPlaying={isPreviewPlaying}
                      compact
                    />
                  </div>
                </section>

                {/* Title & Artist */}
                <section className="rounded-2xl border border-deck-border bg-deck-surface p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">ชื่อที่แสดงบนหน้าอัด</h2>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setTitle(artist);
                          setArtist(title);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-deck-muted hover:text-deck-ink"
                      >
                        <ArrowLeftRight className="size-3.5" />
                        สลับชื่อ ↔ ศิลปิน
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTitle(track.cleanTitle);
                          setArtist(track.artist);
                        }}
                        className="text-xs font-medium text-deck-accent hover:underline"
                      >
                        รีเซ็ต
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="track-title" className="mb-1 block text-xs text-deck-muted">
                        ชื่อเพลง
                      </label>
                      <input
                        id="track-title"
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="h-11 w-full rounded-xl border border-deck-border bg-deck-bg px-3 text-sm text-deck-ink focus:border-deck-accent focus:outline-hidden"
                      />
                    </div>
                    <div>
                      <label htmlFor="track-artist" className="mb-1 block text-xs text-deck-muted">
                        ชื่อศิลปิน / ช่อง
                      </label>
                      <input
                        id="track-artist"
                        type="text"
                        value={artist}
                        onChange={(e) => setArtist(e.target.value)}
                        className="h-11 w-full rounded-xl border border-deck-border bg-deck-bg px-3 text-sm text-deck-ink focus:border-deck-accent focus:outline-hidden"
                      />
                    </div>
                  </div>
                </section>

                {/* Segment Trim & Audio Preview */}
                <section className="rounded-2xl border border-deck-border bg-deck-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold">ช่วงเวลาที่จะเล่น</h2>
                      <p className="text-xs text-deck-muted">
                        ความยาวเพลงเต็ม {formatTime(track.duration)} • เลือกเล่น{" "}
                        <span className="font-mono font-medium text-deck-accent tabular-nums">
                          {formatTime(segmentLength)}
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={restartPreview}
                        aria-label="เริ่มฟังจากจุดเริ่มต้น"
                        className="flex size-10 items-center justify-center rounded-xl border border-deck-border bg-deck-bg text-deck-ink hover:bg-deck-elevated"
                      >
                        <RotateCcw className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void togglePreviewPlay()}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-deck-elevated px-3.5 text-xs font-semibold text-deck-ink ring-1 ring-deck-border hover:bg-deck-border"
                      >
                        {isPreviewPlaying ? (
                          <>
                            <Pause className="size-3.5" />
                            หยุดฟัง
                          </>
                        ) : (
                          <>
                            <Play className="size-3.5" />
                            ลองฟังช่วงนี้
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Visual Timeline Bar */}
                  <div className="mt-4">
                    <div
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        const clickedSec = Math.round(ratio * track.duration);
                        const len = endTime - startTime;
                        const nextStart = Math.min(clickedSec, Math.max(0, track.duration - len));
                        applyRange(nextStart, nextStart + len);
                      }}
                      className="relative h-8 w-full cursor-pointer overflow-hidden rounded-xl border border-deck-border bg-deck-bg"
                    >
                      {/* Selected Range */}
                      <div
                        className="absolute inset-y-0 bg-deck-accent/25 ring-1 ring-deck-accent/70"
                        style={{
                          left: `${(startTime / track.duration) * 100}%`,
                          width: `${((endTime - startTime) / track.duration) * 100}%`,
                        }}
                      />
                      {/* Playhead */}
                      <div
                        className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
                        style={{
                          left: `${Math.min(100, (previewCurrentTime / track.duration) * 100)}%`,
                        }}
                      />
                      <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center font-mono text-[11px] text-deck-muted">
                        แตะแถบเพื่อเลื่อนจุดเริ่ม
                      </span>
                    </div>
                  </div>

                  {/* Quick Duration Presets */}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-deck-muted">ความยาว:</span>
                    {DURATION_PRESETS.map((sec) => {
                      const active = segmentLength === sec;
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => applyDurationPreset(sec)}
                          className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors ${
                            active
                              ? "bg-deck-accent text-[#16120e]"
                              : "bg-deck-bg text-deck-ink ring-1 ring-deck-border hover:bg-deck-elevated"
                          }`}
                        >
                          {sec} วิ
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => applyDurationPreset(track.duration)}
                      className={`h-8 rounded-lg px-3 text-xs font-medium transition-colors ${
                        startTime === 0 && endTime === track.duration
                          ? "bg-deck-accent text-[#16120e]"
                          : "bg-deck-bg text-deck-ink ring-1 ring-deck-border hover:bg-deck-elevated"
                      }`}
                    >
                      เต็มเพลง
                    </button>
                  </div>

                  {/* Start / End Time Steppers (Touch-friendly) */}
                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-deck-border bg-deck-bg p-3">
                      <span className="block text-xs text-deck-muted">เริ่มเล่นที่</span>
                      <div className="mt-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => applyRange(startTime - 5, endTime)}
                          className="h-10 flex-1 rounded-lg bg-deck-elevated text-xs font-medium hover:bg-deck-border"
                        >
                          -5s
                        </button>
                        <button
                          type="button"
                          onClick={() => applyRange(startTime - 1, endTime)}
                          className="h-10 flex-1 rounded-lg bg-deck-elevated text-xs font-medium hover:bg-deck-border"
                        >
                          -1s
                        </button>
                        <input
                          type="text"
                          aria-label="เวลาเริ่มต้น"
                          value={startInput}
                          onChange={(e) => setStartInput(e.target.value)}
                          onBlur={() => {
                            const parsed = parseTimeInput(startInput);
                            if (parsed !== null) applyRange(parsed, endTime);
                            else setStartInput(formatTime(startTime));
                          }}
                          className="h-10 w-18 rounded-lg border border-deck-border bg-deck-surface text-center font-mono text-sm tabular-nums focus:border-deck-accent focus:outline-hidden"
                        />
                        <button
                          type="button"
                          onClick={() => applyRange(startTime + 1, endTime)}
                          className="h-10 flex-1 rounded-lg bg-deck-elevated text-xs font-medium hover:bg-deck-border"
                        >
                          +1s
                        </button>
                        <button
                          type="button"
                          onClick={() => applyRange(startTime + 5, endTime)}
                          className="h-10 flex-1 rounded-lg bg-deck-elevated text-xs font-medium hover:bg-deck-border"
                        >
                          +5s
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-deck-border bg-deck-bg p-3">
                      <span className="block text-xs text-deck-muted">หยุดเล่นที่</span>
                      <div className="mt-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => applyRange(startTime, endTime - 5)}
                          className="h-10 flex-1 rounded-lg bg-deck-elevated text-xs font-medium hover:bg-deck-border"
                        >
                          -5s
                        </button>
                        <button
                          type="button"
                          onClick={() => applyRange(startTime, endTime - 1)}
                          className="h-10 flex-1 rounded-lg bg-deck-elevated text-xs font-medium hover:bg-deck-border"
                        >
                          -1s
                        </button>
                        <input
                          type="text"
                          aria-label="เวลาสิ้นสุด"
                          value={endInput}
                          onChange={(e) => setEndInput(e.target.value)}
                          onBlur={() => {
                            const parsed = parseTimeInput(endInput);
                            if (parsed !== null) applyRange(startTime, parsed);
                            else setEndInput(formatTime(endTime));
                          }}
                          className="h-10 w-18 rounded-lg border border-deck-border bg-deck-surface text-center font-mono text-sm tabular-nums focus:border-deck-accent focus:outline-hidden"
                        />
                        <button
                          type="button"
                          onClick={() => applyRange(startTime, endTime + 1)}
                          className="h-10 flex-1 rounded-lg bg-deck-elevated text-xs font-medium hover:bg-deck-border"
                        >
                          +1s
                        </button>
                        <button
                          type="button"
                          onClick={() => applyRange(startTime, endTime + 5)}
                          className="h-10 flex-1 rounded-lg bg-deck-elevated text-xs font-medium hover:bg-deck-border"
                        >
                          +5s
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Appearance & Stage Options */}
                <section className="rounded-2xl border border-deck-border bg-deck-surface p-4">
                  <h2 className="text-sm font-semibold">หน้าตาและตัวเลือกหน้าอัด</h2>

                  {/* Background Theme */}
                  <div className="mt-3">
                    <span className="block text-xs text-deck-muted">พื้นหลัง</span>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {THEME_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setTheme(opt.value)}
                          className={`h-10 rounded-xl px-3 text-xs font-medium transition-colors ${
                            theme === opt.value
                              ? "bg-deck-accent text-[#16120e]"
                              : "bg-deck-bg text-deck-ink ring-1 ring-deck-border hover:bg-deck-elevated"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Vinyl Style */}
                  <div className="mt-4">
                    <span className="block text-xs text-deck-muted">สีแผ่นเสียง</span>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {VINYL_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setVinylStyle(opt.value)}
                          className={`h-10 rounded-xl px-3 text-xs font-medium transition-colors ${
                            vinylStyle === opt.value
                              ? "bg-deck-accent text-[#16120e]"
                              : "bg-deck-bg text-deck-ink ring-1 ring-deck-border hover:bg-deck-elevated"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Countdown */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs text-deck-muted">
                      <Timer className="size-4" />
                      <span>นับถอยหลังก่อนเริ่มเล่น (เผื่อกดอัดจอ)</span>
                    </div>
                    <div className="flex gap-1.5">
                      {[0, 3, 5].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setCountdownSeconds(sec)}
                          className={`h-8 rounded-lg px-3 text-xs font-medium ${
                            countdownSeconds === sec
                              ? "bg-deck-accent text-[#16120e]"
                              : "bg-deck-bg text-deck-ink ring-1 ring-deck-border"
                          }`}
                        >
                          {sec === 0 ? "ปิด" : `${sec} วิ`}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Spin Speed & Toggles */}
                  <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <button
                      type="button"
                      onClick={() => setLoop((v) => !v)}
                      className={`flex h-10 items-center justify-between rounded-xl px-3 text-xs font-medium ring-1 ${
                        loop
                          ? "bg-deck-accent/15 text-deck-accent-soft ring-deck-accent/40"
                          : "bg-deck-bg text-deck-muted ring-deck-border"
                      }`}
                    >
                      <span>เล่นวนซ้ำ (Loop)</span>
                      <span>{loop ? "เปิด" : "ปิด"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowTimestamps((v) => !v)}
                      className={`flex h-10 items-center justify-between rounded-xl px-3 text-xs font-medium ring-1 ${
                        showTimestamps
                          ? "bg-deck-accent/15 text-deck-accent-soft ring-deck-accent/40"
                          : "bg-deck-bg text-deck-muted ring-deck-border"
                      }`}
                    >
                      <span>ตัวเลขเวลา</span>
                      <span>{showTimestamps ? "แสดง" : "ซ่อน"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowCenterLabel((v) => !v)}
                      className={`flex h-10 items-center justify-between rounded-xl px-3 text-xs font-medium ring-1 ${
                        showCenterLabel
                          ? "bg-deck-accent/15 text-deck-accent-soft ring-deck-accent/40"
                          : "bg-deck-bg text-deck-muted ring-deck-border"
                      }`}
                    >
                      <span>ปกกลางแผ่น</span>
                      <span>{showCenterLabel ? "แสดง" : "สีล้วน"}</span>
                    </button>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-3">
                    <span className="text-xs text-deck-muted">ความเร็วหมุนแผ่นเสียง</span>
                    <div className="flex gap-1.5">
                      {[
                        { sec: 14, label: "ช้า" },
                        { sec: 9, label: "ปกติ" },
                        { sec: 5, label: "เร็ว" },
                      ].map((spd) => (
                        <button
                          key={spd.sec}
                          type="button"
                          onClick={() => setSpinDurationSec(spd.sec)}
                          className={`h-8 rounded-lg px-3 text-xs font-medium ${
                            spinDurationSec === spd.sec
                              ? "bg-deck-accent text-[#16120e]"
                              : "bg-deck-bg text-deck-ink ring-1 ring-deck-border"
                          }`}
                        >
                          {spd.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </section>
              </>
            )}
          </div>

          {/* Right Column (Desktop Sticky 9:16 Preview + Launch CTA) */}
          <aside className="hidden lg:sticky lg:top-20 lg:flex lg:flex-col lg:gap-4">
            <div className="rounded-2xl border border-deck-border bg-deck-surface p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-semibold">ตัวอย่างหน้าอัด (9:16)</span>
                {track && (
                  <span className="font-mono text-xs text-deck-muted tabular-nums">
                    {formatTime(startTime)} – {formatTime(endTime)}
                  </span>
                )}
              </div>

              <div className="mx-auto aspect-9/16 w-full max-w-68 overflow-hidden rounded-2xl border border-deck-border bg-deck-bg shadow-xl">
                {stageConfig ? (
                  <VinylStageCard
                    config={stageConfig}
                    currentTime={previewCurrentTime}
                    isPlaying={isPreviewPlaying}
                    compact
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-6 text-center text-xs text-deck-muted">
                    วางลิงก์ YouTube เพื่อดูตัวอย่างปก + แผ่นเสียงหมุน
                  </div>
                )}
              </div>

              {stageConfig && (
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={handleOpenStage}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-deck-accent px-4 text-sm font-semibold text-[#16120e] hover:opacity-90"
                  >
                    เปิดหน้าอัดจอ
                    <ArrowRight className="size-4" />
                  </button>
                </div>
              )}
            </div>
          </aside>
        </div>
      </main>

      {/* Mobile Sticky Bottom Action Bar */}
      {stageConfig && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-deck-border bg-deck-bg/92 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
          <div className="mx-auto max-w-lg">
            <button
              type="button"
              onClick={handleOpenStage}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-deck-accent px-4 text-sm font-semibold text-[#16120e] shadow-lg active:opacity-85"
            >
              เปิดหน้าอัดจอ
              <ArrowRight className="size-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
