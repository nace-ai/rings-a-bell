/** Step 3: did each method put the target session at the top? Hit@k and MRR, in all sessions and in the target's
 * project (sessions started in its directory or below), with 95% bootstrap intervals over requests.
 * Usage: node bench/score.ts <split> [method...] */
import { join } from 'node:path';
import { refresh } from '../src/ledger.ts';
import { DATA, LEDGER, readJsonl, rng, SESSIONS } from './common.ts';

const RUNS = join(DATA, 'runs');
const [split, ...wanted] = process.argv.slice(2);
const entries = await refresh(SESSIONS, LEDGER);
const cwdOf = new Map(entries.map((e) => [e.key, e.cwd]));
const qs = readJsonl(join(DATA, 'queries.jsonl')).filter((q) => q.request && (split === 'all' || q.split === split));
const names = wanted.length ? wanted : ['hermes', 'pi-sessions', 'pi-sessions-nl', 'vector-cards', 'vector-chunks', 'drex-cards', 'rings-a-bell'];

/** Position of the target, 1-based; Infinity when not returned. */
function position(ranked: string[], q: any, scope: 'all' | 'project') {
  const list = scope === 'all' ? ranked : ranked.filter((k) => { const c = cwdOf.get(k) ?? ''; return c === q.cwd || c.startsWith(q.cwd + '/'); });
  const i = list.indexOf(q.target);
  return i < 0 ? Infinity : i + 1;
}

const metrics = (ps: number[]) => ({ hit1: ps.map((p) => +(p <= 1)), hit3: ps.map((p) => +(p <= 3)), hit5: ps.map((p) => +(p <= 5)), mrr: ps.map((p) => (p <= 10 ? 1 / p : 0)) });
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
function interval(xs: number[]) {
  const r = rng(1);
  const means = Array.from({ length: 2000 }, () => mean(xs.map(() => xs[Math.floor(r() * xs.length)]))).sort((a, b) => a - b);
  return [means[50], means[1949]];
}

const rows: string[] = [];
for (const scope of ['all', 'project'] as const) {
  for (const kind of ['both', 'topic', 'detail']) {
    const subset = qs.filter((q) => kind === 'both' || q.kind === kind);
    rows.push(`\n${scope} sessions · ${kind} · ${subset.length} requests\nmethod               hit@1  hit@3  hit@5 (95% CI)        MRR@10  ms p50  Drex tokens`);
    for (const name of names) {
      const runs = new Map(readJsonl(join(RUNS, `${name}.jsonl`)).map((r) => [r.qid, r]));
      if (!subset.every((q) => runs.has(q.qid))) { rows.push(`${name.padEnd(20)} (incomplete: ${subset.filter((q) => runs.has(q.qid)).length})`); continue; }
      const m = metrics(subset.map((q) => position(runs.get(q.qid)!.ranked, q, scope)));
      const [lo, hi] = interval(m.hit5);
      const ms = subset.map((q) => runs.get(q.qid)!.ms).sort((a, b) => a - b)[Math.floor(subset.length / 2)];
      const tokens = mean(subset.map((q) => runs.get(q.qid)!.tokens ?? 0));
      rows.push(`${name.padEnd(20)} ${mean(m.hit1).toFixed(3)}  ${mean(m.hit3).toFixed(3)}  ${mean(m.hit5).toFixed(3)} (${lo.toFixed(2)}–${hi.toFixed(2)})   ${mean(m.mrr).toFixed(3)}  ${String(ms).padStart(6)}  ${tokens ? Math.round(tokens) : ''}`);
    }
  }
}
console.log(rows.join('\n'));

// Paired differences against rings-a-bell, all sessions: the same requests, resampled together.
const ours = new Map(readJsonl(join(RUNS, 'rings-a-bell.jsonl')).map((r) => [r.qid, r]));
if (qs.every((q) => ours.has(q.qid))) {
  const out = ['\nrings-a-bell minus each method, all sessions (95% paired bootstrap)'];
  for (const name of names.filter((n) => n !== 'rings-a-bell')) {
    const runs = new Map(readJsonl(join(RUNS, `${name}.jsonl`)).map((r) => [r.qid, r]));
    if (!qs.every((q) => runs.has(q.qid))) continue;
    const a = metrics(qs.map((q) => position(ours.get(q.qid)!.ranked, q, 'all')));
    const b = metrics(qs.map((q) => position(runs.get(q.qid)!.ranked, q, 'all')));
    const cell = (k: 'hit1' | 'hit5') => {
      const d = a[k].map((x, i) => x - b[k][i]);
      const [lo, hi] = interval(d);
      return `${k} ${mean(d) >= 0 ? '+' : ''}${mean(d).toFixed(3)} (${lo.toFixed(3)} to ${hi.toFixed(3)})`;
    };
    out.push(`${name.padEnd(20)} ${cell('hit1')}   ${cell('hit5')}`);
  }
  console.log(out.join('\n'));
}
