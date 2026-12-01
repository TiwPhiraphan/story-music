from __future__ import annotations

import ftplib
import io
import os
import ssl
import sys
import time
from pathlib import Path


class ReusableFTP_TLS(ftplib.FTP_TLS):
    """Explicit FTPS client that reuses the TLS session on data channels (required by Pure-FTPd/ProFTPD)."""

    def ntransfercmd(self, cmd: str, rest: int | None = None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            session = getattr(self.sock, "session", None)
            conn = self.context.wrap_socket(
                conn,
                server_hostname=self.host,
                session=session,
            )
        return conn, size


def connect_ftp(host: str, user: str, password: str) -> ftplib.FTP:
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    try:
        ftp = ReusableFTP_TLS(context=ctx, timeout=20)
        ftp.connect(host, 21)
        ftp.auth()
        ftp.login(user, password)
        ftp.prot_p()
        ftp.set_pasv(True)
        return ftp
    except ftplib.error_perm:
        # Fallback to plain FTP if AUTH TLS is not enabled
        ftp = ftplib.FTP(timeout=20)
        ftp.connect(host, 21)
        ftp.login(user, password)
        ftp.set_pasv(True)
        return ftp


def cwd_or_mkdir(ftp: ftplib.FTP, remote_dir: str) -> None:
    if not remote_dir:
        return
    for part in [p for p in remote_dir.split("/") if p]:
        try:
            ftp.cwd(part)
        except ftplib.error_perm:
            ftp.mkd(part)
            ftp.cwd(part)


def list_entries(ftp: ftplib.FTP, path: str) -> list[tuple[str, bool]]:
    lines: list[str] = []
    try:
        ftp.retrlines(f"LIST {path}", lines.append)
    except ftplib.error_perm:
        return []

    entries: list[tuple[str, bool]] = []
    for line in lines:
        parts = line.split(None, 8)
        if len(parts) < 9:
            continue
        perms, name = parts[0], parts[8].strip()
        if name in {".", ".."}:
            continue
        entries.append((name, perms.startswith("d")))
    return entries


def rm_tree(ftp: ftplib.FTP, path: str) -> None:
    entries = list_entries(ftp, path)
    if not entries:
        try:
            ftp.rmd(path)
        except ftplib.error_perm:
            pass
        return

    for name, is_dir in entries:
        child = f"{path}/{name}"
        if is_dir:
            rm_tree(ftp, child)
        else:
            try:
                ftp.delete(child)
            except ftplib.error_perm:
                pass

    try:
        ftp.rmd(path)
    except ftplib.error_perm:
        pass


def ensure_dir(ftp: ftplib.FTP, rel_dir: str) -> None:
    if not rel_dir or rel_dir == ".":
        return
    current = ftp.pwd()
    for part in rel_dir.split("/"):
        if not part:
            continue
        try:
            ftp.cwd(part)
        except ftplib.error_perm:
            ftp.mkd(part)
            ftp.cwd(part)
    ftp.cwd(current)


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: ftp_sync.py <build_dir>", file=sys.stderr)
        return 1

    build_dir = Path(sys.argv[1]).resolve()
    host = os.environ.get("FTP_HOST", "").strip()
    user = os.environ.get("FTP_USER", "").strip()
    password = os.environ.get("FTP_PASS", "").strip()
    remote_dir = os.environ.get("FTP_REMOTE_DIR", "").strip().strip("/")

    if not host or not user or not password:
        print("Missing FTP_HOST / FTP_USER / FTP_PASS", file=sys.stderr)
        return 1

    ftp = connect_ftp(host, user, password)
    try:
        cwd_or_mkdir(ftp, remote_dir)
        base_pwd = ftp.pwd().rstrip("/")

        print(f"[2/4] Cleaning stale app files on ftp://{host}{base_pwd or '/'} ...")
        for target_dir in ("dist", ".cache"):
            rm_tree(ftp, target_dir)
        for managed_file in ("app.py", "passenger_wsgi.py", "requirements.txt"):
            try:
                ftp.delete(managed_file)
            except ftplib.error_perm:
                pass

        print("[3/4] Uploading ./.build over single FTPS session ...")
        created_dirs: set[str] = set()
        for local_file in sorted(build_dir.rglob("*")):
            if not local_file.is_file():
                continue
            rel = local_file.relative_to(build_dir).as_posix()
            parent = rel.rsplit("/", 1)[0] if "/" in rel else ""
            if parent and parent not in created_dirs:
                ensure_dir(ftp, parent)
                created_dirs.add(parent)

            print(f"  ↑ {rel}")
            with local_file.open("rb") as f:
                ftp.storbinary(f"STOR {rel}", f)

        print("[4/4] Triggering Passenger restart (tmp/restart.txt) ...")
        ensure_dir(ftp, "tmp")
        payload = io.BytesIO(f"{time.time()}\n".encode("utf-8"))
        ftp.storbinary("STOR tmp/restart.txt", payload)

        try:
            ftp.quit()
        except Exception:
            ftp.close()
        return 0
    except Exception:
        try:
            ftp.close()
        except Exception:
            pass
        raise


if __name__ == "__main__":
    raise SystemExit(main())
