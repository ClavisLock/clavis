"""Settings of an app: numbers and addresses its team can change without new code. The same rules as in the JavaScript package."""
from __future__ import annotations

import base64
import binascii
import re
import struct
from dataclasses import dataclass
from typing import Any, Optional

from ._bytes import b58encode, clean_text, is_address

KINDS = ("fee", "limit", "switch", "admin", "price")
SIZES = {"bool": 1, "u8": 1, "i8": 1, "u16": 2, "i16": 2, "u32": 4, "i32": 4, "f32": 4, "u64": 8, "i64": 8, "f64": 8, "u128": 16, "i128": 16, "u256": 32, "i256": 32, "pubkey": 32}
MAX_TYPES, MAX_ACCOUNTS, MAX_FIELDS, MAX_SPANS, MAX_DATA = 12, 64, 64, 8, 4096
_FAR = 10_000_000


@dataclass(frozen=True)
class SettingField:
    name: str
    kind: str
    at: int
    type: str


@dataclass(frozen=True)
class SettingsType:
    """One kind of account that holds settings. `spans` are the parts of it that are compared."""

    name: str
    tag: str
    fields: tuple[SettingField, ...]
    spans: tuple[tuple[int, int], ...]


@dataclass(frozen=True)
class SettingsAccount:
    address: str
    type: int
    #: what the spans held when the settings were approved, one after another
    data: bytes


@dataclass(frozen=True)
class ApprovedSettings:
    types: tuple[SettingsType, ...]
    accounts: tuple[SettingsAccount, ...]


@dataclass(frozen=True)
class SettingChange:
    account: str
    of: str
    name: str
    kind: Optional[str]
    type: str
    before: Optional[str]
    after: Optional[str]


def _whole(n: Any, most: int) -> bool:
    return isinstance(n, int) and not isinstance(n, bool) and 0 <= n <= most


def _object(x: Any, names: tuple[str, ...], what: str) -> dict:
    if not isinstance(x, dict):
        raise ValueError(f"{what} must be an object")
    for k in x:
        if k not in names:
            raise ValueError(f'unknown field "{what}.{str(k)[:40]}"')
    return x


def _list(x: Any, most: int, what: str) -> list:
    if not isinstance(x, list) or len(x) > most:
        raise ValueError(f"{what} must be a list of at most {most}")
    return x


def parse_settings_type(x: Any) -> SettingsType:
    t = _object(x, ("name", "tag", "fields", "spans"), "a settings type")
    if not isinstance(t.get("name"), str) or not 0 < len(t["name"]) <= 60:
        raise ValueError("the name of a settings type must be short text")
    if not isinstance(t.get("tag"), str) or not re.fullmatch("[0-9a-f]{16}", t["tag"]):
        raise ValueError("the tag of a settings type must be eight bytes in hex")
    end, spans = 8, []
    for s in _list(t.get("spans"), MAX_SPANS, "spans"):
        if not isinstance(s, list) or len(s) != 2 or not _whole(s[0], _FAR) or not _whole(s[1], MAX_DATA) or s[1] < 1 or s[0] < end:
            raise ValueError("the spans of a settings type must follow each other")
        end = s[0] + s[1]
        spans.append((s[0], s[1]))
    if not spans or sum(n for _, n in spans) > MAX_DATA:
        raise ValueError(f"a settings type compares between 1 and {MAX_DATA} bytes")
    fields = []
    for f in _list(t.get("fields"), MAX_FIELDS, "fields"):
        _object(f, ("name", "kind", "at", "type"), "a setting")
        if not isinstance(f.get("name"), str) or not 0 < len(f["name"]) <= 80:
            raise ValueError("the name of a setting must be short text")
        if f.get("kind") not in KINDS:
            raise ValueError("unknown kind of setting")
        size = SIZES.get(f["type"], 0) if isinstance(f.get("type"), str) else 0
        if not size or not _whole(f.get("at"), _FAR) or not any(at <= f["at"] and f["at"] + size <= at + n for at, n in spans):
            raise ValueError("a setting lies outside of what is compared")
        fields.append(SettingField(clean_text(f["name"], 80), f["kind"], f["at"], f["type"]))
    if not fields:
        raise ValueError("a settings type without settings")
    return SettingsType(clean_text(t["name"], 60), t["tag"], tuple(fields), tuple(spans))


def parse_settings(x: Any) -> ApprovedSettings:
    s = _object(x, ("types", "accounts"), "settings")
    types = [parse_settings_type(t) for t in _list(s.get("types"), MAX_TYPES, "settings.types")]
    accounts: list[SettingsAccount] = []
    for a in _list(s.get("accounts"), MAX_ACCOUNTS, "settings.accounts"):
        _object(a, ("address", "type", "data"), "a settings account")
        if not is_address(a.get("address")) or any(o.address == a["address"] for o in accounts):
            raise ValueError("a settings account must be an address that is listed once")
        if not _whole(a.get("type"), len(types) - 1):
            raise ValueError("a settings account names a type that is not listed")
        text = a.get("data")
        if not isinstance(text, str) or len(text) > MAX_DATA * 2 or not re.fullmatch("[A-Za-z0-9+/]*={0,2}", text):
            raise ValueError("the copy of a settings account must be base64")
        try:
            data = base64.b64decode(text, validate=True)
        except binascii.Error:
            raise ValueError("the copy of a settings account must be base64") from None
        if len(data) != sum(n for _, n in types[a["type"]].spans):
            raise ValueError("the copy of a settings account has another length than its type")
        accounts.append(SettingsAccount(a["address"], a["type"], data))
    if not types or not accounts:
        raise ValueError("settings without an account")
    return ApprovedSettings(tuple(types), tuple(accounts))


