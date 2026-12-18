import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const temp = mkdtempSync(join(tmpdir(), 'rab-'));
after(() => rmSync(temp, { recursive: true, force: true }));
process.env.DREX_API_KEY = 'test';
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const { build } = await import('../src/card.ts');
const { refresh } = await import('../src/ledger.ts');
const { rank, CLIENT } = await import('../src/drex.ts');
const { parts } = await import('../src/locate.ts');
const extension = await import('../pi/index.ts');

const line = (o: object) => JSON.stringify(o) + '\n';
function session(dir: string, name: string, cwd: string, prompt: string) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name + '.jsonl');
  writeFileSync(path, [
    line({ type: 'session', version: 3, id: name, timestamp: '2026-12-01T10:00:00.000Z', cwd }),
    line({ type: 'custom', customType: 'state', data: { big: 'x'.repeat(50) } }),
    line({ type: 'message', timestamp: '2026-12-01T10:00:01.000Z', message: { role: 'user', content: [{ type: 'text', text: prompt + ' key=sk-abc123' }] } }),
    line({ type: 'message', timestamp: '2026-12-01T10:00:02.000Z', message: { role: 'assistant', content: [
      { type: 'thinking', thinking: 'SECRET THOUGHT' },
      { type: 'toolCall', id: 't1', name: 'edit', arguments: { path: cwd + '/src/a.ts', oldText: 'a', newText: 'b' } },
      { type: 'toolCall', id: 't2', name: 'bash', arguments: { command: 'npm test' } }] } }),
    line({ type: 'message', message: { role: 'toolResult', toolCallId: 't1', toolName: 'edit', content: [{ type: 'text', text: 'TOOL OUTPUT' }] } }),
    line({ type: 'message', message: { role: 'toolResult', toolCallId: 't2', toolName: 'bash', isError: true, content: [{ type: 'text', text: 'boom\nmore' }] } }),
    line({ type: 'message', timestamp: '2026-12-02T09:00:00.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Fixed it.' }] } }),
  ].join(''));
  return path;
}

/** Drex stand-in: checks the attribution, answers each question by a word in its card. */
function drex(score: (card: string) => number) {
  const bodies: any[] = [];
  const fetch = async (url: any, init: any) => {
    assert.equal(url, 'https://console.nace.ai/v1/systemone');
    const headers = new Headers(init.headers);
    assert.equal(CLIENT, manifest.name.split('/').at(-1) + '/' + manifest.version);
    for (const h of ['x-nace-client', 'user-agent']) assert.equal(headers.get(h), CLIENT);
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'drex-latest');
    bodies.push(body);
    return Response.json({ answers: Object.fromEntries(Object.entries(body.questions).map(([k, q]: any) => [k, { type: 'noul', noul: score(q.instructions) }])), usage: { input_tokens: 10 } });
  };
  return { fetch: fetch as typeof globalThis.fetch, bodies };
}

test('card and digest: no thinking, no tool output, no secrets; line numbers point into the raw file', async () => {
  const path = session(join(temp, 'one'), 's1', '/repo', 'Fix the upload test');
  const b = (await build(path))!;
  for (const s of [b.card, b.digest]) {
    assert.doesNotMatch(s, /SECRET THOUGHT|TOOL OUTPUT|sk-abc123/);
  }
  assert.match(b.card, /^2026-12-01 to 2026-12-02 · \/repo · 1 requests/);
  assert.match(b.card, /Edited: src\/a\.ts/);
  assert.match(b.card, /Last answer: Fixed it\./);
  assert.match(b.digest, /L3 user: Fix the upload test/);
  assert.match(b.digest, /L4 → edit: \/repo\/src\/a\.ts ⇒ ok L5/);
  assert.match(b.digest, /L4 → bash: npm test ⇒ error L6: boom more/);
  assert.equal(JSON.parse(readFileSync(path, 'utf8').split('\n')[4]).message.toolCallId, 't1');
});

