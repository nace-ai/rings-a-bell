/** Step 2: every method ranks the frozen haystack's sessions for every request. One file per method in data/runs/.
 * Usage: node bench/locate.ts <split: probe|heldout|all> <method>... */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rank } from '../src/drex.ts';
import { locate } from '../src/locate.ts';
import { type Entry, refresh } from '../src/ledger.ts';
import { appendJsonl, DATA, LEDGER, pool, readJsonl, SESSIONS, W } from './common.ts';

const RUNS = join(DATA, 'runs');
const BASE = join(W, 'baselines');
const TOP = 300;
/** Drex requests a minute to stay under: a paid account allows 1,200, a free one 120. */
const RPM = Number(process.env.RAB_DREX_RPM ?? 1000);
const key = (path: string) => path.split('/').at(-1)!.replace(/\.jsonl$/, '');

type Ranker = (qs: any[], entries: Entry[]) => Promise<{ qid: string; ranked: string[]; ms: number; tokens?: number; error?: string }[]>;

/** A baseline's own code, run where its dependencies are installed (see bench/baselines/setup.sh). */
function external(script: string, args: string[], field: 'keywords' | 'request', toKey: (r: string) => string | undefined): Ranker {
  return async (qs) => {
    const input = qs.map((q) => JSON.stringify({ qid: q.qid, query: q[field] })).join('\n');
    const out = execFileSync('node', [join(BASE, 'node_modules/jiti/lib/jiti-cli.mjs'), join(BASE, script), ...args],
      { cwd: BASE, input, maxBuffer: 1 << 28, env: { ...process.env, PI_CODING_AGENT_DIR: join(W, 'agent') } }).toString();
    return out.split('\n').filter(Boolean).map((l) => JSON.parse(l))
      .map((r) => ({ ...r, ranked: [...new Set(r.ranked.map(toKey).filter(Boolean))] as string[] }));
  };
}

async function embed(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  const batches: string[][] = [];
  for (let i = 0; i < texts.length; i += 256) batches.push(texts.slice(i, i + 256).map((t) => t.slice(0, 6000) || ' '));
  const got = await pool(batches, 4, async (input) => {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch('https://api.openai.com/v1/embeddings', { method: 'POST',
        headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'text-embedding-3-small', input }) });
      if (r.ok) return ((await r.json()) as any).data.map((d: any) => d.embedding as number[]);
      if (attempt > 4) throw new Error('embeddings ' + r.status + (await r.text()).slice(0, 200));
      await new Promise((go) => setTimeout(go, 2000 * 2 ** attempt));
    }
  });
  for (const b of got) out.push(...b);
  return out;
}
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Embedding search as memory tools do it: the best-matching piece decides a session's place. */
function vector(name: string, pieces: (entries: Entry[]) => { key: string; text: string }[]): Ranker {
  return async (qs, entries) => {
    const cache = join(DATA, `emb-${name}.f32`);
    const items = pieces(entries);
    let flat: Float32Array;
    if (existsSync(cache)) flat = new Float32Array(readFileSync(cache).buffer.slice(0));
    else { flat = Float32Array.from((await embed(items.map((p) => p.text))).flat()); writeFileSync(cache, Buffer.from(flat.buffer)); }
    const dims = flat.length / items.length;
    const vectors = items.map((_, j) => flat.subarray(j * dims, (j + 1) * dims));
    const queries = await embed(qs.map((q) => q.request));
    return qs.map((q, i) => {
      const t = performance.now();
      const best = new Map<string, number>();
      items.forEach((p, j) => { const s = dot(queries[i], vectors[j]); if (s > (best.get(p.key) ?? -1)) best.set(p.key, s); });
      const ranked = [...best].sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([k]) => k);
      return { qid: q.qid, ranked, ms: Math.round(performance.now() - t) };
    });
  };
}

const chunks = (entries: Entry[]) => entries.flatMap((e) => {
  const text = readFileSync(e.digest, 'utf8');
  const out: { key: string; text: string }[] = [];
  for (let i = 0; i < text.length; i += 2000) out.push({ key: e.key, text: text.slice(i, i + 2000) });
  return out;
});

function drex(card: (e: Entry, q: any) => string, perRequest?: number): Ranker {
  return async (qs, entries) => {
    const out = [];
    for (const q of qs) {
      const t = performance.now();
      try {
        const { ranked, usage } = await rank(q.request, entries.map((e) => ({ key: e.key, card: card(e, q) })), { cwd: q.cwd, now: new Date('2026-12-18'), perRequest });
        out.push({ qid: q.qid, ranked: ranked.slice(0, TOP).map((r) => r.key), p: ranked.slice(0, TOP).map((r) => +r.p.toFixed(4)), ms: Math.round(performance.now() - t), tokens: usage.inputTokens });
      } catch (e) { out.push({ qid: q.qid, ranked: [], ms: 0, error: String(e).slice(0, 200) }); }
      process.stderr.write('.');
      const requests = Math.ceil(entries.length / (perRequest ?? 64));
      await new Promise((go) => setTimeout(go, Math.max(0, (requests / RPM) * 60_000 - (performance.now() - t))));
    }
    return out;
  };
}

