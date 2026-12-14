#!/usr/bin/env python3
"""
coop onboard / coop profile edit
First-run and profile-management wizard for COOP.
Writes only to ~/.coop/user.json and ~/.coop/config; never touches project files.
"""

import argparse
import contextlib
import json
import os
import random
import re
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path

LIB_DIR = Path(__file__).resolve().parent.parent / "lib"
if str(LIB_DIR) not in sys.path:
    sys.path.insert(0, str(LIB_DIR))

from azure_auth import (  # noqa: E402
    azure_cli_available,
    discover_azure_tenants,
    login_azure,
    tenant_label,
)
import _yaml  # noqa: E402
import coop_paths  # noqa: E402

# One profile root (master plan S3): COOP_DIR is the parent of .coop, and the
# managed MCP config lands in the agent dir Pi actually loads (same chain as the
# launcher: PI_CODING_AGENT_DIR -> COOP_NO_ISOLATE -> COOP_AGENT_DIR -> default).
COOP_DIR = coop_paths.profile_dir()
USER_JSON = coop_paths.user_profile_path()
# The machine-level profile (master plan P1): name and communication preference
# once per machine, for VMs with one Windows user per client. `coop onboard
# --machine` writes it; every reader falls back to it field by field when the
# per-user file lacks a field. Never a client, tenant, workspace or contract.
MACHINE_JSON = coop_paths.machine_profile_path()
CONFIG_JSON = coop_paths.config_path()
MCP_OUTPUT = coop_paths.agent_dir() / "mcp-adapter.json"

PRESETS = {
    "concise": "Answer first. Keep explanations short. Use bullets where useful. Explain tradeoffs only when material.",
    "balanced": "Answer first. Give a brief why. Then structured detail.",
    "teaching": "Answer first. Explain reasoning, alternatives, and tradeoffs in more depth.",
}
PRESET_KEYS = list(PRESETS.keys()) + ["custom"]

# Client SQL platform (master plan section 8 item 7). A machine default stored in
# ~/.coop/config as client.platform; `coop install --platform` and the
# COOP_CLIENT_PLATFORM variable answer the question without a prompt. The
# project contract still wins per repository (one teammate can serve two clients).
PLATFORMS = ["fabric", "azure_sql", "both"]
PLATFORM_LABELS = {
    "fabric": "Microsoft Fabric (Warehouse / Lakehouse SQL endpoint)",
    "azure_sql": "Azure SQL Database (no Fabric)",
    "both": "Both Fabric and Azure SQL",
}
PLATFORM_ENV = "COOP_CLIENT_PLATFORM"


def normalize_platform(value: object) -> str:
    """Canonical platform id for a user/env spelling, or '' when unknown."""
    if not isinstance(value, str):
        return ""
    v = value.strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "fabric": "fabric",
        "azure_sql": "azure_sql",
        "azuresql": "azure_sql",
        "azure": "azure_sql",
        "sql": "azure_sql",
        "both": "both",
    }
    return aliases.get(v, "")


def config_platform(config: dict) -> str:
    client = config.get("client") if isinstance(config.get("client"), dict) else {}
    return normalize_platform(client.get("platform", ""))


def fabric_platform(platform: str) -> bool:
    """True unless the machine is an Azure SQL-only client (unset means Fabric)."""
    return platform != "azure_sql"


def coop_user_profile_missing() -> bool:
    return not USER_JSON.is_file()


def find_project_yml() -> Path | None:
    """The contract for the current folder (coop_paths.find_project_yml)."""
    return coop_paths.find_project_yml(Path.cwd())


def parse_consultant_name(project_yml: Path) -> str | None:
    """`profile.consultant_name` of a legacy project.yml (lib/_yaml.py), or None."""
    try:
        profile = _yaml.load(project_yml).get("profile")
    except Exception:
        return None
    name = profile.get("consultant_name") if isinstance(profile, dict) else None
    if name is None or isinstance(name, (list, dict)):
        return None
    name = str(name).strip()
    if not name or "TODO" in name.upper():
        return None
    return name


def read_input(prompt: str, default: str = "") -> str:
    """Read a line, returning default on EOF or empty in non-interactive mode.
    Prompts go to stderr so stdout stays clean for JSON/cli callers."""
    sys.stderr.write(prompt)
    sys.stderr.flush()
    line = sys.stdin.readline()
    if not line:
        line = ""
    return line.strip() or default


def read_input_clearable(prompt: str, default: str = "") -> str:
    """read_input where a lone "-" clears a saved value instead of keeping it."""
    value = read_input(prompt, default).strip()
    return "" if value == "-" else value


def read_line_bounded(prompt: str, default: str) -> tuple[str, bool]:
    """Read a line for a re-prompting loop. Returns (value, eof).

    On EOF there is nobody left to answer; callers must stop looping instead of
    re-asking forever (a wizard must never spin on a closed pipe).
    """
    sys.stderr.write(prompt)
    sys.stderr.flush()
    line = sys.stdin.readline()
    if not line:
        return default, True
    return (line.strip() or default), False


