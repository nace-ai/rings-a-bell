/** One session file in, its card (what Drex reads) and its digest (what the agent greps) out. Deterministic: no model
 * call. Thinking, tool output (failed or not) and extension state are dropped; every digest line keeps the raw file's
 * line number, so the agent can still open the full output there. */
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

export interface Built {
  id: string;
  cwd: string;
  name?: string;
  started: string;
  ended: string;
  requests: number;
  card: string;
  digest: string;
}

const CAP = { prompt: 2000, answer: 1500, call: 200, summary: 3000 };
const CARD = { first: 300, other: 100, asked: 600, files: 240, summary: 250, answer: 200 };

/** Attachments and secrets in known shapes are removed from cards and digests. Shapes only: a secret written any other
 * way (a password in a sentence, a token format not listed here) stays as written. */
export function clean(text: string, limit: number): string {
  return text.slice(0, limit * 3)
    .replace(/data:[^,\s]+,[^\s]+/gi, '[attachment]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted]')
    .replace(/\b(?:nace_sk_|sk-|gh[pousr]_|github_pat_|xox[abprs]-|AIza)[^\s"']+|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted]')
    .replace(/\bBearer\s+[^\s"']+|\b[\w-]*(?:api_?key|password|passwd|token|secret)["']?\s*[:=]\s*["']?[^\s"']+/gi, '[redacted]')
    .replace(/(\/\/[^\s:@/]+):[^\s@/]+@/g, '$1:[redacted]@')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, limit);
}
const flat = (text: string, limit: number) => clean(text, limit).replace(/\s+/g, ' ');

const text = (content: unknown): string =>
  typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((b) => (b?.type === 'text' ? b.text : b?.type === 'image' ? '[image]' : '')).filter(Boolean).join('\n')
    : '';

function call(name: string, args: any): string {
  const a = args ?? {};
  const what = a.command ?? a.path ?? a.url ?? a.query ?? a.question ?? a.pattern ?? JSON.stringify(a);
  return `${name}: ${flat(String(what), CAP.call)}`;
}

export async function build(path: string): Promise<Built | undefined> {
  const lines = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  const digest: string[] = [];
  const prompts: string[] = [];
  const edited = new Set<string>();
  const calls = new Map<string, number>(); // toolCallId -> digest line of the call
  let header: any, name: string | undefined, summary = '', answer = '', ended = '', n = 0;

  for await (const line of lines) {
    n++;
    if (line.startsWith('{"type":"custom')) continue; // extension state and hidden notices
    let e: any;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.timestamp) ended = e.timestamp;
    if (e.type === 'session') { header = e; continue; }
    if (e.type === 'session_info' && e.name) { name = flat(e.name, 120); continue; }
    if (e.type === 'compaction' || e.type === 'branch_summary') {
      summary = clean(e.summary ?? '', CAP.summary);
      digest.push(`L${n} ${e.type === 'compaction' ? 'compaction' : 'branch'} summary:\n${summary}`);
      continue;
    }
    if (e.type !== 'message') continue;
    const m = e.message;
    if (m.role === 'user') {
      const t = clean(text(m.content), CAP.prompt);
      if (!t) continue;
      prompts.push(t);
      digest.push(`L${n} user: ${t}`);
    } else if (m.role === 'assistant') {
      const t = clean(text(m.content), CAP.answer);
      if (t) { answer = t; digest.push(`L${n} assistant: ${t}`); }
      for (const b of m.content ?? []) {
        if (b?.type !== 'toolCall') continue;
        if ((b.name === 'edit' || b.name === 'write') && typeof b.arguments?.path === 'string') edited.add(b.arguments.path);
        calls.set(b.id, digest.push(`L${n} → ${call(b.name, b.arguments)}`) - 1);
      }
    } else if (m.role === 'toolResult') {
      const at = calls.get(m.toolCallId);
      const size = Math.round(line.length / 102.4) / 10;
      const result = `${m.isError ? 'error' : 'ok'} L${n} ${size} KB`; // the output itself stays in the raw file
      if (at !== undefined) digest[at] += ` ⇒ ${result}`;
    } else if (m.role === 'bashExecution') {
      digest.push(`L${n} user ran: ${flat(m.command ?? '', CAP.call)}`);
    }
  }
  if (!header) return;

  const cwd = header.cwd ?? '';
  let asked = flat(prompts[0] ?? '', CARD.first);
  for (const p of prompts.slice(1)) {
    if (asked.length >= CARD.asked) break;
    asked += ' | ' + flat(p, CARD.other);
  }
  const files = [...new Set([...edited].filter((f) => !/^\/(tmp|private|var)\//.test(f))
    .map((f) => (cwd && f.startsWith(cwd + '/') ? f.slice(cwd.length + 1) : f)))];
  let shown = '', count = 0;
  for (const f of files) {
    if (count && shown.length + f.length > CARD.files) break;
    shown += (count++ ? ', ' : '') + f;
  }
  if (count < files.length) shown += ` and ${files.length - count} more`;
  const day = (iso: string) => iso.slice(0, 10);
  const card = [
    `${day(header.timestamp)}${day(ended) !== day(header.timestamp) ? ' to ' + day(ended) : ''} · ${cwd} · ${prompts.length} requests`,
    name && `Name: ${name}`,
    asked && `Asked: ${asked.slice(0, CARD.asked)}`,
    shown && `Edited: ${shown}`,
    summary && `Summary: ${flat(summary, CARD.summary)}`,
    answer && `Last answer: ${flat(answer, CARD.answer)}`,
  ].filter(Boolean).join('\n');

  const title = name ?? flat(prompts[0] ?? '(no request)', 100);
  const head = `# ${title}\nsession ${header.id} · ${cwd} · ${header.timestamp} to ${ended}\nraw: ${path} (L<n> is its line number)\n`;
  return { id: header.id, cwd, name, started: header.timestamp, ended, requests: prompts.length, card, digest: head + '\n' + digest.join('\n') + '\n' };
}
