from __future__ import annotations

import fcntl
import os
import re
import shutil
import tempfile
import threading
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse, parse_qs

import yt_dlp
from flask import Flask, Response, jsonify, request, send_file, send_from_directory

BASE_DIR = Path(__file__).resolve().parent
DIST_DIR = BASE_DIR / "dist"
CACHE_ROOT = BASE_DIR / ".cache"
AUDIO_CACHE_DIR = CACHE_ROOT / "audio"
THUMB_CACHE_DIR = CACHE_ROOT / "thumbs"
LOCK_DIR = CACHE_ROOT / "locks"  # เก็บ lock ไว้นอกโฟลเดอร์ audio เพื่อไม่ให้ cleanup ไปแตะ

AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
THUMB_CACHE_DIR.mkdir(parents=True, exist_ok=True)
LOCK_DIR.mkdir(parents=True, exist_ok=True)

CACHE_MAX_AGE_SECONDS = int(os.environ.get("CACHE_MAX_AGE_SECONDS", "7200"))
CACHE_MAX_BYTES = int(os.environ.get("CACHE_MAX_BYTES", str(300 * 1024 * 1024)))
# ไฟล์ที่กำลังดาวน์โหลด จะไม่ถูก cleanup ลบจนกว่าจะค้างเกินเวลานี้
IN_PROGRESS_SUFFIXES = (".part", ".ytdl")
IN_PROGRESS_GRACE_SECONDS = int(os.environ.get("IN_PROGRESS_GRACE_SECONDS", "3600"))
VIDEO_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{11}$")

TAG_KEYWORDS = (
    r"(official|mv|m/v|music\s*video|audio|lyrics|lyric|visualizer|"
    r"4k|hd|live|sub|thaisub|prod|teaser|ver\.?|version|ost\.?)"
)
BRACKET_PATTERNS = [
    re.compile(rf"\[[^\]]*{TAG_KEYWORDS}[^\]]*\]", re.IGNORECASE),
    re.compile(rf"\([^)]*{TAG_KEYWORDS}[^)]*\)", re.IGNORECASE),
    re.compile(rf"「[^」]*{TAG_KEYWORDS}[^」]*」", re.IGNORECASE),
    re.compile(rf"『[^』]*{TAG_KEYWORDS}[^』]*』", re.IGNORECASE),
    re.compile(r"【[^】]*】"),
    re.compile(r"\s*\|\s*official.*$", re.IGNORECASE),
]

app = Flask(__name__, static_folder=None)

_metadata_cache: dict[str, dict] = {}
_metadata_lock = threading.Lock()


@contextmanager
def video_file_lock(video_id: str):
    """Lock ระดับไฟล์ ใช้ได้ข้าม process (LSAPI รันหลาย worker)
    และข้าม thread ใน process เดียวกันด้วย เพราะ flock ผูกกับ file descriptor"""
    lock_path = LOCK_DIR / f"{video_id}.lock"
    with open(lock_path, "w") as lock_file:
        fcntl.flock(lock_file, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock_file, fcntl.LOCK_UN)


def get_cookies_file() -> str | None:
    env_path = os.environ.get("YTDLP_COOKIES_PATH", "").strip()
    if env_path:
        candidate = Path(env_path)
        if candidate.is_file():
            return str(candidate)
    default_cookies = BASE_DIR / "cookies.txt"
    if default_cookies.is_file():
        return str(default_cookies)
    return None


def extract_youtube_video_id(raw_url: str) -> str | None:
    trimmed = raw_url.strip()
    if not trimmed:
        return None

    if VIDEO_ID_RE.match(trimmed):
        return trimmed

    candidate = trimmed if trimmed.startswith(("http://", "https://")) else f"https://{trimmed}"
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return None

    host = (parsed.hostname or "").removeprefix("www.").lower()

    if host == "youtu.be":
        parts = [p for p in parsed.path.split("/") if p]
        if parts and VIDEO_ID_RE.match(parts[0]):
            return parts[0]
        return None

    if host in {"youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com"}:
        v_vals = parse_qs(parsed.query).get("v", [])
        if v_vals and VIDEO_ID_RE.match(v_vals[0]):
            return v_vals[0]

        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) >= 2 and parts[0] in {"shorts", "embed", "live", "v"}:
            if VIDEO_ID_RE.match(parts[1]):
                return parts[1]

    return None


def normalize_for_match(value: str) -> str:
    return re.sub(r"[^a-z0-9\u0E00-\u0E7F]", "", value.lower())


