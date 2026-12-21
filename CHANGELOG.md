# Changelog

## [0.2.0] - 2026-12-20

- Project scope stays in the project. `past_sessions` reads only sessions started in the current directory or below
  it; with none, it returns no matches and sends nothing to Drex.
- Searching every project (`scope: "all"`) needs your yes: pi asks once a session, and
  `RINGS_A_BELL_ALL_PROJECTS=1` allows it always. Without a UI or the variable, only this project is searched.
- Digests no longer quote failed tool output; a failed call keeps its raw line and size. Ledgers built by 0.1.0 are
  rebuilt at the first start.
- Redaction also covers AWS, Slack, Google and fine-grained GitHub keys, JWTs, private key blocks and passwords in
  URLs. The README's Data section lists what a lookup sends.

## [0.1.0] - 2026-12-18

- First release: the `past_sessions` tool, the ledger of cards and digests built without a model, Drex reading every
  card and then the likeliest sessions in parts, and `bench/` to measure it on your own sessions.