def read_choice(prompt: str, choices: list[str], default: str = "") -> str:
    """Present a list and return one of the choices (or default if empty/non-interactive)."""
    sys.stderr.write(prompt + "\n")
    for i, c in enumerate(choices, 1):
        mark = "*" if c == default else " "
        sys.stderr.write(f"  [{mark}] {i}. {c}\n")
    sys.stderr.write("> ")
    sys.stderr.flush()
    answer = sys.stdin.readline()
    if not answer:
        answer = ""
    answer = answer.strip()
    if not answer:
        return default
    # Accept either the number or the text.
    if answer.isdigit():
        idx = int(answer) - 1
        if 0 <= idx < len(choices):
            return choices[idx]
    lower = answer.lower()
    for c in choices:
        if c.lower() == lower:
            return c
    return default


def validate_name(name: str) -> str:
    name = name.strip()
    if not name:
        raise ValueError("Name cannot be empty.")
    # Reject path-like or clearly bogus values.
    if re.search(r"[\\/<>|:&;]", name):
        raise ValueError("Name contains invalid characters.")
    if len(name) > 100:
        raise ValueError("Name is too long (max 100 characters).")
    return name


def load_user() -> dict:
    return load_profile_file(USER_JSON)


def load_profile_file(path: Path) -> dict:
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except (OSError, json.JSONDecodeError):
            pass
    return {}


def load_machine() -> dict:
    return load_profile_file(MACHINE_JSON)


def effective_profile() -> tuple[dict, dict[str, str]]:
    """The profile coop uses and where each field came from: the per-user file
    wins field by field, the machine-level file fills the rest (mirror of
    lib/user-profile.mjs effectiveProfile). {} when no file supplies a name."""
    user, machine = load_user(), load_machine()
    source: dict[str, str] = {}
    out: dict = {"schema_version": 1}
    for field in ("name", "communication"):
        for label, data in (("user", user), ("machine", machine)):
            value = data.get(field) if data.get("schema_version") == 1 else None
            if (field == "name" and isinstance(value, str) and value.strip()) or (
                field == "communication" and isinstance(value, dict) and value.get("preset") in PRESET_KEYS
            ):
                out[field] = value
                source[field] = label
                break
    if "name" not in out:
        return {}, source
    out.setdefault("communication", {"preset": "balanced", "custom_instructions": ""})
    return out, source


def save_machine(data: dict) -> None:
    atomic_save(MACHINE_JSON, {
        "schema_version": 1,
        "name": data["name"],
        "communication": data.get("communication", {"preset": "balanced", "custom_instructions": ""}),
    })


