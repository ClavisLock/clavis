"""Reads apps from a Solana node, keeps approvals, locks transactions and reads the Clavis feed."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Iterator, Mapping, Optional, Protocol, Union

from ._bytes import UPGRADEABLE_LOADER, b58encode, is_address, program_data_address
from .approvals import STATUS_TEXT, Approval, AppState, MemoryStore, Rule, Status, clean_text, compare_approval, parse_approval, approval_json
from .lock import AppLock, LockError, lock_for, lock_transaction
from .settings import ApprovedSettings, SettingChange, SettingsAccount, compare_settings, parse_settings_type, read_spans
from .transaction import parse_transaction

API_ADDRESS = "https://api.clavislock.app"
PUBLIC_NODES = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"]
_OLD_LOADERS = {"BPFLoader1111111111111111111111111111111111", "BPFLoader2111111111111111111111111111111111", "NativeLoader1111111111111111111111111111111"}


class NodeError(Exception):
    pass


class ApiError(Exception):
    def __init__(self, message: str, status: int = 0, code: str = "failed"):
        super().__init__(message)
        self.status, self.code = status, code


class Store(Protocol):
    def read(self) -> list[Approval]: ...
    def write(self, apps: list[Approval]) -> None: ...


def _request(url: str, body: Optional[object] = None, timeout: float = 30) -> tuple[int, bytes]:
    data = None if body is None else json.dumps(body).encode()
    r = urllib.request.Request(url, data=data, headers={"content-type": "application/json", "accept": "application/json", "user-agent": "clavis-sdk-python/0.1"})
    try:
        with urllib.request.urlopen(r, timeout=timeout) as res:
            return res.status, res.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


class Node:
    def __init__(self, urls: Union[str, list[str], None] = None):
        self.urls = [urls] if isinstance(urls, str) else list(urls or PUBLIC_NODES)

    def call(self, method: str, params: Optional[list] = None) -> Any:
        last = "no node answered"
        for url in self.urls:
            for attempt in range(3):
                try:
                    status, raw = _request(url, {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or []})
                    if status == 429 or status >= 500:
                        last = f"the node answered {status}"
                        time.sleep(0.5 * 2**attempt)
                        continue
                    body = json.loads(raw)
                except (OSError, ValueError) as e:
                    last = str(e)
                    time.sleep(0.2 * 2**attempt)
                    continue
                if isinstance(body, dict) and "result" in body:
                    return body["result"]
                last = str(((body or {}).get("error") or {}).get("message", "the node refused the request"))[:300]
                break
        raise NodeError(last)

    def accounts(self, addresses: list[str], length: Optional[int] = None) -> list[Optional[dict]]:
        out: list = []
        for i in range(0, len(addresses), 100):
            part = addresses[i : i + 100]
            options: dict = {"encoding": "base64", "commitment": "confirmed"}
            if length is not None:
                options["dataSlice"] = {"offset": 0, "length": length}
            value = self.call("getMultipleAccounts", [part, options])["value"]
            if len(value) != len(part):
                raise NodeError("the node sent an unknown answer")
            out += value
        return out


@dataclass(frozen=True)
class AppCode:
    program: str
    slot: int
    authority: Optional[str]
    code_hash: str
    code: bytes = field(repr=False)


def _head(account: Optional[dict]) -> Optional[tuple[int, Optional[str], bytes]]:
    if not account or account["owner"] != UPGRADEABLE_LOADER:
        return None
    raw = base64.b64decode(account["data"][0])
    if len(raw) < 45 or raw[:4] != b"\x03\0\0\0" or raw[12] > 1:
        return None
    return int.from_bytes(raw[4:12], "little"), b58encode(raw[13:45]) if raw[12] else None, raw


@dataclass(frozen=True)
class Checked:
    approval: Approval
    state: AppState
    status: Status
    #: settings that are not the approved ones, with the value before and after
    changes: tuple[SettingChange, ...] = ()

    @property
    def message(self) -> str:
        return STATUS_TEXT[self.status]


@dataclass(frozen=True)
class Locked:
    transaction: bytes
    locked: list[str]
    not_locked: list[str]
    #: settings accounts the transaction checks
    settings: list[str] = field(default_factory=list)


class Clavis:
    """The lock. Approvals stay with you, in memory or in a clavis.lock file."""

    def __init__(self, node: Union[str, list[str], None] = None, store: Optional[Store] = None, api: Optional[str] = None):
        named = [u.strip() for u in os.environ.get("CLAVIS_NODE", "").split(",") if u.strip()]
        self.node = Node(node or named or None)
        self.store: Store = store or MemoryStore()
        self.api = Api(api or os.environ.get("CLAVIS_API") or API_ADDRESS)

    def _read(self, node: Node, program: str) -> AppCode:
        if not is_address(program):
            raise ValueError("That is not a Solana address.")
        found = _head(node.call("getAccountInfo", [program_data_address(program), {"encoding": "base64", "commitment": "confirmed"}])["value"])
        if not found:
            raise ValueError("There is no app with an upgrade loader at this address, so there is nothing to lock.")
        slot, authority, raw = found
        code = raw[45:].rstrip(b"\0")
        return AppCode(program, slot, authority, hashlib.sha256(code).hexdigest(), code)

    def look(self, program: str) -> AppCode:
        """Reads the code an app runs right now. With two or more nodes, two are asked and have to agree."""
        if len(self.node.urls) < 2:
            return self._read(self.node, program)
        a, b = (self._read(Node(u), program) for u in self.node.urls[:2])
        if (a.slot, a.code_hash, a.authority) != (b.slot, b.code_hash, b.authority):
            raise NodeError("Two Solana nodes gave different answers about this app. It may have changed a moment ago. Try again.")
        return a

    def approvals(self) -> list[Approval]:
        return [parse_approval(approval_json(a)) for a in self.store.read()]

    def approve(self, program: str, rule: Rule = Rule(), expires_at: Optional[int] = None, name: Optional[str] = None, seen: Optional[AppCode] = None, settings: Union[bool, ApprovedSettings, None] = None) -> Approval:
        """Approves an app as it is now. Call this only after a person has said yes, and pass what they were shown as `seen`.
        With `settings=True` its fees, limits, admin keys and price feeds are approved too, where they can be read. Left out, an app whose
        settings were approved before keeps that."""
        app = self.look(program)
        if seen and (seen.slot, seen.code_hash) != (app.slot, app.code_hash):
            raise ValueError("The app changed after it was shown. Look at it again before you approve it.")
        if settings is None:
            settings = any(a.program == program and a.settings for a in self.approvals())
        values = self.settings(program) if settings is True else settings or None
        a = Approval(program, app.slot, app.code_hash, app.authority, rule, int(time.time()), expires_at, clean_text(name, 60) if name else None, values)
        parse_approval(approval_json(a))
        self.store.write([x for x in self.approvals() if x.program != program] + [a])
        return a

    def settings(self, program: str) -> Optional[ApprovedSettings]:
        """The settings of an app as they are now. The engine says where they are, the values come from your node. None: it has none that can be read."""
        for _ in range(9):
            m = self.api.settings(program)
            if m["state"] != "reading":
                break
            time.sleep(2.5)
        else:
            raise ApiError("The settings of this app are still being read. Try again in a minute.")
        if m["state"] != "ready":
            return None
        types = [parse_settings_type(t) for t in m["types"]]
        listed = [a for a in m["accounts"] if is_address(a["address"]) and 0 <= a["type"] < len(types)][:64]
        found = []
        for a, raw in zip(listed, self.node.accounts([a["address"] for a in listed])):
            data = read_spans(types[a["type"]], base64.b64decode(raw["data"][0])) if raw and raw["owner"] == program else None
            if data is not None:
                found.append(SettingsAccount(a["address"], a["type"], data))
        return ApprovedSettings(tuple(types), tuple(found)) if found else None

    def _settings(self, apps: list[Approval], only: Optional[set[str]] = None) -> dict[str, tuple[SettingChange, ...]]:
        wanted = [(a, s) for a in apps if a.settings for s in a.settings.accounts if only is None or s.address in only]
        out: dict[str, tuple[SettingChange, ...]] = {}
        for (a, s), raw in zip(wanted, self.node.accounts([s.address for _, s in wanted]) if wanted else []):
            t = a.settings.types[s.type]  # type: ignore[union-attr]
            now = read_spans(t, base64.b64decode(raw["data"][0])) if raw and raw["owner"] == a.program else None
            out[a.program] = out.get(a.program, ()) + tuple(compare_settings(t, s.address, s.data, now))
        return out

    def remove(self, program: str) -> bool:
        old = self.approvals()
        new = [a for a in old if a.program != program]
        if len(new) != len(old):
            self.store.write(new)
        return len(new) != len(old)

    def states(self, programs: list[str]) -> dict[str, AppState]:
        out = {}
        for p, a in zip(programs, self.node.accounts([program_data_address(p) for p in programs], 45)):
            h = _head(a)
            out[p] = AppState(p, h[0], h[1], (a or {}).get("space")) if h else AppState(p, None, None)
        return out

    def _slot_ms(self, apps: list[Approval]) -> Optional[float]:
        if not any(a.rule.code == "wait" for a in apps):
            return None
        try:
            samples = self.node.call("getRecentPerformanceSamples", [10])
            slots = sum(s["numSlots"] for s in samples)
            return sum(s["samplePeriodSecs"] for s in samples) * 1000 / slots if slots else None
        except NodeError:
            return None

    def check(self) -> list[Checked]:
        """Compares every approval with the chain."""
        apps = self.approvals()
        if not apps:
            return []
        states, slot, ms = self.states([a.program for a in apps]), self.node.call("getSlot", [{"commitment": "confirmed"}]), self._slot_ms(apps)
        changes = self._settings(apps)
        return [Checked(a, states[a.program], compare_approval(a, states[a.program], slot, slot_ms=ms, settings_differ=bool(changes.get(a.program))), changes.get(a.program, ())) for a in apps]

    def lock(self, transaction: bytes, allow_unknown: bool = False) -> Locked:
        """
        Adds the lock to an unsigned transaction. Raises LockError with the reason when that is not possible.
        With solders: `VersionedTransaction.from_bytes(clavis.lock(bytes(tx)).transaction)`.
        """
        raw = bytes(transaction)
        try:
            tx = parse_transaction(raw)
        except ValueError as e:
            raise LockError("unreadable", f"This transaction could not be read: {e}.") from None
        tables = {}
        names = list(dict.fromkeys(t.table for t in tx.lookups))
        for name, account in zip(names, self.node.accounts(names) if names else []):
            data = base64.b64decode(account["data"][0]) if account else b""
            tables[name] = [b58encode(data[i : i + 32]) for i in range(56, len(data) - 31, 32)]
        listed = list(tx.accounts)
        for kind in ("writable", "readonly"):
            for t in tx.lookups:
                for i in getattr(t, kind):
                    if i >= len(tables[t.table]):
                        raise LockError("unreadable", "A lookup table of this transaction could not be read.")
                    listed.append(tables[t.table][i])
        listed = list(dict.fromkeys(listed))
        mine = {a.program: a for a in self.approvals() if a.program in listed}
        kinds = self.node.accounts(listed, 8)
        changes = self._settings(list(mine.values()), set(listed))
        # a settings account of the same kind that was never approved, such as a new fee tier
        fresh = {p for p, a in mine.items() if a.settings for name, k in zip(listed, kinds) if k and k["owner"] == p and name not in {s.address for s in a.settings.accounts} and base64.b64decode(k["data"][0]).hex() in {t.tag for t in a.settings.types}}
        apps = [p for p, a in zip(listed, kinds) if p in mine or (a and a["executable"] and a["owner"] not in _OLD_LOADERS)]
        states = self.states(apps)
        unknown = [p for p in apps if p not in mine and not (states[p].slot and states[p].authority is None)]
        ms = self._slot_ms(list(mine.values()))
        slot = self.node.call("getSlot", [{"commitment": "confirmed"}])
        bad = {p: s for p, a in mine.items() if (s := compare_approval(a, states[p], slot, slot_ms=ms, settings_differ=bool(changes.get(p)) or p in fresh)) not in ("same", "accepted")}
        if bad:
            raise LockError("changed", " ".join(f"{mine[p].name or p}: {STATUS_TEXT[s]}" for p, s in bad.items()), apps=bad)
        if unknown and not allow_unknown:
            raise LockError("not-approved", f"Not approved: {', '.join(unknown)}.", apps=unknown)
        locks: list[AppLock] = [lock_for(a, states[p], ms) for p, a in mine.items()]
        return Locked(lock_transaction(raw, locks, tables), list(mine), unknown, [s for k in locks for s, _ in k.settings if s in listed])


class Api:
    """The read API: what changed, in which app, with the evidence. The lock works without it."""

    def __init__(self, address: str = API_ADDRESS):
        self.address = address.rstrip("/")

    def get(self, path: str, **query: Any) -> Any:
        q = urllib.parse.urlencode({k: ",".join(v) if isinstance(v, (list, tuple)) else int(v) if isinstance(v, bool) else v for k, v in query.items() if v is not None})
        try:
            status, raw = _request(f"{self.address}{path}{'?' + q if q else ''}")
        except OSError as e:
            raise ApiError(f"The Clavis API at {self.address} did not answer. {e}", 0, "no-answer") from None
        try:
            body = json.loads(raw)
        except ValueError:
            body = None
        if status >= 400:
            error = (body or {}).get("error", {}) if isinstance(body, dict) else {}
            raise ApiError(error.get("message", f"The Clavis API answered {status}."), status, error.get("code", "failed"))
        return body

    def status(self) -> dict:
        return self.get("/v1/status")

    def app(self, program: str) -> dict:
        return self.get(f"/v1/apps/{urllib.parse.quote(program)}")

    def settings(self, program: str) -> dict:
        """Where the settings of an app are, and what the engine read there last."""
        return self.get(f"/v1/apps/{urllib.parse.quote(program)}/settings")

    def search(self, text: str) -> list[dict]:
        return self.get("/v1/search", q=text)["apps"]

    def feed(self, **query: Any) -> dict:
        """kinds, level, apps, used, compared, since, before, limit"""
        return self.get("/v1/feed", **query)

    def change(self, number: int) -> dict:
        return self.get(f"/v1/changes/{int(number)}")

    def compare(self, program: str, from_slot: int, to_slot: Optional[int] = None, wait_seconds: float = 0) -> Optional[dict]:
        end = time.time() + wait_seconds
        while True:
            r = self.get(f"/v1/apps/{urllib.parse.quote(program)}/compare", **{"from": from_slot, "to": to_slot})
            if not r.get("working"):
                return r
            if time.time() > end:
                return None
            time.sleep(3)

    def follow(self, apps: Optional[list[str]] = None, timeout: float = 60) -> Iterator[tuple[str, dict]]:
        """Gives (stage, event) for every change as it happens. Raises OSError when the line drops, so call it again in a loop."""
        r = urllib.request.Request(f"{self.address}/v1/stream{'?apps=' + ','.join(apps) if apps else ''}", headers={"accept": "text/event-stream"})
        with urllib.request.urlopen(r, timeout=timeout) as res:
            stage = None
            for line in res:
                text = line.decode().rstrip("\n")
                if text.startswith("event: "):
                    stage = text[7:]
                elif text.startswith("data: ") and stage:
                    yield stage, json.loads(text[6:])


class WebhookError(ValueError):
    pass


def read_webhook(body: Union[str, bytes], headers: Mapping[str, str], secret: str, tolerance_seconds: int = 300, now: Optional[float] = None) -> dict:
    """Checks that a message really came from Clavis and is not an old one sent again. `body` is the text exactly as it arrived."""
    raw = body.encode() if isinstance(body, str) else body
    low = {k.lower(): v for k, v in headers.items()}
    m = re.fullmatch(r"t=(\d{1,12}),v1=([0-9a-f]{64})", low.get("clavis-signature", ""))
    number = low.get("clavis-id")
    if not m or not number:
        raise WebhookError("The signature header is missing.")
    if abs((now if now is not None else time.time()) - int(m[1])) > tolerance_seconds:
        raise WebhookError("This message is too old.")
    want = hmac.new(secret.encode(), f"{m[1]}.{number}.".encode() + raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(want, m[2]):
        raise WebhookError("The signature is not right.")
    return json.loads(raw)


def with_lock(clavis: Clavis, sign: Callable[[bytes], Any], allow_unknown: bool = False) -> Callable[[bytes], Any]:
    """Wraps the function that signs. What it signs is locked first. When that is not possible it raises and nothing is signed."""
    return lambda transaction: sign(clavis.lock(transaction, allow_unknown).transaction)
