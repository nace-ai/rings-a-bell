/** Which past sessions a request needs, and where in them. Drex reads every card in scope, then the digests of the
 * few it rated highest, in parts. A session scores the better of its card and its best part. */
import { readFileSync } from 'node:fs';
import { rank } from './drex.ts';
import type { Entry } from './ledger.ts';

export const SECOND = 8; // sessions read in parts; 16 found no more on the probe set and cost twice as much
const PART = 2000;
const PARTS = 40;

export interface Part { key: string; card: string; from: number; to: number; raw: string }
export interface Found { entry: Entry; p: number; parts: { from: number; to: number; raw: string; p: number }[] }

/** A digest in parts of about 2,000 characters, each headed by its session's first card line. `from`/`to` are 1-based
 * digest lines; `raw` is the span of raw line numbers.
 * shortcut: only the first 40 parts (80,000 characters) are read. Reading all of a long session took 5 times the
 * tokens and 27 s on one request; pick parts by the request's words first if long sessions get missed. */
export function parts(e: Entry): Part[] {
  const lines = readFileSync(e.digest, 'utf8').split('\n');
  const size = PART;
  const head = e.card.split('\n')[0] + (e.name ? ` · ${e.name}` : '');
  const out: Part[] = [];
  let from = 0, chars = 0;
  const flush = (to: number) => {
    const body = lines.slice(from, to).map((l) => l.slice(0, size)).join('\n');
    const raws = body.match(/^L\d+/gm) ?? [];
    if (raws.length) out.push({ key: `${e.key}#${out.length}`, card: `${head}\n…\n${body}`, from: from + 1, to, raw: raws.length > 1 ? `${raws[0]}–${raws.at(-1)}` : raws[0] });
    from = to;
    chars = 0;
  };
  for (let i = 0; i < lines.length && out.length < PARTS; i++) {
    if (chars && chars + lines[i].length > size) flush(i);
    chars += Math.min(lines[i].length, size) + 1;
  }
  if (out.length < PARTS) flush(lines.length);
  return out;
}

export async function locate(request: string, entries: Entry[], o: { cwd: string; signal?: AbortSignal; fetch?: typeof fetch; now?: Date }) {
  const first = await rank(request, entries.map((e) => ({ key: e.key, card: e.card })), o);
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const top = first.ranked.slice(0, SECOND);
  const pieces = new Map(top.flatMap((r) => parts(byKey.get(r.key)!)).map((p) => [p.key, p]));
  const second = pieces.size ? await rank(request, [...pieces.values()], o) : { ranked: [], usage: { requests: 0, inputTokens: 0 } };
  const found: Found[] = top.map((r) => {
    const own = second.ranked.filter((s) => s.key.startsWith(r.key + '#'));
    return { entry: byKey.get(r.key)!, p: Math.max(r.p, own[0]?.p ?? 0),
      parts: own.slice(0, 2).map((s) => { const { from, to, raw } = pieces.get(s.key)!; return { from, to, raw, p: s.p }; }) };
  }).sort((a, b) => b.p - a.p);
  const rest = first.ranked.slice(SECOND).map((r) => ({ entry: byKey.get(r.key)!, p: r.p, parts: [] }));
  const usage = { requests: first.usage.requests + second.usage.requests, inputTokens: first.usage.inputTokens + second.usage.inputTokens };
  return { found: [...found, ...rest], usage };
}
