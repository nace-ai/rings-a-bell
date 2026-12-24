<a href="https://nace.ai"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/nace-ai/rings-a-bell/main/docs/assets/rings-a-bell-hero-dark.gif">
  <img src="https://raw.githubusercontent.com/nace-ai/rings-a-bell/main/docs/assets/rings-a-bell-hero-light.gif" alt="Rings a Bell, by Nace.AI: the simplest memory there is. A request comes in: what did we decide about the retry budget for the upload worker? Every past pi session has one card, built without a model. Drex reads every card: the cards that share the request's words (upload page CSS, retry button copy, worker pool sizing) stay cold, and two light up: S3 timeouts on ingest and backoff follow-up. Drex then reads the likeliest session in parts, and a bell rings over S3 timeouts on ingest, p 0.97, with raw lines L1840 to L1902 to read first. From there the agent reads the raw session itself. The sessions, scores and lines are illustrative.">
</picture></a>

[![Discord: nace-ai](https://img.shields.io/badge/-nace--ai-0c9c78?labelColor=12120f&style=flat-square&logo=discord&logoColor=white)](https://discord.com/invite/nace-ai)
[![X: @NaceAI](https://img.shields.io/badge/-%40NaceAI-0c9c78?labelColor=12120f&style=flat-square&logo=x&logoColor=white)](https://x.com/NaceAI)
[![LinkedIn: Nace AI](https://img.shields.io/badge/-Nace_AI-0c9c78?labelColor=12120f&style=flat-square&logo=data:image/svg%2Bxml;base64,PHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BTGlua2VkSW48L3RpdGxlPjxwYXRoIGZpbGw9IndoaXRlIiBkPSJNMjAuNDQ3IDIwLjQ1MmgtMy41NTR2LTUuNTY5YzAtMS4zMjgtLjAyNy0zLjAzNy0xLjg1Mi0zLjAzNy0xLjg1MyAwLTIuMTM2IDEuNDQ1LTIuMTM2IDIuOTM5djUuNjY3SDkuMzUxVjloMy40MTR2MS41NjFoLjA0NmMuNDc3LS45IDEuNjM3LTEuODUgMy4zNy0xLjg1IDMuNjAxIDAgNC4yNjcgMi4zNyA0LjI2NyA1LjQ1NXY2LjI4NnpNNS4zMzcgNy40MzNjLTEuMTQ0IDAtMi4wNjMtLjkyNi0yLjA2My0yLjA2NSAwLTEuMTM4LjkyLTIuMDYzIDIuMDYzLTIuMDYzIDEuMTQgMCAyLjA2NC45MjUgMi4wNjQgMi4wNjMgMCAxLjEzOS0uOTI1IDIuMDY1LTIuMDY0IDIuMDY1em0xLjc4MiAxMy4wMTlIMy41NTVWOWgzLjU2NHYxMS40NTJ6TTIyLjIyNSAwSDEuNzcxQy43OTIgMCAwIC43NzQgMCAxLjcyOXYyMC41NDJDMCAyMy4yMjcuNzkyIDI0IDEuNzcxIDI0aDIwLjQ1MUMyMy4yIDI0IDI0IDIzLjIyNyAyNCAyMi4yNzFWMS43MjlDMjQgLjc3NCAyMy4yIDAgMjIuMjIyIDBoLjAwM3oiLz48L3N2Zz4%3D)](https://www.linkedin.com/company/nace-ai/)

[Why so simple](#why-so-simple) · [Results](#results) · [Quick start](#quick-start) · [How it works](#how-it-works) ·
[Data](#data) · [Run it on your own sessions](bench/AGENTS.md) ·
[pi package page](https://pi.dev/packages/@nace-ai/rings-a-bell)

# The simplest memory there is

**No extracted facts. No knowledge graph. No vector store. No model writing notes about you.**

Your [pi](https://pi.dev) sessions already are the memory: every request, answer and command is in them, word for
word. Rings a Bell writes no memory of its own. When your agent needs earlier work, Drex points it to the sessions
and lines that hold it, and the agent reads them itself.

**It finds the right past session more often than every other approach we tested:**
[pi-sessions](https://www.npmjs.com/package/pi-sessions) (BM25 keyword search),
[pi-hermes-memory](https://www.npmjs.com/package/pi-hermes-memory) (SQLite full-text search) and embeddings over
every session. Among 1,360 real pi sessions it ranked the right one first 73% of the time; the best of the others
managed 58%. With it, a pi agent answered questions about earlier work for less than half of what the same agent
spent searching its session files itself. The numbers and how they were measured are in [Results](#results).

**Try it on your own sessions.** The whole experiment runs on your machine, over your own pi sessions; none of ours are
needed. Point your coding agent at [`bench/AGENTS.md`](bench/AGENTS.md): it checks your keys, asks before anything leaves
your machine, runs every approach and reports your numbers next to ours.

## Why so simple

[MemoryTax: The Bitter Lesson of Agent Memory](https://arxiv.org/abs/2610.29823) tested what designed memory is worth
once the model is strong. Mem0 and Zep decide what to keep before any question arrives. Their build cost more than a
whole full-context run, and a stronger reader could not recover what a weaker writer left out. Pi with Claude Opus
5.5, searching the raw record itself, scored 99% for less than half the cost of full context. Its conclusion: a
strong model may need less designed memory, and better tools for searching the raw record.

So Rings a Bell keeps the raw record and builds nothing a model has to write. It gives the agent the one thing it
can't do quickly across hundreds of sessions: knowing which one to open.

- **Nothing is written by a model.** Each session gets a card and a digest, cut from the session itself in one pass
  (1,360 sessions in 7 s). The only summaries in them are pi's own compaction summaries, already in the session.
- **Drex only points.** It reads every card, then the likeliest sessions in parts, and returns the sessions and the
  lines to read first.
- **The agent does the rest.** It reads the session with its own tools. No writer stands between it and the record,
  so none caps what a stronger model can find there.

An example of the flow:

```
you   ▸ what did we decide about the retry budget for the upload worker?
agent ▸ past_sessions("retry budget decision for the upload worker")
        🔔 1. p 0.97 · 2026-11-03 · ~/repo · S3 timeouts on ingest
              look first: digest lines 212–240 (raw L1840–L1902)
agent ▸ read …/2026-11-03…md  offset 212        ← the agent's own search from here
```

## Results

1,360 real pi sessions, 297 held-out requests written from 150 of them. Method, intervals and how to run it on your
own sessions: [bench/](bench/README.md).

**Finding the right session.** Which method ranks the session that holds the answer first?

| Method | Right session first | In the top 5 | Time a lookup |
|---|---|---|---|
| [pi-hermes-memory](https://www.npmjs.com/package/pi-hermes-memory) `session_search` | 12% | 19% | 8 ms |
| [pi-sessions](https://www.npmjs.com/package/pi-sessions) `session_search` (BM25)¹ | 35% | 43% | 4.0 s |
| Embeddings over every session, in chunks | 58% | 81% | 28 ms once the request is embedded |
| **Rings a Bell** | **73%** | **86%** | 5.3 s, about $0.02 |

¹ Given the request as written. Given the keyword query an agent would type: 22% and 32%, in 0.3 s.

**Answering.** A pi agent (Claude Sonnet 5.5, read-only tools) answered 99 of those requests, judged by GPT-6 Luna
and by Gemini 3.6 Flash. Each request told the agent to answer from its earlier sessions; how often it calls `past_sessions`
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
pi install npm:@nace-ai/rings-a-bell
export DREX_API_KEY=nace_sk_...
```

It is listed in the pi package gallery: [@nace-ai/rings-a-bell](https://pi.dev/packages/@nace-ai/rings-a-bell).

To follow `main` instead of releases: `pi install git:github.com/nace-ai/rings-a-bell`.

Rings a Bell needs pi 0.80.4 or later (tested on 1.9.1 and 1.10.0). At the next start, every session you already
have is indexed in the background, with no model calls. Then ask about earlier work, or let the agent decide when to
look.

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

Drex is Nace's decision model: a question and a state in, calibrated probabilities out. It is the #1 decision model in
the world right now: Drex Max v2.5, the model behind `drex-latest`, is first of 42 on the
[Artificial Analysis Decision Index](https://artificialanalysis.ai/evaluations/artificial-analysis-decision-index) (24 Dec 2026).

## Support

For questions or support, reach out in the Nace Discord: https://discord.com/invite/nace-ai

X: https://x.com/NaceAI

LinkedIn: https://www.linkedin.com/company/nace-ai/

[![Discord: join the chat](https://img.shields.io/badge/Discord-join_the_chat-0c9c78?labelColor=12120f&style=for-the-badge&logo=discord&logoColor=white)](https://discord.com/invite/nace-ai)
[![Follow @NaceAI on X](https://img.shields.io/badge/Follow-%40NaceAI-0c9c78?labelColor=12120f&style=for-the-badge&logo=x&logoColor=white)](https://x.com/NaceAI)
[![Follow Nace AI on LinkedIn](https://img.shields.io/badge/Follow-Nace_AI-0c9c78?labelColor=12120f&style=for-the-badge&logo=data:image/svg%2Bxml;base64,PHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BTGlua2VkSW48L3RpdGxlPjxwYXRoIGZpbGw9IndoaXRlIiBkPSJNMjAuNDQ3IDIwLjQ1MmgtMy41NTR2LTUuNTY5YzAtMS4zMjgtLjAyNy0zLjAzNy0xLjg1Mi0zLjAzNy0xLjg1MyAwLTIuMTM2IDEuNDQ1LTIuMTM2IDIuOTM5djUuNjY3SDkuMzUxVjloMy40MTR2MS41NjFoLjA0NmMuNDc3LS45IDEuNjM3LTEuODUgMy4zNy0xLjg1IDMuNjAxIDAgNC4yNjcgMi4zNyA0LjI2NyA1LjQ1NXY2LjI4NnpNNS4zMzcgNy40MzNjLTEuMTQ0IDAtMi4wNjMtLjkyNi0yLjA2My0yLjA2NSAwLTEuMTM4LjkyLTIuMDYzIDIuMDYzLTIuMDYzIDEuMTQgMCAyLjA2NC45MjUgMi4wNjQgMi4wNjMgMCAxLjEzOS0uOTI1IDIuMDY1LTIuMDY0IDIuMDY1em0xLjc4MiAxMy4wMTlIMy41NTVWOWgzLjU2NHYxMS40NTJ6TTIyLjIyNSAwSDEuNzcxQy43OTIgMCAwIC43NzQgMCAxLjcyOXYyMC41NDJDMCAyMy4yMjcuNzkyIDI0IDEuNzcxIDI0aDIwLjQ1MUMyMy4yIDI0IDI0IDIzLjIyNyAyNCAyMi4yNzFWMS43MjlDMjQgLjc3NCAyMy4yIDAgMjIuMjIyIDBoLjAwM3oiLz48L3N2Zz4%3D)](https://www.linkedin.com/company/nace-ai/)

## License

MIT. See [LICENSE](LICENSE).
