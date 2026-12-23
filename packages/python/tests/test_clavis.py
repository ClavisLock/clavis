import base64
import hashlib
import hmac
import json
import subprocess
import threading
from pathlib import Path

import pytest

import clavis_sdk as c
from clavis_sdk.lock import UNSET

HERE = Path(__file__).parent
EXPECTED = json.loads((HERE / "expected.json").read_text())
ENGINE = HERE.parents[2] / "engine"


def to_lock(o):
    return c.AppLock(o["program"], o.get("slot"), o["authority"] if "authority" in o else UNSET, o.get("notBeforeSlot"), o.get("notAfter"), o.get("size"))


def test_addresses_match_the_javascript_package():
    for program, data in EXPECTED["addresses"]:
        assert c.program_data_address(program) == data


def test_real_transactions_survive_reading_and_writing():
    for t in EXPECTED["transactions"]:
        raw = base64.b64decode(t["tx"])
        assert c.serialize_transaction(c.parse_transaction(raw)) == raw


def test_locks_are_the_same_bytes_as_in_javascript():
    done = 0
    for t in EXPECTED["transactions"]:
        locks = [to_lock(o) for o in t["locks"]]
        if "sha256" in t:
            out = c.lock_transaction(base64.b64decode(t["tx"]), locks)
            assert (len(out), hashlib.sha256(out).hexdigest()) == (t["size"], t["sha256"])
            assert c.lock_transaction(out, locks) == out
            done += 1
        else:
            with pytest.raises(c.LockError) as e:
                c.lock_transaction(base64.b64decode(t["tx"]), locks)
            assert e.value.code == t["code"]
            assert getattr(e.value, "missing_bytes", None) == t.get("missing")
    assert done > 40


def test_the_lock_file_is_the_same_file():
    assert c.write_lock_file(c.parse_lock_file(EXPECTED["lockFile"])) == EXPECTED["lockFile"]


def test_broken_files_and_transactions_are_refused():
    good = json.loads(EXPECTED["lockFile"])
    for change in (lambda a: a.update(extra=1), lambda a: a.update(slot=True), lambda a: a.update(slot=0), lambda a: a.update(codeHash="AB" * 32), lambda a: a.pop("authority"), lambda a: a["rule"].update(code="none"), lambda a: a["rule"].update(waitSeconds=5), lambda a: a.update(program="x")):
        o = json.loads(json.dumps(good))
        change(o["apps"][0])
        with pytest.raises(c.ApprovalError):
            c.parse_lock_file(json.dumps(o))
    with pytest.raises(c.ApprovalError):
        c.parse_lock_file(json.dumps({"clavis": 1, "apps": [good["apps"][0]] * 2}))
    raw = base64.b64decode(EXPECTED["transactions"][1]["tx"])
    for n in range(0, len(raw), 7):
        with pytest.raises(c.TransactionFormatError):
            c.parse_transaction(raw[:n])


def test_webhooks():
    body = '{"id":"e1","type":"key"}'
    mac = hmac.new(b"secret", f"1800000000.e1.{body}".encode(), hashlib.sha256).hexdigest()
    headers = {"Clavis-Id": "e1", "Clavis-Signature": f"t=1800000000,v1={mac}"}
    assert c.read_webhook(body, headers, "secret", now=1800000005)["type"] == "key"
    for args in ((body, headers, "other"), (body + " ", headers, "secret"), (body, {}, "secret")):
        with pytest.raises(c.WebhookError):
            c.read_webhook(*args, now=1800000005)
    with pytest.raises(c.WebhookError):
        c.read_webhook(body, headers, "secret", now=1800009999)


@pytest.fixture()
def stack():
    p = subprocess.Popen(["node", "--import", "tsx", "test/stack-server.ts"], cwd=ENGINE, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env={**__import__("os").environ, "CLAVIS_QUIET": "1"})

    def ask(line):
        p.stdin.write(line + "\n")
        p.stdin.flush()
        return json.loads(p.stdout.readline())

    info = json.loads(p.stdout.readline())
    info["ask"] = ask
    yield info
    p.stdin.close()
    p.wait(timeout=20)


def test_from_approval_to_a_stopped_transaction(stack, tmp_path):
    lock = c.Clavis(node=stack["node"], api=stack["api"], store=c.FileStore(str(tmp_path / "clavis.lock")))
    raw = base64.b64decode(stack["transaction"])
    with pytest.raises(c.LockError) as e:
        lock.lock(raw)
    assert e.value.code == "not-approved" and e.value.apps == [stack["app"]]
    lock.approve(stack["app"], name="Memo")
    r = lock.lock(raw)
    assert r.locked == [stack["app"]] and stack["ask"]("run " + base64.b64encode(r.transaction).decode()) == {"ok": True}
    both = base64.b64decode(stack["both"])
    assert lock.lock(both, allow_unknown=True).not_locked == [stack["second"]]
    seen = []
    ready = threading.Event()

    def listen():
        for stage, event in lock.api.follow([stack["app"]]):
            seen.append((stage, event["kind"]))
            if stage == "ready":
                ready.set()
                return

    threading.Thread(target=listen, daemon=True).start()
    __import__("time").sleep(0.5)
    shown = lock.look(stack["app"])
    stack["ask"]("swap")
    assert ready.wait(20) and seen[0] == ("seen", "change")
    assert stack["ask"]("run " + base64.b64encode(r.transaction).decode()) == {"ok": False}
    assert [x.status for x in lock.check()] == ["changed"]
    with pytest.raises(c.LockError) as e:
        lock.lock(raw)
    assert e.value.code == "changed"
    with pytest.raises(ValueError, match="changed after it was shown"):
        lock.approve(stack["app"], seen=shown)
    assert lock.api.compare(stack["app"], shown.slot, wait_seconds=10)["explanation"]["sentences"]
    assert lock.api.feed(kinds=["change"], apps=[stack["app"]])["events"][0]["app"]["program"] == stack["app"]
    lock.approve(stack["app"])
    signed = c.with_lock(lock, lambda t: t)(raw)
    assert stack["ask"]("run " + base64.b64encode(signed).decode()) == {"ok": True}
    with pytest.raises(c.ApiError, match="no app"):
        lock.api.app("11111111111111111111111111111112")
