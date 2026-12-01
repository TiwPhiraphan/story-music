import { mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { TrackInfo } from "./src/types";

const PORT = Number(process.env.PORT || 3001);
const CACHE_ROOT = resolve(".cache");
const AUDIO_CACHE_DIR = join(CACHE_ROOT, "audio");
const THUMB_CACHE_DIR = join(CACHE_ROOT, "thumbs");
const DIST_DIR = resolve("dist");

await mkdir(AUDIO_CACHE_DIR, { recursive: true });
await mkdir(THUMB_CACHE_DIR, { recursive: true });

const metadataCache = new Map<string, TrackInfo>();
const inFlightAudio = new Map<string, Promise<string>>();

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (VIDEO_ID_RE.test(trimmed)) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = parsed.hostname.replace(/^www\./, "").toLowerCase();

  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    return VIDEO_ID_RE.test(id) ? id : null;
  }

  if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com" ||
    host === "youtube-nocookie.com"
  ) {
    const vParam = parsed.searchParams.get("v");
    if (vParam && VIDEO_ID_RE.test(vParam)) {
      return vParam;
    }

    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 2 && ["shorts", "embed", "live", "v"].includes(parts[0])) {
      const id = parts[1];
      return VIDEO_ID_RE.test(id) ? id : null;
    }
  }

  return null;
}

function normalizeForMatch(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\u0E00-\u0E7F]/g, "");
}

function cleanTrackMetadata(rawTitle: string, uploader: string): { cleanTitle: string; artist: string } {
  const cleanChannel = uploader
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/\s*(Official|VEVO)$/i, "")
    .trim();

  const tagKeywords =
    "(official|mv|m\\/v|music\\s*video|audio|lyrics|lyric|visualizer|4k|hd|live|sub|thaisub|prod|teaser|ver\\.?|version|ost\\.?)";

  let stripped = rawTitle
    .replace(new RegExp(`\\[[^\\]]*${tagKeywords}[^\\]]*\\]`, "gi"), "")
    .replace(new RegExp(`\\([^)]*${tagKeywords}[^)]*\\)`, "gi"), "")
    .replace(new RegExp(`「[^」]*${tagKeywords}[^」]*」`, "gi"), "")
    .replace(new RegExp(`『[^』]*${tagKeywords}[^』]*』`, "gi"), "")
    .replace(/【[^】]*】/g, "")
    .replace(/\s*\|\s*official.*$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!stripped) {
    stripped = rawTitle.trim();
  }

  const dashParts = stripped.split(/\s+[-–—]\s+/);
  if (dashParts.length === 2 && dashParts[0].trim() && dashParts[1].trim()) {
    const left = dashParts[0].trim();
    const right = dashParts[1].trim();
    const normChannel = normalizeForMatch(cleanChannel);
    const normLeft = normalizeForMatch(left);
    const normRight = normalizeForMatch(right);

    const rightMatchesChannel =
      normChannel.length >= 3 && (normRight.includes(normChannel) || normChannel.includes(normRight));
    const leftMatchesChannel =
      normChannel.length >= 3 && (normLeft.includes(normChannel) || normChannel.includes(normLeft));

    const hasThai = /[\u0E00-\u0E7F]/.test(stripped);
    const hasCornerTag = /[「」『』]/.test(rawTitle);

    if (rightMatchesChannel && !leftMatchesChannel) {
      return { cleanTitle: left, artist: right };
    }
    if (leftMatchesChannel && !rightMatchesChannel) {
      return { artist: left, cleanTitle: right };
    }
    // Thai music videos on YouTube almost always use "Song Title - Artist"
    if (hasThai || hasCornerTag) {
      return { cleanTitle: left, artist: right };
    }

    return { artist: left, cleanTitle: right };
  }

  return {
    cleanTitle: stripped,
    artist: cleanChannel || "Unknown Artist",
  };
}

async function fetchYouTubeInfo(videoId: string): Promise<TrackInfo> {
  const cached = metadataCache.get(videoId);
  if (cached) return cached;

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const proc = Bun.spawn(
    [
      "yt-dlp",
      "--dump-single-json",
      "--no-warnings",
      "--no-playlist",
      "--skip-download",
      watchUrl,
    ],
    {
      stdout: "pipe",
      stderr: "pipe",
    }
  );

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0 || !stdout.trim()) {
    throw new Error(stderr.trim() || "Failed to fetch YouTube metadata via yt-dlp");
  }

  const json = JSON.parse(stdout) as {
    title?: string;
    uploader?: string;
    channel?: string;
    artist?: string;
    track?: string;
    duration?: number;
  };

  const rawTitle = json.title?.trim() || "Untitled Track";
  const channelName = json.artist?.trim() || json.channel?.trim() || json.uploader?.trim() || "";
  const cleaned = cleanTrackMetadata(rawTitle, channelName);

  const info: TrackInfo = {
    videoId,
    rawTitle,
    cleanTitle: json.track?.trim() || cleaned.cleanTitle,
    artist: json.artist?.trim() || cleaned.artist,
    duration: Math.max(1, Math.round(Number(json.duration || 180))),
    thumbnailUrl: `/api/thumbnail?videoId=${videoId}`,
    sourceUrl: watchUrl,
  };

  metadataCache.set(videoId, info);
  return info;
}

