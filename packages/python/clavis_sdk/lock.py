"""Puts the checks into a transaction. Works on the bytes, so it fits every Solana library."""
from __future__ import annotations

import copy
import struct
from dataclasses import dataclass
from typing import Any, Optional

from ._bytes import COMPUTE_BUDGET, LIGHTHOUSE, address_bytes, program_data_address
from .approvals import Approval, AppState, slots_for_wait
from .transaction import SIZE_LIMIT, Instruction, Transaction, parse_transaction, serialize_transaction

UNSET: Any = object()
MAX_ACCOUNTS = 64
MAX_INSTRUCTIONS = 64


@dataclass(frozen=True)
class AppLock:
    program: str
    slot: Optional[int] = None
    #: UNSET means the key is not checked, None means nobody may hold it
    authority: Any = UNSET
    not_before_slot: Optional[int] = None
    not_after: Optional[int] = None
    size: Optional[int] = None


class LockError(Exception):
    """Why no lock could be added. `code` is one of the codes in the docs."""

    def __init__(self, code: str, message: str, **more: Any):
        super().__init__(message)
        self.code = code
        self.__dict__.update(more)


def lock_for(a: Approval, state: Optional[AppState] = None, slot_ms: Optional[float] = None) -> AppLock:
    """The version always comes from the approval. `state` only names the newer version for the wait rule, and the chain checks its age."""
    if state and state.program != a.program:
        raise ValueError("state belongs to another app")
    slot = None if a.rule.code == "any" else a.slot
    not_before = None
    if a.rule.code == "wait" and state and state.slot and state.slot > a.slot:
        slot = state.slot
        not_before = state.slot + slots_for_wait(a.rule.wait_seconds or 0, slot_ms)
    return AppLock(a.program, slot, a.authority if a.rule.key else UNSET, not_before, a.expires_at, state.size if state else None)


def program_data_check(slot: Optional[int], authority: Any) -> bytes:
    parts = []
    if slot is not None:
        parts.append(b"\x03\x01" + struct.pack("<Q", slot) + b"\0")
    if authority is not UNSET:
        parts.append(b"\x03\0\0\0" if authority is None else b"\x03\0\x01" + address_bytes(authority) + b"\0")
    if not parts:
        raise ValueError("a lock must check the code or the key")
    return b"\x0d\0" + parts[0] if len(parts) == 1 else b"\x0e\0" + bytes([len(parts)]) + b"".join(parts)


def _account_at(tx: Transaction, i: int, tables: dict[str, list[str]]) -> Optional[str]:
    if i < len(tx.accounts):
        return tx.accounts[i]
    i -= len(tx.accounts)
    for kind in ("writable", "readonly"):
        for t in tx.lookups:
            part = getattr(t, kind)
            if i < len(part):
                content = tables.get(t.table, [])
                return content[part[i]] if part[i] < len(content) else None
            i -= len(part)
    return None


def lock_transaction(raw: bytes, locks: list[AppLock], tables: Optional[dict[str, list[str]]] = None) -> bytes:
    """Returns the transaction with every check in it, or raises LockError. There is no half locked transaction."""
    try:
        tx = parse_transaction(raw)
    except ValueError as e:
        raise LockError("unreadable", f"This transaction could not be read: {e}.") from None
    if not locks:
        raise LockError("nothing-to-lock", "There is nothing to lock.")
    apps: list[AppLock] = []
    for k in locks:
        if not any((k.program, k.slot, k.authority) == (o.program, o.slot, o.authority) for o in apps):
            apps.append(k)
    wanted: list[tuple[Optional[str], bytes]] = [(program_data_address(k.program), program_data_check(k.slot, k.authority)) for k in apps]
    before = [k.not_before_slot for k in locks if k.not_before_slot is not None]
    after = [k.not_after for k in locks if k.not_after is not None]
    if before:
        wanted.append((None, b"\x0f\0\0" + struct.pack("<Q", max(before)) + b"\x04"))
    if after:
        wanted.append((None, b"\x0f\0\x04" + struct.pack("<q", min(after)) + b"\x05"))

    there = [i for i in tx.instructions if tx.accounts[i.program] == LIGHTHOUSE]
    missing = [(a, d) for a, d in wanted if not any(i.data == d and (a is None or (len(i.accounts) == 1 and _account_at(tx, i.accounts[0], tables or {}) == a)) for i in there)]
    if not missing:
        return bytes(raw)
    if tx.signed:
        raise LockError("already-signed", "Somebody signed this transaction already, so nothing can be added to it.")

    new = copy.deepcopy(tx)
    add = [a for a in dict.fromkeys([LIGHTHOUSE, *(a for a, _ in missing if a)]) if a not in tx.accounts]
    old = len(tx.accounts)
    new.accounts += add
    new.readonly_others += len(add)
    for i in new.instructions:
        i.accounts = [x + len(add) if x >= old else x for x in i.accounts]
    where = new.accounts.index(LIGHTHOUSE)
    new.instructions += [Instruction(where, [new.accounts.index(a)] if a else [], d) for a, d in missing]

    clocks = sum(1 for a, _ in missing if a is None)
    _raise_limits(new, (len(missing) - clocks) * 2500 + clocks * 1500, sum((k.size if k.size is not None else 10_485_760) + 128 for k in apps) + 500_000)
    if len(new.accounts) + sum(len(t.writable) + len(t.readonly) for t in new.lookups) > MAX_ACCOUNTS:
        raise LockError("too-many", f"The lock would need more than {MAX_ACCOUNTS} accounts.", what="accounts")
    if len(new.instructions) > MAX_INSTRUCTIONS:
        raise LockError("too-many", f"The lock would need more than {MAX_INSTRUCTIONS} instructions.", what="instructions")
    out = serialize_transaction(new)
    limit = SIZE_LIMIT[new.version]
    if len(out) > limit:
        raise LockError("too-big", f"The lock needs {len(out) - limit} bytes more than this transaction has room for.", missing_bytes=len(out) - limit)
    return out


def _raise_limits(tx: Transaction, compute: int, loaded: int) -> None:
    if tx.version == 1:
        for name, more, most in (("compute_unit_limit", compute, 1_400_000), ("loaded_data_limit", loaded, 67_108_864)):
            if name in tx.config:
                tx.config[name] = min(most, tx.config[name] + more)
        return
    for i in tx.instructions:
        if tx.accounts[i.program] != COMPUTE_BUDGET or len(i.data) != 5 or i.data[0] not in (2, 4):
            continue
        value = struct.unpack("<I", i.data[1:])[0]
        new = min(1_400_000, value + compute) if i.data[0] == 2 else min(67_108_864, value + loaded)
        i.data = i.data[:1] + struct.pack("<I", max(value, new))
