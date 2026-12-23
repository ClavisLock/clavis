# clavis-sdk for Python

A lock for Solana apps. Only runs the code you approved.

```bash
pip install "git+https://github.com/ClavisLock/clavis.git#subdirectory=packages/python"
```

```python
from clavis_sdk import Clavis, FileStore, LockError

clavis = Clavis(store=FileStore("clavis.lock"))

# after a person has said yes
clavis.approve("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", name="Jupiter")

try:
    sign(clavis.lock(transaction).transaction)
except LockError as error:
    print(error.code, error)
```

If the code of an approved app changes, the locked transaction fails and nothing in it happens.

Python 3.10 or newer, no other packages. It shares `clavis.lock` with the JavaScript tools and makes the same bytes.

MIT. You use it at your own risk.
