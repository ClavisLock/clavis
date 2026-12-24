# Python

```bash
pip install "git+https://github.com/ClavisLock/clavis.git#subdirectory=packages/python"
```

Python 3.10 or newer. It needs no other package. It reads and writes the same `clavis.lock` as the JavaScript tools, and it makes the same bytes.

```python
from clavis_sdk import Clavis, FileStore, LockError, Rule

clavis = Clavis(store=FileStore("clavis.lock"))

app = clavis.look("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4")
print(app.slot, app.code_hash, app.authority)

# after a person has said yes
clavis.approve(app.program, rule=Rule("exact", key=True), name="Jupiter", seen=app)

try:
    locked = clavis.lock(transaction)
    sign(locked.transaction)
except LockError as error:
    print(error.code, error)
```

`approve(..., settings=True)` also approves its fees, limits, admin keys and price feeds. More about the [settings lock](/docs/settings).

`transaction` is the unsigned transaction as bytes. With `solders` that is `bytes(tx)`, and `VersionedTransaction.from_bytes(locked.transaction)` takes it back.

```python
from clavis_sdk import Clavis

clavis = Clavis()
for event in clavis.api.feed(kinds=["change"], limit=5)["events"]:
    print(event["app"]["name"] or event["app"]["program"], event["headline"])
```