test('ledger rebuilds only what changed and forgets deleted sessions', async () => {
  const root = join(temp, 'sessions'), ledger = join(temp, 'ledger');
  const a = session(join(root, '--repo--'), 'a', '/repo', 'first');
  session(join(root, '--other--'), 'b', '/other', 'second');
  assert.equal((await refresh(root, ledger)).length, 2);
  const before = readFileSync(join(ledger, 'a.json'), 'utf8');
  appendFileSync(a, line({ type: 'message', message: { role: 'user', content: 'and a follow-up' } }));
  const entries = await refresh(root, ledger);
  assert.notEqual(readFileSync(join(ledger, 'a.json'), 'utf8'), before);
  assert.match(entries.find((e) => e.key === 'a')!.card, /2 requests\nAsked: first .*\| and a follow-up/);
  rmSync(a);
  assert.equal((await refresh(root, ledger)).length, 1);
  assert.ok(!existsSync(join(ledger, 'a.json')) && !existsSync(join(ledger, 'a.md')));
});

test('Drex: 64 questions a request, ranked by probability, invalid scores refused', async () => {
  const cards = Array.from({ length: 150 }, (_, i) => ({ key: 'k' + i, card: i === 33 ? 'upload test' : 'other' }));
  const d = drex((c) => (c.includes('upload') ? 0.9 : 0.1));
  const { ranked, usage } = await rank('upload', cards, { cwd: '/repo', fetch: d.fetch });
  assert.deepEqual(d.bodies.map((b) => Object.keys(b.questions).length), [64, 64, 22]);
  assert.equal(ranked[0].key, 'k33');
  assert.deepEqual(usage, { requests: 3, inputTokens: 30 });
  await assert.rejects(rank('x', cards.slice(0, 1), { cwd: '/', fetch: drex(() => 2).fetch }), /invalid score/);
});

test('tool: this session left out, project scope by directory, digests and raw paths returned', async () => {
  const root = join(temp, 'agent', 'sessions');
  session(join(root, '--repo--'), 'mine', '/repo', 'current work');
  session(join(root, '--repo--'), 'old', '/repo/pkg', 'the upload test fix');
  session(join(root, '--elsewhere--'), 'far', '/elsewhere', 'upload test elsewhere');
  const d = drex((c) => (c.includes('upload') ? 0.95 : 0.2));
  globalThis.fetch = d.fetch;
  let tool: any;
  extension.default({ on() {}, registerCommand() {}, registerTool(t: any) { tool = t; } } as any);
  const ctx: any = { cwd: '/repo', ui: { setStatus() {} },
    sessionManager: { getSessionDir: () => join(root, '--repo--'), getSessionFile: () => join(root, '--repo--', 'mine.jsonl') } };
  const project = await tool.execute('1', { request: 'upload test' }, undefined, undefined, ctx);
  assert.equal(project.details.sessions, 1);
  const text = project.content[0].text;
  assert.match(text, /1 past session looks relevant/);
  assert.match(text, /look first: digest lines 1–\d+ \(raw L3–L7\)/);
  assert.match(text, new RegExp(`digest: ${join(temp, 'agent', 'rings-a-bell', 'old.md')}`));
  assert.match(text, /raw: .*old\.jsonl/);
  const all = await tool.execute('2', { request: 'upload test', scope: 'all' }, undefined, undefined, ctx);
  assert.equal(all.details.sessions, 2);
  assert.doesNotMatch(all.content[0].text, /mine/);
  globalThis.fetch = drex(() => 0.1).fetch;
  const none = await tool.execute('3', { request: 'nothing' }, undefined, undefined, ctx);
  assert.match(none.content[0].text, /No past session looks relevant .*Try scope "all".*rg -l/);
  globalThis.fetch = d.fetch;
  const fresh = await tool.execute('4', { request: 'upload test' }, undefined, undefined, { ...ctx, cwd: '/new' });
  assert.equal(fresh.details.scope, 'all'); // nothing was done in /new before
});

test('parts: about 2,000 characters each, at most 40, line numbers kept', async () => {
  const digest = join(temp, 'long.md');
  writeFileSync(digest, Array.from({ length: 3000 }, (_, i) => `L${i + 1} user: ${'x'.repeat(60)}`).join('\n'));
  const got = parts({ key: 'k', card: 'head line\nmore', digest } as any);
  assert.equal(got.length, 40);
  assert.ok(got.every((p) => p.card.length < 2200));
  assert.equal(got[0].from, 1);
  assert.equal(got[0].raw, 'L1–L28');
  assert.equal(got[1].from, 29);
  assert.match(got[0].card, /^head line\n…\nL1 user/);
});
