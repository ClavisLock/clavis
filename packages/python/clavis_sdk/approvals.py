"""Approvals and the clavis.lock file. The same rules and the same file as the JavaScript package."""
from __future__ import annotations

import json
import math
import os
import re
import time
from dataclasses import dataclass
from typing import Any, Literal, Optional

from ._bytes import clean_text, is_address
from .settings import ApprovedSettings, parse_settings, settings_json

CodeRule = Literal["exact", "wait", "any"]
MAX_WAIT_SECONDS = 90 * 86400


class ApprovalError(ValueError):
    pass


@dataclass(frozen=True)
class Rule:
    """exact: only the approved version. wait: also newer code that has been live for wait_seconds. any: every version, only with key."""

    code: CodeRule = "exact"
    key: bool = False
    wait_seconds: Optional[int] = None

    def __post_init__(self) -> None:
        if self.code not in ("exact", "wait", "any"):
            raise ApprovalError("rule.code must be exact, wait or any")
        if not isinstance(self.key, bool):
            raise ApprovalError("rule.key must be true or false")
        if self.code == "any" and not self.key:
            raise ApprovalError("a rule must check something: the code, the key, or both")
        if self.code == "wait":
            if not _whole(self.wait_seconds, MAX_WAIT_SECONDS) or self.wait_seconds < 60:  # type: ignore[operator]
                raise ApprovalError("rule.waitSeconds must be between 60 seconds and 90 days")
        elif self.wait_seconds is not None:
            raise ApprovalError("rule.waitSeconds only belongs to the wait rule")


@dataclass(frozen=True)
class Approval:
    program: str
    slot: int
    code_hash: str
    authority: Optional[str]
    rule: Rule = Rule()
    approved_at: int = 0
    expires_at: Optional[int] = None
    name: Optional[str] = None
    #: a copy of its fees, limits, admin keys and price feeds. With it, the lock also stops when one of them is different
    settings: Optional[ApprovedSettings] = None


def _whole(n: Any, most: int = 2**53 - 1) -> bool:
    return isinstance(n, int) and not isinstance(n, bool) and 0 <= n <= most


_FIELDS = {"v", "program", "slot", "codeHash", "authority", "rule", "approvedAt", "expiresAt", "name", "settings"}


def parse_approval(o: Any) -> Approval:
    """Strict: unknown fields, wrong types and impossible values are errors, not guesses."""
    if not isinstance(o, dict):
        raise ApprovalError("an approval must be an object")
    for k in o:
        if k not in _FIELDS:
            raise ApprovalError(f'unknown field "{str(k)[:40]}"')
    if o.get("v") != 1 or isinstance(o.get("v"), bool):
        raise ApprovalError("unknown approval version")
    if not is_address(o.get("program")):
        raise ApprovalError("program is not an address")
    if not _whole(o.get("slot")) or o["slot"] == 0:
        raise ApprovalError("slot must be a whole number")
    if not isinstance(o.get("codeHash"), str) or not re.fullmatch("[0-9a-f]{64}", o["codeHash"]):
        raise ApprovalError("codeHash must be a SHA-256 in lower case hex")
    if "authority" not in o or (o["authority"] is not None and not is_address(o["authority"])):
        raise ApprovalError("authority must be an address or null")
    if not _whole(o.get("approvedAt"), 10**11):
        raise ApprovalError("approvedAt must be unix seconds")
    if "expiresAt" in o and not _whole(o["expiresAt"], 10**11):
        raise ApprovalError("expiresAt must be unix seconds")
    if "name" in o and (not isinstance(o["name"], str) or len(o["name"]) > 60):
        raise ApprovalError("name must be text of at most 60 characters")
    r = o.get("rule")
    if not isinstance(r, dict):
        raise ApprovalError("rule must be an object")
    for k in r:
        if k not in ("code", "key", "waitSeconds"):
            raise ApprovalError(f'unknown field "rule.{str(k)[:40]}"')
    rule = Rule(r.get("code"), r.get("key"), r.get("waitSeconds"))  # type: ignore[arg-type]
    try:
        settings = parse_settings(o["settings"]) if "settings" in o else None
    except ValueError as e:
        raise ApprovalError(f"settings cannot be read: {e}") from None
    return Approval(o["program"], o["slot"], o["codeHash"], o["authority"], rule, o["approvedAt"], o.get("expiresAt"), clean_text(o["name"], 60) if "name" in o else None, settings)