/** Stage 2 on top of a stored stage-1 run: Drex reads more of the first `k` sessions and their order is redone. */
function stage2(k: number, read: (e: Entry, q: any) => { key: string; card: string }[], from = 'drex-cards'): Ranker {
  return async (qs, entries) => {
    const first = new Map(readJsonl(join(RUNS, `${from}.jsonl`)).filter((r) => !r.error).map((r) => [r.qid, r]));
    const byKey = new Map(entries.map((e) => [e.key, e]));
    const out = [];
    for (const q of qs) {
      const s1 = first.get(q.qid);
      if (!s1) { out.push({ qid: q.qid, ranked: [], ms: 0, error: 'no stage 1' }); continue; }
      const t = performance.now();
      try {
        const pieces = s1.ranked.slice(0, k).flatMap((key: string) => read(byKey.get(key)!, q));
        const { ranked, usage } = await rank(q.request, pieces, { cwd: q.cwd, now: new Date('2026-12-18') });
        const best = new Map<string, number>();
        for (const r of ranked) { const sk = r.key.split('#')[0]; if (!best.has(sk)) best.set(sk, r.p); }
        const top = [...best].sort((a, b) => b[1] - a[1]);
        const rest = s1.ranked.slice(k);
        out.push({ qid: q.qid, ranked: [...top.map(([sk]) => sk), ...rest], p: top.map(([, p]) => +p.toFixed(4)),
          p1: s1.ranked.slice(0, k).map((sk: string, i: number) => [sk, s1.p[i]]), part: ranked.slice(0, 5).map((r) => [r.key, +r.p.toFixed(4)]),
          ms: Math.round(performance.now() - t), tokens: usage.inputTokens });
        await new Promise((go) => setTimeout(go, Math.max(0, (usage.requests / RPM) * 60_000 - (performance.now() - t))));
      } catch (e) { out.push({ qid: q.qid, ranked: [], ms: 0, error: String(e).slice(0, 200) }); }
      process.stderr.write(':');
    }
    return out;
  };
}

/** A session's digest in parts of about `size` characters, each headed by the session's first card line, at most `max`. */
export function parts(e: Entry, size: number, max: number) {
  const lines = readFileSync(e.digest, 'utf8').split('\n');
  const head = e.card.split('\n')[0] + (e.name ? ` · ${e.name}` : '');
  const out: { key: string; card: string }[] = [];
  let buf = '';
  for (const line of lines) {
    if (buf.length + line.length > size && buf) { out.push({ key: `${e.key}#${out.length}`, card: `${head}\n…\n${buf}` }); buf = ''; }
    buf += line.slice(0, size) + '\n';
  }
  if (buf.trim()) out.push({ key: `${e.key}#${out.length}`, card: `${head}\n…\n${buf}` });
  return out.slice(0, max);
}

/** The tool's own path: what past_sessions runs. */
const ringsABell: Ranker = async (qs, entries) => {
  const out = [];
  for (const q of qs) {
    const t = performance.now();
    try {
      const { found, usage } = await locate(q.request, entries, { cwd: q.cwd, now: new Date('2026-12-18') });
      out.push({ qid: q.qid, ranked: found.slice(0, TOP).map((f) => f.entry.key), p: found.slice(0, 20).map((f) => +f.p.toFixed(4)),
        parts: found.slice(0, 5).map((f) => f.parts.map((x) => x.raw)), ms: Math.round(performance.now() - t), tokens: usage.inputTokens });
      await new Promise((go) => setTimeout(go, Math.max(0, (usage.requests / RPM) * 60_000 - (performance.now() - t))));
    } catch (e) { out.push({ qid: q.qid, ranked: [], ms: 0, error: String(e).slice(0, 200) }); }
    process.stderr.write('*');
  }
  return out;
};

export const METHODS: Record<string, (entries: Entry[]) => Ranker> = {
  'pi-sessions': () => external('ps-search.ts', [join(BASE, 'pi-sessions.db')], 'keywords', key),
  'pi-sessions-nl': () => external('ps-search.ts', [join(BASE, 'pi-sessions.db')], 'request', key),
  'hermes': (entries) => { const byId = new Map(entries.map((e) => [e.id, e.key])); return external('hm.ts', [], 'keywords', (id) => byId.get(id)); },
  'hermes-nl': (entries) => { const byId = new Map(entries.map((e) => [e.id, e.key])); return external('hm.ts', [], 'request', (id) => byId.get(id)); },
  'vector-cards': () => vector('cards', (entries) => entries.map((e) => ({ key: e.key, text: e.card }))),
  'vector-chunks': () => vector('chunks', chunks),
  'rings-a-bell': () => ringsABell,
  'drex-cards': () => drex((e) => e.card),
  'drex-cards-16': () => drex((e) => e.card, 16),
  'drex-cards-32': () => drex((e) => e.card, 32),
  'drex-tree-16x40': () => stage2(16, (e) => parts(e, 2000, 40)),
  'drex-tree-8x40': () => stage2(8, (e) => parts(e, 2000, 40)),
};

if (import.meta.main) {
  const [split, ...names] = process.argv.slice(2);
  mkdirSync(RUNS, { recursive: true });
  const entries = await refresh(SESSIONS, LEDGER);
  const qs = readJsonl(join(DATA, 'queries.jsonl')).filter((q) => q.request && (split === 'all' || q.split === split));
  for (const name of names) {
    const path = join(RUNS, `${name}.jsonl`);
    const done = new Set(readJsonl(path).filter((r) => !r.error).map((r) => r.qid));
    const todo = qs.filter((q) => !done.has(q.qid));
    console.log(`${name}: ${todo.length} requests`);
    for (const r of await METHODS[name](entries)(todo, entries)) appendJsonl(path, r);
  }
}
