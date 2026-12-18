/** Step 4: does the agent answer? The same pi agent gets each held-out request in an empty directory, with read-only
 * tools and a note saying where its earlier sessions are. Arms differ only in the memory tool. A judge from another
 * model family compares each answer with the writer's reference answer.
 * Usage: node eval/e2e.ts run <arm> [concurrency]   |   node eval/e2e.ts judge <arm> [judge model, for a second opinion] */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { AGENT, appendJsonl, chat, DATA, pool, readJsonl, rng, SESSIONS, W } from './common.ts';

const MODEL = 'openrouter/anthropic/claude-sonnet-5.5';
const JUDGE = 'openai/gpt-6-luna';
const TARGETS = 50; // held-out sessions; both of their requests are asked
const LIMIT_MS = 300_000;
const OUT = join(DATA, 'e2e');
const READ_ONLY = 'read,grep,find,ls';

const ARMS: Record<string, { extension?: string; tools: string }> = {
  raw: { tools: READ_ONLY },
  'rings-a-bell': { extension: join(import.meta.dirname, '..', 'pi', 'index.ts'), tools: READ_ONLY + ',past_sessions' },
  'pi-sessions': { extension: join(W, 'baselines/node_modules/pi-sessions/extensions/pi-sessions.ts'), tools: READ_ONLY + ',session_search,session_recall' },
};

export function subset() {
  const qs = readJsonl(join(DATA, 'queries.jsonl')).filter((q) => q.request && q.split === 'heldout');
  const targets = [...new Set(qs.map((q) => q.target))].sort();
  const random = rng(11);
  for (let i = targets.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [targets[i], targets[j]] = [targets[j], targets[i]]; }
  const chosen = new Set(targets.slice(0, TARGETS));
  return qs.filter((q) => chosen.has(q.target));
}

const prompt = (q: any) => `${q.request}\n\n(Answer from your earlier pi sessions. They are stored under ${SESSIONS}, one .jsonl file per session, grouped by working directory. This is a read-only check: do not change any files. Reply with the answer only.)`;

function run(arm: string, q: any): Promise<object> {
  const { extension, tools } = ARMS[arm];
  const args = ['-ne', ...(extension ? ['-e', extension] : []), '--no-session', '--model', MODEL, '--tools', tools, '--mode', 'json', '-p', prompt(q)];
  const cwd = join(W, 'work');
  mkdirSync(cwd, { recursive: true });
  const started = performance.now();
  return new Promise((resolve) => {
    const child = spawn('pi', args, { cwd, env: { ...process.env, PI_CODING_AGENT_DIR: AGENT }, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGTERM'), LIMIT_MS);
    let buffered = '', answer = '', usd = 0, tokens = 0, turns = 0, drexTokens = 0;
    const calls: string[] = [];
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffered += chunk;
      let nl: number;
      while ((nl = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, nl);
        buffered = buffered.slice(nl + 1);
        let e: any;
        try { e = JSON.parse(line); } catch { continue; }
        if (e.type === 'message_end' && e.message?.role === 'assistant') {
          turns++;
          const u = e.message.usage ?? {};
          usd += u.cost?.total ?? 0;
          tokens += (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0) + (u.output ?? 0);
          const text = (e.message.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
          if (text) answer = text;
        }
        if (e.type === 'entry_appended' && e.entry?.type === 'usage') { // a tool's own model calls (pi-sessions' recall agent)
          usd += e.entry.usage?.cost?.total ?? 0;
          tokens += e.entry.usage?.totalTokens ?? 0;
        }
        if (e.type === 'tool_execution_start') calls.push(e.toolName);
        if (e.type === 'tool_execution_end') {
          const d = e.result?.details ?? {};
          drexTokens += d.inputTokens ?? 0;
        }
      }
    });
    let stderr = '';
    child.stderr.on('data', (c) => { stderr = (stderr + c).slice(-2000); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const drexUsd = (drexTokens * 0.04) / 1e6;
      resolve({ qid: q.qid, arm, answer, turns, calls, tokens, usd: +(usd + drexUsd).toFixed(5), drexTokens, seconds: +((performance.now() - started) / 1000).toFixed(1),
        code, ...(code ? { stderr: stderr.slice(-300) } : {}) });
    });
  });
}

const RUBRIC = `You grade answers from a coding agent that had to recall earlier work from its past sessions.
Label the answer CORRECT if it states the main facts of the reference answer: wording may differ, and extra detail is fine as long as it does not contradict the reference. Label it WRONG if it misses or contradicts the main facts, answers a different question, or says it could not find the information.
Return only JSON {"label": "CORRECT" | "WRONG", "reason": "one sentence"}.`;

if (import.meta.main) {
  const [step, arm, n] = process.argv.slice(2);
  mkdirSync(OUT, { recursive: true });
  const qs = subset();
  if (step === 'run') {
    const path = join(OUT, `${arm}.jsonl`);
    const done = new Set(readJsonl(path).filter((r) => r.code === 0).map((r) => r.qid));
    const todo = qs.filter((q) => !done.has(q.qid));
    console.log(`${arm}: ${todo.length} of ${qs.length} requests`);
    await pool(todo, Number(n ?? 4), async (q) => { appendJsonl(path, await run(arm, q)); process.stderr.write('.'); });
  } else if (step === 'judge') {
    const byQid = new Map(qs.map((q) => [q.qid, q]));
    const judge = n ?? JUDGE;
    const path = join(OUT, n ? `${arm}.judged.${n.replace(/\W+/g, '-')}.jsonl` : `${arm}.judged.jsonl`);
    const done = new Set(readJsonl(path).map((r) => r.qid));
    const runs = [...new Map(readJsonl(join(OUT, `${arm}.jsonl`)).map((r) => [r.qid, r])).values()].filter((r) => !done.has(r.qid));
    await pool(runs, 8, async (r) => {
      const q = byQid.get(r.qid)!;
      const verdict = r.answer
        ? await chat(judge, RUBRIC, `Question: ${q.request}\nReference answer: ${q.answer}\nAgent's answer: ${r.answer}`, { json: true })
        : { label: 'WRONG', reason: 'no answer' };
      appendJsonl(path, { qid: r.qid, label: verdict.label, reason: verdict.reason });
    });
  }
}
