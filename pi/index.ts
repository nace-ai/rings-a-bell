// rings-a-bell in pi: a `past_sessions` tool. Drex reads one card per past session and says which ones matter; the
// agent then reads those sessions itself. Cards are built without a model: at startup for every session not yet in
// the ledger, and for this session once it sits idle and when it closes.
import { statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { rank } from '../src/drex.ts';
import { type Entry, refresh, update } from '../src/ledger.ts';

const IDLE_MS = 60_000;
const SHOWN = 5;
const RELEVANT = 0.5;

/** pi keeps sessions in one folder per working directory (`--<path>--`) under a root; the ledger sits beside the root. */
export function places(sessionDir: string) {
  const root = /^--.*--$/.test(basename(sessionDir)) ? dirname(sessionDir) : sessionDir;
  return { root, ledger: join(dirname(root), 'rings-a-bell') };
}

export function format(found: { entry: Entry; p: number }[], best: number, scope: string): string {
  if (!found.length) {
    return `No past session looks relevant (best p ${best.toFixed(2)}, scope ${scope}).` +
      (scope === 'project' ? ' Try scope "all" if the work may have happened in another directory.' : '');
  }
  const blocks = found.map(({ entry: e, p }, i) =>
    `${i + 1}. p ${p.toFixed(2)} · ${e.name ?? ''}\n${e.card}\ndigest: ${e.digest}\nraw: ${e.path}`);
  return [
    `${found.length} past session${found.length > 1 ? 's' : ''} look relevant (Drex's probability p):`,
    ...blocks,
    'The digest is the session as text: requests, answers, one line per tool call (thinking and tool output dropped). ' +
    'Search it with rg -n, then read around the hits. L<n> is the line in the raw .jsonl; read that line for a tool call\'s full output.',
  ].join('\n\n');
}

export default function ringsABell(pi: ExtensionAPI) {
  let running: Promise<Entry[]> | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;

  const refreshAll = (ctx: ExtensionContext) => (running ??= (async () => {
    const { root, ledger } = places(ctx.sessionManager.getSessionDir());
    try {
      return await refresh(root, ledger, (done, total) => {
        if (done % 50 === 0) ctx.ui.setStatus('rings-a-bell', `🔔 ledger ${done}/${total}`);
      });
    } finally {
      ctx.ui.setStatus('rings-a-bell', undefined);
      running = undefined;
    }
  })());

  const updateThis = async (ctx: ExtensionContext) => {
    const path = ctx.sessionManager.getSessionFile();
    if (!path) return;
    const { size, mtimeMs } = statSync(path);
    await update({ path, size, mtimeMs }, places(ctx.sessionManager.getSessionDir()).ledger);
  };

  pi.on('session_start', async (_event, ctx) => {
    setTimeout(() => refreshAll(ctx).catch(() => {}), 2000).unref();
  });
  pi.on('agent_start', async () => clearTimeout(idle));
  pi.on('agent_settled', async (_event, ctx) => {
    clearTimeout(idle);
    idle = setTimeout(() => updateThis(ctx).catch(() => {}), IDLE_MS);
    idle.unref();
  });
  pi.on('session_shutdown', async (_event, ctx) => {
    clearTimeout(idle);
    await updateThis(ctx).catch(() => {});
  });

  pi.registerTool({
    name: 'past_sessions',
    label: 'past sessions',
    description: 'Find the earlier pi sessions that hold what you need, asked in words. Drex reads a short card of every past ' +
      'session and returns the few that matter, each with a digest (the session as searchable text) and its raw .jsonl.',
    promptSnippet: 'Find the earlier pi sessions relevant to a request; then search their digests yourself',
    promptGuidelines: [
      'Use past_sessions when the user refers to earlier work ("like last time", "the PR we opened", "continue the X work") or when the task likely repeats or builds on something done in an earlier pi session.',
      'After past_sessions returns, search the digests it lists with rg -n and read around the hits before answering; do not answer from the cards alone when details matter.',
    ],
    parameters: { // plain JSON Schema, which pi validates as TypeBox's would
      type: 'object',
      required: ['request'],
      properties: {
        request: { type: 'string', description: 'What you need from earlier sessions, in words: "how we released paperless-ngx-nace to PyPI".' },
        scope: { type: 'string', enum: ['project', 'all'], description: 'project (default): sessions started in this directory or below it. all: every pi session.' },
      },
    } as any,

    async execute(_id, params: { request: string; scope?: 'project' | 'all' }, signal, onUpdate, ctx) {
      const scope = params.scope ?? 'project';
      onUpdate?.({ content: [{ type: 'text', text: 'reading the ledger…' }], details: {} });
      const self = basename(ctx.sessionManager.getSessionFile() ?? '', '.jsonl');
      const entries = (await refreshAll(ctx)).filter((e) => e.key !== self &&
        (scope === 'all' || e.cwd === ctx.cwd || e.cwd.startsWith(ctx.cwd + '/')));
      if (!entries.length) return { content: [{ type: 'text', text: format([], 0, scope) }], details: { scope, sessions: 0 } };
      onUpdate?.({ content: [{ type: 'text', text: `Drex is reading ${entries.length} session cards…` }], details: {} });
      const started = performance.now();
      // shortcut: every card in scope is scored on each lookup (1,361 cards: 3.4 s, 388k tokens); past a few thousand
      // sessions, cut the candidates first (recency or keywords) before Drex.
      const { ranked, usage } = await rank(params.request, entries.map((e) => ({ key: e.key, card: e.card })), { cwd: ctx.cwd, signal });
      const byKey = new Map(entries.map((e) => [e.key, e]));
      const found = ranked.filter((r) => r.p >= RELEVANT).slice(0, SHOWN).map((r) => ({ entry: byKey.get(r.key)!, p: r.p }));
      const details = { scope, sessions: entries.length, ...usage, ms: Math.round(performance.now() - started), found: found.map((f) => [f.entry.key, f.p]) };
      return { content: [{ type: 'text', text: format(found, ranked[0]?.p ?? 0, scope) }], details };
    },
  });

  pi.registerCommand('rings-a-bell', {
    description: 'Index every pi session into the ledger now (new ones are indexed at startup anyway)',
    async handler(_args, ctx) {
      const started = performance.now();
      const entries = await refreshAll(ctx);
      const { ledger } = places(ctx.sessionManager.getSessionDir());
      ctx.ui.notify(`🔔 ${entries.length} sessions in the ledger (${((performance.now() - started) / 1000).toFixed(1)} s). ${ledger}`, 'info');
    },
  });
}
