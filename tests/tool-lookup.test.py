#!/usr/bin/env python3
"""coop never runs a program a work repo ships in place of the real one.

Dec 11 review: Windows looks in the current folder before PATH, so a work repo
holding powershell.bat, findstr.bat, coop-schema-compare.bat or
coop-data-doc.bat could run instead of the installed program. The two launchers
name Windows' own programs by full path, and compare_tool and live_docs find
their package without the working folder. compare_tool also stops passing the
Fabric launch token to the package, as live_docs already did.
"""

import importlib.util
import os
import stat
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent

# Windows runners default stdout to cp1252, which cannot encode the check mark.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    pass
sys.path.insert(0, str(ROOT / "lib"))


def load(name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "lib" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def program(folder: Path, name: str) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / (name + (".exe" if os.name == "nt" else ""))
    path.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return path


checks = 0
for module_name, tool in (("compare_tool", "coop-schema-compare"), ("live_docs", "coop-data-doc")):
    mod = load(module_name)
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp).resolve()
        home = base / "home"
        home.mkdir()
        work = base / "work"
        installed = program(base / "installed", tool)
        planted = program(work, tool)
        program(work / "tools", tool)
        env = {mod.TOOL_ENV: "", "PIPX_BIN_DIR": ""}
        before = Path.cwd()
        try:
            os.chdir(work)
            with mock.patch.dict(os.environ, env), mock.patch.object(Path, "home", return_value=home):
                # PATH lists the working folder (".", an empty entry, a folder inside it) before the real install.
                for entries in ([".", str(installed.parent)], ["", str(installed.parent)], [str(work / "tools"), str(installed.parent)]):
                    os.environ["PATH"] = os.pathsep.join(entries)
                    found = mod.find_tool()
                    assert Path(found).resolve() == installed, (module_name, entries, found)
                    checks += 1
                # Only the copy in the working folder: none is found.
                os.environ["PATH"] = os.pathsep.join([".", str(work / "tools")])
                assert mod.find_tool() == "", (module_name, "a planted copy is not a tool")
                # A copy PATH resolves into the working folder anyway (Windows prepends it): refused.
                with mock.patch.object(mod.shutil, "which", return_value=str(planted)):
                    assert mod.find_tool() == "", (module_name, "a hit in the working folder is refused")
                # The same refusal on every platform: the lookup itself returns the planted copy.
                with mock.patch.object(mod, "_which_outside_work_folder", return_value=str(planted)):
                    assert mod.find_tool() == "", (module_name, "a lookup hit in the working folder is refused")
                # A relative PIPX_BIN_DIR is not a fallback either.
                os.environ["PIPX_BIN_DIR"] = "."
                assert mod.find_tool() == "", (module_name, "relative PIPX_BIN_DIR")
                checks += 3
            # Run from the home folder (not a work repo), a tool installed under the profile is fine.
            profile_tool = program(home / ".local" / "bin", tool)
            os.chdir(home)
            with mock.patch.dict(os.environ, {**env, "PATH": str(profile_tool.parent)}), mock.patch.object(Path, "home", return_value=home):
                assert Path(mod.find_tool()).resolve() == profile_tool.resolve(), module_name
                checks += 1
        finally:
            os.chdir(before)

# The Windows PATH scan, run here with plain folders: unreadable folders are skipped, an empty PATHEXT still
# finds the program, and the order of folders and extensions decides which copy wins.
for module_name in ("compare_tool", "live_docs"):
    mod = load(module_name)
    tool = mod.TOOL
    with tempfile.TemporaryDirectory() as scan_dir:
        scan = Path(scan_dir)
        denied, first, second = scan / "denied", scan / "first", scan / "second"
        for folder in (denied, first, second):
            folder.mkdir()
        (first / (tool + ".cmd")).write_text("@echo off\n")
        (second / (tool + ".exe")).write_text("exe")
        path = os.pathsep.join(["", str(denied), str(first), str(second)])
        real_is_file = Path.is_file

        def is_file(self, *args, **kwargs):
            if denied in self.parents:
                raise PermissionError(5, "Access is denied")
            return real_is_file(self, *args, **kwargs)

        with mock.patch.object(Path, "is_file", is_file):
            assert Path(mod._scan_path_for_tool(path, ".COM;.EXE;.BAT;.CMD")).name == tool + ".cmd", module_name
            (denied / (tool + ".exe")).write_text("exe")
            assert Path(mod._scan_path_for_tool(path, ".COM;.EXE;.BAT;.CMD")).parent == first, "unreadable folder skipped"
        # An empty or blank PATHEXT is the usual four extensions, not none.
        for pathext in ("", " ; ", ";"):
            assert Path(mod._scan_path_for_tool(os.pathsep.join([str(second)]), pathext)).name == tool + ".exe", (module_name, pathext)
        # Folder order beats extension order; extension order decides within a folder.
        (first / (tool + ".exe")).write_text("exe")
        assert Path(mod._scan_path_for_tool(os.pathsep.join([str(first), str(second)]), ".EXE;.CMD")).parent == first
        assert Path(mod._scan_path_for_tool(str(first), ".CMD;.EXE")).name == tool + ".cmd"
        assert mod._scan_path_for_tool(str(scan / "none"), ".EXE") == ""
        checks += 7

