# Rings a Bell

**Memory for pi that remembers where, not what.**

[The Bitter Lesson of Agent Memory](https://arxiv.org/abs/2610.29823) found that designed memory stops paying once
the model is strong. Mem0 and Zep decide what to keep before any question arrives. Their build cost more than a
whole full-context run, and a stronger reader could not recover what a weaker writer left out. Pi with Claude Opus
5.5, searching the raw record itself, scored 99% for less than half the cost of full context.

So Rings a Bell does the simplest thing. Your pi sessions stay the memory, raw: nothing is extracted, summarised by a
model or rewritten. Across hundreds of sessions the agent needs one thing it can't do quickly: knowing which session
to open. Drex reads a short card of every session, then the likeliest few in parts, and points to the sessions and
lines that matter. From there the agent reads the session itself.

An example of the flow:

```
you   ▸ what did we decide about the retry budget for the upload worker?
agent ▸ past_sessions("retry budget decision for the upload worker")
        🔔 1. p 0.97 · 2026-11-03 · ~/repo · 12 requests
              look first: digest lines 212–240 (raw L1840–L1902)
agent ▸ read …/2026-11-03…md  offset 212        ← the agent's own search from here
```

## Results

1,360 real pi sessions, 297 held-out requests written from 150 of them. Which method puts the session that holds
the answer first? Method, intervals and how to run it on your own sessions: [bench/](bench/README.md).

| Method | Right session first | In the top 5 | Time a lookup |
|---|---|---|---|
| [pi-hermes-memory](https://www.npmjs.com/package/pi-hermes-memory) `session_search` | 12% | 19% | 8 ms |
| [pi-sessions](https://www.npmjs.com/package/pi-sessions) `session_search` (BM25)¹ | 35% | 43% | 4.0 s |
| Embeddings over every session, in chunks | 58% | 81% | 28 ms once the request is embedded |
| **Rings a Bell** | **73%** | **86%** | 5.3 s, about $0.02 |

¹ Given the request as written. Given the keyword query an agent would type: 22% and 32%, in 0.3 s.

A pi agent (Claude Sonnet 5.5, read-only tools) answering 99 of those requests, judged by GPT-6 Luna and by Gemini
3.6 Flash. Each request told the agent to answer from its earlier sessions; how often it calls `past_sessions`
unprompted is not measured yet.

| With the agent | Correct (judge 1 / judge 2) | Cost a request | Time p50 / p90 |
|---|---|---|---|
| Searching the raw files itself | 72 / 84 | $0.19 | 24 s / 64 s |
| pi-sessions | 75 / 88 | $0.22 | 22 s / 69 s |
| **Rings a Bell** | **79 / 90** | **$0.08** | **15 s / 27 s** |

## Quick start

1. Sign in at [console.nace.ai/dashboard](https://console.nace.ai/dashboard) and create a key under **API Keys**.
   New accounts get $5 of credit.
2. Install and set the key:

```bash
pi install git:github.com/nace-ai/rings-a-bell
export DREX_API_KEY=nace_sk_...
```

Rings a Bell needs pi 0.80.4 or later (tested on 1.9.1 and 1.10.0). At the next start, every session you already
have is indexed in the background, with no model calls (1,360 sessions took 7 s). Then ask about earlier work, or
let the agent decide when to look.

## How it works

1. **The ledger.** Reading each session file once, Rings a Bell writes two files to `~/.pi/agent/rings-a-bell/`.
   Thinking, tool output (failed or not) and extension state are dropped, and secrets of known shapes are redacted
   (see [Data](#data)).
   - **The card** (about 700 characters): dates, directory, the requests, files edited, the latest compaction
     summary and the last answer. Drex reads it.
   - **The digest**: the session as text, one line per request, answer and tool call. Each line starts with its
     line number in the raw `.jsonl`, so the agent can open any tool call's full output.
2. **When it is built.** At startup, for every session not in the ledger or changed since. Then the current session
   again after it sits idle for a minute, and when it closes. `/rings-a-bell` builds everything now. A session you
   delete from pi is deleted from the ledger too.
3. **Recall.** The agent decides when it needs earlier work and calls `past_sessions` with what it needs, in words.
   - Drex answers one question per card, 64 cards a request, in parallel: could this session hold what the request
     needs?
   - Then it reads the 8 likeliest sessions in parts of about 2,000 characters.
   - A session scores the better of its card and its best part. Up to 5 sessions above p 0.5 come back, each with
     the digest lines to read first.
   - `scope` is `project` by default: sessions started in this directory or below it, and nothing else. With no
     earlier session here, nothing is sent.
   - `scope: "all"` searches every project, and only with your yes: pi asks once a session, and
     `RINGS_A_BELL_ALL_PROJECTS=1` allows it always. Without a UI or the variable, it searches this project only.
4. **Then the agent.** It reads the digest or the raw file with its own tools. If the sessions it was pointed to
   don't have the answer, the tool says how to search every session itself.

## Cost and limits

- A lookup over 1,360 sessions reads about 510,000 Drex input tokens (about $0.02) in 5 s (p90 7 s). A project
  holds fewer sessions, so it costs less. Every card in scope is read on each lookup, so cost grows with your
  history.
- In the second stage, only the first 80,000 characters of a long session are read.
- Drex's free tier allows 120 requests a minute. A lookup over 1,360 sessions takes up to 27.

## Data

The ledger is built and kept on your machine, in `~/.pi/agent/rings-a-bell`. A lookup sends this to Drex at
`console.nace.ai`:

- **The request** the agent wrote, the current directory and today's date.
- **The card of every session in scope**: dates, directory, the opening of your requests (600 characters in all),
  paths of files edited, 250 characters of the latest compaction summary and 200 of the last answer.
- **Parts of the 8 likeliest digests**, up to 80,000 characters a session: your requests, the agent's answers,
  compaction summaries, and one line per tool call. That line holds the tool's name, the first 200 characters of its
  command, path or arguments, whether it succeeded, and its size.

Never sent: thinking, tool output (failed or not), images, extension state, and sessions outside the scope.

Limits:

- The agent's answers and pi's compaction summaries go as written, and they can quote tool output or anything else
  from a session.
- Redaction works on known shapes only: `Bearer` tokens, `sk-`, `nace_sk_`, GitHub, Slack, Google and AWS key
  formats, JWTs, private key blocks, passwords in URLs, and `password=`, `token:` or `api_key=` style assignments. A
  secret written any other way, such as a password in a sentence, goes as written.

Delete `~/.pi/agent/rings-a-bell` to remove the ledger; it is rebuilt at the next start. Ledgers built before 0.2.0
quoted the first 160 characters of failed tool output, and are rebuilt at the first start after updating.

## Drex

Drex is Nace's decision model: a question and a state in, calibrated probabilities out. Drex Max v2 tied for second
on the Artificial Analysis Decision Index at launch ([post](https://x.com/ArtificialAnlys/status/2132500597731676480))
and is fifth of 39 today (18 Dec 2026).

For questions or support, reach out in the Nace Discord: https://discord.com/invite/nace-ai

X: https://x.com/NaceAI

LinkedIn: https://www.linkedin.com/company/nace-ai/
