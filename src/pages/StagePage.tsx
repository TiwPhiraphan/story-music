import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Maximize2, Minimize2, Pause, Play, RotateCcw, Smartphone } from "lucide-react";
import { VinylStageCard } from "../components/VinylStageCard";
import { readStageConfigFromLocation } from "../utils/format";

export function StagePage({ onBackStudio }: { onBackStudio: () => void }) {
  const [config] = useState(() => readStageConfigFromLocation(window.location.search));

  const audioRef = useRef<HTMLAudioElement>(null);
  const stageShellRef = useRef<HTMLDivElement>(null);
  const hudTimerRef = useRef<number | null>(null);

  const [hasStarted, setHasStarted] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [currentTime, setCurrentTime] = useState(config?.startTime ?? 0);
  const [hudVisible, setHudVisible] = useState(true);
  const [phoneFrameOnDesktop, setPhoneFrameOnDesktop] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const scheduleHudHide = useCallback(() => {
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
    }
    hudTimerRef.current = window.setTimeout(() => {
      setHudVisible(false);
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Countdown tick effect
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      setCountdown(null);
      const audio = audioRef.current;
      if (audio && config) {
        audio.currentTime = config.startTime;
        void audio
          .play()
          .then(() => {
            setIsPlaying(true);
            setHudVisible(false);
          })
          .catch(() => {
            setAudioError("แตะหน้าจออีกครั้งเพื่อเริ่มเล่นเสียง");
            setHudVisible(true);
          });
      }
      return;
    }

    const timer = window.setTimeout(() => {
      setCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, config]);

  // Audio timeupdate bounded to [startTime, endTime]
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !config) return;

    const handleLoadedMetadata = () => {
      audio.currentTime = config.startTime;
      setCurrentTime(config.startTime);
    };

    const handleTimeUpdate = () => {
      const t = audio.currentTime;
      setCurrentTime(t);
      if (t >= config.endTime) {
        if (config.loop) {
          audio.currentTime = config.startTime;
          setCurrentTime(config.startTime);
        } else {
          audio.pause();
          audio.currentTime = config.startTime;
          setCurrentTime(config.startTime);
          setIsPlaying(false);
          setHudVisible(true);
        }
      }
    };

    const handleEnded = () => {
      setIsPlaying(false);
      setCurrentTime(config.startTime);
      setHudVisible(true);
    };

    audio.addEventListener("loadedmetadata", handleLoadedMetadata);
    audio.addEventListener("timeupdate", handleTimeUpdate);
    audio.addEventListener("ended", handleEnded);
    return () => {
      audio.removeEventListener("loadedmetadata", handleLoadedMetadata);
      audio.removeEventListener("timeupdate", handleTimeUpdate);
      audio.removeEventListener("ended", handleEnded);
    };
  }, [config]);

  const startPlaybackSequence = useCallback(async () => {
    if (!config || !audioRef.current) return;
    const audio = audioRef.current;
    setAudioError(null);
    setHasStarted(true);

    // Unlock audio inside user tap gesture for iOS Safari / Android Chrome
    try {
      audio.muted = true;
      await audio.play();
      audio.pause();
      audio.muted = false;
      audio.currentTime = config.startTime;
      setCurrentTime(config.startTime);
    } catch {
      audio.muted = false;
    }

    if (config.countdownSeconds > 0) {
      setHudVisible(false);
      setCountdown(config.countdownSeconds);
    } else {
      try {
        audio.currentTime = config.startTime;
        await audio.play();
        setIsPlaying(true);
        setHudVisible(false);
      } catch {
        setAudioError("ไม่สามารถเล่นเสียงได้ กรุณาแตะปุ่มเล่นอีกครั้ง");
        setHudVisible(true);
      }
    }
  }, [config]);

  const togglePlayPause = useCallback(async () => {
    if (!config || !audioRef.current) return;
    if (!hasStarted) {
      await startPlaybackSequence();
      return;
    }

    const audio = audioRef.current;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
      setHudVisible(true);
    } else {
      if (audio.currentTime < config.startTime || audio.currentTime >= config.endTime) {
        audio.currentTime = config.startTime;
        setCurrentTime(config.startTime);
      }
      try {
        await audio.play();
        setIsPlaying(true);
        scheduleHudHide();
      } catch {
        setAudioError("ไม่สามารถเล่นเสียงได้ กรุณาลองอีกครั้ง");
      }
    }
  }, [config, hasStarted, isPlaying, scheduleHudHide, startPlaybackSequence]);

  const restartStage = useCallback(async () => {
    if (!config || !audioRef.current) return;
    audioRef.current.pause();
    audioRef.current.currentTime = config.startTime;
    setCurrentTime(config.startTime);
    setIsPlaying(false);
    await startPlaybackSequence();
  }, [config, startPlaybackSequence]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (stageShellRef.current) {
        await stageShellRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejections on unsupported mobile browsers (e.g., iOS Safari)
    }
  }, []);

  // Keyboard shortcuts for desktop recording
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        void togglePlayPause();
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        void restartStage();
      } else if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        setHudVisible((v) => !v);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void toggleFullscreen();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [restartStage, toggleFullscreen, togglePlayPause]);

  if (!config) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-deck-bg px-6 text-center text-deck-ink">
        <p className="text-base font-semibold">ไม่พบข้อมูลเพลงสำหรับหน้าอัด</p>
        <p className="mt-1 text-xs text-deck-muted">กรุณาเลือกเพลงจากหน้า Studio ก่อนเปิดหน้านี้</p>
        <button
          type="button"
          onClick={onBackStudio}
          className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl bg-deck-accent px-5 text-sm font-semibold text-[#16120e]"
        >
          <ArrowLeft className="size-4" />
          กลับไปหน้า Studio
        </button>
      </div>
    );
  }

  return (
    <div
      ref={stageShellRef}
      className="relative flex h-dvh w-dvw items-center justify-center overflow-hidden bg-black"
      onClick={() => {
        if (!hasStarted || countdown !== null) return;
        setHudVisible((prev) => {
          const next = !prev;
          if (next && isPlaying) scheduleHudHide();
          return next;
        });
      }}
    >
      <audio
        ref={audioRef}
        src={`/api/audio?videoId=${encodeURIComponent(config.videoId)}`}
        preload="auto"
      />

      {/* Mobile full-bleed; Desktop 9:16 portrait frame (or full screen toggle) */}
      <div
        className={`relative h-full w-full overflow-hidden ${
          phoneFrameOnDesktop
            ? "sm:aspect-9/16 sm:h-[min(96dvh,900px)] sm:w-auto sm:rounded-3xl sm:ring-1 sm:ring-white/15 sm:shadow-2xl"
            : ""
        }`}
      >
        <VinylStageCard
          config={config}
          currentTime={currentTime}
          isPlaying={isPlaying}
          onSeekSegment={(ratio) => {
            if (!audioRef.current) return;
            const segLen = Math.max(1, config.endTime - config.startTime);
            const target = config.startTime + ratio * segLen;
            audioRef.current.currentTime = target;
            setCurrentTime(target);
          }}
        />

        {/* Initial Tap-to-Start Overlay (guarantees clean mobile audio unlock) */}
        {!hasStarted && countdown === null && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-[calc(2rem+env(safe-area-inset-bottom))] z-30 flex flex-col items-center gap-2.5 px-6"
          >
            <button
              type="button"
              onClick={() => void startPlaybackSequence()}
              className="inline-flex h-13 items-center gap-2.5 rounded-full bg-white px-7 text-sm font-bold text-[#101114] shadow-[0_12px_36px_rgba(0,0,0,0.45)] transition-transform active:scale-95"
            >
              <Play className="size-4 fill-current" />
              {config.countdownSeconds > 0
                ? `เริ่มเล่น (นับถอยหลัง ${config.countdownSeconds} วิ)`
                : "แตะเพื่อเริ่มเล่น"}
            </button>
            <p className="text-center text-[11px] text-white/75 drop-shadow">
              ระหว่างเล่น แตะหน้าจอเพื่อซ่อน/แสดงปุ่มควบคุม
            </p>
          </div>
        )}

        {/* Countdown Overlay */}
        {countdown !== null && countdown > 0 && (
          <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center bg-black/45 backdrop-blur-xs">
            <span className="font-mono text-7xl font-bold text-white tabular-nums drop-shadow-lg">
              {countdown}
            </span>
            <span className="mt-2 text-xs font-medium text-white/80">เตรียมอัดหน้าจอได้เลย...</span>
          </div>
        )}

        {/* Error notice */}
        {audioError && (
          <div className="absolute inset-x-6 top-16 z-40 rounded-xl bg-red-500/90 px-4 py-2.5 text-center text-xs font-medium text-white shadow-lg">
            {audioError}
          </div>
        )}

        {/* Auto-hiding Floating HUD */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-30 flex items-center justify-between px-4 transition-opacity duration-200 ${
            hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <button
            type="button"
            onClick={onBackStudio}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-black/55 px-3.5 text-xs font-medium text-white ring-1 ring-white/15 backdrop-blur-md hover:bg-black/75"
          >
            <ArrowLeft className="size-3.5" />
            ตั้งค่า
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPhoneFrameOnDesktop((v) => !v)}
              title="สลับกรอบ 9:16 บนคอมพิวเตอร์"
              className="hidden h-10 items-center gap-1.5 rounded-full bg-black/55 px-3 text-xs font-medium text-white ring-1 ring-white/15 backdrop-blur-md hover:bg-black/75 sm:inline-flex"
            >
              <Smartphone className="size-3.5" />
              {phoneFrameOnDesktop ? "9:16" : "เต็มจอ"}
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label="เต็มหน้าจอ"
              className="flex size-10 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/15 backdrop-blur-md hover:bg-black/75"
            >
              {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </button>
          </div>
        </div>

        {/* Bottom HUD Controls (only shown when paused or tapped during playback) */}
        {hasStarted && countdown === null && (
          <div
            onClick={(e) => e.stopPropagation()}
            className={`absolute inset-x-0 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-30 flex items-center justify-center gap-3 px-4 transition-opacity duration-200 ${
              hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <button
              type="button"
              onClick={() => void restartStage()}
              aria-label="เล่นใหม่ตั้งแต่ต้นท่อน"
              className="flex size-12 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/20 backdrop-blur-md hover:bg-black/75"
            >
              <RotateCcw className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => void togglePlayPause()}
              aria-label={isPlaying ? "หยุดเล่น" : "เล่นต่อ"}
              className="flex size-14 items-center justify-center rounded-full bg-white text-[#101114] shadow-xl hover:opacity-90"
            >
              {isPlaying ? <Pause className="size-6 fill-current" /> : <Play className="size-6 fill-current" />}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