async function findCachedAudioFile(videoId: string): Promise<string | null> {
  const files = await readdir(AUDIO_CACHE_DIR);
  const match = files.find(
    (file) => file.startsWith(`${videoId}.`) && !file.endsWith(".part") && !file.endsWith(".ytdl")
  );
  return match ? join(AUDIO_CACHE_DIR, match) : null;
}

async function ensureCachedAudio(videoId: string): Promise<string> {
  const existing = await findCachedAudioFile(videoId);
  if (existing) return existing;

  const inflight = inFlightAudio.get(videoId);
  if (inflight) return inflight;

  const downloadPromise = (async () => {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const outputTemplate = join(AUDIO_CACHE_DIR, "%(id)s.%(ext)s");

    const proc = Bun.spawn(
      [
        "yt-dlp",
        "-f",
        "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
        "--no-playlist",
        "--no-warnings",
        "-o",
        outputTemplate,
        watchUrl,
      ],
      {
        stdout: "pipe",
        stderr: "pipe",
      }
    );

    const [, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    if (exitCode !== 0) {
      throw new Error(stderr.trim() || "Failed to download YouTube audio stream");
    }

    const filePath = await findCachedAudioFile(videoId);
    if (!filePath) {
      throw new Error("Audio downloaded but cached file could not be located");
    }
    return filePath;
  })();

  inFlightAudio.set(videoId, downloadPromise);
  try {
    return await downloadPromise;
  } finally {
    inFlightAudio.delete(videoId);
  }
}

function getAudioMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) return "audio/mp4";
  if (lower.endsWith(".webm")) return "audio/webm";
  if (lower.endsWith(".opus")) return "audio/opus";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  return "application/octet-stream";
}

function serveRangedFile(filePath: string, req: Request): Response {
  const file = Bun.file(filePath);
  const size = file.size;
  const contentType = getAudioMimeType(filePath);
  const rangeHeader = req.headers.get("range");

  if (!rangeHeader) {
    return new Response(file, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(size),
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    return new Response("Invalid Range", {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }

  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;

  if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) {
    return new Response("Range Not Satisfiable", {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }

  return new Response(file.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

async function getThumbnailBytes(videoId: string): Promise<Uint8Array> {
  const cachedPath = join(THUMB_CACHE_DIR, `${videoId}.jpg`);
  const cachedFile = Bun.file(cachedPath);
  if (await cachedFile.exists()) {
    return new Uint8Array(await cachedFile.arrayBuffer());
  }

  const variants = ["maxresdefault.jpg", "sddefault.jpg", "hqdefault.jpg"];
  for (const variant of variants) {
    const res = await fetch(`https://i.ytimg.com/vi/${videoId}/${variant}`);
    if (!res.ok) continue;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > 2500) {
      await Bun.write(cachedPath, buf);
      return buf;
    }
  }

  throw new Error("Could not fetch thumbnail for this YouTube video");
}

function jsonError(message: string, status = 400): Response {
  return Response.json({ error: message }, { status });
}

Bun.serve({
  port: PORT,
  idleTimeout: 120,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/api/health") {
      return Response.json({ ok: true });
    }

    if (url.pathname === "/api/info") {
      const rawUrl = url.searchParams.get("url") || "";
      const videoId = extractYouTubeVideoId(rawUrl);
      if (!videoId) {
        return jsonError("ลิงก์ YouTube ไม่ถูกต้อง กรุณาวางลิงก์ youtube.com หรือ youtu.be");
      }

      try {
        const info = await fetchYouTubeInfo(videoId);
        return Response.json(info);
      } catch (err) {
        return jsonError(err instanceof Error ? err.message : "ดึงข้อมูลเพลงไม่สำเร็จ", 500);
      }
    }

    if (url.pathname === "/api/thumbnail") {
      const videoId = url.searchParams.get("videoId") || "";
      if (!VIDEO_ID_RE.test(videoId)) {
        return jsonError("Invalid videoId");
      }

      try {
        const bytes = await getThumbnailBytes(videoId);
        return new Response(Buffer.from(bytes), {
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "public, max-age=86400",
          },
        });
      } catch (err) {
        return jsonError(err instanceof Error ? err.message : "Thumbnail not found", 404);
      }
    }

    if (url.pathname === "/api/audio") {
      const videoId = url.searchParams.get("videoId") || "";
      if (!VIDEO_ID_RE.test(videoId)) {
        return jsonError("Invalid videoId");
      }

      try {
        const filePath = await ensureCachedAudio(videoId);
        return serveRangedFile(filePath, req);
      } catch (err) {
        return jsonError(err instanceof Error ? err.message : "Audio stream error", 500);
      }
    }

    if (url.pathname === "/api/prepare") {
      const videoId = url.searchParams.get("videoId") || "";
      if (!VIDEO_ID_RE.test(videoId)) {
        return jsonError("Invalid videoId");
      }

      try {
        await ensureCachedAudio(videoId);
        return Response.json({ ready: true, videoId });
      } catch (err) {
        return jsonError(err instanceof Error ? err.message : "Failed to prepare audio", 500);
      }
    }

    // Serve built frontend in production
    const candidatePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const assetFile = Bun.file(join(DIST_DIR, candidatePath));
    if (await assetFile.exists()) {
      return new Response(assetFile);
    }

    const indexFile = Bun.file(join(DIST_DIR, "index.html"));
    if (await indexFile.exists()) {
      return new Response(indexFile, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        },
      });
    }

    return new Response("API server running on port " + PORT, { status: 200 });
  },
});

console.log(`Story Music backend running at http://127.0.0.1:${PORT}`);