def clean_track_metadata(raw_title: str, uploader: str) -> tuple[str, str]:
    clean_channel = re.sub(r"\s*-\s*Topic$", "", uploader, flags=re.IGNORECASE)
    clean_channel = re.sub(r"\s*(Official|VEVO)$", "", clean_channel, flags=re.IGNORECASE).strip()

    stripped = raw_title
    for pattern in BRACKET_PATTERNS:
        stripped = pattern.sub("", stripped)
    stripped = re.sub(r"\s{2,}", " ", stripped).strip()
    if not stripped:
        stripped = raw_title.strip()

    dash_parts = re.split(r"\s+[-–—]\s+", stripped)
    if len(dash_parts) == 2 and dash_parts[0].strip() and dash_parts[1].strip():
        left = dash_parts[0].strip()
        right = dash_parts[1].strip()
        norm_channel = normalize_for_match(clean_channel)
        norm_left = normalize_for_match(left)
        norm_right = normalize_for_match(right)

        right_matches = len(norm_channel) >= 3 and (
            norm_channel in norm_right or norm_right in norm_channel
        )
        left_matches = len(norm_channel) >= 3 and (
            norm_channel in norm_left or norm_left in norm_channel
        )

        has_thai = bool(re.search(r"[\u0E00-\u0E7F]", stripped))
        has_corner_tag = bool(re.search(r"[「」『』]", raw_title))

        if right_matches and not left_matches:
            return left, right
        if left_matches and not right_matches:
            return right, left
        if has_thai or has_corner_tag:
            return left, right
        return right, left

    return stripped, (clean_channel or "Unknown Artist")


def _is_fresh_in_progress(entry: Path, now: float) -> bool:
    """ไฟล์ .part/.ytdl ที่ยังใหม่อยู่ = มีงานดาวน์โหลดกำลังเขียนอยู่ ห้ามลบ"""
    if not entry.name.endswith(IN_PROGRESS_SUFFIXES):
        return False
    try:
        return now - entry.stat().st_mtime < IN_PROGRESS_GRACE_SECONDS
    except OSError:
        return True


def cleanup_cache() -> None:
    now = time.time()

    for directory in (AUDIO_CACHE_DIR, THUMB_CACHE_DIR):
        for entry in directory.iterdir():
            if not entry.is_file():
                continue
            if _is_fresh_in_progress(entry, now):
                continue
            try:
                if now - entry.stat().st_mtime > CACHE_MAX_AGE_SECONDS:
                    entry.unlink(missing_ok=True)
            except OSError:
                pass

    audio_files: list[tuple[float, int, Path]] = []
    total_bytes = 0
    for entry in AUDIO_CACHE_DIR.iterdir():
        if not entry.is_file():
            continue
        if _is_fresh_in_progress(entry, now):
            continue
        try:
            stat = entry.stat()
            audio_files.append((stat.st_mtime, stat.st_size, entry))
            total_bytes += stat.st_size
        except OSError:
            pass

    if total_bytes > CACHE_MAX_BYTES:
        audio_files.sort(key=lambda item: item[0])
        for _, size, path in audio_files:
            if total_bytes <= CACHE_MAX_BYTES:
                break
            try:
                path.unlink(missing_ok=True)
                total_bytes -= size
            except OSError:
                pass


class _SilentYdlLogger:
    """ส่งข้อความของ yt-dlp ไปที่ logging แทนการเขียนลง stderr โดยตรง
    (LiteSpeed LSAPI จะโยน OSError: LSAPI: File error ถ้าเขียน stderr ไม่ได้)"""

    def debug(self, msg: str) -> None:
        pass

    def info(self, msg: str) -> None:
        pass

    def warning(self, msg: str) -> None:
        pass

    def error(self, msg: str) -> None:
        app.logger.error("yt-dlp: %s", msg)


@contextmanager
def ydl_base_opts():
    """สร้าง options พื้นฐานของ yt-dlp
    คัดลอก cookies เป็นไฟล์ชั่วคราวต่อ 1 คำขอ เพราะ yt-dlp เขียนทับไฟล์ cookies
    ตอนรัน ถ้าหลาย process ใช้ไฟล์เดียวกันพร้อมกันอาจพังได้"""
    opts: dict = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "logger": _SilentYdlLogger(),
        "noplaylist": True,
    }

    tmp_cookies: str | None = None
    cookies_file = get_cookies_file()
    if cookies_file:
        try:
            fd, tmp_cookies = tempfile.mkstemp(prefix="cookies-", suffix=".txt", dir=str(CACHE_ROOT))
            os.close(fd)
            shutil.copyfile(cookies_file, tmp_cookies)
            opts["cookiefile"] = tmp_cookies
        except OSError:
            # คัดลอกไม่ได้ ใช้ไฟล์ต้นฉบับแทน
            if tmp_cookies:
                try:
                    os.unlink(tmp_cookies)
                except OSError:
                    pass
                tmp_cookies = None
            opts["cookiefile"] = cookies_file

    try:
        yield opts
    finally:
        if tmp_cookies:
            try:
                os.unlink(tmp_cookies)
            except OSError:
                pass