def settings_json(s: ApprovedSettings) -> dict:
    return {
        "types": [{"name": t.name, "tag": t.tag, "fields": [{"name": f.name, "kind": f.kind, "at": f.at, "type": f.type} for f in t.fields], "spans": [list(x) for x in t.spans]} for t in s.types],
        "accounts": [{"address": a.address, "type": a.type, "data": base64.b64encode(a.data).decode()} for a in s.accounts],
    }


def read_spans(t: SettingsType, account: bytes) -> Optional[bytes]:
    """The compared parts of an account, one after another. None when the account is not of this type any more."""
    if account[:8].hex() != t.tag or len(account) < sum(t.spans[-1]):
        return None
    return b"".join(account[at : at + n] for at, n in t.spans)


def setting_value(t: SettingsType, f: SettingField, spans: bytes) -> str:
    before = 0
    for at, n in t.spans:
        if at <= f.at < at + n:
            b = spans[before + f.at - at :][: SIZES[f.type]]
            break
        before += n
    else:
        raise ValueError("a setting lies outside of what is compared")
    if f.type == "pubkey":
        return b58encode(b)
    if f.type == "bool":
        return "true" if b[0] else "false"
    if f.type[0] == "f":
        return repr(struct.unpack("<f" if len(b) == 4 else "<d", b)[0])
    return str(int.from_bytes(b, "little", signed=f.type[0] == "i"))


def compare_settings(t: SettingsType, account: str, approved: bytes, now: Optional[bytes]) -> list[SettingChange]:
    """What is different between an approved copy and the account now. `now` is None when the account is gone or became something else."""
    if now == approved:
        return []
    if now is None:
        return [SettingChange(account, t.name, "", None, "", None, None)]
    out = [SettingChange(account, t.name, f.name, f.kind, f.type, a, b) for f in t.fields if (a := setting_value(t, f, approved)) != (b := setting_value(t, f, now))]
    # something between the named settings
    return out or [SettingChange(account, t.name, "", None, "", "", "")]


_ROUNDS = (0x1, 0x8082, 0x800000000000808A, 0x8000000080008000, 0x808B, 0x80000001, 0x8000000080008081, 0x8000000000008009, 0x8A, 0x88, 0x80008009, 0x8000000A, 0x8000808B, 0x800000000000008B, 0x8000000000008089, 0x8000000000008003, 0x8000000000008002, 0x8000000000000080, 0x800A, 0x800000008000000A, 0x8000000080008081, 0x8000000000008080, 0x80000001, 0x8000000080008008)
_MASK = 2**64 - 1


def _turn(x: int, n: int) -> int:
    return ((x << n) | (x >> (64 - n))) & _MASK if n else x


def keccak_256(data: bytes) -> bytes:
    """The hash Solana programs use. Python only comes with SHA-3, which fills up the last block in another way."""
    rate = 136
    data = bytes(data) + b"\x01" + b"\0" * (-(len(data) + 1) % rate)
    data = data[:-1] + bytes([data[-1] | 0x80])
    a = [0] * 25
    for start in range(0, len(data), rate):
        for i, lane in enumerate(struct.unpack_from("<17Q", data, start)):
            a[i] ^= lane
        for constant in _ROUNDS:
            c = [a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20] for x in range(5)]
            d = [c[x - 1] ^ _turn(c[(x + 1) % 5], 1) for x in range(5)]
            a = [a[i] ^ d[i % 5] for i in range(25)]
            x, y, lane = 1, 0, a[1]
            for t in range(24):
                x, y = y, (2 * x + 3 * y) % 5
                lane, a[x + 5 * y] = a[x + 5 * y], _turn(lane, (t + 1) * (t + 2) // 2 % 64)
            for r in range(0, 25, 5):
                row = a[r : r + 5]
                for i in range(5):
                    a[r + i] = row[i] ^ (~row[(i + 1) % 5] & _MASK & row[(i + 2) % 5])
            a[0] ^= constant
    return struct.pack("<4Q", *a[:4])


def _compact(n: int) -> bytes:
    out = bytearray()
    while True:
        n, low = n >> 7, n & 127
        out.append(low | (128 if n else 0))
        if not n:
            return bytes(out)


def account_check(spans: list[tuple[int, bytes]]) -> list[bytes]:
    """Lighthouse data that compares parts of an account. Short parts are written out, long ones as their hash, whichever is smaller."""
    if not spans:
        raise ValueError("nothing to check")
    written, hashed = [], []
    for at, data in spans:
        plain = _compact(at) + b"\x0b" + _compact(len(data)) + data + b"\0"
        short = b"\x08" + keccak_256(data) + _compact(at) + _compact(len(data))
        (written.append(plain) if len(plain) <= len(short) else hashed.append(short))
    out = []
    for one, many, parts in ((2, 3, written), (5, 6, hashed)):
        if parts:
            out.append(bytes([one, 0]) + parts[0] if len(parts) == 1 else bytes([many, 0, len(parts)]) + b"".join(parts))
    return out


def checks_for(s: ApprovedSettings) -> list[tuple[str, list[tuple[int, bytes]]]]:
    out = []
    for a in s.accounts:
        at, spans = 0, []
        for start, n in s.types[a.type].spans:
            spans.append((start, a.data[at : at + n]))
            at += n
        out.append((a.address, spans))
    return out
