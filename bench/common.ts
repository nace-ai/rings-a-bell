/** Shared by the bench scripts. Data lives outside the repo, in RAB_EVAL_DIR: it quotes your private sessions. */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const W = process.env.RAB_EVAL_DIR ?? join(homedir(), '.cache', 'rings-a-bell-eval');
export const AGENT = join(W, 'agent');
export const SESSIONS = join(AGENT, 'sessions');
export const LEDGER = join(AGENT, 'rings-a-bell');
export const DATA = join(W, 'data');

export const readJsonl = <T = any>(path: string): T[] =>
  existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
export const appendJsonl = (path: string, row: object) => appendFileSync(path, JSON.stringify(row) + '\n');

/** Seeded, so the sample and split are fixed before any method runs. */
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function pool<T, R>(items: T[], n: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

export const usage = { usd: 0 };

/** One OpenRouter chat call, retried; JSON parsed when asked. */
export async function chat(model: string, system: string, user: string, o: { json?: boolean; maxTokens?: number } = {}): Promise<any> {
  let error = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise((go) => setTimeout(go, 1500 * 2 ** attempt));
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + process.env.OPENROUTER_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: o.maxTokens ?? 1500, temperature: 0, usage: { include: true },
          ...(o.json ? { response_format: { type: 'json_object' } } : {}),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(180_000),
      });
      const body: any = await r.json();
      if (!r.ok || !body.choices) { error = JSON.stringify(body).slice(0, 300); continue; }
      usage.usd += body.usage?.cost ?? 0;
      const text: string = body.choices[0].message.content ?? '';
      if (!o.json) return text;
      return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch (e) { error = String(e); }
  }
  throw new Error(`${model}: ${error}`);
}