def format_ytdlp_error(exc: Exception) -> str:
    msg = str(exc)
    lower = msg.lower()
    if "sign in to confirm" in lower or "not a bot" in lower:
        return "YouTube ตรวจพบบอตจาก IP โฮสต์ กรุณาวางไฟล์ cookies.txt ไว้ในโฟลเดอร์แอปบน DirectAdmin"
    if "403" in lower and "forbidden" in lower:
        return "YouTube ปฏิเสธการดาวน์โหลด (403) ลองอัปเดต yt-dlp และ cookies.txt ใหม่"
    return msg or "ดึงข้อมูลจาก YouTube ไม่สำเร็จ"


def fetch_youtube_info(video_id: str) -> dict:
    with _metadata_lock:
        cached = _metadata_cache.get(video_id)
        if cached is not None:
            return cached

    watch_url = f"https://www.youtube.com/watch?v={video_id}"

    with ydl_base_opts() as opts:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info_dict = ydl.extract_info(watch_url, download=False)

    if not info_dict:
        raise RuntimeError("ไม่พบข้อมูลวิดีโอจาก YouTube")

    raw_title = (info_dict.get("title") or "Untitled Track").strip()
    channel_name = (
        info_dict.get("artist")
        or info_dict.get("channel")
        or info_dict.get("uploader")
        or ""
    ).strip()
    clean_title, artist = clean_track_metadata(raw_title, channel_name)

    track_info = {
        "videoId": video_id,
        "rawTitle": raw_title,
        "cleanTitle": (info_dict.get("track") or "").strip() or clean_title,
        "artist": (info_dict.get("artist") or "").strip() or artist,
        "duration": max(1, round(float(info_dict.get("duration") or 180))),
        "thumbnailUrl": f"/api/thumbnail?videoId={video_id}",
        "sourceUrl": watch_url,
    }

    with _metadata_lock:
        _metadata_cache[video_id] = track_info
    return track_info


def find_cached_audio(video_id: str) -> Path | None:
    for entry in AUDIO_CACHE_DIR.iterdir():
        if (
            entry.is_file()
            and entry.name.startswith(f"{video_id}.")
            and not entry.name.endswith(IN_PROGRESS_SUFFIXES)
        ):
            return entry
    return None


def ensure_cached_audio(video_id: str) -> Path:
    existing = find_cached_audio(video_id)
    if existing:
        try:
            os.utime(existing, None)
        except OSError:
            pass
        return existing

    # lock ข้าม process: ตัวที่มาทีหลังจะรอจนตัวแรกโหลดเสร็จ แล้วใช้ไฟล์ที่ได้เลย
    with video_file_lock(video_id):
        existing = find_cached_audio(video_id)
        if existing:
            return existing

        cleanup_cache()
        watch_url = f"https://www.youtube.com/watch?v={video_id}"

        with ydl_base_opts() as opts:
            opts.update(
                {
                    "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
                    "outtmpl": str(AUDIO_CACHE_DIR / "%(id)s.%(ext)s"),
                }
            )

            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    ydl.download([watch_url])
            except Exception:
                # ถ้าไฟล์ดาวน์โหลดครบแล้วแต่ error ตอนเขียน log ให้ใช้ไฟล์นั้นต่อได้เลย
                downloaded = find_cached_audio(video_id)
                if downloaded:
                    return downloaded
                raise

        downloaded = find_cached_audio(video_id)
        if not downloaded:
            raise RuntimeError("ดาวน์โหลดเสียงสำเร็จแต่ไม่พบไฟล์แคช")
        return downloaded


def get_audio_mime_type(file_path: Path) -> str:
    suffix = file_path.suffix.lower()
    if suffix in {".m4a", ".mp4"}:
        return "audio/mp4"
    if suffix == ".webm":
        return "audio/webm"
    if suffix == ".opus":
        return "audio/opus"
    if suffix == ".mp3":
        return "audio/mpeg"
    return "application/octet-stream"


