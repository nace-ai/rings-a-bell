# Instructions for a coding agent: run the Rings a Bell bench on this machine's pi sessions

Your job is to measure, on the user's own pi sessions, how well each memory method finds the past session a request
needs, and how well a pi agent answers with each. You report the user's numbers next to the ones in
[README.md](README.md). Do not change `src/` or `pi/` while measuring; that is the code under test.

## Before you start

1. **Ask the user** before any step that sends data out, and say what goes where:
   - Writing requests (step 2) sends excerpts of their sessions to OpenRouter (Claude Sonnet 5.5 by default).
   - Rings a Bell and `drex-cards` (step 3) send session cards and digest parts to `console.nace.ai` (Drex).
   - `vector-*` (step 3) sends digest chunks to OpenAI embeddings. Skip these two if the user says no.
   - Answering and judging (step 4) send requests, sessions read by the agent and answers to OpenRouter.
2. **Check the tools:** Node 22.18 or later (`node --version`), `pi` on PATH, `npm`.
3. **Check the keys** in the environment: `DREX_API_KEY` (a Nace key from https://console.nace.ai/dashboard, under
   API Keys), `OPENROUTER_API_KEY`, and `OPENAI_API_KEY` for the `vector-*` methods. The answering runs use pi's
   `openrouter/anthropic/claude-sonnet-5.5`: check that `pi --model openrouter/anthropic/claude-sonnet-5.5 -p hi` answers,
   or change `MODEL` in `e2e.ts` and say so in the report.
4. **Check the history is big enough:** count the user's session files of 20 KB or more (`find ~/.pi/agent/sessions
   -name '*.jsonl' -size +20k | wc -l`). Under about 200, intervals get wide; say so. The bench picks at most 180
   target sessions.
5. **Give the estimate** and get a yes. Ours, for 1,360 sessions: about $4 to write requests, $13 for the two Drex
   methods, under $1 for embeddings, about $50 for the three answering arms (most of it the agent model), cents for
   judges. About 3 hours, mostly waiting.

Data goes to `~/.cache/rings-a-bell-eval` (or `RAB_EVAL_DIR`). It quotes the user's sessions: never commit it, paste
it into an issue or PR, or upload it. Report numbers only.

## Steps

Run each step in the repo root. Long steps can resume: re-running one skips what is done.

0. `node bench/freeze.ts` copies the sessions (a clone where the disk allows, so it is quick) and pi's `auth.json`
   and `models.json`, which the answering runs need. It leaves out the session you are running in.
1. `sh bench/baselines/setup.sh` installs pi-sessions 0.25.1 and pi-hermes-memory 0.13.0 into the data folder and
   builds each one's own index over the frozen copy (about a minute for 1,400 sessions).
2. `node bench/queries.ts` writes two requests per target session (topic and detail), a reference answer, and the
   keyword query an agent would type. Spot-check 10 of them in `data/queries.jsonl` with the user: are they the kind
   of thing they would ask? About 10 minutes.
3. Locating, then the tables:
   ```bash
   node bench/locate.ts heldout hermes hermes-nl pi-sessions pi-sessions-nl vector-cards vector-chunks drex-cards rings-a-bell
   node bench/score.ts heldout
   ```
   The Drex methods take about 6 s a request over 1,400 sessions. They pace themselves to 1,000 Drex requests a
   minute; on a free Nace account (120 a minute, 8 at once) set `RAB_DREX_RPM=100`, which makes them slower.
4. Answering, one arm at a time (each starts pi in an empty folder with read-only tools):
   ```bash
   node bench/e2e.ts run raw 4
   node bench/e2e.ts run pi-sessions 4
   node bench/e2e.ts run rings-a-bell 2          # 1 on a free Nace account
   for a in raw pi-sessions rings-a-bell; do node bench/e2e.ts judge $a; node bench/e2e.ts judge $a google/gemini-3.6-flash; done
   node bench/e2e.ts report google/gemini-3.6-flash
   ```
   Runs that exit non-zero are retried on the next `run`. Check `data/e2e/<arm>.jsonl` for runs that hit the 5-minute
   limit or had no answer, and report how many.

## What to report

- The `score.ts` tables for all sessions (both kinds, topic, detail) and the paired differences it prints.
- The `e2e.ts report` output: correct answers by each judge, cost a request, time p50 / p90, and the paired
  differences with their intervals. Say plainly where an interval crosses zero.
- How many sessions, targets and requests; anything you changed (model, limits) and why.
- Next to each table, the number from [README.md](README.md), so the user sees where theirs differs.

Do not round a difference into a win when its interval crosses zero, and do not publish a number you did not
measure.
