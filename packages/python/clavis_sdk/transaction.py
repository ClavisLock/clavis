"""Reads and writes Solana transactions of every version."""
from __future__ import annotations

import struct
from dataclasses import dataclass, field
from typing import Literal, Union

from ._bytes import Reader, address_bytes, b58encode, short_length

Version = Union[Literal["legacy"], Literal[0], Literal[1]]
SIZE_LIMIT: dict = {"legacy": 1232, 0: 1232, 1: 4096}


class TransactionFormatError(ValueError):
    pass


@dataclass
class Instruction:
    program: int
    accounts: list[int]
    data: bytes


@dataclass
class TableLookup:
    table: str
    writable: list[int]
    readonly: list[int]


@dataclass
class Transaction:
    version: Version
    signatures: list[bytes]
    signer_count: int
    readonly_signers: int
    readonly_others: int
    accounts: list[str]
    blockhash: str
    instructions: list[Instruction]
    lookups: list[TableLookup] = field(default_factory=list)
    #: priority_fee, compute_unit_limit, loaded_data_limit, heap_size of a version 1 transaction
    config: dict[str, int] = field(default_factory=dict)

    @property
    def signed(self) -> bool:
        return any(any(s) for s in self.signatures)


def parse_transaction(raw: bytes) -> Transaction:
    raw = bytes(raw)
    try:
        if not raw:
            raise ValueError("empty transaction")
        return _parse_v1(raw) if raw[0] & 128 else _parse_old(raw)
    except TransactionFormatError:
        raise
    except ValueError as e:
        raise TransactionFormatError(str(e)) from None


def _check(tx: Transaction, total: int) -> None:
    n = len(tx.accounts)
    if not 1 <= tx.signer_count <= n:
        raise ValueError("signer count is wrong")
    if tx.readonly_signers >= tx.signer_count:
        raise ValueError("the fee payer must be writable")
    if tx.readonly_others > n - tx.signer_count:
        raise ValueError("read only count is wrong")
    if len(set(tx.accounts)) != n:
        raise ValueError("an account is listed twice")
    for i in tx.instructions:
        if i.program == 0 or i.program >= n:
            raise ValueError("an instruction points to a missing app")
        if any(a >= total for a in i.accounts):
            raise ValueError("an instruction points to a missing account")


def _parse_old(raw: bytes) -> Transaction:
    r = Reader(raw)
    signatures = [r.take(64) for _ in range(r.short())]
    version: Version = "legacy"
    first = r.u8()
    if first & 128:
        if first != 128:
            raise ValueError(f"transaction version {first & 127} is not supported here")
        version, first = 0, r.u8()
    ro_signers, ro_others = r.u8(), r.u8()
    accounts = [b58encode(r.take(32)) for _ in range(r.short())]
    blockhash = b58encode(r.take(32))
    instructions = [Instruction(r.u8(), list(r.take(r.short())), r.take(r.short())) for _ in range(r.short())]
    lookups = [TableLookup(b58encode(r.take(32)), list(r.take(r.short())), list(r.take(r.short()))) for _ in range(r.short())] if version == 0 else []
    if r.left:
        raise ValueError("unexpected bytes after the transaction")
    tx = Transaction(version, signatures, first, ro_signers, ro_others, accounts, blockhash, instructions, lookups)
    if first != len(signatures):
        raise ValueError("number of signatures does not match the message")
    _check(tx, len(accounts) + sum(len(t.writable) + len(t.readonly) for t in lookups))
    return tx


_CONFIG = (("compute_unit_limit", 4), ("loaded_data_limit", 8), ("heap_size", 16))


def _parse_v1(raw: bytes) -> Transaction:
    r = Reader(raw)
    version = r.u8() & 127
    if version != 1:
        raise ValueError(f"transaction version {version} is not supported")
    signers, ro_signers, ro_others, mask = r.u8(), r.u8(), r.u8(), r.u32()
    if mask & ~31:
        raise ValueError("unknown setting in a v1 transaction")
    if mask & 3 not in (0, 3):
        raise ValueError("v1 priority fee setting is broken")
    blockhash = b58encode(r.take(32))
    n_ix, n_accounts = r.u8(), r.u8()
    accounts = [b58encode(r.take(32)) for _ in range(n_accounts)]
    config: dict[str, int] = {}
    if mask & 3:
        config["priority_fee"] = r.u64()
    for name, bit in _CONFIG:
        if mask & bit:
            config[name] = r.u32()
    heads = [(r.u8(), r.u8(), r.u16()) for _ in range(n_ix)]
    instructions = [Instruction(p, list(r.take(a)), r.take(d)) for p, a, d in heads]
    signatures = [r.take(64) for _ in range(signers)]
    if r.left:
        raise ValueError("unexpected bytes after the transaction")
    tx = Transaction(1, signatures, signers, ro_signers, ro_others, accounts, blockhash, instructions, [], config)
    _check(tx, len(accounts))
    return tx


def serialize_message(tx: Transaction) -> bytes:
    """The bytes that signers sign."""
    keys = b"".join(address_bytes(a) for a in tx.accounts)
    try:
        if tx.version == 1:
            c = tx.config
            mask = (3 if "priority_fee" in c else 0) | sum(bit for name, bit in _CONFIG if name in c)
            out = bytes([129, tx.signer_count, tx.readonly_signers, tx.readonly_others]) + struct.pack("<I", mask) + address_bytes(tx.blockhash) + bytes([len(tx.instructions), len(tx.accounts)]) + keys
            if "priority_fee" in c:
                out += struct.pack("<Q", c["priority_fee"])
            out += b"".join(struct.pack("<I", c[name]) for name, _ in _CONFIG if name in c)
            out += b"".join(struct.pack("<BBH", i.program, len(i.accounts), len(i.data)) for i in tx.instructions)
            return out + b"".join(bytes(i.accounts) + i.data for i in tx.instructions)
        out = (b"\x80" if tx.version == 0 else b"") + bytes([tx.signer_count, tx.readonly_signers, tx.readonly_others]) + short_length(len(tx.accounts)) + keys + address_bytes(tx.blockhash) + short_length(len(tx.instructions))
        for i in tx.instructions:
            out += bytes([i.program]) + short_length(len(i.accounts)) + bytes(i.accounts) + short_length(len(i.data)) + i.data
        if tx.version == 0:
            out += short_length(len(tx.lookups))
            for t in tx.lookups:
                out += address_bytes(t.table) + short_length(len(t.writable)) + bytes(t.writable) + short_length(len(t.readonly)) + bytes(t.readonly)
        return out
    except (struct.error, ValueError) as e:
        raise TransactionFormatError(f"too many accounts or instructions: {e}") from None


def serialize_transaction(tx: Transaction) -> bytes:
    message, signatures = serialize_message(tx), b"".join(tx.signatures)
    return message + signatures if tx.version == 1 else short_length(len(tx.signatures)) + signatures + message
