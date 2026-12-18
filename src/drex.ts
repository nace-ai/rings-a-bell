/** Drex over `/v1/systemone`: the request as state, one yes/no question per session card, probabilities back. */
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
/** The package's own name without its npm scope (Drex keeps what is before the first slash), and its version. */
export const CLIENT = `${manifest.name.replace(/^@[^/]+\//, '')}/${manifest.version}`;
// Measured on real cards: with 512 questions a request the right session fell from p 0.99 to 0.47. 16, 32 and 64 did
// equally well (bench/README.md), and 64 keeps a lookup over 1,360 sessions to 22 requests, inside a free account's 120 a minute.
const PER_REQUEST = 64;
const PARALLEL = 8; // the console allows 8 requests in flight on a free account, 16 on a paid one
const RETRIED = new Set([408, 429, 500, 502, 503, 529]);

export interface Card { key: string; card: string }
export interface Ranked { key: string; p: number }

const question = (card: string) => ({
  type: 'noul',
  instructions: `Past session:\n${card}\nCould this past session hold information the agent needs for the request (work done, decisions, findings, code, commands or the user's preferences)?`,
});

/** Every card scored against the request, highest first. */
export async function rank(request: string, cards: Card[], o: { cwd: string; now?: Date; signal?: AbortSignal; fetch?: typeof fetch; perRequest?: number }): Promise<{ ranked: Ranked[]; usage: { requests: number; inputTokens: number } }> {
  const key = process.env.DREX_API_KEY;
  if (!key) throw new Error('Set DREX_API_KEY first (sign in at https://console.nace.ai/dashboard, API Keys).');
  const state = { request, project: o.cwd, today: (o.now ?? new Date()).toISOString().slice(0, 10) };
  const batches: Card[][] = [];
  const per = o.perRequest ?? PER_REQUEST;
  for (let i = 0; i < cards.length; i += per) batches.push(cards.slice(i, i + per));
  const answered: Ranked[][] = [];
  const usage = { requests: batches.length, inputTokens: 0 };
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const i = next++;
      const got = await ask(key, state, batches[i], o);
      answered[i] = got.ranked;
      usage.inputTokens += got.inputTokens;
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, batches.length) }, worker));
  return { ranked: answered.flat().sort((a, b) => b.p - a.p), usage };
}

async function ask(key: string, state: object, batch: Card[], o: { signal?: AbortSignal; fetch?: typeof fetch }): Promise<{ ranked: Ranked[]; inputTokens: number }> {
  const questions = Object.fromEntries(batch.map((c, i) => ['s' + i, question(c.card)]));
  let error = '', wait = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((go) => setTimeout(go, wait || 800 * 2 ** attempt));
    wait = 0;
    const timeout = AbortSignal.timeout(30_000);
    let r: Response;
    try {
      r = await (o.fetch ?? fetch)('https://console.nace.ai/v1/systemone', {
        method: 'POST', redirect: 'error', signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'x-nace-client': CLIENT, 'user-agent': CLIENT, 'x-nace-agent': 'pi' },
        body: JSON.stringify({ model: 'drex-latest', state, questions }),
      });
    } catch (e) {
      if (o.signal?.aborted) throw e;
      error = String(e);
      continue;
    }
    if (r.ok) {
      const { answers, usage } = (await r.json()) as { answers: Record<string, { noul: number }>; usage?: { input_tokens?: number } };
      const ranked = batch.map((c, i) => {
        const p = answers?.['s' + i]?.noul;
        if (!Number.isFinite(p) || p < 0 || p > 1) throw new Error('Drex gave an invalid score');
        return { key: c.key, p };
      });
      return { ranked, inputTokens: usage?.input_tokens ?? 0 };
    }
    error = `Drex HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`;
    wait = Math.min(Number(r.headers.get('retry-after-ms')) || 0, 20_000);
    if (!RETRIED.has(r.status)) break;
  }
  throw new Error(error);
}
