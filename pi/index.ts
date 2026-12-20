// rings-a-bell in pi: a `past_sessions` tool. Drex reads one card per past session, then the likeliest few in parts,
// and says which sessions matter and where to look; the agent then reads them itself. Cards and digests are built
// without a model: at startup for every session not yet in the ledger, and for this one when idle and when it closes.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { type Found, locate } from '../src/locate.ts';
import { type Entry, refresh, update } from '../src/ledger.ts';

const IDLE_MS = 60_000;
/** The user's standing yes to sending other projects' cards to Drex. Without it, scope "all" asks first. */
const EVERY_PROJECT = 'RINGS_A_BELL_ALL_PROJECTS';
const SHOWN = 5;
const RELEVANT = 0.5;

/** pi keeps sessions in one folder per working directory (`--<path>--`) under a root; the ledger sits beside the root. */
export function places(sessionDir: string) {
  const agent = (process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent')).replace(/^~(?=$|\/)/, homedir());
  const dir = sessionDir || process.env.PI_CODING_AGENT_SESSION_DIR || join(agent, 'sessions'); // an ephemeral session has none
  const root = /^--.*--$/.test(basename(dir)) ? dirname(dir) : dir;
  return { root, ledger: join(dirname(root), 'rings-a-bell') };
}

/** `offerAll`: whether scope "all" is still worth suggesting (the user has not said no to it this session). */
export function format(found: Found[], best: number, scope: string, root: string, searched = 1, offerAll = scope === 'project'): string {
  const yourself = `search every session yourself: rg -l '<words>' ${root}`;
  if (!searched) {
    return 'No earlier session was started in this directory or below it, so nothing was sent to Drex.' +
      (offerAll ? ' To search other projects, call past_sessions with scope "all"; the user is asked first. Or' : ' To be sure,') + ` ${yourself}`;
  }
  if (!found.length) {
    return `No past session looks relevant (best p ${best.toFixed(2)}, scope ${scope}).` +
      (offerAll ? ' Try scope "all" if the work may have happened in another directory, or' : ' To be sure,') + ` ${yourself}`;
  }
  const blocks = found.map(({ entry: e, p, parts }, i) => [
    `${i + 1}. p ${p.toFixed(2)}`,
    e.card,
    parts.length && `look first: ${parts.map((x) => `digest lines ${x.from}–${x.to} (raw ${x.raw})`).join(', then ')}`,
    `digest: ${e.digest}`,
    `raw: ${e.path}`,
  ].filter(Boolean).join('\n'));
  return [
    `${found.length} past session${found.length > 1 ? 's look' : ' looks'} relevant (p: Drex's probability that the session holds what you need):`,
    ...blocks,
    'The digest is the session as text: requests, answers, one line per tool call; thinking and tool output are dropped. ' +
    'Read the digest lines named above (read with offset and limit), or rg -n it. Each digest line starts with L<n>, its line in the raw .jsonl: ' +
    `read that raw line for a tool call's full output. If none of these has it, ${yourself}`,
  ].join('\n\n');
}

export default function ringsABell(pi: ExtensionAPI) {
  let running: Promise<Entry[]> | undefined;
  // The user's answer about other projects: the variable, else what they said in the dialog this session.
  let everyProject: boolean | undefined = process.env[EVERY_PROJECT] === '1' || undefined;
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
    // The wording below is what bench/README.md measured; run bench/e2e.ts again after changing it.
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
        scope: { type: 'string', enum: ['project', 'all'], description: 'project (default): sessions started in this directory or below it. all: every pi session; the user is asked first, since other projects\' cards go to Drex.' },
      },
    } as any,

    async execute(_id, params: { request: string; scope?: 'project' | 'all' }, signal, onUpdate, ctx) {
      let scope = params.scope ?? 'project';
      onUpdate?.({ content: [{ type: 'text', text: 'reading the ledger…' }], details: {} });
      const self = basename(ctx.sessionManager.getSessionFile() ?? '', '.jsonl');
      const { root } = places(ctx.sessionManager.getSessionDir());
      const others = (await refreshAll(ctx)).filter((e) => e.key !== self);
      const here = others.filter((e) => e.cwd === ctx.cwd || e.cwd.startsWith(ctx.cwd + '/'));
      let note = '';
      if (scope === 'all' && others.length > here.length && !everyProject) {
        // Other projects' cards leave the machine only with the user's yes, never on the agent's say-so alone.
        if (everyProject === undefined && ctx.hasUI) {
          everyProject = await ctx.ui.confirm('Search every project?',
            `past_sessions wants to search all ${others.length} past sessions. The cards of the ${others.length - here.length} ` +
            `from other directories would go to Drex (console.nace.ai). Your answer lasts this session; ${EVERY_PROJECT}=1 allows it always.`);
        }
        if (!everyProject) {
          scope = 'project';
          note = `The user has not allowed searching other projects, so only this one was searched (${EVERY_PROJECT}=1 allows it).\n\n`;
        }
      }
      const entries = scope === 'all' ? others : here;
      const offerAll = scope === 'project' && everyProject !== false;
      if (!entries.length) return { content: [{ type: 'text', text: note + format([], 0, scope, root, 0, offerAll) }], details: { scope, sessions: 0 } };
      onUpdate?.({ content: [{ type: 'text', text: `Drex is reading ${entries.length} session cards…` }], details: {} });
      const started = performance.now();
      // shortcut: every card in scope is read on each lookup (1,360 sessions: about 510k Drex tokens, 5 s); past a few
      // thousand sessions, cut the candidates first (recency or keywords) before Drex.
      const located = await locate(params.request, entries, { cwd: ctx.cwd, signal });
      const found = located.found.filter((f) => f.p >= RELEVANT).slice(0, SHOWN);
      const details = { scope, sessions: entries.length, ...located.usage, ms: Math.round(performance.now() - started), found: found.map((f) => [f.entry.key, f.p]) };
      return { content: [{ type: 'text', text: note + format(found, located.found[0]?.p ?? 0, scope, root, entries.length, offerAll) }], details };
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
