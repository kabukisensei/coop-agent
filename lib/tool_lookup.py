"""Find installed coop packages without searching the work folder."""

from __future__ import annotations

import os
from pathlib import Path


def pipx_bin_dirs() -> list[Path]:
    out: list[Path] = []
    configured = os.environ.get("PIPX_BIN_DIR", "")
    if configured and os.path.isabs(configured):
        out.append(Path(configured))
    out.append(Path.home() / ".local" / "bin")
    return out


def _cwd_holds_home(cwd: Path) -> bool:
    """A working folder that contains the home folder (the home itself, the users
    folder, a drive root) is not a work repo, so tools installed under the profile
    may sit in it (the same rule as warehouse_mcp._cwd_may_hold_tools)."""
    try:
        return Path.home().resolve(strict=True).is_relative_to(cwd)
    except (OSError, RuntimeError):
        return False


def in_work_folder(found: str) -> bool:
    """Refuse a PATH hit that resolves into the work folder, including file links."""
    try:
        cwd = Path.cwd().resolve(strict=True)
        return Path(found).resolve(strict=True).is_relative_to(cwd) and not _cwd_holds_home(cwd)
    except (OSError, RuntimeError):
        return True


def path_outside_work_folder() -> str:
    """PATH without relative entries (`.`, an empty entry) and without folders inside
    the working folder, which would find a copy the repo ships."""
    try:
        cwd = Path.cwd().resolve(strict=True)
    except (OSError, RuntimeError):
        return ""
    keep = []
    for entry in os.environ.get("PATH", "").split(os.pathsep):
        entry = entry.strip().strip('"')
        if not entry or not os.path.isabs(entry):
            continue
        try:
            if Path(entry).resolve().is_relative_to(cwd) and not _cwd_holds_home(cwd):
                continue
        except (OSError, RuntimeError):
            continue
        keep.append(entry)
    return os.pathsep.join(keep)


def scan_path_for_tool(tool: str, path: str, pathext: str) -> str:
    """Search Windows PATH in order without shutil.which prepending the cwd."""
    extensions = [e.strip().lower() for e in pathext.split(";") if e.strip()] or [".com", ".exe", ".bat", ".cmd"]
    for folder in path.split(os.pathsep):
        if not folder:
            continue
        directory = Path(folder)
        try:
            if not directory.is_dir():
                continue
        except OSError:
            continue
        for extension in extensions:
            candidate = directory / (tool + extension)
            try:
                # A link in an outside directory can still point into the repo.
                # Skip it here so it cannot hide a later extension or directory.
                if candidate.is_file() and not in_work_folder(str(candidate)):
                    return str(candidate)
            except OSError:
                continue
    return ""


def find_in_pipx(tool: str, folders: list[Path]) -> str:
    for folder in folders:
        for name in (tool, tool + ".exe"):
            candidate = folder / name
            if candidate.is_file():
                return str(candidate)
    return ""