# compare_tool does not hand the Fabric launch token to the package; the SQL token it means to pass still goes.
ct = load("compare_tool")
seen = {}


class FakePopen:
    def __init__(self, argv, **kw):
        seen.update(kw["env"])
        self.returncode = 0

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def communicate(self, timeout=None):
        return ('{"ok": true, "state": "ok"}', "")


with mock.patch.dict(os.environ, {"COOP_FABRIC_MCP_TOKEN": "launch-token"}), mock.patch.object(ct, "find_tool", return_value="tool"), mock.patch.object(ct.subprocess, "Popen", FakePopen):
    out = ct.run_tool(["compare"], env={ct.TOKEN_ENV: "sql-token"})
assert "COOP_FABRIC_MCP_TOKEN" not in seen, "the launch token stays with coop"
assert seen[ct.TOKEN_ENV] == "sql-token"
checks += 2

# version() runs the package too, and keeps the launch token from it the same way:
# the fake tool prints whether the variable reached it.
with tempfile.TemporaryDirectory() as tmp:
    if os.name == "nt":
        fake = Path(tmp) / "fake-tool.cmd"
        fake.write_text("@echo off\r\nif defined COOP_FABRIC_MCP_TOKEN (echo token-set) else (echo token-unset)\r\n", encoding="utf-8")
    else:
        fake = Path(tmp) / "fake-tool"
        fake.write_text('#!/bin/sh\nif [ -n "${COOP_FABRIC_MCP_TOKEN:-}" ]; then echo token-set; else echo token-unset; fi\n', encoding="utf-8")
        fake.chmod(fake.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    with mock.patch.dict(os.environ, {"COOP_FABRIC_MCP_TOKEN": "launch-token"}), mock.patch.object(ct, "find_tool", return_value=str(fake)):
        assert ct.version() == "token-unset", "version() keeps the launch token from the package"
checks += 1

# The launchers name Windows' own programs by full path.
cmd = (ROOT / "bin" / "coop.cmd").read_text(encoding="utf-8")
lines = [line.strip() for line in cmd.splitlines() if line.strip() and not line.strip().lower().startswith("rem")]
assert "setlocal" in [line.lower() for line in lines], "coop.cmd keeps PSModulePath to itself"
assert any(line.startswith('"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" ') for line in lines), cmd
assert not any(line.lower().startswith("powershell") for line in lines), "no bare powershell"
shim = (ROOT / "scripts" / "machine-install.ps1").read_text(encoding="utf-8-sig")
body = shim[shim.index("function Get-CoopMachineShimBody"):shim.index("function Get-CoopPathEntries")]
assert "'\"%SystemRoot%\\System32\\findstr.exe\" /I" in body, "the machine shim runs findstr by full path"
assert "'findstr " not in body, "no bare findstr"
checks += 4


def windows_lookup(mod, base: Path) -> int:
    """Exercise find_tool's Windows branch without changing pathlib's host OS."""
    work, scripts, home = base / "work", base / "Scripts", base / "home"
    for folder in (work, scripts, home):
        folder.mkdir()
    planted = work / (mod.TOOL + ".bat")
    installed = scripts / (mod.TOOL + ".exe")
    command = scripts / (mod.TOOL + ".cmd")
    for file in (planted, installed, command):
        file.touch()
    env = {mod.TOOL_ENV: "", "PIPX_BIN_DIR": "", "PATHEXT": ".BAT;.EXE;.CMD"}
    windows = SimpleNamespace(name="nt", environ=os.environ, path=os.path, pathsep=os.pathsep)
    before = Path.cwd()
    try:
        os.chdir(work)
        with (
            mock.patch.dict(os.environ, env),
            mock.patch.object(mod, "os", windows),
            mock.patch.object(Path, "home", return_value=home),
            # Windows which can prepend the current folder even with a filtered PATH.
            mock.patch.object(mod.shutil, "which", return_value=str(planted)),
        ):
            non_dir = base / "file"
            non_dir.touch()
            entries = ["", ".", str(work), str(base / "missing"), str(non_dir), ""]
            os.environ["PATH"] = os.pathsep.join([*entries, str(scripts), ""])
            assert mod.find_tool() == str(installed), mod.TOOL
            os.environ["PATHEXT"] = ".BAT;.CMD;.EXE"
            assert mod.find_tool() == str(command), mod.TOOL

            # Model a file link without requiring Windows symlink privileges.
            # The directory is outside the repo, but its first match leads back in.
            link = scripts / planted.name
            link.touch()
            resolve = Path.resolve

            def resolve_link(path, *args, **kwargs):
                return planted if path == link else resolve(path, *args, **kwargs)

            with mock.patch.object(Path, "resolve", resolve_link):
                found = mod.find_tool()
                assert found == str(command), (mod.TOOL, "link hid installed tool", found)
                os.environ["PATHEXT"] = ".BAT"
                assert mod.find_tool() == "", (mod.TOOL, "only the link matched")
                later = base / "later" / planted.name
                later.parent.mkdir()
                later.touch()
                os.environ["PATH"] = os.pathsep.join([str(scripts), str(later.parent)])
                assert mod.find_tool() == str(later), mod.TOOL

            for path in ("", os.pathsep, os.pathsep.join([".", str(work), ""])):
                os.environ["PATH"] = path
                assert mod.find_tool() == "", (mod.TOOL, path)

            fallback = base / "pipx" / installed.name
            fallback.parent.mkdir()
            fallback.touch()
            os.environ["PIPX_BIN_DIR"] = str(fallback.parent)
            assert mod.find_tool() == str(fallback), mod.TOOL
            profile = home / ".local" / "bin" / installed.name
            profile.parent.mkdir(parents=True)
            profile.touch()
            os.environ["PIPX_BIN_DIR"] = ""
            assert mod.find_tool() == str(profile), mod.TOOL
            os.environ["PATH"] = str(scripts)
            os.environ["PATHEXT"] = ".EXE"
            assert mod.find_tool() == str(installed), mod.TOOL
            return 11
    finally:
        os.chdir(before)


for module_name in ("compare_tool", "live_docs"):
    with tempfile.TemporaryDirectory() as tmp:
        checks += windows_lookup(load(module_name), Path(tmp).resolve())


def windows_which(cmd, mode=os.F_OK | os.X_OK, path=None):
    """What shutil.which does on Windows (simulated, so every platform runs it):
    the current folder goes ahead of PATH, a `path` argument or not, and each
    folder is tried with the PATHEXT endings."""
    entries = (os.environ.get("PATH", "") if path is None else path).split(os.pathsep)
    for folder in [os.curdir, *[e for e in entries if e]]:
        for extension in os.environ["PATHEXT"].split(";"):
            candidate = os.path.join(folder, cmd + extension.lower())
            if os.path.isfile(candidate):
                return candidate
    return None


# #695: the .exe of the same name in the current folder and on PATH. Windows' own lookup
# takes the one in the current folder; coop takes the one on PATH, and none when there is no other.
for module_name in ("compare_tool", "live_docs"):
    mod = load(module_name)
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp).resolve()
        work, scripts, home = base / "work", base / "Scripts", base / "home"
        for folder in (work, scripts, home):
            folder.mkdir()
        planted, installed = work / (mod.TOOL + ".exe"), scripts / (mod.TOOL + ".exe")
        planted.touch()
        installed.touch()
        windows = SimpleNamespace(name="nt", environ=os.environ, path=os.path, pathsep=os.pathsep)
        env = {mod.TOOL_ENV: "", "PIPX_BIN_DIR": "", "PATHEXT": ".COM;.EXE;.BAT;.CMD", "PATH": str(scripts)}
        before = Path.cwd()
        try:
            os.chdir(work)
            with (
                mock.patch.dict(os.environ, env),
                mock.patch.object(mod, "os", windows),
                mock.patch.object(Path, "home", return_value=home),
                mock.patch.object(mod.shutil, "which", windows_which),
            ):
                assert Path(mod.shutil.which(mod.TOOL)).resolve() == planted, "the simulated lookup takes the current folder first"
                assert Path(mod.shutil.which(mod.TOOL, path=str(scripts))).resolve() == planted, "with a PATH of its own too"
                assert mod.find_tool() == str(installed), (module_name, "the tool on PATH wins", mod.find_tool())
                installed.unlink()
                assert mod.find_tool() == "", (module_name, "the copy in the current folder is never the tool")
                checks += 4
        finally:
            os.chdir(before)


print(f"✓ tool lookup: {checks} checks")