def approval_json(a: Approval) -> dict:
    rule: dict = {"code": a.rule.code, "key": a.rule.key}
    if a.rule.wait_seconds is not None:
        rule["waitSeconds"] = a.rule.wait_seconds
    out: dict = {"v": 1, **({"name": a.name} if a.name is not None else {}), "program": a.program, "slot": a.slot, "codeHash": a.code_hash, "authority": a.authority, "rule": rule, "approvedAt": a.approved_at}
    if a.expires_at is not None:
        out["expiresAt"] = a.expires_at
    if a.settings is not None:
        out["settings"] = settings_json(a.settings)
    return out


def parse_lock_file(text: str) -> list[Approval]:
    if len(text) > 2_000_000:
        raise ApprovalError("the file is too large")
    try:
        o = json.loads(text)
    except ValueError:
        raise ApprovalError("the file is not valid JSON") from None
    if not isinstance(o, dict) or set(o) - {"clavis", "apps"}:
        raise ApprovalError("the file must hold an object with clavis and apps")
    if o.get("clavis") != 1 or not isinstance(o.get("apps"), list):
        raise ApprovalError("unknown file version")
    apps = [parse_approval(a) for a in o["apps"]]
    if len({a.program for a in apps}) != len(apps):
        raise ApprovalError("an app is listed twice")
    return apps


def write_lock_file(apps: list[Approval]) -> str:
    return json.dumps({"clavis": 1, "apps": [approval_json(a) for a in sorted(apps, key=lambda a: a.program)]}, indent=2, ensure_ascii=False) + "\n"


class FileStore:
    """Keeps approvals in a clavis.lock file."""

    def __init__(self, path: str = "clavis.lock"):
        self.path = path

    def read(self) -> list[Approval]:
        if not os.path.exists(self.path):
            return []
        with open(self.path, encoding="utf-8") as f:
            return parse_lock_file(f.read())

    def write(self, apps: list[Approval]) -> None:
        text = write_lock_file(apps)
        parse_lock_file(text)
        with open(f"{self.path}.new", "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(f"{self.path}.new", self.path)


class MemoryStore:
    def __init__(self, apps: Optional[list[Approval]] = None):
        self.apps = list(apps or [])

    def read(self) -> list[Approval]:
        return list(self.apps)

    def write(self, apps: list[Approval]) -> None:
        self.apps = list(apps)


@dataclass(frozen=True)
class AppState:
    program: str
    slot: Optional[int]
    authority: Optional[str]
    size: Optional[int] = None


Status = Literal["same", "accepted", "changed", "waiting", "key-moved", "expired", "closed", "settings"]
STATUS_TEXT: dict[str, str] = {
    "same": "The code is the one you approved.",
    "accepted": "The code is newer, and has been live as long as you asked for.",
    "changed": "The code changed since you approved it.",
    "waiting": "The code changed, and has not been live as long as you asked for.",
    "key-moved": "The upgrade key moved since you approved the app.",
    "expired": "Your approval has run out.",
    "closed": "The app was closed.",
    "settings": "A setting of the app is not the one you approved.",
}


def slots_for_wait(seconds: int, slot_ms: Optional[float] = None) -> int:
    return math.ceil(seconds * 1000 / max(50, min(200, slot_ms if slot_ms is not None else 200)))


def compare_approval(a: Approval, now: AppState, slot: int, at: Optional[float] = None, slot_ms: Optional[float] = None, settings_differ: bool = False) -> Status:
    if now.program != a.program:
        raise ValueError("state belongs to another app")
    if now.slot is None:
        return "closed"
    if a.expires_at is not None and (at if at is not None else time.time()) > a.expires_at:
        return "expired"
    if a.rule.key and now.authority != a.authority:
        return "key-moved"
    if now.slot == a.slot or a.rule.code == "any":
        return "settings" if settings_differ else "same"
    if a.rule.code == "wait" and now.slot > a.slot:
        return ("settings" if settings_differ else "accepted") if slot >= now.slot + slots_for_wait(a.rule.wait_seconds or 0, slot_ms) else "waiting"
    return "changed"
