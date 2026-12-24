"""Addresses, hashes and byte reading. No other package is needed."""
from __future__ import annotations

import hashlib
import re
import struct
import unicodedata
from functools import lru_cache

_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
_INDEX = {c: i for i, c in enumerate(_ALPHABET)}

UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111"
LIGHTHOUSE = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95"
COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111"


def b58encode(raw: bytes) -> str:
    n = int.from_bytes(raw, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = _ALPHABET[r] + out
    return "1" * (len(raw) - len(raw.lstrip(b"\0"))) + out


def b58decode(text: str) -> bytes:
    n = 0
    for c in text:
        if c not in _INDEX:
            raise ValueError("not base58")
        n = n * 58 + _INDEX[c]
    zeros = len(text) - len(text.lstrip("1"))
    return b"\0" * zeros + n.to_bytes((n.bit_length() + 7) // 8, "big")


def is_address(text: object) -> bool:
    """True for the base58 text of exactly 32 bytes, written the one normal way."""
    if not isinstance(text, str) or not 32 <= len(text) <= 44:
        return False
    try:
        raw = b58decode(text)
    except ValueError:
        return False
    return len(raw) == 32 and b58encode(raw) == text


def address_bytes(address: str) -> bytes:
    if not is_address(address):
        raise ValueError(f"not a Solana address: {str(address)[:60]}")
    return b58decode(address)


_P = 2**255 - 19
_D = (-121665 * pow(121666, _P - 2, _P)) % _P


def on_curve(raw: bytes) -> bool:
    y = (int.from_bytes(raw, "little") & ((1 << 255) - 1)) % _P
    u, v = (y * y - 1) % _P, (_D * y * y + 1) % _P
    x2 = u * pow(v, _P - 2, _P) % _P
    if x2 == 0:
        return not raw[31] & 128
    return pow(x2, (_P - 1) // 2, _P) == 1


def find_program_address(seeds: list[bytes], program: str) -> tuple[str, int]:
    tail = address_bytes(program) + b"ProgramDerivedAddress"
    for bump in range(255, -1, -1):
        h = hashlib.sha256(b"".join(seeds) + bytes([bump]) + tail).digest()
        if not on_curve(h):
            return b58encode(h), bump
    raise ValueError("no program address")


@lru_cache(maxsize=5000)
def program_data_address(program: str) -> str:
    """The account that holds an app's code, its deploy slot and its upgrade key."""
    return find_program_address([address_bytes(program)], UPGRADEABLE_LOADER)[0]


class Reader:
    """Reader with bounds checks, for bytes that come from outside."""

    def __init__(self, raw: bytes):
        self.raw, self.at = raw, 0

    @property
    def left(self) -> int:
        return len(self.raw) - self.at

    def take(self, n: int) -> bytes:
        if n < 0 or n > self.left:
            raise ValueError("transaction bytes end too early")
        self.at += n
        return self.raw[self.at - n : self.at]

    def u8(self) -> int:
        return self.take(1)[0]

    def u16(self) -> int:
        return struct.unpack("<H", self.take(2))[0]

    def u32(self) -> int:
        return struct.unpack("<I", self.take(4))[0]

    def u64(self) -> int:
        return struct.unpack("<Q", self.take(8))[0]

    def short(self) -> int:
        value = 0
        for i in range(3):
            b = self.u8()
            value |= (b & 127) << (7 * i)
            if not b & 128:
                if i and b == 0:
                    raise ValueError("length is not in its shortest form")
                if value > 0xFFFF:
                    raise ValueError("length too large")
                return value
        raise ValueError("length too large")


def short_length(n: int) -> bytes:
    if not 0 <= n <= 0xFFFF:
        raise ValueError("length too large")
    out = bytearray()
    while True:
        b = n & 127
        n >>= 7
        out.append(b | 128 if n else b)
        if not n:
            return bytes(out)


_HIDDEN = re.compile("[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]")


def clean_text(text: str, most: int) -> str:
    """Text from chain or people without control, direction or invisible characters."""
    return re.sub(r"\s+", " ", _HIDDEN.sub(" ", unicodedata.normalize("NFC", text))).strip()[:most]
