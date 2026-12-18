# Rings a Bell

**Memory for pi that remembers where, not what.**

Your pi sessions already are the memory: every request, answer and tool call is in `~/.pi/agent/sessions`. Rings a
Bell adds no notes, facts or graph on top. It keeps one short card per session, built without a model, and a
`past_sessions` tool. When the agent needs earlier work, Drex reads the cards and names the few sessions that matter.
The agent then searches those sessions itself.

This follows [MemoryTax: The Bitter Lesson of Agent Memory](https://arxiv.org/abs/2610.29823): with a strong model,
designed memory costs more and caps what can be recalled, while an agent searching the raw record does best. The
missing piece across hundreds of sessions is knowing which one to search. That is the only decision Drex makes.

## Install

```bash
pi install git:github.com/nace-ai/rings-a-bell   # not published yet; for now: pi -e ./pi/index.ts
export DREX_API_KEY=nace_sk_...                  # sign in at https://console.nace.ai/dashboard, API Keys
```

## How it works

1. **The ledger.** For each session file, `~/.pi/agent/rings-a-bell/<session>.json` holds where the raw file is and
   its card, and `<session>.md` holds its digest. Both are built by reading the file once: thinking, tool output and
   extension state are dropped, secrets are redacted.
   - **Card:** dates, directory, the requests, files edited, the latest compaction summary and the last answer, about
     700 characters. This is what Drex reads.
   - **Digest:** the session as text, one line per request, answer and tool call, each with its line number in the raw
     `.jsonl`. This is what the agent greps.
2. **When it is built.** At startup, every session not yet in the ledger or changed since is built, so sessions from
   before the install are indexed on first run. The current session is rebuilt after it sits idle for a minute and
   when it closes. `/rings-a-bell` builds everything now. A session deleted from pi is deleted from the ledger too.
3. **Recall.** The agent decides when it needs earlier work and calls `past_sessions` with what it needs, in words.
   Drex answers one yes/no question per card, 16 cards a request, in parallel, and the tool returns the sessions above
   p 0.5 (at most 5) with their card, digest path and raw path. `scope` is `project` (this directory and below, the
   default) or `all`.

## Measured on one machine

1,361 pi sessions, 2.55 GB of `.jsonl`, 18 Dec 2026.

| | |
|---|---|
| Build every card and digest | 7.4 s, no model calls; ledger 59 MB |
| Check the ledger when nothing changed | 43 ms |
| Recall in one project (47 to 56 sessions) | 0.5 to 0.9 s, 15k to 18k Drex input tokens |
| Recall across all 1,361 sessions | 3.4 s, 388k Drex input tokens |

Questions per request matter: on the same cards, with 512 questions a request the right session fell from p 0.99 to
0.47 and took 8.6 s; with 16 a request it stayed at p 0.99 and took 1.9 s.

## Data

At recall, the cards of the sessions in scope are sent to `console.nace.ai`: snippets of your requests, file names
and the last answer. Thinking and tool output are not. Digests stay on your machine. Delete
`~/.pi/agent/rings-a-bell` to remove the ledger; it is rebuilt at the next start.