def ensure_thumbnail(video_id: str) -> Path:
    cached_path = THUMB_CACHE_DIR / f"{video_id}.jpg"
    if cached_path.is_file():
        return cached_path

    for variant in ("maxresdefault.jpg", "sddefault.jpg", "hqdefault.jpg"):
        thumb_url = f"https://i.ytimg.com/vi/{video_id}/{variant}"
        req = urllib.request.Request(thumb_url, headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                if resp.status != 200:
                    continue
                data = resp.read()
                if len(data) > 2500:
                    # เขียนลงไฟล์ชั่วคราวก่อนแล้วค่อย rename กันไฟล์ครึ่งๆ กลางๆ
                    tmp_path = cached_path.with_suffix(f".jpg.{os.getpid()}.part")
                    tmp_path.write_bytes(data)
                    os.replace(tmp_path, cached_path)
                    return cached_path
        except (urllib.error.URLError, TimeoutError, OSError):
            continue

    raise FileNotFoundError("ไม่พบภาพปกของคลิป YouTube นี้")


@app.get("/api/health")
def api_health():
    return jsonify({"ok": True, "cookies": bool(get_cookies_file())})


@app.get("/api/info")
def api_info():
    raw_url = request.args.get("url", "")
    video_id = extract_youtube_video_id(raw_url)
    if not video_id:
        return jsonify({"error": "ลิงก์ YouTube ไม่ถูกต้อง กรุณาวางลิงก์ youtube.com หรือ youtu.be"}), 400

    try:
        return jsonify(fetch_youtube_info(video_id))
    except Exception as exc:
        return jsonify({"error": format_ytdlp_error(exc)}), 500


@app.get("/api/thumbnail")
def api_thumbnail():
    video_id = request.args.get("videoId", "")
    if not VIDEO_ID_RE.match(video_id):
        return jsonify({"error": "Invalid videoId"}), 400

    try:
        thumb_path = ensure_thumbnail(video_id)
        return send_file(thumb_path, mimetype="image/jpeg", max_age=86400)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 404


@app.get("/api/prepare")
def api_prepare():
    video_id = request.args.get("videoId", "")
    if not VIDEO_ID_RE.match(video_id):
        return jsonify({"error": "Invalid videoId"}), 400

    try:
        ensure_cached_audio(video_id)
        return jsonify({"ready": True, "videoId": video_id})
    except Exception as exc:
        return jsonify({"error": format_ytdlp_error(exc)}), 500


@app.get("/api/audio")
def api_audio():
    video_id = request.args.get("videoId", "")
    if not VIDEO_ID_RE.match(video_id):
        return jsonify({"error": "Invalid videoId"}), 400

    try:
        audio_path = ensure_cached_audio(video_id)
        mime = get_audio_mime_type(audio_path)
        response = send_file(audio_path, mimetype=mime, conditional=True, max_age=86400)
        response.headers["Accept-Ranges"] = "bytes"
        return response
    except Exception as exc:
        return jsonify({"error": format_ytdlp_error(exc)}), 500


@app.get("/")
@app.get("/<path:subpath>")
def serve_frontend(subpath: str = ""):
    if not DIST_DIR.is_dir():
        return Response("dist/ directory not found. Run `bun run build` before deploying.", status=404)

    dist_root = DIST_DIR.resolve()

    if subpath:
        candidate = (DIST_DIR / subpath).resolve()
        if candidate.is_relative_to(dist_root) and candidate.is_file():
            # ห้ามแคช index.html และไฟล์ Service Worker
            if subpath in {"index.html", "sw.js", "service-worker.js"}:
                resp = send_from_directory(DIST_DIR, subpath, max_age=0)
                resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
                resp.headers["Pragma"] = "no-cache"
                resp.headers["Expires"] = "0"
                return resp
            # ไฟล์ใน assets/ มี hash ต่อท้ายชื่อไฟล์อยู่แล้ว สามารถแคชได้ยาว
            max_age = 31536000 if subpath.startswith("assets/") else 3600
            return send_from_directory(DIST_DIR, subpath, max_age=max_age)

        # ถ้าเรียกไฟล์ที่มีนามสกุล (เช่น .js, .css, .png) แล้วไม่พบ ให้ตอบ 404 แทนการส่ง index.html
        if Path(subpath).suffix:
            return Response("File not found", status=404)

    index_file = DIST_DIR / "index.html"
    if index_file.is_file():
        resp = send_file(index_file, mimetype="text/html", max_age=0)
        resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        resp.headers["Pragma"] = "no-cache"
        resp.headers["Expires"] = "0"
        return resp
    return Response("index.html not found in dist/", status=404)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "3001"))
    app.run(host="0.0.0.0", port=port, debug=False)
