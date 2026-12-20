# Bench: how Rings a Bell was measured

Two questions, on one person's real pi sessions:

1. **Locating.** Given a request that needs earlier work, does the method put the session that holds it first?
2. **Answering.** Does a pi agent with the method answer the request correctly, and at what cost?

The numbers below come from one person's sessions, which stay private. The scripts here rebuild the whole pipeline
on yours: see [Run it on your own sessions](#run-it-on-your-own-sessions).

## Data

- **Haystack.** Every pi session on the machine on 18 Dec 2026: 1,360 sessions, 2.4 GB of `.jsonl`, copied once
  (`freeze.ts`) so nothing written during the bench can leak in.
- **Requests.** 180 target sessions, sampled with a fixed seed from the 1,149 that are 20 KB or more and were not run
  from a temporary directory. For each target, a writer model (Claude Sonnet 5.5) wrote two requests a user might make
  in a new session days later, plus a reference answer:
  - **topic:** a request that needs the session's main work (continue it, reuse it, recall its outcome). The writer
    saw the session's start, its latest summary and its end.
  - **detail:** a request for one specific fact stated in a window taken at a random point between 15% and 85% of
    the session. This is the hard case: a decision, cause, number or command buried in the middle.

  The writer read a neutral rendering of the raw session (requests, answers, tool calls and output), not the cards or
  digests that Rings a Bell builds. It was told to write from memory: name the project, not copy paths, IDs or
  phrases. 357 of the 360 requests came back usable.
- **Keyword queries.** The keyword tools were also given the query an agent would type into them. A separate call
  wrote it from the request alone, without seeing the session.
- **Split.** The first sixth of the targets (30, so 60 requests) were a probe set, used to build and tune. Every number below comes
  from the other **150 targets (297 requests)**. Settings chosen on the probe set: 64 cards a Drex request (16, 32 and
  64 were within noise), a second stage over the top 8 sessions (16 found no more at twice the cost), parts of 2,000
  characters, at most 40 a session (reading whole long sessions cost 5 times the tokens), and a session's score as the
  better of its card and its best part.
- **Relevant.** The target session. Another session that also holds the answer counts as a miss for every method, so
  the numbers are a lower bound.

## Methods

| Method | What ranks the sessions |
|---|---|
| `hermes` | [pi-hermes-memory](https://www.npmjs.com/package/pi-hermes-memory) 0.13.0 `session_search` (default legacy variant), its own code and index: SQLite FTS5 over messages, newest first, 20 results at most. Keyword query. |
| `pi-sessions` | [pi-sessions](https://www.npmjs.com/package/pi-sessions) 0.25.1 `session_search`, its own code and index: SQLite FTS5 BM25 over 384,657 chunks (requests, answers, commands, tool output), weighted by source, plus recency. Keyword query; `-nl` is the request as written. |
| `vector-cards` | OpenAI `text-embedding-3-small` over Rings a Bell's cards. |
| `vector-chunks` | The same embeddings over every session's digest in 2,000-character chunks (26,786 chunks); a session's best chunk decides its place. |
| `drex-cards` | Drex reads every card once (stage 1 only). |
| `rings-a-bell` | The `past_sessions` tool's own code path (`src/locate.ts`): stage 1, then Drex reads the top 8 sessions' digests in parts. |

The two pi extensions were installed from npm into `~/.cache/rings-a-bell-eval/baselines` and run through their own
indexers and search functions (`baselines/`), against the frozen haystack.

All Rings a Bell numbers are from version 0.2.0, whose digests leave out failed tool output.

## Results: locating

297 held-out requests, ranked among all 1,360 sessions. 95% bootstrap intervals over requests.

| Method | hit@1 | hit@3 | hit@5 | MRR@10 | Latency p50 |
|---|---|---|---|---|---|
| `hermes` | 0.121 | 0.158 | 0.185 (0.14–0.23) | 0.146 | 8 ms |
| `pi-sessions` | 0.219 | 0.276 | 0.316 (0.27–0.37) | 0.258 | 278 ms |
| `pi-sessions-nl` | 0.347 | 0.428 | 0.428 (0.37–0.48) | 0.386 | 4.0 s |
| `vector-cards` | 0.475 | 0.582 | 0.657 (0.60–0.71) | 0.548 | 2 ms + embedding |
| `vector-chunks` | 0.582 | 0.754 | 0.805 (0.76–0.85) | 0.678 | 28 ms + embedding |
| `drex-cards` | 0.663 | 0.791 | 0.842 (0.80–0.88) | 0.737 | 2.8 s |
| **`rings-a-bell`** | **0.734** | **0.845** | **0.859 (0.82–0.90)** | **0.790** | 5.3 s (p90 6.8 s) |

By request kind (hit@1): topic 0.839 for Rings a Bell against 0.658 for `vector-chunks` and 0.409 for
`pi-sessions-nl`; detail 0.628 against 0.507 and 0.284.

Paired against `vector-chunks`, the strongest baseline: hit@1 +0.152 (0.094 to 0.215), hit@5 +0.054 (0.010 to 0.101).
The second stage adds hit@1 +0.071 (0.040 to 0.108) over `drex-cards`, mostly on detail requests (0.514 to 0.628).

Within the target's own project (what `past_sessions` searches by default), hit@1 is 0.768 for Rings a Bell, 0.670
for `vector-chunks` and 0.444 for `pi-sessions-nl`.

A lookup over all 1,360 sessions read about 510,000 Drex input tokens (p50), about $0.02.

## Results: answering

99 held-out requests: both requests of 50 held-out targets drawn with a fixed seed (one had only one). The agent is
pi with Claude Sonnet 5.5, started in an empty directory with read-only tools (`read`, `grep`, `find`, `ls`) and told
where its sessions are. The arms differ only in the memory tool:

- `raw`: none. The agent searches the session files itself, as in the paper.
- `pi-sessions`: its `session_search` and `session_recall`. Recall runs its own model; that cost is counted.
- `rings-a-bell`: `past_sessions`, with `RINGS_A_BELL_ALL_PROJECTS=1` (the agent starts in an empty directory, so
  only scope `all` has sessions). Drex's cost is counted.

GPT-6 Luna judged each answer against the reference answer. Gemini 3.6 Flash judged them again; the two agreed on 87%
to 89% of answers.

| Arm | Correct (GPT-6 Luna) | Correct (Gemini 3.6 Flash) | Cost a request | Time p50 / p90 | Agent tokens p50 |
|---|---|---|---|---|---|
| `raw` | 72 (64–82%) | 84 | $0.193 | 24 s / 64 s | 170k |
| `pi-sessions` | 75 (67–84%) | 88 | $0.222 | 22 s / 69 s | 134k |
| **`rings-a-bell`** | **79 (72–87%)** | **90** | **$0.084** | **15 s / 27 s** | **42k** |

Paired against `raw`: +7.1 points (−2.0 to 16.2) with GPT-6 Luna and +6.1 (−1.0 to 13.1) with Gemini 3.6 Flash.
Against `pi-sessions`: +4.0 (−4.0 to 12.1) and +2.0 (−6.1 to 10.1). Every interval crosses zero, so no accuracy gain
is shown. The cost cut is clear: $0.109 less a request than `raw` (0.074 to 0.150), 44% of its cost, and 38% of
`pi-sessions`'. Drex was $0.020 of Rings a Bell's $0.084.

## Limits

- One person's sessions, mostly in a few repositories. Requests and reference answers were written by a model.
- A fact that changed later (a PR merged after the target session) can make a correct, newer answer count as wrong.
- `vector-*` needs an embeddings key and its index; `hermes` and `pi-sessions` are run as shipped, with their
  defaults. Other settings may do better.
- Drex's rate limits shape the design: 64 cards a request keeps a lookup over 1,360 sessions to 22 requests, inside a
  free account's 120 a minute.

## Run it on your own sessions

Everything here is reusable: none of our sessions ship with the repo, and none are needed. Point a coding agent at
[AGENTS.md](AGENTS.md) and it will freeze your pi sessions, write requests from them, run every method and report your
numbers. By hand:

```bash
node bench/freeze.ts                          # 0. frozen copy of your pi sessions
sh bench/baselines/setup.sh                   # 1. pi-sessions and pi-hermes-memory, with their own indexes
node bench/queries.ts                         # 2. requests and reference answers, fixed seed
node bench/locate.ts heldout hermes pi-sessions pi-sessions-nl vector-cards vector-chunks drex-cards rings-a-bell
node bench/score.ts heldout                   # 3. the locating tables
node bench/e2e.ts run raw 4                   # 4. the answering runs, one arm at a time
node bench/e2e.ts run pi-sessions 4
node bench/e2e.ts run rings-a-bell 2
node bench/e2e.ts judge raw                   #    and so on for each arm, then a second judge:
node bench/e2e.ts judge raw google/gemini-3.6-flash
node bench/e2e.ts report google/gemini-3.6-flash
```

Data goes to `~/.cache/rings-a-bell-eval`, or `RAB_EVAL_DIR`. It quotes your sessions: keep it to yourself.