def atomic_save(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(data, handle, indent=2, ensure_ascii=False, sort_keys=True)
            handle.write("\n")
        os.replace(tmp, path)
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass


def save_user(data: dict) -> None:
    atomic_save(USER_JSON, data)


def load_config() -> dict:
    if not CONFIG_JSON.exists():
        return {}
    try:
        value = json.loads(CONFIG_JSON.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(
            f"Invalid existing {CONFIG_JSON}: {exc}. Fix or move it; COOP will not overwrite it."
        ) from exc
    # A config another coop writer created without the field (an older
    # Set-CoopCleanupDays wrote `{"cleanup": ...}` only) is version 1; an explicit
    # other version is refused and left alone.
    if not isinstance(value, dict) or value.get("schema_version", 1) != 1:
        raise ValueError(
            f"Unsupported existing {CONFIG_JSON} schema; expected schema_version 1. COOP will not overwrite it."
        )
    return value


# ~/.coop/config has more than one writer: this wizard, and lib/features.mjs (the
# window's Settings, `coop settings`, `coop cleanup days`, /sql-source). Every
# writer takes the same lock file (config.lock beside the config: created
# exclusively, holding its owner's token; a lock older than 10 seconds was left by
# a writer that died, and is broken under config.lock.break so only one
# contender removes it), re-reads the file under it, and keeps every key it does
# not own. Onboarding is interactive, so it waits longer than the 2 seconds the
# window does.
CONFIG_LOCK_WAIT_S = 10.0
CONFIG_LOCK_STALE_S = 10.0
# Windows reports a lock file another process is deleting (DELETE_PENDING) or
# scanning as a permission error, not as "exists": wait on those too.
_LOCK_BUSY = (FileExistsError, PermissionError)


def _lock_wait_s() -> float:
    raw = os.environ.get("COOP_CONFIG_LOCK_WAIT_MS", "")
    try:
        return max(0.0, int(raw) / 1000.0) if raw else CONFIG_LOCK_WAIT_S
    except ValueError:
        return CONFIG_LOCK_WAIT_S


def _create_exclusive(path: Path, token: str) -> bool:
    try:
        fd = os.open(str(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except _LOCK_BUSY:
        return False
    except OSError as exc:
        if getattr(exc, "winerror", None) in (32, 33):  # sharing / lock violation
            return False
        raise
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(token)
    return True


def _is_stale(path: Path) -> bool:
    try:
        return time.time() - path.stat().st_mtime > CONFIG_LOCK_STALE_S
    except OSError:
        return False


def _read_token(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return ""


def _break_stale_lock(lock: Path, token: str) -> bool:
    """True when something was removed (try again at once); False when another
    contender is breaking it (wait as for any held lock)."""
    breaker = lock.with_name(lock.name + ".break")
    if not _create_exclusive(breaker, token):
        # A breaker that died mid-break: its marker ages out like a lock.
        if not _is_stale(breaker):
            return False
        try:
            breaker.unlink()
            return True
        except OSError:
            return False
    try:
        if _is_stale(lock):  # still the dead writer's lock, not a new owner's
            with contextlib.suppress(OSError):
                lock.unlink()
        return True
    finally:
        with contextlib.suppress(OSError):
            breaker.unlink()


@contextlib.contextmanager
def config_lock(config: Path = None):
    config = Path(config or CONFIG_JSON)
    config.parent.mkdir(parents=True, exist_ok=True)
    lock = config.parent / "config.lock"
    token = f"{os.getpid()}-{secrets.token_hex(8)}"
    deadline = time.monotonic() + _lock_wait_s()
    while not _create_exclusive(lock, token):
        if _is_stale(lock) and _break_stale_lock(lock, token):
            continue
        if time.monotonic() >= deadline:
            raise ValueError(f"another coop is changing {config}; try again in a moment")
        time.sleep(0.01 + random.random() * 0.015)
    try:
        yield
    finally:
        # Only our own lock: a writer that outlived the stale age may have lost it.
        if _read_token(lock) == token:
            with contextlib.suppress(OSError):
                lock.unlink()


def save_config(updates: dict) -> dict:
    """Write onboarding's own top-level keys into ~/.coop/config under the lock,
    re-reading the file there and keeping every other key (the feature switches,
    sql_source_control, cleanup, and anything a newer coop adds). Returns the
    data written."""
    with config_lock():
        merged = {**load_config(), **updates}
        merged.setdefault("schema_version", 1)
        atomic_save(CONFIG_JSON, merged)
        return merged


def read_confirm(prompt: str, default: bool) -> bool:
    answer = read_input(
        f"{prompt} [{'Y/n' if default else 'y/N'}]: ", "y" if default else "n"
    )
    return answer.lower() in ("y", "yes", "true", "1")


def choose_tenant(
    tenants: list[dict[str, str]], *, login_result: bool = False
) -> dict[str, str]:
    """Choose one tenant, avoiding another confirmation when login found one."""
    if not tenants:
        return {}
    if len(tenants) == 1:
        tenant = tenants[0]
        if login_result:
            sys.stderr.write(
                f"✓ Signed in. Detected client tenant {tenant_label(tenant)}.\n"
            )
            return tenant
        if read_confirm(
            f"Detected Azure tenant {tenant_label(tenant)}.\n"
            "Use this as the client resource tenant for Fabric and Power BI?",
            True,
        ):
            return tenant
        return {}

    labels = [tenant_label(tenant) for tenant in tenants]
    sys.stderr.write(
        "✓ Azure sign-in succeeded.\n"
        if login_result
        else "Multiple signed-in Azure tenants detected.\n"
    )
    selected = read_choice(
        "Which tenant owns the client's Fabric and Power BI environment?",
        labels,
        default=labels[0],
    )
    return tenants[labels.index(selected)]


def sign_in_and_detect_tenant() -> dict[str, str]:
    """Complete browser sign-in, with a visible device-code recovery path."""
    sys.stderr.write("Opening Azure sign-in. Coop will wait here until it finishes…\n")
    ok, tenants = login_azure()
    if ok and tenants:
        return choose_tenant(tenants, login_result=True)

    if ok:
        sys.stderr.write(
            "Azure accepted the sign-in, but did not expose a tenant. This can happen with older Azure CLI versions.\n"
        )
    else:
        sys.stderr.write("Azure sign-in did not complete.\n")
    if read_confirm("Try again with a device code?", True):
        sys.stderr.write(
            "Starting device-code sign-in. Follow the Azure instructions below…\n"
        )
        ok, tenants = login_azure(use_device_code=True)
        if ok and tenants:
            return choose_tenant(tenants, login_result=True)
    sys.stderr.write(
        "Azure is not connected. You can enter the client tenant manually now or run `coop onboard --config-only` later.\n"
    )
    return {}


def validate_ado_organization(value: str) -> str | None:
    """Return an error message, or None when the value is acceptable.

    Accepts a short organization name (e.g. 'contoso') or a full Azure DevOps
    URL (https://dev.azure.com/<org> or https://<org>.visualstudio.com).
    """
    v = value.strip()
    if not v:
        return "Azure DevOps organization cannot be empty."
    if re.match(
        r"^https://(?:dev\.azure\.com/[A-Za-z0-9._-]+|[A-Za-z0-9._-]+\.visualstudio\.com)/?$",
        v,
        re.IGNORECASE,
    ):
        return None
    if v.lower().startswith(("http://", "https://")) or re.search(r"\s", v):
        return "Enter a short organization name (e.g. 'contoso') or a https://dev.azure.com/<org> URL."
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", v):
        return "Organization names use letters, digits, '.', '_' or '-' (or paste the full https://dev.azure.com/<org> URL)."
    return None


def run_config_questions(
    existing: dict | None = None, *, quick_start: bool = False, no_sign_in: bool = False
) -> dict:
    """`no_sign_in` (`--no-sign-in`): never start an Azure sign-in. The coop
    window's first launch runs with no one at the keyboard; a device-code prompt
    there would wait in a hidden console forever. Azure connects later, from the
    window or `coop onboard --config-only`."""
    existing = existing or load_config()
    old_azure = (
        existing.get("azure", {}) if isinstance(existing.get("azure", {}), dict) else {}
    )
    old_i = (
        existing.get("integrations", {})
        if isinstance(existing.get("integrations", {}), dict)
        else {}
    )
    discovered = discover_azure_tenants()
    tenant = str(old_azure.get("tenant_id", ""))
    tenant_name = str(old_azure.get("tenant_name", ""))

    # Asked once: an install-time answer (coop install --platform) is kept on the
    # quick-start path; editing the config re-asks with the saved value as default.
    platform = ask_platform(
        config_platform(existing), skip_saved=quick_start
    )
    services = (
        "Azure SQL" if platform == "azure_sql" else "Microsoft Fabric and Power BI"
    )

    # This identity domain is exclusively for client resources. Shared Knowledge
    # will use a separate `knowledge` config, authentication flow, and token cache;
    # it must never reuse or replace the client's Azure CLI session.
    sys.stderr.write(
        "\nClient Microsoft environment\n"
        f"This is the tenant whose {services} resources Coop should access.\n"
        "Do not enter the Cooptimize tenant here unless this is internal Cooptimize work.\n"
        "Cooptimize Shared Knowledge always uses a separate sign-in and identity.\n"
    )

    configure_cloud = True
    if no_sign_in and not tenant:
        configure_cloud = False
        sys.stderr.write(
            "Azure sign-in skipped (no one at the keyboard). Connect the client tenant later with `coop onboard --config-only`.\n"
        )
    elif quick_start and not tenant:
        configure_cloud = read_confirm(
            f"Connect Coop to client {services} now?", True
        )

    selected: dict[str, str] = {}
    if configure_cloud and discovered:
        selected = choose_tenant(discovered)
    elif configure_cloud and not tenant and azure_cli_available():
        sys.stderr.write("Azure CLI is ready, but it is not signed in.\n")
        if read_confirm(
            "Sign in now so Coop can detect the client tenant automatically?", True
        ):
            selected = sign_in_and_detect_tenant()

    if selected:
        tenant = selected["tenant_id"]
        tenant_name = selected.get("domain") or selected.get("name", "")
    elif configure_cloud and tenant and not quick_start:
        # Keep configuration editing explicit and preserve the established prompt
        # cadence for users who only want to review other integration choices.
        if read_confirm("Change the saved client Azure tenant ID?", False):
            sys.stderr.write(
                "Find it in Azure Portal > Microsoft Entra ID > Overview > Tenant ID.\n"
            )
            tenant = read_input("Azure tenant ID (GUID): ", tenant)
            tenant_name = ""
    elif (
        configure_cloud
        and not tenant
        and read_confirm(
            f"Configure the Azure tenant whose {services} resources Coop should access now?",
            False if quick_start else bool(tenant),
        )
    ):
        sys.stderr.write(
            "Find it in Azure Portal > Microsoft Entra ID > Overview > Tenant ID.\n"
            "You can also sign in later with `coop onboard --config-only`.\n"
        )
        tenant = read_input("Azure tenant ID (GUID): ", tenant)
        tenant_name = ""  # only Azure CLI can resolve display names

    integrations = {}
    omitted = {}  # key -> reason shown in the summary

    old_ado = (
        existing.get("azure_devops", {})
        if isinstance(existing.get("azure_devops", {}), dict)
        else {}
    )
    organization = str(old_ado.get("organization", ""))

    if quick_start:
        integrations.update(
            {
                "fabric": bool(tenant) and fabric_platform(platform),
                "fabric_sql_endpoint": bool(tenant) and fabric_platform(platform),
                "power_bi_modeling": True,
                "azure_devops": False,
                "microsoft_learn": True,
            }
        )
        if not fabric_platform(platform):
            omitted["fabric"] = "Azure SQL client"
            omitted["fabric_sql_endpoint"] = "Azure SQL client"
        elif not tenant:
            omitted["fabric"] = "connect Azure later"
            omitted["fabric_sql_endpoint"] = "connect Azure later"
        omitted["azure_devops"] = "set up later if needed"
        sys.stderr.write(
            "Using the recommended integrations. Customize them anytime with `coop onboard --config-only`.\n"
        )
    else:
        # Fabric MCP follows the active Azure CLI login; it works without an
        # explicitly stored tenant (the login itself carries the tenant).
        # An Azure SQL-only client defaults the Fabric servers off; the
        # question is still asked so a mixed machine can turn them on.
        integrations["fabric"] = read_confirm(
            "Enable Microsoft Fabric MCP? (follows your active Azure CLI login)",
            bool(old_i.get("fabric", fabric_platform(platform))),
        )
        integrations["fabric_sql_endpoint"] = read_confirm(
            "Enable Fabric Warehouse SQL endpoint MCP? (approval-gated SQL)",
            bool(
                old_i.get(
                    "fabric_sql_endpoint",
                    old_i.get("fabric", fabric_platform(platform)),
                )
            ),
        )

        # No "Power BI MCP" toggle: powerbi-mcp-server is retired (#93) and never
        # generated, and we never offer a toggle we cannot honor.
        integrations["power_bi_modeling"] = read_confirm(
            "Enable Power BI Modeling MCP?", bool(old_i.get("power_bi_modeling", True))
        )
        integrations["azure_devops"] = read_confirm(
            "Enable Azure DevOps MCP?", bool(old_i.get("azure_devops", True))
        )

    if integrations["azure_devops"]:
        while True:
            organization, eof = read_line_bounded(
                "Azure DevOps organization (short name or full URL): ", organization
            )
            err = validate_ado_organization(organization)
            if err is None:
                break
            sys.stderr.write(f"  {err}\n")
            if eof:
                # Nobody left to answer — never save the integration half-configured,
                # and never spin on a closed pipe.
                integrations["azure_devops"] = False
                organization = ""
                omitted["azure_devops"] = "no organization provided"
                sys.stderr.write("Input ended; Azure DevOps MCP saved disabled.\n")
                break
            if not read_confirm(
                "Try another organization? (answering 'n' disables Azure DevOps MCP)",
                True,
            ):
                integrations["azure_devops"] = False
                omitted["azure_devops"] = "no valid organization"
                break
    elif "azure_devops" not in omitted:
        omitted["azure_devops"] = "not enabled"

    if not quick_start:
        integrations["microsoft_learn"] = read_confirm(
            "Enable Microsoft Learn MCP?", bool(old_i.get("microsoft_learn", True))
        )

    # Cooptimize Shared Knowledge (teamai-cli-style team knowledge repos, first:
    # github.com/cooptimize/incremental-bi). Optional; declining/absent/disabled is
    # a clean no-op everywhere. repos is a LIST from day one (multi-KB future), and
    # an existing list is preserved verbatim across re-runs — onboarding never edits it.
    old_k = (
        existing.get("knowledge", {})
        if isinstance(existing.get("knowledge", {}), dict)
        else {}
    )
    knowledge_enabled = read_confirm(
        "Enable Cooptimize Shared Knowledge sync? (clones team knowledge repos; `coop sync` keeps them fresh)",
        bool(old_k.get("enabled", False)),
    )
    old_repos = old_k.get("repos") if isinstance(old_k.get("repos"), list) else []
    if knowledge_enabled:
        knowledge = {
            "enabled": True,
            "repos": old_repos
            or [
                {
                    "url": "https://github.com/cooptimize/incremental-bi.git",
                    "local_path": "~/.coop/knowledge/incremental-bi",
                }
            ],
        }
    else:
        knowledge = {"enabled": False, "repos": old_repos}

    # TeamAI shared knowledge trial (master plan K1): an isolated copy of the
    # pinned teamai-cli under <profile dir>/teamai, explicit `coop teamai` commands
    # only, off by default. Quick start never asks; an existing block is kept.
    old_t = old_k.get("teamai") if isinstance(old_k.get("teamai"), dict) else {}
    teamai = {
        "enabled": bool(old_t.get("enabled", False)),
        "team_repo": str(old_t.get("team_repo", "") or ""),
        "provider": str(old_t.get("provider", "") or "git"),
        "role": str(old_t.get("role", "") or ""),
        "skills": bool(old_t.get("skills", False)),
    }
    if not quick_start:
        teamai["enabled"] = read_confirm(
            "Enable the TeamAI shared knowledge trial? (isolated teamai-cli copy; recall only via `coop teamai`)",
            teamai["enabled"],
        )
        if teamai["enabled"]:
            # Enter keeps the saved value; "-" clears it.
            teamai["team_repo"] = read_input_clearable(
                f"TeamAI sandbox team repository (https or ssh URL; - to clear) [{teamai['team_repo'] or 'none'}]: ",
                teamai["team_repo"],
            )
            teamai["role"] = read_input_clearable(
                f"TeamAI role filter (optional; - to clear) [{teamai['role'] or 'none'}]: ",
                teamai["role"],
            )
            teamai["skills"] = read_confirm(
                "Load the team repository's skills into coop at launch? (subordinate: Cooptimize skills win)",
                teamai["skills"],
            )
    knowledge["teamai"] = teamai

    # Honest summary BEFORE anything is saved.
    labels = {
        "fabric": "Microsoft Fabric MCP",
        "fabric_sql_endpoint": "Fabric Warehouse SQL endpoint MCP",
        "power_bi_modeling": "Power BI Modeling MCP",
        "azure_devops": "Azure DevOps MCP",
        "microsoft_learn": "Microsoft Learn MCP",
    }
    enabled_labels = [labels[k] for k in labels if integrations.get(k)]
    omitted_lines = [
        f"{labels[k]} ({reason})"
        for k, reason in omitted.items()
        if not integrations.get(k)
    ]
    sys.stderr.write("\nReview:\n")
    sys.stderr.write(f"- Client platform: {PLATFORM_LABELS[platform]}\n")
    if tenant:
        sys.stderr.write(
            f"- Client Azure tenant: {tenant_name or '(display name unknown)'} ({tenant})\n"
        )
    else:
        sys.stderr.write("- Client Azure tenant: not configured\n")
    if knowledge["enabled"]:
        sys.stderr.write(
            f"- Cooptimize Shared Knowledge: enabled ({len(knowledge['repos'])} repo(s))\n"
        )
    else:
        sys.stderr.write("- Cooptimize Shared Knowledge: disabled\n")
    if teamai["enabled"]:
        sys.stderr.write(
            f"- TeamAI trial: enabled ({re.sub(r'://[^@/]+@', '://', teamai['team_repo']) or 'team repo not set yet'}; isolated, explicit `coop teamai` only)\n"
        )
    else:
        sys.stderr.write("- TeamAI trial: disabled\n")
    sys.stderr.write(
        f"- Enabled: {', '.join(enabled_labels) if enabled_labels else 'none'}\n"
    )
    for line in omitted_lines:
        sys.stderr.write(f"- Omitted: {line}\n")
    sys.stderr.write(f"- Destination: {CONFIG_JSON}\n")

    return {
        "schema_version": 1,
        "client": {"platform": platform},
        "azure": {
            "enabled": bool(tenant),
            "purpose": "client_resources",
            "tenant_id": tenant,
            "tenant_name": tenant_name,
        },
        "integrations": integrations,
        "azure_devops": {"organization": organization},
        "mcp": {"safe_mode": "read_only_first"},
        "knowledge": knowledge,
        "fleet": {
            "publish_dir": str(existing.get("fleet", {}).get("publish_dir", ""))
            if isinstance(existing.get("fleet", {}), dict)
            else ""
        },
    }


def ask_platform(current: str, *, forced: str = "", skip_saved: bool = False) -> str:
    """Resolve the client platform: a forced value, the environment, else a prompt.

    A saved value is the prompt's default (or the answer itself with skip_saved);
    an unknown forced or environment spelling is reported and the prompt runs.
    """
    if skip_saved and current in PLATFORMS:
        return current
    for candidate, origin in ((forced, "--platform"), (os.environ.get(PLATFORM_ENV, ""), PLATFORM_ENV)):
        if not candidate:
            continue
        value = normalize_platform(candidate)
        if value:
            return value
        sys.stderr.write(
            f"Ignoring {origin}={candidate!r}: expected one of {', '.join(PLATFORMS)}.\n"
        )
    sys.stderr.write(
        "\nClient SQL platform\n"
        "Coop tailors doctor, the default MCP servers and the Fabric skills to it.\n"
        "A project contract (.coop/project.yml) can still override it per repository.\n"
    )
    labels = [PLATFORM_LABELS[p] for p in PLATFORMS]
    default = current if current in PLATFORMS else "fabric"
    chosen = read_choice(
        "Does this client run on Fabric, Azure SQL, or both?",
        labels,
        default=PLATFORM_LABELS[default],
    )
    for key, label in PLATFORM_LABELS.items():
        if label == chosen:
            return key
    return default


def _profile_is_valid() -> bool:
    """True when ~/.coop/user.json exists and holds a usable name."""
    if not USER_JSON.exists():
        return False
    try:
        validate_name(str(load_user().get("name", "")))
    except Exception:
        return False
    return True


def cmd_platform(args: argparse.Namespace) -> int:
    """Show or set the machine's client platform without re-running onboarding.

    Used by `coop install --platform` and `coop doctor --fix` (which asks once on
    a machine that predates the setting). Only client.platform is written; every
    other key of ~/.coop/config is preserved.
    """
    try:
        config = load_config()
    except ValueError as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    current = config_platform(config)
    if args.show:
        print(current)
        return 0 if current else 1
    if args.set:
        value = normalize_platform(args.set)
        if not value:
            sys.stderr.write(
                f"Unknown platform {args.set!r}: expected one of {', '.join(PLATFORMS)}.\n"
            )
            return 2
    else:
        value = ask_platform(current)
    try:
        save_config({"client": {**(config.get("client") if isinstance(config.get("client"), dict) else {}), "platform": value}})
    except ValueError as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    sys.stderr.write(f"Client platform: {PLATFORM_LABELS[value]} (saved to {CONFIG_JSON}).\n")
    print(value)
    return 0


def refresh_mcp() -> None:
    # Run from a coop session (bin/coop.ps1 sets this), the managed MCP config
    # stays as it is: it says which environment every SQL call reaches, and a
    # session can edit the .coop/project.yml it is generated from.
    if os.environ.get("COOP_KEEP_MCP_CONFIG") == "1":
        sys.stderr.write(
            "MCP config left as it is: a coop session never rewrites it. "
            "To regenerate it, run coop sync in your own terminal. "
            "If this is your own terminal, PI_CODING_AGENT_DIR or COOP_MCP_CONFIG "
            "is set in it, which coop reads as a session: clear it and run coop sync again.\n"
        )
        return
    helper = Path(__file__).resolve().parent.parent / "lib" / "mcp_config.py"
    result = subprocess.run(
        [
            sys.executable,
            str(helper),
            "--config",
            str(CONFIG_JSON),
            "--output",
            str(MCP_OUTPUT),
        ]
    )
    if result.returncode != 0:
        raise RuntimeError("MCP config generation failed")


def run_profile_questions(
    existing: dict | None = None, migration_name: str = ""
) -> dict:
    """Ask only the user-profile questions."""
    existing = existing or load_user()
    schema_version = existing.get("schema_version", 1)
    old_name = existing.get("name", "")
    old_preset = existing.get("communication", {}).get("preset", "balanced")
    old_custom = existing.get("communication", {}).get("custom_instructions", "")

    name_default = old_name or migration_name
    # A persisted default that fails validation must never reach the retry
    # loop: at EOF the loop would otherwise feed it back forever.
    if name_default:
        try:
            validate_name(name_default)
        except ValueError as e:
            sys.stderr.write(
                f"  Saved profile name is invalid ({e}); entering a new one.\n"
            )
            name_default = ""
    name = ""
    while True:
        try:
            prompt = "What should COOP call you?"
            if name_default:
                prompt += f" [{name_default}]"
            prompt += ": "
            value, eof = read_line_bounded(prompt, name_default)
            if eof and not value:
                sys.stderr.write(
                    "\nNo name entered; aborting onboarding. Run `coop onboard` to try again.\n"
                )
                raise SystemExit(1)

            # Assign only AFTER validation: storing the raw value first would let
            # a rejected answer satisfy the retry loop.
            name = validate_name(value)
            break
        except ValueError as e:
            sys.stderr.write(f"  {e}\n")
            if eof:
                # The saved default was invalid AND input has ended: re-prompting
                # can never succeed, so stop instead of spinning forever.
                sys.stderr.write(
                    "Input ended with an invalid saved name; aborting onboarding. Run `coop onboard`.\n"
                )
                raise SystemExit(1)

    preset = read_choice(
        "How do you prefer agents to communicate?",
        PRESET_KEYS,
        default=old_preset if old_preset in PRESET_KEYS else "balanced",
    )

    custom = ""
    if preset == "custom":
        custom = read_input(
            f"Brief custom instruction{' [' + old_custom + ']' if old_custom else ''}: ",
            default=old_custom,
        )
        if len(custom) > 1000:
            sys.stderr.write("  Trimming custom instruction to 1000 characters.\n")
            custom = custom[:1000]

    return {
        "schema_version": schema_version,
        "name": name,
        "communication": {
            "preset": preset,
            "custom_instructions": custom,
        },
    }


def maybe_migrate_consultant_name() -> str:
    """If a project.yml has a legacy consultant_name and no local profile exists, ask the
    user whether to seed the local profile from it. Returns the name if accepted, else ''."""
    if not coop_user_profile_missing():
        return ""
    project_yml = find_project_yml()
    if not project_yml:
        return ""
    old_name = parse_consultant_name(project_yml)
    if not old_name:
        return ""
    sys.stderr.write(
        f'\nFound consultant_name "{old_name}" in this project\'s old config.\n'
    )
    try:
        ans = read_input(
            "Use that as your local COOP profile name? [Y/n]: ", default="Y"
        )
    except (EOFError, KeyboardInterrupt):
        return ""
    if ans.lower() in ("y", "yes", ""):
        return old_name
    return ""


def run_full_onboarding(default_name: str = "") -> dict:
    """Full first-run onboarding. `default_name` (`--name`) answers the name
    question by default, so a run with no one at the keyboard (the coop window's
    first launch, stdin closed) writes a profile instead of aborting."""
    sys.stderr.write("Welcome to COOP. Let's set up your local profile.\n\n")
    migration = maybe_migrate_consultant_name()
    machine = load_machine()
    # A machine-level profile (P1) answers the name by default: Enter keeps it,
    # and the per-user file then wins for this Windows user.
    profile = run_profile_questions(machine if machine.get("name") and not migration else None, migration_name=migration or default_name)
    save_user(profile)
    sys.stderr.write(f"\nSaved profile for {profile['name']}.\n")
    return profile


def cmd_machine(args: argparse.Namespace) -> int:
    """`coop onboard --machine`: the machine-level profile, name and communication
    only, written once per machine (an elevated terminal on Windows, since the
    folder is %ProgramData%\\coop). Nothing else about the machine changes."""
    if args.reset:
        if MACHINE_JSON.exists():
            try:
                MACHINE_JSON.unlink()
            except PermissionError:
                sys.stderr.write(f"Cannot remove {MACHINE_JSON}: run this from an elevated (Administrator) terminal.\n")
                return 2
        sys.stderr.write("Machine profile reset.\n")
        return 0
    sys.stderr.write(
        "Machine-level profile: the name and communication preference every Windows user on this\n"
        f"machine starts from when it has no profile of its own ({MACHINE_JSON}).\n"
        "It never holds a client, tenant, workspace or contract; a per-user profile wins field by field.\n\n"
    )
    existing = load_machine()
    profile = run_profile_questions(existing or {}, migration_name=str(load_user().get("name", "")))
    try:
        save_machine(profile)
    except PermissionError:
        sys.stderr.write(
            f"\nCannot write {MACHINE_JSON}: run `coop onboard --machine` once from an elevated (Administrator) terminal.\n"
        )
        return 2
    sys.stderr.write(f"\nSaved the machine profile for {profile['name']} to {MACHINE_JSON}.\n")
    if args.json:
        print(json.dumps(profile, indent=2, ensure_ascii=False))
    return 0


def cmd_onboard(args: argparse.Namespace) -> int:
    if args.machine:
        return cmd_machine(args)
    if args.reset:
        if USER_JSON.exists():
            USER_JSON.unlink()
        sys.stderr.write("Profile reset.\n")
        return 0

    try:
        existing_config = load_config()
    except ValueError as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    if args.platform:
        if not normalize_platform(args.platform):
            sys.stderr.write(
                f"Unknown platform {args.platform!r}: expected one of {', '.join(PLATFORMS)}.\n"
            )
            return 2
        os.environ[PLATFORM_ENV] = args.platform
        # On a machine that is already onboarded, `coop onboard --platform X` is a
        # switch: save the answer and leave the profile and integrations alone,
        # instead of walking the integration questions again. A fresh machine
        # still runs the whole onboarding, with this answer filled in.
        if (
            not args.config_only
            and not args.edit
            and "integrations" in existing_config
            and _profile_is_valid()
        ):
            client = dict(existing_config.get("client")) if isinstance(existing_config.get("client"), dict) else {}
            value = normalize_platform(args.platform)
            client["platform"] = value
            try:
                save_config({"client": client})
            except ValueError as exc:
                sys.stderr.write(f"{exc}\n")
                return 2
            sys.stderr.write(
                f"Client platform: {PLATFORM_LABELS[value]} (saved to {CONFIG_JSON}). "
                "Integrations are unchanged; review them with `coop onboard --config-only`.\n"
            )
            return 0

    if args.config_only:
        profile = load_user()
    elif args.edit:
        profile = run_profile_questions()
        save_user(profile)
        sys.stderr.write(f"Updated profile for {profile['name']}.\n")
    elif USER_JSON.exists():
        profile = load_user()
        try:
            validate_name(str(profile.get("name", "")))
        except ValueError:
            # A corrupt/incomplete profile still needs the guarded repair flow;
            # a healthy existing profile should not be re-asked during install.
            profile = run_profile_questions(profile)
            save_user(profile)
            sys.stderr.write(f"Repaired profile for {profile['name']}.\n")
    else:
        profile = run_full_onboarding(str(getattr(args, "name", "") or ""))

    # Quick start is for a machine with no integration answers yet; a config that
    # only carries the install-time platform choice still qualifies.
    config = run_config_questions(
        existing_config,
        quick_start="integrations" not in existing_config and not args.config_only,
        no_sign_in=bool(getattr(args, "no_sign_in", False)),
    )
    # run_config_questions answers onboarding's keys only; save_config merges
    # them into the file as it is now, so nothing another writer owns is lost.
    try:
        save_config(config)
    except ValueError as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    try:
        refresh_mcp()
    except Exception as exc:
        # The profile and integration config are already saved — an MCP-generation
        # failure must not surface as a traceback or look like onboarding broke.
        sys.stderr.write(
            f"\nMCP config generation failed ({exc}). Your profile and integration config were saved.\n"
            "Fix the cause (usually a missing manifest or python), then run `coop sync` to write the MCP config.\n"
        )
        return 1
    sys.stderr.write(f"Saved integration config to {CONFIG_JSON}.\n")
    sys.stderr.write("Setup complete. Run 'coop' to start.\n")
    if args.json:
        print(json.dumps(profile, indent=2, ensure_ascii=False))
    return 0


def cmd_profile(args: argparse.Namespace) -> int:
    profile = load_user()
    if args.reset:
        if USER_JSON.exists():
            USER_JSON.unlink()
        sys.stderr.write("Profile reset.\n")
        return 0
    if args.edit:
        updated = run_profile_questions(profile)
        save_user(updated)
        profile = updated
        sys.stderr.write(f"Updated profile for {profile['name']}.\n")

    # What coop uses: the per-user file, filled from the machine-level one (P1).
    effective, source = effective_profile()
    if not effective:
        sys.stderr.write(
            f"No COOP profile yet. Run: coop onboard  (or once per machine: coop onboard --machine; "
            f"files: {USER_JSON}, {MACHINE_JSON})\n"
        )
        return 1

    if args.json:
        print(json.dumps(effective, indent=2, ensure_ascii=False))
    else:
        comm = effective.get("communication", {})
        preset = comm.get("preset", "balanced")
        files = {"user": USER_JSON, "machine": MACHINE_JSON}
        print(f"Name: {effective.get('name', '')}  (from {files[source['name']]})")
        print(f"Communication: {preset}" + (f"  (from {files[source['communication']]})" if source.get("communication") else "  (default)"))
        custom = comm.get("custom_instructions", "")
        if custom:
            print(f"Custom instruction: {custom}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="coop-onboard", description="COOP onboarding and profile management."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    onboard = sub.add_parser("onboard", help="Run first-run onboarding.")
    onboard.add_argument(
        "--edit", action="store_true", help="Re-run only profile questions."
    )
    onboard.add_argument("--reset", action="store_true", help="Remove local profile.")
    onboard.add_argument("--json", action="store_true", help="Emit profile as JSON.")
    onboard.add_argument(
        "--machine",
        action="store_true",
        help="Write the machine-level profile (name, communication) once per machine; with --reset, remove it.",
    )
    onboard.add_argument(
        "--config-only",
        action="store_true",
        help="Edit integrations without changing the user profile.",
    )
    onboard.add_argument(
        "--platform",
        choices=PLATFORMS,
        help="Answer the client platform question (fabric, azure_sql, both) without a prompt.",
    )
    onboard.add_argument(
        "--no-sign-in",
        action="store_true",
        help="Never start an Azure sign-in (the coop window's first launch has no one at the keyboard); connect Azure later with --config-only.",
    )
    onboard.add_argument(
        "--name",
        metavar="NAME",
        help="The default answer to the name question (the coop window's first launch passes the Windows account's name; with no one at the keyboard it is taken as is).",
    )

    platform = sub.add_parser(
        "platform", help="Show or set the machine's client platform (fabric, azure_sql, both)."
    )
    platform.add_argument("--show", action="store_true", help="Print the saved value (exit 1 when unset).")
    platform.add_argument("--set", metavar="PLATFORM", help="Save this value without a prompt.")

    profile = sub.add_parser("profile", help="Show or edit COOP profile.")
    profile.add_argument("--edit", action="store_true", help="Edit profile.")
    profile.add_argument("--reset", action="store_true", help="Remove local profile.")
    profile.add_argument("--json", action="store_true", help="Emit profile as JSON.")

    args = parser.parse_args(argv)
    if args.command == "onboard":
        return cmd_onboard(args)
    if args.command == "profile":
        return cmd_profile(args)
    if args.command == "platform":
        return cmd_platform(args)
    return 1


if __name__ == "__main__":
    sys.exit(main())
