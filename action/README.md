# GitHub check

Holds `clavis.lock` against Solana. It fails when an app no longer runs the code you approved, and lists every approval a pull request changes.

```yaml
name: Clavis
on:
  pull_request:
  schedule:
    - cron: '17 6 * * *'
permissions:
  contents: read
jobs:
  lock:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: ClavisLock/clavis/action@main
```

From another repository use the address of this repository followed by `/action` and a version. All settings are in [action.yml](action.yml).
