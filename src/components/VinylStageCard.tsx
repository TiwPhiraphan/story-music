import { useEffect, useRef, useState } from "react";
import type { StageConfig } from "../types";
import { formatTime } from "../utils/format";

interface VinylStageCardProps {
  config: StageConfig;
  currentTime: number;
  isPlaying: boolean;
  compact?: boolean;
  onSeekSegment?: (ratio: number) => void;
}

const VINYL_CLASS_MAP = {
  "classic-black": "vinyl-grooves-black",
  "clear-smoke": "vinyl-grooves-smoke",
  "amber-gold": "vinyl-grooves-amber",
} as const;

export function VinylStageCard({
  config,
  currentTime,
  isPlaying,
  compact = false,
  onSeekSegment,
}: VinylStageCardProps) {
  const titleContainerRef = useRef<HTMLDivElement>(null);
  const titleTextRef = useRef<HTMLHeadingElement>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  const segmentDuration = Math.max(1, config.endTime - config.startTime);
  const elapsedInSegment = Math.max(0, Math.min(segmentDuration, currentTime - config.startTime));
  const progressPct = Math.max(0, Math.min(100, (elapsedInSegment / segmentDuration) * 100));

  useEffect(() => {
    const measure = () => {
      const container = titleContainerRef.current;
      const text = titleTextRef.current;
      if (!container || !text) return;
      const diff = text.scrollWidth - container.clientWidth;
      setOverflowPx(diff > 6 ? diff : 0);
    };

    measure();
    const observer = new ResizeObserver(measure);
    if (titleContainerRef.current) observer.observe(titleContainerRef.current);
    return () => observer.disconnect();
  }, [config.title, compact]);

  const isGreenScreen = config.theme === "green-screen";

  return (
    <div
      className={`relative flex h-full w-full flex-col items-center justify-center overflow-hidden select-none ${isGreenScreen ? "bg-[#00ff00]" : "bg-[#090a0d]"
        }`}
    >
      {/* Background layer */}
      {config.theme === "blur-cover" && (
        <>
          <img
            src={config.thumbnailUrl}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-55 blur-3xl saturate-150"
          />
          <div className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/45 via-black/30 to-black/75" />
        </>
      )}

      {config.theme === "dynamic-tint" && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(circle at 50% 34%, ${config.accentColor}66 0%, #101218 68%, #090a0d 100%)`,
          }}
        />
      )}

      {config.theme === "vinyl-dark" && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 50% 34%, rgba(229, 149, 90, 0.14) 0%, #12141a 56%, #090a0d 100%)",
          }}
        />
      )}

      {/* Main Story Composition */}
      <div
        className={`relative z-10 flex w-full flex-col items-center ${compact ? "px-5" : "max-w-95 px-7"
          }`}
      >
        {/* Cover + Vinyl Assembly (shifted slightly left so Cover+Vinyl silhouette stays centered) */}
        <div
          className={`relative flex items-center justify-center ${compact ? "mb-5 w-[56%] translate-x-[-15%]" : "mb-8 w-[62%] max-w-60 translate-x-[-16%]"
            }`}
        >
          {/* Spinning Vinyl Record tucked behind cover */}
          <div
            className={`absolute top-1/2 left-full z-10 aspect-square w-[92%] translate-x-[-54%] -translate-y-1/2 rounded-full shadow-[0_14px_38px_rgba(0,0,0,0.65)] ring-1 ring-white/15`}
          >
            <div
              className={`relative flex h-full w-full items-center justify-center rounded-full ${VINYL_CLASS_MAP[config.vinylStyle]}`}
              style={{
                animationName: "vinyl-spin",
                animationDuration: `${config.spinDurationSec}s`,
                animationTimingFunction: "linear",
                animationIterationCount: "infinite",
                animationPlayState: isPlaying ? "running" : "paused",
              }}
            >
              {/* Specular reflection overlay */}
              <div className="vinyl-specular pointer-events-none absolute inset-0 rounded-full" />

              {/* Center label */}
              <div className="relative flex size-[36%] items-center justify-center overflow-hidden rounded-full bg-deck-elevated shadow-inner ring-2 ring-black/60">
                {config.showCenterLabel ? (
                  <img
                    src={config.thumbnailUrl}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div
                    className="h-full w-full"
                    style={{ backgroundColor: config.accentColor }}
                  />
                )}
                {/* Spindle hole */}
                <div className="absolute size-[24%] rounded-full bg-[#0c0d10] ring-1 ring-white/30" />
              </div>
            </div>
          </div>

          {/* Front Album Cover Thumbnail */}
          <div
            className={`relative z-20 aspect-square w-full overflow-hidden bg-deck-elevated shadow-[0_20px_50px_rgba(0,0,0,0.68)] ring-1 ring-white/20 ${compact ? "rounded-xl" : "rounded-2xl"
              }`}
          >
            <img
              src={config.thumbnailUrl}
              alt={config.title}
              className="h-full w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 bg-linear-to-tr from-black/15 via-transparent to-white/10" />
          </div>
        </div>

        {/* Song Info & Progress Bar */}
        <div className="w-full">
          <div ref={titleContainerRef} className="w-full overflow-hidden">
            <h2
              ref={titleTextRef}
              className={`whitespace-nowrap font-bold tracking-tight text-white ${compact ? "text-sm leading-snug" : "text-xl leading-snug sm:text-2xl"
                } ${isGreenScreen ? "drop-shadow-[0_2px_8px_rgba(0,0,0,0.7)]" : ""}`}
              style={
                overflowPx > 0
                  ? ({
                    "--marquee-shift": `-${overflowPx + 12}px`,
                    animation: `marquee-scroll ${Math.max(7, Math.round(overflowPx / 16) + 5)}s ease-in-out infinite alternate`,
                  } as React.CSSProperties)
                  : undefined
              }
            >
              {config.title || "Untitled Track"}
            </h2>
          </div>

          <p
            className={`mt-0.5 truncate font-medium ${compact ? "text-[11px]" : "text-sm sm:text-base"
              } ${isGreenScreen
                ? "text-white/95 drop-shadow-[0_1px_6px_rgba(0,0,0,0.7)]"
                : "text-white/70"
              }`}
          >
            {config.artist || "YouTube Audio"}
          </p>

          {/* Progress Bar */}
          <div className={compact ? "mt-3" : "mt-5"}>
            <div
              role={onSeekSegment ? "slider" : undefined}
              aria-label={onSeekSegment ? "ตำแหน่งเวลาในท่อนเพลง" : undefined}
              aria-valuemin={0}
              aria-valuemax={segmentDuration}
              aria-valuenow={Math.round(elapsedInSegment)}
              tabIndex={onSeekSegment ? 0 : undefined}
              onClick={(e) => {
                if (!onSeekSegment) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                onSeekSegment(ratio);
              }}
              className={`group relative w-full rounded-full ${compact ? "h-1" : "h-1.5"
                } ${isGreenScreen
                  ? "bg-black/35 shadow-[0_1px_4px_rgba(0,0,0,0.4)]"
                  : "bg-white/22"
                } ${onSeekSegment ? "cursor-pointer" : ""}`}
            >
              <div
                className="relative h-full rounded-full bg-white transition-[width] duration-150 ease-linear"
                style={{ width: `${progressPct}%` }}
              >
                <span
                  className={`absolute top-1/2 right-0 -translate-y-1/2 translate-x-1/2 rounded-full bg-white shadow-md ${compact ? "size-2" : "size-3"
                    }`}
                />
              </div>
            </div>

            {config.showTimestamps && (
              <div
                className={`mt-1.5 flex items-center justify-between font-mono tabular-nums ${compact ? "text-[9px]" : "text-xs"
                  } ${isGreenScreen
                    ? "text-white/95 drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)]"
                    : "text-white/65"
                  }`}
              >
                <span>{formatTime(elapsedInSegment)}</span>
                <span>{formatTime(segmentDuration)}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
