/** Step 1: sample target sessions from the frozen haystack and write two requests for each, fixed before any method
 * runs. A writer model reads a neutral rendering of the raw session (tool output included, truncated), not the card
 * or the digest. A separate call, which never sees the session, turns each request into the keyword query an agent
 * would type into a search tool.
 * Usage: node bench/queries.ts */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessions } from '../src/ledger.ts';
import { appendJsonl, chat, DATA, pool, readJsonl, rng, SESSIONS, usage } from './common.ts';

const WRITER = 'anthropic/claude-sonnet-5.5';
const TARGETS = 180; // fewer if the haystack has fewer candidates
const PROBE = 1 / 6; // share of targets whose requests are used to build and tune; the rest are held out
const OUT = join(DATA, 'queries.jsonl');

const textOf = (c: any): string => typeof c === 'string' ? c
  : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('\n') : '';

/** The raw session as numbered blocks: requests, answers, tool calls and their output (cut to 400 characters). */
export function render(path: string): { blocks: string[]; header: any } {
  const blocks: string[] = [];
  let header: any;
  readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
    if (!line || line.startsWith('{"type":"custom')) return;
    let e: any;
    try { e = JSON.parse(line); } catch { return; }
    const n = `L${i + 1}`;
    if (e.type === 'session') header = e;
    else if (e.type === 'compaction') blocks.push(`${n} [summary] ${String(e.summary).slice(0, 1500)}`);
    else if (e.type === 'message') {
      const m = e.message;
      if (m.role === 'user') blocks.push(`${n} USER: ${textOf(m.content).slice(0, 2000)}`);
      else if (m.role === 'assistant') {
        const t = textOf(m.content);
        if (t.trim()) blocks.push(`${n} ASSISTANT: ${t.slice(0, 2000)}`);
        for (const b of m.content ?? []) if (b?.type === 'toolCall') blocks.push(`${n} TOOL CALL ${b.name}: ${JSON.stringify(b.arguments).slice(0, 400)}`);
      } else if (m.role === 'toolResult') blocks.push(`${n} TOOL OUTPUT: ${textOf(m.content).slice(0, 400)}`);
    }
  });
  return { blocks, header };
}

const fit = (blocks: string[], from: number, chars: number) => {
  const out: string[] = [];
  let size = 0;
  for (let i = from; i < blocks.length && size < chars; i++) { out.push(blocks[i]); size += blocks[i].length; }
  return out.join('\n');
};

const RULES = `Rules:
- Write it as the user would, from memory, in one or two sentences, as a message to a coding agent in a NEW session some days later. Name the project, tool or topic the way a person remembers it, but do not copy distinctive phrases, file paths, IDs, numbers or URLs from the session.
- Do not mention "the session", "the transcript" or "the excerpt". "We" and "last time" are fine.
- It must be specific enough that this session, not just any session in the same project, is the one needed.`;

const SYSTEM = 'You write evaluation questions for a memory tool for a coding agent. The tool must find, among hundreds of past coding-agent sessions, the session that holds what a new request needs. Return only JSON.';

async function topic(blocks: string[], header: any) {
  const summaries = blocks.filter((b) => b.includes(' [summary] '));
  const text = `START:\n${fit(blocks, 0, 5000)}\n\n${summaries.length ? `LATEST SUMMARY:\n${summaries.at(-1)}\n\n` : ''}END:\n${fit(blocks, Math.max(0, blocks.length - 6), 1500)}`;
  return chat(WRITER, SYSTEM, `Below are parts of one past coding-agent session from ${header.timestamp.slice(0, 10)}, working directory ${header.cwd}.

Write the request a user might make that needs this session's work: to continue it, reuse what was built or decided, or recall its outcome.
${RULES}
Also give "answer": what this session provides for the request, in one or two sentences, from the text below.
Return JSON {"request": "...", "answer": "..."}. If the session has no substantive work, return {"request": null}.

${text}`, { json: true });
}

async function detail(blocks: string[], header: any, at: number) {
  return chat(WRITER, SYSTEM, `Below is a part of one past coding-agent session from ${header.timestamp.slice(0, 10)}, working directory ${header.cwd}. L<n> is the line in the raw session file.

Pick one specific fact stated in this part: a decision and its reason, the cause found for a bug, a measured result, a command or setting that worked, a name chosen, an instruction the user gave. Write the question a user might ask that needs that fact.
${RULES}
- The answer must be stated in the text below, not guessed.
Return JSON {"request": "...", "answer": "short answer", "evidence": "L<n>, ..."}. If there is no such fact, return {"request": null}.

${fit(blocks, at, 6000)}`, { json: true });
}

const KEYWORDS = 'You are a coding agent with a keyword search tool over your past sessions (SQLite FTS5 full-text search; words, "quoted phrases" and OR work). Write the query you would type to find the past session this request needs. Return only JSON {"query": "..."}.';

export async function main() {
  const done = new Set(readJsonl(OUT).map((q) => q.qid));
  const random = rng(7);
  const candidates = sessions(SESSIONS).filter((f) => f.size >= 20_000).sort((a, b) => a.path.localeCompare(b.path))
    .filter((f) => !/^\/(private|tmp|var)\//.test(JSON.parse(readFileSync(f.path, 'utf8').split('\n', 1)[0]).cwd ?? ''));
  for (let i = candidates.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
  const targets = candidates.slice(0, TARGETS);
  const probe = Math.round(targets.length * PROBE);
  const where = targets.map(() => 0.15 + 0.7 * random()); // drawn in order, so the windows do not depend on timing
  console.log(`${candidates.length} candidate sessions, ${targets.length} targets`);
  await pool(targets, 8, async (f, i) => {
    const key = f.path.split('/').at(-1)!.replace(/\.jsonl$/, '');
    const split = i < probe ? 'probe' : 'heldout';
    const { blocks, header } = render(f.path);
    const at = Math.floor(where[i] * blocks.length);
    for (const kind of ['topic', 'detail'] as const) {
      const qid = `${key}:${kind}`;
      if (done.has(qid)) continue;
      try {
        const q = kind === 'topic' ? await topic(blocks, header) : await detail(blocks, header, at);
        if (!q?.request) { appendJsonl(OUT, { qid, split, kind, target: key, request: null }); continue; }
        const { query } = await chat(WRITER, KEYWORDS, `Request: ${q.request}`, { json: true });
        appendJsonl(OUT, { qid, split, kind, target: key, cwd: header.cwd, date: header.timestamp.slice(0, 10), request: q.request, answer: q.answer, evidence: q.evidence, keywords: query });
      } catch (e) { console.error(qid, String(e).slice(0, 200)); }
    }
  });
  console.log(`done, $${usage.usd.toFixed(2)}`, readJsonl(OUT).filter((q) => q.request).length, 'requests');
}

if (import.meta.main) await main();
